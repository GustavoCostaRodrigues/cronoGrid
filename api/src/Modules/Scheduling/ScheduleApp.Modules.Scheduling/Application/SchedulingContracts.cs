namespace ScheduleApp.Modules.Scheduling.Application;

public sealed record BreakWindowInput(
    string? Label,
    string StartTime,
    string EndTime
);

public sealed record ClassBreakInfoDto(
    string Label,
    string StartTime,
    string EndTime
);

public sealed record ClassDayScheduleInfoDto(
    int DayOfWeek,
    string StartTime,
    string EndTime,
    int LessonDurationMinutes,
    bool IsExtraordinary,
    IReadOnlyList<ClassBreakInfoDto> Breaks
);

public sealed record ClassScheduleSlotDto(
    int DayOfWeek,
    int PeriodIndex,
    string StartTime,
    string EndTime,
    bool HasBreakAfter,
    bool IsExtraordinary = false,
    string? BreakAfterLabel = null,
    string? BreakAfterStartTime = null,
    string? BreakAfterEndTime = null
);

public sealed record CandidateTeacherInfoDto(
    Guid TeacherUserId,
    string FullName
);

public sealed record ClassSubjectSchedulingInfoDto(
    Guid SubjectId,
    string SubjectName,
    string SubjectCode,
    int WeeklyLessons,
    IReadOnlyList<CandidateTeacherInfoDto> CandidateTeachers
);

public sealed record TeacherSlotBlockDto(
    Guid TeacherUserId,
    int DayOfWeek,
    int PeriodIndex,
    string Kind,
    string Reason
);

public sealed record ScheduleEntryDto(
    int DayOfWeek,
    int PeriodIndex,
    string StartTime,
    string EndTime,
    bool HasBreakAfter,
    Guid SubjectId,
    string SubjectName,
    string SubjectCode,
    Guid TeacherUserId,
    string TeacherName
);

public sealed record ClassScheduleMetadataDto(
    Guid Id,
    string Status,
    string SolverStatus,
    int SolveTimeMs,
    string GeneratedByName,
    DateTimeOffset GeneratedAt,
    DateTimeOffset UpdatedAt
);

public sealed record ClassScheduleResponse(
    Guid ClassGroupId,
    string ClassGroupName,
    string DefaultStartTime,
    string DefaultEndTime,
    int DefaultLessonDurationMinutes,
    IReadOnlyList<int> SchoolDays,
    IReadOnlyList<ClassDayScheduleInfoDto> DaySchedules,
    IReadOnlyList<ClassScheduleSlotDto> Slots,
    IReadOnlyList<ClassSubjectSchedulingInfoDto> Subjects,
    IReadOnlyList<TeacherSlotBlockDto> BlockedTeacherSlots,
    bool HasSchedule,
    ClassScheduleMetadataDto? Schedule,
    IReadOnlyList<ScheduleEntryDto> Entries
);

public sealed record ScheduleDiagnosticDto(
    string Code,
    string EntityType,
    Guid? EntityId,
    string Message
);

public sealed record GenerateScheduleRequest(bool ReplaceExisting = false);

public sealed record ManualScheduleEntryInput(
    int DayOfWeek,
    int PeriodIndex,
    Guid SubjectId,
    Guid TeacherUserId
);

public sealed record SaveManualScheduleRequest(
    IReadOnlyList<ManualScheduleEntryInput> Entries
);

public sealed record SchedulingOutcome<T>(
    bool IsSuccess,
    int StatusCode,
    T? Value = default,
    string? ErrorCode = null,
    string? ErrorMessage = null,
    IReadOnlyList<ScheduleDiagnosticDto>? Diagnostics = null
)
{
    public static SchedulingOutcome<T> Ok(T value, int statusCode = 200) =>
        new(true, statusCode, value);

    public static SchedulingOutcome<T> Fail(
        string code,
        string message,
        int statusCode,
        IReadOnlyList<ScheduleDiagnosticDto>? diagnostics = null) =>
        new(false, statusCode, default, code, message, diagnostics);
}
