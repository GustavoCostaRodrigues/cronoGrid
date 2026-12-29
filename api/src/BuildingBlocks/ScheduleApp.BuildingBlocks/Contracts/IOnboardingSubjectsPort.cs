namespace ScheduleApp.BuildingBlocks.Contracts;

public sealed record SubjectSummaryDto(Guid Id, string Name, string Code);

/// <summary>
/// Contrato inter-módulo (Modular Monolith): permite ao módulo Identity
/// consultar e vincular matérias do módulo Catalog no cadastro do professor via convite,
/// sem acoplamento direto entre DbContexts.
/// </summary>
public interface IOnboardingSubjectsPort
{
    Task<IReadOnlyList<SubjectSummaryDto>> GetActiveSubjectsForTenantAsync(Guid tenantId, CancellationToken ct);
    Task LinkTeacherSubjectsAsync(Guid tenantId, Guid userId, IReadOnlyCollection<Guid> subjectIds, CancellationToken ct);
    Task<IReadOnlyList<SubjectSummaryDto>> GetTeacherSubjectsAsync(Guid tenantId, Guid userId, CancellationToken ct);
}
