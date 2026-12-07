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
  var items = [], byId = {};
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

  /* ───────────── 배경 층: 한 번만 그려 두고 CSS 로 흘린다 ─────────────
   * 배경 별(2겹)과 은하수는 방에 들어올 때(화면 크기가 바뀔 때) 한 번만 그려서 각각 캔버스 그림 한 장으로 만들어 두고,
   * 그 그림을 브라우저의 transform 애니메이션으로 아주 느리게 옮긴다. 자바스크립트가 매 프레임 다시 그리지 않고
   * GPU 가 그림을 밀기만 하므로 부담이 거의 없다. 대신 깜빡임이나 밝기 변화는 없고 흘러가기만 한다.
   * 그림은 '한 바퀴 옮기면 처음과 똑같아지도록' 반복 무늬로 그려서 이음매 없이 계속 이어진다.
   * 층은 하늘 캔버스(별자리) 뒤에 깔린다: 은하수 → 먼 별 → 가까운 별. */
  var STAR_LAYERS = [          // v: 초당 흘러가는 픽셀 / dens: 별 하나당 차지하는 면적(px², 작을수록 빽빽) / s0~s1: 크기(지름 px) / a0~a1: 투명도
    { id: 'far',  v: 2.5, dens: 5500,  s0: 1.4, s1: 2.0, a0: 0.20, a1: 0.40 },
    { id: 'near', v: 5.0, dens: 14000, s0: 2.2, s1: 2.8, a0: 0.30, a1: 0.55 }
  ];
  var TILE_W = 1000;           // 별 무늬가 반복되는 가로 길이(px). 화면이 이보다 좁으면 화면 너비

  /* 은하수: 화면을 비스듬히 가로지르는 아주 연한 빛의 띠. 크고 부드러운 빛덩이들이 띠를 따라 흘러간다.
   *   MW_GAIN: 전체 진하기 (1 이 기본, 0 이면 없음) / MW_SPEED: 띠를 따라 흐르는 속도 (초당 띠 길이의 몇 배. 0.003 이면 약 5분 반에 한 무늬)
   *   MW_COUNT: 한 무늬(화면 대각선 길이)마다 들어가는 빛덩이 수 / MW_SCALE: 그림을 그리는 해상도 (흐릿해서 작게 그려 늘려도 티가 안 난다) */
  var MW_GAIN = 1, MW_SPEED = 0.003, MW_COUNT = 12, MW_SCALE = 0.2;
  var mw = { ang: -0.35, blobs: [] }, hazeSprites = [];
  var layersEl = null, layerNodes = {}, layerAnims = [], layerTimer = 0, layersFor = { w: 0, h: 0, room: '' };

  function makeHaze(h, s, l) {                                // 가장자리가 부드럽게 풀리는 빛덩이 그림 한 장
    var c = document.createElement('canvas'); c.width = c.height = 256;
    var x = c.getContext('2d'), gr = x.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, 'hsla(' + h + ',' + s + '%,' + l + '%,1)');
    gr.addColorStop(0.25, 'hsla(' + h + ',' + s + '%,' + l + '%,.55)');
    gr.addColorStop(0.55, 'hsla(' + h + ',' + s + '%,' + l + '%,.18)');
    gr.addColorStop(1, 'hsla(' + h + ',' + s + '%,' + l + '%,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 256, 256);
    return c;
  }
  function seedMilky() {                                      // 방마다 띠의 기울기와 빛덩이 배치가 다르다
    var r = rng(hash((room ? room.id : 'sky') + '-milky'));
    mw.ang = -0.52 + r() * 0.3;                               // 오른쪽이 올라가는 비스듬한 띠 (약 -30° ~ -13°)
    mw.blobs = [];
    for (var i = 0; i < MW_COUNT; i++) {
      var u = r();
      mw.blobs.push({
        s: r(),                                               // 한 무늬 안에서 띠를 따라 놓인 자리 (0~1)
        off: (r() + r() + r() - 1.5) * 0.1,                   // 띠 가운데에서 옆으로 벗어난 정도 (가운데에 몰린다)
        rad: 0.1 + r() * 0.17,                                // 크기 (화면 대각선 대비)
        k: u < 0.55 ? 0 : u < 0.85 ? 1 : 2,                   // 색: 차가운 흰빛 / 방의 색조 / 따뜻한 빛
        a: 0.03 + r() * 0.05, sx: 1.5 + r() * 0.8             // 진하기, 띠 방향으로 늘어난 정도
      });
    }
  }

  function layerBox(cv, cssW, cssH) {                           // 층 하나의 공통 모양: 하늘 왼쪽 위에 놓이고, 브라우저가 따로 밀 수 있게 분리
    cv.style.cssText = 'position:absolute;left:0;top:0;width:' + cssW + 'px;height:' + cssH + 'px;will-change:transform;';
    return cv;
  }
  function slide(el, from, to, ms) {                          // transform 애니메이션 (그리기 없이 GPU 가 옮긴다). 움직임 줄이기 설정이면 처음 모습 그대로 둔다
    el.style.transform = from;
    if (calm || !el.animate) return;
    layerAnims.push(el.animate([{ transform: from }, { transform: to }], { duration: ms, iterations: Infinity, easing: 'linear' }));
  }

  function buildStarLayer(spec, idx) {
    var tw = Math.min(TILE_W, Math.max(400, W)), sc = W * H > 2400000 ? 0.75 : 1;     // 아주 큰 화면에서는 그림 해상도를 조금 낮춘다
    var cssW = W + tw;                                        // 한 무늬(tw)만큼 밀려도 화면이 비지 않도록
    var cv = document.createElement('canvas'); cv.width = Math.round(cssW * sc); cv.height = Math.round(H * sc);
    layerBox(cv, cssW, H);
    var x = cv.getContext('2d'), r = rng(hash(room.id + '-stars-' + idx)), n = Math.round(tw * H / spec.dens);
    x.scale(sc, sc);
    for (var i = 0; i < n; i++) {
      var sx = r() * tw, sy = r() * H, size = spec.s0 + r() * (spec.s1 - spec.s0), a = spec.a0 + r() * (spec.a1 - spec.a0);
      x.fillStyle = 'rgba(255,255,255,' + a.toFixed(3) + ')';
      for (var k = 0; sx + k * tw < cssW + 4; k++) { x.beginPath(); x.arc(sx + k * tw, sy, size / 2, 0, 6.2832); x.fill(); }    // 무늬를 가로로 이어 붙인다
    }
    slide(cv, 'translate3d(0,0,0)', 'translate3d(' + (-tw) + 'px,0,0)', tw / spec.v * 1000);
    return cv;
  }

  function buildMilky() {
    var L = Math.hypot(W, H), len = 3 * L, th = 0.8 * L;       // 띠를 따라 한 무늬는 L. 무늬가 세 번 이어진 긴 그림을 한 무늬(L)만큼 밀면 이음매 없이 이어진다
    var cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(len * MW_SCALE)); cv.height = Math.max(1, Math.round(th * MW_SCALE));
    layerBox(cv, len, th);
    cv.style.left = '50%'; cv.style.top = '50%';              // 하늘 한가운데에 놓고 띠의 기울기만큼 돌린다
    var x = cv.getContext('2d');
    x.scale(MW_SCALE, MW_SCALE); x.globalCompositeOperation = 'lighter';
    mw.blobs.forEach(function (b) {
      var r = b.rad * L;
      for (var k = 0; k < 4; k++) {                           // 복사본을 한 줄 더 두어야 끝쪽 화면에도 빛이 번져 들어와 이음매가 안 보인다
        x.save();
        x.translate((b.s + k) * L, th / 2 + b.off * L); x.scale(b.sx, 1);
        x.globalAlpha = b.a * MW_GAIN;
        x.drawImage(hazeSprites[b.k], -r, -r, r * 2, r * 2);
        x.restore();
      }
    });
    var pre = 'translate(-50%,-50%) rotate(' + mw.ang + 'rad) ';
    slide(cv, pre + 'translateX(0px)', pre + 'translateX(' + (-L) + 'px)', 1000 / MW_SPEED);
    return cv;
  }

  function applyLevel() {                                     // 기기가 버거울 때 줄이는 것들 (아래 '성능' 참고)
    if (layerNodes.milky) layerNodes.milky.style.display = level >= 1 ? 'none' : '';
    if (layerNodes.near) layerNodes.near.style.display = level >= 2 ? 'none' : '';
  }
  function buildLayers() {                                    // 방에 들어올 때, 화면 크기가 바뀌었을 때
    clearTimeout(layerTimer);
    if (!layersEl || !room || !W || !H) return;
    layersFor = { w: W, h: H, room: room.id };
    layerAnims.forEach(function (a) { a.cancel(); }); layerAnims = [];
    layersEl.textContent = '';
    layerNodes = { milky: buildMilky(), far: buildStarLayer(STAR_LAYERS[0], 0), near: buildStarLayer(STAR_LAYERS[1], 1) };
    layersEl.appendChild(layerNodes.milky); layersEl.appendChild(layerNodes.far); layersEl.appendChild(layerNodes.near);
    applyLevel();
  }
  function scheduleLayers() {                                 // 창 크기를 끄는 동안에는 기다렸다가 멈추면 한 번만 다시 그린다
    clearTimeout(layerTimer);
    layerTimer = setTimeout(function () {
      if (room && (layersFor.w !== W || layersFor.h !== H || layersFor.room !== room.id)) buildLayers();
    }, 250);
  }

  /* ───────────── 성능 ─────────────
   * - 별자리 그리기는 초당 30번으로 제한한다 (주사율이 높은 모니터·배터리에 부담이 적다). 배경은 CSS 가 옮기므로 이와 무관하다.
   * - 화면이 버거운 기기를 알아채서 단계적으로 가볍게 만든다 (한 번 내려가면 다시 올라가지 않는다).
   *     단계 0: 전부 / 1: 은하수 끔 / 2: 가까운 별 층 끔, 해상도 1배 / 3: 초당 20번
   * - 개발용: 주소 끝에 ?fx=0~3 을 붙이면 그 단계로 고정한다 (자동 조절 끔). */
  var FPS_NORMAL = 30, FPS_LOW = 20, DPR_MAX = 1.5;
  var level = 0, fxLocked = false, lastDraw = 0, win = { start: 0, n: 0, slow: 0 };
  (function () { var m = /[?&]fx=([0-3])(&|$)/.exec(location.search); if (m) { level = +m[1]; fxLocked = true; } })();
  function targetFps() { return level >= 3 ? FPS_LOW : FPS_NORMAL; }
  function setLevel(l) {
    if (l === level) return;
    level = l; applyLevel();
    resize();                                                 // 단계 2 부터 해상도를 낮춘다
  }
  function watch(now, dt) {                                   // 그린 간격이 목표보다 한참 길면(= 기기가 못 따라가면) 한 단계 낮춘다
    if (dt > 500) { win.start = now; win.n = win.slow = 0; return; }            // 탭을 떠났다 돌아온 경우 등은 세지 않는다
    if (!win.start) win.start = now;
    win.n++;
    if (dt > 1600 / targetFps()) win.slow++;
    if (now - win.start >= 2500) {
      if (!fxLocked && level < 3 && win.n >= 20 && win.slow / win.n > 0.5) setLevel(level + 1);
      win.start = now; win.n = win.slow = 0;
    }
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
    dpr = Math.min(window.devicePixelRatio || 1, level >= 2 ? 1 : DPR_MAX);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    layout();
    if (layersEl) scheduleLayers();
  }

  /* ───────────── 그리기 ───────────── */
  function frame(now) {
    raf = requestAnimationFrame(frame);
    var dt = now - lastDraw;
    if (dt < 1000 / targetFps() - 4) return;                  // 초당 30번(또는 20번)만 그린다
    lastDraw = now;
    watch(now, dt);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    var i, t = Date.now();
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
    layersEl = document.createElement('div');                 // 배경 층들이 놓일 곳 (별자리 캔버스 바로 뒤)
    layersEl.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;';
    canvas.parentNode.insertBefore(layersEl, canvas);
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
    hazeSprites = [makeHaze(215, 45, 82), makeHaze(hue, 75, 68), makeHaze(38, 55, 78)];
    seedMilky(); buildLayers();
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

  WS.sky = { init: init, setRoom: setRoom, setStars: setStars, noteOn: noteOn, playBegin: playBegin, playEnd: playEnd, flash: flash, setPinned: setPinned, setInsets: setInsets, quality: function () { return { level: level, locked: fxLocked }; }, anchor: anchor };
})(window.WS);
