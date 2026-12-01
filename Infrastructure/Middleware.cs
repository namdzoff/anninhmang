using Microsoft.AspNetCore.Authentication;
using SecureGate.Services;

namespace SecureGate.Infrastructure;

// Chan moi request tu IP dang bi blocked, tru vai duong dan can de trang dang nhap hien thong bao
public class BlockedIpMiddleware
{
    private static readonly string[] Allowed =
    {
        "/login.html", "/css/", "/js/", "/assets/", "/favicon",
        "/api/login", "/api/ips/mine", "/api/settings", "/api/me", "/api/whoami"
    };

    private readonly RequestDelegate _next;
    public BlockedIpMiddleware(RequestDelegate next) => _next = next;

    public async Task InvokeAsync(HttpContext ctx, BlockList blockList)
    {
        var ip = ClientIp.Get(ctx);
        if (!blockList.IsBlocked(ip)) { await _next(ctx); return; }

        var path = ctx.Request.Path.Value ?? "/";
        var method = ctx.Request.Method;
        var read = method == "GET" || method == "HEAD";
        var allowed = path.Equals("/api/login", StringComparison.OrdinalIgnoreCase)
            ? method == "POST"
            : read && Allowed.Any(a => path.StartsWith(a, StringComparison.OrdinalIgnoreCase));
        if (allowed)
        {
            await _next(ctx);
            return;
        }

        // Quan tri vien da dang nhap van thao tac duoc (de co the bo chan chinh minh)
        if (ctx.Request.Cookies.ContainsKey("sg.auth"))
        {
            var auth = await ctx.AuthenticateAsync();
            if (auth.Succeeded && auth.Principal!.IsInRole("admin")) { await _next(ctx); return; }
        }

        ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
        if (path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase))
            await ctx.Response.WriteAsJsonAsync(new { ok = false, reason = "ip_blocked" });
    }
}

// Cac route gia: cham vao la bi chan ngay, tra 404 binh thuong de khong lo day la bay
public class HoneypotMiddleware
{
    private readonly RequestDelegate _next;
    private readonly string[] _paths;

    public HoneypotMiddleware(RequestDelegate next, IConfiguration config)
    {
        _next = next;
        _paths = config.GetSection("Honeypot:Paths").Get<string[]>() ?? Array.Empty<string>();
    }

    public async Task InvokeAsync(HttpContext ctx)
    {
        var path = ctx.Request.Path.Value ?? "/";
        if (!_paths.Any(p => path.Equals(p, StringComparison.OrdinalIgnoreCase) ||
                             path.StartsWith(p.TrimEnd('/') + "/", StringComparison.OrdinalIgnoreCase)))
        {
            await _next(ctx);
            return;
        }

        var ip = ClientIp.Get(ctx);
        var log = ctx.RequestServices.GetRequiredService<LogService>();
        var ips = ctx.RequestServices.GetRequiredService<IpService>();
        var db = ctx.RequestServices.GetRequiredService<Data.AppDbContext>();

        log.Add("honeypot_triggered", ip, "", ctx.Request.Method + " " + path);
        await db.SaveChangesAsync();
        await ips.BlockAsync(ip, "Chạm bẫy honeypot", 30, auto: true);

        ctx.Response.StatusCode = StatusCodes.Status404NotFound;
    }
}

// Thao tac ghi tren /api phai kem header tu frontend (lop phong CSRF bo sung cho SameSite=Lax)
public class CsrfHeaderMiddleware
{
    private readonly RequestDelegate _next;
    public CsrfHeaderMiddleware(RequestDelegate next) => _next = next;

    public async Task InvokeAsync(HttpContext ctx)
    {
        var m = ctx.Request.Method;
        var unsafeMethod = m != "GET" && m != "HEAD" && m != "OPTIONS";
        if (unsafeMethod && ctx.Request.Path.StartsWithSegments("/api") &&
            ctx.Request.Headers["X-Requested-With"] != "SecureGate")
        {
            ctx.Response.StatusCode = StatusCodes.Status400BadRequest;
            await ctx.Response.WriteAsJsonAsync(new { ok = false, error = "Yêu cầu không hợp lệ." });
            return;
        }
        await _next(ctx);
    }
}

public class SecurityHeadersMiddleware
{
    private readonly RequestDelegate _next;
    public SecurityHeadersMiddleware(RequestDelegate next) => _next = next;

    public Task InvokeAsync(HttpContext ctx)
    {
        var h = ctx.Response.Headers;
        h["X-Content-Type-Options"] = "nosniff";
        h["X-Frame-Options"] = "DENY";
        h["Referrer-Policy"] = "same-origin";
        if (ctx.Request.Path.StartsWithSegments("/api")) h["Cache-Control"] = "no-store";
        return _next(ctx);
    }
}
