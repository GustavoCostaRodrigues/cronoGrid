namespace ScheduleApp.Modules.Scheduling.Application;

public static class ClassSlotCalculator
{
    public sealed record DayConfig(
        int DayOfWeek,
        string StartTime,
        string EndTime,
        int LessonDurationMinutes,
        IReadOnlyList<BreakWindowInput> Breaks
    );

    public sealed record ComputedScheduleGrid(
        IReadOnlyList<ClassDayScheduleInfoDto> DaySchedules,
        IReadOnlyList<ClassScheduleSlotDto> Slots
    );

    public static ComputedScheduleGrid ComputeGrid(
        IReadOnlyList<int> schoolDays,
        string defaultStartTime,
        string defaultEndTime,
        int defaultLessonDurationMinutes,
        IReadOnlyList<BreakWindowInput> defaultBreaks,
        IReadOnlyDictionary<int, DayConfig> dayOverrides)
    {
        var daySchedules = new List<ClassDayScheduleInfoDto>();
        var result = new List<ClassScheduleSlotDto>();

        foreach (var day in schoolDays.Distinct().OrderBy(d => d))
        {
            var isExtraordinary = dayOverrides.TryGetValue(day, out var ov);
            var startRaw = isExtraordinary ? ov!.StartTime : defaultStartTime;
            var endRaw = isExtraordinary ? ov!.EndTime : defaultEndTime;
            var startMin = ParseMinutes(startRaw);
            var endMin = ParseMinutes(endRaw);
            var duration = isExtraordinary && ov!.LessonDurationMinutes > 0
                ? ov.LessonDurationMinutes
                : defaultLessonDurationMinutes;
            var breaksRaw = isExtraordinary ? ov!.Breaks : defaultBreaks;

            var breaks = breaksRaw
                .Select(b => (
                    Label: string.IsNullOrWhiteSpace(b.Label) ? "Intervalo" : b.Label.Trim(),
                    Start: ParseMinutes(b.StartTime),
                    End: ParseMinutes(b.EndTime)))
                .Where(b => b.End > b.Start && b.Start >= startMin && b.End <= endMin)
                .OrderBy(b => b.Start)
                .ToList();

            daySchedules.Add(new ClassDayScheduleInfoDto(
                day,
                FormatMinutes(startMin),
                FormatMinutes(endMin),
                duration,
                isExtraordinary,
                breaks.Select(b => new ClassBreakInfoDto(b.Label, FormatMinutes(b.Start), FormatMinutes(b.End))).ToList()));

            if (duration <= 0 || endMin <= startMin)
                continue;

            var daySlots = new List<(int Start, int End)>();
            var cursor = startMin;
            var guard = 0;

            while (cursor < endMin && guard++ < 64)
            {
                // Se o cursor cair dentro de um intervalo, salta para o término do intervalo
                var insideBreak = breaks.FirstOrDefault(b => cursor >= b.Start && cursor < b.End);
                if (insideBreak.End > insideBreak.Start)
                {
                    cursor = insideBreak.End;
                    continue;
                }

                var slotEnd = cursor + duration;

                // Se um intervalo começa antes de concluir esta aula, pula para depois do intervalo
                var overlappingBreak = breaks.FirstOrDefault(b => b.Start >= cursor && b.Start < slotEnd);
                if (overlappingBreak.End > overlappingBreak.Start)
                {
                    cursor = overlappingBreak.End;
                    continue;
                }

                if (slotEnd > endMin)
                    break;

                daySlots.Add((cursor, slotEnd));
                cursor = slotEnd;
            }

            for (var i = 0; i < daySlots.Count; i++)
            {
                var current = daySlots[i];
                var hasBreakAfter = false;
                string? breakLabel = null;
                string? breakStart = null;
                string? breakEnd = null;

                if (i < daySlots.Count - 1)
                {
                    var next = daySlots[i + 1];
                    var matchedBreak = breaks.FirstOrDefault(b => b.Start >= current.End && b.End <= next.Start);
                    if (matchedBreak.End > matchedBreak.Start)
                    {
                        hasBreakAfter = true;
                        breakLabel = matchedBreak.Label;
                        breakStart = FormatMinutes(matchedBreak.Start);
                        breakEnd = FormatMinutes(matchedBreak.End);
                    }
                    else if (next.Start > current.End)
                    {
                        hasBreakAfter = true;
                        breakLabel = "Intervalo";
                        breakStart = FormatMinutes(current.End);
                        breakEnd = FormatMinutes(next.Start);
                    }
                }

                result.Add(new ClassScheduleSlotDto(
                    day,
                    i,
                    FormatMinutes(current.Start),
                    FormatMinutes(current.End),
                    hasBreakAfter,
                    isExtraordinary,
                    breakLabel,
                    breakStart,
                    breakEnd));
            }
        }

        return new ComputedScheduleGrid(daySchedules, result);
    }

    public static int ParseMinutes(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return 0;
        var trimmed = raw.Trim();
        var parts = trimmed.Split(':');
        if (parts.Length < 2) return 0;
        if (!int.TryParse(parts[0], out var h) || !int.TryParse(parts[1], out var m)) return 0;
        return h * 60 + m;
    }

    public static string FormatMinutes(int totalMinutes)
    {
        var h = Math.Clamp(totalMinutes / 60, 0, 23);
        var m = Math.Clamp(totalMinutes % 60, 0, 59);
        return $"{h:D2}:{m:D2}";
    }

    public static bool IntervalsOverlap(int startA, int endA, int startB, int endB) =>
        startA < endB && endA > startB;

    public static string FormatTime(string raw) =>
        raw.Length >= 5 ? raw[..5] : raw;
}
