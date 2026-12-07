/* 단어 → 짧은 멜로디 (4~8음, 메이저 펜타토닉 '도레미솔라').
 *
 * ── 규칙 ──────────────────────────────────────────────────────────────
 * 1. 음높이는 자음이 정한다. 훈민정음 해례의 오음(五音) 분류를 그대로 쓴다.
 *    오음의 전통 음계 이름 궁·상·각·치·우 가 곧 펜타토닉의 다섯 음(도레미솔라)이라서, 소리 내는 자리와 음이 자연스럽게 짝이 된다.
 *      후음(ㅇ ㅎ)           = 궁 = 도
 *      아음(ㄱ ㅋ ㄲ, 받침 ㅇ) = 상 = 레
 *      설음(ㄴ ㄷ ㅌ ㄹ)      = 각 = 미
 *      치음(ㅅ ㅈ ㅊ)         = 치 = 솔
 *      순음(ㅁ ㅂ ㅍ)         = 우 = 라
 *    (된소리 ㄲ ㄸ ㅃ ㅆ ㅉ 는 예사소리와 같은 음. 받침 ㅇ 은 소리가 목구멍이 아니라 코로 나가는 아음(ㆁ)이라 '레'.
 *     겹받침은 읽히는 소리로: ㄳ→ㄱ ㄵ ㄶ→ㄴ ㄺ→ㄱ ㄻ→ㅁ ㄼ ㄽ ㄾ ㅀ→ㄹ ㄿ ㅄ→ㅂ)
 * 2. 초성과 받침이 차례로 음이 된다. 받침 음은 짧다(반 박) → 글자 구조가 그대로 리듬이 된다.
 * 3. 음이 4개보다 적으면 모음도 음으로 넣는다 (입을 크게 벌릴수록 높은 음).
 *      ㅡ ㅜ ㅠ = 도 / ㅗ ㅛ ㅓ ㅕ ㅝ = 레 / ㅣ ㅢ ㅟ ㅚ = 미 / ㅐ ㅔ ㅒ ㅖ ㅙ ㅞ = 솔 / ㅏ ㅑ ㅘ = 라
 *    그래도 4개가 안 되면 처음부터 되풀이해서 채운다 (예: '아' → 도라도라).
 * 4. 음이 8개를 넘으면(받침까지 음이 되어 넘치는 경우) 받침 음을 빼고 초성만으로 만든다. 그래야 글자마다 음이 하나씩 있어 글자가 다 보인다.
 *    (글자는 최대 8자라 초성만이면 8음을 넘지 않는다. 초성 음이 아닌 모음 글자만 있는 경우 등으로 그래도 넘치면 고르게 8개를 뽑는다.)
 *
 * 5. 저장되는 것은 '몇 번째 음인지'(0~4)뿐이고, 실제 높이는 재생할 때 바닥 화음에 맞춰 정해진다 (아래 SCALES).
 *    같은 별이 1도·4도·5도 위에서 각각 코드와 부딪히지 않는 음으로 울린다. 멜로디의 윤곽(오르내림)은 그대로다.
 *
 * 결과: { v: 규칙 버전, notes: [{ d: 0~4 (몇 번째 음), l: 길이(박) }], mode: 'consonant' | 'jamo' | 'echo' }
 * 규칙을 고치면 MELODY_VERSION 을 올린다. 저장된 별에는 만들어진 음이 그대로 들어 있어서, 옛 별은 옛 멜로디로 울린다.
 */
(function (WS) {
  'use strict';

  var MELODY_VERSION = 2, MIN_NOTES = 4, MAX_NOTES = 8;
  var NAMES = ['도', '레', '미', '솔', '라'];
  /* 코드마다 그 코드의 근음으로 만든 메이저 펜타토닉을 쓴다 (으뜸음에서 올라간 반음 수, 낮은 음부터 5개).
   *   1도 : 도 레 미 솔 라   (C 펜타토닉)
   *   4도 : 도 레 파 솔 라   (F 펜타토닉. 4도 코드의 파와 부딪히는 미 대신 파)
   *   5도 : 레 미 솔 라 시   (G 펜타토닉. 5도 코드의 시·레와 부딪히는 도를 빼고, 솔·시·레에 어울리는 라·미를 더함 = 솔 라 시 레 미)
   * 4도·5도에서도 '몇 번째 음'이 그대로 대응하므로 멜로디 윤곽은 같고, 5도에서는 전체가 온음씩 올라가 들린다. */
  var SCALES = [[0, 2, 4, 7, 9], [0, 2, 5, 7, 9], [2, 4, 7, 9, 11]];
  var SOLFEGE = { 0: '도', 2: '레', 4: '미', 5: '파', 7: '솔', 9: '라', 11: '시' };

  var CONS = {
    'ㅇ': 0, 'ㅎ': 0,
    'ㄱ': 1, 'ㅋ': 1, 'ㄲ': 1,
    'ㄴ': 2, 'ㄷ': 2, 'ㅌ': 2, 'ㄸ': 2, 'ㄹ': 2,
    'ㅅ': 3, 'ㅈ': 3, 'ㅊ': 3, 'ㅆ': 3, 'ㅉ': 3,
    'ㅁ': 4, 'ㅂ': 4, 'ㅍ': 4, 'ㅃ': 4
  };
  var FINAL_SOUND = { 'ㄳ': 'ㄱ', 'ㄵ': 'ㄴ', 'ㄶ': 'ㄴ', 'ㄺ': 'ㄱ', 'ㄻ': 'ㅁ', 'ㄼ': 'ㄹ', 'ㄽ': 'ㄹ', 'ㄾ': 'ㄹ', 'ㄿ': 'ㅂ', 'ㅀ': 'ㄹ', 'ㅄ': 'ㅂ' };
  var VOWEL = {
    'ㅡ': 0, 'ㅜ': 0, 'ㅠ': 0,
    'ㅗ': 1, 'ㅛ': 1, 'ㅓ': 1, 'ㅕ': 1, 'ㅝ': 1,
    'ㅣ': 2, 'ㅢ': 2, 'ㅟ': 2, 'ㅚ': 2,
    'ㅐ': 3, 'ㅔ': 3, 'ㅒ': 3, 'ㅖ': 3, 'ㅙ': 3, 'ㅞ': 3,
    'ㅏ': 4, 'ㅑ': 4, 'ㅘ': 4
  };

  function consDegree(c, isFinal) {
    if (isFinal) { c = FINAL_SOUND[c] || c; if (c === 'ㅇ') return 1; }   // 받침 ㅇ = 아음
    return CONS[FINAL_SOUND[c] || c];
  }

  /* 단어를 음 후보 두 줄로 푼다: cons = 자음만, full = 자음+모음 */
  function events(word) {
    var cons = [], full = [];
    WS.hangul.chars(word).forEach(function (ch) {
      var d = WS.hangul.decompose(ch);
      if (!d) return;
      /* t: 이 음에 띄울 글자 (글자의 첫 음에만. 받침·모음·되풀이 음은 null) */
      if (d.type === 'syl') {
        var o = { d: consDegree(d.cho, false), l: 1, t: ch };
        cons.push(o); full.push(o);
        full.push({ d: VOWEL[d.jung], l: 1, t: null });
        if (d.jong) {
          var f = { d: consDegree(d.jong, true), l: 0.5, t: null };
          cons.push(f); full.push(f);
        }
      } else if (d.type === 'con') {
        var s = { d: consDegree(d.c, false), l: 1, t: ch };
        cons.push(s); full.push(s);
      } else {
        full.push({ d: VOWEL[d.v], l: 1, t: ch });
      }
    });
    return { cons: cons, full: full };
  }

  function evenPick(arr, n) {                                  // 길이 arr.length 에서 처음과 끝을 포함해 고르게 n 개
    var out = [];
    for (var i = 0; i < n; i++) out.push(arr[Math.round(i * (arr.length - 1) / (n - 1))]);
    return out;
  }

  function analyze(word) {                                     // → { mode, notes: [{d, l, t}] }  (t = 그 음에 띄울 글자, 없으면 null)
    var ev = events(word), src = ev.cons, mode = 'consonant', notes;
    if (src.length > MAX_NOTES) src = src.filter(function (n) { return n.t; });      // 넘치면 받침 음을 뺀다 (글자의 첫 음만 남는다)
    if (src.length < MIN_NOTES) { src = ev.full; mode = 'jamo'; }
    if (!src.length) return null;
    if (src.length > MAX_NOTES) notes = evenPick(src, MAX_NOTES);
    else notes = src.slice();
    if (notes.length < MIN_NOTES) {
      mode = 'echo';
      var base = notes.slice();
      while (notes.length < MIN_NOTES) { var e = base[notes.length % base.length]; notes.push({ d: e.d, l: e.l, t: null }); }
    }
    return { mode: mode, notes: notes };
  }

  function build(word) {
    var a = analyze(word);
    if (!a) return null;
    return { v: MELODY_VERSION, mode: a.mode, notes: a.notes.map(function (n) { return { d: n.d, l: n.l }; }) };
  }

  /* 연주할 때 각 음 위로 띄울 글자. 음마다 하나씩: 글자의 첫 음이면 그 글자, 받침이 음이 된 경우나
   * 글자를 다 연주하고 남은 음이면 음표 기호를 무작위로. (모음이 따로 음이 된 경우도 음표)
   * 저장된 별에는 음(d, l)만 있으므로 단어에서 다시 풀어 같은 음인지 확인한다. 달라졌으면(옛 규칙 등) 글자를 앞 음부터 차례로 넣는다. */
  var MUSIC = ['♪', '♫', '♩', '♬'];
  function glyphs(word, notes) {
    var a = analyze(word), t = null, i;
    if (a && a.notes.length === notes.length) {
      t = a.notes.map(function (n) { return n.t; });
      for (i = 0; i < notes.length; i++) if (a.notes[i].d !== notes[i].d || a.notes[i].l !== notes[i].l) { t = null; break; }
    }
    if (!t) {
      var cs = WS.hangul.chars(word);
      t = notes.map(function (n, k) { return k < cs.length ? cs[k] : null; });
    }
    return t.map(function (c) { return c || MUSIC[Math.floor(Math.random() * MUSIC.length)]; });
  }

  /* 몇 번째 음(0~4) → MIDI 번호. chord: 0=1도, 1=4도, 2=5도 (생략하면 1도).
   * 으뜸음이 높은 음(F# 이상)이면 한 옥타브 내려 C4 근처 음역을 유지 */
  function midiOf(deg, root, chord) { return 60 + root - (root > 6 ? 12 : 0) + SCALES[chord || 0][deg]; }
  function scaleLabel(chord) { return SCALES[chord || 0].map(function (n) { return SOLFEGE[n]; }).join(' '); }

  WS.melody = { build: build, glyphs: glyphs, midiOf: midiOf, scaleLabel: scaleLabel, NAMES: NAMES, VERSION: MELODY_VERSION, MIN: MIN_NOTES, MAX: MAX_NOTES };
})(window.WS);
