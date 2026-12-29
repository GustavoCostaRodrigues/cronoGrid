using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using ScheduleApp.BuildingBlocks.Modules;
using ScheduleApp.BuildingBlocks.Security;
using ScheduleApp.BuildingBlocks.Supabase;
using ScheduleApp.Modules.Catalog;
using ScheduleApp.Modules.Identity;
using ScheduleApp.Modules.Scheduling;

// Carrega variáveis locais de api/.env (ignorado pelo Git) sem sobrescrever variáveis do SO
LoadLocalEnvFile();
MapShortEnvAliases();

var builder = WebApplication.CreateBuilder(args);

// Vincula Kestrel dinamicamente à porta injetada pela Vercel/Docker ($PORT)
var runtimePort = Environment.GetEnvironmentVariable("PORT");
if (!string.IsNullOrWhiteSpace(runtimePort))
{
    builder.WebHost.UseUrls($"http://0.0.0.0:{runtimePort}");
}

// Aceita X-Forwarded-For / X-Forwarded-Proto do proxy reverso da Vercel
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});

var jwtSection = builder.Configuration.GetSection(JwtOptions.SectionName);
var jwtOptions = jwtSection.Get<JwtOptions>() ?? new JwtOptions();

if (string.IsNullOrWhiteSpace(jwtOptions.SigningKey) || jwtOptions.SigningKey.Length < 32)
{
    throw new InvalidOperationException(
        "Jwt:SigningKey deve ser configurada (mínimo 32 caracteres) no api/.env ou via variável de ambiente.");
}

var supabaseSection = builder.Configuration.GetSection(SupabaseOptions.SectionName);
var supabaseOptions = supabaseSection.Get<SupabaseOptions>() ?? new SupabaseOptions();
if (!supabaseOptions.IsConfigured)
{
    throw new InvalidOperationException(
        "Configure Supabase__Url, Supabase__PublishableKey e Supabase__SecretKey no arquivo api/.env.");
}

builder.Services.Configure<JwtOptions>(jwtSection);
builder.Services.Configure<SupabaseOptions>(supabaseSection);
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ITenantContext, HttpTenantContext>();
builder.Services.AddHttpClient<SupabaseApiClient>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(20);
});

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = jwtOptions.Issuer,
            ValidateAudience = true,
            ValidAudience = jwtOptions.Audience,
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtOptions.SigningKey)),
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromSeconds(30)
        };
    });

// Políticas RBAC centralizadas no código C# (fronteira rígida entre Admin da Plataforma e Escolas)
builder.Services.AddAuthorization(options =>
{
    options.AddPolicy(PolicyNames.PlatformAdminOnly, policy =>
        policy.RequireAuthenticatedUser()
              .RequireClaim("platform_admin", "true")
              .RequireRole(RoleNames.PlatformAdmin));

    options.AddPolicy(PolicyNames.TenantMember, policy =>
        policy.RequireAuthenticatedUser()
              .RequireClaim("platform_admin", "false")
              .RequireClaim("tenant_id"));

    options.AddPolicy(PolicyNames.TenantManagement, policy =>
        policy.RequireAuthenticatedUser()
              .RequireClaim("platform_admin", "false")
              .RequireClaim("tenant_id")
              .RequireRole(RoleNames.Director, RoleNames.Supervisor));

    options.AddPolicy(PolicyNames.TenantDirectorOnly, policy =>
        policy.RequireAuthenticatedUser()
              .RequireClaim("platform_admin", "false")
              .RequireClaim("tenant_id")
              .RequireRole(RoleNames.Director));
});

builder.Services.AddCors(options =>
{
    options.AddPolicy("FrontendPolicy", policy =>
    {
        // Autenticação 100% via Bearer JWT (sem cookies): libera clientes desktop (Windows) e web
        policy.AllowAnyOrigin()
            .AllowAnyHeader()
            .AllowAnyMethod();
    });
});

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "ScheduleApp Modular Monolith API",
        Version = "v1"
    });

    c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Name = "Authorization",
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = ParameterLocation.Header,
        Description = "Informe o token JWT no formato: Bearer {seu_token}"
    });

    c.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecurityScheme
            {
                Reference = new OpenApiReference { Type = ReferenceType.SecurityScheme, Id = "Bearer" }
            },
            Array.Empty<string>()
        }
    });
});

IModule[] modules =
[
    new IdentityModule(),
    new CatalogModule(),
    new SchedulingModule()
];

foreach (var module in modules)
{
    module.RegisterServices(builder.Services, builder.Configuration);
}

var app = builder.Build();

app.UseExceptionHandler(exceptionApp =>
{
    exceptionApp.Run(async context =>
    {
        var feature = context.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>();
        var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("GlobalExceptionHandler");
        if (feature?.Error is not null)
        {
            logger.LogError(feature.Error, "Erro não tratado em {Path}", context.Request.Path);
        }

        context.Response.StatusCode = StatusCodes.Status500InternalServerError;
        context.Response.ContentType = "application/json";
        var message = app.Environment.IsDevelopment() && feature?.Error is not null
            ? $"Erro interno no servidor: {feature.Error.Message}"
            : "Ocorreu um erro interno ao processar sua solicitação.";

        await context.Response.WriteAsJsonAsync(new { code = "INTERNAL_ERROR", message });
    });
});

app.Logger.LogInformation(
    "ScheduleApp API iniciada em modo Zero-Trust Server-Side (políticas centralizadas em C# + Supabase Auth).");

app.UseForwardedHeaders();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseCors("FrontendPolicy");
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/api/v1/health", () => Results.Ok(new
{
    service = "ScheduleApp.Api",
    architecture = "modular-monolith",
    mode = "supabase-server-side",
    modules = modules.Select(m => m.Name),
    timestamp = DateTimeOffset.UtcNow
})).WithTags("System").AllowAnonymous();

foreach (var module in modules)
{
    module.MapEndpoints(app);
}

app.Run();

static void LoadLocalEnvFile()
{
    var candidates = new[]
    {
        Path.Combine(Directory.GetCurrentDirectory(), ".env"),
        Path.Combine(Directory.GetCurrentDirectory(), "api", ".env"),
        Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), "..", "..", ".env"))
    };

    var envPath = candidates.FirstOrDefault(File.Exists);
    if (envPath is null) return;

    foreach (var rawLine in File.ReadAllLines(envPath))
    {
        var line = rawLine.Trim();
        if (string.IsNullOrEmpty(line) || line.StartsWith('#')) continue;

        var sep = line.IndexOf('=');
        if (sep <= 0) continue;

        var key = line[..sep].Trim();
        var value = line[(sep + 1)..].Trim().Trim('"');

        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(key)))
        {
            Environment.SetEnvironmentVariable(key, value);
        }
    }
}

static void MapShortEnvAliases()
{
    (string Alias, string Canonical)[] aliases =
    [
        ("SUPABASE_URL", "Supabase__Url"),
        ("SUPABASE_PUBLISHABLE_KEY", "Supabase__PublishableKey"),
        ("SUPABASE_ANON_KEY", "Supabase__PublishableKey"),
        ("SUPABASE_SECRET_KEY", "Supabase__SecretKey"),
        ("SUPABASE_SERVICE_ROLE_KEY", "Supabase__SecretKey"),
        ("JWT_SIGNING_KEY", "Jwt__SigningKey")
    ];

    foreach (var (alias, canonical) in aliases)
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(canonical)))
        {
            var val = Environment.GetEnvironmentVariable(alias);
            if (!string.IsNullOrWhiteSpace(val))
            {
                Environment.SetEnvironmentVariable(canonical, val);
            }
        }
    }
}
