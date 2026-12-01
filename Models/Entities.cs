namespace SecureGate.Models;

// Thoi gian luu dang unix milliseconds (long) de khop truc tiep voi frontend (Date.now())

public class User
{
    public int Id { get; set; }
    public string Username { get; set; } = "";
    public string Fullname { get; set; } = "";
    public string Email { get; set; } = "";
    public string Role { get; set; } = "user";
    public string PasswordHash { get; set; } = "";
    public long CreatedAt { get; set; }
    public long? LastLogin { get; set; }
    public bool Disabled { get; set; }
}

public class Guard
{
    public string Key { get; set; } = "";
    public int Failed { get; set; }
    public long LockedUntil { get; set; }
    public long UpdatedAt { get; set; }
}

public class IpRecord
{
    public string Ip { get; set; } = "";
    public int Fails { get; set; }
    public long Last { get; set; }
    public string Status { get; set; } = IpStatus.Normal;
    public long? Until { get; set; }
    public string Reason { get; set; } = "";
    public long? BlockedAt { get; set; }
}

public static class IpStatus
{
    public const string Normal = "normal";
    public const string Locked = "locked";
    public const string Blocked = "blocked";
}

public class LogEntry
{
    public long Id { get; set; }
    public long Time { get; set; }
    public string Type { get; set; } = "";
    public string Ip { get; set; } = "";
    public string Username { get; set; } = "";
    public string Detail { get; set; } = "";
}

public class AppSettings
{
    public int Id { get; set; } = 1;
    public int MaxAttempts { get; set; } = 3;
    public int LockMinutes { get; set; } = 5;
    public bool AutoBlockEnabled { get; set; } = true;
    public int AutoBlockThreshold { get; set; } = 10;
    public int AutoBlockMinutes { get; set; } = 30;
    public bool CaptchaEnabled { get; set; } = true;
    public int MinStrength { get; set; } = 2;
}

public class AiNote
{
    public long Id { get; set; }
    public string Ip { get; set; } = "";
    public string Note { get; set; } = "";
    public long Time { get; set; }
}
