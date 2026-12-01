using SecureGate.Models;

namespace SecureGate.Controllers;

public static class Dto
{
    // Khong bao gio tra passwordHash
    public static object User(User u, long lockedUntil) => new
    {
        username = u.Username,
        fullname = u.Fullname,
        email = u.Email,
        role = u.Role,
        createdAt = u.CreatedAt,
        lastLogin = u.LastLogin,
        disabled = u.Disabled,
        lockedUntil
    };

    public static object Ip(IpRecord r, string? note = null) => new
    {
        ip = r.Ip,
        fails = r.Fails,
        last = r.Last,
        status = r.Status,
        until = r.Until,
        reason = r.Reason,
        note
    };

    public static object Log(LogEntry l) => new
    {
        id = l.Id,
        time = l.Time,
        type = l.Type,
        ip = l.Ip,
        username = l.Username,
        detail = l.Detail
    };

    public static object Settings(AppSettings s) => new
    {
        maxAttempts = s.MaxAttempts,
        lockMinutes = s.LockMinutes,
        autoBlockEnabled = s.AutoBlockEnabled,
        autoBlockThreshold = s.AutoBlockThreshold,
        autoBlockMinutes = s.AutoBlockMinutes,
        captchaEnabled = s.CaptchaEnabled,
        minStrength = s.MinStrength
    };
}
