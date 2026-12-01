// =========================================================
// Biểu đồ SVG nhỏ gọn cho bảng điều khiển (không cần thư viện)
//   Charts.line(el, { labels, values, unit })
//   Charts.stacked(el, { labels, series: [{ name, color, values }] })
// labels[i] là nhãn khung giờ của cột / điểm thứ i.
// =========================================================
var Charts = (function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var M = { top: 10, right: 10, bottom: 26, left: 32 };

  function svgEl(tag, attrs, parent) {
    var node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(node);
    return node;
  }

  // Trục y "tròn số": 4 vạch chia đều
  function niceMax(value) {
    var steps = [1, 2, 3, 5, 10, 15, 20, 25, 50, 100, 200, 250, 500, 1000];
    for (var i = 0; i < steps.length; i++) {
      if (steps[i] * 4 >= value) return steps[i] * 4;
    }
    return Math.ceil(value / 4000) * 4000;
  }

  function frame(container) {
    container.innerHTML = '';
    var w = container.clientWidth || 600;
    var h = container.clientHeight || 170;
    var svg = svgEl('svg', { width: w, height: h, viewBox: '0 0 ' + w + ' ' + h, class: 'chart-svg' }, container);
    var tip = document.createElement('div');
    tip.className = 'chart-tooltip';
    tip.hidden = true;
    container.appendChild(tip);
    return {
      svg: svg, tip: tip, w: w, h: h,
      pw: w - M.left - M.right,
      ph: h - M.top - M.bottom
    };
  }

  function drawGrid(f, max) {
    for (var i = 0; i <= 4; i++) {
      var v = (max / 4) * i;
      var y = M.top + f.ph - (v / max) * f.ph;
      svgEl('line', { x1: M.left, x2: M.left + f.pw, y1: y, y2: y, class: 'chart-grid' }, f.svg);
      var t = svgEl('text', { x: M.left - 8, y: y + 3, 'text-anchor': 'end', class: 'chart-axis' }, f.svg);
      t.textContent = Math.round(v);
    }
  }

  function drawXLabels(f, labels, xOf) {
    var n = labels.length;
    [0, Math.round(n / 4), Math.round(n / 2), Math.round((3 * n) / 4), n - 1].forEach(function (i, k, arr) {
      var anchor = k === 0 ? 'start' : k === arr.length - 1 ? 'end' : 'middle';
      var t = svgEl('text', { x: xOf(i), y: f.h - 6, 'text-anchor': anchor, class: 'chart-axis' }, f.svg);
      t.textContent = labels[i];
    });
  }

  function placeTip(f, container, html, x, y) {
    f.tip.innerHTML = html;
    f.tip.hidden = false;
    var tw = f.tip.offsetWidth;
    var th = f.tip.offsetHeight;
    var left = x + 14;
    if (left + tw > f.w) left = x - tw - 14;
    var top = Math.max(0, Math.min(y - th / 2, f.h - th));
    f.tip.style.left = left + 'px';
    f.tip.style.top = top + 'px';
  }

  // ---------- Biểu đồ đường (1 chuỗi) ----------
  function line(container, data) {
    var f = frame(container);
    var values = data.values;
    var n = values.length;
    var max = niceMax(Math.max.apply(null, values.concat([1])));
    var xOf = function (i) { return M.left + (n === 1 ? f.pw / 2 : (i * f.pw) / (n - 1)); };
    var yOf = function (v) { return M.top + f.ph - (v / max) * f.ph; };

    drawGrid(f, max);

    var pts = values.map(function (v, i) { return xOf(i) + ',' + yOf(v); });
    var base = M.top + f.ph;
    svgEl('path', {
      d: 'M' + xOf(0) + ',' + base + ' L' + pts.join(' L') + ' L' + xOf(n - 1) + ',' + base + ' Z',
      class: 'chart-area'
    }, f.svg);
    svgEl('polyline', { points: pts.join(' '), class: 'chart-line' }, f.svg);

    drawXLabels(f, data.labels, xOf);

    // Lớp hover: đường dọc + điểm + chú thích
    var cross = svgEl('line', { y1: M.top, y2: base, class: 'chart-cross', visibility: 'hidden' }, f.svg);
    var dot = svgEl('circle', { r: 4.5, class: 'chart-dot', visibility: 'hidden' }, f.svg);
    var hit = svgEl('rect', { x: M.left, y: M.top, width: f.pw, height: f.ph, fill: 'transparent' }, f.svg);

    hit.addEventListener('mousemove', function (e) {
      var rect = f.svg.getBoundingClientRect();
      var x = e.clientX - rect.left;
      var i = Math.max(0, Math.min(n - 1, Math.round(((x - M.left) / f.pw) * (n - 1))));
      cross.setAttribute('x1', xOf(i));
      cross.setAttribute('x2', xOf(i));
      cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', xOf(i));
      dot.setAttribute('cy', yOf(values[i]));
      dot.setAttribute('visibility', 'visible');
      placeTip(f, container,
        '<span class="chart-tooltip__label">' + data.labels[i] + (data.ranges ? ' – ' + data.ranges[i] : '') + '</span>' +
        '<strong>' + values[i] + '</strong> ' + (data.unit || ''),
        xOf(i), yOf(values[i]));
    });
    hit.addEventListener('mouseleave', function () {
      cross.setAttribute('visibility', 'hidden');
      dot.setAttribute('visibility', 'hidden');
      f.tip.hidden = true;
    });
  }

  // Hình chữ nhật bo góc trên (đầu dữ liệu), đáy vuông bám trục
  function topRoundedRect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h);
    return 'M' + x + ',' + (y + h) +
      ' L' + x + ',' + (y + r) +
      ' Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
      ' L' + (x + w - r) + ',' + y +
      ' Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) +
      ' L' + (x + w) + ',' + (y + h) + ' Z';
  }

  // ---------- Biểu đồ cột chồng ----------
  function stacked(container, data) {
    var f = frame(container);
    var n = data.labels.length;
    var totals = data.labels.map(function (_, i) {
      return data.series.reduce(function (s, ser) { return s + ser.values[i]; }, 0);
    });
    var max = niceMax(Math.max.apply(null, totals.concat([1])));
    var slot = f.pw / n;
    var bw = Math.max(4, Math.min(18, slot * 0.62));
    var GAP = 2;
    var xOf = function (i) { return M.left + slot * i + slot / 2; };
    var hOf = function (v) { return (v / max) * f.ph; };
    var base = M.top + f.ph;

    drawGrid(f, max);
    var groups = [];

    data.labels.forEach(function (_, i) {
      var g = svgEl('g', { class: 'chart-bar' }, f.svg);
      groups.push(g);
      var y = base;
      var visible = data.series.filter(function (s) { return s.values[i] > 0; });
      visible.forEach(function (ser, k) {
        var h = hOf(ser.values[i]);
        var isTop = k === visible.length - 1;
        var gap = k > 0 ? GAP : 0;
        var segH = Math.max(1, h - gap);
        y -= h;
        if (isTop) {
          svgEl('path', { d: topRoundedRect(xOf(i) - bw / 2, y, bw, segH, 4), fill: ser.color }, g);
        } else {
          svgEl('rect', { x: xOf(i) - bw / 2, y: y + gap, width: bw, height: segH, fill: ser.color }, g);
        }
      });
    });

    drawXLabels(f, data.labels, xOf);

    // Vùng hover rộng hơn cột
    data.labels.forEach(function (label, i) {
      var hit = svgEl('rect', { x: M.left + slot * i, y: M.top, width: slot, height: f.ph, fill: 'transparent' }, f.svg);
      hit.addEventListener('mouseenter', function () {
        groups.forEach(function (g, k) { g.classList.toggle('is-dim', k !== i); });
        var rows = data.series.map(function (s) {
          return '<span class="chart-tooltip__row"><i style="background:' + s.color + '"></i>' + s.name +
            '<strong>' + s.values[i] + '</strong></span>';
        }).join('');
        placeTip(f, container,
          '<span class="chart-tooltip__label">' + label + (data.ranges ? ' – ' + data.ranges[i] : '') + '</span>' + rows,
          xOf(i), base - hOf(totals[i]));
      });
    });
    f.svg.addEventListener('mouseleave', function () {
      groups.forEach(function (g) { g.classList.remove('is-dim'); });
      f.tip.hidden = true;
    });
  }

  return { line: line, stacked: stacked };
})();
