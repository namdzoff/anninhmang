// Mo phong cho demo lop Recover: so sanh hash file tinh voi ban backup dong bang luc khoi dong va chep de lai.
// Day khong phai co che chong deface tong quat (ke tan cong co quyen ghi o thu muc backup se vo hieu hoa duoc).
using System.Security.Cryptography;
using SecureGate.Data;
using SecureGate.Services;

namespace SecureGate.Background;

public class SelfHealService : BackgroundService
{
    private readonly IServiceScopeFactory _scopes;
    private readonly IConfiguration _config;
    private readonly IWebHostEnvironment _env;
    private readonly ILogger<SelfHealService> _logger;

    private readonly Dictionary<string, string> _backupHash = new(); // ten file -> sha256 ban goc

    public SelfHealService(IServiceScopeFactory scopes, IConfiguration config, IWebHostEnvironment env,
        ILogger<SelfHealService> logger)
    {
        _scopes = scopes;
        _config = config;
        _env = env;
        _logger = logger;
    }

    private string BackupDir => Path.GetFullPath(_config["SelfHeal:BackupDir"] is { Length: > 0 } d
        ? Path.Combine(_env.ContentRootPath, d)
        : Path.Combine(_env.ContentRootPath, "App_Data", "backup"));

    // Chi chap nhan duong dan nam trong wwwroot
    private string? Resolve(string root, string rel)
    {
        var full = Path.GetFullPath(Path.Combine(root, rel));
        var prefix = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        return full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ? full : null;
    }

    private static string Hash(string path)
    {
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        return Convert.ToHexString(SHA256.HashData(fs));
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var files = _config.GetSection("SelfHeal:Files").Get<string[]>() ?? Array.Empty<string>();
        if (files.Length == 0) return;
        var seconds = Math.Max(5, _config.GetValue("SelfHeal:IntervalSeconds", 15));

        try { Freeze(files); }
        catch (Exception ex) { _logger.LogError(ex, "Cannot create backup, self-heal disabled"); return; }

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(seconds));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            foreach (var rel in _backupHash.Keys.ToList())
            {
                try { await CheckAsync(rel); }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _logger.LogWarning(ex, "Self-heal check failed for {File}", rel);
                }
            }
        }
    }

    private void Freeze(string[] files)
    {
        Directory.CreateDirectory(BackupDir);
        foreach (var rel in files)
        {
            var live = Resolve(_env.WebRootPath, rel);
            var backup = Resolve(BackupDir, rel);
            if (live == null || backup == null || !File.Exists(live))
            {
                _logger.LogWarning("Self-heal skips {File}", rel);
                continue;
            }
            Directory.CreateDirectory(Path.GetDirectoryName(backup)!);
            File.Copy(live, backup, overwrite: true);
            _backupHash[rel] = Hash(backup);
        }
    }

    private async Task CheckAsync(string rel)
    {
        var live = Resolve(_env.WebRootPath, rel)!;
        var backup = Resolve(BackupDir, rel)!;
        if (File.Exists(live) && Hash(live) == _backupHash[rel]) return;

        File.Copy(backup, live, overwrite: true);

        using var scope = _scopes.CreateScope();
        var log = scope.ServiceProvider.GetRequiredService<LogService>();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        log.Add("file_restored", "", "", rel.Replace('\\', '/'));
        await db.SaveChangesAsync();
    }
}
