namespace ScheduleApp.Modules.Catalog.Application;

// --- Matérias e Professores Vinculados ---
public sealed record LinkedTeacherDto(
    Guid UserId,
    string FullName,
    string Email
);

public sealed record SubjectDetailDto(
    Guid Id,
    string Name,
    string Code,
    IReadOnlyList<LinkedTeacherDto> Teachers
);

public sealed record CreateSubjectRequest(string Name, string? Code);

public sealed record UpdateSubjectTeachersRequest(IReadOnlyList<Guid> TeacherUserIds);

// --- Turmas (Horário Padrão + Extraordinário + Intervalos + Matérias) ---
public sealed record BreakWindowDto(
    string Label,
    string StartTime, // "HH:mm"
    string EndTime    // "HH:mm"
);

public sealed record ClassGroupDayOverrideDto(
    int DayOfWeek, // 1=Seg .. 6=Sab
    string StartTime,
    string EndTime,
    int? LessonDurationMinutes,
    IReadOnlyList<BreakWindowDto>? Breaks
);

public sealed record ClassGroupSubjectInputDto(
    Guid SubjectId,
    int WeeklyLessons
);

public sealed record ClassGroupSubjectDetailDto(
    Guid SubjectId,
    string SubjectName,
    string SubjectCode,
    int WeeklyLessons
);

public sealed record SaveClassGroupRequest(
    string Name,
    IReadOnlyList<int> SchoolDays,
    string DefaultStartTime,
    string DefaultEndTime,
    int LessonDurationMinutes,
    IReadOnlyList<BreakWindowDto> Breaks,
    IReadOnlyList<ClassGroupDayOverrideDto> DayOverrides,
    IReadOnlyList<ClassGroupSubjectInputDto> Subjects
);

public sealed record ClassGroupDetailDto(
    Guid Id,
    string Name,
    IReadOnlyList<int> SchoolDays,
    string DefaultStartTime,
    string DefaultEndTime,
    int LessonDurationMinutes,
    IReadOnlyList<BreakWindowDto> Breaks,
    IReadOnlyList<ClassGroupDayOverrideDto> DayOverrides,
    IReadOnlyList<ClassGroupSubjectDetailDto> Subjects,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt
);
