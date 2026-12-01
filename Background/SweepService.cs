using Microsoft.EntityFrameworkCore;
using SecureGate.Data;
using SecureGate.Infrastructure;
using SecureGate.Services;

namespace SecureGate.Background;

// Moi phut: mo khoa / bo chan IP va tai khoan het han, don nhat ky cu
public class SweepService : BackgroundService
{
    private readonly IServiceScopeFactory _scopes;
    private readonly IConfiguration _config;
    private readonly ILogger<SweepService> _logger;

    public SweepService(IServiceScopeFactory scopes, IConfiguration config, ILogger<SweepService> logger)
    {
        _scopes = scopes;
        _config = config;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        do
        {
            try
            {
                using var scope = _scopes.CreateScope();
                var ips = scope.ServiceProvider.GetRequiredService<IpService>();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                await ips.SweepAsync();
                await TrimAsync(db);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex, "Sweep failed");
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task TrimAsync(AppDbContext db)
    {
        var max = _config.GetValue("Logs:MaxEntries", 50_000);
        var cutoff = await db.Logs.OrderByDescending(l => l.Id).Skip(max).Select(l => (long?)l.Id).FirstOrDefaultAsync();
        if (cutoff != null) await db.Logs.Where(l => l.Id <= cutoff).ExecuteDeleteAsync();

        var oldNotes = Clock.Now() - 7 * 24 * 60 * Clock.Minute;
        await db.AiNotes.Where(n => n.Time < oldNotes).ExecuteDeleteAsync();
    }
}
