using System.Text.Json;

namespace ScheduleApp.Modules.Scheduling.Application;

public sealed record TeacherCommitmentDto(
    Guid Id,
    Guid TeacherUserId,
    string TeacherName,
    string Title,
    IReadOnlyList<int> DaysOfWeek,
    string StartTime,
    string EndTime,
    bool HasPendingRequest,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt
);

public sealed record CreateCommitmentRequest(
    string Title,
    IReadOnlyList<int> DaysOfWeek,
    string StartTime,
    string EndTime
);

public sealed record RequestCommitmentUpdateRequest(
    string Title,
    IReadOnlyList<int> DaysOfWeek,
    string StartTime,
    string EndTime,
    string? TeacherNotes
);

public sealed record RequestCommitmentDeleteRequest(
    string? TeacherNotes
);

public sealed record RequestSubjectsUpdateRequest(
    IReadOnlyList<Guid> SubjectIds,
    string? TeacherNotes
);

public sealed record ReviewChangeRequestInput(
    string Decision,
    string? ReviewNotes
);

public sealed record TeacherChangeRequestDto(
    Guid Id,
    Guid TeacherUserId,
    string TeacherName,
    string RequestType,
    Guid? TargetCommitmentId,
    JsonElement CurrentData,
    JsonElement ProposedData,
    string? TeacherNotes,
    string Status,
    string? ReviewedByName,
    string? ReviewNotes,
    DateTimeOffset CreatedAt,
    DateTimeOffset? ReviewedAt
);

public sealed record TeacherTimetableLessonDto(
    Guid ClassGroupId,
    string ClassGroupName,
    Guid SubjectId,
    string SubjectName,
    string SubjectCode,
    int DayOfWeek,
    int PeriodIndex,
    string StartTime,
    string EndTime
);

public sealed record TeacherTimetableResponse(
    IReadOnlyList<TeacherTimetableLessonDto> Lessons
);
