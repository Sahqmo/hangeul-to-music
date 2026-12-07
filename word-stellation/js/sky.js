/* 하늘: 별자리를 캔버스에 그린다.
 *
 * 단어 하나 = 별자리 하나. 멜로디의 음 하나가 별 하나이고, 가로는 시간(박), 세로는 음높이(도레미솔라)다.
 * 그래서 멜로디의 윤곽이 그대로 별자리 모양이 된다. 같은 단어는 항상 같은 모양이다 (작은 흔들림도 단어로 정한다).
 *   - 새로 새긴 별은 번쩍이며 나타난다.
 *   - 사라질 때가 가까울수록 흐려진다 (수명 1일).
 *   - 같은 단어를 또 새기면 별이 더 커지고 밝아진다.
 *   - 내가 새긴 별은 따뜻한 노란빛, 남의 별은 방의 색조.
 *   - 재생 중인 음은 차례로 켜지고, 이어진 선이 따라 밝아진다.
 */
(function (WS) {
  'use strict';

  var STEP = 26, DY = 13;                                     // 한 박의 가로 간격, 음 한 칸의 세로 간격 (px)
  var HIT = 16;                                               // 마우스가 별(선)에 이만큼 가까우면 가리킨 것으로 본다

  var canvas, g, W = 0, H = 0, dpr = 1, room = null, raf = 0;
  var items = [], byId = {}, bg = [];
  var hoverId = null, pinnedId = null, cb = {};
  var spriteCool = null, spriteWarm = null, hue = 215, scale = 1;
  var inset = { top: 0, bottom: 0 };                          // 화면 위·아래에 떠 있는 것들(방 이름, 입력창)에 가리지 않도록 별을 두지 않는 띠 (px)
  var calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function hash(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var a = seed; return function () { a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  /* 음 → 점 좌표 (별자리의 중심이 (0,0)) */
  function shape(star) {
    var r = rng(hash(star.word)), pts = [], at = 0;
    star.notes.forEach(function (n) {
      pts.push({ x: at * STEP + (r() - 0.5) * 7, y: -n.d * DY + (r() - 0.5) * 9 });
      at += n.l;
    });
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    pts.forEach(function (p) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
    var mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
    pts.forEach(function (p) { p.x -= mx; p.y -= my; });
    return { pts: pts, hw: (maxX - minX) / 2 + 10, hh: (maxY - minY) / 2 + 10 };
  }

  function makeSprite(h, s, l) {                              // 부드러운 빛번짐 (한 번 그려 두고 계속 찍는다)
    var c = document.createElement('canvas'); c.width = c.height = 64;
    var x = c.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'hsla(' + h + ',' + s + '%,96%,1)');
    gr.addColorStop(0.18, 'hsla(' + h + ',' + s + '%,' + l + '%,.55)');
    gr.addColorStop(1, 'hsla(' + h + ',' + s + '%,' + l + '%,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    return c;
  }

  function seedBackground() {                                 // 방마다 같은 배경 별 (방 이름으로 정한다)
    var r = rng(hash(room ? room.id : 'sky'));
    bg = [];
    for (var i = 0; i < 150; i++) bg.push({ x: r(), y: r(), s: r() < 0.12 ? 1.6 : 1, ph: r() * 6.28, sp: 0.0006 + r() * 0.0016, a: 0.25 + r() * 0.35 });
  }

  function layout() {
    scale = clamp(W / 1100, 0.7, 1.15);
    var top = inset.top, usable = Math.max(1, H - inset.top - inset.bottom);     // 별의 y(0~1)는 이 '쓸 수 있는 띠' 안의 비율
    items.forEach(function (it) {
      var hw = it.hw * scale, hh = it.hh * scale;
      var lo = top + hh + 6, hi = Math.max(lo, H - inset.bottom - hh - 6);
      it.cx = clamp(it.star.x * W, hw + 14, Math.max(hw + 14, W - hw - 14));
      it.cy = clamp(top + it.star.y * usable, lo, hi);
    });
  }

  function resize() {
    var rect = canvas.parentNode.getBoundingClientRect();
    W = Math.max(1, Math.round(rect.width)); H = Math.max(1, Math.round(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    layout();
  }

  /* ───────────── 그리기 ───────────── */
  function frame(now) {
    raf = requestAnimationFrame(frame);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    var i, t = Date.now();

    for (i = 0; i < bg.length; i++) {                         // 배경 별: 천천히 깜빡인다
      var b = bg[i], tw = calm ? 0.5 : 0.5 + 0.5 * Math.sin(now * b.sp + b.ph);
      g.fillStyle = 'hsla(' + hue + ',60%,92%,' + (b.a * (0.45 + 0.55 * tw)).toFixed(3) + ')';
      g.fillRect(Math.round(b.x * W), Math.round(b.y * H), b.s, b.s);
    }

    g.globalCompositeOperation = 'lighter';
    for (i = 0; i < items.length; i++) drawItem(items[i], now, t);
  }

  function litOf(it, i, now) {                                // 음 i 가 울린 뒤 얼마나 남아 빛나는지 (0~1)
    var at = it.litAt[i];
    return at == null || now < at ? 0 : Math.exp(-(now - at) / 900);
  }

  function drawItem(it, now, t) {
    var appear = calm ? (now >= it.appearAt ? 1 : 0) : clamp((now - it.appearAt) / 1400, 0, 1);
    if (appear <= 0) return;
    var star = it.star, mine = star.by === WS.store.me();
    var life = clamp((star.expires - t) / WS.CONFIG.TTL_MS, 0, 1);
    var ease = 1 - Math.pow(1 - appear, 3);
    var base = (0.3 + 0.7 * Math.pow(life, 0.6)) * ease;      // 사라질 때가 가까울수록 흐리게
    var active = hoverId === star.id || pinnedId === star.id ? 1 : 0;
    var playing = now < it.playUntil ? 1 : 0;
    var h = mine ? 40 : hue, sat = mine ? 95 : 85, light = mine ? 72 : 80;
    var sprite = mine ? spriteWarm : spriteCool;
    var br = 1 + (star.bright - 1) * 0.16;                    // 밝기: 같은 단어를 또 새길수록 커진다
    var pts = it.pts, cx = it.cx, cy = it.cy, i, p, q, lit;

    if (it.fresh && appear < 1) {                             // 새로 새겨질 때 퍼지는 고리
      g.strokeStyle = 'hsla(' + h + ',' + sat + '%,' + light + '%,' + ((1 - appear) * 0.55).toFixed(3) + ')';
      g.lineWidth = 1.5; g.beginPath();
      g.arc(cx, cy, 10 + ease * Math.max(it.hw, it.hh) * scale * 1.5, 0, 6.2832); g.stroke();
    }

    for (i = 1; i < pts.length; i++) {                        // 선
      lit = litOf(it, i, now);
      p = pts[i - 1]; q = pts[i];
      g.strokeStyle = 'hsla(' + h + ',' + sat + '%,' + light + '%,' + (base * (0.26 + 0.6 * lit + 0.3 * active + 0.1 * playing)).toFixed(3) + ')';
      g.lineWidth = 1 + lit * 0.9;
      g.beginPath(); g.moveTo(cx + p.x * scale, cy + p.y * scale); g.lineTo(cx + q.x * scale, cy + q.y * scale); g.stroke();
    }
    for (i = 0; i < pts.length; i++) {                        // 별
      lit = litOf(it, i, now);
      p = pts[i];
      var x = cx + p.x * scale, y = cy + p.y * scale;
      var r = 2.3 * br * (1 + lit * 0.55) * (0.7 + 0.3 * scale);
      var tw = calm ? 0 : 0.12 * Math.sin(now * 0.0017 + i * 1.7 + it.ph);
      var gs = r * (7 + lit * 7 + active * 3) * (1 + tw);
      g.globalAlpha = clamp(base * (0.55 + 0.45 * lit + 0.25 * active), 0, 1);
      g.drawImage(sprite, x - gs, y - gs, gs * 2, gs * 2);
      g.globalAlpha = clamp(base * (0.9 + 0.1 * lit), 0, 1);
      g.fillStyle = 'hsl(' + h + ',' + sat + '%,' + (light + 14) + '%)';
      g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
    }
    g.globalAlpha = 1;
  }

  /* ───────────── 마우스 ───────────── */
  function distToSeg(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, u = l2 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
    var ex = ax + u * dx - px, ey = ay + u * dy - py;
    return Math.sqrt(ex * ex + ey * ey);
  }
  function hitTest(px, py) {                                  // 가장 가까운 별자리 (노드나 선이 HIT 안에 있어야 한다)
    var best = null, bd = HIT, now = performance.now();
    items.forEach(function (it) {
      if (now < it.appearAt + 300) return;
      var pts = it.pts, i, d;
      for (i = 0; i < pts.length; i++) {
        var x = it.cx + pts[i].x * scale, y = it.cy + pts[i].y * scale;
        d = Math.sqrt((x - px) * (x - px) + (y - py) * (y - py));
        if (d < bd) { bd = d; best = it; }
        if (i) {
          var a = pts[i - 1];
          d = distToSeg(px, py, it.cx + a.x * scale, it.cy + a.y * scale, x, y) + 4;     // 선은 노드보다 살짝 불리하게
          if (d < bd) { bd = d; best = it; }
        }
      }
    });
    return best;
  }
  function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  function onMove(e) {
    if (e.pointerType === 'touch') return;
    var p = pos(e), it = hitTest(p.x, p.y), id = it ? it.star.id : null;
    canvas.style.cursor = it ? 'pointer' : 'default';
    if (id !== hoverId) { hoverId = id; if (cb.onHover) cb.onHover(it ? it.star : null); }
  }
  function onLeave() { if (hoverId) { hoverId = null; if (cb.onHover) cb.onHover(null); } }
  function onClick(e) {
    var p = pos(e), it = hitTest(p.x, p.y);
    if (cb.onSelect) cb.onSelect(it ? it.star : null);
  }

  /* ───────────── 바깥에서 쓰는 것 ───────────── */
  function init(el, callbacks) {
    canvas = el; g = canvas.getContext('2d'); cb = callbacks || {};
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('click', onClick);
    if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas.parentNode);
    window.addEventListener('resize', resize);
    resize();
    raf = requestAnimationFrame(frame);
  }

  function setRoom(r) {
    room = r; hue = r.hue;
    spriteCool = makeSprite(hue, 85, 70);
    spriteWarm = makeSprite(40, 95, 62);
    items = []; byId = {}; hoverId = null; pinnedId = null;
    seedBackground();
  }

  /* 별 목록을 맞춘다. 이미 있는 별은 그대로 두어 애니메이션이 이어지고, 새 별만 나타난다.
   * opts.initial: 방에 처음 들어왔을 때 (별들이 차례로 떠오른다. 아니면 새로 생긴 별만 번쩍인다) */
  function setStars(list, opts) {
    var now = performance.now(), seen = {}, initial = !!(opts && opts.initial);
    list.forEach(function (s, i) {
      seen[s.id] = true;
      var it = byId[s.id];
      if (it) { it.star = s; return; }
      var sh = shape(s);
      it = { star: s, pts: sh.pts, hw: sh.hw, hh: sh.hh, cx: 0, cy: 0, litAt: [], playUntil: 0, ph: (hash(s.id) % 628) / 100,
             appearAt: now + (initial ? Math.min(i * 40, 1600) : 0), fresh: !initial };
      byId[s.id] = it; items.push(it);
    });
    items = items.filter(function (it) { if (seen[it.star.id]) return true; delete byId[it.star.id]; return false; });
    if (hoverId && !byId[hoverId]) { hoverId = null; if (cb.onHover) cb.onHover(null); }
    if (pinnedId && !byId[pinnedId]) pinnedId = null;
    layout();
  }

  function noteOn(id, i) { var it = byId[id]; if (it) it.litAt[i] = performance.now(); }
  function playBegin(id, ms) { var it = byId[id]; if (it) { it.playUntil = performance.now() + ms; it.litAt = []; } }
  function playEnd(id) { var it = byId[id]; if (it) it.playUntil = 0; }
  function flash(id) {                                        // 같은 단어를 또 새겼을 때: 음들이 차례로 한 번 반짝
    var it = byId[id]; if (!it) return;
    var now = performance.now();
    it.pts.forEach(function (p, i) { it.litAt[i] = now + i * 70; });
  }
  function setPinned(id) { pinnedId = id; }
  function setInsets(top, bottom) { inset.top = top; inset.bottom = bottom; layout(); }
  function anchor(id) {                                       // 말풍선을 붙일 위치 (캔버스 안 좌표)
    var it = byId[id]; if (!it) return null;
    return { x: it.cx, top: it.cy - it.hh * scale, bottom: it.cy + it.hh * scale, w: W, h: H };
  }

  WS.sky = { init: init, setRoom: setRoom, setStars: setStars, noteOn: noteOn, playBegin: playBegin, playEnd: playEnd, flash: flash, setPinned: setPinned, setInsets: setInsets, anchor: anchor };
})(window.WS);
