using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SecureGate.Data;
using SecureGate.Infrastructure;
using SecureGate.Models;
using SecureGate.Services;

namespace SecureGate.Controllers;

public record SettingsRequest(
    int? MaxAttempts, int? LockMinutes, bool? AutoBlockEnabled, int? AutoBlockThreshold,
    int? AutoBlockMinutes, bool? CaptchaEnabled, int? MinStrength);

[ApiController]
[Route("api/settings")]
public class SettingsController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly SettingsService _settings;
    private readonly LogService _log;
    private readonly BlockList _blockList;
    private readonly IConfiguration _config;

    public SettingsController(AppDbContext db, SettingsService settings, LogService log, BlockList blockList, IConfiguration config)
    {
        _db = db;
        _settings = settings;
        _log = log;
        _blockList = blockList;
        _config = config;
    }

    // Khach chi thay cac thong so can de hien thi form dang nhap / dang ky
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var s = await _settings.GetAsync();
        if (User.IsInRole("admin")) return Ok(Dto.Settings(s));
        return Ok(new
        {
            maxAttempts = s.MaxAttempts,
            lockMinutes = s.LockMinutes,
            autoBlockMinutes = s.AutoBlockMinutes,
            captchaEnabled = s.CaptchaEnabled,
            minStrength = s.MinStrength
        });
    }

    [HttpPut]
    [Authorize(Roles = "admin")]
    public async Task<IActionResult> Put([FromBody] SettingsRequest req)
    {
        var s = await _settings.GetAsync();
        var changed = new List<string>();

        static bool InRange(int? v, int min, int max) => v == null || (v >= min && v <= max);
        if (!InRange(req.MaxAttempts, 1, 10)) return Bad("Số lần sai tối đa phải từ 1 đến 10.");
        if (!InRange(req.LockMinutes, 1, 1440)) return Bad("Thời gian khóa phải từ 1 đến 1440 phút.");
        if (!InRange(req.AutoBlockThreshold, 3, 100)) return Bad("Ngưỡng tự chặn phải từ 3 đến 100 lần.");
        if (!InRange(req.AutoBlockMinutes, 1, 525_600)) return Bad("Thời gian tự chặn không hợp lệ.");
        if (!InRange(req.MinStrength, 1, 3)) return Bad("Độ mạnh mật khẩu phải từ 1 đến 3.");

        void Apply<T>(T? value, T current, Action<T> set, string name) where T : struct
        {
            if (value == null || EqualityComparer<T>.Default.Equals(value.Value, current)) return;
            set(value.Value);
            changed.Add(name);
        }
        Apply(req.MaxAttempts, s.MaxAttempts, v => s.MaxAttempts = v, "maxAttempts");
        Apply(req.LockMinutes, s.LockMinutes, v => s.LockMinutes = v, "lockMinutes");
        Apply(req.AutoBlockEnabled, s.AutoBlockEnabled, v => s.AutoBlockEnabled = v, "autoBlockEnabled");
        Apply(req.AutoBlockThreshold, s.AutoBlockThreshold, v => s.AutoBlockThreshold = v, "autoBlockThreshold");
        Apply(req.AutoBlockMinutes, s.AutoBlockMinutes, v => s.AutoBlockMinutes = v, "autoBlockMinutes");
        Apply(req.CaptchaEnabled, s.CaptchaEnabled, v => s.CaptchaEnabled = v, "captchaEnabled");
        Apply(req.MinStrength, s.MinStrength, v => s.MinStrength = v, "minStrength");

        _log.Add("settings_changed", ClientIp.Get(HttpContext), User.Identity?.Name ?? "", string.Join(", ", changed));
        await _db.SaveChangesAsync();
        return Ok(Dto.Settings(s));

        IActionResult Bad(string error) => BadRequest(new { ok = false, error });
    }

    // Dung cho demo: xoa nhat ky, danh sach IP, bo dem khoa va dua cai dat ve mac dinh (giu nguyen tai khoan)
    [HttpPost("reset")]
    [Authorize(Roles = "admin")]
    public async Task<IActionResult> Reset()
    {
        if (!_config.GetValue("Demo:AllowReset", false))
            return StatusCode(StatusCodes.Status403Forbidden, new { ok = false, error = "Chức năng đặt lại đã bị tắt." });

        await _db.Logs.ExecuteDeleteAsync();
        await _db.Ips.ExecuteDeleteAsync();
        await _db.Guards.ExecuteDeleteAsync();
        await _db.AiNotes.ExecuteDeleteAsync();
        await _db.Settings.ExecuteDeleteAsync();
        _db.ChangeTracker.Clear();
        _blockList.Clear();

        _db.Settings.Add(new AppSettings());
        _log.Add("settings_changed", ClientIp.Get(HttpContext), User.Identity?.Name ?? "", "Đặt lại dữ liệu demo");
        await _db.SaveChangesAsync();
        return Ok(new { ok = true });
    }
}
