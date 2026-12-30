using ScheduleApp.BuildingBlocks.Contracts;

namespace ScheduleApp.Modules.Identity.Application;

// --- Autenticação ---
public sealed record LoginRequest(
    string Email,
    string Password,
    bool RememberMe = false
);

public sealed record SwitchTenantRequest(Guid TenantId);

public sealed record AuthenticatedUserDto(
    Guid Id,
    string FullName,
    string Email,
    string Role,
    bool IsPlatformAdmin
);

public sealed record AuthenticatedTenantDto(
    Guid Id,
    string Name,
    string Slug,
    string Role
);

public sealed record AuthResponse(
    string AccessToken,
    DateTimeOffset ExpiresAt,
    AuthenticatedUserDto User,
    AuthenticatedTenantDto? Tenant,
    IReadOnlyList<AuthenticatedTenantDto> AvailableTenants
);

public sealed record SessionProfileResponse(
    AuthenticatedUserDto User,
    AuthenticatedTenantDto? Tenant,
    IReadOnlyList<AuthenticatedTenantDto> AvailableTenants,
    IReadOnlyList<SubjectSummaryDto> TeacherSubjects
);

// --- Admin da Plataforma (sem acesso a dados internos da escola) ---
public sealed record CreateSchoolRequest(string Name);

public sealed record UpdateSchoolStatusRequest(bool IsActive, string BillingStatus);

public sealed record PlatformSchoolSummaryDto(
    Guid Id,
    string Name,
    string Slug,
    bool IsActive,
    string BillingStatus,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt
);

public sealed record CreateDirectorInviteRequest(
    string? TargetEmail,
    int ExpiresInDays = 7
);

public sealed record PlatformDirectorInviteAuditDto(
    Guid Id,
    Guid TenantId,
    string SchoolName,
    string? TargetEmail,
    int MaxUses,
    int UsesCount,
    DateTimeOffset ExpiresAt,
    DateTimeOffset? RevokedAt,
    bool IsUsable,
    DateTimeOffset CreatedAt,
    InviteCreatorDto CreatedBy,
    IReadOnlyList<InviteUsageDto> Usages
);

// --- Gestão de Convites e Colaboradores da Escola ---
public sealed record CreateSchoolInviteRequest(
    string TargetRole, // "SUPERVISOR" ou "TEACHER"
    string? TargetEmail,
    int MaxUses = 1,
    int ExpiresInDays = 7
);

public sealed record CreatedInviteResponse(
    Guid InviteId,
    Guid TenantId,
    string SchoolName,
    string TargetRole,
    string? TargetEmail,
    int MaxUses,
    DateTimeOffset ExpiresAt,
    string Token,
    string InvitePath
);

public sealed record InviteCreatorDto(
    Guid UserId,
    string FullName,
    string Email
);

public sealed record InviteUsageDto(
    Guid UserId,
    string FullName,
    string Email,
    DateTimeOffset UsedAt
);

public sealed record SchoolInviteSummaryDto(
    Guid Id,
    string TargetRole,
    string? TargetEmail,
    int MaxUses,
    int UsesCount,
    DateTimeOffset ExpiresAt,
    DateTimeOffset? RevokedAt,
    bool IsUsable,
    DateTimeOffset CreatedAt,
    InviteCreatorDto CreatedBy,
    IReadOnlyList<InviteUsageDto> Usages
);

public sealed record SchoolMemberDto(
    Guid MemberId,
    Guid UserId,
    string FullName,
    string Email,
    string Role,
    bool IsActive,
    DateTimeOffset CreatedAt
);

public sealed record UpdateMemberStatusRequest(bool IsActive);

// --- Onboarding Público por Link de Convite ---
public sealed record InviteDetailsResponse(
    string SchoolName,
    string TargetRole,
    string? TargetEmail,
    DateTimeOffset ExpiresAt,
    IReadOnlyList<SubjectSummaryDto> AvailableSubjects
);

public sealed record AcceptInviteRequest(
    string FullName,
    string Email,
    string Password,
    string ConfirmPassword,
    bool AcceptedTerms,
    IReadOnlyList<Guid>? SubjectIds = null
);
