using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SecureGate.Data;
using SecureGate.Infrastructure;
using SecureGate.Models;
using SecureGate.Services;

namespace SecureGate.Controllers;

[ApiController]
[Route("api/logs")]
[Authorize(Roles = "admin")]
public class LogsController : ControllerBase
{
    private const int ExportLimit = 50_000;

    private readonly AppDbContext _db;
    private readonly LogService _log;

    public LogsController(AppDbContext db, LogService log)
    {
        _db = db;
        _log = log;
    }

    private IQueryable<LogEntry> Filter(string? type, string? q, int range)
    {
        IQueryable<LogEntry> query = _db.Logs.AsNoTracking();
        if (range > 0)
        {
            var from = Clock.Now() - range * 3_600_000L;
            query = query.Where(l => l.Time >= from);
        }
        if (!string.IsNullOrWhiteSpace(type) && type != "all")
        {
            if (EventCatalog.Groups.TryGetValue(type, out var group)) query = query.Where(l => group.Contains(l.Type));
            else query = query.Where(l => l.Type == type);
        }
        if (!string.IsNullOrWhiteSpace(q))
        {
            var needle = q.Trim().ToLowerInvariant();
            query = query.Where(l => l.Ip.ToLower().Contains(needle) || l.Username.ToLower().Contains(needle));
        }
        return query.OrderByDescending(l => l.Time).ThenByDescending(l => l.Id);
    }

    [HttpGet]
    public async Task<IActionResult> List(string? type, string? q, int range = 0, int page = 1, int pageSize = 20)
    {
        pageSize = Math.Clamp(pageSize, 1, 5000);
        page = Math.Max(1, page);
        var query = Filter(type, q, range);
        var total = await query.CountAsync();
        var items = await query.Skip((page - 1) * pageSize).Take(pageSize).ToListAsync();
        return Ok(new { items = items.Select(Dto.Log), total, page, pageSize });
    }

    [HttpGet("export")]
    public async Task<IActionResult> Export(string? type, string? q, int range = 0)
    {
        var items = await Filter(type, q, range).Take(ExportLimit).ToListAsync();
        var sb = new StringBuilder("﻿");
        sb.Append("\"Thời gian\",\"Địa chỉ IP\",\"Tài khoản\",\"Sự kiện\",\"Chi tiết\"\r\n");
        foreach (var l in items)
        {
            var time = DateTimeOffset.FromUnixTimeMilliseconds(l.Time).ToLocalTime().ToString("dd/MM/yyyy HH:mm:ss");
            var label = EventCatalog.Labels.GetValueOrDefault(l.Type, l.Type);
            sb.Append(string.Join(',', new[] { time, l.Ip, l.Username, label, l.Detail }.Select(Cell))).Append("\r\n");
        }
        var name = $"nhat-ky-securegate-{DateTime.Now:yyyyMMdd-HHmm}.csv";
        return File(Encoding.UTF8.GetBytes(sb.ToString()), "text/csv; charset=utf-8", name);
    }

    // Chong CSV injection khi mo bang Excel
    private static string Cell(string v)
    {
        if (v.Length > 0 && "=+-@".Contains(v[0])) v = "'" + v;
        return "\"" + v.Replace("\"", "\"\"") + "\"";
    }

    [HttpDelete]
    public async Task<IActionResult> Clear()
    {
        await _db.Logs.ExecuteDeleteAsync();
        // De lai dau vet: ai da xoa nhat ky
        _log.Add("settings_changed", ClientIp.Get(HttpContext), User.Identity?.Name ?? "", "Xóa toàn bộ nhật ký");
        await _db.SaveChangesAsync();
        return Ok(new { ok = true });
    }
}
