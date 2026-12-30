using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using ScheduleApp.BuildingBlocks.Modules;
using ScheduleApp.BuildingBlocks.Results;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.Modules.Identity.Application;
using ScheduleApp.Modules.Identity.Infrastructure;

namespace ScheduleApp.Modules.Identity;

public sealed class IdentityModule : IModule
{
    public string Name => "Identity";

    public void RegisterServices(IServiceCollection services, IConfiguration configuration)
    {
        services.AddScoped<IInviteTokenService, InviteTokenService>();
        services.AddScoped<IJwtTokenService, JwtTokenService>();
        services.AddScoped<IAuthService, AuthService>();
        services.AddScoped<IPlatformAdminService, PlatformAdminService>();
        services.AddScoped<ISchoolAccessService, SchoolAccessService>();
    }

    public void MapEndpoints(IEndpointRouteBuilder endpoints)
    {
        // 1. Autenticação
        var auth = endpoints.MapGroup("/api/v1/auth").WithTags("Identity - Auth");

        auth.MapPost("/login", async (LoginRequest request, IAuthService authService, CancellationToken ct) =>
            ToHttpResult(await authService.LoginAsync(request, ct), StatusCodes.Status200OK))
            .AllowAnonymous();

        auth.MapPost("/forgot-password", async (ForgotPasswordRequest request, IAuthService authService, CancellationToken ct) =>
        {
            await authService.RequestPasswordRecoveryAsync(request, ct);
            return Results.Ok(new { message = "Se o e-mail estiver cadastrado, enviaremos instruções de redefinição." });
        }).AllowAnonymous();

        auth.MapGet("/me", async (ITenantContext ctx, IAuthService authService, CancellationToken ct) =>
            ToHttpResult(await authService.GetCurrentProfileAsync(ctx, ct), StatusCodes.Status200OK))
            .RequireAuthorization();

        auth.MapPost("/switch-tenant", async (
            SwitchTenantRequest request,
            ITenantContext ctx,
            IAuthService authService,
            CancellationToken ct) =>
        {
            if (ctx.UserId is null || ctx.IsPlatformAdmin)
                return Results.Forbid();

            return ToHttpResult(await authService.SwitchTenantAsync(ctx, request.TenantId, ct), StatusCodes.Status200OK);
        }).RequireAuthorization(PolicyNames.TenantMember);

        // 2. Onboarding Público por Link de Convite
        var invites = endpoints.MapGroup("/api/v1/invites").WithTags("Identity - Invites");

        invites.MapGet("/{token}", async (string token, IAuthService authService, CancellationToken ct) =>
            ToHttpResult(await authService.InspectInviteAsync(token, ct), StatusCodes.Status200OK))
            .AllowAnonymous();

        invites.MapPost("/{token}/accept", async (
            string token,
            AcceptInviteRequest request,
            IAuthService authService,
            CancellationToken ct) =>
            ToHttpResult(await authService.AcceptInviteAsync(token, request, ct), StatusCodes.Status201Created))
            .AllowAnonymous();

        // 3. Painel do Admin da Plataforma (somente gestão de escolas e convite de diretor)
        var platform = endpoints.MapGroup("/api/v1/platform/schools")
            .WithTags("Platform Admin")
            .RequireAuthorization(PolicyNames.PlatformAdminOnly);

        platform.MapGet("/", async (ITenantContext ctx, IPlatformAdminService svc, CancellationToken ct) =>
            ToHttpResult(await svc.ListSchoolsAsync(ctx, ct), StatusCodes.Status200OK));

        platform.MapPost("/", async (CreateSchoolRequest request, ITenantContext ctx, IPlatformAdminService svc, CancellationToken ct) =>
            ToHttpResult(await svc.CreateSchoolAsync(ctx, request, ct), StatusCodes.Status201Created));

        platform.MapPatch("/{schoolId:guid}/status", async (
            Guid schoolId,
            UpdateSchoolStatusRequest request,
            ITenantContext ctx,
            IPlatformAdminService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.UpdateSchoolStatusAsync(ctx, schoolId, request, ct), StatusCodes.Status200OK));

        platform.MapPost("/{schoolId:guid}/director-invites", async (
            Guid schoolId,
            CreateDirectorInviteRequest request,
            ITenantContext ctx,
            IPlatformAdminService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.CreateDirectorInviteAsync(ctx, schoolId, request, ct), StatusCodes.Status201Created));

        var platformInvites = endpoints.MapGroup("/api/v1/platform/director-invites")
            .WithTags("Platform Admin")
            .RequireAuthorization(PolicyNames.PlatformAdminOnly);

        platformInvites.MapGet("/", async (ITenantContext ctx, IPlatformAdminService svc, CancellationToken ct) =>
            ToHttpResult(await svc.ListDirectorInvitesAsync(ctx, ct), StatusCodes.Status200OK));

        platformInvites.MapDelete("/{inviteId:guid}", async (
            Guid inviteId,
            ITenantContext ctx,
            IPlatformAdminService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.RevokeDirectorInviteAsync(ctx, inviteId, ct), StatusCodes.Status200OK));

        // 4. Gestão da Escola (Diretores e Supervisores)
        var school = endpoints.MapGroup("/api/v1/school")
            .WithTags("School Access")
            .RequireAuthorization(PolicyNames.TenantManagement);

        school.MapGet("/invites", async (ITenantContext ctx, ISchoolAccessService svc, CancellationToken ct) =>
            ToHttpResult(await svc.ListInvitesAsync(ctx, ct), StatusCodes.Status200OK));

        school.MapPost("/invites", async (
            CreateSchoolInviteRequest request,
            ITenantContext ctx,
            ISchoolAccessService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.CreateInviteAsync(ctx, request, ct), StatusCodes.Status201Created));

        school.MapDelete("/invites/{inviteId:guid}", async (
            Guid inviteId,
            ITenantContext ctx,
            ISchoolAccessService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.RevokeInviteAsync(ctx, inviteId, ct), StatusCodes.Status200OK));

        school.MapGet("/members", async (ITenantContext ctx, ISchoolAccessService svc, CancellationToken ct) =>
            ToHttpResult(await svc.ListMembersAsync(ctx, ct), StatusCodes.Status200OK));

        school.MapPatch("/members/{memberId:guid}/status", async (
            Guid memberId,
            UpdateMemberStatusRequest request,
            ITenantContext ctx,
            ISchoolAccessService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.UpdateMemberStatusAsync(ctx, memberId, request, ct), StatusCodes.Status200OK))
            .RequireAuthorization(PolicyNames.TenantDirectorOnly);
    }

    private static IResult ToHttpResult<T>(Result<T> result, int successStatusCode)
    {
        if (result.IsSuccess)
            return Results.Json(result.Value, statusCode: successStatusCode);

        var err = result.Error!;
        return Results.Json(
            new
            {
                code = err.Code,
                message = err.Message,
                fieldErrors = err.FieldErrors
            },
            statusCode: err.StatusCode);
    }
}
