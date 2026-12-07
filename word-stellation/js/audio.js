/* 소리: 맑은 종소리 같은 멜로디 + 긴 리버브 + 바닥에 깔리는 화음.
 * 멜로디는 한 번에 하나씩만 재생되고, 리버브 꼬리가 멜로디 사이의 빈 곳을 채운다. */
(function (WS) {
  'use strict';

  var CFG = WS.CONFIG;
  var ctx = null, bus = null, master = null, mel = null, padTrim = null, wetNode = null, muted = false;
  var voices = [];                                            // 지금 울리고 있는 멜로디 음들 (끊을 때 쓴다)
  function rand(a, b) { return a + Math.random() * (b - a); }

  /* ───────────── 믹서 값 (테스트용 믹서가 바꾸고, 이 브라우저에 기억해 둔다) ─────────────
   *   master 전체 음량 / melody 멜로디 / pad 바닥 화음 (배율. 1 = 기본) / reverb 리버브 양 / chordSec 코드가 바뀌는 간격(초) */
  var MIX_KEY = 'word-stellation:v1:mix';
  var MIX_DEFAULT = { master: 0.9, melody: 1, pad: 1, reverb: 0.9, chordSec: CFG.CHORD_SEC };
  var mix = loadMix();
  function loadMix() {
    var m = {}, k;
    for (k in MIX_DEFAULT) m[k] = MIX_DEFAULT[k];
    try {
      var s = JSON.parse(localStorage.getItem(MIX_KEY));
      if (s) for (k in m) if (typeof s[k] === 'number' && isFinite(s[k])) m[k] = s[k];
    } catch (e) {}
    return m;
  }
  function saveMix() { try { localStorage.setItem(MIX_KEY, JSON.stringify(mix)); } catch (e) {} }
  function applyMix() {
    if (!ctx) return;
    var t = ctx.currentTime;
    master.gain.setTargetAtTime(muted ? 0 : mix.master, t, 0.05);
    mel.gain.setTargetAtTime(mix.melody, t, 0.05);
    padTrim.gain.setTargetAtTime(mix.pad, t, 0.05);
    wetNode.gain.setTargetAtTime(mix.reverb, t, 0.05);
  }

  function makeImpulse(c, seconds, decay) {                   // 노이즈가 점점 어두워지며 사라지는 잔향 응답
    var rate = c.sampleRate, len = Math.floor(rate * seconds), buf = c.createBuffer(2, len, rate);
    for (var ch = 0; ch < 2; ch++) {
      var data = buf.getChannelData(ch), lp = 0;
      for (var i = 0; i < len; i++) {
        var k = i / len, x = (Math.random() * 2 - 1) * Math.pow(1 - k, decay);
        lp += (x - lp) * (0.55 - 0.45 * k);                   // 꼬리로 갈수록 고음을 더 깎는다
        data[i] = lp;
      }
    }
    return buf;
  }

  function ensure() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : mix.master;
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 3;
    bus = ctx.createGain();
    mel = ctx.createGain(); mel.gain.value = mix.melody; mel.connect(bus);                 // 멜로디 → 버스
    padTrim = ctx.createGain(); padTrim.gain.value = mix.pad; padTrim.connect(bus);       // 바닥 화음 → 버스
    var dry = ctx.createGain(); dry.gain.value = 0.6;
    wetNode = ctx.createGain(); wetNode.gain.value = mix.reverb;
    var conv = ctx.createConvolver(); conv.buffer = makeImpulse(ctx, 5.5, 2.4);
    bus.connect(dry); dry.connect(comp);
    bus.connect(conv); conv.connect(wetNode); wetNode.connect(comp);
    comp.connect(master); master.connect(ctx.destination);
    return ctx;
  }

  /* 소리를 내도 되는 상태로 만든다 (브라우저 규칙상 클릭 같은 사용자 동작 안에서 불러야 한다) */
  function unlock() {
    var c = ensure();
    if (c && c.state === 'suspended') c.resume();
    return !!c;
  }

  /* ───────────── 멜로디 ───────────── */
  function bell(midi, t, ring, vel) {                         // 종소리: 기본음 + 2배음(빨리 사라짐) + 살짝 어긋난 3배음 (반짝임)
    var f = 440 * Math.pow(2, (midi - 69) / 12);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.32 * vel, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ring);
    g.connect(mel);
    var parts = [[1, 1, ring], [2, 0.22, ring * 0.45], [3.01, 0.07, ring * 0.2]], oscs = [];
    parts.forEach(function (p) {
      var o = ctx.createOscillator(), pg = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f * p[0];
      pg.gain.setValueAtTime(p[1], t);
      pg.gain.exponentialRampToValueAtTime(0.0001, t + p[2]);
      o.connect(pg); pg.connect(g);
      o.start(t); o.stop(t + ring + 0.1);
      oscs.push(o);
    });
    var v = { g: g, oscs: oscs, end: t + ring + 0.1 };
    voices.push(v);
    return v;
  }

  function prune() {
    var now = ctx ? ctx.currentTime : 0;
    voices = voices.filter(function (v) { return v.end > now; });
  }

  function stopVoices() {                                     // 예약해 둔 음을 짧게 줄여서 끊는다 (리버브 꼬리는 그대로 남는다)
    if (!ctx) return;
    var now = ctx.currentTime;
    voices.forEach(function (v) {
      try { v.g.gain.cancelScheduledValues(now); v.g.gain.setTargetAtTime(0.0001, now, 0.05); v.oscs.forEach(function (o) { o.stop(now + 0.4); }); } catch (e) {}
    });
    voices = [];
  }

  /* 별 하나의 멜로디를 방의 으뜸음·빠르기로 재생한다.
   *   cb.onNote(i)  : i 번째 음이 울리는 순간 (화면 표시용)
   *   cb.onEnd()    : 마지막 음의 시작 + 한 박이 지난 뒤 (다음 멜로디로 넘어가는 기준. 소리는 그 뒤에도 리버브로 남는다)
   * → { duration(ms), cancel() } | null (소리를 낼 수 없을 때) */
  function playMelody(notes, room, cb) {
    var c = ensure();
    if (!c) return null;
    if (c.state === 'suspended') c.resume();                  // 클릭 직후에는 아직 멈춰 있을 수 있다. 예약만 해 두면 깨어나는 즉시 울린다
    prune();
    var beat = 60 / room.bpm, t0 = c.currentTime + 0.1, at = 0, timers = [], cancelled = false;
    /* 음은 한꺼번에 예약해 두지 않고 울리기 직전(LOOKAHEAD 초 전)에 하나씩 예약한다.
     * 그래야 멜로디가 울리는 도중에 바닥 코드가 바뀌어도, 그 뒤의 음들은 '몇 번째 음' 순서 그대로 새 코드의 음계(도레미솔라 → 도레파솔라 …)로 울려서 코드와 부딪히지 않는다.
     * (이미 울린 음의 여운은 그대로 남는다) */
    var LOOKAHEAD = 0.15;
    notes.forEach(function (n, i) {
      var last = i === notes.length - 1;
      var tt = t0 + at * beat;
      timers.push(setTimeout(function () {
        if (cancelled) return;
        var chord = pad.on ? pad.idx : 0;                     // 지금 깔려 있는 바닥 코드 기준
        bell(WS.melody.midiOf(n.d, room.root, chord), Math.max(tt, c.currentTime), last ? 5 : 3, 0.85);
      }, Math.max(0, (tt - LOOKAHEAD - c.currentTime) * 1000)));
      timers.push(setTimeout(function () { if (!cancelled && cb && cb.onNote) cb.onNote(i); }, Math.max(0, (tt - c.currentTime) * 1000)));
      at += n.l;
    });
    var durationMs = (0.1 + at * beat) * 1000 + beat * 600;   // 마지막 음 뒤로 반 박 남짓 더
    timers.push(setTimeout(function () { if (!cancelled && cb && cb.onEnd) cb.onEnd(); }, durationMs));
    return {
      duration: durationMs,
      cancel: function () { cancelled = true; timers.forEach(clearTimeout); stopVoices(); }
    };
  }

  /* ───────────── 바닥에 깔리는 화음 ─────────────
   * 방의 으뜸음 위에 1도 · 4도 · 5도 메이저 코드를 번갈아 흘려 둔다 (멜로디와 상관없이, 아주 작게).
   *   - 모양은 조금 펼친 '근음 · 5도 · 한 옥타브 위 3도' (1도라면 도 · 솔 · 높은 미).
   *   - 코드는 대략 mix.chordSec(기본 30초)마다 바뀐다 (±CHORD_JITTER). 1도로 돌아오는 일이 조금 더 잦다.
   *   - 4도·5도는 1도보다 한 옥타브 낮게 깔린다 (높게 하면 덜 편안해서). 근음이 C3 보다 높아지는 코드는 한 옥타브 더 내린다 (BASE_MAX).
   *   - 멜로디의 음계도 코드에 맞춰 바뀐다 (melody.js 의 SCALES: 1도 도레미솔라 / 4도 도레파솔라 / 5도 레미솔라시).
   *   - 코드가 바뀔 때는 새 코드가 스며들고 이전 코드가 사라지는 크로스페이드.
   *   - 방(서버)을 옮길 때만 같은 코드의 세 소리가 새 방의 으뜸음으로 미끄러지듯 옮겨 간다 (슬라이드).
   *   - 음마다 어긋난 두 소리를 겹치고, 소리 크기가 느리게 숨 쉬듯 오르내린다. */
  var PAD_INTERVALS = [0, 7, 16];                              // 근음에서 올라간 반음 수: 근음, 5도, 높은 3도
  var CHORDS = [{ name: 'I', off: 0 }, { name: 'IV', off: 5 }, { name: 'V', off: 7 }];
  var pad = { on: false, room: null, idx: 0, cur: null, timer: 0 };
  var SLIDE = 1.2;                                             // 방을 옮길 때 음이 미끄러지는 빠르기 (시간 상수, 초. 클수록 느리게)
  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  var BASE_MAX = 48;                                           // 근음이 이보다 높으면(C3 초과) 한 옥타브 내린다
  function chordBase() {                                       // 멜로디의 도보다 한 옥타브 아래가 기준. 4도·5도는 거기서 또 한 옥타브 아래
    var b = WS.melody.midiOf(0, pad.room.root) - 12 + CHORDS[pad.idx].off - (pad.idx ? 12 : 0);
    return b > BASE_MAX ? b - 12 : b;
  }

  function buildChord(c, base) {
    var lvl = CFG.PAD_VOLUME, src = [], tones = [];
    var out = c.createGain(); out.gain.value = 0;
    var lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100; lp.Q.value = 0.4;
    out.connect(lp); lp.connect(padTrim);
    PAD_INTERVALS.forEach(function (iv, i) {
      var vg = c.createGain(); vg.gain.value = lvl; vg.connect(out);
      var lfo = c.createOscillator(), lg = c.createGain();     // 소리 크기가 11~18초 주기로 천천히 오르내린다 (음마다 주기가 달라 겹쳐 흐른다)
      lfo.frequency.value = 1 / (11 + i * 3.5); lg.gain.value = lvl * 0.55;
      lfo.connect(lg); lg.connect(vg.gain); lfo.start(); src.push(lfo);
      [['sine', -5, 1], ['triangle', 5, 0.45]].forEach(function (p) {
        var o = c.createOscillator(), pg = c.createGain();
        o.type = p[0]; o.detune.value = p[1]; o.frequency.value = mtof(base + iv); pg.gain.value = p[2];
        o.connect(pg); pg.connect(vg); o.start(); src.push(o); tones.push({ o: o, iv: iv });
      });
    });
    return { out: out, src: src, tones: tones };
  }
  function retire(chord) {                                    // 사라지게 한 뒤 소리 내는 부품을 멈춘다
    if (!chord) return;
    var now = ctx.currentTime;
    chord.out.gain.setTargetAtTime(0, now, 1.6);
    chord.src.forEach(function (s) { try { s.stop(now + 11); } catch (e) {} });
  }
  function crossfade() {                                      // 코드가 바뀔 때: 새 코드가 스며들고 이전 코드는 사라진다
    var c = ensure();
    if (!c) return;
    var chord = buildChord(c, chordBase());
    chord.out.gain.setTargetAtTime(1, c.currentTime, 1.8);
    retire(pad.cur);
    pad.cur = chord;
  }
  function slideToRoom() {                                    // 방을 옮길 때: 같은 코드의 세 소리가 새 으뜸음으로 미끄러진다
    var base = chordBase(), now = ctx.currentTime;
    pad.cur.tones.forEach(function (t) { t.o.frequency.setTargetAtTime(mtof(base + t.iv), now, SLIDE); });
  }
  function scheduleChange() {
    clearTimeout(pad.timer);
    if (!pad.on) return;
    pad.timer = setTimeout(nextChord, mix.chordSec * 1000 * rand(1 - CFG.CHORD_JITTER, 1 + CFG.CHORD_JITTER));
  }
  function nextChord() {
    var r = Math.random();
    if (pad.idx === 0) pad.idx = r < 0.5 ? 1 : 2;             // 1도에서는 4도나 5도로
    else pad.idx = r < 0.6 ? 0 : (pad.idx === 1 ? 2 : 1);     // 4도·5도에서는 대체로 1도로 돌아오고, 가끔 서로 건너간다
    crossfade();
    scheduleChange();
  }

  function padOn(room) {                                      // 시작하거나, 탭에 돌아왔거나, 방이 바뀌었을 때
    var c = ensure();
    if (!c) return;
    var roomChanged = pad.room !== room;
    pad.room = room;
    if (!pad.cur) { pad.idx = 0; crossfade(); }               // 처음에는 항상 1도 (스며들며 시작)
    else if (roomChanged) slideToRoom();                      // 방이 바뀌면 같은 코드를 새 으뜸음으로 미끄러뜨린다
    pad.cur.out.gain.setTargetAtTime(1, c.currentTime, 1.8);  // (탭에 돌아왔을 때도 여기서 다시 커진다)
    pad.on = true;
    scheduleChange();
  }
  function padOff() {                                         // 탭을 떠나 있을 때 등: 소리만 줄여 둔다 (다시 켜면 이어서)
    pad.on = false; clearTimeout(pad.timer);
    if (pad.cur && ctx) pad.cur.out.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
  }
  function padNext() { if (pad.on && pad.cur) nextChord(); }  // 테스트용: 기다리지 않고 바로 다음 코드로
  function padInfo() { return pad.on && pad.cur ? CHORDS[pad.idx].name + ' · 멜로디 음계 ' + WS.melody.scaleLabel(pad.idx) : ''; }

  function setMuted(m) {
    muted = !!m;
    applyMix();
  }

  WS.audio = {
    unlock: unlock, playMelody: playMelody,
    padOn: padOn, padOff: padOff, padNext: padNext, padInfo: padInfo,
    setMuted: setMuted, isMuted: function () { return muted; },
    ready: function () { return !!ctx && ctx.state === 'running'; },
    mix: {
      get: function () { var m = {}; for (var k in mix) m[k] = mix[k]; return m; },
      set: function (k, v) { if (k in mix && isFinite(v)) { mix[k] = +v; saveMix(); applyMix(); if (k === 'chordSec') scheduleChange(); } },
      reset: function () { for (var k in MIX_DEFAULT) mix[k] = MIX_DEFAULT[k]; saveMix(); applyMix(); scheduleChange(); },
      defaults: MIX_DEFAULT
    }
  };
})(window.WS);
