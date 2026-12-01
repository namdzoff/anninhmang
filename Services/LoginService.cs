using Microsoft.EntityFrameworkCore;
using SecureGate.Data;
using SecureGate.Infrastructure;
using SecureGate.Models;

namespace SecureGate.Services;

public record LoginResult(
    bool Ok,
    string? Reason = null,
    int? Used = null,
    int? Max = null,
    int? Remaining = null,
    long? LockedUntil = null,
    long? Until = null,
    User? User = null);

// Thu tu kiem tra giong login() trong js/store.js:
// IP blocked -> locked -> dung mat khau -> disabled -> sai mat khau (dem, khoa, tu chan IP)
public class LoginService
{
    // Cac cap nhat bo dem phai tuan tu de nhieu request song song khong vuot qua gioi han
    private static readonly SemaphoreSlim Gate = new(1, 1);

    private readonly AppDbContext _db;
    private readonly SettingsService _settings;
    private readonly IpService _ips;
    private readonly LogService _log;
    private readonly PasswordService _passwords;
    private readonly BlockList _blockList;

    public LoginService(AppDbContext db, SettingsService settings, IpService ips, LogService log,
        PasswordService passwords, BlockList blockList)
    {
        _db = db;
        _settings = settings;
        _ips = ips;
        _log = log;
        _passwords = passwords;
        _blockList = blockList;
    }

    public async Task<LoginResult> LoginAsync(string? identifier, string? password, string ip)
    {
        identifier = LogService.Clip((identifier ?? "").Trim(), 100);
        password ??= "";
        if (password.Length > PasswordPolicy.MaxLength) password = password[..PasswordPolicy.MaxLength];

        var s = await _settings.GetAsync();
        var user = await _db.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Username == identifier || u.Email == identifier);
        var key = (user?.Username ?? identifier).ToLowerInvariant();
        var who = user?.Username ?? identifier;

        // Kiem tra som, khong can giu khoa: IP bi chan / dang khoa thi khoi ton CPU bam mat khau
        var early = await PrecheckAsync(s, key, who, ip, track: false);
        if (early != null) return early;

        var passwordOk = _passwords.Verify(password, user?.PasswordHash);

        await Gate.WaitAsync();
        try
        {
            _db.ChangeTracker.Clear();
            var again = await PrecheckAsync(s, key, who, ip, track: true);
            if (again != null) return again;

            var now = Clock.Now();
            var rec = await _ips.GetOrCreateAsync(ip);
            rec.Last = now;
            var guard = await _db.Guards.FindAsync(key);

            if (user != null && passwordOk && !user.Disabled)
            {
                var current = await _db.Users.FirstOrDefaultAsync(u => u.Id == user.Id);
                if (current != null && !current.Disabled)
                {
                    if (guard != null) _db.Guards.Remove(guard);
                    rec.Fails = 0;
                    if (rec.Status == IpStatus.Locked)
                    {
                        rec.Status = IpStatus.Normal;
                        rec.Until = null;
                    }
                    current.LastLogin = now;
                    _log.Add("login_success", ip, current.Username);
                    await _db.SaveChangesAsync();
                    return new LoginResult(true, User: current);
                }
            }

            if (user != null && user.Disabled && passwordOk)
            {
                _log.Add("login_failed", ip, who, "Tài khoản đã bị vô hiệu hóa");
                await _db.SaveChangesAsync();
                return new LoginResult(false, "disabled");
            }

            // Sai thong tin -> tang bo dem
            if (guard == null)
            {
                guard = new Guard { Key = key };
                _db.Guards.Add(guard);
            }
            guard.Failed++;
            guard.UpdatedAt = now;
            rec.Fails++;

            LoginResult result = new(false, "invalid", guard.Failed, s.MaxAttempts, s.MaxAttempts - guard.Failed);

            if (guard.Failed >= s.MaxAttempts)
            {
                guard.LockedUntil = now + s.LockMinutes * Clock.Minute;
                if (rec.Status != IpStatus.Blocked)
                {
                    rec.Status = IpStatus.Locked;
                    rec.Until = guard.LockedUntil;
                    rec.Reason = $"Đăng nhập sai {s.MaxAttempts} lần liên tiếp";
                }
                _log.Add("login_failed", ip, who, $"Lần {guard.Failed} – Đã khóa {s.LockMinutes} phút");
                _log.Add("account_locked", ip, who, $"{s.LockMinutes} phút");
                result = new LoginResult(false, "locked", s.MaxAttempts, s.MaxAttempts, LockedUntil: guard.LockedUntil);
            }
            else
            {
                _log.Add("login_failed", ip, who, $"Lần {guard.Failed}");
            }
            await _db.SaveChangesAsync();

            // Tu dong chan IP khi vuot nguong
            if (s.AutoBlockEnabled && rec.Fails >= s.AutoBlockThreshold && rec.Status != IpStatus.Blocked)
            {
                await _ips.BlockAsync(ip, $"Tự động: {rec.Fails} lần đăng nhập thất bại", s.AutoBlockMinutes, auto: true);
                return new LoginResult(false, "ip_blocked", Until: Clock.Now() + s.AutoBlockMinutes * Clock.Minute);
            }
            return result;
        }
        finally
        {
            Gate.Release();
        }
    }

    private async Task<LoginResult?> PrecheckAsync(AppSettings s, string key, string who, string ip, bool track)
    {
        var now = Clock.Now();
        IpRecord? rec;
        Guard? guard;
        if (track)
        {
            rec = await _db.Ips.FindAsync(ip);
            guard = await _db.Guards.FindAsync(key);
            if (rec != null && _ips.ExpireIfNeeded(rec)) await _db.SaveChangesAsync();
            if (guard != null && guard.LockedUntil != 0 && guard.LockedUntil <= now)
            {
                _db.Guards.Remove(guard);
                await _db.SaveChangesAsync();
                guard = null;
            }
        }
        else
        {
            rec = await _db.Ips.AsNoTracking().FirstOrDefaultAsync(r => r.Ip == ip);
            guard = await _db.Guards.AsNoTracking().FirstOrDefaultAsync(g => g.Key == key);
        }

        if (IpService.IsActive(rec) && rec!.Status == IpStatus.Blocked)
        {
            if (_blockList.ShouldLogAttempt(ip))
            {
                _log.Add("blocked_attempt", ip, who);
                await _db.SaveChangesAsync();
            }
            return new LoginResult(false, "ip_blocked", Until: rec.Until);
        }

        long accountLock = guard != null && guard.LockedUntil > now ? guard.LockedUntil : 0;
        long ipLock = IpService.IsActive(rec) && rec!.Status == IpStatus.Locked ? rec.Until ?? 0 : 0;
        var lockedUntil = Math.Max(accountLock, ipLock);
        if (lockedUntil > now)
        {
            return new LoginResult(false, "locked", s.MaxAttempts, s.MaxAttempts, LockedUntil: lockedUntil);
        }
        return null;
    }
}
