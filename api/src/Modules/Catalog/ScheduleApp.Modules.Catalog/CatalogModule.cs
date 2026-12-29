using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using ScheduleApp.BuildingBlocks.Modules;
using ScheduleApp.BuildingBlocks.Results;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.Modules.Catalog.Application;

namespace ScheduleApp.Modules.Catalog;

public sealed class CatalogModule : IModule
{
    public string Name => "Catalog";

    public void RegisterServices(IServiceCollection services, IConfiguration configuration)
    {
        services.AddScoped<ICatalogService, CatalogService>();
    }

    public void MapEndpoints(IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/catalog")
            .WithTags("Catalog")
            .RequireAuthorization(PolicyNames.TenantMember);

        // --- Matérias ---
        group.MapGet("/subjects", async (ITenantContext ctx, ICatalogService svc, CancellationToken ct) =>
            ToHttpResult(await svc.ListSubjectsAsync(ctx, ct), StatusCodes.Status200OK));

        group.MapPost("/subjects", async (CreateSubjectRequest request, ITenantContext ctx, ICatalogService svc, CancellationToken ct) =>
            ToHttpResult(await svc.CreateSubjectAsync(ctx, request, ct), StatusCodes.Status201Created))
            .RequireAuthorization(PolicyNames.TenantManagement);

        group.MapDelete("/subjects/{subjectId:guid}", async (Guid subjectId, ITenantContext ctx, ICatalogService svc, CancellationToken ct) =>
            ToHttpResult(await svc.DeleteSubjectAsync(ctx, subjectId, ct), StatusCodes.Status200OK))
            .RequireAuthorization(PolicyNames.TenantManagement);

        group.MapPut("/subjects/{subjectId:guid}/teachers", async (
            Guid subjectId,
            UpdateSubjectTeachersRequest request,
            ITenantContext ctx,
            ICatalogService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.UpdateSubjectTeachersAsync(ctx, subjectId, request, ct), StatusCodes.Status200OK))
            .RequireAuthorization(PolicyNames.TenantManagement);

        group.MapGet("/teachers", async (ITenantContext ctx, ICatalogService svc, CancellationToken ct) =>
            ToHttpResult(await svc.ListActiveTeachersAsync(ctx, ct), StatusCodes.Status200OK))
            .RequireAuthorization(PolicyNames.TenantManagement);

        // --- Turmas ---
        group.MapGet("/class-groups", async (ITenantContext ctx, ICatalogService svc, CancellationToken ct) =>
            ToHttpResult(await svc.ListClassGroupsAsync(ctx, ct), StatusCodes.Status200OK));

        group.MapPost("/class-groups", async (SaveClassGroupRequest request, ITenantContext ctx, ICatalogService svc, CancellationToken ct) =>
            ToHttpResult(await svc.CreateClassGroupAsync(ctx, request, ct), StatusCodes.Status201Created))
            .RequireAuthorization(PolicyNames.TenantManagement);

        group.MapPut("/class-groups/{classGroupId:guid}", async (
            Guid classGroupId,
            SaveClassGroupRequest request,
            ITenantContext ctx,
            ICatalogService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.UpdateClassGroupAsync(ctx, classGroupId, request, ct), StatusCodes.Status200OK))
            .RequireAuthorization(PolicyNames.TenantManagement);

        group.MapDelete("/class-groups/{classGroupId:guid}", async (Guid classGroupId, ITenantContext ctx, ICatalogService svc, CancellationToken ct) =>
            ToHttpResult(await svc.DeleteClassGroupAsync(ctx, classGroupId, ct), StatusCodes.Status200OK))
            .RequireAuthorization(PolicyNames.TenantManagement);
    }

    private static IResult ToHttpResult<T>(Result<T> result, int successStatusCode)
    {
        if (result.IsSuccess)
            return Results.Json(result.Value, statusCode: successStatusCode);

        var err = result.Error!;
        return Results.Json(
            new { code = err.Code, message = err.Message, fieldErrors = err.FieldErrors },
            statusCode: err.StatusCode);
    }
}
