using System.Globalization;
using System.Net;
using System.Net.Mail;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using ScheduleApp.BuildingBlocks.Results;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.BuildingBlocks.Supabase;
using ScheduleApp.Modules.Identity.Infrastructure;

namespace ScheduleApp.Modules.Identity.Application;

public interface IPlatformAdminService
{
    Task<Result<IReadOnlyList<PlatformSchoolSummaryDto>>> ListSchoolsAsync(ITenantContext ctx, CancellationToken ct);
    Task<Result<PlatformSchoolSummaryDto>> CreateSchoolAsync(ITenantContext ctx, CreateSchoolRequest request, CancellationToken ct);
    Task<Result<PlatformSchoolSummaryDto>> UpdateSchoolStatusAsync(ITenantContext ctx, Guid schoolId, UpdateSchoolStatusRequest request, CancellationToken ct);
    Task<Result<CreatedInviteResponse>> CreateDirectorInviteAsync(ITenantContext ctx, Guid schoolId, CreateDirectorInviteRequest request, CancellationToken ct);
}

/// <summary>
/// Serviço exclusivo do Administrador da Plataforma — todas as políticas de isolamento
/// e validação ficam centralizadas no código C#.
/// </summary>
public sealed partial class PlatformAdminService(
    SupabaseApiClient supabase,
    IInviteTokenService inviteTokenService) : IPlatformAdminService
{
    public async Task<Result<IReadOnlyList<PlatformSchoolSummaryDto>>> ListSchoolsAsync(ITenantContext ctx, CancellationToken ct)
    {
        var guard = await EnsureActivePlatformAdminAsync(ctx, ct);
        if (!guard.IsSuccess)
            return Result<IReadOnlyList<PlatformSchoolSummaryDto>>.Failure(guard.Error!);

        var resp = await supabase.GetAsync<List<TenantRow>>(
            "tenants?select=id,name,slug,is_active,billing_status,created_at,updated_at&order=created_at.desc", ct);

        if (!resp.IsSuccess)
            return Result<IReadOnlyList<PlatformSchoolSummaryDto>>.Failure(new ApiError("QUERY_FAILED", "Erro ao listar escolas.", 502));

        var list = (resp.Data ?? []).Select(ToDto).ToList();
        return Result<IReadOnlyList<PlatformSchoolSummaryDto>>.Success(list);
    }

    public async Task<Result<PlatformSchoolSummaryDto>> CreateSchoolAsync(
        ITenantContext ctx,
        CreateSchoolRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureActivePlatformAdminAsync(ctx, ct);
        if (!guard.IsSuccess)
            return Result<PlatformSchoolSummaryDto>.Failure(guard.Error!);

        if (string.IsNullOrWhiteSpace(request.Name) || request.Name.Trim().Length < 3)
        {
            return Result<PlatformSchoolSummaryDto>.Failure(new ApiError(
                "VALIDATION_ERROR",
                "Informe o nome da escola (mínimo 3 caracteres).",
                400,
                new Dictionary<string, string[]> { ["name"] = ["Nome da escola inválido."] }));
        }

        var baseSlug = GenerateSlug(request.Name);
        for (var attempt = 1; attempt <= 10; attempt++)
        {
            var slug = attempt == 1 ? baseSlug : $"{baseSlug}-{attempt}";
            var resp = await supabase.PostAsync<List<TenantRow>>(
                "tenants",
                new
                {
                    name = request.Name.Trim(),
                    slug,
                    is_active = true,
                    billing_status = "Active"
                },
                returnRepresentation: true,
                ct);

            if (resp.IsSuccess && resp.Data is { Count: > 0 })
                return Result<PlatformSchoolSummaryDto>.Success(ToDto(resp.Data[0]));

            if (resp.StatusCode != HttpStatusCode.Conflict)
                return Result<PlatformSchoolSummaryDto>.Failure(new ApiError("CREATE_FAILED", "Não foi possível cadastrar a escola.", 502));
        }

        return Result<PlatformSchoolSummaryDto>.Failure(new ApiError("SLUG_CONFLICT", "Não foi possível gerar identificador único para a escola.", 409));
    }

    public async Task<Result<PlatformSchoolSummaryDto>> UpdateSchoolStatusAsync(
        ITenantContext ctx,
        Guid schoolId,
        UpdateSchoolStatusRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureActivePlatformAdminAsync(ctx, ct);
        if (!guard.IsSuccess)
            return Result<PlatformSchoolSummaryDto>.Failure(guard.Error!);

        var billing = request.BillingStatus?.Trim().ToUpperInvariant() switch
        {
            "ACTIVE" => "Active",
            "PAST_DUE" or "PASTDUE" => "PastDue",
            "SUSPENDED" => "Suspended",
            _ => null
        };

        if (billing is null)
        {
            return Result<PlatformSchoolSummaryDto>.Failure(new ApiError(
                "INVALID_BILLING_STATUS",
                "Status financeiro inválido. Use ACTIVE, PAST_DUE ou SUSPENDED.",
                400));
        }

        var resp = await supabase.PatchAsync<List<TenantRow>>(
            $"tenants?id=eq.{schoolId}",
            new
            {
                is_active = request.IsActive,
                billing_status = billing,
                updated_at = DateTimeOffset.UtcNow
            },
            returnRepresentation: true,
            ct);

        if (!resp.IsSuccess || resp.Data is not { Count: > 0 })
            return Result<PlatformSchoolSummaryDto>.Failure(new ApiError("SCHOOL_NOT_FOUND", "Escola não encontrada.", 404));

        return Result<PlatformSchoolSummaryDto>.Success(ToDto(resp.Data[0]));
    }

    public async Task<Result<CreatedInviteResponse>> CreateDirectorInviteAsync(
        ITenantContext ctx,
        Guid schoolId,
        CreateDirectorInviteRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureActivePlatformAdminAsync(ctx, ct);
        if (!guard.IsSuccess)
            return Result<CreatedInviteResponse>.Failure(guard.Error!);

        var schoolResp = await supabase.GetAsync<List<TenantRow>>(
            $"tenants?id=eq.{schoolId}&select=id,name,slug,is_active,billing_status,created_at,updated_at", ct);

        var school = schoolResp.IsSuccess ? schoolResp.Data?.FirstOrDefault() : null;
        if (school is null)
            return Result<CreatedInviteResponse>.Failure(new ApiError("SCHOOL_NOT_FOUND", "Escola não encontrada.", 404));

        if (!school.IsActive)
            return Result<CreatedInviteResponse>.Failure(new ApiError("TENANT_INACTIVE", "Ative a escola antes de gerar convites.", 400));

        string? normalizedEmail = null;
        if (!string.IsNullOrWhiteSpace(request.TargetEmail))
        {
            if (!IsValidEmail(request.TargetEmail))
            {
                return Result<CreatedInviteResponse>.Failure(new ApiError(
                    "VALIDATION_ERROR",
                    "E-mail do diretor inválido.",
                    400,
                    new Dictionary<string, string[]> { ["targetEmail"] = ["Informe um e-mail válido."] }));
            }
            normalizedEmail = request.TargetEmail.Trim().ToLowerInvariant();
        }

        var expiresAt = DateTimeOffset.UtcNow.AddDays(Math.Clamp(request.ExpiresInDays, 1, 30));
        var (rawToken, tokenHash) = inviteTokenService.GenerateToken();

        var insertResp = await supabase.PostAsync<List<InviteRow>>(
            "tenant_invites",
            new
            {
                tenant_id = school.Id,
                target_role = "Director",
                target_email = normalizedEmail,
                token_hash = tokenHash,
                max_uses = 1,
                uses_count = 0,
                expires_at = expiresAt,
                created_by_user_id = ctx.UserId!.Value
            },
            returnRepresentation: true,
            ct);

        if (!insertResp.IsSuccess || insertResp.Data is not { Count: > 0 })
            return Result<CreatedInviteResponse>.Failure(new ApiError("INVITE_CREATE_FAILED", "Erro ao gerar convite de diretor.", 502));

        var created = insertResp.Data[0];
        return Result<CreatedInviteResponse>.Success(new CreatedInviteResponse(
            InviteId: created.Id,
            TenantId: school.Id,
            SchoolName: school.Name,
            TargetRole: "DIRECTOR",
            TargetEmail: created.TargetEmail,
            MaxUses: created.MaxUses,
            ExpiresAt: created.ExpiresAt,
            Token: rawToken,
            InvitePath: $"/convite/{rawToken}"));
    }

    private async Task<Result<bool>> EnsureActivePlatformAdminAsync(ITenantContext ctx, CancellationToken ct)
    {
        if (!ctx.IsPlatformAdmin || ctx.UserId is null)
            return Result<bool>.Failure(new ApiError("FORBIDDEN", "Acesso restrito ao administrador da plataforma.", 403));

        var resp = await supabase.GetAsync<List<AdminCheckRow>>(
            $"users?id=eq.{ctx.UserId.Value}&select=is_platform_admin,is_active", ct);

        var row = resp.Data?.FirstOrDefault();
        if (row is null || !row.IsPlatformAdmin || !row.IsActive)
            return Result<bool>.Failure(new ApiError("FORBIDDEN", "Conta de administrador inativa ou sem permissão.", 403));

        return Result<bool>.Success(true);
    }

    private static PlatformSchoolSummaryDto ToDto(TenantRow t) =>
        new(t.Id, t.Name, t.Slug, t.IsActive, t.BillingStatus.ToUpperInvariant(), t.CreatedAt, t.UpdatedAt);

    private static bool IsValidEmail(string email)
    {
        try
        {
            var address = new MailAddress(email.Trim());
            return address.Address == email.Trim();
        }
        catch
        {
            return false;
        }
    }

    private static string GenerateSlug(string input)
    {
        var normalized = input.Trim().ToLowerInvariant().Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (var ch in normalized)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark)
                sb.Append(ch);
        }

        var cleaned = SlugRegex().Replace(sb.ToString().Normalize(NormalizationForm.FormC), "-").Trim('-');
        return string.IsNullOrWhiteSpace(cleaned) ? "escola" : cleaned[..Math.Min(cleaned.Length, 80)];
    }

    [GeneratedRegex("[^a-z0-9]+")]
    private static partial Regex SlugRegex();

    private sealed record AdminCheckRow(
        [property: JsonPropertyName("is_platform_admin")] bool IsPlatformAdmin,
        [property: JsonPropertyName("is_active")] bool IsActive
    );

    private sealed record TenantRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("slug")] string Slug,
        [property: JsonPropertyName("is_active")] bool IsActive,
        [property: JsonPropertyName("billing_status")] string BillingStatus,
        [property: JsonPropertyName("created_at")] DateTimeOffset CreatedAt,
        [property: JsonPropertyName("updated_at")] DateTimeOffset UpdatedAt
    );

    private sealed record InviteRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("target_email")] string? TargetEmail,
        [property: JsonPropertyName("max_uses")] int MaxUses,
        [property: JsonPropertyName("expires_at")] DateTimeOffset ExpiresAt
    );
}
