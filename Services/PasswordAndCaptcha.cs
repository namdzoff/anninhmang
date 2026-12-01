using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Caching.Memory;

namespace SecureGate.Services;

public class PasswordService
{
    private const int WorkFactor = 11;
    // Hash gia de tinh thoi gian khi tai khoan khong ton tai (chong do ten dang nhap qua thoi gian phan hoi)
    private static readonly string DummyHash = BCrypt.Net.BCrypt.EnhancedHashPassword("dummy-password-for-timing", WorkFactor);

    public string Hash(string password) => BCrypt.Net.BCrypt.EnhancedHashPassword(password, WorkFactor);

    public bool Verify(string password, string? hash)
    {
        try
        {
            return BCrypt.Net.BCrypt.EnhancedVerify(password, hash ?? DummyHash) && hash != null;
        }
        catch (Exception)
        {
            return false;
        }
    }
}

public class CaptchaService
{
    private const string Chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
    private const int Length = 5;
    private static readonly int[] SlotLeft = { 28, 90, 139, 200, 248 };
    private static readonly int[] SlotRotate = { 9, -11, 7, -8, 10 };

    private readonly MemoryCache _cache = new(new MemoryCacheOptions { SizeLimit = 5000 });

    public (string Id, string Image) Create()
    {
        var code = new StringBuilder();
        for (var i = 0; i < Length; i++) code.Append(Chars[RandomNumberGenerator.GetInt32(Chars.Length)]);

        var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        _cache.Set(id, code.ToString(), new MemoryCacheEntryOptions
        {
            Size = 1,
            AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(3)
        });

        var svg = RenderSvg(code.ToString());
        var image = "data:image/svg+xml;base64," + Convert.ToBase64String(Encoding.UTF8.GetBytes(svg));
        return (id, image);
    }

    // Moi ma chi dung duoc mot lan, dung hay sai deu bi huy
    public bool Verify(string? id, string? input)
    {
        if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(input)) return false;
        if (!_cache.TryGetValue(id, out string? code) || code == null) return false;
        _cache.Remove(id);
        var a = Encoding.UTF8.GetBytes(code);
        var b = Encoding.UTF8.GetBytes(input.Trim());
        return CryptographicOperations.FixedTimeEquals(a, b);
    }

    private static string RenderSvg(string code)
    {
        var sb = new StringBuilder();
        sb.Append("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"368\" height=\"56\" viewBox=\"0 0 368 56\">");
        sb.Append("<rect width=\"368\" height=\"56\" fill=\"#152f3c\"/>");

        for (var i = 0; i < 3; i++)
        {
            var y1 = RandomNumberGenerator.GetInt32(10, 46);
            var y2 = RandomNumberGenerator.GetInt32(10, 46);
            var cy = RandomNumberGenerator.GetInt32(0, 56);
            sb.Append($"<path d=\"M0 {y1} Q184 {cy} 368 {y2}\" stroke=\"#5b7a88\" stroke-width=\"1.5\" fill=\"none\" opacity=\"0.7\"/>");
        }

        for (var i = 0; i < Length; i++)
        {
            var jitter = RandomNumberGenerator.GetInt32(-3, 4);
            var x = SlotLeft[i] + 25;
            var y = 38 + RandomNumberGenerator.GetInt32(-3, 4);
            var color = i % 2 == 0 ? "#22a9bc" : "#e8f1f4";
            sb.Append($"<text x=\"{x}\" y=\"{y}\" text-anchor=\"middle\" font-family=\"Arial, Helvetica, sans-serif\" " +
                      $"font-size=\"30\" font-weight=\"700\" fill=\"{color}\" transform=\"rotate({SlotRotate[i] + jitter} {x} {y - 10})\">{code[i]}</text>");
        }

        sb.Append("</svg>");
        return sb.ToString();
    }
}
