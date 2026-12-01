using System.Net;
using System.Text.RegularExpressions;

namespace SecureGate.Infrastructure;

public static class Clock
{
    public const long Minute = 60_000;
    public static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
}

public static class ClientIp
{
    // Chi lay tu ket noi (da qua ForwardedHeaders neu cau hinh proxy tin cay), khong bao gio tu body/query
    public static string Get(HttpContext ctx) => Normalize(ctx.Connection.RemoteIpAddress);

    public static string Normalize(IPAddress? address)
    {
        if (address == null) return "0.0.0.0";
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (IPAddress.IsLoopback(address)) return "127.0.0.1";
        return address.ToString();
    }

    private static readonly Regex V4 = new(
        @"^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$", RegexOptions.Compiled);

    public static bool IsValidIPv4(string? value) => value != null && V4.IsMatch(value);
}

public static class PasswordPolicy
{
    // 0 rong, 1 yeu, 2 trung binh, 3 manh (giong passwordLevel trong js/store.js)
    public static int Level(string? value)
    {
        if (string.IsNullOrEmpty(value)) return 0;
        var score = 0;
        if (value.Length >= 8) score++;
        if (value.Length >= 12) score++;
        if (value.Any(char.IsLower) && value.Any(char.IsUpper)) score++;
        if (value.Any(c => c >= '0' && c <= '9')) score++;
        if (value.Any(c => !(c is >= 'a' and <= 'z' or >= 'A' and <= 'Z' or >= '0' and <= '9'))) score++;
        if (score <= 2) return 1;
        if (score <= 3) return 2;
        return 3;
    }

    public const int MaxLength = 128;
}

public static class EventCatalog
{
    public static readonly Dictionary<string, string> Labels = new()
    {
        ["login_success"] = "Đăng nhập thành công",
        ["login_failed"] = "Đăng nhập thất bại",
        ["account_locked"] = "Tài khoản bị tạm khóa",
        ["blocked_attempt"] = "Từ chối truy cập (IP đang bị chặn)",
        ["ip_blocked"] = "Đã chặn IP",
        ["ip_auto_blocked"] = "Tự động chặn IP",
        ["ip_unblocked"] = "Bỏ chặn IP",
        ["ip_unlocked"] = "Mở khóa IP",
        ["ip_removed"] = "Xóa IP khỏi danh sách",
        ["account_unlocked"] = "Mở khóa tài khoản",
        ["account_disabled"] = "Vô hiệu hóa tài khoản",
        ["account_enabled"] = "Kích hoạt lại tài khoản",
        ["account_deleted"] = "Xóa tài khoản",
        ["password_changed"] = "Đổi mật khẩu",
        ["register"] = "Đăng ký tài khoản mới",
        ["captcha_failed"] = "Sai mã CAPTCHA",
        ["logout"] = "Đăng xuất",
        ["settings_changed"] = "Cập nhật cài đặt bảo mật",
        ["honeypot_triggered"] = "Chạm bẫy honeypot",
        ["file_restored"] = "Tự phục hồi file"
    };

    // Nhom loc dung cho dashboard (khop LOG_GROUPS trong js/dashboard.js)
    public static readonly Dictionary<string, string[]> Groups = new()
    {
        ["lock"] = ["account_locked", "account_unlocked", "ip_unlocked"],
        ["ip"] = ["ip_blocked", "ip_auto_blocked", "ip_unblocked", "blocked_attempt", "ip_removed", "honeypot_triggered"],
        ["register"] = ["register", "captcha_failed"],
        ["admin"] = ["account_disabled", "account_enabled", "account_deleted", "password_changed", "settings_changed", "logout", "file_restored"]
    };
}
