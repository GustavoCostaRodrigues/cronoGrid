using System.Text.Json.Serialization;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.BuildingBlocks.Supabase;
using ScheduleApp.Modules.Scheduling.Infrastructure;

namespace ScheduleApp.Modules.Scheduling.Application;

public interface ISchedulingService
{
    Task<SchedulingOutcome<ClassScheduleResponse>> GetClassScheduleAsync(ITenantContext ctx, Guid classGroupId, CancellationToken ct);
    Task<SchedulingOutcome<ClassScheduleResponse>> GenerateClassScheduleAsync(ITenantContext ctx, Guid classGroupId, GenerateScheduleRequest request, CancellationToken ct);
    Task<SchedulingOutcome<ClassScheduleResponse>> SaveManualScheduleAsync(ITenantContext ctx, Guid classGroupId, SaveManualScheduleRequest request, CancellationToken ct);
}

public sealed class SchedulingService(
    SupabaseApiClient supabase,
    PythonSolverRunner solverRunner) : ISchedulingService
{
    private static readonly IReadOnlyDictionary<int, string> DayNames = new Dictionary<int, string>
    {
        [1] = "Segunda-feira",
        [2] = "Terça-feira",
        [3] = "Quarta-feira",
        [4] = "Quinta-feira",
        [5] = "Sexta-feira",
        [6] = "Sábado",
        [7] = "Domingo"
    };

    public async Task<SchedulingOutcome<ClassScheduleResponse>> GetClassScheduleAsync(
        ITenantContext ctx,
        Guid classGroupId,
        CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: false, ct);
        if (guard is not null) return guard;

        var loaded = await LoadContextAsync(ctx.TenantId!.Value, classGroupId, ct);
        if (!loaded.IsSuccess)
            return SchedulingOutcome<ClassScheduleResponse>.Fail(loaded.ErrorCode!, loaded.ErrorMessage!, loaded.StatusCode, loaded.Diagnostics);

        var isManager =
            string.Equals(ctx.Role, RoleNames.Director, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(ctx.Role, RoleNames.Supervisor, StringComparison.OrdinalIgnoreCase);

        // Blindagem LGPD: professores em modo leitura nunca recebem impedimentos ou bloqueios de colegas
        var response = isManager
            ? loaded.Value!.Response
            : loaded.Value!.Response with { BlockedTeacherSlots = [] };

        return SchedulingOutcome<ClassScheduleResponse>.Ok(response);
    }

    public async Task<SchedulingOutcome<ClassScheduleResponse>> GenerateClassScheduleAsync(
        ITenantContext ctx,
        Guid classGroupId,
        GenerateScheduleRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: true, ct);
        if (guard is not null) return guard;

        var tenantId = ctx.TenantId!.Value;
        var loaded = await LoadContextAsync(tenantId, classGroupId, ct);
        if (!loaded.IsSuccess)
            return SchedulingOutcome<ClassScheduleResponse>.Fail(loaded.ErrorCode!, loaded.ErrorMessage!, loaded.StatusCode, loaded.Diagnostics);

        var data = loaded.Value!;
        if (data.ExistingSchedule is not null && !request.ReplaceExisting)
        {
            return SchedulingOutcome<ClassScheduleResponse>.Fail(
                "SCHEDULE_ALREADY_EXISTS",
                "Esta turma já possui uma grade horária gerada. Confirme para descartar a grade anterior e gerar uma nova.",
                409);
        }

        var solverInput = new SolverInputPayload(
            Slots: data.Response.Slots
                .Select(s => new SolverSlotPayload(s.DayOfWeek, s.PeriodIndex, s.StartTime, s.EndTime, s.HasBreakAfter))
                .ToList(),
            Subjects: data.Response.Subjects
                .Select(sub => new SolverSubjectPayload(
                    sub.SubjectId,
                    sub.SubjectName,
                    sub.SubjectCode,
                    sub.WeeklyLessons,
                    sub.CandidateTeachers
                        .Select(t => new SolverCandidateTeacherPayload(t.TeacherUserId, t.FullName))
                        .ToList()))
                .ToList(),
            BlockedTeacherSlots: data.Response.BlockedTeacherSlots
                .Select(b => new SolverBlockedSlotPayload(b.TeacherUserId, b.DayOfWeek, b.PeriodIndex, b.Reason))
                .ToList(),
            TimeLimitSeconds: 15,
            RandomSeed: Random.Shared.Next(1, int.MaxValue));

        var solved = await solverRunner.SolveAsync(solverInput, ct);

        if (!string.Equals(solved.Status, "OPTIMAL", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(solved.Status, "FEASIBLE", StringComparison.OrdinalIgnoreCase))
        {
            var diagnostics = (solved.Diagnostics ?? [])
                .Select(d => new ScheduleDiagnosticDto(d.Code, d.EntityType, d.EntityId, d.Message))
                .ToList();

            if (diagnostics.Count == 0)
            {
                diagnostics.Add(new ScheduleDiagnosticDto(
                    "SCHEDULE_INFEASIBLE",
                    "CLASS_GROUP",
                    classGroupId,
                    "Não foi possível montar uma grade válida respeitando compromissos, choques entre turmas e o limite de 2 aulas seguidas."));
            }

            var statusCode = string.Equals(solved.Status, "INFEASIBLE", StringComparison.OrdinalIgnoreCase) ? 422 : 502;
            return SchedulingOutcome<ClassScheduleResponse>.Fail(
                statusCode == 422 ? "SCHEDULE_INFEASIBLE" : "SOLVER_ERROR",
                diagnostics[0].Message,
                statusCode,
                diagnostics);
        }

        var persisted = await PersistScheduleAsync(
            tenantId,
            classGroupId,
            ctx.UserId!.Value,
            data.ExistingSchedule?.Id,
            solved.Status.ToUpperInvariant(),
            solved.SolveTimeMs,
            solved.Entries.Select(e => new PersistEntryRow(
                tenantId,
                Guid.Empty,
                classGroupId,
                e.SubjectId,
                e.TeacherUserId,
                e.DayOfWeek,
                e.PeriodIndex,
                e.StartTime,
                e.EndTime,
                e.HasBreakAfter)).ToList(),
            ct);

        if (!persisted.IsSuccess)
            return SchedulingOutcome<ClassScheduleResponse>.Fail(persisted.ErrorCode!, persisted.ErrorMessage!, persisted.StatusCode);

        var refreshed = await LoadContextAsync(tenantId, classGroupId, ct);
        if (!refreshed.IsSuccess)
            return SchedulingOutcome<ClassScheduleResponse>.Fail(refreshed.ErrorCode!, refreshed.ErrorMessage!, refreshed.StatusCode);

        return SchedulingOutcome<ClassScheduleResponse>.Ok(refreshed.Value!.Response);
    }

    public async Task<SchedulingOutcome<ClassScheduleResponse>> SaveManualScheduleAsync(
        ITenantContext ctx,
        Guid classGroupId,
        SaveManualScheduleRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: true, ct);
        if (guard is not null) return guard;

        var tenantId = ctx.TenantId!.Value;
        var loaded = await LoadContextAsync(tenantId, classGroupId, ct);
        if (!loaded.IsSuccess)
            return SchedulingOutcome<ClassScheduleResponse>.Fail(loaded.ErrorCode!, loaded.ErrorMessage!, loaded.StatusCode, loaded.Diagnostics);

        var data = loaded.Value!;
        var resp = data.Response;
        var entries = request.Entries ?? [];

        var slotMap = resp.Slots.ToDictionary(s => (s.DayOfWeek, s.PeriodIndex));
        var subjectMap = resp.Subjects.ToDictionary(s => s.SubjectId);
        var blockLookup = resp.BlockedTeacherSlots
            .GroupBy(b => (b.TeacherUserId, b.DayOfWeek, b.PeriodIndex))
            .ToDictionary(g => g.Key, g => g.ToList());

        var diagnostics = new List<ScheduleDiagnosticDto>();
        var seenSlots = new HashSet<(int Day, int Period)>();
        var resolvedEntries = new List<(ClassScheduleSlotDto Slot, ClassSubjectSchedulingInfoDto Subject, CandidateTeacherInfoDto Teacher)>();

        foreach (var item in entries)
        {
            var slotKey = (item.DayOfWeek, item.PeriodIndex);
            if (!seenSlots.Add(slotKey))
            {
                diagnostics.Add(new ScheduleDiagnosticDto(
                    "DUPLICATE_SLOT",
                    "SLOT",
                    null,
                    $"Horário duplicado em {GetDayName(item.DayOfWeek)} ({item.PeriodIndex + 1}º horário)."));
                continue;
            }

            if (!slotMap.TryGetValue(slotKey, out var slot))
            {
                diagnostics.Add(new ScheduleDiagnosticDto(
                    "INVALID_SLOT",
                    "SLOT",
                    null,
                    $"O horário {item.PeriodIndex + 1} de {GetDayName(item.DayOfWeek)} não existe na configuração da turma."));
                continue;
            }

            if (!subjectMap.TryGetValue(item.SubjectId, out var subject))
            {
                diagnostics.Add(new ScheduleDiagnosticDto(
                    "SUBJECT_NOT_LINKED",
                    "SUBJECT",
                    item.SubjectId,
                    "Uma das matérias selecionadas não está vinculada a esta turma."));
                continue;
            }

            var teacher = subject.CandidateTeachers.FirstOrDefault(t => t.TeacherUserId == item.TeacherUserId);
            if (teacher is null)
            {
                diagnostics.Add(new ScheduleDiagnosticDto(
                    "TEACHER_NOT_LINKED_TO_SUBJECT",
                    "TEACHER",
                    item.TeacherUserId,
                    $"O professor selecionado para {subject.SubjectName} não está ativo ou vinculado a esta matéria."));
                continue;
            }

            // Regras de Ouro 2 e 3: Compromissos e choque com outras turmas
            if (blockLookup.TryGetValue((teacher.TeacherUserId, item.DayOfWeek, item.PeriodIndex), out var blocks))
            {
                foreach (var block in blocks)
                {
                    var code = block.Kind == "COMMITMENT"
                        ? "TEACHER_COMMITMENT_CONFLICT"
                        : "TEACHER_OTHER_CLASS_CONFLICT";
                    diagnostics.Add(new ScheduleDiagnosticDto(
                        code,
                        "TEACHER",
                        teacher.TeacherUserId,
                        $"{teacher.FullName} indisponível em {GetDayName(item.DayOfWeek)} ({slot.StartTime}–{slot.EndTime}): {block.Reason}."));
                }
            }

            resolvedEntries.Add((slot, subject, teacher));
        }

        // Regra de Ouro 1: Nunca mais de 2 aulas seguidas da mesma matéria no mesmo dia
        foreach (var dayGroup in resolvedEntries.GroupBy(e => e.Slot.DayOfWeek))
        {
            var ordered = dayGroup.OrderBy(e => e.Slot.PeriodIndex).ToList();
            for (var i = 0; i <= ordered.Count - 3; i++)
            {
                var a = ordered[i];
                var b = ordered[i + 1];
                var c = ordered[i + 2];

                if (b.Slot.PeriodIndex == a.Slot.PeriodIndex + 1 &&
                    c.Slot.PeriodIndex == b.Slot.PeriodIndex + 1 &&
                    a.Subject.SubjectId == b.Subject.SubjectId &&
                    b.Subject.SubjectId == c.Subject.SubjectId)
                {
                    diagnostics.Add(new ScheduleDiagnosticDto(
                        "MAX_CONSECUTIVE_EXCEEDED",
                        "SUBJECT",
                        a.Subject.SubjectId,
                        $"Regra violada em {GetDayName(dayGroup.Key)}: {a.Subject.SubjectName} possui 3 aulas seguidas ({a.Slot.StartTime}–{c.Slot.EndTime}). O máximo permitido são 2 aulas seguidas."));
                }
            }
        }

        if (diagnostics.Count > 0)
        {
            return SchedulingOutcome<ClassScheduleResponse>.Fail(
                "SCHEDULE_RULE_VIOLATION",
                diagnostics[0].Message,
                409,
                diagnostics);
        }

        var rows = resolvedEntries
            .OrderBy(e => e.Slot.DayOfWeek)
            .ThenBy(e => e.Slot.PeriodIndex)
            .Select(e => new PersistEntryRow(
                tenantId,
                Guid.Empty,
                classGroupId,
                e.Subject.SubjectId,
                e.Teacher.TeacherUserId,
                e.Slot.DayOfWeek,
                e.Slot.PeriodIndex,
                e.Slot.StartTime,
                e.Slot.EndTime,
                e.Slot.HasBreakAfter))
            .ToList();

        var persisted = await PersistScheduleAsync(
            tenantId,
            classGroupId,
            ctx.UserId!.Value,
            data.ExistingSchedule?.Id,
            data.ExistingSchedule is null ? "MANUAL" : data.ExistingSchedule.SolverStatus,
            data.ExistingSchedule?.SolveTimeMs ?? 0,
            rows,
            ct,
            preserveGeneratedMetadata: data.ExistingSchedule is not null);

        if (!persisted.IsSuccess)
            return SchedulingOutcome<ClassScheduleResponse>.Fail(persisted.ErrorCode!, persisted.ErrorMessage!, persisted.StatusCode);

        var refreshed = await LoadContextAsync(tenantId, classGroupId, ct);
        if (!refreshed.IsSuccess)
            return SchedulingOutcome<ClassScheduleResponse>.Fail(refreshed.ErrorCode!, refreshed.ErrorMessage!, refreshed.StatusCode);

        return SchedulingOutcome<ClassScheduleResponse>.Ok(refreshed.Value!.Response);
    }

    private async Task<SchedulingOutcome<bool>> PersistScheduleAsync(
        Guid tenantId,
        Guid classGroupId,
        Guid actorUserId,
        Guid? existingScheduleId,
        string solverStatus,
        int solveTimeMs,
        List<PersistEntryRow> entries,
        CancellationToken ct,
        bool preserveGeneratedMetadata = false)
    {
        var now = DateTimeOffset.UtcNow;
        Guid scheduleId;
        var createdNewHeader = false;

        if (existingScheduleId is not null)
        {
            scheduleId = existingScheduleId.Value;

            object patchBody = preserveGeneratedMetadata
                ? new { updated_at = now }
                : new
                {
                    status = "DRAFT",
                    solver_status = solverStatus,
                    solve_time_ms = solveTimeMs,
                    generated_by_user_id = actorUserId,
                    generated_at = now,
                    updated_at = now
                };

            var patchResp = await supabase.PatchAsync<List<ScheduleIdRow>>(
                $"class_schedules?id=eq.{scheduleId}&tenant_id=eq.{tenantId}",
                patchBody,
                returnRepresentation: true,
                ct);

            if (!patchResp.IsSuccess)
                return SchedulingOutcome<bool>.Fail("PERSIST_FAILED", "Não foi possível atualizar o cabeçalho da grade.", 502);

            var delResp = await supabase.DeleteAsync($"class_schedule_entries?schedule_id=eq.{scheduleId}&tenant_id=eq.{tenantId}", ct);
            if (!delResp.IsSuccess)
                return SchedulingOutcome<bool>.Fail("PERSIST_FAILED", "Não foi possível limpar os horários anteriores da grade.", 502);
        }
        else
        {
            var insertHeaderResp = await supabase.PostAsync<List<ScheduleIdRow>>(
                "class_schedules",
                new
                {
                    tenant_id = tenantId,
                    class_group_id = classGroupId,
                    status = "DRAFT",
                    solver_status = solverStatus,
                    solve_time_ms = solveTimeMs,
                    generated_by_user_id = actorUserId,
                    generated_at = now,
                    updated_at = now
                },
                returnRepresentation: true,
                ct);

            if (!insertHeaderResp.IsSuccess || insertHeaderResp.Data is not { Count: > 0 })
            {
                return SchedulingOutcome<bool>.Fail(
                    "PERSIST_FAILED",
                    "Não foi possível salvar a grade horária. Verifique se a migration 004 foi executada no Supabase.",
                    502);
            }

            scheduleId = insertHeaderResp.Data[0].Id;
            createdNewHeader = true;
        }

        if (entries.Count > 0)
        {
            var payloadRows = entries.Select(e => new
            {
                tenant_id = e.TenantId,
                schedule_id = scheduleId,
                class_group_id = e.ClassGroupId,
                subject_id = e.SubjectId,
                teacher_user_id = e.TeacherUserId,
                day_of_week = e.DayOfWeek,
                period_index = e.PeriodIndex,
                start_time = e.StartTime,
                end_time = e.EndTime,
                has_break_after = e.HasBreakAfter
            }).ToList();

            var insertEntriesResp = await supabase.PostAsync<object>(
                "class_schedule_entries",
                payloadRows,
                returnRepresentation: false,
                ct);

            if (!insertEntriesResp.IsSuccess)
            {
                if (createdNewHeader)
                    await supabase.DeleteAsync($"class_schedules?id=eq.{scheduleId}&tenant_id=eq.{tenantId}", ct);

                return SchedulingOutcome<bool>.Fail("PERSIST_FAILED", "Não foi possível gravar as aulas da grade horária.", 502);
            }
        }

        return SchedulingOutcome<bool>.Ok(true);
    }

    private async Task<SchedulingOutcome<LoadedClassContext>> LoadContextAsync(
        Guid tenantId,
        Guid classGroupId,
        CancellationToken ct)
    {
        var cgResp = await supabase.GetAsync<List<ClassGroupRow>>(
            $"class_groups?id=eq.{classGroupId}&tenant_id=eq.{tenantId}&is_active=eq.true&select=id,name,school_days,default_start_time,default_end_time,lesson_duration_minutes,breaks_json", ct);

        if (!cgResp.IsSuccess)
            return SchedulingOutcome<LoadedClassContext>.Fail("QUERY_FAILED", "Não foi possível consultar a turma.", 502);

        var classGroup = cgResp.Data?.FirstOrDefault();
        if (classGroup is null)
            return SchedulingOutcome<LoadedClassContext>.Fail("CLASS_GROUP_NOT_FOUND", "Turma não encontrada.", 404);

        // Executa consultas paralelas para baixa latência
        var overridesTask = supabase.GetAsync<List<DayOverrideRow>>(
            $"class_group_day_overrides?tenant_id=eq.{tenantId}&class_group_id=eq.{classGroupId}&select=day_of_week,start_time,end_time,lesson_duration_minutes,breaks_json", ct);
        var classSubjectsTask = supabase.GetAsync<List<ClassGroupSubjectRow>>(
            $"class_group_subjects?tenant_id=eq.{tenantId}&class_group_id=eq.{classGroupId}&select=subject_id,weekly_lessons,subject:subjects(name,code,is_active)", ct);
        var activeTeachersTask = supabase.GetAsync<List<ActiveTeacherRow>>(
            $"tenant_members?tenant_id=eq.{tenantId}&role=eq.Teacher&is_active=eq.true&select=user_id,user:users(full_name)", ct);
        var teacherSubjectsTask = supabase.GetAsync<List<TeacherSubjectRow>>(
            $"teacher_subjects?tenant_id=eq.{tenantId}&select=subject_id,teacher_user_id", ct);
        var commitmentsTask = supabase.GetAsync<List<CommitmentRow>>(
            $"teacher_commitments?tenant_id=eq.{tenantId}&is_active=eq.true&select=teacher_user_id,title,days_of_week,start_time,end_time", ct);
        var activeGroupsTask = supabase.GetAsync<List<ClassGroupNameRow>>(
            $"class_groups?tenant_id=eq.{tenantId}&is_active=eq.true&select=id,name", ct);
        var existingScheduleTask = supabase.GetAsync<List<ClassScheduleRow>>(
            $"class_schedules?tenant_id=eq.{tenantId}&class_group_id=eq.{classGroupId}&select=id,status,solver_status,solve_time_ms,generated_by_user_id,generated_at,updated_at,generated_by:users(full_name)", ct);
        var otherEntriesTask = supabase.GetAsync<List<OtherClassEntryRow>>(
            $"class_schedule_entries?tenant_id=eq.{tenantId}&class_group_id=neq.{classGroupId}&select=class_group_id,teacher_user_id,day_of_week,start_time,end_time", ct);

        await Task.WhenAll(
            overridesTask, classSubjectsTask, activeTeachersTask, teacherSubjectsTask,
            commitmentsTask, activeGroupsTask, existingScheduleTask, otherEntriesTask);

        if (!existingScheduleTask.Result.IsSuccess || !otherEntriesTask.Result.IsSuccess)
        {
            return SchedulingOutcome<LoadedClassContext>.Fail(
                "MIGRATION_REQUIRED",
                "As tabelas de grade horária ainda não existem no Supabase. Execute a migration 004_schedules_and_generation_jobs.sql.",
                502);
        }

        var defaultBreaks = classGroup.BreaksJson ?? [];
        var overridesDict = (overridesTask.Result.Data ?? [])
            .GroupBy(o => o.DayOfWeek)
            .ToDictionary(
                g => g.Key,
                g =>
                {
                    var ov = g.First();
                    return new ClassSlotCalculator.DayConfig(
                        ov.DayOfWeek,
                        ov.StartTime,
                        ov.EndTime,
                        ov.LessonDurationMinutes ?? classGroup.LessonDurationMinutes,
                        ov.BreaksJson ?? defaultBreaks);
                });

        var schoolDays = classGroup.SchoolDays.Distinct().OrderBy(d => d).ToList();
        var computedGrid = ClassSlotCalculator.ComputeGrid(
            schoolDays,
            classGroup.DefaultStartTime,
            classGroup.DefaultEndTime,
            classGroup.LessonDurationMinutes,
            defaultBreaks,
            overridesDict);
        var daySchedules = computedGrid.DaySchedules;
        var slots = computedGrid.Slots;

        var activeTeacherNames = (activeTeachersTask.Result.Data ?? [])
            .ToDictionary(t => t.UserId, t => t.User?.FullName ?? "Professor");

        var teachersBySubject = (teacherSubjectsTask.Result.Data ?? [])
            .Where(l => activeTeacherNames.ContainsKey(l.TeacherUserId))
            .GroupBy(l => l.SubjectId)
            .ToDictionary(
                g => g.Key,
                g => (IReadOnlyList<CandidateTeacherInfoDto>)g
                    .Select(l => new CandidateTeacherInfoDto(l.TeacherUserId, activeTeacherNames[l.TeacherUserId]))
                    .DistinctBy(t => t.TeacherUserId)
                    .OrderBy(t => t.FullName)
                    .ToList());

        var subjects = (classSubjectsTask.Result.Data ?? [])
            .Where(s => s.Subject is not null && s.Subject.IsActive)
            .Select(s => new ClassSubjectSchedulingInfoDto(
                s.SubjectId,
                s.Subject!.Name,
                s.Subject.Code,
                s.WeeklyLessons,
                teachersBySubject.GetValueOrDefault(s.SubjectId, [])))
            .OrderBy(s => s.SubjectName)
            .ToList();

        var relevantTeachers = subjects
            .SelectMany(s => s.CandidateTeachers.Select(t => t.TeacherUserId))
            .ToHashSet();

        // Também carrega aulas já existentes da grade atual (se houver)
        var existingSchedule = existingScheduleTask.Result.Data?.FirstOrDefault();
        var existingEntries = new List<ScheduleEntryDto>();
        if (existingSchedule is not null)
        {
            var entriesResp = await supabase.GetAsync<List<ExistingScheduleEntryRow>>(
                $"class_schedule_entries?schedule_id=eq.{existingSchedule.Id}&tenant_id=eq.{tenantId}&select=day_of_week,period_index,start_time,end_time,has_break_after,subject_id,teacher_user_id,subject:subjects(name,code),teacher:users(full_name)&order=day_of_week.asc,period_index.asc", ct);

            foreach (var row in entriesResp.Data ?? [])
            {
                relevantTeachers.Add(row.TeacherUserId);
                existingEntries.Add(new ScheduleEntryDto(
                    row.DayOfWeek,
                    row.PeriodIndex,
                    ClassSlotCalculator.FormatTime(row.StartTime),
                    ClassSlotCalculator.FormatTime(row.EndTime),
                    row.HasBreakAfter,
                    row.SubjectId,
                    row.Subject?.Name ?? "Matéria",
                    row.Subject?.Code ?? "MAT",
                    row.TeacherUserId,
                    row.Teacher?.FullName ?? "Professor"));
            }
        }

        // Calcula bloqueios por interseção real de relógio [start, end)
        var slotWindows = slots.Select(s => (
            Slot: s,
            StartMin: ClassSlotCalculator.ParseMinutes(s.StartTime),
            EndMin: ClassSlotCalculator.ParseMinutes(s.EndTime)
        )).ToList();

        var blockedSlots = new List<TeacherSlotBlockDto>();
        var seenBlocks = new HashSet<(Guid TeacherId, int Day, int Period, string Kind, string Reason)>();

        // 1. Compromissos dos professores
        foreach (var comm in commitmentsTask.Result.Data ?? [])
        {
            if (!relevantTeachers.Contains(comm.TeacherUserId)) continue;
            var commStart = ClassSlotCalculator.ParseMinutes(comm.StartTime);
            var commEnd = ClassSlotCalculator.ParseMinutes(comm.EndTime);
            var commDays = (comm.DaysOfWeek ?? []).ToHashSet();
            var reason = $"Compromisso: {comm.Title} ({ClassSlotCalculator.FormatTime(comm.StartTime)}–{ClassSlotCalculator.FormatTime(comm.EndTime)})";

            foreach (var sw in slotWindows)
            {
                if (!commDays.Contains(sw.Slot.DayOfWeek)) continue;
                if (!ClassSlotCalculator.IntervalsOverlap(sw.StartMin, sw.EndMin, commStart, commEnd)) continue;

                var key = (comm.TeacherUserId, sw.Slot.DayOfWeek, sw.Slot.PeriodIndex, "COMMITMENT", reason);
                if (seenBlocks.Add(key))
                    blockedSlots.Add(new TeacherSlotBlockDto(comm.TeacherUserId, sw.Slot.DayOfWeek, sw.Slot.PeriodIndex, "COMMITMENT", reason));
            }
        }

        // 2. Horários já alocados em OUTRAS turmas ativas (professor nunca em 2 lugares ao mesmo tempo)
        var activeGroupNames = (activeGroupsTask.Result.Data ?? []).ToDictionary(g => g.Id, g => g.Name);
        foreach (var oe in otherEntriesTask.Result.Data ?? [])
        {
            if (!relevantTeachers.Contains(oe.TeacherUserId)) continue;
            if (!activeGroupNames.TryGetValue(oe.ClassGroupId, out var otherClassName)) continue;

            var oeStart = ClassSlotCalculator.ParseMinutes(oe.StartTime);
            var oeEnd = ClassSlotCalculator.ParseMinutes(oe.EndTime);
            var reason = $"Aula na turma {otherClassName} ({ClassSlotCalculator.FormatTime(oe.StartTime)}–{ClassSlotCalculator.FormatTime(oe.EndTime)})";

            foreach (var sw in slotWindows)
            {
                if (sw.Slot.DayOfWeek != oe.DayOfWeek) continue;
                if (!ClassSlotCalculator.IntervalsOverlap(sw.StartMin, sw.EndMin, oeStart, oeEnd)) continue;

                var key = (oe.TeacherUserId, sw.Slot.DayOfWeek, sw.Slot.PeriodIndex, "OTHER_CLASS", reason);
                if (seenBlocks.Add(key))
                    blockedSlots.Add(new TeacherSlotBlockDto(oe.TeacherUserId, sw.Slot.DayOfWeek, sw.Slot.PeriodIndex, "OTHER_CLASS", reason));
            }
        }

        ClassScheduleMetadataDto? scheduleMeta = existingSchedule is null
            ? null
            : new ClassScheduleMetadataDto(
                existingSchedule.Id,
                existingSchedule.Status,
                existingSchedule.SolverStatus,
                existingSchedule.SolveTimeMs,
                existingSchedule.GeneratedBy?.FullName ?? "Gestor",
                existingSchedule.GeneratedAt,
                existingSchedule.UpdatedAt);

        var response = new ClassScheduleResponse(
            classGroup.Id,
            classGroup.Name,
            ClassSlotCalculator.FormatTime(classGroup.DefaultStartTime),
            ClassSlotCalculator.FormatTime(classGroup.DefaultEndTime),
            classGroup.LessonDurationMinutes,
            schoolDays,
            daySchedules,
            slots,
            subjects,
            blockedSlots,
            existingSchedule is not null,
            scheduleMeta,
            existingEntries);

        return SchedulingOutcome<LoadedClassContext>.Ok(new LoadedClassContext(response, existingSchedule));
    }

    private async Task<SchedulingOutcome<ClassScheduleResponse>?> EnsureAccessAsync(
        ITenantContext ctx,
        bool managerOnly,
        CancellationToken ct)
    {
        if (ctx.IsPlatformAdmin || ctx.TenantId is null || ctx.UserId is null)
            return SchedulingOutcome<ClassScheduleResponse>.Fail("FORBIDDEN", "Acesso restrito aos membros da escola.", 403);

        var resp = await supabase.GetAsync<List<MembershipCheckRow>>(
            $"tenant_members?tenant_id=eq.{ctx.TenantId.Value}&user_id=eq.{ctx.UserId.Value}&select=role,is_active,tenant:tenants(is_active)", ct);

        var row = resp.Data?.FirstOrDefault();
        if (row?.Tenant is null || !row.IsActive || !row.Tenant.IsActive)
            return SchedulingOutcome<ClassScheduleResponse>.Fail("FORBIDDEN", "Sua conta ou escola está inativa.", 403);

        if (managerOnly &&
            !string.Equals(row.Role, "Director", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(row.Role, "Supervisor", StringComparison.OrdinalIgnoreCase))
        {
            return SchedulingOutcome<ClassScheduleResponse>.Fail(
                "FORBIDDEN",
                "Apenas diretores e supervisores podem gerar ou editar grades horárias.",
                403);
        }

        return null;
    }

    private static string GetDayName(int day) =>
        DayNames.TryGetValue(day, out var name) ? name : $"Dia {day}";

    private sealed record LoadedClassContext(ClassScheduleResponse Response, ClassScheduleRow? ExistingSchedule);

    private sealed record PersistEntryRow(
        Guid TenantId,
        Guid ScheduleId,
        Guid ClassGroupId,
        Guid SubjectId,
        Guid TeacherUserId,
        int DayOfWeek,
        int PeriodIndex,
        string StartTime,
        string EndTime,
        bool HasBreakAfter
    );

    private sealed record TenantActiveRow([property: JsonPropertyName("is_active")] bool IsActive);
    private sealed record MembershipCheckRow(
        [property: JsonPropertyName("role")] string Role,
        [property: JsonPropertyName("is_active")] bool IsActive,
        [property: JsonPropertyName("tenant")] TenantActiveRow? Tenant
    );

    private sealed record ScheduleIdRow([property: JsonPropertyName("id")] Guid Id);
    private sealed record UserNameRow([property: JsonPropertyName("full_name")] string FullName);
    private sealed record ClassGroupNameRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name
    );

    private sealed record ClassGroupRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("school_days")] List<int> SchoolDays,
        [property: JsonPropertyName("default_start_time")] string DefaultStartTime,
        [property: JsonPropertyName("default_end_time")] string DefaultEndTime,
        [property: JsonPropertyName("lesson_duration_minutes")] int LessonDurationMinutes,
        [property: JsonPropertyName("breaks_json")] List<BreakWindowInput>? BreaksJson
    );

    private sealed record DayOverrideRow(
        [property: JsonPropertyName("day_of_week")] int DayOfWeek,
        [property: JsonPropertyName("start_time")] string StartTime,
        [property: JsonPropertyName("end_time")] string EndTime,
        [property: JsonPropertyName("lesson_duration_minutes")] int? LessonDurationMinutes,
        [property: JsonPropertyName("breaks_json")] List<BreakWindowInput>? BreaksJson
    );

    private sealed record SubjectMiniRow(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("code")] string Code,
        [property: JsonPropertyName("is_active")] bool IsActive
    );

    private sealed record SubjectShortRow(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("code")] string Code
    );

    private sealed record ClassGroupSubjectRow(
        [property: JsonPropertyName("subject_id")] Guid SubjectId,
        [property: JsonPropertyName("weekly_lessons")] int WeeklyLessons,
        [property: JsonPropertyName("subject")] SubjectMiniRow? Subject
    );

    private sealed record ActiveTeacherRow(
        [property: JsonPropertyName("user_id")] Guid UserId,
        [property: JsonPropertyName("user")] UserNameRow? User
    );

    private sealed record TeacherSubjectRow(
        [property: JsonPropertyName("subject_id")] Guid SubjectId,
        [property: JsonPropertyName("teacher_user_id")] Guid TeacherUserId
    );

    private sealed record CommitmentRow(
        [property: JsonPropertyName("teacher_user_id")] Guid TeacherUserId,
        [property: JsonPropertyName("title")] string Title,
        [property: JsonPropertyName("days_of_week")] List<int>? DaysOfWeek,
        [property: JsonPropertyName("start_time")] string StartTime,
        [property: JsonPropertyName("end_time")] string EndTime
    );

    private sealed record ClassScheduleRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("status")] string Status,
        [property: JsonPropertyName("solver_status")] string SolverStatus,
        [property: JsonPropertyName("solve_time_ms")] int SolveTimeMs,
        [property: JsonPropertyName("generated_by_user_id")] Guid GeneratedByUserId,
        [property: JsonPropertyName("generated_at")] DateTimeOffset GeneratedAt,
        [property: JsonPropertyName("updated_at")] DateTimeOffset UpdatedAt,
        [property: JsonPropertyName("generated_by")] UserNameRow? GeneratedBy
    );

    private sealed record OtherClassEntryRow(
        [property: JsonPropertyName("class_group_id")] Guid ClassGroupId,
        [property: JsonPropertyName("teacher_user_id")] Guid TeacherUserId,
        [property: JsonPropertyName("day_of_week")] int DayOfWeek,
        [property: JsonPropertyName("start_time")] string StartTime,
        [property: JsonPropertyName("end_time")] string EndTime
    );

    private sealed record ExistingScheduleEntryRow(
        [property: JsonPropertyName("day_of_week")] int DayOfWeek,
        [property: JsonPropertyName("period_index")] int PeriodIndex,
        [property: JsonPropertyName("start_time")] string StartTime,
        [property: JsonPropertyName("end_time")] string EndTime,
        [property: JsonPropertyName("has_break_after")] bool HasBreakAfter,
        [property: JsonPropertyName("subject_id")] Guid SubjectId,
        [property: JsonPropertyName("teacher_user_id")] Guid TeacherUserId,
        [property: JsonPropertyName("subject")] SubjectShortRow? Subject,
        [property: JsonPropertyName("teacher")] UserNameRow? Teacher
    );
}
