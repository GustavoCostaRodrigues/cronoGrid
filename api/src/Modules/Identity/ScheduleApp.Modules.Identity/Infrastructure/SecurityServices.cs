using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using ScheduleApp.BuildingBlocks.Security;

namespace ScheduleApp.Modules.Identity.Infrastructure;

public interface IInviteTokenService
{
    (string RawToken, string TokenHash) GenerateToken();
    string ComputeHash(string rawToken);
}

public sealed class InviteTokenService : IInviteTokenService
{
    public (string RawToken, string TokenHash) GenerateToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(32);
        var rawToken = Convert.ToBase64String(bytes)
            .Replace('+', '-')
            .Replace('/', '_')
            .TrimEnd('=');

        return (rawToken, ComputeHash(rawToken));
    }

    public string ComputeHash(string rawToken)
    {
        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(rawToken.Trim()));
        return Convert.ToHexString(hashBytes).ToLowerInvariant();
    }
}

public interface IJwtTokenService
{
    (string Token, DateTimeOffset ExpiresAt) GeneratePlatformAdminToken(
        Guid userId,
        string fullName,
        string email,
        bool rememberMe);

    (string Token, DateTimeOffset ExpiresAt) GenerateTenantAccessToken(
        Guid userId,
        string fullName,
        string email,
        Guid tenantId,
        string tenantName,
        string tenantSlug,
        string role,
        bool rememberMe);
}

public sealed class JwtTokenService(IOptions<JwtOptions> options) : IJwtTokenService
{
    private readonly JwtOptions _options = options.Value;

    public (string Token, DateTimeOffset ExpiresAt) GeneratePlatformAdminToken(
        Guid userId,
        string fullName,
        string email,
        bool rememberMe)
    {
        // Admin da plataforma NÃO recebe tenant_id no token — isolamento estrito dos dados das escolas.
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, userId.ToString()),
            new(ClaimTypes.NameIdentifier, userId.ToString()),
            new(JwtRegisteredClaimNames.Email, email),
            new(ClaimTypes.Email, email),
            new(JwtRegisteredClaimNames.Name, fullName),
            new("platform_admin", "true"),
            new(ClaimTypes.Role, RoleNames.PlatformAdmin),
            new("role", RoleNames.PlatformAdmin),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString())
        };

        return IssueToken(claims, rememberMe);
    }

    public (string Token, DateTimeOffset ExpiresAt) GenerateTenantAccessToken(
        Guid userId,
        string fullName,
        string email,
        Guid tenantId,
        string tenantName,
        string tenantSlug,
        string role,
        bool rememberMe)
    {
        var roleName = role.ToUpperInvariant();
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, userId.ToString()),
            new(ClaimTypes.NameIdentifier, userId.ToString()),
            new(JwtRegisteredClaimNames.Email, email),
            new(ClaimTypes.Email, email),
            new(JwtRegisteredClaimNames.Name, fullName),
            new("platform_admin", "false"),
            new("tenant_id", tenantId.ToString()),
            new("tenant_name", tenantName),
            new("tenant_slug", tenantSlug),
            new(ClaimTypes.Role, roleName),
            new("role", roleName),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString())
        };

        return IssueToken(claims, rememberMe);
    }

    private (string Token, DateTimeOffset ExpiresAt) IssueToken(List<Claim> claims, bool rememberMe)
    {
        var keyBytes = Encoding.UTF8.GetBytes(_options.SigningKey);
        var credentials = new SigningCredentials(new SymmetricSecurityKey(keyBytes), SecurityAlgorithms.HmacSha256);

        var lifetimeMinutes = rememberMe ? Math.Max(_options.AccessTokenMinutes, 60 * 24 * 7) : _options.AccessTokenMinutes;
        var expiresAt = DateTimeOffset.UtcNow.AddMinutes(lifetimeMinutes);

        var token = new JwtSecurityToken(
            issuer: _options.Issuer,
            audience: _options.Audience,
            claims: claims,
            notBefore: DateTime.UtcNow,
            expires: expiresAt.UtcDateTime,
            signingCredentials: credentials);

        return (new JwtSecurityTokenHandler().WriteToken(token), expiresAt);
    }
}
