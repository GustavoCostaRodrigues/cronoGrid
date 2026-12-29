using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace ScheduleApp.BuildingBlocks.Supabase;

public sealed class SupabaseOptions
{
    public const string SectionName = "Supabase";

    public string Url { get; init; } = string.Empty;
    public string PublishableKey { get; init; } = string.Empty;

    /// <summary>
    /// Chave secreta exclusiva do servidor (sb_secret_... ou legacy service_role).
    /// Nunca exposta ao frontend nem versionada no Git.
    /// </summary>
    public string SecretKey { get; init; } = string.Empty;

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(Url) &&
        !string.IsNullOrWhiteSpace(PublishableKey) &&
        !string.IsNullOrWhiteSpace(SecretKey) &&
        !SecretKey.StartsWith("COLE_", StringComparison.OrdinalIgnoreCase);
}

public sealed record SupabaseAuthAccount(Guid UserId, string Email);

public sealed record SupabaseApiResponse<T>(
    bool IsSuccess,
    HttpStatusCode StatusCode,
    T? Data,
    string? RawError
);

/// <summary>
/// Cliente exclusivamente server-side para Supabase Auth + PostgREST.
/// Mantém 100% das tabelas fechadas para anon/authenticated (RLS sem policies públicas),
/// enquanto todas as regras de negócio e autorização ficam no código C#.
/// </summary>
public sealed class SupabaseApiClient(
    HttpClient httpClient,
    IOptions<SupabaseOptions> options,
    ILogger<SupabaseApiClient> logger)
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly SupabaseOptions _options = options.Value;

    // --- Supabase Auth ---
    public async Task<SupabaseApiResponse<SupabaseAuthAccount>> SignInWithPasswordAsync(
        string email,
        string password,
        CancellationToken ct)
    {
        var normalized = email.Trim().ToLowerInvariant();
        using var req = CreatePublicRequest(HttpMethod.Post, "auth/v1/token?grant_type=password");
        req.Content = JsonContent.Create(new { email = normalized, password });

        using var resp = await httpClient.SendAsync(req, ct);
        var raw = await resp.Content.ReadAsStringAsync(ct);

        if (!resp.IsSuccessStatusCode)
            return new(false, resp.StatusCode, null, raw);

        var parsed = JsonSerializer.Deserialize<GoTrueTokenPayload>(raw, JsonOpts);
        if (parsed?.User is null || parsed.User.Id == Guid.Empty)
            return new(false, HttpStatusCode.BadGateway, null, raw);

        return new(true, resp.StatusCode, new SupabaseAuthAccount(parsed.User.Id, parsed.User.Email ?? normalized), null);
    }

    public async Task<SupabaseApiResponse<SupabaseAuthAccount>> AdminCreateUserAsync(
        string email,
        string password,
        string fullName,
        CancellationToken ct)
    {
        var normalized = email.Trim().ToLowerInvariant();
        using var req = CreateSecretRequest(HttpMethod.Post, "auth/v1/admin/users");
        req.Content = JsonContent.Create(new
        {
            email = normalized,
            password,
            email_confirm = true,
            user_metadata = new { full_name = fullName.Trim() }
        });

        using var resp = await httpClient.SendAsync(req, ct);
        var raw = await resp.Content.ReadAsStringAsync(ct);

        if (!resp.IsSuccessStatusCode)
        {
            logger.LogWarning("Supabase AdminCreateUser falhou ({Status}): {Body}", (int)resp.StatusCode, raw);
            return new(false, resp.StatusCode, null, raw);
        }

        var parsed = JsonSerializer.Deserialize<GoTrueUserPayload>(raw, JsonOpts);
        if (parsed is null || parsed.Id == Guid.Empty)
            return new(false, HttpStatusCode.BadGateway, null, raw);

        return new(true, resp.StatusCode, new SupabaseAuthAccount(parsed.Id, parsed.Email ?? normalized), null);
    }

    public async Task AdminDeleteUserAsync(Guid userId, CancellationToken ct)
    {
        try
        {
            using var req = CreateSecretRequest(HttpMethod.Delete, $"auth/v1/admin/users/{userId}");
            using var _ = await httpClient.SendAsync(req, ct);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Falha ao executar rollback do usuário {UserId} no Supabase Auth.", userId);
        }
    }

    public async Task<string?> AdminGetUserEmailAsync(Guid userId, CancellationToken ct)
    {
        try
        {
            using var req = CreateSecretRequest(HttpMethod.Get, $"auth/v1/admin/users/{userId}");
            using var resp = await httpClient.SendAsync(req, ct);
            if (!resp.IsSuccessStatusCode) return null;

            var parsed = await resp.Content.ReadFromJsonAsync<GoTrueUserPayload>(JsonOpts, ct);
            return parsed?.Email;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Falha ao obter e-mail do usuário {UserId} no Supabase Auth.", userId);
            return null;
        }
    }

    public async Task<IReadOnlyDictionary<Guid, string>> AdminGetUserEmailsAsync(
        IEnumerable<Guid> userIds,
        CancellationToken ct)
    {
        var ids = userIds.Distinct().ToList();
        if (ids.Count == 0) return new Dictionary<Guid, string>();

        var results = await Task.WhenAll(ids.Select(async id => (Id: id, Email: await AdminGetUserEmailAsync(id, ct))));
        return results
            .Where(r => !string.IsNullOrWhiteSpace(r.Email))
            .ToDictionary(r => r.Id, r => r.Email!);
    }

    public async Task SendPasswordRecoveryAsync(string email, CancellationToken ct)
    {
        try
        {
            using var req = CreatePublicRequest(HttpMethod.Post, "auth/v1/recover");
            req.Content = JsonContent.Create(new { email = email.Trim().ToLowerInvariant() });
            using var _ = await httpClient.SendAsync(req, ct);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Falha ao solicitar recuperação de senha no Supabase Auth.");
        }
    }

    // --- PostgREST (acesso exclusivamente server-side via Secret Key) ---
    public async Task<SupabaseApiResponse<T>> GetAsync<T>(string relativeRestPath, CancellationToken ct)
    {
        using var req = CreateSecretRequest(HttpMethod.Get, $"rest/v1/{relativeRestPath.TrimStart('/')}");
        return await SendAndReadAsync<T>(req, ct);
    }

    public async Task<SupabaseApiResponse<T>> PostAsync<T>(
        string relativeRestPath,
        object body,
        bool returnRepresentation,
        CancellationToken ct,
        bool ignoreDuplicates = false)
    {
        using var req = CreateSecretRequest(HttpMethod.Post, $"rest/v1/{relativeRestPath.TrimStart('/')}");
        var prefers = new List<string>();
        if (returnRepresentation) prefers.Add("return=representation");
        if (ignoreDuplicates) prefers.Add("resolution=ignore-duplicates");
        if (prefers.Count > 0) req.Headers.Add("Prefer", string.Join(",", prefers));

        req.Content = JsonContent.Create(body);
        return await SendAndReadAsync<T>(req, ct);
    }

    public async Task<SupabaseApiResponse<T>> PatchAsync<T>(
        string relativeRestPath,
        object body,
        bool returnRepresentation,
        CancellationToken ct)
    {
        using var req = CreateSecretRequest(HttpMethod.Patch, $"rest/v1/{relativeRestPath.TrimStart('/')}");
        if (returnRepresentation)
            req.Headers.Add("Prefer", "return=representation");
        req.Content = JsonContent.Create(body);
        return await SendAndReadAsync<T>(req, ct);
    }

    public async Task<SupabaseApiResponse<object>> DeleteAsync(string relativeRestPath, CancellationToken ct)
    {
        using var req = CreateSecretRequest(HttpMethod.Delete, $"rest/v1/{relativeRestPath.TrimStart('/')}");
        return await SendAndReadAsync<object>(req, ct);
    }

    private HttpRequestMessage CreatePublicRequest(HttpMethod method, string relativePath)
    {
        var req = new HttpRequestMessage(method, $"{_options.Url.TrimEnd('/')}/{relativePath}");
        req.Headers.Add("apikey", _options.PublishableKey);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        return req;
    }

    private HttpRequestMessage CreateSecretRequest(HttpMethod method, string relativePath)
    {
        var req = new HttpRequestMessage(method, $"{_options.Url.TrimEnd('/')}/{relativePath}");
        req.Headers.Add("apikey", _options.SecretKey);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        // Chaves novas `sb_secret_...` são opacas (não JWT) e devem ir APENAS no header `apikey`.
        // Chaves legadas `service_role` (JWT que inicia com `eyJ`) precisam também de Authorization: Bearer.
        if (_options.SecretKey.StartsWith("eyJ", StringComparison.Ordinal))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.SecretKey);
        }

        return req;
    }

    private async Task<SupabaseApiResponse<T>> SendAndReadAsync<T>(HttpRequestMessage req, CancellationToken ct)
    {
        using var resp = await httpClient.SendAsync(req, ct);
        var raw = await resp.Content.ReadAsStringAsync(ct);

        if (!resp.IsSuccessStatusCode)
        {
            logger.LogWarning("Supabase REST {Method} {Path} retornou {Status}: {Body}",
                req.Method, req.RequestUri?.PathAndQuery, (int)resp.StatusCode, raw);
            return new(false, resp.StatusCode, default, raw);
        }

        if (string.IsNullOrWhiteSpace(raw) || typeof(T) == typeof(object))
            return new(true, resp.StatusCode, default, null);

        var data = JsonSerializer.Deserialize<T>(raw, JsonOpts);
        return new(true, resp.StatusCode, data, null);
    }

    private sealed record GoTrueTokenPayload(
        [property: JsonPropertyName("user")] GoTrueUserPayload? User
    );

    private sealed record GoTrueUserPayload(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("email")] string? Email
    );
}
