# SecureGate - backend ASP.NET Core (đồ án An ninh mạng, nhóm 17)

ASP.NET Core 10 Web API + SQLite (EF Core) + frontend tĩnh trong `wwwroot/`. Chạy được cả bằng `dotnet run` lẫn trên IIS (in-process).

## Chạy thử trên máy local

```powershell
$env:ASPNETCORE_ENVIRONMENT = "Development"
$env:Seed__AdminPassword = "MatKhauAdmin!2026"   # bỏ qua dòng này thì mật khẩu được sinh ngẫu nhiên
dotnet run --urls http://localhost:5080
```

- Lần chạy đầu tạo `App_Data/securegate.db` và tài khoản admin (`Seed:AdminUsername`, mặc định `admin`).
- Không đặt `Seed__AdminPassword` thì mật khẩu ngẫu nhiên nằm ở `App_Data/first-run-admin.txt` (đọc xong nên xóa).
- Mở `http://localhost:5080/login.html`.

## Triển khai lên IIS (Windows Server 2019)

1. Cài **IIS** (Web-Server) và **.NET 10 Hosting Bundle** (tải từ dotnet.microsoft.com, mục Hosting Bundle). Chạy `iisreset` sau khi cài.
2. Trên máy build: `dotnet publish -c Release -o C:\inetpub\securegate` (copy thư mục này sang server nếu build ở máy khác).
3. IIS Manager -> **Application Pools** -> Add: tên `SecureGate`, **.NET CLR version = No Managed Code**, Managed pipeline = Integrated.
4. Tạo Site mới: Physical path = `C:\inetpub\securegate`, Application pool = `SecureGate`, gán cổng/binding.
5. Đặt mật khẩu admin đầu tiên trước khi chạy lần đầu: tạo `appsettings.Production.json` cạnh `SecureGate.dll` với nội dung
   `{ "Seed": { "AdminPassword": "..." } }` (file này đã nằm trong `.gitignore`), hoặc đặt biến môi trường `Seed__AdminPassword` cho site.
6. Quyền thư mục (identity của pool là `IIS AppPool\SecureGate`):
   - **Modify** (đọc/ghi) cho `C:\inetpub\securegate\App_Data` - chứa file SQLite (+ `-wal`, `-shm`) và thư mục backup của mục tự phục hồi.
   - **Modify** cho `C:\inetpub\securegate\wwwroot` - tự phục hồi cần ghi đè file khi bị sửa.
   - Phần còn lại chỉ cần Read.

### Cookie Secure và HTTP

Cookie đăng nhập đặt `HttpOnly; Secure; SameSite=Lax`. Cookie `Secure` **chỉ được trình duyệt gửi qua HTTPS** (riêng `http://localhost` thì được). Nếu demo qua IP Radmin bằng HTTP thuần thì đăng nhập sẽ "thành công" nhưng phiên không giữ. Hai cách:

- Tốt nhất: tạo binding HTTPS (chứng chỉ tự ký cho lab cũng được).
- Hoặc tạm thời, chỉ trong lab: `{ "Security": { "CookieSecurePolicy": "SameAsRequest" } }` trong `appsettings.Production.json`.

### Các điều cần kiểm tra sau khi deploy

- `https://<host>/login.html` mở được, đăng nhập admin vào được `dashboard.html`.
- Đăng nhập sai quá `maxAttempts` lần -> khóa; sai nhiều từ một IP -> chặn; dashboard hiện đúng IP của máy tấn công (không phải IP của máy chủ). Nếu đặt sau reverse proxy, khai báo IP proxy trong `Proxy:KnownProxies` (chỉ khi đó mới tin `X-Forwarded-For`).
- Chạm `/wp-admin` (hoặc `/phpmyadmin`, `/config_old.bak`, `/he_thong_cu`) -> trả 404 và IP bị chặn 30 phút.
- Sửa thử `wwwroot\index.html` -> sau tối đa ~15 giây file được khôi phục, log `file_restored`.
- Chuẩn bị bản gốc sạch **trước** khi khởi động: backup đóng băng từ file đang chạy lúc app start. Deploy bản mới thì app restart và tự đóng băng lại.
- Dynamic IP Restriction và luật Windows Firewall xử lý ở tầng IIS/OS như trong bài lab, không nằm trong code này.

## Cấu hình chính (`appsettings.json`)

| Khóa | Ý nghĩa |
|---|---|
| `Security:CookieSecurePolicy` | `Always` (mặc định) hoặc `SameAsRequest` |
| `Proxy:KnownProxies` | danh sách IP reverse proxy được tin để đọc `X-Forwarded-For` |
| `RateLimit:GlobalPerMinute` / `AuthPerMinute` | giới hạn request/phút theo IP (chung / login, đăng ký, CAPTCHA, đổi mật khẩu); vượt thì trả 429 |
| `Honeypot:Paths` | các route bẫy |
| `SelfHeal:Files`, `IntervalSeconds`, `BackupDir` | file tĩnh được bảo vệ, chu kỳ kiểm tra, thư mục backup |
| `Demo:AllowReset` | cho phép nút "Đặt lại dữ liệu demo" (xóa log, IP, bộ đếm khóa, đưa cài đặt về mặc định; giữ tài khoản). Đặt `false` khi không demo |
| `Logs:MaxEntries` | số dòng nhật ký tối đa giữ lại |
| `Gemini:Model`, `Gemini:IntervalMinutes` | nhận định AI (tùy chọn) |

Biến môi trường `GEMINI_API_KEY` bật nhận định AI; không đặt thì tính năng im lặng bỏ qua. Khóa chỉ đọc từ biến môi trường, không ghi log, không trả về frontend. Chỉ gửi số liệu tóm tắt (đếm theo loại sự kiện), không gửi IP, tên đăng nhập hay đường dẫn.

Không có mật khẩu/khóa/IP nào được hard-code; file có bí mật (`appsettings.Production.json`, `App_Data/`) đã nằm trong `.gitignore`.

## API

Đăng nhập dùng cookie; mọi request ghi (`POST/PUT/DELETE`) phải kèm header `X-Requested-With: SecureGate` (frontend đã tự gắn).

- Công khai: `POST /api/login`, `POST /api/register`, `GET /api/captcha`, `GET /api/settings` (chỉ trả các thông số cần cho form), `GET /api/me`, `POST /api/logout`
- Quản trị: `GET /api/users`, `POST /api/users/{u}/unlock|disable|enable`, `PUT /api/users/{u}/role`, `DELETE /api/users/{u}`, `GET /api/ips`, `POST /api/ips/block`, `POST /api/ips/{ip}/unblock`, `DELETE /api/ips/{ip}`, `GET /api/logs`, `GET /api/logs/export`, `DELETE /api/logs`, `PUT /api/settings`, `POST /api/settings/reset`
- Người dùng đã đăng nhập: `POST /api/users/{u}/password` (chỉ đổi mật khẩu của chính mình, cần mật khẩu cũ)

## Cấp cứu: tự khóa mình

Quản trị viên đã đăng nhập vẫn thao tác được dù IP bị chặn. Nếu chưa đăng nhập mà IP bị chặn, dừng site rồi chạy `dotnet SecureGate.dll --unblock-all` trong thư mục publish.

## Hạn chế đã biết

- `js/store.js` dùng XMLHttpRequest đồng bộ cho các hàm đọc để giữ nguyên các trang (chúng gọi `Store.*` không `await`). Ổn cho quy mô lab; muốn bỏ thì phải chuyển các trang sang `await`.
- CSDL tạo bằng `EnsureCreated`, không có migration: đổi model thì xóa `App_Data/securegate.db` hoặc thêm migration.
- Tự phục hồi chỉ là mô phỏng cho demo, không phải cơ chế chống deface tổng quát.
- Dashboard tải tối đa 3000 dòng nhật ký mới nhất để tính biểu đồ; khi bị tấn công dày, số liệu 24 giờ có thể chỉ phản ánh phần mới nhất.
