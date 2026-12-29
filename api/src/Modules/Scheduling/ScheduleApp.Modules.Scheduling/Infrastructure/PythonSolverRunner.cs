using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ScheduleApp.Modules.Scheduling.Infrastructure;

public sealed record SolverSlotPayload(
    int Day,
    int PeriodIndex,
    string StartTime,
    string EndTime,
    bool HasBreakAfter
);

public sealed record SolverCandidateTeacherPayload(
    Guid TeacherId,
    string TeacherName
);

public sealed record SolverSubjectPayload(
    Guid SubjectId,
    string SubjectName,
    string SubjectCode,
    int WeeklyLessons,
    IReadOnlyList<SolverCandidateTeacherPayload> CandidateTeachers
);

public sealed record SolverBlockedSlotPayload(
    Guid TeacherId,
    int Day,
    int PeriodIndex,
    string Reason
);

public sealed record SolverInputPayload(
    IReadOnlyList<SolverSlotPayload> Slots,
    IReadOnlyList<SolverSubjectPayload> Subjects,
    IReadOnlyList<SolverBlockedSlotPayload> BlockedTeacherSlots,
    int TimeLimitSeconds = 15,
    int? RandomSeed = null
);

public sealed record SolverEntryOutput(
    [property: JsonPropertyName("dayOfWeek")] int DayOfWeek,
    [property: JsonPropertyName("periodIndex")] int PeriodIndex,
    [property: JsonPropertyName("startTime")] string StartTime,
    [property: JsonPropertyName("endTime")] string EndTime,
    [property: JsonPropertyName("hasBreakAfter")] bool HasBreakAfter,
    [property: JsonPropertyName("subjectId")] Guid SubjectId,
    [property: JsonPropertyName("teacherUserId")] Guid TeacherUserId
);

public sealed record SolverDiagnosticOutput(
    [property: JsonPropertyName("code")] string Code,
    [property: JsonPropertyName("entityType")] string EntityType,
    [property: JsonPropertyName("entityId")] Guid? EntityId,
    [property: JsonPropertyName("message")] string Message
);

public sealed record SolverOutputPayload(
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("solveTimeMs")] int SolveTimeMs,
    [property: JsonPropertyName("entries")] List<SolverEntryOutput> Entries,
    [property: JsonPropertyName("diagnostics")] List<SolverDiagnosticOutput> Diagnostics
);

public sealed class PythonSolverRunner(
    IHostEnvironment environment,
    ILogger<PythonSolverRunner> logger)
{
    private static readonly JsonSerializerOptions SerializerOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    public async Task<SolverOutputPayload> SolveAsync(SolverInputPayload payload, CancellationToken ct)
    {
        var (pythonExe, scriptPath) = ResolveSolverPaths();
        if (scriptPath is null)
        {
            logger.LogError("Script solver/solve_timetable.py não encontrado a partir de {ContentRoot}", environment.ContentRootPath);
            return new SolverOutputPayload(
                "FAILED",
                0,
                [],
                [new SolverDiagnosticOutput("SOLVER_SCRIPT_MISSING", "SYSTEM", null,
                    "O motor de geração de horários (solver/solve_timetable.py) não foi encontrado no servidor.")]);
        }

        var psi = new ProcessStartInfo
        {
            FileName = pythonExe,
            Arguments = $"\"{scriptPath}\"",
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
            StandardInputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
            StandardOutputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
            StandardErrorEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
            WorkingDirectory = Path.GetDirectoryName(scriptPath) ?? environment.ContentRootPath
        };
        psi.Environment["PYTHONUTF8"] = "1";
        psi.Environment["PYTHONIOENCODING"] = "utf-8";

        using var process = new Process { StartInfo = psi };
        try
        {
            process.Start();
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Falha ao iniciar o executável Python '{PythonExe}' para o solver CP-SAT.", pythonExe);
            return new SolverOutputPayload(
                "FAILED",
                0,
                [],
                [new SolverDiagnosticOutput("SOLVER_START_FAILED", "SYSTEM", null,
                    "Não foi possível iniciar o motor Python (OR-Tools). Verifique se o ambiente solver/.venv está configurado.")]);
        }

        var jsonInput = JsonSerializer.Serialize(payload, SerializerOptions);

        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(Math.Max(20, payload.TimeLimitSeconds + 10)));

        var stdoutTask = process.StandardOutput.ReadToEndAsync(timeoutCts.Token);
        var stderrTask = process.StandardError.ReadToEndAsync(timeoutCts.Token);

        await process.StandardInput.WriteAsync(jsonInput.AsMemory(), timeoutCts.Token);
        process.StandardInput.Close();

        try
        {
            await process.WaitForExitAsync(timeoutCts.Token);
        }
        catch (OperationCanceledException)
        {
            try { process.Kill(entireProcessTree: true); } catch { /* ignore */ }
            return new SolverOutputPayload(
                "FAILED",
                payload.TimeLimitSeconds * 1000,
                [],
                [new SolverDiagnosticOutput("SOLVER_TIMEOUT", "SYSTEM", null,
                    "O motor de geração atingiu o tempo máximo de execução sem concluir.")]);
        }

        var stdout = await stdoutTask;
        var stderr = await stderrTask;

        if (process.ExitCode != 0)
        {
            logger.LogError("Solver CP-SAT encerrou com código {Code}. STDERR: {Stderr}", process.ExitCode, stderr);
            return new SolverOutputPayload(
                "FAILED",
                0,
                [],
                [new SolverDiagnosticOutput("SOLVER_EXECUTION_ERROR", "SYSTEM", null,
                    "Ocorreu uma falha interna ao executar o motor de geração de horários (OR-Tools).")]);
        }

        try
        {
            var parsed = JsonSerializer.Deserialize<SolverOutputPayload>(stdout, SerializerOptions);
            if (parsed is not null)
                return parsed;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Falha ao desserializar saída do solver CP-SAT: {Stdout}", stdout);
        }

        return new SolverOutputPayload(
            "FAILED",
            0,
            [],
            [new SolverDiagnosticOutput("SOLVER_INVALID_OUTPUT", "SYSTEM", null,
                "Resposta inválida retornada pelo motor de geração de horários.")]);
    }

    private (string PythonExe, string? ScriptPath) ResolveSolverPaths()
    {
        var roots = new[]
        {
            environment.ContentRootPath,
            AppContext.BaseDirectory,
            Directory.GetCurrentDirectory()
        };

        foreach (var root in roots.Where(r => !string.IsNullOrWhiteSpace(r)))
        {
            var dir = new DirectoryInfo(root);
            for (var depth = 0; depth < 7 && dir is not null; depth++, dir = dir.Parent)
            {
                var candidateScript = Path.Combine(dir.FullName, "solver", "solve_timetable.py");
                if (!File.Exists(candidateScript))
                    continue;

                var winVenv = Path.Combine(dir.FullName, "solver", ".venv", "Scripts", "python.exe");
                if (File.Exists(winVenv))
                    return (winVenv, candidateScript);

                var unixVenv = Path.Combine(dir.FullName, "solver", ".venv", "bin", "python");
                if (File.Exists(unixVenv))
                    return (unixVenv, candidateScript);

                return ("python", candidateScript);
            }
        }

        return ("python", null);
    }
}
