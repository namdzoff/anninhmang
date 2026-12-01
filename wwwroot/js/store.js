// =========================================================
// SecureGate - lop truy cap du lieu, goi API cua backend ASP.NET Core
// ---------------------------------------------------------
// Giu nguyen ten object window.Store va tung ham xuat ra de cac
// trang (login, register, dashboard) khong phai doi.
//
// Luu y thiet ke: cac trang goi Store.getLogs(), Store.currentUser()...
// theo kieu dong bo (khong await), nen cac ham DOC va cac thao tac
// quan tri dung XMLHttpRequest dong bo (co bo nho dem ngan). Cac ham
// von bat dong bo (login, createUser, changePassword, getCaptcha)
// dung fetch(). Moi kiem tra bao mat (khoa tai khoan, chan IP, CAPTCHA,
// phan quyen) deu thuc hien o server; file nay khong luu du lieu nghiep vu
// o localStorage / sessionStorage.
// =========================================================
(function () {
  'use strict';

  var API = 'api/';
  var HEADERS = { 'Content-Type': 'application/json', 'X-Requested-With': 'SecureGate' };
  var TTL = 1000;            // ms: doc lap lai trong khoang nay dung ban sao
  var LOG_FETCH_SIZE = 3000; // so dong nhat ky moi nhat tai ve cho dashboard

  var DEFAULT_SETTINGS = {
    maxAttempts: 3,
    lockMinutes: 5,
    autoBlockEnabled: true,
    autoBlockThreshold: 10,
    autoBlockMinutes: 30,
    captchaEnabled: true,
    minStrength: 2
  };

  var EVENTS = {
    login_success:      { label: 'Đăng nhập thành công', level: 'success' },
    login_failed:       { label: 'Đăng nhập thất bại', level: 'warning' },
    account_locked:     { label: 'Tài khoản bị tạm khóa', level: 'warning' },
    blocked_attempt:    { label: 'Từ chối truy cập (IP đang bị chặn)', level: 'danger' },
    ip_blocked:         { label: 'Đã chặn IP', level: 'danger' },
    ip_auto_blocked:    { label: 'Tự động chặn IP', level: 'danger' },
    ip_unblocked:       { label: 'Bỏ chặn IP', level: 'success' },
    ip_unlocked:        { label: 'Mở khóa IP', level: 'success' },
    ip_removed:         { label: 'Xóa IP khỏi danh sách', level: 'muted' },
    account_unlocked:   { label: 'Mở khóa tài khoản', level: 'success' },
    account_disabled:   { label: 'Vô hiệu hóa tài khoản', level: 'danger' },
    account_enabled:    { label: 'Kích hoạt lại tài khoản', level: 'success' },
    account_deleted:    { label: 'Xóa tài khoản', level: 'danger' },
    password_changed:   { label: 'Đổi mật khẩu', level: 'primary' },
    register:           { label: 'Đăng ký tài khoản mới', level: 'primary' },
    captcha_failed:     { label: 'Sai mã CAPTCHA', level: 'warning' },
    logout:             { label: 'Đăng xuất', level: 'muted' },
    settings_changed:   { label: 'Cập nhật cài đặt bảo mật', level: 'primary' },
    honeypot_triggered: { label: 'Chạm bẫy honeypot', level: 'danger' },
    file_restored:      { label: 'Tự phục hồi file', level: 'primary' }
  };

  // ---------- goi API ----------
  function parse(text) {
    try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
  }

  // Dong bo: dung cho cac ham doc / thao tac quan tri (xem ghi chu dau file)
  function callSync(method, path, body) {
    var xhr = new XMLHttpRequest();
    try {
      xhr.open(method, API + path, false);
      xhr.withCredentials = true;
      Object.keys(HEADERS).forEach(function (h) { xhr.setRequestHeader(h, HEADERS[h]); });
      xhr.send(body === undefined ? null : JSON.stringify(body));
    } catch (e) {
      return { status: 0, data: null };
    }
    return { status: xhr.status, data: parse(xhr.responseText) };
  }

  async function callAsync(method, path, body) {
    try {
      var res = await fetch(API + path, {
        method: method,
        credentials: 'include',
        headers: HEADERS,
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      var text = await res.text();
      return { status: res.status, data: parse(text) };
    } catch (e) {
      return { status: 0, data: null };
    }
  }

  // ---------- bo nho dem ngan ----------
  var cache = {};

  function invalidate() { cache = {}; }

  function cached(key, loader) {
    var hit = cache[key];
    if (hit && Date.now() - hit.t < TTL) return hit.v;
    var v = loader();
    cache[key] = { t: Date.now(), v: v };
    return v;
  }

  // Thao tac ghi: bao loi neu that bai, ve trang dang nhap neu het phien
  function mutate(method, path, body) {
    var res = callSync(method, path, body);
    invalidate();
    if (res.status === 401) {
      location.replace('login.html');
    } else if (res.status >= 400 || res.status === 0) {
      var msg = (res.data && res.data.error) || (res.status === 403 ? 'Bạn không có quyền thực hiện thao tác này.' :
        res.status === 429 ? 'Thao tác quá nhanh, thử lại sau ít giây.' : 'Không thực hiện được, vui lòng thử lại.');
      if (window.showToast) window.showToast(msg, 'danger');
    }
    return res;
  }

  // ---------- tien ich ----------
  // Do manh mat khau: 0 rong, 1 yeu, 2 trung binh, 3 manh (server dung cung cong thuc)
  function passwordLevel(value) {
    if (!value) return 0;
    var score = 0;
    if (value.length >= 8) score++;
    if (value.length >= 12) score++;
    if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
    if (/\d/.test(value)) score++;
    if (/[^A-Za-z0-9]/.test(value)) score++;
    if (score <= 2) return 1;
    if (score <= 3) return 2;
    return 3;
  }

  function durationText(minutes) {
    if (!minutes) return 'Vĩnh viễn';
    if (minutes % 1440 === 0) return minutes / 1440 + ' ngày';
    if (minutes % 60 === 0) return minutes / 60 + ' giờ';
    return minutes + ' phút';
  }

  function enc(s) { return encodeURIComponent(s); }

  // ---------- cai dat ----------
  // GET/PUT /api/settings
  function getSettings() {
    var res = cached('settings', function () { return callSync('GET', 'settings'); });
    return Object.assign({}, DEFAULT_SETTINGS, res.data || {});
  }

  function saveSettings(values) {
    var res = mutate('PUT', 'settings', values);
    return res.status === 200;
  }

  // ---------- nhat ky ----------
  // GET /api/logs?type=&q=&range=&page=   DELETE /api/logs   (nhat ky do server ghi, client khong tu them)
  function getLogs() {
    return cached('logs', function () {
      var res = callSync('GET', 'logs?pageSize=' + LOG_FETCH_SIZE);
      return res.status === 200 && res.data ? res.data.items : [];
    });
  }

  function addLog() {
    // Server tu ghi moi su kien; client khong duoc phep tao nhat ky
  }

  function clearLogs() {
    mutate('DELETE', 'logs');
  }

  // ---------- IP ----------
  // GET /api/ips  POST /api/ips/block  POST /api/ips/{ip}/unblock  DELETE /api/ips/{ip}
  function getIps() {
    return cached('ips', function () {
      var res = callSync('GET', 'ips?pageSize=1000');
      if (res.status === 200 && res.data) return res.data.items;
      // Khong phai quan tri vien: chi biet trang thai IP cua chinh minh
      var mine = callSync('GET', 'ips/mine');
      return mine.status === 200 && mine.data ? mine.data : [];
    });
  }

  function blockIp(ip, reason, minutes) {
    mutate('POST', 'ips/block', { ip: ip, reason: reason || '', minutes: minutes || 0 });
  }

  function unblockIp(ip) {
    mutate('POST', 'ips/' + enc(ip) + '/unblock');
  }

  function removeIp(ip) {
    mutate('DELETE', 'ips/' + enc(ip));
  }

  // ---------- tai khoan ----------
  // GET /api/users  POST /api/register  POST /api/users/{u}/unlock ...
  function getUsers() {
    return cached('users', function () {
      var res = callSync('GET', 'users');
      return res.status === 200 && res.data ? res.data : [];
    });
  }

  function findUser(identifier) {
    var id = String(identifier || '').trim().toLowerCase();
    return getUsers().find(function (u) {
      return u.username.toLowerCase() === id || String(u.email).toLowerCase() === id;
    }) || null;
  }

  // Thoi diem het khoa (ms) hoac 0 neu khong bi khoa
  function accountLock(username) {
    var u = getUsers().find(function (x) { return x.username === username; });
    return u && u.lockedUntil > Date.now() ? u.lockedUntil : 0;
  }

  // data: { fullname, email, username, password, captchaId, captchaInput }
  async function createUser(data) {
    var res = await callAsync('POST', 'register', data);
    invalidate();
    if (res.data && typeof res.data.ok === 'boolean') return res.data;
    var message = res.status === 429 ? 'Thao tác quá nhanh, vui lòng thử lại sau ít giây.'
      : res.status === 403 ? 'Địa chỉ IP của bạn đang bị chặn.'
      : 'Không kết nối được máy chủ.';
    return { ok: false, field: 'form', error: message };
  }

  function unlockAccount(username) {
    mutate('POST', 'users/' + enc(username) + '/unlock');
  }

  function setDisabled(username, disabled) {
    mutate('POST', 'users/' + enc(username) + '/' + (disabled ? 'disable' : 'enable'));
  }

  function setRole(username, role) {
    mutate('PUT', 'users/' + enc(username) + '/role', { role: role });
  }

  function deleteUser(username) {
    mutate('DELETE', 'users/' + enc(username));
  }

  async function changePassword(username, oldPassword, newPassword) {
    var res = await callAsync('POST', 'users/' + enc(username) + '/password',
      { oldPassword: oldPassword, newPassword: newPassword });
    invalidate();
    if (res.data && typeof res.data.ok === 'boolean') return res.data;
    return { ok: false, error: 'Không đổi được mật khẩu, vui lòng thử lại.' };
  }

  // ---------- CAPTCHA ----------
  // GET /api/captcha -> { captchaId, image }  (ma goc chi nam o server)
  async function getCaptcha() {
    var res = await callAsync('GET', 'captcha');
    return res.status === 200 ? res.data : null;
  }

  // ---------- dang nhap ----------
  // POST /api/login -> { ok, reason, remaining, used, max, lockedUntil, until }
  async function login(identifier, password, remember) {
    var res = await callAsync('POST', 'login',
      { username: identifier, password: password, remember: !!remember });
    invalidate();
    if (res.status === 429) return { ok: false, reason: 'rate_limited' };
    if (res.data && typeof res.data.ok === 'boolean') {
      // Server khong cho biet "dang bi chan vinh vien" bang null trong JSON khac nhau: until = null la vinh vien
      return res.data;
    }
    return { ok: false, reason: 'error' };
  }

  // ---------- phien dang nhap (cookie HttpOnly do server cap) ----------
  function currentUser() {
    return cached('me', function () {
      var res = callSync('GET', 'me');
      return res.status === 200 ? res.data : null;
    });
  }

  function getSession() {
    var u = currentUser();
    return u ? { username: u.username, at: u.lastLogin } : null;
  }

  function logout() {
    callSync('POST', 'logout');
    invalidate();
  }

  // ---------- dong bo voi server ----------
  var lastVersion = null;

  // Tra ve true neu du lieu tren server da doi ke tu lan goi truoc
  // (server tu mo khoa / bo chan het han bang BackgroundService moi phut)
  function sweep() {
    var res = callSync('GET', 'version');
    if (res.status !== 200 || !res.data) return false;
    var changed = lastVersion !== null && res.data.version !== lastVersion;
    lastVersion = res.data.version;
    if (changed) invalidate();
    return changed;
  }

  // Nap lai du lieu mau: tren backend that chi xoa nhat ky, IP, bo dem khoa va dua cai dat ve mac dinh
  function resetDemo() {
    mutate('POST', 'settings/reset');
  }

  // Goi callback khi phien dang nhap het han / bi thu hoi (kiem tra moi 10 giay)
  function onChange(callback) {
    setInterval(function () {
      if (document.hidden) return;
      var res = callSync('GET', 'me');
      if (res.status === 401) { invalidate(); callback('sg.session'); }
    }, 10000);
  }

  // ---------- IP cua may nay (server cho biet, chi de hien thi) ----------
  var clientIp = null;
  function getClientIp() {
    if (clientIp === null) {
      var res = callSync('GET', 'whoami');
      clientIp = res.status === 200 && res.data ? res.data.ip : '';
    }
    return clientIp;
  }

  var store = {
    EVENTS: EVENTS,
    DEFAULT_SETTINGS: Object.assign({}, DEFAULT_SETTINGS),
    passwordLevel: passwordLevel,
    durationText: durationText,
    getSettings: getSettings,
    saveSettings: saveSettings,
    getLogs: getLogs,
    addLog: addLog,
    clearLogs: clearLogs,
    getIps: getIps,
    blockIp: blockIp,
    unblockIp: unblockIp,
    removeIp: removeIp,
    getUsers: getUsers,
    findUser: findUser,
    accountLock: accountLock,
    createUser: createUser,
    unlockAccount: unlockAccount,
    setDisabled: setDisabled,
    setRole: setRole,
    deleteUser: deleteUser,
    changePassword: changePassword,
    getCaptcha: getCaptcha,
    login: login,
    getSession: getSession,
    currentUser: currentUser,
    logout: logout,
    sweep: sweep,
    resetDemo: resetDemo,
    onChange: onChange
  };
  Object.defineProperty(store, 'CLIENT_IP', { get: getClientIp, enumerable: true });

  window.Store = store;
})();
