using System.Security.Claims;
using Microsoft.AspNetCore.Http;

namespace ScheduleApp.BuildingBlocks.Security;

public static class RoleNames
{
    public const string PlatformAdmin = "PLATFORM_ADMIN";
    public const string Director = "DIRECTOR";
    public const string Supervisor = "SUPERVISOR";
    public const string Teacher = "TEACHER";
}

public static class PolicyNames
{
    public const string PlatformAdminOnly = "PlatformAdminOnly";
    public const string TenantDirectorOnly = "TenantDirectorOnly";
    public const string TenantManagement = "TenantManagement";
    public const string TenantMember = "TenantMember";
}

public interface ITenantContext
{
    Guid? TenantId { get; }
    Guid? UserId { get; }
    string? Email { get; }
    string? Role { get; }
    bool IsPlatformAdmin { get; }
    bool IsAuthenticated { get; }
}

public sealed class JwtOptions
{
    public const string SectionName = "Jwt";

    public string Issuer { get; init; } = "ScheduleApp.Api";
    public string Audience { get; init; } = "ScheduleApp.Web";
    public string SigningKey { get; init; } = string.Empty;
    public int AccessTokenMinutes { get; init; } = 480;
}

public sealed class HttpTenantContext(IHttpContextAccessor httpContextAccessor) : ITenantContext
{
    private ClaimsPrincipal? Principal => httpContextAccessor.HttpContext?.User;

    public bool IsAuthenticated => Principal?.Identity?.IsAuthenticated == true;

    public bool IsPlatformAdmin => string.Equals(
        Principal?.FindFirst("platform_admin")?.Value,
        "true",
        StringComparison.OrdinalIgnoreCase);

    public Guid? TenantId => IsPlatformAdmin ? null : ParseGuidClaim("tenant_id");

    public Guid? UserId => ParseGuidClaim(ClaimTypes.NameIdentifier) ?? ParseGuidClaim("sub");

    public string? Email => Principal?.FindFirst(ClaimTypes.Email)?.Value
        ?? Principal?.FindFirst("email")?.Value;

    public string? Role => Principal?.FindFirst(ClaimTypes.Role)?.Value
        ?? Principal?.FindFirst("role")?.Value;

    private Guid? ParseGuidClaim(string claimType)
    {
        var raw = Principal?.FindFirst(claimType)?.Value;
        return Guid.TryParse(raw, out var id) ? id : null;
    }
}
