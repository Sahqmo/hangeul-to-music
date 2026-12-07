/* 화면 연결: 방 고르기, 단어 입력, 멜로디 차례로 재생, 말풍선, 신고·삭제. */
(function (WS) {
  'use strict';

  var C = WS.CONFIG, H = WS.hangul;
  var $ = function (id) { return document.getElementById(id); };
  var dev = /[?&]dev=1(&|$)/.test(location.search);

  var st = {
    room: null, stars: [], entered: false,
    handle: null, playingId: null, loopTimer: 0, queue: [], lastId: null,
    pinned: null, cardId: null, hideTimer: 0, cardOver: false
  };

  var skyEl = $('sky'), input = $('word'), form = $('form'), submitBtn = $('submit'), msgEl = $('msg');
  var card = $('card'), enterEl = $('enter'), previewEl = $('preview');
  var DEFAULT_MSG = '한글 단어를 최대 ' + C.MAX_LEN + '글자까지 새길 수 있어요';

  /* ───────────── 작은 도구 ───────────── */
  function rand(a, b) { return a + Math.random() * (b - a); }
  function fmtSpan(ms) {                                      // 남은 시간 → '3시간 12분' / '45분'
    var total = Math.max(1, Math.ceil(ms / 60000)), h = Math.floor(total / 60), m = total % 60;
    return h ? h + '시간' + (m ? ' ' + m + '분' : '') : m + '분';
  }
  function fmtAgo(ms) {                                       // 지난 시간 → '방금' / '2시간 5분 전'
    var total = Math.floor(ms / 60000);
    if (total < 1) return '방금';
    var h = Math.floor(total / 60), m = total % 60;
    return (h ? h + '시간 ' : '') + (m ? m + '분 ' : '') + '전';
  }
  var msgTimer = 0;
  function say(text, kind) {
    msgEl.textContent = text; msgEl.className = 'msg' + (kind ? ' ' + kind : '');
    clearTimeout(msgTimer);
    msgTimer = setTimeout(function () { msgEl.textContent = DEFAULT_MSG; msgEl.className = 'msg'; }, 4200);
  }
  function starById(id) {
    for (var i = 0; i < st.stars.length; i++) if (st.stars[i].id === id) return st.stars[i];
    return null;
  }
  function solfege(notes) { return notes.map(function (n) { return WS.melody.NAMES[n.d]; }).join(' '); }

  /* ───────────── 방 ───────────── */
  var roomsEl = $('rooms');
  WS.ROOMS.forEach(function (r) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'room'; b.setAttribute('role', 'tab'); b.dataset.id = r.id;
    b.textContent = r.name; b.title = r.desc;
    b.addEventListener('click', function () { if (!st.room || st.room.id !== r.id) switchRoom(r.id); });
    roomsEl.appendChild(b);
  });

  function switchRoom(id) {
    stopCurrent(); clearTimeout(st.loopTimer); st.queue = [];
    hideCard(true); st.pinned = null; WS.sky.setPinned(null);
    st.room = WS.roomById(id);
    try { localStorage.setItem('word-stellation:v1:room', st.room.id); } catch (e) {}
    skyEl.style.setProperty('--sky-h', st.room.hue);
    Array.prototype.forEach.call(roomsEl.children, function (b) { b.setAttribute('aria-selected', b.dataset.id === st.room.id ? 'true' : 'false'); });
    WS.sky.setRoom(st.room);
    if (st.entered) WS.audio.padOn(st.room);                  // 새 방의 으뜸음으로 화음이 미끄러져 옮겨 간다
    st.stars = [];
    return refresh({ initial: true }).then(function () { if (st.entered) scheduleLoop(900); });
  }

  /* 저장소에서 별을 다시 읽어 하늘에 맞춘다 */
  function refresh(opts) {
    var roomId = st.room.id;
    return WS.store.list(roomId).then(function (list) {
      if (st.room.id !== roomId) return;                      // 읽는 사이에 방이 바뀌었으면 버린다
      st.stars = list;
      WS.sky.setStars(list, opts);
      if (st.cardId && !starById(st.cardId)) hideCard(true);
      updateStatus();
      if (dev) updateDevInfo();
    });
  }

  function updateStatus() {
    var el = $('status'), n = st.stars.length;
    $('empty').hidden = n > 0;
    if (!n) { el.textContent = ''; return; }
    var oldest = Infinity, mine = false, me = WS.store.me();
    st.stars.forEach(function (s) { oldest = Math.min(oldest, s.expires); if (s.by === me) mine = true; });
    el.textContent = '별자리 ' + n + '개 · 가장 오래된 별은 ' + fmtSpan(oldest - Date.now()) + ' 뒤에 사라져요' + (mine ? ' · 노란 별은 내가 새긴 별' : '');
  }

  /* ───────────── 재생: 멜로디를 하나씩 차례로, 사이사이 쉬면서 ───────────── */
  function stopCurrent() {
    if (st.handle) st.handle.cancel();
    if (st.playingId) WS.sky.playEnd(st.playingId);
    st.handle = null; st.playingId = null;
  }

  function playStar(star) {
    stopCurrent();
    clearTimeout(st.loopTimer);
    var id = star.id, gl = WS.melody.glyphs(star.word, star.notes);
    var h = WS.audio.playMelody(star.notes, st.room, {
      onNote: function (i) { WS.sky.noteOn(id, i, gl[i]); },
      onEnd: function () {
        WS.sky.playEnd(id);
        if (st.playingId === id) { st.handle = null; st.playingId = null; }
        scheduleLoop(nextGap());                              // 이 쉬는 동안 리버브가 남는다
      }
    });
    if (!h) return;
    st.handle = h; st.playingId = id; st.lastId = id;
    WS.sky.playBegin(id, h.duration);
  }

  function nextGap() {                                        // 별자리가 적을수록 길게 (config.js 의 GAP_* 참고)
    var n = Math.max(1, st.stars.length);
    var gap = C.GAP_MIN_MS + (C.GAP_MAX_MS - C.GAP_MIN_MS) * Math.pow(n, -C.GAP_CURVE);
    return gap * rand(1 - C.GAP_JITTER, 1 + C.GAP_JITTER);
  }

  function nextStar() {                                     // 모든 별이 한 번씩 돌아가며 (순서는 섞는다)
    for (var tries = 0; tries < 2; tries++) {
      while (st.queue.length) {
        var s = starById(st.queue.pop());
        if (s) return s;
      }
      var ids = st.stars.map(function (x) { return x.id; });
      for (var i = ids.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = ids[i]; ids[i] = ids[j]; ids[j] = t; }
      if (ids.length > 1 && ids[ids.length - 1] === st.lastId) ids.unshift(ids.pop());     // 방금 들은 별이 바로 또 나오지 않게
      st.queue = ids;
    }
    return null;
  }

  function loop() {
    st.loopTimer = 0;
    var s = nextStar();
    if (s) playStar(s); else scheduleLoop(3000);              // 별이 없으면 잠시 뒤 다시 본다
  }
  function scheduleLoop(delay) {
    clearTimeout(st.loopTimer);
    if (!st.entered || document.hidden) return;
    st.loopTimer = setTimeout(loop, delay);
  }
  document.addEventListener('visibilitychange', function () {   // 탭을 떠나 있으면 멈추고, 돌아오면 이어서
    if (document.hidden) { clearTimeout(st.loopTimer); stopCurrent(); WS.audio.padOff(); }
    else if (st.entered) { WS.audio.padOn(st.room); refresh({}); scheduleLoop(800); }
  });

  /* ───────────── 입장 / 소리 ───────────── */
  function enter() {
    WS.audio.unlock();
    if (st.entered) return false;
    st.entered = true;
    WS.audio.padOn(st.room);                                  // 바닥 화음이 스며들기 시작한다
    enterEl.classList.add('gone');
    setTimeout(function () { enterEl.hidden = true; }, 700);
    return true;
  }
  $('enterBtn').addEventListener('click', function () { if (enter()) scheduleLoop(500); });

  var soundBtn = $('soundBtn');
  soundBtn.addEventListener('click', function () {
    var m = !WS.audio.isMuted();
    WS.audio.setMuted(m);
    soundBtn.textContent = m ? '소리 켜기' : '소리 끄기';
    soundBtn.setAttribute('aria-pressed', m ? 'true' : 'false');
  });

  $('playingBtn').addEventListener('click', function () {     // 지금 울리는 별(없으면 다음 멜로디가 나오기 전까지 방금 울린 별)로 카메라를 옮긴다
    var id = st.playingId || st.lastId;
    if (!id || !WS.sky.focus(id)) say('아직 울린 별이 없어요');
  });

  var howBtn = $('howBtn'), howBubble = $('howBubble');
  howBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    var open = howBubble.hidden;
    howBubble.hidden = !open; howBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.addEventListener('click', function (e) {
    if (!howBubble.hidden && !howBubble.contains(e.target)) { howBubble.hidden = true; howBtn.setAttribute('aria-expanded', 'false'); }
  });

  /* ───────────── 말풍선 ───────────── */
  function clearBtn(b) { var n = b.cloneNode(true); b.parentNode.replaceChild(n, b); return n; }

  function showCard(star) {
    st.cardId = star.id;
    var mine = star.by === WS.store.me(), now = Date.now();
    $('cardWord').textContent = star.word;
    $('cardNotes').textContent = solfege(star.notes);
    var meta = fmtAgo(now - star.born) + ' 새김 · ' + fmtSpan(star.expires - now) + ' 뒤 사라짐';
    if (star.bright > 1) meta += ' · 같은 단어 ' + star.bright + '번';
    $('cardMeta').textContent = meta;

    var actions = card.querySelector('.card-actions'), confirmBox = $('cardConfirm');
    confirmBox.hidden = true; actions.hidden = false;         // 다른 별로 넘어오면 '정말 지울까요' 는 접는다
    var play = clearBtn($('cardPlay')), rep = clearBtn($('cardReport')), del = clearBtn($('cardDelete'));
    play.addEventListener('click', function () { playStar(star); });
    rep.hidden = mine;
    rep.addEventListener('click', function () {
      if (!confirm('이 별자리를 신고할까요?')) return;
      WS.store.report(st.room.id, star.id).then(function (ok) {
        say(ok ? '신고했어요. 확인할게요' : '이미 신고한 별이에요', ok ? 'ok' : '');
        hideCard(true); return refresh({});
      });
    });
    del.hidden = !(mine || dev);
    del.addEventListener('click', function () {              // 알림 창 대신 말풍선 안에서 한 번 더 묻는다
      actions.hidden = true; confirmBox.hidden = false; placeCard();
    });
    clearBtn($('cardNo')).addEventListener('click', function () { confirmBox.hidden = true; actions.hidden = false; placeCard(); });
    clearBtn($('cardYes')).addEventListener('click', function () {
      WS.store.remove(st.room.id, star.id, dev).then(function () { hideCard(true); return refresh({}); });
    });

    card.hidden = false;                                      // 크기를 재려면 먼저 보여야 한다
    placeCard();
  }

  function placeCard() {                                      // 말풍선을 별자리 위(자리가 없으면 아래)에 붙인다. 카메라가 움직이면 다시 부른다
    var a = st.cardId && WS.sky.anchor(st.cardId);
    if (!a) { hideCard(true); return; }
    var w = card.offsetWidth, h = card.offsetHeight;
    var left = Math.min(Math.max(a.x - w / 2, 8), Math.max(8, a.w - w - 8));
    var top = a.top - h - 10;
    if (top < 8) top = a.bottom + 10;
    top = Math.min(top, Math.max(8, a.h - h - 8));
    card.style.left = left + 'px'; card.style.top = top + 'px';
  }

  function hideCard(now) {
    clearTimeout(st.hideTimer);
    if (now) { card.hidden = true; st.cardId = null; st.cardOver = false; return; }
    st.hideTimer = setTimeout(function () {                   // 마우스가 별에서 말풍선으로 옮겨 갈 틈을 준다
      if (st.cardOver) return;
      var pinned = st.pinned && starById(st.pinned);
      if (pinned) showCard(pinned); else hideCard(true);
    }, 260);
  }
  card.addEventListener('mouseenter', function () { st.cardOver = true; clearTimeout(st.hideTimer); });
  card.addEventListener('mouseleave', function () { st.cardOver = false; hideCard(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { st.pinned = null; WS.sky.setPinned(null); hideCard(true); }
  });

  /* ───────────── 하늘 이벤트 ───────────── */
  function ready() {
    if (!WS.sky) return;
    WS.sky.init($('canvas'), {
      onHover: function (star) {                              // 별에 올리면 단어가 보인다
        if (star) { clearTimeout(st.hideTimer); showCard(star); }
        else hideCard(false);
      },
      onView: function () { if (dev) updateZoomInfo(); if (st.cardId && !card.hidden) placeCard(); },      // 확대·이동 중에는 말풍선이 별자리를 따라간다
      onSelect: function (star) {                             // 클릭(터치): 고정해서 보여 주고, 그 멜로디를 바로 들려 준다
        if (star) {
          WS.audio.unlock();
          st.pinned = star.id; WS.sky.setPinned(star.id);
          showCard(star); playStar(star);
        } else { st.pinned = null; WS.sky.setPinned(null); hideCard(true); }
      }
    });
    var saved = null;
    try { saved = localStorage.getItem('word-stellation:v1:room'); } catch (e) {}
    switchRoom(saved);
    updateZoomInfo();
  }

  /* ───────────── 단어 입력 ───────────── */
  var composing = false;
  function renderPreview(text) {                              // 입력하는 동안 만들어질 멜로디를 음 이름으로 미리 보여 준다
    previewEl.textContent = '';
    var m = text ? WS.melody.build(text) : null;
    if (!m) return;
    m.notes.forEach(function (n) {
      var s = document.createElement('span');
      s.className = 'pv' + (n.l < 1 ? ' short' : ''); s.style.setProperty('--k', n.d);
      s.textContent = WS.melody.NAMES[n.d];
      previewEl.appendChild(s);
    });
  }
  function enforce() {                                        // 한글만, 최대 글자 수까지
    var r = H.clean(input.value), cs = H.chars(r.text), cut = cs.length > C.MAX_LEN;
    var text = cut ? cs.slice(0, C.MAX_LEN).join('') : r.text;
    if (text !== input.value) input.value = text;
    if (r.removed) say('한글만 쓸 수 있어요');
    else if (cut) say('최대 ' + C.MAX_LEN + '글자까지예요');
    submitBtn.disabled = !text;
    renderPreview(text);
  }
  input.addEventListener('compositionstart', function () { composing = true; });
  input.addEventListener('compositionend', function () { composing = false; enforce(); });
  input.addEventListener('input', function () {
    if (composing) { var t = H.clean(input.value).text; submitBtn.disabled = !t; renderPreview(t); } // 조합 중에는 글자를 자르지 않는다 (조합이 끊겨 글자가 깨짐)
    else enforce();
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var word = H.chars(H.clean(input.value).text).slice(0, C.MAX_LEN).join('');
    if (!word) return;
    if (!WS.banned.check(word).ok) {
      say('사용할 수 없는 단어예요', 'warn');
      input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
      return;
    }
    var melody = WS.melody.build(word);
    if (!melody) return;
    var first = enter();                                      // 입력 버튼도 클릭이므로 여기서 소리를 켤 수 있다
    WS.store.add(st.room.id, { word: word, notes: melody.notes, v: melody.v, view: WS.sky.viewRect() }).then(function (res) {
      return refresh({}).then(function () {
        var star = starById(res.star.id);
        if (res.dup) { say('이미 새겨진 단어예요. 그 별이 더 밝아졌어요', 'ok'); WS.sky.flash(res.star.id); }
        else say('별자리를 새겼어요', 'ok');
        if (star) playStar(star);
        else if (first) scheduleLoop(500);
      });
    });
    input.value = ''; submitBtn.disabled = true; renderPreview('');
  });

  /* ───────────── 테마 (다른 페이지와 같은 저장 키 'theme') ───────────── */
  (function () {
    var btn = $('themeToggle'), html = document.documentElement;
    function label() {
      var dark = html.dataset.theme === 'dark', t = dark ? '라이트 모드로 전환' : '다크 모드로 전환';
      btn.setAttribute('aria-label', t); btn.title = t;
    }
    label();
    btn.addEventListener('click', function () {
      var next = html.dataset.theme === 'dark' ? 'light' : 'dark';
      html.dataset.theme = next;
      try { localStorage.setItem('theme', next); } catch (e) {}
      label();
    });
  })();

  /* ───────────── 개발용 (?dev=1) ───────────── */
  var SAMPLES = ['별빛', '바다', '고양이', '할머니', '사랑', '구름', '소나기', '햇살', '두근두근', '보라색', '한글', '여름밤', '라면', '우주', '첫눈', '다람쥐', '기억', '그리움', '노래', '아'];
  function updateZoomInfo() {                                 // 개발용: 지금 확대 정도 (확대·이동할 때마다 갱신)
    var el = $('devZoom'); if (!el || !dev) return;
    var v = WS.sky.viewInfo();
    el.textContent = '확대 ' + v.z.toFixed(2) + '배 (허용 ' + v.min.toFixed(2) + '~' + v.max.toFixed(1) + '배 · 같은 별이 겹쳐 보이지 않는 최소 ' + v.dupFree.toFixed(2) + '배)';
  }
  function updateDevInfo() {
    $('devInfo').textContent = '이 방 ' + st.stars.length + '개 보임 · 신고로 숨김 ' + WS.store.hiddenCount(st.room.id) + '개 · 화면 품질 ' + WS.sky.quality().level + '단계' + (WS.sky.quality().locked ? '(고정)' : '') + ' · 그리기 ' + WS.sky.quality().fps + 'fps · 내 ID ' + WS.store.me();
  }
  if (dev) {
    $('floatDev').hidden = false;
    setInterval(function () { if (st.room) updateDevInfo(); }, 1000);          // 그리기 fps 표시를 갱신
    var floatDev = $('floatDev'), devToggle = $('devToggle');      // 접고 펴기 (선택은 이 브라우저에 기억)
    function setDevOpen(open) {
      floatDev.classList.toggle('collapsed', !open);
      devToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      devToggle.textContent = open ? '개발용 접기 ▾' : '개발용 펴기 ▸';
      try { localStorage.setItem('word-stellation:v1:devOpen', open ? '1' : '0'); } catch (e) {}
    }
    var savedOpen = null;
    try { savedOpen = localStorage.getItem('word-stellation:v1:devOpen'); } catch (e) {}
    setDevOpen(savedOpen !== '0');
    devToggle.addEventListener('click', function () { setDevOpen(floatDev.classList.contains('collapsed')); });
    $('devFill').addEventListener('click', function () {            // 샘플은 보이는 곳이 아니라 하늘 전체(가로 3 × 세로 5, 도넛이라 가장자리 제한 없음)에 흩뿌린다
      var chain = Promise.resolve();
      SAMPLES.forEach(function (w) {
        chain = chain.then(function () { var m = WS.melody.build(w); return WS.store.add(st.room.id, { word: w, notes: m.notes, v: m.v, by: 'sample', view: { x0: 0, x1: C.WORLD_X, y0: 0, y1: C.WORLD_Y } }); });
      });
      chain.then(function () { return refresh({}); });
    });
    $('devUnfill').addEventListener('click', function () {
      WS.store.clearSamples(st.room.id).then(function (n) { hideCard(true); say('샘플 별 ' + n + '개를 지웠어요', 'ok'); return refresh({}); });
    });
    $('devAge').addEventListener('click', function () { WS.store.devExpire(st.room.id, 30 * 60 * 1000).then(function () { return refresh({}); }); });
    $('devClear').addEventListener('click', function () {
      if (confirm('이 방의 별을 모두 지울까요?')) WS.store.clearRoom(st.room.id).then(function () { hideCard(true); return refresh({}); });
    });
    $('devReports').addEventListener('click', function () { WS.store.clearReported(); say('신고 기록을 지웠어요', 'ok'); });

    /* 믹서: [키, 이름, 최소, 최대, 간격, 값 표시 자릿수] */
    var MIX_ROWS = [
      ['master', '전체 음량', 0, 1.5, 0.01, 2],
      ['melody', '멜로디', 0, 2, 0.01, 2],
      ['pad', '바닥 화음', 0, 4, 0.01, 2],
      ['reverb', '리버브', 0, 2, 0.01, 2],
      ['chordSec', '코드 간격(초)', 5, 90, 1, 0]
    ];
    var mixEl = $('mixer'), rowsEl = $('mixRows'), sliders = [];
    MIX_ROWS.forEach(function (r) {
      var row = document.createElement('label'), name = document.createElement('span'), rng = document.createElement('input'), out = document.createElement('output');
      row.className = 'mix-row'; name.textContent = r[1];
      rng.type = 'range'; rng.min = r[2]; rng.max = r[3]; rng.step = r[4];
      function show() { out.textContent = (+rng.value).toFixed(r[5]); }
      rng.addEventListener('input', function () { WS.audio.mix.set(r[0], +rng.value); show(); });
      row.appendChild(name); row.appendChild(rng); row.appendChild(out); rowsEl.appendChild(row);
      sliders.push({ key: r[0], rng: rng, show: show });
    });
    function syncSliders() { var m = WS.audio.mix.get(); sliders.forEach(function (s) { s.rng.value = m[s.key]; s.show(); }); }
    syncSliders();
    $('mixNext').addEventListener('click', function () { WS.audio.padNext(); });
    $('mixReset').addEventListener('click', function () { WS.audio.mix.reset(); syncSliders(); });
    $('mixCopy').addEventListener('click', function () {
      var text = JSON.stringify(WS.audio.mix.get());
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { say('믹서 값을 복사했어요', 'ok'); }, function () { say(text); });
      else say(text);
    });
    setInterval(function () { $('chordInfo').textContent = '현재 코드: ' + (WS.audio.padInfo() || '—'); }, 400);
  }

  /* ───────────── 하늘이 화면 전체라서, 떠 있는 것들에 가리지 않게 별을 둘 띠를 알려 준다 ───────────── */
  function updateInsets() {
    WS.sky.setInsets(roomsEl.offsetTop + roomsEl.offsetHeight + 36, form.offsetHeight + 36);
  }
  if (window.ResizeObserver) new ResizeObserver(updateInsets).observe(form);
  window.addEventListener('resize', updateInsets);

  /* ───────────── 시작 ───────────── */
  WS.store.subscribe(function () { if (st.room) refresh({}); });   // 다른 탭에서 바뀌면 따라간다
  setInterval(function () { if (st.room && !document.hidden) refresh({}); }, 60000);   // 만료된 별 정리와 남은 시간 갱신
  ready();
  updateInsets();
})(window.WS);
