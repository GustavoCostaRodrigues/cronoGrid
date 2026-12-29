using System.Net.Mail;
using System.Text.Json.Serialization;
using ScheduleApp.BuildingBlocks.Results;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.BuildingBlocks.Supabase;
using ScheduleApp.Modules.Identity.Infrastructure;

namespace ScheduleApp.Modules.Identity.Application;

public interface ISchoolAccessService
{
    Task<Result<IReadOnlyList<SchoolInviteSummaryDto>>> ListInvitesAsync(ITenantContext ctx, CancellationToken ct);
    Task<Result<CreatedInviteResponse>> CreateInviteAsync(ITenantContext ctx, CreateSchoolInviteRequest request, CancellationToken ct);
    Task<Result<bool>> RevokeInviteAsync(ITenantContext ctx, Guid inviteId, CancellationToken ct);
    Task<Result<IReadOnlyList<SchoolMemberDto>>> ListMembersAsync(ITenantContext ctx, CancellationToken ct);
    Task<Result<SchoolMemberDto>> UpdateMemberStatusAsync(ITenantContext ctx, Guid memberId, UpdateMemberStatusRequest request, CancellationToken ct);
}

public sealed class SchoolAccessService(
    SupabaseApiClient supabase,
    IInviteTokenService inviteTokenService) : ISchoolAccessService
{
    public async Task<Result<IReadOnlyList<SchoolInviteSummaryDto>>> ListInvitesAsync(ITenantContext ctx, CancellationToken ct)
    {
        var guard = await EnsureActiveManagerAsync(ctx, ct);
        if (!guard.IsSuccess)
            return Result<IReadOnlyList<SchoolInviteSummaryDto>>.Failure(guard.Error!);

        var resp = await supabase.GetAsync<List<InviteRow>>(
            $"tenant_invites?tenant_id=eq.{ctx.TenantId!.Value}&target_role=neq.Director&select=id,target_role,target_email,max_uses,uses_count,expires_at,revoked_at,created_by_user_id,created_at,creator:users(full_name)&order=created_at.desc", ct);

        if (!resp.IsSuccess)
            return Result<IReadOnlyList<SchoolInviteSummaryDto>>.Failure(new ApiError("QUERY_FAILED", "Erro ao listar convites.", 502));

        var invites = resp.Data ?? [];

        var usagesResp = await supabase.GetAsync<List<InviteUsageRow>>(
            $"tenant_invite_usages?tenant_id=eq.{ctx.TenantId!.Value}&select=invite_id,user_id,used_at,user:users(full_name)&order=used_at.desc", ct);

        var usageRows = usagesResp.IsSuccess ? usagesResp.Data ?? [] : [];
        var allUserIds = invites
            .Select(i => i.CreatedByUserId)
            .Concat(usageRows.Select(u => u.UserId));
        var emails = await supabase.AdminGetUserEmailsAsync(allUserIds, ct);

        var usagesByInvite = usageRows
            .GroupBy(u => u.InviteId)
            .ToDictionary(
                g => g.Key,
                g => (IReadOnlyList<InviteUsageDto>)g.Select(u => new InviteUsageDto(
                    u.UserId,
                    u.User?.FullName ?? "Usuário",
                    emails.GetValueOrDefault(u.UserId, string.Empty),
                    u.UsedAt)).ToList());

        var now = DateTimeOffset.UtcNow;
        var list = invites
            .Select(i => new SchoolInviteSummaryDto(
                i.Id,
                i.TargetRole.ToUpperInvariant(),
                i.TargetEmail,
                i.MaxUses,
                i.UsesCount,
                i.ExpiresAt,
                i.RevokedAt,
                i.RevokedAt is null && i.ExpiresAt > now && i.UsesCount < i.MaxUses,
                i.CreatedAt,
                new InviteCreatorDto(
                    i.CreatedByUserId,
                    i.Creator?.FullName ?? "Usuário",
                    emails.GetValueOrDefault(i.CreatedByUserId, string.Empty)),
                usagesByInvite.GetValueOrDefault(i.Id, [])))
            .ToList();

        return Result<IReadOnlyList<SchoolInviteSummaryDto>>.Success(list);
    }

    public async Task<Result<CreatedInviteResponse>> CreateInviteAsync(
        ITenantContext ctx,
        CreateSchoolInviteRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureActiveManagerAsync(ctx, ct);
        if (!guard.IsSuccess)
            return Result<CreatedInviteResponse>.Failure(guard.Error!);

        var caller = guard.Value!;

        var targetRole = request.TargetRole?.Trim().ToUpperInvariant() switch
        {
            "SUPERVISOR" => "Supervisor",
            "TEACHER" => "Teacher",
            _ => null
        };

        if (targetRole is null)
            return Result<CreatedInviteResponse>.Failure(new ApiError("INVALID_TARGET_ROLE", "Utilize SUPERVISOR ou TEACHER.", 400));

        // Regra de negócio centralizada no C#: apenas DIRETOR gera link de SUPERVISOR.
        if (targetRole == "Supervisor" && !string.Equals(caller.Role, "Director", StringComparison.OrdinalIgnoreCase))
        {
            return Result<CreatedInviteResponse>.Failure(new ApiError(
                "FORBIDDEN_ROLE_INVITE",
                "Apenas o diretor pode gerar links de cadastro para supervisores.",
                403));
        }

        // Regra de negócio: professor seleciona matérias no cadastro, logo a escola precisa ter ao menos 1 matéria ativa.
        if (targetRole == "Teacher")
        {
            var subjectsResp = await supabase.GetAsync<List<SubjectIdRow>>(
                $"subjects?tenant_id=eq.{caller.TenantId}&is_active=eq.true&select=id&limit=1", ct);

            if (!subjectsResp.IsSuccess || subjectsResp.Data is not { Count: > 0 })
            {
                return Result<CreatedInviteResponse>.Failure(new ApiError(
                    "SUBJECTS_REQUIRED_BEFORE_TEACHER_INVITE",
                    "Cadastre ao menos uma matéria na escola antes de gerar links de convite para professores.",
                    400));
            }
        }

        string? normalizedEmail = null;
        if (!string.IsNullOrWhiteSpace(request.TargetEmail))
        {
            if (!IsValidEmail(request.TargetEmail))
            {
                return Result<CreatedInviteResponse>.Failure(new ApiError(
                    "VALIDATION_ERROR",
                    "E-mail informado é inválido.",
                    400,
                    new Dictionary<string, string[]> { ["targetEmail"] = ["Informe um e-mail válido."] }));
            }
            normalizedEmail = request.TargetEmail.Trim().ToLowerInvariant();
        }

        var maxUses = normalizedEmail is not null ? 1 : Math.Clamp(request.MaxUses, 1, 100);
        var expiresAt = DateTimeOffset.UtcNow.AddDays(Math.Clamp(request.ExpiresInDays, 1, 30));
        var (rawToken, tokenHash) = inviteTokenService.GenerateToken();

        var insertResp = await supabase.PostAsync<List<InviteRow>>(
            "tenant_invites",
            new
            {
                tenant_id = caller.TenantId,
                target_role = targetRole,
                target_email = normalizedEmail,
                token_hash = tokenHash,
                max_uses = maxUses,
                uses_count = 0,
                expires_at = expiresAt,
                created_by_user_id = caller.UserId
            },
            returnRepresentation: true,
            ct);

        if (!insertResp.IsSuccess || insertResp.Data is not { Count: > 0 })
            return Result<CreatedInviteResponse>.Failure(new ApiError("INVITE_CREATE_FAILED", "Não foi possível gerar o convite.", 502));

        var created = insertResp.Data[0];
        return Result<CreatedInviteResponse>.Success(new CreatedInviteResponse(
            InviteId: created.Id,
            TenantId: caller.TenantId,
            SchoolName: caller.Tenant!.Name,
            TargetRole: targetRole.ToUpperInvariant(),
            TargetEmail: created.TargetEmail,
            MaxUses: created.MaxUses,
            ExpiresAt: created.ExpiresAt,
            Token: rawToken,
            InvitePath: $"/convite/{rawToken}"));
    }

    public async Task<Result<bool>> RevokeInviteAsync(ITenantContext ctx, Guid inviteId, CancellationToken ct)
    {
        var guard = await EnsureActiveManagerAsync(ctx, ct);
        if (!guard.IsSuccess)
            return Result<bool>.Failure(guard.Error!);

        var caller = guard.Value!;

        var getResp = await supabase.GetAsync<List<InviteRow>>(
            $"tenant_invites?id=eq.{inviteId}&tenant_id=eq.{caller.TenantId}&select=id,target_role,target_email,max_uses,uses_count,expires_at,revoked_at,created_at", ct);

        var invite = getResp.Data?.FirstOrDefault();
        if (invite is null)
            return Result<bool>.Failure(new ApiError("INVITE_NOT_FOUND", "Convite não encontrado.", 404));

        if (string.Equals(invite.TargetRole, "Supervisor", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(caller.Role, "Director", StringComparison.OrdinalIgnoreCase))
        {
            return Result<bool>.Failure(new ApiError("FORBIDDEN", "Apenas o diretor pode revogar convites de supervisor.", 403));
        }

        await supabase.PatchAsync<object>(
            $"tenant_invites?id=eq.{inviteId}&tenant_id=eq.{caller.TenantId}",
            new { revoked_at = DateTimeOffset.UtcNow },
            returnRepresentation: false,
            ct);

        return Result<bool>.Success(true);
    }

    public async Task<Result<IReadOnlyList<SchoolMemberDto>>> ListMembersAsync(ITenantContext ctx, CancellationToken ct)
    {
        var guard = await EnsureActiveManagerAsync(ctx, ct);
        if (!guard.IsSuccess)
            return Result<IReadOnlyList<SchoolMemberDto>>.Failure(guard.Error!);

        var resp = await supabase.GetAsync<List<MemberWithUserRow>>(
            $"tenant_members?tenant_id=eq.{ctx.TenantId!.Value}&select=id,user_id,role,is_active,created_at,user:users(full_name)&order=created_at.asc", ct);

        if (!resp.IsSuccess)
            return Result<IReadOnlyList<SchoolMemberDto>>.Failure(new ApiError("QUERY_FAILED", "Erro ao listar colaboradores.", 502));

        var rows = resp.Data ?? [];
        var emails = await supabase.AdminGetUserEmailsAsync(rows.Select(r => r.UserId), ct);

        var list = rows
            .OrderBy(r => r.Role switch { "Director" => 1, "Supervisor" => 2, _ => 3 })
            .ThenBy(r => r.User?.FullName)
            .Select(m => new SchoolMemberDto(
                m.Id,
                m.UserId,
                m.User?.FullName ?? "Usuário",
                emails.GetValueOrDefault(m.UserId, string.Empty),
                m.Role.ToUpperInvariant(),
                m.IsActive,
                m.CreatedAt))
            .ToList();

        return Result<IReadOnlyList<SchoolMemberDto>>.Success(list);
    }

    public async Task<Result<SchoolMemberDto>> UpdateMemberStatusAsync(
        ITenantContext ctx,
        Guid memberId,
        UpdateMemberStatusRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureActiveManagerAsync(ctx, ct);
        if (!guard.IsSuccess)
            return Result<SchoolMemberDto>.Failure(guard.Error!);

        var caller = guard.Value!;

        // Regra estrita: somente DIRETOR ativa/inativa colaboradores da escola.
        if (!string.Equals(caller.Role, "Director", StringComparison.OrdinalIgnoreCase))
        {
            return Result<SchoolMemberDto>.Failure(new ApiError(
                "DIRECTOR_ONLY",
                "Apenas o diretor pode alterar o status de contas de colaboradores da escola.",
                403));
        }

        var getResp = await supabase.GetAsync<List<MemberWithUserRow>>(
            $"tenant_members?id=eq.{memberId}&tenant_id=eq.{caller.TenantId}&select=id,user_id,role,is_active,created_at,user:users(full_name)", ct);

        var target = getResp.Data?.FirstOrDefault();
        if (target is null)
            return Result<SchoolMemberDto>.Failure(new ApiError("MEMBER_NOT_FOUND", "Colaborador não encontrado.", 404));

        if (target.UserId == caller.UserId && !request.IsActive)
        {
            return Result<SchoolMemberDto>.Failure(new ApiError(
                "CANNOT_DEACTIVATE_SELF",
                "Você não pode inativar sua própria conta de diretor.",
                400));
        }

        await supabase.PatchAsync<object>(
            $"tenant_members?id=eq.{memberId}&tenant_id=eq.{caller.TenantId}",
            new { is_active = request.IsActive, updated_at = DateTimeOffset.UtcNow },
            returnRepresentation: false,
            ct);

        var email = await supabase.AdminGetUserEmailAsync(target.UserId, ct) ?? string.Empty;
        return Result<SchoolMemberDto>.Success(new SchoolMemberDto(
            target.Id,
            target.UserId,
            target.User?.FullName ?? "Usuário",
            email,
            target.Role.ToUpperInvariant(),
            request.IsActive,
            target.CreatedAt));
    }

    private async Task<Result<CallerMembershipRow>> EnsureActiveManagerAsync(ITenantContext ctx, CancellationToken ct)
    {
        if (ctx.IsPlatformAdmin || ctx.TenantId is null || ctx.UserId is null)
            return Result<CallerMembershipRow>.Failure(new ApiError("TENANT_CONTEXT_REQUIRED", "Acesso restrito à equipe da escola.", 403));

        var resp = await supabase.GetAsync<List<CallerMembershipRow>>(
            $"tenant_members?tenant_id=eq.{ctx.TenantId.Value}&user_id=eq.{ctx.UserId.Value}&select=tenant_id,user_id,role,is_active,tenant:tenants(name,is_active)", ct);

        var membership = resp.Data?.FirstOrDefault();
        if (membership?.Tenant is null || !membership.IsActive)
            return Result<CallerMembershipRow>.Failure(new ApiError("MEMBER_INACTIVE", "Sua conta na escola está inativa.", 403));

        if (!membership.Tenant.IsActive)
            return Result<CallerMembershipRow>.Failure(new ApiError("TENANT_INACTIVE", "Esta escola está inativa.", 403));

        if (!string.Equals(membership.Role, "Director", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(membership.Role, "Supervisor", StringComparison.OrdinalIgnoreCase))
        {
            return Result<CallerMembershipRow>.Failure(new ApiError("FORBIDDEN", "Acesso restrito a diretores e supervisores.", 403));
        }

        return Result<CallerMembershipRow>.Success(membership);
    }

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

    private sealed record TenantMiniRow(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("is_active")] bool IsActive
    );

    private sealed record CallerMembershipRow(
        [property: JsonPropertyName("tenant_id")] Guid TenantId,
        [property: JsonPropertyName("user_id")] Guid UserId,
        [property: JsonPropertyName("role")] string Role,
        [property: JsonPropertyName("is_active")] bool IsActive,
        [property: JsonPropertyName("tenant")] TenantMiniRow? Tenant
    );

    private sealed record InviteRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("target_role")] string TargetRole,
        [property: JsonPropertyName("target_email")] string? TargetEmail,
        [property: JsonPropertyName("max_uses")] int MaxUses,
        [property: JsonPropertyName("uses_count")] int UsesCount,
        [property: JsonPropertyName("expires_at")] DateTimeOffset ExpiresAt,
        [property: JsonPropertyName("revoked_at")] DateTimeOffset? RevokedAt,
        [property: JsonPropertyName("created_by_user_id")] Guid CreatedByUserId,
        [property: JsonPropertyName("created_at")] DateTimeOffset CreatedAt,
        [property: JsonPropertyName("creator")] UserNameRow? Creator
    );

    private sealed record SubjectIdRow([property: JsonPropertyName("id")] Guid Id);

    private sealed record InviteUsageRow(
        [property: JsonPropertyName("invite_id")] Guid InviteId,
        [property: JsonPropertyName("user_id")] Guid UserId,
        [property: JsonPropertyName("used_at")] DateTimeOffset UsedAt,
        [property: JsonPropertyName("user")] UserNameRow? User
    );

    private sealed record UserNameRow([property: JsonPropertyName("full_name")] string FullName);

    private sealed record MemberWithUserRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("user_id")] Guid UserId,
        [property: JsonPropertyName("role")] string Role,
        [property: JsonPropertyName("is_active")] bool IsActive,
        [property: JsonPropertyName("created_at")] DateTimeOffset CreatedAt,
        [property: JsonPropertyName("user")] UserNameRow? User
    );
}
