# =============================================================================
# ScheduleApp Backend — Multi-stage Docker Build (.NET 8 + Python OR-Tools)
# Otimizado para Vercel (@vercel/container) na região gru1 (São Paulo)
# =============================================================================

# Stage 1: Restore & Build (.NET 8 SDK com cache de camadas por .csproj)
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY ["api/src/ScheduleApp.Api/ScheduleApp.Api.csproj", "api/src/ScheduleApp.Api/"]
COPY ["api/src/BuildingBlocks/ScheduleApp.BuildingBlocks/ScheduleApp.BuildingBlocks.csproj", "api/src/BuildingBlocks/ScheduleApp.BuildingBlocks/"]
COPY ["api/src/Modules/Identity/ScheduleApp.Modules.Identity/ScheduleApp.Modules.Identity.csproj", "api/src/Modules/Identity/ScheduleApp.Modules.Identity/"]
COPY ["api/src/Modules/Catalog/ScheduleApp.Modules.Catalog/ScheduleApp.Modules.Catalog.csproj", "api/src/Modules/Catalog/ScheduleApp.Modules.Catalog/"]
COPY ["api/src/Modules/Scheduling/ScheduleApp.Modules.Scheduling/ScheduleApp.Modules.Scheduling.csproj", "api/src/Modules/Scheduling/ScheduleApp.Modules.Scheduling/"]

RUN dotnet restore "api/src/ScheduleApp.Api/ScheduleApp.Api.csproj"

COPY api/src/ api/src/
RUN dotnet build "api/src/ScheduleApp.Api/ScheduleApp.Api.csproj" -c Release --no-restore

# Stage 2: Publish
FROM build AS publish
RUN dotnet publish "api/src/ScheduleApp.Api/ScheduleApp.Api.csproj" -c Release -o /app/publish /p:UseAppHost=false --no-restore

# Stage 3: Runtime enxuto (ASP.NET Core 8 + tzdata São Paulo + Python 3 + OR-Tools CP-SAT)
FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS final
WORKDIR /app

ENV TZ=America/Sao_Paulo
ENV DOTNET_EnableDiagnostics=0

RUN apt-get update && apt-get install -y --no-install-recommends \
      tzdata \
      python3 \
      python3-venv \
      python3-pip \
    && ln -snf /usr/share/zoneinfo/$TZ /etc/localtime \
    && echo $TZ > /etc/timezone \
    && rm -rf /var/lib/apt/lists/*

# Ambiente isolado do solver Python OR-Tools (resolvido automaticamente por PythonSolverRunner)
COPY solver/requirements.txt /app/solver/requirements.txt
RUN python3 -m venv /app/solver/.venv \
    && /app/solver/.venv/bin/pip install --no-cache-dir -r /app/solver/requirements.txt

COPY solver/solve_timetable.py /app/solver/solve_timetable.py
COPY --from=publish /app/publish /app

EXPOSE 8080
ENTRYPOINT ["dotnet", "ScheduleApp.Api.dll"]
