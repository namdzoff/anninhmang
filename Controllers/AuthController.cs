using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using SecureGate.Data;
using SecureGate.Infrastructure;
using SecureGate.Models;
using SecureGate.Services;

namespace SecureGate.Controllers;

public record LoginRequest(string? Username, string? Password, bool Remember);

public record RegisterRequest(string? Fullname, string? Email, string? Username, string? Password,
    string? CaptchaId, string? CaptchaInput);

[ApiController]
[Route("api")]
public class AuthController : ControllerBase
{
    private static readonly Regex UsernameRx = new(@"^[a-zA-Z0-9_.]{3,32}$", RegexOptions.Compiled);
    private static readonly Regex EmailRx = new(@"^[^\s@]+@[^\s@]+\.[^\s@]+$", RegexOptions.Compiled);

    private readonly AppDbContext _db;
    private readonly LoginService _login;
    private readonly SettingsService _settings;
    private readonly LogService _log;
    private readonly PasswordService _passwords;
    private readonly CaptchaService _captcha;

    public AuthController(AppDbContext db, LoginService login, SettingsService settings, LogService log,
        PasswordService passwords, CaptchaService captcha)
    {
        _db = db;
        _login = login;
        _settings = settings;
        _log = log;
        _passwords = passwords;
        _captcha = captcha;
    }

    // Dau van tay mat khau: doi mat khau thi cac phien cu mat hieu luc
    public static string Stamp(string passwordHash) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(passwordHash)))[..16];

    public static ClaimsPrincipal BuildPrincipal(User u)
    {
        var identity = new ClaimsIdentity(new[]
        {
            new Claim(ClaimTypes.Name, u.Username),
            new Claim(ClaimTypes.Role, u.Role),
            new Claim("stamp", Stamp(u.PasswordHash))
        }, CookieAuthenticationDefaults.AuthenticationScheme);
        return new ClaimsPrincipal(identity);
    }

    public static AuthenticationProperties SessionProps(bool remember) => new()
    {
        IsPersistent = remember,
        ExpiresUtc = DateTimeOffset.UtcNow.Add(remember ? TimeSpan.FromDays(7) : TimeSpan.FromHours(8))
    };

    [HttpPost("login")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Login([FromBody] LoginRequest req)
    {
        var ip = ClientIp.Get(HttpContext);
        var r = await _login.LoginAsync(req.Username, req.Password, ip);
        if (r.Ok)
        {
            await HttpContext.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme,
                BuildPrincipal(r.User!), SessionProps(req.Remember));
            return Ok(new { ok = true });
        }

        var body = new { ok = false, reason = r.Reason, used = r.Used, max = r.Max, remaining = r.Remaining, lockedUntil = r.LockedUntil, until = r.Until };
        return r.Reason switch
        {
            "locked" => StatusCode(StatusCodes.Status423Locked, body),
            "ip_blocked" or "disabled" => StatusCode(StatusCodes.Status403Forbidden, body),
            _ => StatusCode(StatusCodes.Status401Unauthorized, body)
        };
    }

    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        var name = User.Identity?.Name;
        if (!string.IsNullOrEmpty(name))
        {
            _log.Add("logout", ClientIp.Get(HttpContext), name);
            await _db.SaveChangesAsync();
        }
        await HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        return Ok(new { ok = true });
    }

    [HttpGet("me")]
    public async Task<IActionResult> Me()
    {
        var name = User.Identity?.Name;
        if (string.IsNullOrEmpty(name)) return Unauthorized(new { ok = false });
        var u = await _db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Username == name);
        if (u == null || u.Disabled) return Unauthorized(new { ok = false });
        return Ok(Dto.User(u, 0));
    }

    // IP cua chinh nguoi goi, chi de hien thi "may nay" tren giao dien
    [HttpGet("whoami")]
    public IActionResult WhoAmI() => Ok(new { ip = ClientIp.Get(HttpContext) });

    [Authorize]
    [HttpGet("version")]
    public IActionResult Version() => Ok(new { version = AppDbContext.Version });

    [HttpGet("captcha")]
    [EnableRateLimiting("auth")]
    public IActionResult Captcha()
    {
        var (id, image) = _captcha.Create();
        return Ok(new { captchaId = id, image });
    }

    [HttpPost("register")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Register([FromBody] RegisterRequest req)
    {
        var ip = ClientIp.Get(HttpContext);
        var s = await _settings.GetAsync();
        var username = (req.Username ?? "").Trim();
        var email = (req.Email ?? "").Trim();
        var fullname = (req.Fullname ?? "").Trim();
        var password = req.Password ?? "";

        IActionResult Fail(string field, string error, int status = 400) =>
            StatusCode(status, new { ok = false, field, error });

        if (s.CaptchaEnabled && !_captcha.Verify(req.CaptchaId, req.CaptchaInput))
        {
            _log.Add("captcha_failed", ip, LogService.Clip(username, 64));
            await _db.SaveChangesAsync();
            return Fail("captcha", "Mã xác minh không đúng, vui lòng thử lại");
        }

        if (!UsernameRx.IsMatch(username))
            return Fail("username", "Tên đăng nhập 3–32 ký tự, chỉ gồm chữ không dấu, số, dấu chấm hoặc gạch dưới.");
        if (fullname.Length == 0 || fullname.Length > 100) return Fail("fullname", "Họ và tên không hợp lệ.");
        if (email.Length > 254 || !EmailRx.IsMatch(email)) return Fail("email", "Địa chỉ email không hợp lệ.");
        if (password.Length > PasswordPolicy.MaxLength) return Fail("password", "Mật khẩu quá dài.");
        if (PasswordPolicy.Level(password) < s.MinStrength) return Fail("password", "Mật khẩu chưa đủ mạnh.");

        if (await _db.Users.AnyAsync(u => u.Username == username))
            return Fail("username", "Tên đăng nhập đã tồn tại.", 409);
        if (await _db.Users.AnyAsync(u => u.Email == email))
            return Fail("email", "Email này đã được sử dụng.", 409);

        _db.Users.Add(new User
        {
            Username = username,
            Fullname = fullname,
            Email = email,
            Role = "user",
            PasswordHash = _passwords.Hash(password),
            CreatedAt = Clock.Now()
        });
        _log.Add("register", ip, username);
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException)
        {
            return Fail("username", "Tên đăng nhập hoặc email đã được sử dụng.", 409);
        }
        return Ok(new { ok = true });
    }
}
