using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json.Serialization;
using ScheduleApp.BuildingBlocks.Results;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.BuildingBlocks.Supabase;

namespace ScheduleApp.Modules.Catalog.Application;

public interface ICatalogService
{
    Task<Result<IReadOnlyList<SubjectDetailDto>>> ListSubjectsAsync(ITenantContext ctx, CancellationToken ct);
    Task<Result<SubjectDetailDto>> CreateSubjectAsync(ITenantContext ctx, CreateSubjectRequest request, CancellationToken ct);
    Task<Result<bool>> DeleteSubjectAsync(ITenantContext ctx, Guid subjectId, CancellationToken ct);
    Task<Result<SubjectDetailDto>> UpdateSubjectTeachersAsync(ITenantContext ctx, Guid subjectId, UpdateSubjectTeachersRequest request, CancellationToken ct);
    Task<Result<IReadOnlyList<LinkedTeacherDto>>> ListActiveTeachersAsync(ITenantContext ctx, CancellationToken ct);

    Task<Result<IReadOnlyList<ClassGroupDetailDto>>> ListClassGroupsAsync(ITenantContext ctx, CancellationToken ct);
    Task<Result<ClassGroupDetailDto>> CreateClassGroupAsync(ITenantContext ctx, SaveClassGroupRequest request, CancellationToken ct);
    Task<Result<ClassGroupDetailDto>> UpdateClassGroupAsync(ITenantContext ctx, Guid classGroupId, SaveClassGroupRequest request, CancellationToken ct);
    Task<Result<bool>> DeleteClassGroupAsync(ITenantContext ctx, Guid classGroupId, CancellationToken ct);
}

public sealed class CatalogService(SupabaseApiClient supabase) : ICatalogService
{
    // -------------------------------------------------------------------------
    // MATÉRIAS + PROFESSORES VINCULADOS
    // -------------------------------------------------------------------------
    public async Task<Result<IReadOnlyList<SubjectDetailDto>>> ListSubjectsAsync(ITenantContext ctx, CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: false, ct);
        if (!guard.IsSuccess) return Result<IReadOnlyList<SubjectDetailDto>>.Failure(guard.Error!);

        var tenantId = ctx.TenantId!.Value;
        var subResp = await supabase.GetAsync<List<SubjectRow>>(
            $"subjects?tenant_id=eq.{tenantId}&is_active=eq.true&select=id,name,code&order=name.asc", ct);
        if (!subResp.IsSuccess)
            return Result<IReadOnlyList<SubjectDetailDto>>.Failure(new ApiError("QUERY_FAILED", "Erro ao consultar matérias.", 502));

        var linkResp = await supabase.GetAsync<List<TeacherSubjectLinkRow>>(
            $"teacher_subjects?tenant_id=eq.{tenantId}&select=subject_id,teacher_user_id,user:users(full_name)", ct);
        var links = linkResp.IsSuccess ? linkResp.Data ?? [] : [];

        // Filtra apenas professores atualmente ativos na escola
        var activeMembersResp = await supabase.GetAsync<List<MemberUserIdRow>>(
            $"tenant_members?tenant_id=eq.{tenantId}&role=eq.Teacher&is_active=eq.true&select=user_id", ct);
        var activeTeacherIds = (activeMembersResp.Data ?? []).Select(m => m.UserId).ToHashSet();

        var validLinks = links.Where(l => activeTeacherIds.Contains(l.TeacherUserId)).ToList();
        var emails = await supabase.AdminGetUserEmailsAsync(validLinks.Select(l => l.TeacherUserId), ct);

        var teachersBySubject = validLinks
            .GroupBy(l => l.SubjectId)
            .ToDictionary(
                g => g.Key,
                g => (IReadOnlyList<LinkedTeacherDto>)g
                    .Select(l => new LinkedTeacherDto(
                        l.TeacherUserId,
                        l.User?.FullName ?? "Professor",
                        emails.GetValueOrDefault(l.TeacherUserId, string.Empty)))
                    .OrderBy(t => t.FullName)
                    .ToList());

        var result = (subResp.Data ?? [])
            .Select(s => new SubjectDetailDto(
                s.Id,
                s.Name,
                s.Code,
                teachersBySubject.GetValueOrDefault(s.Id, [])))
            .ToList();

        return Result<IReadOnlyList<SubjectDetailDto>>.Success(result);
    }

    public async Task<Result<SubjectDetailDto>> CreateSubjectAsync(
        ITenantContext ctx,
        CreateSubjectRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: true, ct);
        if (!guard.IsSuccess) return Result<SubjectDetailDto>.Failure(guard.Error!);

        if (string.IsNullOrWhiteSpace(request.Name) || request.Name.Trim().Length < 2)
            return Result<SubjectDetailDto>.Failure(new ApiError("VALIDATION_ERROR", "Informe o nome da matéria.", 400));

        var tenantId = ctx.TenantId!.Value;
        var normalizedCode = string.IsNullOrWhiteSpace(request.Code)
            ? GenerateDefaultSubjectCode(request.Name)
            : NormalizeCode(request.Code);

        // Se existir uma matéria inativa com a mesma sigla, reativa com o novo nome
        var existingResp = await supabase.GetAsync<List<SubjectFullRow>>(
            $"subjects?tenant_id=eq.{tenantId}&code=eq.{Uri.EscapeDataString(normalizedCode)}&select=id,name,code,is_active", ct);
        var existing = existingResp.Data?.FirstOrDefault();

        if (existing is not null)
        {
            if (existing.IsActive)
            {
                return Result<SubjectDetailDto>.Failure(new ApiError(
                    "SUBJECT_EXISTS",
                    $"Já existe uma matéria ativa com a sigla {normalizedCode}.",
                    409));
            }

            var reactivate = await supabase.PatchAsync<List<SubjectRow>>(
                $"subjects?id=eq.{existing.Id}&tenant_id=eq.{tenantId}",
                new { name = request.Name.Trim(), is_active = true },
                returnRepresentation: true,
                ct);

            if (!reactivate.IsSuccess || reactivate.Data is not { Count: > 0 })
                return Result<SubjectDetailDto>.Failure(new ApiError("UPDATE_FAILED", "Erro ao reativar matéria.", 502));

            var re = reactivate.Data[0];
            return Result<SubjectDetailDto>.Success(new SubjectDetailDto(re.Id, re.Name, re.Code, []));
        }

        var createResp = await supabase.PostAsync<List<SubjectRow>>(
            "subjects",
            new { tenant_id = tenantId, name = request.Name.Trim(), code = normalizedCode, is_active = true },
            returnRepresentation: true,
            ct);

        if (createResp.StatusCode == HttpStatusCode.Conflict)
            return Result<SubjectDetailDto>.Failure(new ApiError("SUBJECT_EXISTS", $"Já existe uma matéria com a sigla {normalizedCode}.", 409));

        if (!createResp.IsSuccess || createResp.Data is not { Count: > 0 })
            return Result<SubjectDetailDto>.Failure(new ApiError("CREATE_FAILED", "Não foi possível cadastrar a matéria.", 502));

        var created = createResp.Data[0];
        return Result<SubjectDetailDto>.Success(new SubjectDetailDto(created.Id, created.Name, created.Code, []));
    }

    public async Task<Result<bool>> DeleteSubjectAsync(ITenantContext ctx, Guid subjectId, CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: true, ct);
        if (!guard.IsSuccess) return Result<bool>.Failure(guard.Error!);

        var resp = await supabase.PatchAsync<List<SubjectRow>>(
            $"subjects?id=eq.{subjectId}&tenant_id=eq.{ctx.TenantId!.Value}",
            new { is_active = false },
            returnRepresentation: true,
            ct);

        if (!resp.IsSuccess || resp.Data is not { Count: > 0 })
            return Result<bool>.Failure(new ApiError("SUBJECT_NOT_FOUND", "Matéria não encontrada.", 404));

        return Result<bool>.Success(true);
    }

    public async Task<Result<SubjectDetailDto>> UpdateSubjectTeachersAsync(
        ITenantContext ctx,
        Guid subjectId,
        UpdateSubjectTeachersRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: true, ct);
        if (!guard.IsSuccess) return Result<SubjectDetailDto>.Failure(guard.Error!);

        var tenantId = ctx.TenantId!.Value;
        var subResp = await supabase.GetAsync<List<SubjectRow>>(
            $"subjects?id=eq.{subjectId}&tenant_id=eq.{tenantId}&is_active=eq.true&select=id,name,code", ct);
        var subject = subResp.Data?.FirstOrDefault();
        if (subject is null)
            return Result<SubjectDetailDto>.Failure(new ApiError("SUBJECT_NOT_FOUND", "Matéria não encontrada.", 404));

        var teachersResp = await supabase.GetAsync<List<MemberUserIdRow>>(
            $"tenant_members?tenant_id=eq.{tenantId}&role=eq.Teacher&is_active=eq.true&select=user_id", ct);
        var validTeacherIds = (teachersResp.Data ?? []).Select(m => m.UserId).ToHashSet();

        var desiredIds = (request.TeacherUserIds ?? [])
            .Distinct()
            .Where(id => validTeacherIds.Contains(id))
            .ToList();

        await supabase.DeleteAsync($"teacher_subjects?tenant_id=eq.{tenantId}&subject_id=eq.{subjectId}", ct);

        if (desiredIds.Count > 0)
        {
            var rows = desiredIds.Select(uid => new
            {
                tenant_id = tenantId,
                teacher_user_id = uid,
                subject_id = subjectId
            }).ToList();

            await supabase.PostAsync<object>("teacher_subjects", rows, returnRepresentation: false, ct, ignoreDuplicates: true);
        }

        var refreshed = await ListSubjectsAsync(ctx, ct);
        var updated = refreshed.Value?.FirstOrDefault(s => s.Id == subjectId);
        return updated is not null
            ? Result<SubjectDetailDto>.Success(updated)
            : Result<SubjectDetailDto>.Success(new SubjectDetailDto(subject.Id, subject.Name, subject.Code, []));
    }

    public async Task<Result<IReadOnlyList<LinkedTeacherDto>>> ListActiveTeachersAsync(ITenantContext ctx, CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: true, ct);
        if (!guard.IsSuccess) return Result<IReadOnlyList<LinkedTeacherDto>>.Failure(guard.Error!);

        var resp = await supabase.GetAsync<List<TeacherMemberRow>>(
            $"tenant_members?tenant_id=eq.{ctx.TenantId!.Value}&role=eq.Teacher&is_active=eq.true&select=user_id,user:users(full_name)", ct);
        if (!resp.IsSuccess)
            return Result<IReadOnlyList<LinkedTeacherDto>>.Failure(new ApiError("QUERY_FAILED", "Erro ao listar professores.", 502));

        var rows = resp.Data ?? [];
        var emails = await supabase.AdminGetUserEmailsAsync(rows.Select(r => r.UserId), ct);

        var list = rows
            .Select(r => new LinkedTeacherDto(
                r.UserId,
                r.User?.FullName ?? "Professor",
                emails.GetValueOrDefault(r.UserId, string.Empty)))
            .OrderBy(t => t.FullName)
            .ToList();

        return Result<IReadOnlyList<LinkedTeacherDto>>.Success(list);
    }

    // -------------------------------------------------------------------------
    // TURMAS (HORÁRIO PADRÃO + EXTRAORDINÁRIO + INTERVALOS + MATÉRIAS)
    // -------------------------------------------------------------------------
    public async Task<Result<IReadOnlyList<ClassGroupDetailDto>>> ListClassGroupsAsync(ITenantContext ctx, CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: false, ct);
        if (!guard.IsSuccess) return Result<IReadOnlyList<ClassGroupDetailDto>>.Failure(guard.Error!);

        var tenantId = ctx.TenantId!.Value;
        var resp = await supabase.GetAsync<List<ClassGroupRow>>(
            $"class_groups?tenant_id=eq.{tenantId}&is_active=eq.true&select=id,name,school_days,default_start_time,default_end_time,lesson_duration_minutes,breaks_json,created_at,updated_at&order=name.asc", ct);

        if (!resp.IsSuccess)
        {
            return Result<IReadOnlyList<ClassGroupDetailDto>>.Failure(new ApiError(
                "CLASS_GROUPS_QUERY_FAILED",
                "Não foi possível consultar turmas. Verifique se a migration 002 foi executada no Supabase.",
                502));
        }

        var groups = resp.Data ?? [];
        if (groups.Count == 0)
            return Result<IReadOnlyList<ClassGroupDetailDto>>.Success([]);

        var overridesResp = await supabase.GetAsync<List<DayOverrideRow>>(
            $"class_group_day_overrides?tenant_id=eq.{tenantId}&select=class_group_id,day_of_week,start_time,end_time,lesson_duration_minutes,breaks_json&order=day_of_week.asc", ct);
        var subjectsResp = await supabase.GetAsync<List<ClassGroupSubjectRow>>(
            $"class_group_subjects?tenant_id=eq.{tenantId}&select=class_group_id,subject_id,weekly_lessons,subject:subjects(name,code,is_active)", ct);

        var overridesByGroup = (overridesResp.Data ?? [])
            .GroupBy(o => o.ClassGroupId)
            .ToDictionary(
                g => g.Key,
                g => (IReadOnlyList<ClassGroupDayOverrideDto>)g
                    .OrderBy(o => o.DayOfWeek)
                    .Select(o => new ClassGroupDayOverrideDto(
                        o.DayOfWeek,
                        FormatTime(o.StartTime),
                        FormatTime(o.EndTime),
                        o.LessonDurationMinutes,
                        o.BreaksJson))
                    .ToList());

        var subjectsByGroup = (subjectsResp.Data ?? [])
            .Where(s => s.Subject is not null && s.Subject.IsActive)
            .GroupBy(s => s.ClassGroupId)
            .ToDictionary(
                g => g.Key,
                g => (IReadOnlyList<ClassGroupSubjectDetailDto>)g
                    .Select(s => new ClassGroupSubjectDetailDto(
                        s.SubjectId,
                        s.Subject!.Name,
                        s.Subject.Code,
                        s.WeeklyLessons))
                    .OrderBy(s => s.SubjectName)
                    .ToList());

        var list = groups.Select(g => new ClassGroupDetailDto(
            g.Id,
            g.Name,
            g.SchoolDays.OrderBy(d => d).ToList(),
            FormatTime(g.DefaultStartTime),
            FormatTime(g.DefaultEndTime),
            g.LessonDurationMinutes,
            g.BreaksJson ?? [],
            overridesByGroup.GetValueOrDefault(g.Id, []),
            subjectsByGroup.GetValueOrDefault(g.Id, []),
            g.CreatedAt,
            g.UpdatedAt)).ToList();

        return Result<IReadOnlyList<ClassGroupDetailDto>>.Success(list);
    }

    public async Task<Result<ClassGroupDetailDto>> CreateClassGroupAsync(
        ITenantContext ctx,
        SaveClassGroupRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: true, ct);
        if (!guard.IsSuccess) return Result<ClassGroupDetailDto>.Failure(guard.Error!);

        var validation = ValidateClassGroup(request);
        if (validation is not null) return Result<ClassGroupDetailDto>.Failure(validation);

        var tenantId = ctx.TenantId!.Value;
        var days = request.SchoolDays.Distinct().OrderBy(d => d).ToArray();

        var createResp = await supabase.PostAsync<List<ClassGroupRow>>(
            "class_groups",
            new
            {
                tenant_id = tenantId,
                name = request.Name.Trim(),
                school_days = days,
                default_start_time = request.DefaultStartTime,
                default_end_time = request.DefaultEndTime,
                lesson_duration_minutes = request.LessonDurationMinutes,
                breaks_json = request.Breaks ?? [],
                is_active = true
            },
            returnRepresentation: true,
            ct);

        if (!createResp.IsSuccess || createResp.Data is not { Count: > 0 })
            return Result<ClassGroupDetailDto>.Failure(new ApiError("CREATE_FAILED", "Não foi possível criar a turma.", 502));

        var createdId = createResp.Data[0].Id;
        await SaveClassGroupChildrenAsync(tenantId, createdId, request, ct);

        var all = await ListClassGroupsAsync(ctx, ct);
        var created = all.Value?.FirstOrDefault(g => g.Id == createdId);
        return created is not null
            ? Result<ClassGroupDetailDto>.Success(created)
            : Result<ClassGroupDetailDto>.Failure(new ApiError("LOAD_FAILED", "Turma criada, mas falhou ao recarregar.", 502));
    }

    public async Task<Result<ClassGroupDetailDto>> UpdateClassGroupAsync(
        ITenantContext ctx,
        Guid classGroupId,
        SaveClassGroupRequest request,
        CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: true, ct);
        if (!guard.IsSuccess) return Result<ClassGroupDetailDto>.Failure(guard.Error!);

        var validation = ValidateClassGroup(request);
        if (validation is not null) return Result<ClassGroupDetailDto>.Failure(validation);

        var tenantId = ctx.TenantId!.Value;
        var days = request.SchoolDays.Distinct().OrderBy(d => d).ToArray();

        var patchResp = await supabase.PatchAsync<List<ClassGroupRow>>(
            $"class_groups?id=eq.{classGroupId}&tenant_id=eq.{tenantId}&is_active=eq.true",
            new
            {
                name = request.Name.Trim(),
                school_days = days,
                default_start_time = request.DefaultStartTime,
                default_end_time = request.DefaultEndTime,
                lesson_duration_minutes = request.LessonDurationMinutes,
                breaks_json = request.Breaks ?? [],
                updated_at = DateTimeOffset.UtcNow
            },
            returnRepresentation: true,
            ct);

        if (!patchResp.IsSuccess || patchResp.Data is not { Count: > 0 })
            return Result<ClassGroupDetailDto>.Failure(new ApiError("CLASS_GROUP_NOT_FOUND", "Turma não encontrada.", 404));

        await SaveClassGroupChildrenAsync(tenantId, classGroupId, request, ct);

        var all = await ListClassGroupsAsync(ctx, ct);
        var updated = all.Value?.FirstOrDefault(g => g.Id == classGroupId);
        return updated is not null
            ? Result<ClassGroupDetailDto>.Success(updated)
            : Result<ClassGroupDetailDto>.Failure(new ApiError("LOAD_FAILED", "Turma atualizada, mas falhou ao recarregar.", 502));
    }

    public async Task<Result<bool>> DeleteClassGroupAsync(ITenantContext ctx, Guid classGroupId, CancellationToken ct)
    {
        var guard = await EnsureAccessAsync(ctx, managerOnly: true, ct);
        if (!guard.IsSuccess) return Result<bool>.Failure(guard.Error!);

        var resp = await supabase.PatchAsync<List<ClassGroupRow>>(
            $"class_groups?id=eq.{classGroupId}&tenant_id=eq.{ctx.TenantId!.Value}",
            new { is_active = false, updated_at = DateTimeOffset.UtcNow },
            returnRepresentation: true,
            ct);

        if (!resp.IsSuccess || resp.Data is not { Count: > 0 })
            return Result<bool>.Failure(new ApiError("CLASS_GROUP_NOT_FOUND", "Turma não encontrada.", 404));

        return Result<bool>.Success(true);
    }

    private async Task SaveClassGroupChildrenAsync(
        Guid tenantId,
        Guid classGroupId,
        SaveClassGroupRequest request,
        CancellationToken ct)
    {
        // Substitui overrides de dias extraordinários
        await supabase.DeleteAsync($"class_group_day_overrides?tenant_id=eq.{tenantId}&class_group_id=eq.{classGroupId}", ct);

        var validOverrides = (request.DayOverrides ?? [])
            .GroupBy(o => o.DayOfWeek)
            .Select(g => g.First())
            .Select(o => new
            {
                tenant_id = tenantId,
                class_group_id = classGroupId,
                day_of_week = o.DayOfWeek,
                start_time = o.StartTime,
                end_time = o.EndTime,
                lesson_duration_minutes = o.LessonDurationMinutes,
                breaks_json = o.Breaks
            })
            .ToList();

        if (validOverrides.Count > 0)
            await supabase.PostAsync<object>("class_group_day_overrides", validOverrides, returnRepresentation: false, ct);

        // Substitui matérias vinculadas à turma
        await supabase.DeleteAsync($"class_group_subjects?tenant_id=eq.{tenantId}&class_group_id=eq.{classGroupId}", ct);

        var activeSubjectsResp = await supabase.GetAsync<List<SubjectIdRow>>(
            $"subjects?tenant_id=eq.{tenantId}&is_active=eq.true&select=id", ct);
        var activeSubjectIds = (activeSubjectsResp.Data ?? []).Select(s => s.Id).ToHashSet();

        var subjectRows = (request.Subjects ?? [])
            .Where(s => activeSubjectIds.Contains(s.SubjectId) && s.WeeklyLessons > 0)
            .GroupBy(s => s.SubjectId)
            .Select(g => new
            {
                tenant_id = tenantId,
                class_group_id = classGroupId,
                subject_id = g.Key,
                weekly_lessons = Math.Clamp(g.First().WeeklyLessons, 1, 30)
            })
            .ToList();

        if (subjectRows.Count > 0)
            await supabase.PostAsync<object>("class_group_subjects", subjectRows, returnRepresentation: false, ct);
    }

    private static ApiError? ValidateClassGroup(SaveClassGroupRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Name) || request.Name.Trim().Length < 2)
            return new ApiError("VALIDATION_ERROR", "Informe o nome da turma (ex.: 9º Ano A).", 400);

        if (request.SchoolDays is null || request.SchoolDays.Count == 0 || request.SchoolDays.Any(d => d < 1 || d > 6))
            return new ApiError("VALIDATION_ERROR", "Selecione ao menos um dia letivo válido (Segunda a Sábado).", 400);

        if (!TimeOnly.TryParse(request.DefaultStartTime, out var start) ||
            !TimeOnly.TryParse(request.DefaultEndTime, out var end) ||
            end <= start)
            return new ApiError("VALIDATION_ERROR", "Horário padrão inválido: o término deve ser maior que o início.", 400);

        if (request.LessonDurationMinutes is < 15 or > 180)
            return new ApiError("VALIDATION_ERROR", "A duração de 1 aula deve estar entre 15 e 180 minutos.", 400);

        foreach (var brk in request.Breaks ?? [])
        {
            if (!TimeOnly.TryParse(brk.StartTime, out var bs) || !TimeOnly.TryParse(brk.EndTime, out var be) || be <= bs)
                return new ApiError("VALIDATION_ERROR", "Intervalo com horário inválido (término deve ser maior que início).", 400);
        }

        foreach (var ov in request.DayOverrides ?? [])
        {
            if (ov.DayOfWeek is < 1 or > 7)
                return new ApiError("VALIDATION_ERROR", "Dia da semana inválido em horário extraordinário.", 400);

            if (!TimeOnly.TryParse(ov.StartTime, out var os) || !TimeOnly.TryParse(ov.EndTime, out var oe) || oe <= os)
                return new ApiError("VALIDATION_ERROR", "Horário extraordinário inválido: término deve ser maior que início.", 400);

            if (ov.LessonDurationMinutes is not null and (< 15 or > 180))
                return new ApiError("VALIDATION_ERROR", "Duração da aula no horário extraordinário deve estar entre 15 e 180 minutos.", 400);
        }

        return null;
    }

    private async Task<Result<bool>> EnsureAccessAsync(ITenantContext ctx, bool managerOnly, CancellationToken ct)
    {
        if (ctx.IsPlatformAdmin || ctx.TenantId is null || ctx.UserId is null)
            return Result<bool>.Failure(new ApiError("FORBIDDEN", "Acesso restrito aos membros da escola.", 403));

        var resp = await supabase.GetAsync<List<MembershipCheckRow>>(
            $"tenant_members?tenant_id=eq.{ctx.TenantId.Value}&user_id=eq.{ctx.UserId.Value}&select=role,is_active,tenant:tenants(is_active)", ct);

        var row = resp.Data?.FirstOrDefault();
        if (row?.Tenant is null || !row.IsActive || !row.Tenant.IsActive)
            return Result<bool>.Failure(new ApiError("FORBIDDEN", "Sua conta ou escola está inativa.", 403));

        if (managerOnly &&
            !string.Equals(row.Role, "Director", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(row.Role, "Supervisor", StringComparison.OrdinalIgnoreCase))
        {
            return Result<bool>.Failure(new ApiError("FORBIDDEN", "Apenas diretores e supervisores podem realizar esta ação.", 403));
        }

        return Result<bool>.Success(true);
    }

    private static string FormatTime(string raw) =>
        raw.Length >= 5 ? raw[..5] : raw;

    private static string GenerateDefaultSubjectCode(string name)
    {
        var normalized = name.Trim().Normalize(NormalizationForm.FormD);
        var letters = new StringBuilder(3);
        foreach (var ch in normalized)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark) continue;
            if (ch is >= 'A' and <= 'Z' or >= 'a' and <= 'z')
            {
                letters.Append(char.ToUpperInvariant(ch));
                if (letters.Length == 3) break;
            }
        }
        return letters.Length > 0 ? letters.ToString() : "SUB";
    }

    private static string NormalizeCode(string code)
    {
        var normalized = code.Trim().Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (var ch in normalized)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark) continue;
            if (char.IsLetterOrDigit(ch)) sb.Append(char.ToUpperInvariant(ch));
        }
        return sb.Length > 0 ? sb.ToString()[..Math.Min(sb.Length, 24)] : "SUB";
    }

    private sealed record TenantActiveRow([property: JsonPropertyName("is_active")] bool IsActive);
    private sealed record MembershipCheckRow(
        [property: JsonPropertyName("role")] string Role,
        [property: JsonPropertyName("is_active")] bool IsActive,
        [property: JsonPropertyName("tenant")] TenantActiveRow? Tenant
    );

    private sealed record SubjectIdRow([property: JsonPropertyName("id")] Guid Id);
    private sealed record MemberUserIdRow([property: JsonPropertyName("user_id")] Guid UserId);
    private sealed record UserNameRow([property: JsonPropertyName("full_name")] string FullName);

    private sealed record SubjectRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("code")] string Code
    );

    private sealed record SubjectFullRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("code")] string Code,
        [property: JsonPropertyName("is_active")] bool IsActive
    );

    private sealed record TeacherSubjectLinkRow(
        [property: JsonPropertyName("subject_id")] Guid SubjectId,
        [property: JsonPropertyName("teacher_user_id")] Guid TeacherUserId,
        [property: JsonPropertyName("user")] UserNameRow? User
    );

    private sealed record TeacherMemberRow(
        [property: JsonPropertyName("user_id")] Guid UserId,
        [property: JsonPropertyName("user")] UserNameRow? User
    );

    private sealed record ClassGroupRow(
        [property: JsonPropertyName("id")] Guid Id,
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("school_days")] List<int> SchoolDays,
        [property: JsonPropertyName("default_start_time")] string DefaultStartTime,
        [property: JsonPropertyName("default_end_time")] string DefaultEndTime,
        [property: JsonPropertyName("lesson_duration_minutes")] int LessonDurationMinutes,
        [property: JsonPropertyName("breaks_json")] List<BreakWindowDto>? BreaksJson,
        [property: JsonPropertyName("created_at")] DateTimeOffset CreatedAt,
        [property: JsonPropertyName("updated_at")] DateTimeOffset UpdatedAt
    );

    private sealed record DayOverrideRow(
        [property: JsonPropertyName("class_group_id")] Guid ClassGroupId,
        [property: JsonPropertyName("day_of_week")] int DayOfWeek,
        [property: JsonPropertyName("start_time")] string StartTime,
        [property: JsonPropertyName("end_time")] string EndTime,
        [property: JsonPropertyName("lesson_duration_minutes")] int? LessonDurationMinutes,
        [property: JsonPropertyName("breaks_json")] List<BreakWindowDto>? BreaksJson
    );

    private sealed record SubjectMiniRow(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("code")] string Code,
        [property: JsonPropertyName("is_active")] bool IsActive
    );

    private sealed record ClassGroupSubjectRow(
        [property: JsonPropertyName("class_group_id")] Guid ClassGroupId,
        [property: JsonPropertyName("subject_id")] Guid SubjectId,
        [property: JsonPropertyName("weekly_lessons")] int WeeklyLessons,
        [property: JsonPropertyName("subject")] SubjectMiniRow? Subject
    );
}
