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

public record RoleRequest(string? Role);
public record PasswordRequest(string? OldPassword, string? NewPassword);

[ApiController]
[Route("api/users")]
[Authorize(Roles = "admin")]
public class UsersController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly LogService _log;
    private readonly SettingsService _settings;
    private readonly PasswordService _passwords;

    public UsersController(AppDbContext db, LogService log, SettingsService settings, PasswordService passwords)
    {
        _db = db;
        _log = log;
        _settings = settings;
        _passwords = passwords;
    }

    private string Actor => User.Identity?.Name ?? "";
    private string Ip => ClientIp.Get(HttpContext);
    private bool IsSelf(string username) => string.Equals(username, Actor, StringComparison.OrdinalIgnoreCase);

    private Task<User?> Find(string username) => _db.Users.FirstOrDefaultAsync(u => u.Username == username);

    [HttpGet]
    public async Task<IActionResult> List()
    {
        var now = Clock.Now();
        var locks = await _db.Guards.AsNoTracking()
            .Where(g => g.LockedUntil > now)
            .ToDictionaryAsync(g => g.Key, g => g.LockedUntil);
        var users = await _db.Users.AsNoTracking().OrderBy(u => u.Id).ToListAsync();
        return Ok(users.Select(u => Dto.User(u, locks.GetValueOrDefault(u.Username.ToLowerInvariant()))));
    }

    [HttpPost("{username}/unlock")]
    public async Task<IActionResult> Unlock(string username)
    {
        var u = await Find(username);
        if (u == null) return NotFound(new { ok = false, error = "Không tìm thấy tài khoản." });
        var guard = await _db.Guards.FindAsync(u.Username.ToLowerInvariant());
        if (guard != null) _db.Guards.Remove(guard);
        _log.Add("account_unlocked", Ip, u.Username, "bởi " + Actor);
        await _db.SaveChangesAsync();
        return Ok(new { ok = true });
    }

    [HttpPost("{username}/disable")]
    public Task<IActionResult> Disable(string username) => SetDisabled(username, true);

    [HttpPost("{username}/enable")]
    public Task<IActionResult> Enable(string username) => SetDisabled(username, false);

    private async Task<IActionResult> SetDisabled(string username, bool disabled)
    {
        if (disabled && IsSelf(username)) return BadRequest(new { ok = false, error = "Không thể tự vô hiệu hóa tài khoản của mình." });
        var u = await Find(username);
        if (u == null) return NotFound(new { ok = false, error = "Không tìm thấy tài khoản." });
        u.Disabled = disabled;
        _log.Add(disabled ? "account_disabled" : "account_enabled", Ip, u.Username, "bởi " + Actor);
        await _db.SaveChangesAsync();
        return Ok(new { ok = true });
    }

    [HttpPut("{username}/role")]
    public async Task<IActionResult> SetRole(string username, [FromBody] RoleRequest req)
    {
        if (req.Role != "admin" && req.Role != "user") return BadRequest(new { ok = false, error = "Vai trò không hợp lệ." });
        if (IsSelf(username)) return BadRequest(new { ok = false, error = "Không thể tự đổi vai trò của mình." });
        var u = await Find(username);
        if (u == null) return NotFound(new { ok = false, error = "Không tìm thấy tài khoản." });
        u.Role = req.Role;
        await _db.SaveChangesAsync();
        return Ok(new { ok = true });
    }

    [HttpDelete("{username}")]
    public async Task<IActionResult> Delete(string username)
    {
        if (IsSelf(username)) return BadRequest(new { ok = false, error = "Không thể tự xóa tài khoản của mình." });
        var u = await Find(username);
        if (u == null) return NotFound(new { ok = false, error = "Không tìm thấy tài khoản." });
        var guard = await _db.Guards.FindAsync(u.Username.ToLowerInvariant());
        if (guard != null) _db.Guards.Remove(guard);
        _db.Users.Remove(u);
        _log.Add("account_deleted", Ip, u.Username, "bởi " + Actor);
        await _db.SaveChangesAsync();
        return Ok(new { ok = true });
    }
}

// Tach rieng vi chi can dang nhap (khong can admin)
[ApiController]
[Route("api/users")]
[Authorize]
public class PasswordController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly LogService _log;
    private readonly SettingsService _settings;
    private readonly PasswordService _passwords;

    public PasswordController(AppDbContext db, LogService log, SettingsService settings, PasswordService passwords)
    {
        _db = db;
        _log = log;
        _settings = settings;
        _passwords = passwords;
    }

    private string Actor => User.Identity?.Name ?? "";
    private string Ip => ClientIp.Get(HttpContext);
    private bool IsSelf(string username) => string.Equals(username, Actor, StringComparison.OrdinalIgnoreCase);
    private Task<User?> Find(string username) => _db.Users.FirstOrDefaultAsync(u => u.Username == username);

    // Moi nguoi dung dang nhap chi doi duoc mat khau cua chinh minh (phai dung mat khau cu)
    [HttpPost("{username}/password")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> ChangePassword(string username, [FromBody] PasswordRequest req)
    {
        if (!IsSelf(username)) return StatusCode(StatusCodes.Status403Forbidden, new { ok = false, error = "Chỉ được đổi mật khẩu của chính mình." });
        var u = await Find(Actor);
        if (u == null) return NotFound(new { ok = false, error = "Không tìm thấy tài khoản." });

        var oldPw = req.OldPassword ?? "";
        var newPw = req.NewPassword ?? "";
        if (oldPw.Length > PasswordPolicy.MaxLength || !_passwords.Verify(oldPw, u.PasswordHash))
            return BadRequest(new { ok = false, field = "old", error = "Mật khẩu hiện tại không đúng." });

        var s = await _settings.GetAsync();
        if (newPw.Length > PasswordPolicy.MaxLength || PasswordPolicy.Level(newPw) < s.MinStrength)
            return BadRequest(new { ok = false, field = "new", error = "Mật khẩu mới chưa đủ mạnh." });
        if (newPw == oldPw)
            return BadRequest(new { ok = false, field = "new", error = "Mật khẩu mới phải khác mật khẩu hiện tại." });

        u.PasswordHash = _passwords.Hash(newPw);
        _log.Add("password_changed", Ip, u.Username);
        await _db.SaveChangesAsync();

        // Cap lai cookie cho phien hien tai voi dau van tay moi
        var auth = await HttpContext.AuthenticateAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        await HttpContext.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme,
            AuthController.BuildPrincipal(u), auth.Properties);
        return Ok(new { ok = true });
    }
}
