// =========================================================
// Bảng điều khiển SecureGate
// Mọi dữ liệu lấy từ Store (js/store.js). Khi có backend, chỉ
// cần đổi Store sang gọi API; file này giữ nguyên.
// Chú ý bảo mật: mọi chuỗi do người dùng nhập (tên đăng nhập,
// lý do chặn, họ tên...) đều đi qua escapeHtml() trước khi hiển thị.
// =========================================================
(function () {
  'use strict';

  var me = Store.currentUser();
  if (!me) return;

  var HOUR = 3600 * 1000;
  var VIEWS = {
    'tong-quan': 'Tổng quan',
    'quan-ly-ip': 'Quản lý IP',
    'nhat-ky': 'Nhật ký đăng nhập',
    'tai-khoan': 'Tài khoản',
    'cai-dat': 'Cài đặt'
  };
  var ROLE_NAMES = { admin: 'Quản trị viên', user: 'Người dùng' };
  var STRENGTH_NAMES = ['', 'Yếu', 'Trung bình', 'Mạnh'];
  var SERIES_SUCCESS = '#22a9bc';
  var SERIES_FAILED = '#ec6474';

  var current = null;
  var state = {
    ipPage: 1,
    logPage: 1,
    userPage: 1
  };

  function $(id) { return document.getElementById(id); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtNum(n) { return n.toLocaleString('vi-VN'); }

  function maskIcon(path, cls) {
    return '<span class="mask-icon ' + (cls || '') + '" style="-webkit-mask-image:url(' + path + ');mask-image:url(' + path + ')"></span>';
  }

  function isMe(ip) {
    return ip === Store.CLIENT_IP ? ' <span class="muted-note">· máy này</span>' : '';
  }

  // ---------- số liệu ----------
  function logsSince(ms) {
    var from = Date.now() - ms;
    return Store.getLogs().filter(function (l) { return l.time >= from; });
  }

  function count(list, type) {
    return list.filter(function (l) { return l.type === type; }).length;
  }

  // Gom nhật ký 24 giờ theo từng giờ đồng hồ
  function hourly() {
    var start = new Date();
    start.setMinutes(0, 0, 0);
    var from = start.getTime() - 23 * HOUR;
    var success = new Array(24).fill(0);
    var failed = new Array(24).fill(0);
    var labels = [];
    var ranges = [];
    for (var i = 0; i < 24; i++) {
      var h = new Date(from + i * HOUR).getHours();
      labels.push(pad2(h) + ':00');
      ranges.push(i === 23 ? 'hiện tại' : pad2((h + 1) % 24) + ':00');
    }
    Store.getLogs().forEach(function (l) {
      var idx = Math.floor((l.time - from) / HOUR);
      if (idx < 0 || idx > 23) return;
      if (l.type === 'login_success') success[idx]++;
      if (l.type === 'login_failed') failed[idx]++;
    });
    return { labels: labels, ranges: ranges, success: success, failed: failed };
  }

  function userStatus(u) {
    if (u.disabled) return { key: 'disabled' };
    var until = Store.accountLock(u.username);
    if (until) return { key: 'locked', until: until };
    return { key: 'active' };
  }

  function statCard(o) {
    return '<article class="panel stat">' +
      '<p class="stat__label">' + o.label + '</p>' +
      '<p class="stat__value">' + o.value + '</p>' +
      '<span class="stat__icon ' + (o.iconClass || '') + '">' + maskIcon(o.icon) + '</span>' +
      '<p class="stat__note ' + (o.noteClass || '') + '">' + o.note + '</p>' +
    '</article>';
  }

  function eventText(l) {
    var ev = Store.EVENTS[l.type] || { label: l.type, level: 'muted' };
    return { ev: ev, text: (l.ip ? l.ip + ' – ' : '') + ev.label + (l.detail ? ' – ' + l.detail : '') };
  }

  function statusTag(rec) {
    if (rec.status === 'locked') {
      return '<span class="tag tag--warning"><span>Tạm khóa · <span data-until="' + rec.until + '">' +
        formatTime((rec.until - Date.now()) / 1000) + '</span></span></span>';
    }
    if (rec.status === 'blocked') {
      var title = rec.reason ? ' title="' + escapeHtml(rec.reason) + '"' : '';
      if (rec.until && rec.until - Date.now() < HOUR) {
        return '<span class="tag tag--danger"' + title + '><span>Đã chặn · <span data-until="' + rec.until + '">' +
          formatTime((rec.until - Date.now()) / 1000) + '</span></span></span>';
      }
      return '<span class="tag tag--danger"' + title + '>' +
        (rec.until ? 'Đã chặn · đến ' + formatClock(rec.until).slice(0, 5) : 'Đã chặn') + '</span>';
    }
    return '<span class="tag tag--success">Bình thường</span>';
  }

  // ---------- phân trang dùng chung ----------
  function renderPager(name, total, page, size, noun, onChange) {
    var el = document.querySelector('[data-pager="' + name + '"]');
    var pages = Math.max(1, Math.ceil(total / size));
    var start = (page - 1) * size;
    el.innerHTML =
      '<span>' + (total ? 'Hiển thị ' + (start + 1) + '–' + Math.min(total, start + size) + ' trên ' + total + ' ' + noun : 'Không có ' + noun + ' nào') + '</span>' +
      '<div class="pagination__nav">' +
        '<button type="button" class="pagination__prev" aria-label="Trang trước"' + (page <= 1 ? ' disabled' : '') + '><img src="assets/icons/chevron-right.svg" width="16" height="16" alt=""></button>' +
        '<span>Trang ' + page + ' / ' + pages + '</span>' +
        '<button type="button" aria-label="Trang sau"' + (page >= pages ? ' disabled' : '') + '><img src="assets/icons/chevron-right.svg" width="16" height="16" alt=""></button>' +
      '</div>';
    var btns = el.querySelectorAll('button');
    btns[0].onclick = function () { onChange(page - 1); };
    btns[1].onclick = function () { onChange(page + 1); };
  }

  function clampPage(page, total, size) {
    return Math.min(Math.max(1, page), Math.max(1, Math.ceil(total / size)));
  }

  // =========================================================
  // KHUNG CHUNG
  // =========================================================
  function renderChrome() {
    me = Store.currentUser();
    var s = Store.getSettings();
    var on = 1 + (s.captchaEnabled ? 1 : 0) + (s.autoBlockEnabled ? 1 : 0);
    var box = $('sidebar-status');
    box.classList.toggle('is-warning', on < 3);
    $('sidebar-status-title').textContent = on === 3 ? 'Hệ thống an toàn' : 'Cần chú ý';
    $('sidebar-status-text').textContent = on === 3 ? '3 lớp bảo vệ đang bật' : on + ' / 3 lớp bảo vệ đang bật';

    $('me-name').textContent = me.fullname || me.username;
    $('me-role').textContent = ROLE_NAMES[me.role] || me.role;
    var avatar = $('me-avatar');
    if (me.username === 'admin') {
      avatar.innerHTML = '<img src="assets/images/admin-avatar.png" width="36" height="36" alt="">';
    } else {
      avatar.textContent = initials(me.fullname || me.username);
    }
    $('updated-at').textContent = formatClock(Date.now());
  }

  function initials(name) {
    var parts = String(name).trim().split(/\s+/);
    var a = parts.length > 1 ? parts[parts.length - 2][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2);
    return a.toUpperCase();
  }

  // =========================================================
  // TỔNG QUAN
  // =========================================================
  function renderOverview() {
    var s = Store.getSettings();
    var l24 = logsSince(24 * HOUR);
    var ok = count(l24, 'login_success');
    var fail = count(l24, 'login_failed');
    var total = ok + fail;
    var ips = Store.getIps();
    var users = Store.getUsers();
    var lockedUsers = users.filter(function (u) { return userStatus(u).key === 'locked'; }).length;
    var disabledUsers = users.filter(function (u) { return u.disabled; }).length;
    var blocked = ips.filter(function (r) { return r.status === 'blocked'; }).length;
    var lockedIps = ips.filter(function (r) { return r.status === 'locked'; }).length;

    $('ov-greeting').textContent = 'Xin chào, ' + (me.fullname || me.username) + '. Đây là tình hình bảo mật trong 24 giờ qua.';

    $('ov-stats').innerHTML =
      statCard({ label: 'Lượt đăng nhập (24 giờ)', value: fmtNum(total), icon: 'assets/icons/nav-grid.svg', iconClass: 'text-primary', note: ok + ' lần thành công', noteClass: 'text-primary' }) +
      statCard({ label: 'Tỷ lệ thất bại', value: (total ? Math.round((fail / total) * 100) : 0) + '%', icon: 'assets/icons/nav-log.svg', iconClass: 'text-danger', note: fail + ' lần đăng nhập thất bại', noteClass: 'text-danger' }) +
      statCard({ label: 'IP đang bị chặn', value: pad2(blocked), icon: 'assets/icons/nav-ip-active.svg', iconClass: 'text-warning', note: lockedIps + ' IP đang tạm khóa', noteClass: 'text-warning' }) +
      statCard({ label: 'Tài khoản', value: pad2(users.length), icon: 'assets/icons/users.svg', iconClass: 'text-primary', note: lockedUsers + ' đang khóa · ' + disabledUsers + ' vô hiệu hóa', noteClass: 'text-muted' });

    var h = hourly();
    Charts.stacked($('ov-chart'), {
      labels: h.labels,
      ranges: h.ranges,
      series: [
        { name: 'Thành công', color: SERIES_SUCCESS, values: h.success },
        { name: 'Thất bại', color: SERIES_FAILED, values: h.failed }
      ]
    });

    $('ov-layers').innerHTML =
      layerRow('Khóa tài khoản khi đăng nhập sai', 'Sau ' + s.maxAttempts + ' lần sai · khóa ' + s.lockMinutes + ' phút', null, 'assets/icons/feature-lock.svg') +
      layerRow('CAPTCHA khi đăng ký', 'Chặn bot tạo tài khoản tự động', 'captchaEnabled', 'assets/icons/feature-bot.svg', s.captchaEnabled) +
      layerRow('Tự động chặn IP', 'Ngưỡng ' + s.autoBlockThreshold + ' lần · chặn ' + Store.durationText(s.autoBlockMinutes), 'autoBlockEnabled', 'assets/icons/feature-ip.svg', s.autoBlockEnabled);

    var suspicious = ips.filter(function (r) { return r.fails > 0 || r.status !== 'normal'; })
      .sort(function (a, b) { return b.fails - a.fails; }).slice(0, 5);
    $('ov-ips').innerHTML = suspicious.length ? suspicious.map(function (r) {
      return '<li class="mini-row">' +
        '<div><strong>' + escapeHtml(r.ip) + isMe(r.ip) + '</strong><span>' + r.fails + ' lần thất bại · ' + timeAgo(r.last) + '</span>' +
        (r.note ? '<span title="Nhận định tự động bởi AI">AI: ' + escapeHtml(r.note) + '</span>' : '') + '</div>' +
        statusTag(r) + '</li>';
    }).join('') : '<li class="empty-line">Chưa phát hiện IP đáng ngờ.</li>';

    var recent = Store.getLogs().slice(0, 6);
    $('ov-activity').innerHTML = recent.length ? recent.map(function (l) {
      var t = eventText(l);
      return '<li class="mini-row">' +
        '<div class="mini-row__event"><span class="dot dot--' + t.ev.level + '"></span>' +
        '<div><strong>' + escapeHtml(t.text) + '</strong><span>' + (l.username ? 'Tài khoản: ' + escapeHtml(l.username) + ' · ' : '') + timeAgo(l.time) + '</span></div></div>' +
        '</li>';
    }).join('') : '<li class="empty-line">Chưa có hoạt động nào.</li>';
  }

  function layerRow(title, desc, key, icon, on) {
    var control = key
      ? '<label class="switch"><input type="checkbox" data-layer="' + key + '"' + (on ? ' checked' : '') + '><span class="sr-only">' + title + '</span></label>'
      : '<span class="tag tag--success">Luôn bật</span>';
    return '<li class="layer-row">' +
      '<span class="icon-tile">' + maskIcon(icon) + '</span>' +
      '<div><strong>' + title + '</strong><span>' + desc + '</span></div>' + control + '</li>';
  }

  $('ov-layers').addEventListener('change', function (e) {
    var key = e.target.dataset.layer;
    if (!key) return;
    var patch = {};
    patch[key] = e.target.checked;
    Store.saveSettings(patch);
    showToast((key === 'captchaEnabled' ? 'CAPTCHA' : 'Tự động chặn IP') + (e.target.checked ? ' đã bật' : ' đã tắt'),
      e.target.checked ? 'success' : 'warning');
    renderChrome();
    renderOverview();
  });

  // =========================================================
  // QUẢN LÝ IP
  // =========================================================
  var IP_PAGE = 5;

  function renderIpView() {
    var ips = Store.getIps();
    var all = Store.getLogs();
    var logins = all.filter(function (l) { return l.type === 'login_success' || l.type === 'login_failed'; }).length;
    var l24 = logsSince(24 * HOUR);
    var prev = all.filter(function (l) { return l.time < Date.now() - 24 * HOUR && l.time >= Date.now() - 48 * HOUR && (l.type === 'login_success' || l.type === 'login_failed'); }).length;
    var cur = count(l24, 'login_success') + count(l24, 'login_failed');
    var fail24 = count(l24, 'login_failed');
    var failHour = count(logsSince(HOUR), 'login_failed');
    var blocked = ips.filter(function (r) { return r.status === 'blocked'; }).length;
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var newToday = all.filter(function (l) { return l.time >= today.getTime() && (l.type === 'ip_blocked' || l.type === 'ip_auto_blocked'); }).length;
    var lockedUsers = Store.getUsers().filter(function (u) { return userStatus(u).key === 'locked'; }).length;
    var s = Store.getSettings();

    var growth = prev ? Math.round(((cur - prev) / prev) * 100) : null;
    $('ip-stats').innerHTML =
      statCard({ label: 'Tổng lượt đăng nhập', value: fmtNum(logins), icon: 'assets/icons/stat-grid.svg', iconClass: 'text-primary',
        note: growth === null ? cur + ' lượt trong 24 giờ qua' : (growth >= 0 ? '+' : '') + growth + '% so với hôm qua', noteClass: 'text-primary' }) +
      statCard({ label: 'Đăng nhập thất bại', value: fmtNum(fail24), icon: 'assets/icons/stat-log.svg', iconClass: 'text-danger', note: failHour + ' lần trong giờ qua', noteClass: 'text-danger' }) +
      statCard({ label: 'IP đang bị chặn', value: pad2(blocked), icon: 'assets/icons/stat-ip.svg', iconClass: 'text-warning', note: newToday + ' địa chỉ mới hôm nay', noteClass: 'text-warning' }) +
      statCard({ label: 'Tài khoản bị khóa', value: pad2(lockedUsers), icon: 'assets/icons/lock-amber.svg', iconClass: 'text-warning', note: 'Tự mở khóa sau ' + s.lockMinutes + ' phút', noteClass: 'text-warning' });

    var h = hourly();
    Charts.line($('ip-chart'), { labels: h.labels, ranges: h.ranges, values: h.failed, unit: 'lần thất bại' });

    var live = all.filter(function (l) { return l.ip && l.type !== 'logout' && l.type !== 'settings_changed'; }).slice(0, 3);
    $('ip-live-log').innerHTML = live.map(function (l) {
      var t = eventText(l);
      return '<li class="log-item"><span class="dot dot--' + t.ev.level + '"></span><time>' + formatClock(l.time) + '</time>' +
        '<span class="text-' + t.ev.level + '">' + escapeHtml(t.text) + '</span></li>';
    }).join('') || '<li class="empty-line">Chưa có sự kiện.</li>';

    renderIpTable();
  }

  function renderIpTable() {
    var ips = Store.getIps();
    var q = $('ip-search').value.trim();
    var f = $('ip-filter').value;
    var list = ips.filter(function (r) {
      return (!q || r.ip.indexOf(q) !== -1) && (f === 'all' || r.status === f);
    });
    state.ipPage = clampPage(state.ipPage, list.length, IP_PAGE);
    var start = (state.ipPage - 1) * IP_PAGE;
    var rows = list.slice(start, start + IP_PAGE);

    $('ip-count').textContent = ips.length + ' địa chỉ được theo dõi';
    $('ip-tbody').innerHTML = rows.length ? rows.map(function (r) {
      var failCls = r.status === 'locked' ? 'text-warning' : r.fails >= 5 ? 'text-danger' : 'text-success';
      var action = r.status === 'blocked'
        ? '<button type="button" class="link-action text-primary" data-action="unblock" data-ip="' + escapeHtml(r.ip) + '">Bỏ chặn</button>'
        : r.status === 'locked'
          ? '<button type="button" class="link-action text-primary" data-action="unlock" data-ip="' + escapeHtml(r.ip) + '">Mở khóa</button>'
          : '<button type="button" class="link-action text-danger" data-action="block" data-ip="' + escapeHtml(r.ip) + '">Chặn</button>';
      return '<tr' + (r.status === 'locked' ? ' class="is-highlight"' : '') + '>' +
        '<td class="ip">' + escapeHtml(r.ip) + isMe(r.ip) + '</td>' +
        '<td class="fails ' + failCls + '">' + r.fails + '</td>' +
        '<td class="last">' + formatClock(r.last) + '</td>' +
        '<td>' + statusTag(r) + '</td>' +
        '<td><div class="row-actions">' + action +
          '<button type="button" class="icon-btn" data-action="remove" data-ip="' + escapeHtml(r.ip) + '" aria-label="Xóa địa chỉ ' + escapeHtml(r.ip) + '">' +
          '<img src="assets/icons/trash.svg" width="16" height="16" alt=""></button></div></td>' +
      '</tr>';
    }).join('') : '<tr class="empty"><td colspan="5">Không tìm thấy địa chỉ IP phù hợp.</td></tr>';

    renderPager('ip', list.length, state.ipPage, IP_PAGE, 'địa chỉ', function (p) { state.ipPage = p; renderIpTable(); });
  }

  $('ip-search').addEventListener('input', function () { state.ipPage = 1; renderIpTable(); });
  $('ip-filter').addEventListener('change', function () { state.ipPage = 1; renderIpTable(); });

  $('ip-tbody').addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var ip = btn.dataset.ip;
    var action = btn.dataset.action;
    if (action === 'block') openBlockDialog(ip, btn);
    if (action === 'unblock') { Store.unblockIp(ip); showToast('Đã bỏ chặn ' + ip); renderIpView(); }
    if (action === 'unlock') { Store.unblockIp(ip); showToast('Đã mở khóa ' + ip); renderIpView(); }
    if (action === 'remove') {
      var yes = await confirmDialog('Xóa địa chỉ IP', 'Xóa ' + ip + ' khỏi danh sách theo dõi? Lịch sử nhật ký vẫn được giữ lại.', 'Xóa');
      if (yes) { Store.removeIp(ip); showToast('Đã xóa ' + ip); renderIpView(); }
    }
  });

  // =========================================================
  // NHẬT KÝ
  // =========================================================
  var LOG_PAGE = 12;
  var LOG_GROUPS = {
    lock: ['account_locked', 'account_unlocked', 'ip_unlocked'],
    ip: ['ip_blocked', 'ip_auto_blocked', 'ip_unblocked', 'blocked_attempt', 'ip_removed', 'honeypot_triggered'],
    register: ['register', 'captcha_failed'],
    admin: ['account_disabled', 'account_enabled', 'account_deleted', 'password_changed', 'settings_changed', 'logout', 'file_restored']
  };

  function filteredLogs() {
    var q = $('log-search').value.trim().toLowerCase();
    var type = $('log-type').value;
    var range = Number($('log-range').value);
    var from = range ? Date.now() - range * HOUR : 0;
    return Store.getLogs().filter(function (l) {
      if (l.time < from) return false;
      if (type !== 'all') {
        var group = LOG_GROUPS[type];
        if (group ? group.indexOf(l.type) === -1 : l.type !== type) return false;
      }
      if (q && (l.ip || '').toLowerCase().indexOf(q) === -1 && (l.username || '').toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  function renderLogView() {
    var range = Number($('log-range').value);
    var inRange = range ? logsSince(range * HOUR) : Store.getLogs();
    var chips = [
      { type: 'login_success', label: 'Thành công', n: count(inRange, 'login_success'), level: 'success' },
      { type: 'login_failed', label: 'Thất bại', n: count(inRange, 'login_failed'), level: 'warning' },
      { type: 'ip', label: 'Chặn IP', n: inRange.filter(function (l) { return LOG_GROUPS.ip.indexOf(l.type) !== -1; }).length, level: 'danger' },
      { type: 'lock', label: 'Khóa tài khoản', n: inRange.filter(function (l) { return LOG_GROUPS.lock.indexOf(l.type) !== -1; }).length, level: 'warning' },
      { type: 'register', label: 'Đăng ký & CAPTCHA', n: inRange.filter(function (l) { return LOG_GROUPS.register.indexOf(l.type) !== -1; }).length, level: 'primary' }
    ];
    var activeType = $('log-type').value;
    $('log-summary').innerHTML = chips.map(function (c) {
      return '<button type="button" class="chip' + (activeType === c.type ? ' is-active' : '') + '" data-type="' + c.type + '">' +
        '<span class="dot dot--' + c.level + '"></span>' + c.label + '<strong>' + fmtNum(c.n) + '</strong></button>';
    }).join('');
    renderLogTable();
  }

  function renderLogTable() {
    var list = filteredLogs();
    state.logPage = clampPage(state.logPage, list.length, LOG_PAGE);
    var start = (state.logPage - 1) * LOG_PAGE;
    $('log-tbody').innerHTML = list.slice(start, start + LOG_PAGE).map(function (l) {
      var ev = Store.EVENTS[l.type] || { label: l.type, level: 'muted' };
      var d = new Date(l.time);
      return '<tr>' +
        '<td class="last">' + d.toLocaleDateString('vi-VN') + ' ' + formatClock(l.time) + '</td>' +
        '<td class="ip">' + escapeHtml(l.ip || '—') + isMe(l.ip) + '</td>' +
        '<td>' + (l.username ? escapeHtml(l.username) : '<span class="text-muted">—</span>') + '</td>' +
        '<td><span class="event"><span class="dot dot--' + ev.level + '"></span>' + ev.label + '</span></td>' +
        '<td class="last">' + escapeHtml(l.detail || '') + '</td>' +
      '</tr>';
    }).join('') || '<tr class="empty"><td colspan="5">Không có sự kiện nào phù hợp.</td></tr>';
    renderPager('log', list.length, state.logPage, LOG_PAGE, 'sự kiện', function (p) { state.logPage = p; renderLogTable(); });
  }

  $('log-search').addEventListener('input', function () { state.logPage = 1; renderLogTable(); });
  $('log-type').addEventListener('change', function () { state.logPage = 1; renderLogView(); });
  $('log-range').addEventListener('change', function () { state.logPage = 1; renderLogView(); });
  $('log-summary').addEventListener('click', function (e) {
    var chip = e.target.closest('[data-type]');
    if (!chip) return;
    $('log-type').value = $('log-type').value === chip.dataset.type ? 'all' : chip.dataset.type;
    state.logPage = 1;
    renderLogView();
  });

  function csvCell(v) {
    var s = String(v == null ? '' : v);
    // Chống CSV injection khi mở bằng Excel
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  $('log-export').addEventListener('click', function () {
    var list = filteredLogs();
    var rows = [['Thời gian', 'Địa chỉ IP', 'Tài khoản', 'Sự kiện', 'Chi tiết']].concat(list.map(function (l) {
      var ev = Store.EVENTS[l.type] || { label: l.type };
      return [new Date(l.time).toLocaleString('vi-VN', { hour12: false }), l.ip, l.username, ev.label, l.detail];
    }));
    var csv = '﻿' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    var a = document.createElement('a');
    var d = new Date();
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'nhat-ky-securegate-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    showToast('Đã xuất ' + list.length + ' sự kiện ra file CSV');
  });

  $('log-clear').addEventListener('click', async function () {
    var yes = await confirmDialog('Xóa toàn bộ nhật ký', 'Mọi sự kiện đã ghi sẽ bị xóa vĩnh viễn và không thể khôi phục.', 'Xóa nhật ký');
    if (!yes) return;
    Store.clearLogs();
    showToast('Đã xóa toàn bộ nhật ký', 'warning');
    renderLogView();
  });

  // =========================================================
  // TÀI KHOẢN
  // =========================================================
  var USER_PAGE = 8;

  function renderUserView() {
    var users = Store.getUsers();
    var admins = users.filter(function (u) { return u.role === 'admin'; }).length;
    var locked = users.filter(function (u) { return userStatus(u).key === 'locked'; }).length;
    var disabled = users.filter(function (u) { return u.disabled; }).length;
    var newWeek = users.filter(function (u) { return u.createdAt >= Date.now() - 7 * 24 * HOUR; }).length;

    $('user-stats').innerHTML =
      statCard({ label: 'Tổng tài khoản', value: pad2(users.length), icon: 'assets/icons/users.svg', iconClass: 'text-primary', note: newWeek + ' tài khoản mới trong 7 ngày', noteClass: 'text-primary' }) +
      statCard({ label: 'Quản trị viên', value: pad2(admins), icon: 'assets/icons/shield-cyan.svg', iconClass: 'text-primary', note: (users.length - admins) + ' người dùng thường', noteClass: 'text-muted' }) +
      statCard({ label: 'Đang tạm khóa', value: pad2(locked), icon: 'assets/icons/lock-amber.svg', iconClass: 'text-warning', note: 'Do đăng nhập sai nhiều lần', noteClass: 'text-warning' }) +
      statCard({ label: 'Vô hiệu hóa', value: pad2(disabled), icon: 'assets/icons/close.svg', iconClass: 'text-danger', note: 'Không thể đăng nhập', noteClass: 'text-danger' });

    renderUserTable();
  }

  function renderUserTable() {
    var q = $('user-search').value.trim().toLowerCase();
    var f = $('user-filter').value;
    var list = Store.getUsers().filter(function (u) {
      var st = userStatus(u).key;
      if (f === 'admin' ? u.role !== 'admin' : f !== 'all' && st !== f) return false;
      if (q && [u.fullname, u.email, u.username].join(' ').toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    state.userPage = clampPage(state.userPage, list.length, USER_PAGE);
    var start = (state.userPage - 1) * USER_PAGE;

    $('user-tbody').innerHTML = list.slice(start, start + USER_PAGE).map(function (u) {
      var self = u.username === me.username;
      var st = userStatus(u);
      var tag = st.key === 'disabled' ? '<span class="tag tag--danger">Vô hiệu hóa</span>'
        : st.key === 'locked' ? '<span class="tag tag--warning"><span>Tạm khóa · <span data-until="' + st.until + '">' + formatTime((st.until - Date.now()) / 1000) + '</span></span></span>'
        : '<span class="tag tag--success">Hoạt động</span>';
      var name = escapeHtml(u.username);
      var action = st.key === 'locked'
        ? '<button type="button" class="link-action text-primary" data-action="unlock" data-user="' + name + '">Mở khóa</button>'
        : u.disabled
          ? '<button type="button" class="link-action text-primary" data-action="enable" data-user="' + name + '">Kích hoạt</button>'
          : self ? '<span class="link-action text-muted">—</span>'
          : '<button type="button" class="link-action text-danger" data-action="disable" data-user="' + name + '">Vô hiệu hóa</button>';
      return '<tr>' +
        '<td><div class="user-cell"><span class="avatar avatar--sm">' + escapeHtml(initials(u.fullname || u.username)) + '</span>' +
          '<div><strong>' + escapeHtml(u.fullname || u.username) + (self ? ' <span class="tag tag--primary tag--xs">Bạn</span>' : '') + '</strong>' +
          '<span>' + escapeHtml(u.email) + '</span></div></div></td>' +
        '<td>' + name + '</td>' +
        '<td><div class="select-wrap select-wrap--sm"><select class="input" data-role-user="' + name + '"' + (self ? ' disabled title="Không thể tự đổi vai trò của mình"' : '') + '>' +
          '<option value="admin"' + (u.role === 'admin' ? ' selected' : '') + '>Quản trị viên</option>' +
          '<option value="user"' + (u.role !== 'admin' ? ' selected' : '') + '>Người dùng</option></select>' +
          '<img src="assets/icons/chevron-down-small.svg" width="16" height="16" alt=""></div></td>' +
        '<td class="last" title="' + formatDateTime(u.lastLogin) + '">' + (u.lastLogin ? timeAgo(u.lastLogin) : 'Chưa đăng nhập') + '</td>' +
        '<td>' + tag + '</td>' +
        '<td><div class="row-actions">' + action +
          (self ? '' : '<button type="button" class="icon-btn" data-action="delete" data-user="' + name + '" aria-label="Xóa tài khoản ' + name + '"><img src="assets/icons/trash.svg" width="16" height="16" alt=""></button>') +
        '</div></td>' +
      '</tr>';
    }).join('') || '<tr class="empty"><td colspan="6">Không tìm thấy tài khoản phù hợp.</td></tr>';

    renderPager('user', list.length, state.userPage, USER_PAGE, 'tài khoản', function (p) { state.userPage = p; renderUserTable(); });
  }

  $('user-search').addEventListener('input', function () { state.userPage = 1; renderUserTable(); });
  $('user-filter').addEventListener('change', function () { state.userPage = 1; renderUserTable(); });

  $('user-tbody').addEventListener('change', function (e) {
    var username = e.target.dataset.roleUser;
    if (!username) return;
    Store.setRole(username, e.target.value);
    showToast('Đã đổi vai trò của ' + username + ' thành ' + ROLE_NAMES[e.target.value]);
    renderUserView();
  });

  $('user-tbody').addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var u = btn.dataset.user;
    if (btn.dataset.action === 'unlock') { Store.unlockAccount(u); showToast('Đã mở khóa tài khoản ' + u); }
    if (btn.dataset.action === 'enable') { Store.setDisabled(u, false); showToast('Đã kích hoạt lại ' + u); }
    if (btn.dataset.action === 'disable') {
      if (!await confirmDialog('Vô hiệu hóa tài khoản', 'Tài khoản ' + u + ' sẽ không thể đăng nhập cho tới khi được kích hoạt lại.', 'Vô hiệu hóa')) return;
      Store.setDisabled(u, true);
      showToast('Đã vô hiệu hóa ' + u, 'warning');
    }
    if (btn.dataset.action === 'delete') {
      if (!await confirmDialog('Xóa tài khoản', 'Xóa vĩnh viễn tài khoản ' + u + '? Thao tác này không thể hoàn tác.', 'Xóa tài khoản')) return;
      Store.deleteUser(u);
      showToast('Đã xóa tài khoản ' + u, 'warning');
    }
    renderUserView();
  });

  // =========================================================
  // CÀI ĐẶT
  // =========================================================
  function fillSettings(s) {
    $('set-max').value = s.maxAttempts;
    $('set-lock').value = s.lockMinutes;
    $('set-autoblock').checked = s.autoBlockEnabled;
    $('set-threshold').value = s.autoBlockThreshold;
    $('set-blockmin').value = String(s.autoBlockMinutes);
    $('set-captcha').checked = s.captchaEnabled;
    $('set-strength').value = String(s.minStrength);
    syncDepends();
  }

  function syncDepends() {
    var on = $('set-autoblock').checked;
    document.querySelectorAll('[data-depends="set-autoblock"]').forEach(function (row) {
      row.classList.toggle('is-disabled', !on);
      row.querySelectorAll('input, select').forEach(function (i) { i.disabled = !on; });
    });
  }

  function renderSettingsView() {
    fillSettings(Store.getSettings());
    $('settings-error').hidden = true;
    var u = Store.currentUser();
    var rows = [
      ['Họ và tên', u.fullname],
      ['Tên đăng nhập', u.username],
      ['Email', u.email],
      ['Vai trò', ROLE_NAMES[u.role] || u.role],
      ['Ngày tạo', formatDateTime(u.createdAt)],
      ['Đăng nhập gần nhất', formatDateTime(u.lastLogin)]
    ];
    $('profile').innerHTML = rows.map(function (r) {
      return '<div><dt>' + r[0] + '</dt><dd>' + escapeHtml(r[1] || '—') + '</dd></div>';
    }).join('');
  }

  $('set-autoblock').addEventListener('change', syncDepends);

  $('settings-default').addEventListener('click', function () {
    fillSettings(Store.DEFAULT_SETTINGS);
    showToast('Đã điền giá trị mặc định. Bấm "Lưu thay đổi" để áp dụng.', 'warning');
  });

  $('settings-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('settings-error');
    var checks = [
      ['set-max', 1, 10, 'Số lần sai tối đa phải từ 1 đến 10.'],
      ['set-lock', 1, 1440, 'Thời gian khóa phải từ 1 đến 1440 phút.']
    ];
    if ($('set-autoblock').checked) checks.push(['set-threshold', 3, 100, 'Ngưỡng tự chặn phải từ 3 đến 100 lần.']);
    for (var i = 0; i < checks.length; i++) {
      var input = $(checks[i][0]);
      var v = Number(input.value);
      if (!Number.isInteger(v) || v < checks[i][1] || v > checks[i][2]) {
        err.textContent = checks[i][3];
        err.hidden = false;
        input.classList.add('is-invalid');
        input.focus();
        return;
      }
      input.classList.remove('is-invalid');
    }
    err.hidden = true;
    Store.saveSettings({
      maxAttempts: Number($('set-max').value),
      lockMinutes: Number($('set-lock').value),
      autoBlockEnabled: $('set-autoblock').checked,
      autoBlockThreshold: Number($('set-threshold').value),
      autoBlockMinutes: Number($('set-blockmin').value),
      captchaEnabled: $('set-captcha').checked,
      minStrength: Number($('set-strength').value)
    });
    renderChrome();
    showToast('Đã lưu cài đặt bảo mật');
  });

  $('pw-new').addEventListener('input', function () {
    $('pw-strength').dataset.level = Store.passwordLevel($('pw-new').value);
  });

  $('password-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var err = $('pw-error');
    var oldPw = $('pw-old').value;
    var newPw = $('pw-new').value;
    var min = Store.getSettings().minStrength;
    var fail = function (msg, id) {
      err.textContent = msg;
      err.hidden = false;
      if (id) { $(id).classList.add('is-invalid'); $(id).focus(); }
    };
    ['pw-old', 'pw-new', 'pw-confirm'].forEach(function (id) { $(id).classList.remove('is-invalid'); });

    if (!oldPw) return fail('Vui lòng nhập mật khẩu hiện tại.', 'pw-old');
    if (Store.passwordLevel(newPw) < min) return fail('Mật khẩu mới cần đạt mức "' + STRENGTH_NAMES[min] + '" trở lên.', 'pw-new');
    if (newPw === oldPw) return fail('Mật khẩu mới phải khác mật khẩu hiện tại.', 'pw-new');
    if (newPw !== $('pw-confirm').value) return fail('Mật khẩu xác nhận không khớp.', 'pw-confirm');

    var res = await Store.changePassword(me.username, oldPw, newPw);
    if (!res.ok) return fail(res.error, res.field === 'old' ? 'pw-old' : null);
    err.hidden = true;
    e.target.reset();
    $('pw-strength').dataset.level = 0;
    showToast('Đã cập nhật mật khẩu');
  });

  $('reset-demo').addEventListener('click', async function () {
    var yes = await confirmDialog('Đặt lại dữ liệu demo', 'Xóa toàn bộ nhật ký, danh sách IP, bộ đếm khóa và đưa cài đặt về mặc định. Tài khoản được giữ nguyên.', 'Đặt lại');
    if (!yes) return;
    Store.resetDemo();
    if (!Store.currentUser()) {
      location.href = 'login.html';
      return;
    }
    showToast('Đã đặt lại dữ liệu demo');
    renderAll();
  });

  // =========================================================
  // HỘP THOẠI
  // =========================================================
  var openModal = null;
  var lastTrigger = null;

  function showModal(modal, focusEl, trigger) {
    lastTrigger = trigger || document.activeElement;
    modal.hidden = false;
    openModal = modal;
    document.body.style.overflow = 'hidden';
    (focusEl || modal.querySelector('button, input, select, textarea')).focus();
  }

  function hideModal() {
    if (!openModal) return;
    var modal = openModal;
    openModal = null;
    modal.hidden = true;
    document.body.style.overflow = '';
    if (modal._resolve) { modal._resolve(false); modal._resolve = null; }
    if (lastTrigger && document.body.contains(lastTrigger)) lastTrigger.focus();
  }

  document.querySelectorAll('.modal').forEach(function (modal) {
    modal.querySelectorAll('[data-close-dialog]').forEach(function (b) { b.addEventListener('click', hideModal); });
    modal.addEventListener('click', function (e) { if (e.target === modal) hideModal(); });
  });

  document.addEventListener('keydown', function (e) {
    if (!openModal) return;
    if (e.key === 'Escape') hideModal();
    if (e.key === 'Tab') {
      var f = Array.prototype.filter.call(openModal.querySelectorAll('button, input, select, textarea'), function (x) { return !x.disabled; });
      var first = f[0];
      var last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  // Hộp thoại xác nhận -> Promise<boolean>
  function confirmDialog(title, text, okLabel) {
    var modal = $('confirm-dialog');
    $('confirm-title').textContent = title;
    $('confirm-text').textContent = text;
    $('confirm-ok').textContent = okLabel || 'Đồng ý';
    return new Promise(function (resolve) {
      modal._resolve = resolve;
      $('confirm-ok').onclick = function () {
        modal._resolve = null;
        hideModal();
        resolve(true);
      };
      showModal(modal, $('confirm-ok'));
    });
  }

  // ----- Thêm IP chặn -----
  var blockForm = $('block-form');
  var ipInput = $('block-ip');
  var ipError = $('block-ip-error');

  function isValidIPv4(value) {
    var parts = value.split('.');
    return parts.length === 4 && parts.every(function (p) {
      return /^\d{1,3}$/.test(p) && Number(p) <= 255 && String(Number(p)) === p;
    });
  }

  function openBlockDialog(ip, trigger) {
    blockForm.reset();
    ipInput.value = ip || '';
    ipInput.classList.remove('is-invalid');
    ipError.hidden = true;
    showModal($('block-dialog'), ip ? $('block-reason') : ipInput, trigger);
  }

  $('open-block-dialog').addEventListener('click', function (e) { openBlockDialog('', e.currentTarget); });

  ipInput.addEventListener('input', function () {
    ipInput.classList.remove('is-invalid');
    ipError.hidden = true;
  });

  blockForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var ip = ipInput.value.trim();
    var fail = function (msg) {
      ipError.textContent = msg;
      ipError.hidden = false;
      ipInput.classList.add('is-invalid');
      ipInput.focus();
    };
    if (!isValidIPv4(ip)) return fail(ip ? 'Địa chỉ IP không hợp lệ (ví dụ: 192.168.1.42).' : 'Vui lòng nhập địa chỉ IP.');
    var existing = Store.getIps().find(function (r) { return r.ip === ip; });
    if (existing && existing.status === 'blocked') return fail('Địa chỉ IP này đã bị chặn.');

    var minutes = Number($('block-duration').value);
    Store.blockIp(ip, $('block-reason').value.trim(), minutes);
    hideModal();
    showToast(ip === Store.CLIENT_IP
      ? 'Đã chặn ' + ip + ' (chính máy này) – bạn sẽ không đăng nhập lại được cho tới khi bỏ chặn'
      : 'Đã chặn ' + ip + ' · ' + Store.durationText(minutes), ip === Store.CLIENT_IP ? 'warning' : 'success');
    state.ipPage = 1;
    renderIpView();
  });

  // =========================================================
  // ĐIỀU HƯỚNG & CẬP NHẬT THỜI GIAN THỰC
  // =========================================================
  var RENDER = {
    'tong-quan': renderOverview,
    'quan-ly-ip': renderIpView,
    'nhat-ky': renderLogView,
    'tai-khoan': renderUserView,
    'cai-dat': renderSettingsView
  };

  function route() {
    var view = location.hash.slice(1);
    if (!VIEWS[view]) view = 'tong-quan';
    current = view;
    document.querySelectorAll('.view').forEach(function (v) { v.hidden = v.dataset.view !== view; });
    document.querySelectorAll('[data-nav]').forEach(function (a) {
      var active = a.dataset.nav === view;
      a.classList.toggle('is-active', active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $('breadcrumb-current').textContent = VIEWS[view];
    document.title = VIEWS[view] + ' · SecureGate';
    renderAll();
    window.scrollTo(0, 0);
  }

  function renderAll() {
    renderChrome();
    RENDER[current]();
  }

  window.addEventListener('hashchange', route);

  $('logout-btn').addEventListener('click', function () {
    Store.logout();
    location.href = 'login.html';
  });

  // Dữ liệu đổi ở tab khác (vd. có người đăng nhập sai) -> cập nhật ngay
  Store.onChange(function (key) {
    if (!Store.currentUser()) {
      location.replace('login.html');
      return;
    }
    renderChrome();
    if (current !== 'cai-dat') RENDER[current]();
    else if (key === 'sg.users') renderSettingsView();
  });

  // Mỗi giây: đếm ngược, và vẽ lại khi có khóa / chặn hết hạn
  setInterval(function () {
    if (Store.sweep()) {
      // Dang sua form cai dat thi khong ghi de gia tri nguoi dung dang go
      if (current === 'cai-dat') renderChrome(); else renderAll();
      return;
    }
    document.querySelectorAll('[data-until]').forEach(function (el) {
      var left = (Number(el.dataset.until) - Date.now()) / 1000;
      el.textContent = formatTime(left);
    });
  }, 1000);

  // Vẽ lại biểu đồ khi đổi kích thước cửa sổ
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (current === 'tong-quan') renderOverview();
      if (current === 'quan-ly-ip') renderIpView();
    }, 150);
  });

  route();
})();
