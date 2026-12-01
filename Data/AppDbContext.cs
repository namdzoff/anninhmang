using Microsoft.EntityFrameworkCore;
using SecureGate.Models;

namespace SecureGate.Data;

public class AppDbContext : DbContext
{
    // Tang moi lan co thay doi duoc luu; dashboard dung de biet khi nao can ve lai
    private static long _version;
    public static long Version => Interlocked.Read(ref _version);

    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options) { }

    public DbSet<User> Users => Set<User>();
    public DbSet<Guard> Guards => Set<Guard>();
    public DbSet<IpRecord> Ips => Set<IpRecord>();
    public DbSet<LogEntry> Logs => Set<LogEntry>();
    public DbSet<AppSettings> Settings => Set<AppSettings>();
    public DbSet<AiNote> AiNotes => Set<AiNote>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<User>(e =>
        {
            e.HasIndex(x => x.Username).IsUnique();
            e.HasIndex(x => x.Email).IsUnique();
            e.Property(x => x.Username).UseCollation("NOCASE");
            e.Property(x => x.Email).UseCollation("NOCASE");
        });
        b.Entity<Guard>().HasKey(x => x.Key);
        b.Entity<IpRecord>().HasKey(x => x.Ip);
        b.Entity<LogEntry>().HasIndex(x => x.Time);
        b.Entity<AiNote>().HasIndex(x => x.Ip);
    }

    public override async Task<int> SaveChangesAsync(CancellationToken ct = default)
    {
        var n = await base.SaveChangesAsync(ct);
        if (n > 0) Interlocked.Increment(ref _version);
        return n;
    }
}
