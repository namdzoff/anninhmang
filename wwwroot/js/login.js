// =========================================================
// Đăng nhập — mọi kiểm tra đi qua Store.login() (js/store.js).
// Khi có backend chỉ cần đổi Store.login sang gọi API.
// =========================================================

var settings = Store.getSettings();
var params = new URLSearchParams(location.search);

var form = document.getElementById('login-form');
var username = document.getElementById('username');
var password = document.getElementById('password');
var remember = document.getElementById('remember');
var submitBtn = document.getElementById('login-submit');
var errorState = document.getElementById('error-state');
var errorMessage = document.getElementById('error-message');
var lockedState = document.getElementById('locked-state');
var lockedMessage = document.getElementById('locked-message');
var attemptsBox = document.getElementById('attempts');
var attemptsDots = document.getElementById('attempts-dots');
var attemptsText = document.getElementById('attempts-text');
var lockout = document.getElementById('lockout');
var lockoutTime = document.getElementById('lockout-time');
var lockoutBar = document.getElementById('lockout-bar');
var cardIcon = document.getElementById('card-icon');
var cardIconImg = document.getElementById('card-icon-img');
var registerLink = document.getElementById('register-link');

var lockUntil = 0;      // thời điểm hết khóa (ms); null = chặn vĩnh viễn
var lockTotal = 1;      // tổng thời gian khóa để vẽ thanh tiến trình
var timer = null;

document.getElementById('policy-note').textContent =
  'Tự động khóa ' + settings.lockMinutes + ' phút sau ' + settings.maxAttempts + ' lần đăng nhập sai.';

// Đã đăng nhập rồi thì vào thẳng bảng điều khiển
if (Store.currentUser()) location.replace('dashboard.html');
if (params.get('u')) username.value = params.get('u');

function renderAttempts(used) {
  attemptsBox.hidden = !used;
  attemptsDots.innerHTML = '';
  for (var i = 0; i < settings.maxAttempts; i++) {
    var dot = document.createElement('span');
    dot.className = 'attempts__dot' + (i < used ? ' is-used' : '');
    attemptsDots.appendChild(dot);
  }
  attemptsText.textContent = 'Đã dùng ' + used + ' / ' + settings.maxAttempts + ' lần thử';
}

function setLockedUI(on, message) {
  lockedState.hidden = !on;
  registerLink.hidden = on;
  submitBtn.disabled = on;
  username.disabled = on;
  password.disabled = on;
  cardIcon.classList.toggle('is-locked', on);
  cardIconImg.src = on ? 'assets/icons/lock-amber.svg' : 'assets/icons/shield-cyan.svg';
  cardIconImg.width = on ? 20 : 24;
  cardIconImg.height = on ? 20 : 24;
  if (message) lockedMessage.textContent = message;
  if (on) {
    errorState.hidden = true;
    password.classList.remove('is-invalid');
  }
}

function tick() {
  if (lockUntil === null) {
    // Chặn vĩnh viễn: không có đồng hồ
    lockout.hidden = true;
    return;
  }
  var remaining = (lockUntil - Date.now()) / 1000;
  if (remaining <= 0) {
    clearInterval(timer);
    timer = null;
    Store.sweep();
    setLockedUI(false);
    lockout.hidden = true;
    renderAttempts(0);
    return;
  }
  lockout.hidden = false;
  lockoutTime.textContent = formatTime(remaining);
  lockoutBar.style.width = Math.min(100, (remaining / lockTotal) * 100) + '%';
}

function startLock(until, totalSeconds, message) {
  lockUntil = until;
  lockTotal = totalSeconds;
  setLockedUI(true, message);
  tick();
  if (!timer && until !== null) timer = setInterval(tick, 1000);
}

function showResult(res) {
  if (res.reason === 'locked') {
    renderAttempts(res.max);
    startLock(res.lockedUntil, settings.lockMinutes * 60,
      'Tài khoản tạm thời bị khóa do đăng nhập sai quá ' + settings.maxAttempts + ' lần');
  } else if (res.reason === 'ip_blocked') {
    attemptsBox.hidden = true;
    startLock(res.until || null, settings.autoBlockMinutes * 60,
      res.until ? 'Địa chỉ IP của bạn đang bị chặn do có dấu hiệu tấn công'
                : 'Địa chỉ IP của bạn đã bị chặn vĩnh viễn. Vui lòng liên hệ quản trị viên.');
  } else if (res.reason === 'rate_limited' || res.reason === 'error') {
    errorMessage.textContent = res.reason === 'rate_limited'
      ? 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít giây.'
      : 'Không kết nối được máy chủ, vui lòng thử lại.';
    errorState.hidden = false;
  } else if (res.reason === 'disabled') {
    errorMessage.textContent = 'Tài khoản này đã bị vô hiệu hóa. Vui lòng liên hệ quản trị viên.';
    errorState.hidden = false;
  } else {
    errorMessage.textContent = 'Sai tên đăng nhập hoặc mật khẩu. Bạn còn ' + res.remaining + ' lần thử.';
    errorState.hidden = false;
    password.classList.add('is-invalid');
    renderAttempts(res.used);
  }
}

form.addEventListener('submit', async function (e) {
  e.preventDefault();
  if (submitBtn.disabled) return;

  if (!username.value.trim() || !password.value) {
    errorMessage.textContent = 'Vui lòng nhập tên đăng nhập và mật khẩu.';
    errorState.hidden = false;
    username.classList.toggle('is-invalid', !username.value.trim());
    password.classList.toggle('is-invalid', !password.value);
    return;
  }

  submitBtn.disabled = true;
  var res = await Store.login(username.value, password.value, remember.checked);
  submitBtn.disabled = false;

  if (res.ok) {
    var next = params.get('next');
    location.href = next && /^[a-z-]+\.html(#[a-z-]*)?$/.test(next) ? next : 'dashboard.html';
    return;
  }
  password.value = '';
  showResult(res);
});

[username, password].forEach(function (input) {
  input.addEventListener('input', function () {
    input.classList.remove('is-invalid');
  });
});

// Khi mở trang: kiểm tra xem IP hiện tại có đang bị khóa / chặn không
(function checkOnLoad() {
  Store.sweep();
  var rec = Store.getIps().find(function (r) { return r.ip === Store.CLIENT_IP; });
  if (!rec || rec.status === 'normal') return;
  if (rec.status === 'blocked') {
    showResult({ reason: 'ip_blocked', until: rec.until });
  } else if (rec.status === 'locked') {
    showResult({ reason: 'locked', lockedUntil: rec.until, max: settings.maxAttempts });
  }
})();
