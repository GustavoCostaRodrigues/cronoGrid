using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using ScheduleApp.BuildingBlocks.Modules;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.Modules.Scheduling.Application;
using ScheduleApp.Modules.Scheduling.Infrastructure;

namespace ScheduleApp.Modules.Scheduling;

public sealed class SchedulingModule : IModule
{
    public string Name => "Scheduling";

    public void RegisterServices(IServiceCollection services, IConfiguration configuration)
    {
        services.AddSingleton<PythonSolverRunner>();
        services.AddScoped<ISchedulingService, SchedulingService>();
        services.AddScoped<ITeacherCommitmentsService, TeacherCommitmentsService>();
    }

    public void MapEndpoints(IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/scheduling")
            .WithTags("Scheduling")
            .RequireAuthorization(PolicyNames.TenantMember);

        group.MapGet("/health", () => Results.Ok(new { module = Name, status = "ready" }));

        // --- Grades Horárias ---
        group.MapGet("/class-groups/{classGroupId:guid}/schedule", async (
            Guid classGroupId,
            ITenantContext ctx,
            ISchedulingService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.GetClassScheduleAsync(ctx, classGroupId, ct)));

        group.MapPost("/class-groups/{classGroupId:guid}/generate", async (
            Guid classGroupId,
            GenerateScheduleRequest? request,
            ITenantContext ctx,
            ISchedulingService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.GenerateClassScheduleAsync(ctx, classGroupId, request ?? new GenerateScheduleRequest(), ct)))
            .RequireAuthorization(PolicyNames.TenantManagement);

        group.MapPut("/class-groups/{classGroupId:guid}/entries", async (
            Guid classGroupId,
            SaveManualScheduleRequest request,
            ITenantContext ctx,
            ISchedulingService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.SaveManualScheduleAsync(ctx, classGroupId, request, ct)))
            .RequireAuthorization(PolicyNames.TenantManagement);

        // --- Agenda Consolidada do Professor ---
        group.MapGet("/my-timetable", async (
            ITenantContext ctx,
            ITeacherCommitmentsService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.GetMyTimetableAsync(ctx, ct)));

        // --- Impedimentos dos Professores ---
        group.MapGet("/commitments", async (
            ITenantContext ctx,
            ITeacherCommitmentsService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.ListCommitmentsAsync(ctx, ct)));

        group.MapPost("/commitments", async (
            CreateCommitmentRequest request,
            ITenantContext ctx,
            ITeacherCommitmentsService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.CreateCommitmentAsync(ctx, request, ct)));

        group.MapPost("/commitments/{commitmentId:guid}/request-update", async (
            Guid commitmentId,
            RequestCommitmentUpdateRequest request,
            ITenantContext ctx,
            ITeacherCommitmentsService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.RequestCommitmentUpdateAsync(ctx, commitmentId, request, ct)));

        group.MapPost("/commitments/{commitmentId:guid}/request-delete", async (
            Guid commitmentId,
            RequestCommitmentDeleteRequest? request,
            ITenantContext ctx,
            ITeacherCommitmentsService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.RequestCommitmentDeleteAsync(ctx, commitmentId, request ?? new RequestCommitmentDeleteRequest(null), ct)));

        // --- Solicitações de Alteração (Matérias e Impedimentos) ---
        group.MapPost("/subjects/request-update", async (
            RequestSubjectsUpdateRequest request,
            ITenantContext ctx,
            ITeacherCommitmentsService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.RequestSubjectsUpdateAsync(ctx, request, ct)));

        group.MapGet("/change-requests", async (
            ITenantContext ctx,
            ITeacherCommitmentsService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.ListChangeRequestsAsync(ctx, ct)));

        group.MapPost("/change-requests/{requestId:guid}/review", async (
            Guid requestId,
            ReviewChangeRequestInput input,
            ITenantContext ctx,
            ITeacherCommitmentsService svc,
            CancellationToken ct) =>
            ToHttpResult(await svc.ReviewChangeRequestAsync(ctx, requestId, input, ct)))
            .RequireAuthorization(PolicyNames.TenantManagement);
    }

    private static IResult ToHttpResult<T>(SchedulingOutcome<T> outcome)
    {
        if (outcome.IsSuccess)
            return Results.Json(outcome.Value, statusCode: outcome.StatusCode);

        return Results.Json(
            new
            {
                code = outcome.ErrorCode,
                message = outcome.ErrorMessage,
                diagnostics = outcome.Diagnostics ?? []
            },
            statusCode: outcome.StatusCode);
    }
}
