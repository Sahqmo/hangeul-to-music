/* 입력 화면 장식(작은 12음 원 그림): 음계 다각형의 점들이 서로 가까운 다른 자리로 튕기며 옮겨 가 다른 음계 모양이 된다.
 *
 * - 빈 12개 자리(작은 속 빈 원)는 그대로 있고, 그 위에서 '켜진 점'(색이 찬 원)들이 움직인다. 점이 사라졌다 나타나는 게 아니라
 *   원래 있던 점이 새 음계의 가까운 자리로 원을 따라 옮겨 가며, 도착할 때 살짝 지나쳤다가 튕겨 돌아온다.
 * - 다각형의 선은 늘 그 점들끼리 이어져 있어서, 점이 움직이는 동안 선도 같이 따라간다.
 * - 음계마다 음 개수가 다르므로, 점이 더 많아지면 한 점이 둘로 갈라지고 더 적어지면 두 점이 한 자리로 합쳐진다.
 *   (어느 점이 어디로 갈지는 원 둘레의 이동 거리 합이 가장 작은 짝짓기를 고른다. 짝은 원을 돌아도 순서가 엇갈리지 않는다.)
 * 입력 화면이 가려져 있거나(결과 화면) 탭이 안 보이거나 '움직임 줄이기' 설정이면 움직이지 않는다. */
(function () {
  'use strict';
  var svg = document.querySelector('.deco');
  var inputView = document.getElementById('inputView');
  if (!svg || !inputView) return;
  var shape = svg.querySelector('.d-shape');
  var slots = svg.querySelectorAll('circle');
  if (!shape || slots.length !== 12) return;
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var CX = 70, CY = 70, R = 52;                             // 그림의 viewBox(140×140) 안에서 원의 중심과 반지름
  var SCALES = [
    [0, 2, 4, 5, 7, 9, 11],      // 메이저
    [0, 2, 3, 5, 7, 8, 10],      // 내추럴 마이너
    [0, 2, 3, 5, 7, 8, 11],      // 하모닉 마이너
    [0, 2, 3, 6, 7, 8, 11],      // 헝가리안 마이너
    [0, 1, 4, 5, 7, 8, 10],      // 집시
    [0, 2, 3, 5, 7, 9, 10],      // 도리안
    [0, 1, 3, 5, 7, 8, 10],      // 프리지안
    [0, 2, 4, 6, 7, 9, 11],      // 리디안
    [0, 2, 4, 5, 7, 9, 10],      // 믹솔리디안
    [0, 1, 3, 5, 6, 8, 10],      // 로크리안
    [0, 2, 4, 7, 9],             // 메이저 펜타토닉
    [0, 3, 5, 7, 10],            // 마이너 펜타토닉
    [0, 3, 5, 6, 7, 10],         // 블루스
    [0, 2, 4, 6, 8, 10]          // 온음
  ];
  var INTERVAL = 2600, MOVE_MS = 650, STAGGER = 28;         // 바뀌는 주기, 점 하나가 옮겨 가는 시간, 점마다 출발을 늦추는 간격(ms)
  var NS = 'http://www.w3.org/2000/svg';

  var pos = function (p) {                                  // 원 위의 위치(0~12, 소수 가능) → 좌표
    var a = (p * 30 - 90) * Math.PI / 180;
    return [CX + R * Math.cos(a), CY + R * Math.sin(a)];
  };
  var arc = function (a, b) { return ((b - a + 18) % 12) - 6; };       // a 에서 b 로 가는 가장 짧은 호의 부호 있는 길이 (-6 ~ 6)
  var bounce = function (t) {                               // 부드럽게 출발해서 목표를 한 번 지나쳤다가 살짝 흔들리며 멈추는 탄성
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    var u = t * t * (3 - 2 * t);                            // 출발을 부드럽게 (smoothstep)
    return 1 - Math.pow(1 - u, 3) * Math.cos(u * 2.5 * Math.PI);
  };

  /* 점 12개 자리: 모두 속 빈 원으로 만든다 (켜진 점은 아래 agent 원이 맡는다) */
  for (var k = 0; k < 12; k++) slots[k].setAttribute('class', '');
  svg.appendChild(shape);                                   // 다각형을 빈 원들 위로 (선이 흰 원에 가려지지 않게). 맨 아래는 회색 링, 그 위에 빈 원, 그 위에 선과 켜진 점
  var agents = [];                                          // 켜진 점 원들 (최대 음 개수만큼 미리 만들어 두고 쓰는 만큼만 보인다)
  for (var i = 0; i < 7; i++) {
    var c = document.createElementNS(NS, 'circle');
    c.setAttribute('class', 'agent'); c.setAttribute('r', '6.5'); c.style.display = 'none';
    svg.appendChild(c); agents.push(c);
  }

  var cur = SCALES[0].slice(), idx = 0;                     // 지금 켜진 음 (오름차순)
  var motion = null;                                        // 진행 중인 움직임: { list: [{ from, delta }], start }
  var raf = 0;

  function plan(A, B) {                                     // A 의 점들을 B 의 자리로 보내는 짝짓기: 이동 거리 합이 가장 작은 순서 보존 짝짓기
    var oldBigger = A.length >= B.length;
    var L = oldBigger ? A : B, S = oldBigger ? B : A, n = L.length, m = S.length;
    var best = 0, bestCost = Infinity, s, j, cost;
    for (s = 0; s < n; s++) {
      cost = 0;
      for (j = 0; j < n; j++) cost += Math.abs(arc(L[(j + s) % n], S[Math.floor(j * m / n)]));
      if (cost < bestCost) { bestCost = cost; best = s; }
    }
    var list = [];
    for (j = 0; j < n; j++) {
      var li = L[(j + best) % n], si = S[Math.floor(j * m / n)];
      var from = oldBigger ? li : si, to = oldBigger ? si : li;      // 점이 늘면 가까운 옛 점에서 갈라져 나오고, 줄면 가까운 새 자리로 합쳐진다
      list.push({ from: from, delta: arc(from, to) });
    }
    return list;
  }
  function render(points) {                                 // points: 각 점의 위치(0~12). 다각형은 이 점들을 순서대로 잇는다
    var coords = points.map(pos);
    shape.setAttribute('points', coords.map(function (q) { return q[0].toFixed(2) + ',' + q[1].toFixed(2); }).join(' '));
    for (var i = 0; i < agents.length; i++) {
      if (i < coords.length) {
        agents[i].style.display = '';
        agents[i].setAttribute('cx', coords[i][0].toFixed(2)); agents[i].setAttribute('cy', coords[i][1].toFixed(2));
      } else agents[i].style.display = 'none';
    }
  }
  function frame(now) {
    var done = true, pts = motion.list.map(function (a, j) {
      var t = Math.max(0, Math.min(1, (now - motion.start - j * STAGGER) / MOVE_MS));
      if (t < 1) done = false;
      return a.from + a.delta * bounce(t);
    });
    if (done) {                                             // 끝: 합쳐진 점을 정리하고 새 음계의 자리에 맞춘다
      cur = motion.target; motion = null; raf = 0;
      render(cur);
      return;
    }
    render(pts);
    raf = requestAnimationFrame(frame);
  }
  function next() {
    if (document.hidden || inputView.hidden || motion) return;       // 안 보일 때는 쉰다
    var i;
    do { i = Math.floor(Math.random() * SCALES.length); } while (i === idx);
    idx = i;
    motion = { list: plan(cur, SCALES[i]), target: SCALES[i].slice(), start: performance.now() };
    raf = requestAnimationFrame(frame);
  }
  render(cur);
  setTimeout(function () { next(); setInterval(next, INTERVAL); }, 1800);
})();
