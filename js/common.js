// Tiện ích dùng chung cho các trang SecureGate

// Nút con mắt: hiện / ẩn mật khẩu
document.querySelectorAll('[data-toggle-password]').forEach(function (btn) {
  var input = document.getElementById(btn.dataset.togglePassword);
  btn.addEventListener('click', function () {
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
    btn.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
  });
});

// Số giây -> mm:ss
function formatTime(seconds) {
  var s = Math.max(0, Math.ceil(seconds));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

// Thời điểm (ms) -> HH:mm:ss
function formatClock(ms) {
  return new Date(ms).toLocaleTimeString('vi-VN', { hour12: false });
}

// Thời điểm (ms) -> dd/mm/yyyy HH:mm
function formatDateTime(ms) {
  if (!ms) return '—';
  var d = new Date(ms);
  return d.toLocaleDateString('vi-VN') + ' ' + d.toLocaleTimeString('vi-VN', { hour12: false, hour: '2-digit', minute: '2-digit' });
}

// Thời điểm -> "x phút trước"
function timeAgo(ms) {
  var diff = Math.max(0, Date.now() - ms) / 1000;
  if (diff < 60) return 'vừa xong';
  if (diff < 3600) return Math.floor(diff / 60) + ' phút trước';
  if (diff < 86400) return Math.floor(diff / 3600) + ' giờ trước';
  return Math.floor(diff / 86400) + ' ngày trước';
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// Thông báo nổi góc phải. type: success | danger | warning
function showToast(message, type) {
  var toast = document.getElementById('app-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'app-toast';
    toast.setAttribute('role', 'status');
    toast.innerHTML = '<span class="toast__icon" aria-hidden="true"></span><span class="toast__text"></span>' +
      '<button type="button" aria-label="Đóng thông báo"><span class="toast__close" aria-hidden="true"></span></button>';
    document.body.appendChild(toast);
    toast.querySelector('button').addEventListener('click', function () { toast.hidden = true; });
  }
  toast.className = 'toast toast--' + (type || 'success');
  toast.querySelector('.toast__text').textContent = message;
  toast.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(function () { toast.hidden = true; }, 4000);
}

// Đầu trang công khai: nếu đã đăng nhập thì đổi nút thành "Vào bảng điều khiển"
(function () {
  var actions = document.querySelector('[data-auth-actions]');
  if (!actions || !window.Store) return;
  var user = Store.currentUser();
  if (user) {
    actions.innerHTML = '<a class="btn btn--primary btn--wide" href="dashboard.html">Vào bảng điều khiển</a>';
  }
})();
