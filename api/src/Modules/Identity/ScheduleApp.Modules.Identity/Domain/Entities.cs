namespace ScheduleApp.Modules.Identity.Domain;

public enum UserRole
{
    Director = 1,
    Supervisor = 2,
    Teacher = 3
}

public enum BillingStatus
{
    Active = 1,
    PastDue = 2,
    Suspended = 3
}

public sealed class Tenant
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = string.Empty;
    public string Slug { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
    public BillingStatus BillingStatus { get; set; } = BillingStatus.Active;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;

    public ICollection<TenantMember> Members { get; set; } = new List<TenantMember>();
    public ICollection<TenantInvite> Invites { get; set; } = new List<TenantInvite>();
}

/// <summary>
/// Perfil de usuário em public.users.
/// O Id corresponde 1:1 a auth.users(id) no Supabase Auth — e-mail e senha ficam exclusivamente em auth.users.
/// </summary>
public sealed class User
{
    public Guid Id { get; set; }
    public string FullName { get; set; } = string.Empty;
    public bool IsPlatformAdmin { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;

    public ICollection<TenantMember> Memberships { get; set; } = new List<TenantMember>();
}

public sealed class TenantMember
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid TenantId { get; set; }
    public Guid UserId { get; set; }
    public UserRole Role { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;

    public Tenant Tenant { get; set; } = null!;
    public User User { get; set; } = null!;
}

public sealed class TenantInvite
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid TenantId { get; set; }
    public UserRole TargetRole { get; set; }
    public string? TargetEmail { get; set; }
    public string TokenHash { get; set; } = string.Empty;
    public int MaxUses { get; set; } = 1;
    public int UsesCount { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
    public Guid CreatedByUserId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;

    public Tenant Tenant { get; set; } = null!;
}
