using System.Net;
using System.Net.Mail;
using System.Text.Json.Serialization;
using ScheduleApp.BuildingBlocks.Contracts;
using ScheduleApp.BuildingBlocks.Results;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.BuildingBlocks.Supabase;
using ScheduleApp.Modules.Identity.Infrastructure;

namespace ScheduleApp.Modules.Identity.Application;

public sealed record ForgotPasswordRequest(string Email);

public interface IAuthService
{
    Task<Result<AuthResponse>> LoginAsync(LoginRequest request, CancellationToken ct);
    Task<Result<AuthResponse>> SwitchTenantAsync(ITenantContext ctx, Guid targetTenantId, CancellationToken ct);
    Task<Result<SessionProfileResponse>> GetCurrentProfileAsync(ITenantContext ctx, CancellationToken ct);
    Task<Result<InviteDetailsResponse>> InspectInviteAsync(string rawToken, CancellationToken ct);
    Task<Result<AuthResponse>> AcceptInviteAsync(string rawToken, AcceptInviteRequest request, CancellationToken ct);
    Task RequestPasswordRecoveryAsync(ForgotPasswordRequest request, CancellationToken ct);
}

public sealed class AuthService(
    SupabaseApiClient supabase,
    IJwtTokenService jwtTokenService,
    IInviteTokenService inviteTokenService) : IAuthService
{
    public async Task<Result<AuthResponse>> LoginAsync(LoginRequest request, CancellationToken ct)
    {
        var fieldErrors = new Dictionary<string, string[]>();
        if (string.IsNullOrWhiteSpace(request.Email) || !IsValidEmail(request.Email))
            fieldErrors["email"] = ["Informe um e-mail válido."];
        if (string.IsNullOrWhiteSpace(request.Password))
            fieldErrors["password"] = ["Informe sua senha."];

        if (fieldErrors.Count > 0)
        {
            return Result<AuthResponse>.Failure(new ApiError(
                "VALIDATION_ERROR", "Preencha suas credenciais para entrar.", 400, fieldErrors));
        }

        // 1. Verifica credenciais no Supabase Auth (senhas ficam exclusivamente em auth.users)
        var signIn = await supabase.SignInWithPasswordAsync(request.Email, request.Password, ct);
        if (!signIn.IsSuccess || signIn.Data is null)
        {
            if (signIn.RawError?.Contains("email_not_confirmed", StringComparison.OrdinalIgnoreCase) == true)
            {
                return Result<AuthResponse>.Failure(new ApiError(
                    "EMAIL_NOT_CONFIRMED",
                    "Confirme seu endereço de e-mail antes de acessar o sistema.",
                    403));
            }

            return Result<AuthResponse>.Failure(new ApiError(
                "INVALID_CREDENTIALS",
                "E-mail ou senha incorretos. Verifique suas credenciais e tente novamente.",
                401));
        }

        return await BuildAuthSessionAsync(signIn.Data.UserId, signIn.Data.Email, request.RememberMe, null, ct);
    }

    public async Task<Result<AuthResponse>> SwitchTenantAsync(ITenantContext ctx, Guid targetTenantId, CancellationToken ct)
    {
        if (ctx.UserId is null || ctx.IsPlatformAdmin)
            return Result<AuthResponse>.Failure(new ApiError("UNAUTHORIZED", "Sessão inválida.", 401));

        var email = ctx.Email ?? await supabase.AdminGetUserEmailAsync(ctx.UserId.Value, ct) ?? string.Empty;
        return await BuildAuthSessionAsync(ctx.UserId.Value, email, rememberMe: true, targetTenantId, ct);
    }

    public async Task<Result<SessionProfileResponse>> GetCurrentProfileAsync(ITenantContext ctx, CancellationToken ct)
    {
        if (!ctx.IsAuthenticated || ctx.UserId is null)
            return Result<SessionProfileResponse>.Failure(new ApiError("UNAUTHORIZED", "Sessão inválida.", 401));

        var userResp = await supabase.GetAsync<List<UserRow>>(
            $"users?id=eq.{ctx.UserId.Value}&select=id,full_name,is_platform_admin,is_active", ct);

        var user = userResp.IsSuccess ? userResp.Data?.FirstOrDefault() : null;
        if (user is null || !user.IsActive)
            return Result<SessionProfileResponse>.Failure(new ApiError("SESSION_INVALID", "Sessão expirada ou usuário inativo.", 401));

        var email = ctx.Email ?? await supabase.AdminGetUserEmailAsync(user.Id, ct) ?? string.Empty;

        if (user.IsPlatformAdmin)
        {
            return Result<SessionProfileResponse>.Success(new SessionProfileResponse(
                User: new AuthenticatedUserDto(user.Id, user.FullName, email, RoleNames.PlatformAdmin, true),
                Tenant: null,
                AvailableTenants: [],
                TeacherSubjects: []));
        }

        if (ctx.TenantId is null)
            return Result<SessionProfileResponse>.Failure(new ApiError("SESSION_INVALID", "Sessão escolar inválida.", 401));

        var memResp = await supabase.GetAsync<List<MemberWithTenantRow>>(
            $"tenant_members?user_id=eq.{user.Id}&select=id,tenant_id,role,is_active,created_at,tenant:tenants(id,name,slug,is_active)&order=created_at.asc", ct);

        var activeMemberships = (memResp.Data ?? [])
            .Where(m => m.IsActive && m.Tenant is not null && m.Tenant.IsActive)
            .ToList();

        var current = activeMemberships.FirstOrDefault(m => m.TenantId == ctx.TenantId.Value);
        if (current?.Tenant is null)
            return Result<SessionProfileResponse>.Failure(new ApiError("ACCESS_REVOKED", "Acesso revogado ou escola inativada.", 403));

        IReadOnlyList<SubjectSummaryDto> teacherSubjects = [];
        if (string.Equals(current.Role, "Teacher", StringComparison.OrdinalIgnoreCase))
        {
            var subResp = await supabase.GetAsync<List<TeacherSubjectRow>>(
                $"teacher_subjects?tenant_id=eq.{current.TenantId}&teacher_user_id=eq.{user.Id}&select=subject:subjects(id,name,code)", ct);

            teacherSubjects = (subResp.Data ?? [])
                .Where(x => x.Subject is not null)
                .Select(x => new SubjectSummaryDto(x.Subject!.Id, x.Subject.Name, x.Subject.Code))
                .OrderBy(s => s.Name)
                .ToList();
        }

        return Result<SessionProfileResponse>.Success(new SessionProfileResponse(
            User: new AuthenticatedUserDto(user.Id, user.FullName, email, current.Role.ToUpperInvariant(), false),
            Tenant: ToTenantDto(current),
            AvailableTenants: activeMemberships.Select(ToTenantDto).ToList(),
            TeacherSubjects: teacherSubjects));
    }

    public async Task<Result<InviteDetailsResponse>> InspectInviteAsync(string rawToken, CancellationToken ct)
    {
        var inviteResult = await FindUsableInviteAsync(rawToken, ct);
        if (!inviteResult.IsSuccess)
            return Result<InviteDetailsResponse>.Failure(inviteResult.Error!);

        var invite = inviteResult.Value!;
        IReadOnlyList<SubjectSummaryDto> subjects = [];

        if (string.Equals(invite.TargetRole, "Teacher", StringComparison.OrdinalIgnoreCase))
        {
            var subResp = await supabase.GetAsync<List<SubjectMiniRow>>(
                $"subjects?tenant_id=eq.{invite.TenantId}&is_active=eq.true&select=id,name,code&order=name.asc", ct);

            subjects = (subResp.Data ?? [])
                .Select(s => new SubjectSummaryDto(s.Id, s.Name, s.Code))
                .ToList();
        }

        return Result<InviteDetailsResponse>.Success(new InviteDetailsResponse(
            SchoolName: invite.Tenant!.Name,
            TargetRole: invite.TargetRole.ToUpperInvariant(),
            TargetEmail: invite.TargetEmail,
            ExpiresAt: invite.ExpiresAt,
            AvailableSubjects: subjects));
    }

    public async Task<Result<AuthResponse>> AcceptInviteAsync(
        string rawToken,
        AcceptInviteRequest request,
        CancellationToken ct)
    {
        var inviteResult = await FindUsableInviteAsync(rawToken, ct);
        if (!inviteResult.IsSuccess)
            return Result<AuthResponse>.Failure(inviteResult.Error!);

        var invite = inviteResult.Value!;
        var targetEmail = string.IsNullOrWhiteSpace(invite.TargetEmail)
            ? request.Email?.Trim().ToLowerInvariant() ?? string.Empty
            : invite.TargetEmail.Trim().ToLowerInvariant();

        var fieldErrors = new Dictionary<string, string[]>();
        if (string.IsNullOrWhiteSpace(targetEmail) || !IsValidEmail(targetEmail))
            fieldErrors["email"] = ["Informe um e-mail válido."];

        if (!string.IsNullOrWhiteSpace(invite.TargetEmail) &&
            !string.Equals(request.Email?.Trim(), invite.TargetEmail, StringComparison.OrdinalIgnoreCase))
        {
            fieldErrors["email"] = [$"Este convite é exclusivo para o e-mail {invite.TargetEmail}."];
        }

        List<SubjectMiniRow> availableSubjects = [];
        if (string.Equals(invite.TargetRole, "Teacher", StringComparison.OrdinalIgnoreCase))
        {
            var subResp = await supabase.GetAsync<List<SubjectMiniRow>>(
                $"subjects?tenant_id=eq.{invite.TenantId}&is_active=eq.true&select=id,name,code", ct);
            availableSubjects = subResp.Data ?? [];

            if (availableSubjects.Count > 0 && (request.SubjectIds is null || request.SubjectIds.Count == 0))
                fieldErrors["subjectIds"] = ["Selecione ao menos uma matéria que você leciona nesta escola."];
        }

        if (fieldErrors.Count > 0)
            return Result<AuthResponse>.Failure(new ApiError("VALIDATION_ERROR", "Revise os campos destacados.", 400, fieldErrors));

        // 1. Verifica se o usuário já possui conta no Supabase Auth (ex.: professor em múltiplas escolas)
        SupabaseAuthAccount? existingAuth = null;
        if (!string.IsNullOrWhiteSpace(request.Password))
        {
            var signIn = await supabase.SignInWithPasswordAsync(targetEmail, request.Password, ct);
            if (signIn.IsSuccess && signIn.Data is not null)
                existingAuth = signIn.Data;
        }

        Guid userId;
        string canonicalEmail;
        Guid? newlyCreatedAuthId = null;

        if (existingAuth is not null)
        {
            userId = existingAuth.UserId;
            canonicalEmail = existingAuth.Email;

            var profResp = await supabase.GetAsync<List<UserRow>>(
                $"users?id=eq.{userId}&select=id,full_name,is_platform_admin,is_active", ct);
            var existingProfile = profResp.Data?.FirstOrDefault();

            if (existingProfile is not null)
            {
                if (existingProfile.IsPlatformAdmin)
                {
                    return Result<AuthResponse>.Failure(new ApiError(
                        "PLATFORM_ADMIN_ISOLATED",
                        "Contas de administração da plataforma não podem ser vinculadas a escolas.",
                        403));
                }

                var dupMemResp = await supabase.GetAsync<List<IdRow>>(
                    $"tenant_members?tenant_id=eq.{invite.TenantId}&user_id=eq.{userId}&select=id", ct);
                if (dupMemResp.Data is { Count: > 0 })
                {
                    return Result<AuthResponse>.Failure(new ApiError(
                        "ALREADY_MEMBER",
                        "Esta conta já está vinculada a esta escola. Faça login normalmente.",
                        409));
                }
            }
            else
            {
                var createProfile = await supabase.PostAsync<object>(
                    "users",
                    new { id = userId, full_name = request.FullName.Trim(), is_platform_admin = false, is_active = true },
                    returnRepresentation: false,
                    ct);
                if (!createProfile.IsSuccess)
                    return Result<AuthResponse>.Failure(new ApiError("PROFILE_CREATE_FAILED", "Erro ao criar perfil do usuário.", 502));
            }
        }
        else
        {
            if (string.IsNullOrWhiteSpace(request.FullName) || request.FullName.Trim().Length < 3)
                fieldErrors["fullName"] = ["Informe seu nome completo (mínimo 3 caracteres)."];

            var pwd = request.Password ?? string.Empty;
            if (pwd.Length < 8 || !pwd.Any(char.IsUpper) || !pwd.Any(char.IsDigit))
                fieldErrors["password"] = ["A senha deve ter no mínimo 8 caracteres, 1 letra maiúscula e 1 número."];

            if (request.Password != request.ConfirmPassword)
                fieldErrors["confirmPassword"] = ["As senhas não coincidem."];

            if (!request.AcceptedTerms)
                fieldErrors["acceptedTerms"] = ["Aceite os termos de uso e a política de privacidade (LGPD)."];

            if (fieldErrors.Count > 0)
                return Result<AuthResponse>.Failure(new ApiError("VALIDATION_ERROR", "Revise os campos destacados.", 400, fieldErrors));

            // Cria conta já confirmada no Supabase Auth (server-side com Secret Key)
            var created = await supabase.AdminCreateUserAsync(targetEmail, request.Password!, request.FullName.Trim(), ct);
            if (!created.IsSuccess || created.Data is null)
            {
                if ((int)created.StatusCode is 400 or 422 &&
                    created.RawError?.Contains("already", StringComparison.OrdinalIgnoreCase) == true)
                {
                    return Result<AuthResponse>.Failure(new ApiError(
                        "EMAIL_ALREADY_REGISTERED",
                        "Este e-mail já possui conta. Informe sua senha atual para vincular-se a esta escola.",
                        409,
                        new Dictionary<string, string[]>
                        {
                            ["password"] = ["Informe sua senha atual para vincular-se a esta escola."]
                        }));
                }

                return Result<AuthResponse>.Failure(new ApiError(
                    "AUTH_CREATE_FAILED",
                    "Não foi possível criar a conta no Supabase Auth.",
                    502));
            }

            newlyCreatedAuthId = created.Data.UserId;
            userId = created.Data.UserId;
            canonicalEmail = created.Data.Email;

            var createProfile = await supabase.PostAsync<object>(
                "users",
                new { id = userId, full_name = request.FullName.Trim(), is_platform_admin = false, is_active = true },
                returnRepresentation: false,
                ct);

            if (!createProfile.IsSuccess)
            {
                await supabase.AdminDeleteUserAsync(userId, ct);
                return Result<AuthResponse>.Failure(new ApiError("PROFILE_CREATE_FAILED", "Erro ao registrar perfil no banco.", 502));
            }
        }

        // 2. Vincula à escola e consome o convite
        var createMember = await supabase.PostAsync<object>(
            "tenant_members",
            new { tenant_id = invite.TenantId, user_id = userId, role = invite.TargetRole, is_active = true },
            returnRepresentation: false,
            ct);

        if (!createMember.IsSuccess)
        {
            if (newlyCreatedAuthId.HasValue)
                await supabase.AdminDeleteUserAsync(newlyCreatedAuthId.Value, ct);
            return Result<AuthResponse>.Failure(new ApiError("MEMBERSHIP_CREATE_FAILED", "Erro ao vincular conta à escola.", 502));
        }

        await supabase.PatchAsync<object>(
            $"tenant_invites?id=eq.{invite.Id}",
            new { uses_count = invite.UsesCount + 1 },
            returnRepresentation: false,
            ct);

        // Registra auditoria de quem utilizou o link de convite
        await supabase.PostAsync<object>(
            "tenant_invite_usages",
            new { invite_id = invite.Id, tenant_id = invite.TenantId, user_id = userId },
            returnRepresentation: false,
            ct,
            ignoreDuplicates: true);

        // 3. Se professor, vincula matérias selecionadas
        if (string.Equals(invite.TargetRole, "Teacher", StringComparison.OrdinalIgnoreCase) &&
            request.SubjectIds is { Count: > 0 })
        {
            var validIds = availableSubjects.Select(s => s.Id).ToHashSet();
            var rows = request.SubjectIds
                .Distinct()
                .Where(id => validIds.Contains(id))
                .Select(id => new { tenant_id = invite.TenantId, teacher_user_id = userId, subject_id = id })
                .ToList();

            if (rows.Count > 0)
            {
                await supabase.PostAsync<object>(
                    "teacher_subjects",
                    rows,
                    returnRepresentation: false,
                    ct,
                    ignoreDuplicates: true);
            }
        }

        return await BuildAuthSessionAsync(userId, canonicalEmail, rememberMe: true, invite.TenantId, ct);
    }

    public async Task RequestPasswordRecoveryAsync(ForgotPasswordRequest request, CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(request.Email) && IsValidEmail(request.Email))
            await supabase.SendPasswordRecoveryAsync(request.Email, ct);
    }

    private async Task<Result<InviteWithTenantRow>> FindUsableInviteAsync(string rawToken, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(rawToken))
            return Result<InviteWithTenantRow>.Failure(new ApiError("INVALID_INVITE", "Link de convite inválido.", 404));

        var hash = inviteTokenService.ComputeHash(rawToken);
        var resp = await supabase.GetAsync<List<InviteWithTenantRow>>(
            $"tenant_invites?token_hash=eq.{hash}&select=id,tenant_id,target_role,target_email,max_uses,uses_count,expires_at,revoked_at,tenant:tenants(id,name,slug,is_active)", ct);

        var invite = resp.IsSuccess ? resp.Data?.FirstOrDefault() : null;
        if (invite?.Tenant is null)
            return Result<InviteWithTenantRow>.Failure(new ApiError("INVALID_INVITE", "Convite não encontrado ou inválido.", 404));

        if (!invite.Tenant.IsActive)
            return Result<InviteWithTenantRow>.Failure(new ApiError("TENANT_INACTIVE", "A escola deste convite está inativa no momento.", 403));

        if (invite.RevokedAt is not null)
            return Result<InviteWithTenantRow>.Failure(new ApiError("INVITE_REVOKED", "Este link de convite foi revogado.", 410));

        if (invite.ExpiresAt <= DateTimeOffset.UtcNow)
            return Result<InviteWithTenantRow>.Failure(new ApiError("INVITE_EXPIRED", "Este link de convite expirou.", 410));

        if (invite.UsesCount >= invite.MaxUses)
            return Result<InviteWithTenantRow>.Failure(new ApiError("INVITE_EXHAUSTED", "Este link de convite atingiu o limite de utilizações.", 410));

        return Result<InviteWithTenantRow>.Success(invite);
    }

    private async Task<Result<AuthResponse>> BuildAuthSessionAsync(
        Guid userId,
        string email,
        bool rememberMe,
        Guid? preferredTenantId,
        CancellationToken ct)
    {
        var userResp = await supabase.GetAsync<List<UserRow>>(
            $"users?id=eq.{userId}&select=id,full_name,is_platform_admin,is_active", ct);

        if (!userResp.IsSuccess)
        {
            return Result<AuthResponse>.Failure(new ApiError(
                "DATABASE_ERROR",
                "Não foi possível consultar o banco no Supabase. Verifique a Supabase__SecretKey no api/.env.",
                502));
        }

        var user = userResp.Data?.FirstOrDefault();
        if (user is null)
        {
            return Result<AuthResponse>.Failure(new ApiError(
                "PROFILE_NOT_FOUND",
                "Conta autenticada no Supabase Auth, mas sem perfil cadastrado na tabela public.users.",
                403));
        }

        if (!user.IsActive)
            return Result<AuthResponse>.Failure(new ApiError("USER_INACTIVE", "Sua conta está inativa.", 403));

        if (user.IsPlatformAdmin)
        {
            var (adminToken, adminExp) = jwtTokenService.GeneratePlatformAdminToken(
                user.Id, user.FullName, email, rememberMe);

            return Result<AuthResponse>.Success(new AuthResponse(
                AccessToken: adminToken,
                ExpiresAt: adminExp,
                User: new AuthenticatedUserDto(user.Id, user.FullName, email, RoleNames.PlatformAdmin, true),
                Tenant: null,
                AvailableTenants: []));
        }

        var memResp = await supabase.GetAsync<List<MemberWithTenantRow>>(
            $"tenant_members?user_id=eq.{user.Id}&select=id,tenant_id,role,is_active,created_at,tenant:tenants(id,name,slug,is_active)&order=created_at.asc", ct);

        var allMemberships = memResp.Data ?? [];
        if (allMemberships.Count == 0)
            return Result<AuthResponse>.Failure(new ApiError("NO_TENANT_MEMBERSHIP", "Sua conta não está vinculada a nenhuma escola.", 403));

        var activeMemberships = allMemberships
            .Where(m => m.IsActive && m.Tenant is not null && m.Tenant.IsActive)
            .ToList();

        if (activeMemberships.Count == 0)
        {
            var anyActiveSchool = allMemberships.Any(m => m.Tenant is not null && m.Tenant.IsActive);
            return Result<AuthResponse>.Failure(anyActiveSchool
                ? new ApiError("MEMBER_INACTIVE", "Sua conta foi inativada pela direção da escola.", 403)
                : new ApiError("TENANT_INACTIVE", "O acesso da sua escola está temporariamente inativo. Contate a administração da plataforma.", 403));
        }

        var selected = preferredTenantId.HasValue
            ? activeMemberships.FirstOrDefault(m => m.TenantId == preferredTenantId.Value)
            : activeMemberships[0];

        if (selected?.Tenant is null)
            return Result<AuthResponse>.Failure(new ApiError("TENANT_ACCESS_DENIED", "Sem acesso ativo à escola selecionada.", 403));

        var (token, exp) = jwtTokenService.GenerateTenantAccessToken(
            user.Id,
            user.FullName,
            email,
            selected.Tenant.Id,
            selected.Tenant.Name,
            selected.Tenant.Slug,
            selected.Role,
            rememberMe);

        return Result<AuthResponse>.Success(new AuthResponse(
            AccessToken: token,
            ExpiresAt: exp,
            User: new AuthenticatedUserDto(user.Id, user.FullName, email, selected.Role.ToUpperInvariant(), false),
            Tenant: ToTenantDto(selected),
            AvailableTenants: activeMemberships.Select(ToTenantDto).ToList()));
    }

    private static AuthenticatedTenantDto ToTenantDto(MemberWithTenantRow m) =>
        new(m.Tenant!.Id, m.Tenant.Name, m.Tenant.Slug, m.Role.ToUpperInvariant());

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

    private sealed record IdRow([property: JsonPropertyName("id")] Guid Id);

    private sealed record UserRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("full_name")] string FullName,
        [property: JsonPropertyName("is_platform_admin")] bool IsPlatformAdmin,
        [property: JsonPropertyName("is_active")] bool IsActive
    );

    private sealed record TenantMiniRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("slug")] string Slug,
        [property: JsonPropertyName("is_active")] bool IsActive
    );

    private sealed record MemberWithTenantRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("tenant_id")] Guid TenantId,
        [property: JsonPropertyName("role")] string Role,
        [property: JsonPropertyName("is_active")] bool IsActive,
        [property: JsonPropertyName("created_at")] DateTimeOffset CreatedAt,
        [property: JsonPropertyName("tenant")] TenantMiniRow? Tenant
    );

    private sealed record InviteWithTenantRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("tenant_id")] Guid TenantId,
        [property: JsonPropertyName("target_role")] string TargetRole,
        [property: JsonPropertyName("target_email")] string? TargetEmail,
        [property: JsonPropertyName("max_uses")] int MaxUses,
        [property: JsonPropertyName("uses_count")] int UsesCount,
        [property: JsonPropertyName("expires_at")] DateTimeOffset ExpiresAt,
        [property: JsonPropertyName("revoked_at")] DateTimeOffset? RevokedAt,
        [property: JsonPropertyName("tenant")] TenantMiniRow? Tenant
    );

    private sealed record TeacherSubjectRow(
        [property: JsonPropertyName("subject")] SubjectMiniRow? Subject
    );

    private sealed record SubjectMiniRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("code")] string Code
    );
}
