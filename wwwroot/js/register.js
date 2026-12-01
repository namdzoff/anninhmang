// =========================================================
// Dang ky - tao tai khoan qua Store.createUser() (js/store.js).
// CAPTCHA do server sinh (GET /api/captcha) va tu kiem tra khi
// POST /api/register; client chi hien anh va gui captchaId + ma nhap.
// =========================================================

var settings = Store.getSettings();
var STRENGTH_NAMES = ['', 'Yếu', 'Trung bình', 'Mạnh'];

var form = document.getElementById('register-form');
var submitBtn = form.querySelector('button[type=submit]');
var captchaImg = document.getElementById('captcha-img');
var refreshBtn = document.getElementById('captcha-refresh');
var captchaInput = document.getElementById('captcha-input');
var captchaHint = document.getElementById('captcha-hint');
var password = document.getElementById('reg-password');
var confirmInput = document.getElementById('reg-confirm');
var strength = document.getElementById('strength');
var formError = document.getElementById('form-error');
var toast = document.getElementById('toast');
var captchaId = '';

if (Store.currentUser()) location.replace('dashboard.html');

// CAPTCHA có thể tắt trong Cài đặt của bảng điều khiển
if (!settings.captchaEnabled) {
  document.getElementById('captcha-block').hidden = true;
  document.getElementById('captcha-code-block').hidden = true;
}

// ---------- CAPTCHA ----------
async function generateCaptcha() {
  var data = await Store.getCaptcha();
  if (data) {
    captchaId = data.captchaId;
    captchaImg.src = data.image;
  } else {
    captchaId = '';
    captchaImg.removeAttribute('src');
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

  submitBtn.disabled = true;
  var newUsername = document.getElementById('reg-username').value.trim();
  var res = await Store.createUser({
    fullname: document.getElementById('fullname').value,
    email: email.value,
    username: newUsername,
    password: password.value,
    captchaId: captchaId,
    captchaInput: captchaInput.value
  });

  if (!res.ok) {
    submitBtn.disabled = false;
    generateCaptcha();
    captchaInput.value = '';
    if (res.field === 'captcha') {
      setCaptchaError(true);
      captchaInput.focus();
      return;
    }
    var fields = { email: 'email', password: 'reg-password', fullname: 'fullname', username: 'reg-username' };
    showError(res.error, fields[res.field] ? document.getElementById(fields[res.field]) : null);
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
