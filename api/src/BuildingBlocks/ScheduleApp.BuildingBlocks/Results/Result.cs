namespace ScheduleApp.BuildingBlocks.Results;

public sealed record ApiError(
    string Code,
    string Message,
    int StatusCode = 400,
    IReadOnlyDictionary<string, string[]>? FieldErrors = null
);

public sealed class Result<T>
{
    public bool IsSuccess { get; }
    public T? Value { get; }
    public ApiError? Error { get; }

    private Result(T value)
    {
        IsSuccess = true;
        Value = value;
    }

    private Result(ApiError error)
    {
        IsSuccess = false;
        Error = error;
    }

    public static Result<T> Success(T value) => new(value);
    public static Result<T> Failure(ApiError error) => new(error);
}
