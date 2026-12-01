using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SecureGate.Data;
using SecureGate.Infrastructure;
using SecureGate.Models;
using SecureGate.Services;

namespace SecureGate.Controllers;

public record BlockRequest(string? Ip, string? Reason, int Minutes);

[ApiController]
[Route("api/ips")]
public class IpsController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly IpService _ips;

    public IpsController(AppDbContext db, IpService ips)
    {
        _db = db;
        _ips = ips;
    }

    private string Actor => User.Identity?.Name ?? "";

    // Ban ghi het han nhung chua duoc quet thi hien nhu binh thuong
    private static IpRecord View(IpRecord r)
    {
        if (r.Status == IpStatus.Normal || r.Until == null || r.Until > Clock.Now()) return r;
        return new IpRecord { Ip = r.Ip, Fails = 0, Last = r.Last, Status = IpStatus.Normal };
    }

    [HttpGet]
    [Authorize(Roles = "admin")]
    public async Task<IActionResult> List(string? q, string? status, int page = 1, int pageSize = 20)
    {
        pageSize = Math.Clamp(pageSize, 1, 1000);
        page = Math.Max(1, page);

        var rows = (await _db.Ips.AsNoTracking().OrderByDescending(r => r.Last).ToListAsync()).Select(View);
        if (!string.IsNullOrWhiteSpace(q)) rows = rows.Where(r => r.Ip.Contains(q.Trim()));
        if (!string.IsNullOrWhiteSpace(status) && status != "all") rows = rows.Where(r => r.Status == status);
        var list = rows.ToList();

        // Nhan dinh AI moi nhat cho tung IP (neu co)
        var notes = (await _db.AiNotes.AsNoTracking().OrderByDescending(n => n.Time).Take(500).ToListAsync())
            .GroupBy(n => n.Ip).ToDictionary(g => g.Key, g => g.First().Note);

        var items = list.Skip((page - 1) * pageSize).Take(pageSize)
            .Select(r => Dto.Ip(r, notes.GetValueOrDefault(r.Ip)));
        return Ok(new { items, total = list.Count, page, pageSize });
    }

    // Trang thai IP cua chinh nguoi goi (trang dang nhap dung de hien dong ho khoa)
    [HttpGet("mine")]
    public async Task<IActionResult> Mine()
    {
        var ip = ClientIp.Get(HttpContext);
        var rec = await _db.Ips.AsNoTracking().FirstOrDefaultAsync(r => r.Ip == ip);
        return Ok(rec == null ? Array.Empty<object>() : new[] { Dto.Ip(View(rec)) });
    }

    [HttpPost("block")]
    [Authorize(Roles = "admin")]
    public async Task<IActionResult> Block([FromBody] BlockRequest req)
    {
        var ip = (req.Ip ?? "").Trim();
        if (!ClientIp.IsValidIPv4(ip)) return BadRequest(new { ok = false, field = "ip", error = "Địa chỉ IP không hợp lệ (ví dụ: 192.168.1.42)." });
        if (req.Minutes < 0 || req.Minutes > 525_600) return BadRequest(new { ok = false, error = "Thời gian chặn không hợp lệ." });
        var existing = await _db.Ips.AsNoTracking().FirstOrDefaultAsync(r => r.Ip == ip);
        if (existing != null && IpService.IsActive(existing) && existing.Status == IpStatus.Blocked)
            return Conflict(new { ok = false, field = "ip", error = "Địa chỉ IP này đã bị chặn." });

        await _ips.BlockAsync(ip, req.Reason ?? "", req.Minutes, auto: false, actor: Actor);
        return Ok(new { ok = true });
    }

    [HttpPost("{ip}/unblock")]
    [Authorize(Roles = "admin")]
    public async Task<IActionResult> Unblock(string ip) =>
        await _ips.UnblockAsync(ip, Actor) ? Ok(new { ok = true }) : NotFound(new { ok = false });

    [HttpDelete("{ip}")]
    [Authorize(Roles = "admin")]
    public async Task<IActionResult> Remove(string ip) =>
        await _ips.RemoveAsync(ip, Actor) ? Ok(new { ok = true }) : NotFound(new { ok = false });
}
