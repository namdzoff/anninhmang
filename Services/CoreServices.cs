using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using SecureGate.Data;
using SecureGate.Infrastructure;
using SecureGate.Models;

namespace SecureGate.Services;

public class SettingsService
{
    private readonly AppDbContext _db;
    public SettingsService(AppDbContext db) => _db = db;

    public async Task<AppSettings> GetAsync()
    {
        var s = await _db.Settings.FirstOrDefaultAsync();
        if (s != null) return s;
        s = new AppSettings();
        _db.Settings.Add(s);
        await _db.SaveChangesAsync();
        return s;
    }
}

public class LogService
{
    private readonly AppDbContext _db;
    public LogService(AppDbContext db) => _db = db;

    // Chi them vao context; nguoi goi tu SaveChanges
    public void Add(string type, string ip, string username = "", string detail = "")
    {
        _db.Logs.Add(new LogEntry
        {
            Time = Clock.Now(),
            Type = type,
            Ip = Clip(ip, 64),
            Username = Clip(username, 64),
            Detail = Clip(detail, 300)
        });
    }

    public static string Clip(string? s, int max)
    {
        s ??= "";
        // Bo ky tu dieu khien de log khong bi chen dong gia
        s = new string(s.Where(c => !char.IsControl(c)).ToArray());
        return s.Length > max ? s[..max] : s;
    }
}

// Danh sach IP dang bi chan giu trong bo nho de middleware kiem tra nhanh moi request
public class BlockList
{
    private readonly ConcurrentDictionary<string, long> _blocked = new(); // ip -> until (0 = vinh vien)

    public void Set(string ip, long? until) => _blocked[ip] = until ?? 0;
    public void Remove(string ip) => _blocked.TryRemove(ip, out _);
    public void Clear() => _blocked.Clear();

    // Gioi han ghi blocked_attempt: toi da 1 dong / 10 giay / IP de ke tan cong khong lam day nhat ky
    private readonly ConcurrentDictionary<string, long> _lastAttemptLog = new();

    public bool ShouldLogAttempt(string ip)
    {
        var now = Clock.Now();
        if (_lastAttemptLog.Count > 10_000) _lastAttemptLog.Clear();
        var last = _lastAttemptLog.GetOrAdd(ip, 0);
        if (now - last < 10_000) return false;
        _lastAttemptLog[ip] = now;
        return true;
    }

    public bool IsBlocked(string ip)
    {
        if (!_blocked.TryGetValue(ip, out var until)) return false;
        return until == 0 || until > Clock.Now();
    }
}

public class IpService
{
    private readonly AppDbContext _db;
    private readonly LogService _log;
    private readonly BlockList _blockList;

    public IpService(AppDbContext db, LogService log, BlockList blockList)
    {
        _db = db;
        _log = log;
        _blockList = blockList;
    }

    public async Task<IpRecord> GetOrCreateAsync(string ip)
    {
        var rec = await _db.Ips.FindAsync(ip);
        if (rec != null) return rec;
        rec = new IpRecord { Ip = ip, Last = Clock.Now() };
        _db.Ips.Add(rec);
        return rec;
    }

    // Tra ve ban ghi neu IP dang locked/blocked va chua het han
    public static bool IsActive(IpRecord? rec) =>
        rec != null && rec.Status != IpStatus.Normal && (rec.Until == null || rec.Until > Clock.Now());

    public async Task BlockAsync(string ip, string reason, int minutes, bool auto, string actor = "")
    {
        var rec = await GetOrCreateAsync(ip);
        var until = minutes > 0 ? Clock.Now() + minutes * Clock.Minute : (long?)null;

        // Khong ha cap mot lenh chan dai han xuong ngan han hon khi tu dong chan
        if (auto && rec.Status == IpStatus.Blocked && IsActive(rec) && (rec.Until == null || (until != null && rec.Until >= until)))
        {
            return;
        }

        rec.Status = IpStatus.Blocked;
        rec.Until = until;
        rec.Reason = LogService.Clip(reason, 200);
        rec.BlockedAt = Clock.Now();
        _blockList.Set(ip, until);
        _log.Add(auto ? "ip_auto_blocked" : "ip_blocked", ip, auto ? "" : actor, DurationText(minutes));
        await _db.SaveChangesAsync();
    }

    public async Task<bool> UnblockAsync(string ip, string actor)
    {
        var rec = await _db.Ips.FindAsync(ip);
        if (rec == null) return false;
        var wasLocked = rec.Status == IpStatus.Locked;
        rec.Status = IpStatus.Normal;
        rec.Until = null;
        rec.Fails = 0;
        rec.Reason = "";
        _blockList.Remove(ip);
        _log.Add(wasLocked ? "ip_unlocked" : "ip_unblocked", ip, actor);
        await _db.SaveChangesAsync();
        return true;
    }

    public async Task<bool> RemoveAsync(string ip, string actor)
    {
        var rec = await _db.Ips.FindAsync(ip);
        if (rec == null) return false;
        _db.Ips.Remove(rec);
        _blockList.Remove(ip);
        _log.Add("ip_removed", ip, actor);
        await _db.SaveChangesAsync();
        return true;
    }

    // Dua ban ghi het han ve binh thuong va ghi log; tra ve true neu co thay doi (nguoi goi tu SaveChanges)
    public bool ExpireIfNeeded(IpRecord r)
    {
        if (r.Status == IpStatus.Normal || r.Until == null || r.Until > Clock.Now()) return false;
        _log.Add(r.Status == IpStatus.Locked ? "ip_unlocked" : "ip_unblocked", r.Ip, "", "Tự động khi hết hạn");
        r.Status = IpStatus.Normal;
        r.Until = null;
        r.Fails = 0;
        r.Reason = "";
        _blockList.Remove(r.Ip);
        return true;
    }

    // Mo khoa / bo chan cac muc het han (chay nen moi phut)
    public async Task<bool> SweepAsync()
    {
        var now = Clock.Now();
        var changed = false;

        var expired = await _db.Ips
            .Where(r => r.Status != IpStatus.Normal && r.Until != null && r.Until <= now)
            .ToListAsync();
        foreach (var r in expired)
        {
            if (ExpireIfNeeded(r)) changed = true;
        }

        // Guard: bo muc het han khoa, va muc sai nhung da lau khong hoat dong (tranh phinh bang khi do ten dang nhap)
        var idleBefore = now - 60 * Clock.Minute;
        var guards = await _db.Guards
            .Where(g => (g.LockedUntil != 0 && g.LockedUntil <= now) || (g.LockedUntil == 0 && g.UpdatedAt < idleBefore))
            .ToListAsync();
        if (guards.Count > 0)
        {
            _db.Guards.RemoveRange(guards);
            changed = true;
        }

        if (changed) await _db.SaveChangesAsync();
        return changed;
    }

    public static string DurationText(int minutes)
    {
        if (minutes <= 0) return "Vĩnh viễn";
        if (minutes % 1440 == 0) return minutes / 1440 + " ngày";
        if (minutes % 60 == 0) return minutes / 60 + " giờ";
        return minutes + " phút";
    }
}
