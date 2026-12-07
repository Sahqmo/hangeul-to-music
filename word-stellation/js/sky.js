/* 하늘: 별자리를 캔버스에 그린다.
 *
 * 단어 하나 = 별자리 하나. 멜로디의 음 하나가 별 하나이고, 가로는 시간(박), 세로는 음높이(도레미솔라)다.
 * 그래서 멜로디의 윤곽이 그대로 별자리 모양이 된다. 다만 선의 길이와 높낮이의 폭은 별을 새긴 시각(star.born)을 씨앗으로 별마다 달라진다
 * (같은 별은 다시 열어도, 누가 봐도 같은 모양. 같은 단어라도 새긴 때가 다르면 다른 모양).
 *   - 새로 새긴 별은 번쩍이며 나타난다.
 *   - 사라질 때가 가까울수록 흐려진다 (수명 1일).
 *   - 같은 단어를 또 새기면 별이 더 커지고 밝아진다.
 *   - 내가 새긴 별은 따뜻한 노란빛, 남의 별은 방의 색조.
 *   - 재생 중인 음은 차례로 켜지고, 이어진 선이 따라 밝아진다.
 *   - 카메라: 휠로 확대·축소(마우스 자리 기준), 끌어서 이동, 터치는 두 손가락으로 확대·축소. focus(id) 가 그 별자리로 카메라를 옮긴다.
 *     하늘은 가로 WORLD_X(기본 3) × 세로 WORLD_Y(기본 5) 화면 크기의 '도넛'이다: 오른쪽 끝을 넘으면 왼쪽 끝으로, 아래 끝을 넘으면 위 끝으로 이어진다.
 *     별의 위치(star.x, star.y)는 세계 좌표 0~WORLD_X, 0~WORLD_Y 이고(처음 화면 한 장이 0~1), 가장자리의 별은 반대편에도 이어서 그려진다.
 *     새 별은 지금 보이는 범위 안에만 놓이도록 viewRect() 가 그 범위를 세계 좌표로 알려 준다.
 *   - 뒷배경은 카메라가 움직인 거리의 아주 일부만 따라 움직인다(시차). 멀수록 덜 움직인다.
 */
(function (WS) {
  'use strict';

  var STEP = 26, DY = 13;                                     // 한 박의 가로 간격, 음 한 칸의 세로 간격 (px) — 기본값. 별마다 아래 배율이 곱해진다
  var STEP_MUL = [0.9, 1.7];                                  // 별자리 하나의 가로 간격 배율 범위 (별마다 하나 뽑는다)
  var SEG_MUL  = [0.75, 1.25];                                // 선 하나하나의 길이 배율 범위 (선마다 뽑는다)
  var DY_MUL   = [0.9, 2.0];                                  // 세로(음높이) 폭 배율 범위
  var MAX_HW = 7 * STEP * STEP_MUL[1] * SEG_MUL[1] / 2 + 10 + 4 * STEP_MUL[1];      // 가장 큰 별자리의 절반 크기 (새 별을 놓을 때 가장자리에서 띄우는 거리)
  var MAX_HH = 4 * DY * DY_MUL[1] / 2 + 10 + 5 * DY_MUL[1];
  var HIT = 16;                                               // 마우스가 별(선)에 이만큼 가까우면 가리킨 것으로 본다

  var canvas, g, W = 0, H = 0, dpr = 1, room = null, raf = 0;
  var items = [], byId = {};
  var hoverId = null, pinnedId = null, cb = {};
  var spriteCool = null, spriteWarm = null, hue = 215, scale = 1;
  var WX = (WS.CONFIG && WS.CONFIG.WORLD_X) || 3, WY = (WS.CONFIG && WS.CONFIG.WORLD_Y) || 5;     // 하늘의 크기 (가로 × 세로 몇 화면. 가장자리는 반대편과 이어진다)
  var ZMAX = (WS.CONFIG && WS.CONFIG.ZOOM_MAX) || 3.2;        // 확대·축소 한계 (config.js 의 ZOOM_MIN / ZOOM_MAX)
  function dupFree() { return Math.max(1 / WX, H / (WY * Math.max(1, H - inset.bottom - inset.top))); }   // 이보다 멀리 보면 한 화면에 같은 별이 두 번 보일 수 있는 경계
  function zmin() { return Math.max((WS.CONFIG && WS.CONFIG.ZOOM_MIN) || 0.5, dupFree()); }
  var cam = { z: 1, x: 0, y: 0 }, camAnim = null;             // 화면 좌표 = 기본 좌표 × z + (x, y)  (기본 좌표: 세계 좌표 × 하늘 크기). x, y 는 감기지 않고 계속 이어서 늘어난다
  var ptrs = {}, nptr = 0, pinch = null, panning = false, dragged = false, lastMouse = null;
  var inset = { top: 0, bottom: 0 };                          // 화면 위·아래에 떠 있는 것들(방 이름, 입력창)에 가리지 않도록 별을 두지 않는 띠 (px)
  var calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function hash(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var a = seed; return function () { a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  /* 음 → 점 좌표 (별자리의 중심이 (0,0)) */
  function shape(star) {
    var r = rng(hash('t' + (star.born || 0) + ':' + star.id)), pts = [], x = 0, prev = 0;     // 씨앗: 별을 새긴 시각 (같은 순간에 새긴 별끼리 똑같아지지 않도록 별 번호도 섞는다. 번호에도 시각이 들어 있다)
    var sm = STEP_MUL[0] + r() * (STEP_MUL[1] - STEP_MUL[0]), dm = DY_MUL[0] + r() * (DY_MUL[1] - DY_MUL[0]);
    star.notes.forEach(function (n, i) {
      if (i) x += prev * STEP * sm * (SEG_MUL[0] + r() * (SEG_MUL[1] - SEG_MUL[0]));
      pts.push({ x: x + (r() - 0.5) * 7 * sm, y: -n.d * DY * dm + (r() - 0.5) * 9 * dm });
      prev = n.l;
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
  var TILE_W = 1000, TILE_H = 600;   // 별 무늬가 반복되는 가로·세로 길이(px). 화면이 이보다 좁으면 화면 크기
  var PAR = { far: 0.04, near: 0.09, milky: 0.02 };   // 시차: 별자리가 움직인 거리의 이만큼만 뒷배경이 따라 움직인다 (멀수록 작게)

  /* 은하수: 화면을 비스듬히 가로지르는 아주 연한 빛의 띠. 크고 부드러운 빛덩이들이 띠를 따라 흘러간다.
   *   MW_GAIN: 전체 진하기 (1 이 기본, 0 이면 없음) / MW_SPEED: 띠를 따라 흐르는 속도 (초당 띠 길이의 몇 배. 0.003 이면 약 5분 반에 한 무늬)
   *   MW_COUNT: 한 무늬(화면 대각선 길이)마다 들어가는 빛덩이 수 / MW_SCALE: 그림을 그리는 해상도 (흐릿해서 작게 그려 늘려도 티가 안 난다) */
  var MW_GAIN = 1, MW_SPEED = 0.003, MW_COUNT = 12, MW_SCALE = 0.2;
  var mw = { ang: -0.35, blobs: [] }, hazeSprites = [];
  var glyphEl = null, layersEl = null, layerNodes = {}, layerMeta = {}, layerAnims = [], layerTimer = 0, layersFor = { w: 0, h: 0, room: '' };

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

  function layerWrap(cv) {                                    // 층을 감싸는 상자: 시차(카메라를 따라 조금 움직임)는 이 상자가 맡고, 흘러가는 애니메이션은 그림이 맡는다
    var w = document.createElement('div');
    w.style.cssText = 'position:absolute;inset:0;will-change:transform;';
    w.appendChild(cv);
    return w;
  }
  function buildStarLayer(spec, idx) {
    var tw = Math.min(TILE_W, Math.max(400, W)), th = Math.min(TILE_H, Math.max(300, H)), sc = W * H > 1500000 ? 0.75 : 1;     // 큰 화면에서는 그림 해상도를 조금 낮춘다
    var cssW = W + 2 * tw, cssH = H + th;                     // 흘러가는 만큼(tw) + 시차로 밀리는 만큼(tw, th)을 더해도 화면이 비지 않도록
    var cv = document.createElement('canvas'); cv.width = Math.round(cssW * sc); cv.height = Math.round(cssH * sc);
    layerBox(cv, cssW, cssH);
    var x = cv.getContext('2d'), r = rng(hash(room.id + '-stars-' + idx)), n = Math.round(tw * th / spec.dens);
    x.scale(sc, sc);
    for (var i = 0; i < n; i++) {
      var sx = r() * tw, sy = r() * th, size = spec.s0 + r() * (spec.s1 - spec.s0), a = spec.a0 + r() * (spec.a1 - spec.a0);
      x.fillStyle = 'rgba(255,255,255,' + a.toFixed(3) + ')';
      for (var kx = 0; sx + kx * tw < cssW + 4; kx++)         // 무늬를 가로세로로 이어 붙인다
        for (var ky = 0; sy + ky * th < cssH + 4; ky++) { x.beginPath(); x.arc(sx + kx * tw, sy + ky * th, size / 2, 0, 6.2832); x.fill(); }
    }
    slide(cv, 'translate3d(0,0,0)', 'translate3d(' + (-tw) + 'px,0,0)', tw / spec.v * 1000);
    layerMeta[spec.id] = { tw: tw, th: th };
    return layerWrap(cv);
  }

  function buildMilky() {
    var L = Math.hypot(W, H), len = 6 * L, th = 0.8 * L;       // 띠를 따라 한 무늬는 L. 무늬가 여러 번 이어진 긴 그림을 흐르는 만큼(L) + 시차로 밀리는 만큼(L) 밀어도 이음매 없이 이어진다
    var cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(len * MW_SCALE)); cv.height = Math.max(1, Math.round(th * MW_SCALE));
    layerBox(cv, len, th);
    cv.style.left = '50%'; cv.style.top = '50%';              // 하늘 한가운데에 놓고 띠의 기울기만큼 돌린다
    var x = cv.getContext('2d');
    x.scale(MW_SCALE, MW_SCALE); x.globalCompositeOperation = 'lighter';
    mw.blobs.forEach(function (b) {
      var r = b.rad * L;
      for (var k = 0; k < 7; k++) {                           // 복사본을 한 줄 더 두어야 끝쪽 화면에도 빛이 번져 들어와 이음매가 안 보인다
        x.save();
        x.translate((b.s + k) * L, th / 2 + b.off * L); x.scale(b.sx, 1);
        x.globalAlpha = b.a * MW_GAIN;
        x.drawImage(hazeSprites[b.k], -r, -r, r * 2, r * 2);
        x.restore();
      }
    });
    var pre = 'translate(-50%,-50%) rotate(' + mw.ang + 'rad) ';
    slide(cv, pre + 'translateX(0px)', pre + 'translateX(' + (-L) + 'px)', 1000 / MW_SPEED);
    layerMeta.milky = { L: L, ang: mw.ang };
    return layerWrap(cv);
  }

  function setShift(el, x, y) { el.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)'; }
  function applyParallax() {                                  // 화면 가운데의 기본 좌표가 움직인 만큼, 층마다 정해진 비율로 뒷배경을 옮긴다 (무늬 한 바퀴 단위로 감아서 이음매 없이)
    if (!layerNodes.far || !layerMeta.far) return;
    var bx = (W / 2 - cam.x) / cam.z, by = (midY() - cam.y) / cam.z, m = layerMeta;
    setShift(layerNodes.far,  -mod(PAR.far * bx, m.far.tw),  -mod(PAR.far * by, m.far.th));
    setShift(layerNodes.near, -mod(PAR.near * bx, m.near.tw), -mod(PAR.near * by, m.near.th));
    var a = m.milky.ang, sm = -mod(PAR.milky * (bx * Math.cos(a) + by * Math.sin(a)), m.milky.L);   // 은하수는 띠를 따라서만
    setShift(layerNodes.milky, sm * Math.cos(a), sm * Math.sin(a));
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
    applyParallax();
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
  var fps = 0, fpsN = 0, fpsT = 0;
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
    items.forEach(function (it) {                             // 세계 좌표 → 기본 좌표 (화면 밖에 있을 수도 있다)
      it.cx = it.star.x * W;
      it.cy = top + it.star.y * usable;
    });
  }

  /* ───────────── 카메라 ─────────────
   * 하늘은 도넛 모양(가로 PX, 세로 PY 기본 좌표 px)이다. 그릴 때와 마우스 판정 때 같은 별을 한 바퀴씩 옮겨 가며 화면에 보이는 복사본을 모두 쓴다. */
  function mod(a, n) { return ((a % n) + n) % n; }
  function periodX() { return Math.max(1, WX * W); }
  function periodY() { return Math.max(1, WY * Math.max(1, H - inset.top - inset.bottom)); }
  function midY() { return (inset.top + H - inset.bottom) / 2; }
  var CP = [];
  function copies(it, ext) {                                  // 별자리 it 가 화면(+ext px 여유)에 보이는 복사본들의 기본 좌표 오프셋 [ox, oy, ox, oy, …]
    var z = cam.z, px = periodX() * z, py = periodY() * z, sx = it.cx * z + cam.x, sy = it.cy * z + cam.y, n = 0, X, Y;
    var x0 = mod(sx + ext, px) - ext, y0 = mod(sy + ext, py) - ext;
    for (X = x0; X <= W + ext; X += px)
      for (Y = y0; Y <= H + ext; Y += py) { CP[n++] = (X - sx) / z; CP[n++] = (Y - sy) / z; }
    CP.length = n;
    return CP;
  }
  function nearOff(it) {                                      // 화면 가운데에 가장 가까운 복사본의 오프셋 (말풍선·떠오르는 글자를 붙일 때)
    var z = cam.z, px = periodX() * z, py = periodY() * z;
    var kx = Math.round((W / 2 - (it.cx * z + cam.x)) / px), ky = Math.round((midY() - (it.cy * z + cam.y)) / py);
    return { ox: kx * periodX(), oy: ky * periodY() };
  }
  var viewDirty = false, lastCamAt = 0;
  function camChanged() { viewDirty = true; lastCamAt = performance.now(); }       // 말풍선 따라가기는 그리기 직전에 한 번만 (이벤트마다 하지 않는다)
  function zoomAt(px, py, nz) {                               // (px, py) 화면 자리가 그대로 있도록 확대·축소
    nz = clamp(nz, zmin(), ZMAX);
    var r = nz / cam.z;
    cam.x = px - (px - cam.x) * r; cam.y = py - (py - cam.y) * r; cam.z = nz;
    camChanged();
  }
  function wrapDelta(d, P) { return mod(d + P / 2, P) - P / 2; }       // 도넛 위에서 가장 가까운 쪽으로 가는 차이
  function focus(id) {                                        // 별자리 id 가 화면 가운데에 오고 확대가 1배가 되도록 부드럽게 옮긴다. 별이 없으면 false
    var it = byId[id]; if (!it) return false;
    var z0 = cam.z, sx = W / 2, sy = midY(), bx0 = (sx - cam.x) / z0, by0 = (sy - cam.y) / z0;
    var to = { z: clamp(1, zmin(), ZMAX), bx: bx0 + wrapDelta(it.cx - bx0, periodX()), by: by0 + wrapDelta(it.cy - by0, periodY()) };     // 도넛 위에서 가까운 쪽으로 간다
    if (calm) { cam.z = to.z; cam.x = sx - to.bx * to.z; cam.y = sy - to.by * to.z; camAnim = null; camChanged(); return true; }
    camAnim = { z0: z0, bx0: bx0, by0: by0, to: to, t0: performance.now(), dur: 600 };
    return true;
  }
  /* 지금 보이는 범위(위·아래 떠 있는 것에 가리지 않는 띠, 별자리 크기만큼 안쪽)를 세계 좌표로. 새 별은 이 안에만 놓인다.
   * 도넛이라 값이 0~WORLD_X, 0~WORLD_Y 를 벗어날 수 있다 (저장소가 한 바퀴 안으로 감아서 쓴다) */
  function viewRect() {
    var z = cam.z, top = inset.top, usable = Math.max(1, H - top - inset.bottom);
    var mx = MAX_HW * scale, my = MAX_HH * scale + 6;         // 가장 큰 별자리의 절반 크기 (기본 좌표 px)
    var bx0 = -cam.x / z + mx, bx1 = (W - cam.x) / z - mx;
    var by0 = (top - cam.y) / z + my, by1 = (H - inset.bottom - cam.y) / z - my;
    if (bx0 > bx1) bx0 = bx1 = (bx0 + bx1) / 2;
    if (by0 > by1) by0 = by1 = (by0 + by1) / 2;
    return { x0: bx0 / W, x1: bx1 / W, y0: (by0 - top) / usable, y1: (by1 - top) / usable };
  }

  function resize() {
    var rect = canvas.parentNode.getBoundingClientRect();
    W = Math.max(1, Math.round(rect.width)); H = Math.max(1, Math.round(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, level >= 2 ? 1 : DPR_MAX);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    layout();
    if (cam.z < zmin()) { cam.z = zmin(); camChanged(); }       // 화면이 작아져서 한계가 올라갔으면 맞춘다
    if (layersEl) scheduleLayers();
  }

  /* ───────────── 그리기 ───────────── */
  function frame(now) {
    raf = requestAnimationFrame(frame);
    var dt = now - lastDraw, moving = !!camAnim || now - lastCamAt < 200;
    if (!(moving && level < 3) && dt < 1000 / targetFps() - 4) return;       // 초당 30번(또는 20번)만 그린다. 단 화면을 움직이는 동안은 매번 그린다 (30번이면 끊겨 보인다)
    lastDraw = now;
    if (moving) win.start = win.n = win.slow = 0; else watch(now, dt);        // 움직이는 동안은 '버거운 기기' 판정에서 뺀다
    fpsN++; if (now - fpsT >= 1000) { fps = Math.round(fpsN * 1000 / (now - fpsT)); fpsN = 0; fpsT = now; }
    if (camAnim) {                                            // focus() 로 부드럽게 옮겨 가는 중
      var k = clamp((performance.now() - camAnim.t0) / camAnim.dur, 0, 1), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      var cz = camAnim.z0 + (camAnim.to.z - camAnim.z0) * e;
      cam.z = cz;
      cam.x = W / 2 - (camAnim.bx0 + (camAnim.to.bx - camAnim.bx0) * e) * cz;           // 화면 가운데에 오는 기본 좌표를 옮긴다
      cam.y = midY() - (camAnim.by0 + (camAnim.to.by - camAnim.by0) * e) * cz;
      if (k >= 1) camAnim = null;
      lastCamAt = performance.now();
    }
    if (viewDirty || camAnim) { viewDirty = false; applyParallax(); if (cb.onView) cb.onView(); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, dpr * cam.x, dpr * cam.y);     // 이후는 기본 좌표로 그린다
    var i, j, t = Date.now(), it, cp;
    g.globalCompositeOperation = 'lighter';
    for (i = 0; i < items.length; i++) {
      it = items[i];
      cp = copies(it, (Math.max(it.hw, it.hh) * scale * 1.6 + 70) * cam.z);        // 화면에 보이는 복사본만 그린다 (도넛이라 가장자리에서는 반대편에도 보인다)
      for (j = 0; j < cp.length; j += 2) drawItem(it, now, t, cp[j], cp[j + 1]);
    }
  }

  function litOf(it, i, now) {                                // 음 i 가 울린 뒤 얼마나 남아 빛나는지 (0~1)
    var at = it.litAt[i];
    return at == null || now < at ? 0 : Math.exp(-(now - at) / 900);
  }

  function drawItem(it, now, t, ox, oy) {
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
    var pts = it.pts, cx = it.cx + ox, cy = it.cy + oy, i, p, q, lit;

    if (it.fresh && appear < 1) {                             // 새로 새겨질 때 퍼지는 고리
      g.strokeStyle = 'hsla(' + h + ',' + sat + '%,' + light + '%,' + ((1 - appear) * 0.55).toFixed(3) + ')';
      g.lineWidth = 1.5; g.beginPath();
      g.arc(cx, cy, 10 + ease * Math.max(it.hw, it.hh) * scale * 1.5, 0, 6.2832); g.stroke();
    }

    g.strokeStyle = 'hsl(' + h + ',' + sat + '%,' + light + '%)';       // 색은 별자리마다 한 번만 정하고, 선마다 투명도만 바꾼다 (문자열을 매번 만들지 않는다)
    g.fillStyle = 'hsl(' + h + ',' + sat + '%,' + (light + 14) + '%)';
    for (i = 1; i < pts.length; i++) {                        // 선
      lit = litOf(it, i, now);
      p = pts[i - 1]; q = pts[i];
      g.globalAlpha = clamp(base * (0.26 + 0.6 * lit + 0.3 * active + 0.1 * playing), 0, 1);
      g.lineWidth = (1 + lit * 0.9) / Math.sqrt(cam.z);        // 멀리서 봐도 선이 아주 가늘어지지는 않게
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
    var best = null, bd = HIT, now = performance.now(), z = cam.z;
    items.forEach(function (it) {
      if (now < it.appearAt + 300) return;
      var cp = copies(it, (Math.max(it.hw, it.hh) * scale + 24) * z), pts = it.pts, i, j, d, x, y;
      for (j = 0; j < cp.length; j += 2) {                    // 화면 좌표로 잰다. 도넛이라 복사본마다
        var bx = it.cx + cp[j], by = it.cy + cp[j + 1];
        for (i = 0; i < pts.length; i++) {
          x = (bx + pts[i].x * scale) * z + cam.x; y = (by + pts[i].y * scale) * z + cam.y;
          d = Math.sqrt((x - px) * (x - px) + (y - py) * (y - py));
          if (d < bd) { bd = d; best = it; }
          if (i) {
            var a = pts[i - 1];
            d = distToSeg(px, py, (bx + a.x * scale) * z + cam.x, (by + a.y * scale) * z + cam.y, x, y) + 4;     // 선은 노드보다 살짝 불리하게
            if (d < bd) { bd = d; best = it; }
          }
        }
      }
    });
    return best;
  }
  function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  function hoverAt(p) {
    var it = hitTest(p.x, p.y), id = it ? it.star.id : null;
    canvas.style.cursor = it ? 'pointer' : 'default';
    if (id !== hoverId) { hoverId = id; if (cb.onHover) cb.onHover(it ? it.star : null); }
  }
  function clearHover() { if (hoverId) { hoverId = null; if (cb.onHover) cb.onHover(null); } }

  function onDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    ptrs[e.pointerId] = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY };
    nptr = Object.keys(ptrs).length;
    camAnim = null;
    if (nptr === 1) { dragged = false; panning = false; }
    else if (nptr === 2) { pinch = pinchState(); dragged = true; clearHover(); }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
  }
  function pinchState() {
    var k = Object.keys(ptrs), a = ptrs[k[0]], b = ptrs[k[1]], r = canvas.getBoundingClientRect();
    return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
  }
  function onMove(e) {
    var p = ptrs[e.pointerId];
    if (p) {                                                  // 누른 채 움직이는 중: 이동 또는 두 손가락 확대·축소
      if (nptr >= 2) {
        p.x = e.clientX; p.y = e.clientY;
        var s = pinchState();
        cam.x += s.x - pinch.x; cam.y += s.y - pinch.y;       // 두 손가락의 가운데가 움직인 만큼 이동한 뒤
        zoomAt(s.x, s.y, cam.z * s.d / pinch.d);              // 그 자리를 기준으로 확대·축소
        pinch = s;
        return;
      }
      if (!panning && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 5) { panning = true; dragged = true; clearHover(); canvas.style.cursor = 'grabbing'; }
      if (panning) {
        cam.x += e.clientX - p.x; cam.y += e.clientY - p.y;
        camChanged();
      }
      p.x = e.clientX; p.y = e.clientY;
      return;
    }
    if (e.pointerType === 'touch') return;
    lastMouse = pos(e);
    hoverAt(lastMouse);
  }
  function onUp(e) {
    if (!ptrs[e.pointerId]) return;
    delete ptrs[e.pointerId];
    nptr = Object.keys(ptrs).length;
    pinch = null;
    if (nptr === 1) { var q = ptrs[Object.keys(ptrs)[0]]; q.sx = q.x; q.sy = q.y; panning = false; }   // 한 손가락이 남으면 거기서부터 다시 이동
    if (nptr === 0) { panning = false; canvas.style.cursor = 'default'; }
  }
  function onLeave() { if (!nptr) { lastMouse = null; clearHover(); } }
  function onWheel(e) {                                       // 휠(트랙패드 두 손가락 · 핀치 포함): 마우스가 가리킨 자리를 기준으로 확대·축소
    e.preventDefault();
    camAnim = null;
    var d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1), p = pos(e);
    zoomAt(p.x, p.y, cam.z * Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0016)));
    if (e.pointerType !== 'touch') { lastMouse = p; hoverAt(p); }
  }
  function onClick(e) {
    if (dragged) { dragged = false; return; }                 // 끌어서 이동한 뒤의 클릭은 눌린 것으로 보지 않는다
    var p = pos(e), it = hitTest(p.x, p.y);
    if (cb.onSelect) cb.onSelect(it ? it.star : null);
  }

  /* ───────────── 바깥에서 쓰는 것 ───────────── */
  function init(el, callbacks) {
    canvas = el; g = canvas.getContext('2d'); cb = callbacks || {};
    layersEl = document.createElement('div');                 // 배경 층들이 놓일 곳 (별자리 캔버스 바로 뒤)
    layersEl.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;';
    canvas.parentNode.insertBefore(layersEl, canvas);
    glyphEl = document.createElement('div');                  // 떠오르는 글자가 놓일 곳 (별자리 캔버스 바로 위. 마우스는 통과)
    glyphEl.className = 'glyphs';
    canvas.parentNode.insertBefore(glyphEl, canvas.nextSibling);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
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
    cam.z = 1; cam.x = 0; cam.y = 0; camAnim = null;
    if (glyphEl) glyphEl.textContent = '';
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

  /* 별이 반짝일 때 그 자리에서 글자(또는 음표)가 위로 떠오르며 사라진다. 글자는 DOM 이고 CSS 가 아닌 Web Animations 가 움직인다 */
  function floatGlyph(it, i, text) {
    if (!glyphEl || !text || !it.pts[i]) return;
    var mine = it.star.by === WS.store.me(), isNote = !/[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(text);
    var el = document.createElement('span');
    el.className = 'glyph' + (isNote ? ' note' : '') + (mine ? ' mine' : '');
    el.textContent = text;
    var o = nearOff(it);
    el.style.left = ((it.cx + o.ox + it.pts[i].x * scale) * cam.z + cam.x).toFixed(1) + 'px';
    el.style.top = ((it.cy + o.oy + it.pts[i].y * scale) * cam.z + cam.y).toFixed(1) + 'px';
    el.style.fontSize = (1.05 * clamp(scale, 0.85, 1.15) * clamp(cam.z, 0.8, 1.6)).toFixed(3) + 'rem';
    glyphEl.appendChild(el);
    var rise = isNote ? 34 : 44, base = 'translate(-50%,-50%) ';
    if (calm || !el.animate) { setTimeout(function () { el.remove(); }, 900); return; }
    var a = el.animate([
      { opacity: 0,   transform: base + 'translateY(-6px) scale(.85)' },
      { opacity: isNote ? .7 : .95, transform: base + 'translateY(-14px) scale(1)', offset: .16 },
      { opacity: 0,   transform: base + 'translateY(-' + rise + 'px) scale(1)' }
    ], { duration: 2600, easing: 'cubic-bezier(.2,.6,.3,1)', fill: 'forwards' });
    a.onfinish = function () { el.remove(); };
  }
  function noteOn(id, i, text) {
    var it = byId[id]; if (!it) return;
    it.litAt[i] = performance.now();
    floatGlyph(it, i, text);
  }
  function playBegin(id, ms) { var it = byId[id]; if (it) { it.playUntil = performance.now() + ms; it.litAt = []; } }
  function playEnd(id) { var it = byId[id]; if (it) it.playUntil = 0; }
  function flash(id) {                                        // 같은 단어를 또 새겼을 때: 음들이 차례로 한 번 반짝
    var it = byId[id]; if (!it) return;
    var now = performance.now();
    it.pts.forEach(function (p, i) { it.litAt[i] = now + i * 70; });
  }
  function setPinned(id) { pinnedId = id; }
  function viewInfo() {                                       // 개발용: 지금 확대 정도와 한계
    return { z: cam.z, min: zmin(), max: ZMAX, dupFree: dupFree() };
  }
  function setInsets(top, bottom) { inset.top = top; inset.bottom = bottom; layout(); }
  function anchor(id) {                                       // 말풍선을 붙일 위치 (캔버스 안 좌표)
    var it = byId[id]; if (!it) return null;
    var o = nearOff(it), cx = it.cx + o.ox, cy = it.cy + o.oy;
    return { x: cx * cam.z + cam.x, top: (cy - it.hh * scale) * cam.z + cam.y, bottom: (cy + it.hh * scale) * cam.z + cam.y, w: W, h: H };
  }

  WS.sky = { init: init, setRoom: setRoom, setStars: setStars, noteOn: noteOn, playBegin: playBegin, playEnd: playEnd, flash: flash, setPinned: setPinned, setInsets: setInsets, quality: function () { return { level: level, locked: fxLocked, fps: fps }; }, anchor: anchor, viewRect: viewRect, focus: focus, viewInfo: viewInfo };
})(window.WS);
