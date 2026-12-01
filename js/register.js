// =========================================================
// Đăng ký — tạo tài khoản qua Store.createUser() (js/store.js).
// Lưu ý cho backend: CAPTCHA thật phải được sinh và kiểm tra
// trên server (ở đây mã nằm trong JS nên bot đọc được). Khi có
// backend, thay generateCaptcha() bằng ảnh lấy từ server và gửi
// mã người dùng nhập lên API đăng ký để server kiểm tra.
// =========================================================

var settings = Store.getSettings();
var CAPTCHA_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
var CAPTCHA_LENGTH = 5;
// Vị trí & góc nghiêng các ký tự theo thiết kế Figma
var SLOTS = [
  { left: 28, top: 8, rotate: 9 },
  { left: 90, top: 0, rotate: -11 },
  { left: 139, top: 8, rotate: 7 },
  { left: 200, top: 2, rotate: -8 },
  { left: 248, top: 8, rotate: 10 }
];
var STRENGTH_NAMES = ['', 'Yếu', 'Trung bình', 'Mạnh'];

var form = document.getElementById('register-form');
var submitBtn = form.querySelector('button[type=submit]');
var charsBox = document.getElementById('captcha-chars');
var refreshBtn = document.getElementById('captcha-refresh');
var captchaInput = document.getElementById('captcha-input');
var captchaHint = document.getElementById('captcha-hint');
var password = document.getElementById('reg-password');
var confirmInput = document.getElementById('reg-confirm');
var strength = document.getElementById('strength');
var formError = document.getElementById('form-error');
var toast = document.getElementById('toast');
var currentCaptcha = '';

if (Store.currentUser()) location.replace('dashboard.html');

// CAPTCHA có thể tắt trong Cài đặt của bảng điều khiển
if (!settings.captchaEnabled) {
  document.getElementById('captcha-block').hidden = true;
  document.getElementById('captcha-code-block').hidden = true;
}

// ---------- CAPTCHA ----------
function generateCaptcha() {
  currentCaptcha = '';
  charsBox.innerHTML = '';
  for (var i = 0; i < CAPTCHA_LENGTH; i++) {
    var ch = CAPTCHA_CHARS[Math.floor(Math.random() * CAPTCHA_CHARS.length)];
    currentCaptcha += ch;
    var slot = SLOTS[i];
    var jitter = Math.round(Math.random() * 6 - 3);
    var span = document.createElement('span');
    span.className = 'captcha__char';
    span.textContent = ch;
    span.style.left = slot.left + 'px';
    span.style.top = slot.top + 'px';
    span.style.color = i % 2 === 0 ? 'var(--primary)' : 'var(--text)';
    span.style.transform = 'rotate(' + (slot.rotate + jitter) + 'deg)';
    charsBox.appendChild(span);
  }
}

refreshBtn.addEventListener('click', function () {
  generateCaptcha();
  captchaInput.value = '';
  setCaptchaError(false);
  refreshBtn.classList.remove('is-spinning');
  void refreshBtn.offsetWidth;
  refreshBtn.classList.add('is-spinning');
});

function setCaptchaError(isError) {
  captchaInput.classList.toggle('is-invalid', isError);
  captchaHint.className = isError ? 'field__error' : 'field__hint';
  captchaHint.textContent = isError
    ? 'Mã xác minh không đúng, vui lòng thử lại'
    : 'Phân biệt chữ hoa và chữ thường.';
}

captchaInput.addEventListener('input', function () {
  if (captchaInput.classList.contains('is-invalid')) setCaptchaError(false);
});

// ---------- Độ mạnh mật khẩu ----------
password.addEventListener('input', function () {
  strength.dataset.level = Store.passwordLevel(password.value);
});

// ---------- Gửi biểu mẫu ----------
function showError(message, input) {
  formError.textContent = message;
  formError.hidden = false;
  if (input) {
    input.classList.add('is-invalid');
    input.focus();
  }
}

form.addEventListener('input', function (e) {
  if (e.target !== captchaInput) e.target.classList.remove('is-invalid');
  formError.hidden = true;
});

form.addEventListener('submit', async function (e) {
  e.preventDefault();
  formError.hidden = true;

  var required = ['fullname', 'email', 'reg-username', 'reg-password', 'reg-confirm'];
  for (var i = 0; i < required.length; i++) {
    var el = document.getElementById(required[i]);
    if (!el.value.trim()) {
      showError('Vui lòng điền đầy đủ thông tin.', el);
      return;
    }
  }

  var email = document.getElementById('email');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
    showError('Địa chỉ email không hợp lệ.', email);
    return;
  }

  if (Store.passwordLevel(password.value) < settings.minStrength) {
    showError('Mật khẩu cần đạt mức "' + STRENGTH_NAMES[settings.minStrength] +
      '" trở lên: ít nhất 8 ký tự, có chữ hoa, chữ thường, số và ký tự đặc biệt.', password);
    return;
  }

  if (password.value !== confirmInput.value) {
    showError('Mật khẩu xác nhận không khớp.', confirmInput);
    return;
  }

  if (settings.captchaEnabled && captchaInput.value !== currentCaptcha) {
    Store.addLog('captcha_failed', { username: document.getElementById('reg-username').value.trim() });
    setCaptchaError(true);
    generateCaptcha();
    captchaInput.value = '';
    captchaInput.focus();
    return;
  }

  submitBtn.disabled = true;
  var newUsername = document.getElementById('reg-username').value.trim();
  var res = await Store.createUser({
    fullname: document.getElementById('fullname').value,
    email: email.value,
    username: newUsername,
    password: password.value
  });

  if (!res.ok) {
    submitBtn.disabled = false;
    var fieldId = res.field === 'email' ? 'email' : 'reg-username';
    showError(res.error, document.getElementById(fieldId));
    generateCaptcha();
    captchaInput.value = '';
    return;
  }

  // Thành công -> thông báo rồi chuyển sang trang đăng nhập
  setCaptchaError(false);
  toast.hidden = false;
  document.getElementById('toast-text').textContent = 'Đăng ký thành công · Đang chuyển tới đăng nhập...';
  setTimeout(function () {
    location.href = 'login.html?u=' + encodeURIComponent(newUsername);
  }, 1800);
});

document.getElementById('toast-close').addEventListener('click', function () {
  toast.hidden = true;
});

generateCaptcha();
