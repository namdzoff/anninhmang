// =========================================================
// SecureGate — LỚP DỮ LIỆU GIẢ LẬP (mock backend)
// ---------------------------------------------------------
// Toàn bộ dữ liệu (tài khoản, phiên đăng nhập, IP, nhật ký,
// cài đặt) đang lưu trong localStorage của trình duyệt để
// frontend chạy được hoàn chỉnh khi chưa có backend.
//
// KHI LÀM BACKEND: giữ nguyên tên các hàm trong object Store
// và thay phần thân bằng lời gọi API (fetch). Các trang chỉ
// gọi Store.*, nên không phải sửa giao diện. Gợi ý endpoint
// được ghi ở từng hàm.
//
// Lưu ý bảo mật: mật khẩu ở đây băm SHA-256 phía trình duyệt
// chỉ để minh họa. Backend thật phải băm bằng bcrypt/argon2
// trên server; mọi kiểm tra (khóa tài khoản, CAPTCHA, chặn IP)
// phải thực hiện ở server.
// =========================================================
(function () {
  'use strict';

  var VERSION = 2;
  var K = {
    meta: 'sg.meta',
    users: 'sg.users',
    guards: 'sg.guards',
    ips: 'sg.ips',
    logs: 'sg.logs',
    settings: 'sg.settings',
    session: 'sg.session'
  };

  // Frontend không biết IP thật của người dùng; backend sẽ lấy từ request.
  var CLIENT_IP = '127.0.0.1';
  var MAX_LOGS = 2000;
  var MIN = 60 * 1000;

  var DEFAULT_SETTINGS = {
    maxAttempts: 3,          // số lần sai trước khi khóa
    lockMinutes: 5,          // thời gian khóa tạm
    autoBlockEnabled: true,  // tự động chặn IP
    autoBlockThreshold: 10,  // số lần thất bại từ 1 IP thì tự chặn
    autoBlockMinutes: 30,    // thời gian tự chặn
    captchaEnabled: true,    // bật CAPTCHA khi đăng ký
    minStrength: 2           // độ mạnh mật khẩu tối thiểu: 1 yếu, 2 trung bình, 3 mạnh
  };

  var EVENTS = {
    login_success:    { label: 'Đăng nhập thành công', level: 'success' },
    login_failed:     { label: 'Đăng nhập thất bại', level: 'warning' },
    account_locked:   { label: 'Tài khoản bị tạm khóa', level: 'warning' },
    blocked_attempt:  { label: 'Từ chối truy cập (IP đang bị chặn)', level: 'danger' },
    ip_blocked:       { label: 'Đã chặn IP', level: 'danger' },
    ip_auto_blocked:  { label: 'Tự động chặn IP', level: 'danger' },
    ip_unblocked:     { label: 'Bỏ chặn IP', level: 'success' },
    ip_unlocked:      { label: 'Mở khóa IP', level: 'success' },
    ip_removed:       { label: 'Xóa IP khỏi danh sách', level: 'muted' },
    account_unlocked: { label: 'Mở khóa tài khoản', level: 'success' },
    account_disabled: { label: 'Vô hiệu hóa tài khoản', level: 'danger' },
    account_enabled:  { label: 'Kích hoạt lại tài khoản', level: 'success' },
    account_deleted:  { label: 'Xóa tài khoản', level: 'danger' },
    password_changed: { label: 'Đổi mật khẩu', level: 'primary' },
    register:         { label: 'Đăng ký tài khoản mới', level: 'primary' },
    captcha_failed:   { label: 'Sai mã CAPTCHA', level: 'warning' },
    logout:           { label: 'Đăng xuất', level: 'muted' },
    settings_changed: { label: 'Cập nhật cài đặt bảo mật', level: 'primary' }
  };

  // ---------- tiện ích lưu trữ ----------
  function read(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function write(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function now() {
    return Date.now();
  }

  function norm(s) {
    return String(s || '').trim().toLowerCase();
  }

  async function hashPassword(username, password) {
    var data = new TextEncoder().encode(norm(username) + ':' + password);
    var buf = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf)).map(function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
  }

  // Độ mạnh mật khẩu: 0 rỗng, 1 yếu, 2 trung bình, 3 mạnh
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

  // ---------- dữ liệu mẫu ----------
  function mulberry32(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function seed() {
    var t = now();
    var rand = mulberry32(17);

    var users = [
      { username: 'nhom17', fullname: 'Nhóm 17', email: 'nhom17@securegate.local', role: 'admin',
        passwordHash: '1c57a215b68dbf4a80eb949331e9df49c7a17e26985c44a4fa92b77bbad0e2c3',
        createdAt: t - 20 * 1440 * MIN, lastLogin: t - 2 * 60 * MIN, disabled: false },
      { username: 'admin', fullname: 'Quản trị viên', email: 'admin@securegate.local', role: 'admin',
        passwordHash: 'c8aa900c8f62fddbdddfc8e273f954915587431e4cb8f81b68a4c0829ad5b608',
        createdAt: t - 30 * 1440 * MIN, lastLogin: t - 26 * 60 * MIN, disabled: false },
      { username: 'nguyenvana', fullname: 'Nguyễn Văn An', email: 'an.nguyen@example.com', role: 'user',
        passwordHash: '9ce07b14eae0e51b400d74bd5661028c3b03ea0c5f7fa41a1e86f87a2b37183d',
        createdAt: t - 6 * 1440 * MIN, lastLogin: t - 69 * 1000, disabled: false },
      { username: 'tranthib', fullname: 'Trần Thị Bình', email: 'binh.tran@example.com', role: 'user',
        passwordHash: '0422e033391f9e63ea780ef17f1bfbcfebcadf40bbc9460a25cddfe5bae6069d',
        createdAt: t - 3 * 1440 * MIN, lastLogin: t - 5 * 60 * MIN, disabled: false },
      { username: 'levanc', fullname: 'Lê Văn Cường', email: 'cuong.le@example.com', role: 'user',
        passwordHash: '108c6c4a0831e36e5c54622280051699289c35bfff896eb94b875225f7f7c3c0',
        createdAt: t - 10 * 1440 * MIN, lastLogin: t - 4 * 1440 * MIN, disabled: true }
    ];

    var guards = {
      tranthib: { failed: 3, lockedUntil: t + 299 * 1000 }
    };

    var ips = [
      { ip: '192.168.1.25', fails: 3, last: t - 30 * 1000, status: 'locked', until: t + 299 * 1000,
        reason: 'Đăng nhập sai 3 lần liên tiếp' },
      { ip: '192.168.1.42', fails: 12, last: t - 43 * 1000, status: 'blocked', until: null,
        reason: 'Dò mật khẩu liên tục từ cùng một IP.' },
      { ip: '192.168.1.10', fails: 0, last: t - 69 * 1000, status: 'normal', until: null },
      { ip: '192.168.1.88', fails: 7, last: t - 4 * MIN, status: 'blocked', until: t + 26 * MIN,
        reason: 'Nghi ngờ bot đăng ký hàng loạt.' },
      { ip: '192.168.1.56', fails: 1, last: t - 7 * MIN, status: 'normal', until: null },
      { ip: '192.168.1.73', fails: 0, last: t - 11 * MIN, status: 'normal', until: null }
    ];

    // Nhật ký 24 giờ qua (cũ -> mới)
    var failedPerHour = [2, 2, 3, 3, 2, 2, 3, 5, 4, 3, 3, 4, 4, 6, 4, 3, 4, 5, 6, 7, 6, 5, 9, 12];
    var successPerHour = [1, 0, 0, 0, 0, 1, 2, 4, 6, 7, 8, 6, 5, 7, 8, 6, 7, 9, 8, 6, 5, 4, 3, 4];
    var ipPool = ['192.168.1.10', '192.168.1.56', '192.168.1.73', '10.0.0.12', '10.0.0.31', '172.16.4.9'];
    var badPool = ['192.168.1.42', '192.168.1.88', '192.168.1.25', '45.77.12.90', '103.21.8.144'];
    var userPool = ['nguyenvana', 'nhom17', 'admin', 'tranthib'];
    var badUsers = ['admin', 'root', 'test', 'nguyenvana', 'tranthib'];
    var logs = [];
    var pick = function (arr) { return arr[Math.floor(rand() * arr.length)]; };

    for (var h = 0; h < 24; h++) {
      var hourStart = t - (24 - h) * 60 * MIN;
      var i;
      for (i = 0; i < successPerHour[h]; i++) {
        logs.push({ time: hourStart + Math.floor(rand() * 60 * MIN), ip: pick(ipPool), username: pick(userPool), type: 'login_success' });
      }
      for (i = 0; i < failedPerHour[h]; i++) {
        logs.push({ time: hourStart + Math.floor(rand() * 60 * MIN), ip: pick(badPool), username: pick(badUsers), type: 'login_failed' });
      }
      if (h % 7 === 3) {
        logs.push({ time: hourStart + Math.floor(rand() * 60 * MIN), ip: pick(badPool), username: '', type: 'captcha_failed' });
      }
    }

    logs.push(
      { time: t - 6 * 1440 * MIN, ip: '192.168.1.10', username: 'nguyenvana', type: 'register' },
      { time: t - 3 * 1440 * MIN, ip: '10.0.0.31', username: 'tranthib', type: 'register' },
      { time: t - 22 * 60 * MIN, ip: '192.168.1.42', username: '', type: 'ip_blocked', detail: 'Vĩnh viễn' },
      { time: t - 4 * MIN - 5000, ip: '192.168.1.88', username: '', type: 'ip_auto_blocked', detail: '30 phút' },
      { time: t - 2 * MIN, ip: '10.0.0.31', username: 'tranthib', type: 'account_locked', detail: '5 phút' },
      { time: t - 69 * 1000, ip: '192.168.1.10', username: 'nguyenvana', type: 'login_success' },
      { time: t - 43 * 1000, ip: '192.168.1.42', username: 'admin', type: 'blocked_attempt' },
      { time: t - 30 * 1000, ip: '192.168.1.25', username: 'admin', type: 'login_failed', detail: 'Lần 3 – Đã khóa 5 phút' }
    );

    logs.sort(function (a, b) { return b.time - a.time; });
    logs.forEach(function (l, i) { l.id = 'seed-' + i; });

    write(K.users, users);
    write(K.guards, guards);
    write(K.ips, ips);
    write(K.logs, logs);
    write(K.settings, DEFAULT_SETTINGS);
    write(K.meta, { version: VERSION, seededAt: t });
  }

  function init() {
    var meta = read(K.meta, null);
    if (!meta || meta.version !== VERSION) seed();
  }

  // ---------- nhật ký ----------
  // API gợi ý: GET /api/logs?type=&q=&page=   DELETE /api/logs
  function addLog(type, data) {
    var logs = read(K.logs, []);
    logs.unshift({
      id: now().toString(36) + Math.random().toString(36).slice(2, 7),
      time: now(),
      type: type,
      ip: (data && data.ip) || CLIENT_IP,
      username: (data && data.username) || '',
      detail: (data && data.detail) || ''
    });
    if (logs.length > MAX_LOGS) logs.length = MAX_LOGS;
    write(K.logs, logs);
  }

  function getLogs() {
    return read(K.logs, []);
  }

  function clearLogs() {
    write(K.logs, []);
  }

  // ---------- cài đặt ----------
  // API gợi ý: GET/PUT /api/settings
  function getSettings() {
    return Object.assign({}, DEFAULT_SETTINGS, read(K.settings, {}));
  }

  function saveSettings(values) {
    write(K.settings, Object.assign(getSettings(), values));
    addLog('settings_changed', { username: currentUsername() });
  }

  // ---------- IP ----------
  // API gợi ý: GET /api/ips  POST /api/ips/block  POST /api/ips/:ip/unblock  DELETE /api/ips/:ip
  function getIps() {
    return read(K.ips, []);
  }

  function saveIps(list) {
    write(K.ips, list);
  }

  function upsertIp(list, ip) {
    var rec = list.find(function (r) { return r.ip === ip; });
    if (!rec) {
      rec = { ip: ip, fails: 0, last: now(), status: 'normal', until: null };
      list.unshift(rec);
    }
    return rec;
  }

  function ipState(ip) {
    var rec = getIps().find(function (r) { return r.ip === ip; });
    if (!rec || rec.status === 'normal') return null;
    if (rec.until && rec.until <= now()) return null;
    return rec;
  }

  function blockIp(ip, reason, minutes, auto) {
    var list = getIps();
    var rec = upsertIp(list, ip);
    rec.status = 'blocked';
    rec.until = minutes ? now() + minutes * MIN : null;
    rec.reason = reason || '';
    rec.blockedAt = now();
    saveIps(list);
    addLog(auto ? 'ip_auto_blocked' : 'ip_blocked', {
      ip: ip,
      username: auto ? '' : currentUsername(),
      detail: minutes ? durationText(minutes) : 'Vĩnh viễn'
    });
  }

  function unblockIp(ip) {
    var list = getIps();
    var rec = list.find(function (r) { return r.ip === ip; });
    if (!rec) return;
    var wasLocked = rec.status === 'locked';
    rec.status = 'normal';
    rec.until = null;
    rec.fails = 0;
    rec.reason = '';
    saveIps(list);
    addLog(wasLocked ? 'ip_unlocked' : 'ip_unblocked', { ip: ip, username: currentUsername() });
  }

  function removeIp(ip) {
    saveIps(getIps().filter(function (r) { return r.ip !== ip; }));
    addLog('ip_removed', { ip: ip, username: currentUsername() });
  }

  function durationText(minutes) {
    if (!minutes) return 'Vĩnh viễn';
    if (minutes % 1440 === 0) return minutes / 1440 + ' ngày';
    if (minutes % 60 === 0) return minutes / 60 + ' giờ';
    return minutes + ' phút';
  }

  // ---------- tài khoản ----------
  // API gợi ý: GET /api/users  POST /api/register  POST /api/users/:u/unlock ...
  function getUsers() {
    return read(K.users, []);
  }

  function saveUsers(list) {
    write(K.users, list);
  }

  function findUser(identifier) {
    var id = norm(identifier);
    return getUsers().find(function (u) {
      return norm(u.username) === id || norm(u.email) === id;
    }) || null;
  }

  function getGuard(key) {
    var g = read(K.guards, {})[norm(key)];
    return g || { failed: 0, lockedUntil: 0 };
  }

  function setGuard(key, guard) {
    var all = read(K.guards, {});
    if (guard) all[norm(key)] = guard; else delete all[norm(key)];
    write(K.guards, all);
  }

  function accountLock(username) {
    var g = getGuard(username);
    return g.lockedUntil > now() ? g.lockedUntil : 0;
  }

  async function createUser(data) {
    var username = String(data.username || '').trim();
    var email = String(data.email || '').trim();
    if (!/^[a-zA-Z0-9_.]{3,32}$/.test(username)) {
      return { ok: false, field: 'username', error: 'Tên đăng nhập 3–32 ký tự, chỉ gồm chữ không dấu, số, dấu chấm hoặc gạch dưới.' };
    }
    if (findUser(username)) return { ok: false, field: 'username', error: 'Tên đăng nhập đã tồn tại.' };
    if (findUser(email)) return { ok: false, field: 'email', error: 'Email này đã được sử dụng.' };

    var users = getUsers();
    users.push({
      username: username,
      fullname: String(data.fullname || '').trim(),
      email: email,
      role: 'user',
      passwordHash: await hashPassword(username, data.password),
      createdAt: now(),
      lastLogin: null,
      disabled: false
    });
    saveUsers(users);
    addLog('register', { username: username });
    return { ok: true };
  }

  function unlockAccount(username) {
    setGuard(username, null);
    addLog('account_unlocked', { username: username, detail: 'bởi ' + currentUsername() });
  }

  function setDisabled(username, disabled) {
    var users = getUsers();
    var u = users.find(function (x) { return x.username === username; });
    if (!u) return;
    u.disabled = disabled;
    saveUsers(users);
    addLog(disabled ? 'account_disabled' : 'account_enabled', { username: username, detail: 'bởi ' + currentUsername() });
  }

  function setRole(username, role) {
    var users = getUsers();
    var u = users.find(function (x) { return x.username === username; });
    if (!u) return;
    u.role = role;
    saveUsers(users);
  }

  function deleteUser(username) {
    saveUsers(getUsers().filter(function (u) { return u.username !== username; }));
    setGuard(username, null);
    addLog('account_deleted', { username: username, detail: 'bởi ' + currentUsername() });
  }

  async function changePassword(username, oldPassword, newPassword) {
    var users = getUsers();
    var u = users.find(function (x) { return x.username === username; });
    if (!u) return { ok: false, error: 'Không tìm thấy tài khoản.' };
    if (u.passwordHash !== await hashPassword(username, oldPassword)) {
      return { ok: false, field: 'old', error: 'Mật khẩu hiện tại không đúng.' };
    }
    u.passwordHash = await hashPassword(username, newPassword);
    saveUsers(users);
    addLog('password_changed', { username: username });
    return { ok: true };
  }

  // ---------- đăng nhập ----------
  // API gợi ý: POST /api/login -> { ok, reason, remaining, lockedUntil }
  async function login(identifier, password, remember) {
    sweep();
    var s = getSettings();
    var user = findUser(identifier);
    var key = user ? user.username : norm(identifier);
    var who = user ? user.username : String(identifier).trim();

    // 1. IP đang bị chặn / tạm khóa?
    var ipRec = ipState(CLIENT_IP);
    if (ipRec && ipRec.status === 'blocked') {
      addLog('blocked_attempt', { username: who });
      return { ok: false, reason: 'ip_blocked', until: ipRec.until };
    }

    // 2. Tài khoản hoặc IP đang tạm khóa?
    var lockedUntil = Math.max(accountLock(key), ipRec && ipRec.status === 'locked' ? ipRec.until : 0);
    if (lockedUntil > now()) {
      return { ok: false, reason: 'locked', lockedUntil: lockedUntil, used: s.maxAttempts, max: s.maxAttempts };
    }

    var valid = user && !user.disabled &&
      user.passwordHash === await hashPassword(user.username, password);

    var ips = getIps();
    var rec = upsertIp(ips, CLIENT_IP);
    rec.last = now();

    if (valid) {
      setGuard(key, null);
      rec.fails = 0;
      if (rec.status === 'locked') { rec.status = 'normal'; rec.until = null; }
      saveIps(ips);
      var users = getUsers();
      var u = users.find(function (x) { return x.username === user.username; });
      u.lastLogin = now();
      saveUsers(users);
      var session = { username: user.username, at: now() };
      (remember ? localStorage : sessionStorage).setItem(K.session, JSON.stringify(session));
      addLog('login_success', { username: user.username });
      return { ok: true };
    }

    if (user && user.disabled && user.passwordHash === await hashPassword(user.username, password)) {
      saveIps(ips);
      addLog('login_failed', { username: who, detail: 'Tài khoản đã bị vô hiệu hóa' });
      return { ok: false, reason: 'disabled' };
    }

    // 3. Sai thông tin -> tăng bộ đếm
    var guard = getGuard(key);
    guard.failed += 1;
    rec.fails += 1;
    var result = { ok: false, reason: 'invalid', used: guard.failed, max: s.maxAttempts, remaining: s.maxAttempts - guard.failed };

    if (guard.failed >= s.maxAttempts) {
      guard.lockedUntil = now() + s.lockMinutes * MIN;
      if (rec.status !== 'blocked') {
        rec.status = 'locked';
        rec.until = guard.lockedUntil;
        rec.reason = 'Đăng nhập sai ' + s.maxAttempts + ' lần liên tiếp';
      }
      addLog('login_failed', { username: who, detail: 'Lần ' + guard.failed + ' – Đã khóa ' + s.lockMinutes + ' phút' });
      addLog('account_locked', { username: who, detail: s.lockMinutes + ' phút' });
      result = { ok: false, reason: 'locked', lockedUntil: guard.lockedUntil, used: s.maxAttempts, max: s.maxAttempts };
    } else {
      addLog('login_failed', { username: who, detail: 'Lần ' + guard.failed });
    }
    setGuard(key, guard);
    saveIps(ips);

    // 4. Tự động chặn IP khi vượt ngưỡng
    if (s.autoBlockEnabled && rec.fails >= s.autoBlockThreshold && rec.status !== 'blocked') {
      blockIp(CLIENT_IP, 'Tự động: ' + rec.fails + ' lần đăng nhập thất bại', s.autoBlockMinutes, true);
      return { ok: false, reason: 'ip_blocked', until: now() + s.autoBlockMinutes * MIN };
    }
    return result;
  }

  // ---------- phiên đăng nhập ----------
  function getSession() {
    try {
      return JSON.parse(sessionStorage.getItem(K.session) || localStorage.getItem(K.session));
    } catch (e) {
      return null;
    }
  }

  function currentUser() {
    var s = getSession();
    if (!s) return null;
    var u = findUser(s.username);
    return u && !u.disabled ? u : null;
  }

  function currentUsername() {
    var u = currentUser();
    return u ? u.username : '';
  }

  function logout() {
    var u = currentUsername();
    if (u) addLog('logout', { username: u });
    sessionStorage.removeItem(K.session);
    localStorage.removeItem(K.session);
  }

  // ---------- hết hạn khóa / chặn ----------
  function sweep() {
    var changed = false;
    var list = getIps();
    list.forEach(function (r) {
      if (r.status !== 'normal' && r.until && r.until <= now()) {
        var type = r.status === 'locked' ? 'ip_unlocked' : 'ip_unblocked';
        r.status = 'normal';
        r.until = null;
        r.fails = 0;
        r.reason = '';
        addLog(type, { ip: r.ip, detail: 'Tự động khi hết hạn' });
        changed = true;
      }
    });
    if (changed) saveIps(list);

    var guards = read(K.guards, {});
    var gChanged = false;
    Object.keys(guards).forEach(function (k) {
      if (guards[k].lockedUntil && guards[k].lockedUntil <= now()) {
        delete guards[k];
        gChanged = true;
      }
    });
    if (gChanged) write(K.guards, guards);
    return changed || gChanged;
  }

  // Nạp lại dữ liệu mẫu; giữ phiên đăng nhập nếu tài khoản vẫn tồn tại
  function resetDemo() {
    Object.keys(K).forEach(function (k) {
      if (k !== 'session') localStorage.removeItem(K[k]);
    });
    seed();
  }

  function onChange(callback) {
    window.addEventListener('storage', function (e) {
      if (e.key && e.key.indexOf('sg.') === 0) callback(e.key);
    });
  }

  init();

  window.Store = {
    CLIENT_IP: CLIENT_IP,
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
    login: login,
    getSession: getSession,
    currentUser: currentUser,
    logout: logout,
    sweep: sweep,
    resetDemo: resetDemo,
    onChange: onChange
  };
})();
