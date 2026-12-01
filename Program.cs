using System.Security.Cryptography;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using SecureGate.Background;
using SecureGate.Controllers;
using SecureGate.Data;
using SecureGate.Infrastructure;
using SecureGate.Models;
using SecureGate.Services;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;

// ---------- co so du lieu ----------
var dataDir = Path.Combine(builder.Environment.ContentRootPath, "App_Data");
Directory.CreateDirectory(dataDir);
var dbPath = config["Database:Path"] is { Length: > 0 } p ? Path.GetFullPath(p, builder.Environment.ContentRootPath)
    : Path.Combine(dataDir, "securegate.db");
builder.Services.AddDbContext<AppDbContext>(o => o.UseSqlite($"Data Source={dbPath};Default Timeout=30"));

// ---------- dich vu ----------
builder.Services.AddScoped<SettingsService>();
builder.Services.AddScoped<LogService>();
builder.Services.AddScoped<IpService>();
builder.Services.AddScoped<LoginService>();
builder.Services.AddSingleton<BlockList>();
builder.Services.AddSingleton<PasswordService>();
builder.Services.AddSingleton<CaptchaService>();
builder.Services.AddHostedService<SweepService>();
builder.Services.AddHostedService<SelfHealService>();
builder.Services.AddHostedService<AiAnalysisService>();
builder.Services.AddHttpClient("gemini", c => c.Timeout = TimeSpan.FromSeconds(10));

// ---------- xac thuc bang cookie ----------
var securePolicy = config["Security:CookieSecurePolicy"] == "SameAsRequest"
    ? CookieSecurePolicy.SameAsRequest
    : CookieSecurePolicy.Always;

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(o =>
    {
        o.Cookie.Name = "sg.auth";
        o.Cookie.HttpOnly = true;
        o.Cookie.SameSite = SameSiteMode.Lax;
        o.Cookie.SecurePolicy = securePolicy;
        o.ExpireTimeSpan = TimeSpan.FromHours(8);
        o.SlidingExpiration = true;
        o.Events.OnRedirectToLogin = c => { c.Response.StatusCode = StatusCodes.Status401Unauthorized; return Task.CompletedTask; };
        o.Events.OnRedirectToAccessDenied = c => { c.Response.StatusCode = StatusCodes.Status403Forbidden; return Task.CompletedTask; };
        // Moi request: tai khoan bi xoa / vo hieu hoa / doi vai tro / doi mat khau thi phien cu mat hieu luc
        o.Events.OnValidatePrincipal = async c =>
        {
            var name = c.Principal?.Identity?.Name;
            var db = c.HttpContext.RequestServices.GetRequiredService<AppDbContext>();
            var u = name == null ? null : await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Username == name);
            var ok = u != null && !u.Disabled
                     && c.Principal!.IsInRole(u.Role)
                     && c.Principal.FindFirst("stamp")?.Value == AuthController.Stamp(u.PasswordHash);
            if (!ok)
            {
                c.RejectPrincipal();
                await c.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            }
        };
    });
builder.Services.AddAuthorization();

// ---------- reverse proxy (chi tin X-Forwarded-For tu proxy duoc khai bao) ----------
var proxies = config.GetSection("Proxy:KnownProxies").Get<string[]>() ?? Array.Empty<string>();
if (proxies.Length > 0)
{
    builder.Services.Configure<ForwardedHeadersOptions>(o =>
    {
        o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
        o.ForwardLimit = 1;
        foreach (var proxy in proxies) o.KnownProxies.Add(System.Net.IPAddress.Parse(proxy));
    });
}

// ---------- gioi han toc do theo IP ----------
var globalPerMinute = config.GetValue("RateLimit:GlobalPerMinute", 1200);
var authPerMinute = config.GetValue("RateLimit:AuthPerMinute", 30);
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.OnRejected = async (ctx, ct) =>
    {
        ctx.HttpContext.Response.Headers.RetryAfter = "60";
        if (ctx.HttpContext.Request.Path.StartsWithSegments("/api"))
            await ctx.HttpContext.Response.WriteAsJsonAsync(new { ok = false, reason = "rate_limited" }, ct);
    };
    o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
        RateLimitPartition.GetFixedWindowLimiter("g:" + ClientIp.Get(ctx), _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = globalPerMinute,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        }));
    o.AddPolicy("auth", ctx =>
        RateLimitPartition.GetFixedWindowLimiter("a:" + ClientIp.Get(ctx), _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = authPerMinute,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        }));
});

builder.Services.AddControllers();

var app = builder.Build();

// ---------- khoi tao CSDL ----------
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    db.Database.EnsureCreated();
    db.Database.ExecuteSqlRaw("PRAGMA journal_mode=WAL;");

    // Lenh khan cap: dotnet SecureGate.dll --unblock-all
    if (args.Contains("--unblock-all"))
    {
        db.Ips.ExecuteUpdate(s => s.SetProperty(r => r.Status, IpStatus.Normal).SetProperty(r => r.Until, (long?)null));
        db.Guards.ExecuteDelete();
        Console.WriteLine("Da mo khoa tat ca IP va tai khoan.");
        return;
    }

    if (!db.Settings.Any()) { db.Settings.Add(new AppSettings()); db.SaveChanges(); }
    SeedAdmin(db, config, dataDir, scope.ServiceProvider.GetRequiredService<PasswordService>(), app.Logger);

    var blockList = app.Services.GetRequiredService<BlockList>();
    var now = Clock.Now();
    foreach (var r in db.Ips.AsNoTracking().Where(r => r.Status == IpStatus.Blocked && (r.Until == null || r.Until > now)))
        blockList.Set(r.Ip, r.Until);
}

// ---------- pipeline ----------
if (proxies.Length > 0) app.UseForwardedHeaders();
app.UseMiddleware<SecurityHeadersMiddleware>();
app.UseMiddleware<BlockedIpMiddleware>();
app.UseRateLimiter();
app.UseMiddleware<HoneypotMiddleware>();
app.UseMiddleware<CsrfHeaderMiddleware>();
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();

app.Run();

// Tao tai khoan admin dau tien neu chua co nguoi dung nao. Mat khau lay tu cau hinh / bien moi truong,
// neu khong co thi sinh ngau nhien va ghi vao App_Data/first-run-admin.txt (xoa file sau khi doc).
static void SeedAdmin(AppDbContext db, IConfiguration config, string dataDir, PasswordService passwords, ILogger logger)
{
    if (db.Users.Any()) return;

    var username = config["Seed:AdminUsername"] is { Length: > 0 } u ? u : "admin";
    var email = config["Seed:AdminEmail"] is { Length: > 0 } e ? e : "admin@securegate.local";
    var password = config["Seed:AdminPassword"];
    var generated = string.IsNullOrWhiteSpace(password);
    if (generated)
    {
        const string chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%";
        password = new string(Enumerable.Range(0, 16).Select(_ => chars[RandomNumberGenerator.GetInt32(chars.Length)]).ToArray());
    }

    db.Users.Add(new User
    {
        Username = username,
        Fullname = "Quản trị viên",
        Email = email,
        Role = "admin",
        PasswordHash = passwords.Hash(password!),
        CreatedAt = Clock.Now()
    });
    db.SaveChanges();

    if (generated)
    {
        var file = Path.Combine(dataDir, "first-run-admin.txt");
        File.WriteAllText(file, $"username: {username}{Environment.NewLine}password: {password}{Environment.NewLine}");
        logger.LogWarning("Created admin '{User}' with a generated password, see {File} (delete it after use)", username, file);
    }
    else
    {
        logger.LogInformation("Created admin '{User}' from configuration", username);
    }
}
