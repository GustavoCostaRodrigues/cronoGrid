using System.Text.Json;
using System.Text.Json.Serialization;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.BuildingBlocks.Supabase;

namespace ScheduleApp.Modules.Scheduling.Application;

public interface ITeacherCommitmentsService
{
    Task<SchedulingOutcome<IReadOnlyList<TeacherCommitmentDto>>> ListCommitmentsAsync(ITenantContext ctx, CancellationToken ct);
    Task<SchedulingOutcome<TeacherCommitmentDto>> CreateCommitmentAsync(ITenantContext ctx, CreateCommitmentRequest request, CancellationToken ct);
    Task<SchedulingOutcome<TeacherChangeRequestDto>> RequestCommitmentUpdateAsync(ITenantContext ctx, Guid commitmentId, RequestCommitmentUpdateRequest request, CancellationToken ct);
    Task<SchedulingOutcome<TeacherChangeRequestDto>> RequestCommitmentDeleteAsync(ITenantContext ctx, Guid commitmentId, RequestCommitmentDeleteRequest request, CancellationToken ct);
    Task<SchedulingOutcome<TeacherChangeRequestDto>> RequestSubjectsUpdateAsync(ITenantContext ctx, RequestSubjectsUpdateRequest request, CancellationToken ct);
    Task<SchedulingOutcome<IReadOnlyList<TeacherChangeRequestDto>>> ListChangeRequestsAsync(ITenantContext ctx, CancellationToken ct);
    Task<SchedulingOutcome<TeacherChangeRequestDto>> ReviewChangeRequestAsync(ITenantContext ctx, Guid requestId, ReviewChangeRequestInput input, CancellationToken ct);
    Task<SchedulingOutcome<TeacherTimetableResponse>> GetMyTimetableAsync(ITenantContext ctx, CancellationToken ct);
}

public sealed class TeacherCommitmentsService(SupabaseApiClient supabase) : ITeacherCommitmentsService
{
    private static readonly JsonSerializerOptions CamelJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    public async Task<SchedulingOutcome<IReadOnlyList<TeacherCommitmentDto>>> ListCommitmentsAsync(
        ITenantContext ctx,
        CancellationToken ct)
    {
        var access = await ResolveMembershipAsync(ctx, ct);
        if (!access.IsSuccess)
            return SchedulingOutcome<IReadOnlyList<TeacherCommitmentDto>>.Fail(access.ErrorCode!, access.ErrorMessage!, access.StatusCode);

        var member = access.Value!;
        var tenantId = ctx.TenantId!.Value;
        var isManager = IsManager(member.Role);

        var filter = isManager
            ? $"teacher_commitments?tenant_id=eq.{tenantId}&is_active=eq.true&select=id,teacher_user_id,title,days_of_week,start_time,end_time,created_at,updated_at&order=start_time.asc"
            : $"teacher_commitments?tenant_id=eq.{tenantId}&teacher_user_id=eq.{ctx.UserId!.Value}&is_active=eq.true&select=id,teacher_user_id,title,days_of_week,start_time,end_time,created_at,updated_at&order=start_time.asc";

        var commTask = supabase.GetAsync<List<CommitmentRow>>(filter, ct);
        var pendingTask = supabase.GetAsync<List<PendingTargetRow>>(
            $"teacher_change_requests?tenant_id=eq.{tenantId}&status=eq.PENDING&target_commitment_id=not.is.null&select=target_commitment_id", ct);
        var activeTeachersTask = supabase.GetAsync<List<MemberUserIdRow>>(
            $"tenant_members?tenant_id=eq.{tenantId}&role=eq.Teacher&is_active=eq.true&select=user_id", ct);

        await Task.WhenAll(commTask, pendingTask, activeTeachersTask);

        if (!commTask.Result.IsSuccess)
        {
            return SchedulingOutcome<IReadOnlyList<TeacherCommitmentDto>>.Fail(
                "QUERY_FAILED",
                "Erro ao consultar impedimentos. Verifique se a migration 003 foi executada no Supabase.",
                502);
        }

        var activeTeacherIds = (activeTeachersTask.Result.Data ?? []).Select(m => m.UserId).ToHashSet();
        var pendingTargets = (pendingTask.Result.Data ?? [])
            .Where(p => p.TargetCommitmentId.HasValue)
            .Select(p => p.TargetCommitmentId!.Value)
            .ToHashSet();

        var rows = (commTask.Result.Data ?? [])
            .Where(c => !isManager || activeTeacherIds.Contains(c.TeacherUserId))
            .ToList();

        var userNames = await LoadUserNamesAsync(rows.Select(r => r.TeacherUserId), ct);

        var dtos = rows
            .Select(r => new TeacherCommitmentDto(
                r.Id,
                r.TeacherUserId,
                userNames.GetValueOrDefault(r.TeacherUserId, "Professor"),
                r.Title,
                (r.DaysOfWeek ?? []).Distinct().OrderBy(d => d).ToList(),
                ClassSlotCalculator.FormatTime(r.StartTime),
                ClassSlotCalculator.FormatTime(r.EndTime),
                pendingTargets.Contains(r.Id),
                r.CreatedAt,
                r.UpdatedAt))
            .OrderBy(c => c.TeacherName, StringComparer.CurrentCultureIgnoreCase)
            .ThenBy(c => c.DaysOfWeek.FirstOrDefault())
            .ThenBy(c => c.StartTime)
            .ToList();

        return SchedulingOutcome<IReadOnlyList<TeacherCommitmentDto>>.Ok(dtos);
    }

    public async Task<SchedulingOutcome<TeacherCommitmentDto>> CreateCommitmentAsync(
        ITenantContext ctx,
        CreateCommitmentRequest request,
        CancellationToken ct)
    {
        var access = await ResolveMembershipAsync(ctx, ct);
        if (!access.IsSuccess)
            return SchedulingOutcome<TeacherCommitmentDto>.Fail(access.ErrorCode!, access.ErrorMessage!, access.StatusCode);

        if (!string.Equals(access.Value!.Role, "Teacher", StringComparison.OrdinalIgnoreCase))
            return SchedulingOutcome<TeacherCommitmentDto>.Fail("FORBIDDEN", "Apenas professores cadastram seus próprios impedimentos.", 403);

        var validationError = ValidateCommitmentFields(request.Title, request.DaysOfWeek, request.StartTime, request.EndTime);
        if (validationError is not null)
            return SchedulingOutcome<TeacherCommitmentDto>.Fail("VALIDATION_ERROR", validationError, 400);

        var tenantId = ctx.TenantId!.Value;
        var userId = ctx.UserId!.Value;
        var days = request.DaysOfWeek.Distinct().OrderBy(d => d).ToArray();

        var createResp = await supabase.PostAsync<List<CommitmentRow>>(
            "teacher_commitments",
            new
            {
                tenant_id = tenantId,
                teacher_user_id = userId,
                title = request.Title.Trim(),
                days_of_week = days,
                start_time = request.StartTime.Trim(),
                end_time = request.EndTime.Trim(),
                is_active = true
            },
            returnRepresentation: true,
            ct);

        if (!createResp.IsSuccess || createResp.Data is not { Count: > 0 })
            return SchedulingOutcome<TeacherCommitmentDto>.Fail("CREATE_FAILED", "Não foi possível cadastrar o impedimento.", 502);

        var created = createResp.Data[0];
        var names = await LoadUserNamesAsync([userId], ct);

        return SchedulingOutcome<TeacherCommitmentDto>.Ok(
            new TeacherCommitmentDto(
                created.Id,
                created.TeacherUserId,
                names.GetValueOrDefault(userId, "Professor"),
                created.Title,
                (created.DaysOfWeek ?? []).Distinct().OrderBy(d => d).ToList(),
                ClassSlotCalculator.FormatTime(created.StartTime),
                ClassSlotCalculator.FormatTime(created.EndTime),
                false,
                created.CreatedAt,
                created.UpdatedAt),
            201);
    }

    public async Task<SchedulingOutcome<TeacherChangeRequestDto>> RequestCommitmentUpdateAsync(
        ITenantContext ctx,
        Guid commitmentId,
        RequestCommitmentUpdateRequest request,
        CancellationToken ct)
    {
        var access = await ResolveMembershipAsync(ctx, ct);
        if (!access.IsSuccess)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail(access.ErrorCode!, access.ErrorMessage!, access.StatusCode);

        if (!string.Equals(access.Value!.Role, "Teacher", StringComparison.OrdinalIgnoreCase))
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("FORBIDDEN", "Apenas o professor pode solicitar alteração do seu impedimento.", 403);

        var validationError = ValidateCommitmentFields(request.Title, request.DaysOfWeek, request.StartTime, request.EndTime);
        if (validationError is not null)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("VALIDATION_ERROR", validationError, 400);

        var tenantId = ctx.TenantId!.Value;
        var userId = ctx.UserId!.Value;

        var existingResp = await supabase.GetAsync<List<CommitmentRow>>(
            $"teacher_commitments?id=eq.{commitmentId}&tenant_id=eq.{tenantId}&teacher_user_id=eq.{userId}&is_active=eq.true&select=id,teacher_user_id,title,days_of_week,start_time,end_time,created_at,updated_at", ct);
        var current = existingResp.Data?.FirstOrDefault();
        if (current is null)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("NOT_FOUND", "Impedimento não encontrado.", 404);

        var pendingCheck = await supabase.GetAsync<List<IdRow>>(
            $"teacher_change_requests?tenant_id=eq.{tenantId}&teacher_user_id=eq.{userId}&target_commitment_id=eq.{commitmentId}&status=eq.PENDING&select=id", ct);
        if (pendingCheck.Data is { Count: > 0 })
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("ALREADY_PENDING", "Já existe uma solicitação pendente para este impedimento.", 409);

        var currentData = new
        {
            title = current.Title,
            daysOfWeek = (current.DaysOfWeek ?? []).Distinct().OrderBy(d => d).ToArray(),
            startTime = ClassSlotCalculator.FormatTime(current.StartTime),
            endTime = ClassSlotCalculator.FormatTime(current.EndTime)
        };

        var proposedData = new
        {
            title = request.Title.Trim(),
            daysOfWeek = request.DaysOfWeek.Distinct().OrderBy(d => d).ToArray(),
            startTime = ClassSlotCalculator.FormatTime(request.StartTime.Trim()),
            endTime = ClassSlotCalculator.FormatTime(request.EndTime.Trim())
        };

        return await InsertChangeRequestAsync(
            tenantId,
            userId,
            "COMMITMENT_UPDATE",
            commitmentId,
            currentData,
            proposedData,
            request.TeacherNotes,
            ct);
    }

    public async Task<SchedulingOutcome<TeacherChangeRequestDto>> RequestCommitmentDeleteAsync(
        ITenantContext ctx,
        Guid commitmentId,
        RequestCommitmentDeleteRequest request,
        CancellationToken ct)
    {
        var access = await ResolveMembershipAsync(ctx, ct);
        if (!access.IsSuccess)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail(access.ErrorCode!, access.ErrorMessage!, access.StatusCode);

        if (!string.Equals(access.Value!.Role, "Teacher", StringComparison.OrdinalIgnoreCase))
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("FORBIDDEN", "Apenas o professor pode solicitar remoção do seu impedimento.", 403);

        var tenantId = ctx.TenantId!.Value;
        var userId = ctx.UserId!.Value;

        var existingResp = await supabase.GetAsync<List<CommitmentRow>>(
            $"teacher_commitments?id=eq.{commitmentId}&tenant_id=eq.{tenantId}&teacher_user_id=eq.{userId}&is_active=eq.true&select=id,teacher_user_id,title,days_of_week,start_time,end_time,created_at,updated_at", ct);
        var current = existingResp.Data?.FirstOrDefault();
        if (current is null)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("NOT_FOUND", "Impedimento não encontrado.", 404);

        var pendingCheck = await supabase.GetAsync<List<IdRow>>(
            $"teacher_change_requests?tenant_id=eq.{tenantId}&teacher_user_id=eq.{userId}&target_commitment_id=eq.{commitmentId}&status=eq.PENDING&select=id", ct);
        if (pendingCheck.Data is { Count: > 0 })
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("ALREADY_PENDING", "Já existe uma solicitação pendente para este impedimento.", 409);

        var currentData = new
        {
            title = current.Title,
            daysOfWeek = (current.DaysOfWeek ?? []).Distinct().OrderBy(d => d).ToArray(),
            startTime = ClassSlotCalculator.FormatTime(current.StartTime),
            endTime = ClassSlotCalculator.FormatTime(current.EndTime)
        };

        return await InsertChangeRequestAsync(
            tenantId,
            userId,
            "COMMITMENT_DELETE",
            commitmentId,
            currentData,
            new { },
            request.TeacherNotes,
            ct);
    }

    public async Task<SchedulingOutcome<TeacherChangeRequestDto>> RequestSubjectsUpdateAsync(
        ITenantContext ctx,
        RequestSubjectsUpdateRequest request,
        CancellationToken ct)
    {
        var access = await ResolveMembershipAsync(ctx, ct);
        if (!access.IsSuccess)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail(access.ErrorCode!, access.ErrorMessage!, access.StatusCode);

        if (!string.Equals(access.Value!.Role, "Teacher", StringComparison.OrdinalIgnoreCase))
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("FORBIDDEN", "Apenas professores podem solicitar alteração das suas matérias.", 403);

        var requestedIds = (request.SubjectIds ?? []).Distinct().ToList();
        if (requestedIds.Count == 0)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("VALIDATION_ERROR", "Selecione ao menos uma matéria.", 400);

        var tenantId = ctx.TenantId!.Value;
        var userId = ctx.UserId!.Value;

        var pendingCheck = await supabase.GetAsync<List<IdRow>>(
            $"teacher_change_requests?tenant_id=eq.{tenantId}&teacher_user_id=eq.{userId}&request_type=eq.SUBJECTS_UPDATE&status=eq.PENDING&select=id", ct);
        if (pendingCheck.Data is { Count: > 0 })
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("ALREADY_PENDING", "Você já possui uma solicitação pendente de alteração de matérias.", 409);

        var allSubjectsTask = supabase.GetAsync<List<SubjectRow>>(
            $"subjects?tenant_id=eq.{tenantId}&is_active=eq.true&select=id,name,code&order=name.asc", ct);
        var currentLinksTask = supabase.GetAsync<List<TeacherSubjectIdRow>>(
            $"teacher_subjects?tenant_id=eq.{tenantId}&teacher_user_id=eq.{userId}&select=subject_id", ct);

        await Task.WhenAll(allSubjectsTask, currentLinksTask);

        var subjectsById = (allSubjectsTask.Result.Data ?? []).ToDictionary(s => s.Id);
        var validProposed = requestedIds
            .Where(subjectsById.ContainsKey)
            .Select(id => subjectsById[id])
            .OrderBy(s => s.Name)
            .ToList();

        if (validProposed.Count == 0)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("VALIDATION_ERROR", "Nenhuma das matérias informadas está ativa na escola.", 400);

        var currentSubjects = (currentLinksTask.Result.Data ?? [])
            .Where(l => subjectsById.ContainsKey(l.SubjectId))
            .Select(l => subjectsById[l.SubjectId])
            .OrderBy(s => s.Name)
            .ToList();

        var currentData = new
        {
            subjects = currentSubjects.Select(s => new { id = s.Id, name = s.Name, code = s.Code }).ToArray()
        };
        var proposedData = new
        {
            subjects = validProposed.Select(s => new { id = s.Id, name = s.Name, code = s.Code }).ToArray()
        };

        return await InsertChangeRequestAsync(
            tenantId,
            userId,
            "SUBJECTS_UPDATE",
            null,
            currentData,
            proposedData,
            request.TeacherNotes,
            ct);
    }

    public async Task<SchedulingOutcome<IReadOnlyList<TeacherChangeRequestDto>>> ListChangeRequestsAsync(
        ITenantContext ctx,
        CancellationToken ct)
    {
        var access = await ResolveMembershipAsync(ctx, ct);
        if (!access.IsSuccess)
            return SchedulingOutcome<IReadOnlyList<TeacherChangeRequestDto>>.Fail(access.ErrorCode!, access.ErrorMessage!, access.StatusCode);

        var tenantId = ctx.TenantId!.Value;
        var isManager = IsManager(access.Value!.Role);

        var query = isManager
            ? $"teacher_change_requests?tenant_id=eq.{tenantId}&select=id,teacher_user_id,request_type,target_commitment_id,current_data_json,proposed_data_json,teacher_notes,status,reviewed_by_user_id,review_notes,created_at,reviewed_at&order=created_at.desc"
            : $"teacher_change_requests?tenant_id=eq.{tenantId}&teacher_user_id=eq.{ctx.UserId!.Value}&select=id,teacher_user_id,request_type,target_commitment_id,current_data_json,proposed_data_json,teacher_notes,status,reviewed_by_user_id,review_notes,created_at,reviewed_at&order=created_at.desc";

        var resp = await supabase.GetAsync<List<ChangeRequestRow>>(query, ct);
        if (!resp.IsSuccess)
            return SchedulingOutcome<IReadOnlyList<TeacherChangeRequestDto>>.Fail("QUERY_FAILED", "Não foi possível consultar solicitações.", 502);

        var rows = resp.Data ?? [];
        var userIds = rows
            .Select(r => r.TeacherUserId)
            .Concat(rows.Where(r => r.ReviewedByUserId.HasValue).Select(r => r.ReviewedByUserId!.Value));
        var names = await LoadUserNamesAsync(userIds, ct);

        var list = rows
            .OrderBy(r => r.Status == "PENDING" ? 0 : 1)
            .ThenByDescending(r => r.CreatedAt)
            .Select(r => ToDto(r, names))
            .ToList();

        return SchedulingOutcome<IReadOnlyList<TeacherChangeRequestDto>>.Ok(list);
    }

    public async Task<SchedulingOutcome<TeacherChangeRequestDto>> ReviewChangeRequestAsync(
        ITenantContext ctx,
        Guid requestId,
        ReviewChangeRequestInput input,
        CancellationToken ct)
    {
        var access = await ResolveMembershipAsync(ctx, ct);
        if (!access.IsSuccess)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail(access.ErrorCode!, access.ErrorMessage!, access.StatusCode);

        if (!IsManager(access.Value!.Role))
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("FORBIDDEN", "Apenas diretores e supervisores podem analisar solicitações.", 403);

        var decision = (input.Decision ?? string.Empty).Trim().ToUpperInvariant();
        if (decision is not ("APPROVED" or "REJECTED"))
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("VALIDATION_ERROR", "Decisão inválida. Informe APPROVED ou REJECTED.", 400);

        var notes = string.IsNullOrWhiteSpace(input.ReviewNotes) ? null : input.ReviewNotes.Trim();
        if (decision == "REJECTED" && (notes is null || notes.Length < 3))
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("VALIDATION_ERROR", "Informe uma justificativa ao reprovar a solicitação.", 400);

        var tenantId = ctx.TenantId!.Value;
        var existingResp = await supabase.GetAsync<List<ChangeRequestRow>>(
            $"teacher_change_requests?id=eq.{requestId}&tenant_id=eq.{tenantId}&select=id,teacher_user_id,request_type,target_commitment_id,current_data_json,proposed_data_json,teacher_notes,status,reviewed_by_user_id,review_notes,created_at,reviewed_at", ct);

        var reqRow = existingResp.Data?.FirstOrDefault();
        if (reqRow is null)
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("NOT_FOUND", "Solicitação não encontrada.", 404);

        if (!string.Equals(reqRow.Status, "PENDING", StringComparison.OrdinalIgnoreCase))
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("ALREADY_REVIEWED", "Esta solicitação já foi analisada anteriormente.", 409);

        if (decision == "APPROVED")
        {
            var applyError = await ApplyApprovedChangeAsync(tenantId, reqRow, ct);
            if (applyError is not null)
                return SchedulingOutcome<TeacherChangeRequestDto>.Fail("APPLY_FAILED", applyError, 502);
        }

        var patchResp = await supabase.PatchAsync<List<ChangeRequestRow>>(
            $"teacher_change_requests?id=eq.{requestId}&tenant_id=eq.{tenantId}",
            new
            {
                status = decision,
                reviewed_by_user_id = ctx.UserId!.Value,
                review_notes = notes,
                reviewed_at = DateTimeOffset.UtcNow
            },
            returnRepresentation: true,
            ct);

        if (!patchResp.IsSuccess || patchResp.Data is not { Count: > 0 })
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("UPDATE_FAILED", "Não foi possível atualizar o status da solicitação.", 502);

        var updated = patchResp.Data[0];
        var names = await LoadUserNamesAsync(
            [updated.TeacherUserId, updated.ReviewedByUserId ?? ctx.UserId!.Value], ct);

        return SchedulingOutcome<TeacherChangeRequestDto>.Ok(ToDto(updated, names));
    }

    public async Task<SchedulingOutcome<TeacherTimetableResponse>> GetMyTimetableAsync(
        ITenantContext ctx,
        CancellationToken ct)
    {
        var access = await ResolveMembershipAsync(ctx, ct);
        if (!access.IsSuccess)
            return SchedulingOutcome<TeacherTimetableResponse>.Fail(access.ErrorCode!, access.ErrorMessage!, access.StatusCode);

        var tenantId = ctx.TenantId!.Value;
        var userId = ctx.UserId!.Value;

        var entriesTask = supabase.GetAsync<List<MyTimetableEntryRow>>(
            $"class_schedule_entries?tenant_id=eq.{tenantId}&teacher_user_id=eq.{userId}&select=class_group_id,subject_id,day_of_week,period_index,start_time,end_time,subject:subjects(name,code)&order=day_of_week.asc,start_time.asc", ct);
        var groupsTask = supabase.GetAsync<List<ClassGroupMiniRow>>(
            $"class_groups?tenant_id=eq.{tenantId}&is_active=eq.true&select=id,name", ct);

        await Task.WhenAll(entriesTask, groupsTask);

        if (!entriesTask.Result.IsSuccess)
            return SchedulingOutcome<TeacherTimetableResponse>.Fail("QUERY_FAILED", "Erro ao consultar sua agenda de aulas.", 502);

        var activeGroups = (groupsTask.Result.Data ?? []).ToDictionary(g => g.Id, g => g.Name);

        var lessons = (entriesTask.Result.Data ?? [])
            .Where(e => activeGroups.ContainsKey(e.ClassGroupId))
            .Select(e => new TeacherTimetableLessonDto(
                e.ClassGroupId,
                activeGroups[e.ClassGroupId],
                e.SubjectId,
                e.Subject?.Name ?? "Disciplina",
                e.Subject?.Code ?? "DIS",
                e.DayOfWeek,
                e.PeriodIndex,
                ClassSlotCalculator.FormatTime(e.StartTime),
                ClassSlotCalculator.FormatTime(e.EndTime)))
            .OrderBy(l => l.DayOfWeek)
            .ThenBy(l => l.StartTime)
            .ThenBy(l => l.ClassGroupName)
            .ToList();

        return SchedulingOutcome<TeacherTimetableResponse>.Ok(new TeacherTimetableResponse(lessons));
    }

    private async Task<string?> ApplyApprovedChangeAsync(Guid tenantId, ChangeRequestRow reqRow, CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;

        if (reqRow.RequestType == "COMMITMENT_UPDATE")
        {
            if (!reqRow.TargetCommitmentId.HasValue)
                return "Impedimento alvo não encontrado na solicitação.";

            var proposed = JsonSerializer.Deserialize<ProposedCommitmentPayload>(
                reqRow.ProposedDataJson.GetRawText(), CamelJson);
            if (proposed is null)
                return "Dados propostos inválidos para atualização do impedimento.";

            var patchResp = await supabase.PatchAsync<object>(
                $"teacher_commitments?id=eq.{reqRow.TargetCommitmentId.Value}&tenant_id=eq.{tenantId}",
                new
                {
                    title = proposed.Title.Trim(),
                    days_of_week = proposed.DaysOfWeek.Distinct().OrderBy(d => d).ToArray(),
                    start_time = proposed.StartTime,
                    end_time = proposed.EndTime,
                    updated_at = now
                },
                returnRepresentation: false,
                ct);

            return patchResp.IsSuccess ? null : "Falha ao atualizar o impedimento aprovado.";
        }

        if (reqRow.RequestType == "COMMITMENT_DELETE")
        {
            if (!reqRow.TargetCommitmentId.HasValue)
                return "Impedimento alvo não encontrado na solicitação.";

            var patchResp = await supabase.PatchAsync<object>(
                $"teacher_commitments?id=eq.{reqRow.TargetCommitmentId.Value}&tenant_id=eq.{tenantId}",
                new { is_active = false, updated_at = now },
                returnRepresentation: false,
                ct);

            return patchResp.IsSuccess ? null : "Falha ao remover o impedimento aprovado.";
        }

        if (reqRow.RequestType == "SUBJECTS_UPDATE")
        {
            var proposed = JsonSerializer.Deserialize<ProposedSubjectsPayload>(
                reqRow.ProposedDataJson.GetRawText(), CamelJson);
            var subjectIds = (proposed?.Subjects ?? []).Select(s => s.Id).Distinct().ToList();
            if (subjectIds.Count == 0)
                return "Lista de matérias proposta está vazia.";

            var activeResp = await supabase.GetAsync<List<IdRow>>(
                $"subjects?tenant_id=eq.{tenantId}&is_active=eq.true&select=id", ct);
            var activeIds = (activeResp.Data ?? []).Select(s => s.Id).ToHashSet();
            var validIds = subjectIds.Where(activeIds.Contains).ToList();

            await supabase.DeleteAsync(
                $"teacher_subjects?tenant_id=eq.{tenantId}&teacher_user_id=eq.{reqRow.TeacherUserId}", ct);

            if (validIds.Count > 0)
            {
                var rows = validIds.Select(sid => new
                {
                    tenant_id = tenantId,
                    teacher_user_id = reqRow.TeacherUserId,
                    subject_id = sid
                }).ToList();

                var postResp = await supabase.PostAsync<object>("teacher_subjects", rows, returnRepresentation: false, ct, ignoreDuplicates: true);
                if (!postResp.IsSuccess)
                    return "Falha ao atualizar os vínculos de matérias do professor.";
            }

            return null;
        }

        return "Tipo de solicitação não suportado.";
    }

    private async Task<SchedulingOutcome<TeacherChangeRequestDto>> InsertChangeRequestAsync(
        Guid tenantId,
        Guid teacherUserId,
        string requestType,
        Guid? targetCommitmentId,
        object currentData,
        object proposedData,
        string? teacherNotes,
        CancellationToken ct)
    {
        var createResp = await supabase.PostAsync<List<ChangeRequestRow>>(
            "teacher_change_requests",
            new
            {
                tenant_id = tenantId,
                teacher_user_id = teacherUserId,
                request_type = requestType,
                target_commitment_id = targetCommitmentId,
                current_data_json = currentData,
                proposed_data_json = proposedData,
                teacher_notes = string.IsNullOrWhiteSpace(teacherNotes) ? null : teacherNotes.Trim(),
                status = "PENDING"
            },
            returnRepresentation: true,
            ct);

        if (!createResp.IsSuccess || createResp.Data is not { Count: > 0 })
            return SchedulingOutcome<TeacherChangeRequestDto>.Fail("CREATE_FAILED", "Não foi possível registrar a solicitação.", 502);

        var created = createResp.Data[0];
        var names = await LoadUserNamesAsync([teacherUserId], ct);
        return SchedulingOutcome<TeacherChangeRequestDto>.Ok(ToDto(created, names), 201);
    }

    private async Task<Dictionary<Guid, string>> LoadUserNamesAsync(IEnumerable<Guid> userIds, CancellationToken ct)
    {
        var ids = userIds.Distinct().ToList();
        if (ids.Count == 0) return new Dictionary<Guid, string>();

        var inClause = string.Join(",", ids);
        var resp = await supabase.GetAsync<List<UserRow>>($"users?id=in.({inClause})&select=id,full_name", ct);
        return (resp.Data ?? []).ToDictionary(u => u.Id, u => u.FullName);
    }

    private async Task<SchedulingOutcome<MembershipCheckRow>> ResolveMembershipAsync(
        ITenantContext ctx,
        CancellationToken ct)
    {
        if (ctx.IsPlatformAdmin || ctx.TenantId is null || ctx.UserId is null)
            return SchedulingOutcome<MembershipCheckRow>.Fail("FORBIDDEN", "Acesso restrito aos membros da escola.", 403);

        var resp = await supabase.GetAsync<List<MembershipCheckRow>>(
            $"tenant_members?tenant_id=eq.{ctx.TenantId.Value}&user_id=eq.{ctx.UserId.Value}&select=role,is_active,tenant:tenants(is_active)", ct);

        var row = resp.Data?.FirstOrDefault();
        if (row?.Tenant is null || !row.IsActive || !row.Tenant.IsActive)
            return SchedulingOutcome<MembershipCheckRow>.Fail("FORBIDDEN", "Sua conta ou escola está inativa.", 403);

        return SchedulingOutcome<MembershipCheckRow>.Ok(row);
    }

    private static bool IsManager(string role) =>
        string.Equals(role, "Director", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(role, "Supervisor", StringComparison.OrdinalIgnoreCase);

    private static string? ValidateCommitmentFields(
        string title,
        IReadOnlyList<int>? daysOfWeek,
        string startTime,
        string endTime)
    {
        if (string.IsNullOrWhiteSpace(title) || title.Trim().Length < 2 || title.Trim().Length > 160)
            return "Informe um motivo objetivo para o impedimento (entre 2 e 160 caracteres).";

        if (daysOfWeek is null || daysOfWeek.Count == 0 || daysOfWeek.Any(d => d < 1 || d > 6))
            return "Selecione ao menos um dia da semana (Segunda a Sábado).";

        if (!TimeOnly.TryParse(startTime, out var st) || !TimeOnly.TryParse(endTime, out var et) || et <= st)
            return "Horário inválido: o término deve ser maior que o início.";

        return null;
    }

    private static TeacherChangeRequestDto ToDto(ChangeRequestRow row, Dictionary<Guid, string> names) =>
        new(
            row.Id,
            row.TeacherUserId,
            names.GetValueOrDefault(row.TeacherUserId, "Professor"),
            row.RequestType,
            row.TargetCommitmentId,
            row.CurrentDataJson,
            row.ProposedDataJson,
            row.TeacherNotes,
            row.Status,
            row.ReviewedByUserId.HasValue ? names.GetValueOrDefault(row.ReviewedByUserId.Value, "Gestor") : null,
            row.ReviewNotes,
            row.CreatedAt,
            row.ReviewedAt);

    private sealed record TenantActiveRow([property: JsonPropertyName("is_active")] bool IsActive);
    private sealed record MembershipCheckRow(
        [property: JsonPropertyName("role")] string Role,
        [property: JsonPropertyName("is_active")] bool IsActive,
        [property: JsonPropertyName("tenant")] TenantActiveRow? Tenant
    );

    private sealed record IdRow([property: JsonPropertyName("id")] Guid Id);
    private sealed record MemberUserIdRow([property: JsonPropertyName("user_id")] Guid UserId);
    private sealed record PendingTargetRow([property: JsonPropertyName("target_commitment_id")] Guid? TargetCommitmentId);
    private sealed record TeacherSubjectIdRow([property: JsonPropertyName("subject_id")] Guid SubjectId);
    private sealed record UserRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("full_name")] string FullName
    );
    private sealed record SubjectRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("code")] string Code
    );

    private sealed record CommitmentRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("teacher_user_id")] Guid TeacherUserId,
        [property: JsonPropertyName("title")] string Title,
        [property: JsonPropertyName("days_of_week")] List<int>? DaysOfWeek,
        [property: JsonPropertyName("start_time")] string StartTime,
        [property: JsonPropertyName("end_time")] string EndTime,
        [property: JsonPropertyName("created_at")] DateTimeOffset CreatedAt,
        [property: JsonPropertyName("updated_at")] DateTimeOffset UpdatedAt
    );

    private sealed record ChangeRequestRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("teacher_user_id")] Guid TeacherUserId,
        [property: JsonPropertyName("request_type")] string RequestType,
        [property: JsonPropertyName("target_commitment_id")] Guid? TargetCommitmentId,
        [property: JsonPropertyName("current_data_json")] JsonElement CurrentDataJson,
        [property: JsonPropertyName("proposed_data_json")] JsonElement ProposedDataJson,
        [property: JsonPropertyName("teacher_notes")] string? TeacherNotes,
        [property: JsonPropertyName("status")] string Status,
        [property: JsonPropertyName("reviewed_by_user_id")] Guid? ReviewedByUserId,
        [property: JsonPropertyName("review_notes")] string? ReviewNotes,
        [property: JsonPropertyName("created_at")] DateTimeOffset CreatedAt,
        [property: JsonPropertyName("reviewed_at")] DateTimeOffset? ReviewedAt
    );

    private sealed record ProposedCommitmentPayload(
        string Title,
        List<int> DaysOfWeek,
        string StartTime,
        string EndTime
    );

    private sealed record ProposedSubjectItem(Guid Id, string Name, string Code);
    private sealed record ProposedSubjectsPayload(List<ProposedSubjectItem> Subjects);

    private sealed record ClassGroupMiniRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name
    );

    private sealed record SubjectMiniRow(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("code")] string Code
    );

    private sealed record MyTimetableEntryRow(
        [property: JsonPropertyName("class_group_id")] Guid ClassGroupId,
        [property: JsonPropertyName("subject_id")] Guid SubjectId,
        [property: JsonPropertyName("day_of_week")] int DayOfWeek,
        [property: JsonPropertyName("period_index")] int PeriodIndex,
        [property: JsonPropertyName("start_time")] string StartTime,
        [property: JsonPropertyName("end_time")] string EndTime,
        [property: JsonPropertyName("subject")] SubjectMiniRow? Subject
    );
}
