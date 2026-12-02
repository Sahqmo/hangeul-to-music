/*
 * 글가락 변환 규칙 (DOM / 오디오 없음, 순수 로직)
 *
 *   parse(text)                  글자를 "음절 항목" 목록으로 분해
 *   schedule(items, options)     항목을 실제 음(MIDI)과 박자 위치로 변환
 *
 * 규칙을 바꾸고 싶으면 아래 RULES 영역의 표만 수정하면 된다.
 */
(function (root) {
  'use strict';

  /* ───────────── 한글 분해용 테이블 ───────────── */
  const INITIALS = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
  const MEDIALS  = ['ㅏ','ㅐ','ㅑ','ㅒ','ㅓ','ㅔ','ㅕ','ㅖ','ㅗ','ㅘ','ㅙ','ㅚ','ㅛ','ㅜ','ㅝ','ㅞ','ㅟ','ㅠ','ㅡ','ㅢ','ㅣ'];
  const FINALS   = ['','ㄱ','ㄲ','ㄳ','ㄴ','ㄵ','ㄶ','ㄷ','ㄹ','ㄺ','ㄻ','ㄼ','ㄽ','ㄾ','ㄿ','ㅀ','ㅁ','ㅂ','ㅄ','ㅅ','ㅆ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];

  /* ───────────── RULES: 초성 → 음 높이 ─────────────
   * deg : 스케일 도수(1~7). null 이면 새 음정을 정하지 않고 직전 음을 이어받음
   * oct : +1 이면 한 옥타브 위 (격음)
   * black : 쌍자음 → "스케일 밖의 음" 5개 중 몇 번째(0~4)인지. C Major 에서는 검은 건반
   *         ㄲ=C#  ㄸ=D#  ㅃ=F#  ㅆ=G#  ㅉ=A#   (blackOffsets() 참고)
   * tense : 쌍자음 → 악센트(더 세게). 길이는 일반 글자와 같다 (TENSE_STACCATO 참고)
   * soft : 여리게 (ㅎ)
   */
  const INIT_RULES = {
    'ㄱ': { deg: 1 }, 'ㅋ': { deg: 1, oct: 1 },
    'ㄴ': { deg: 2 },
    'ㄷ': { deg: 3 }, 'ㅌ': { deg: 3, oct: 1 },
    'ㄹ': { deg: 4 },
    'ㅁ': { deg: 5 },
    'ㅂ': { deg: 6 }, 'ㅍ': { deg: 6, oct: 1 },
    'ㅅ': { deg: 7 },
    'ㅈ': { deg: 7 }, 'ㅊ': { deg: 7, oct: 1 },
    'ㄲ': { black: 0, tense: true }, 'ㄸ': { black: 1, tense: true }, 'ㅃ': { black: 2, tense: true },
    'ㅆ': { black: 3, tense: true }, 'ㅉ': { black: 4, tense: true },
    'ㅇ': { deg: null },
    'ㅎ': { deg: null, soft: true },
  };
  // 쌍자음을 스타카토(소리 나는 길이를 절반으로)로도 연주할지 여부. 지금은 꺼 둠 — 칸 길이는 모음이 정하고,
  // 쌍자음은 같은 길이로 악센트만 준다. true 로 바꾸면 다시 스타카토가 붙는다.
  const TENSE_STACCATO = false;
  const TENSE = ['ㄲ', 'ㄸ', 'ㅃ', 'ㅆ', 'ㅉ'];   // 가나다 순서 = 낮은 음 → 높은 음

  /* ───────────── RULES: 중성 → 음표 길이 ─────────────
   * 모음 = 핵모음(ㅏ ㅓ ㅗ ㅜ ㅡ ㅣ) + 변형.  길이(박) = 기본값 × 변형 배율
   *
   *   핵모음 기본값 : 입이 벌어질수록 길다 (BASE_BEATS)
   *   tail (ㅣ로 끝남) : ×2     한 단계 긴 음표      ㅐ ㅔ ㅚ ㅟ ㅢ
   *   y   (ㅣ로 시작)  : ×1.5   점음표 + 꾸밈음      ㅑ ㅕ ㅛ ㅠ ㅒ ㅖ
   *   w   (ㅗ/ㅜ 시작) : ×2/3   셋잇단음표 + 슬라이드 ㅘ ㅝ ㅙ ㅞ  (핵모음은 시작 모음 ㅗ/ㅜ)
   *   slide : ㅚ ㅟ ㅢ 도 슬라이드
   *
   * 박 단위: 0.25 = 16분음표, 0.5 = 8분, 1 = 4분, 2 = 2분, 4 = 온음표
   */
  const BASE_BEATS = { 'ㅣ': 0.25, 'ㅜ': 0.25, 'ㅡ': 0.5, 'ㅗ': 0.5, 'ㅓ': 1, 'ㅏ': 2 };
  const DOT = 1.5, TRIPLET = 2 / 3, TAIL = 2;
  // 모든 모음 길이에 곱하는 값. 0.5 = 절반 (BASE_BEATS 의 ㅏ 2박 → 1박). 1 로 되돌리면 이전 길이.
  // 온음표(4박)는 이제 모음으로 만들지 않는다: 가장 긴 단일 모음 ㅐ(2박) 뒤에 ~~ 를 붙여 만든다.
  const VOWEL_SCALE = 0.5;
  const VOWEL_PARTS = {
    'ㅏ': { core: 'ㅏ' }, 'ㅓ': { core: 'ㅓ' }, 'ㅗ': { core: 'ㅗ' },
    'ㅜ': { core: 'ㅜ' }, 'ㅡ': { core: 'ㅡ' }, 'ㅣ': { core: 'ㅣ' },
    'ㅐ': { core: 'ㅏ', tail: true }, 'ㅔ': { core: 'ㅓ', tail: true },
    'ㅚ': { core: 'ㅗ', tail: true, slide: true }, 'ㅟ': { core: 'ㅜ', tail: true, slide: true },
    'ㅢ': { core: 'ㅡ', tail: true, slide: true },
    'ㅑ': { core: 'ㅏ', y: true }, 'ㅕ': { core: 'ㅓ', y: true },
    'ㅛ': { core: 'ㅗ', y: true }, 'ㅠ': { core: 'ㅜ', y: true },
    'ㅒ': { core: 'ㅏ', y: true, tail: true }, 'ㅖ': { core: 'ㅓ', y: true, tail: true },
    'ㅘ': { core: 'ㅗ', w: true, slide: true }, 'ㅝ': { core: 'ㅜ', w: true, slide: true },
    'ㅙ': { core: 'ㅗ', w: true, tail: true, slide: true }, 'ㅞ': { core: 'ㅜ', w: true, tail: true, slide: true },
  };
  // 모음에 꾸밈음(y 계열) / 슬라이드(w 계열, ㅚ ㅟ ㅢ)를 함께 붙일지 여부. 지금은 꺼 둠 (true 로 바꾸면 다시 켜짐)
  const VOWEL_ORNAMENTS = false;
  // 결과: { beats, grace(꾸밈음), slide(슬라이드) }
  const MEDIAL_RULES = {};
  for (const [v, p] of Object.entries(VOWEL_PARTS)) {
    MEDIAL_RULES[v] = {
      beats: VOWEL_SCALE * BASE_BEATS[p.core] * (p.y ? DOT : 1) * (p.w ? TRIPLET : 1) * (p.tail ? TAIL : 1),
      grace: VOWEL_ORNAMENTS && !!p.y,
      slide: VOWEL_ORNAMENTS && !!p.slide,
    };
  }

  /* 박 수 → 음표 이름 / 약어 ("8." = 점8분음표, "4³" = 4분 셋잇단음표) */
  const NOTE_VALUES = [[0.125, '32분'], [0.25, '16분'], [0.5, '8분'], [1, '4분'], [2, '2분'], [4, '온']];
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  function durationInfo(beats) {
    for (const [b, name] of NOTE_VALUES) {
      const abbr = String(4 / b);
      if (near(beats, b)) return { name: name + '음표', abbr };
      if (near(beats, b * DOT)) return { name: '점' + name + '음표', abbr: abbr + '.' };
      if (near(beats, b * TRIPLET)) return { name: name + ' 셋잇단음표', abbr: abbr + '³' };
    }
    return { name: beats + '박', abbr: String(beats) };
  }

  /* ───────────── RULES: 종성(받침) ─────────────
   * 먼저 소리 나는 대로 7대표음으로 바꾼 뒤 연주 방식을 정한다.
   */
  const FINAL_REP = {
    'ㄱ':'ㄱ','ㄲ':'ㄱ','ㅋ':'ㄱ','ㄳ':'ㄱ','ㄺ':'ㄱ',
    'ㄴ':'ㄴ','ㄵ':'ㄴ','ㄶ':'ㄴ',
    'ㄷ':'ㄷ','ㅅ':'ㄷ','ㅆ':'ㄷ','ㅈ':'ㄷ','ㅊ':'ㄷ','ㅌ':'ㄷ','ㅎ':'ㄷ',
    'ㄹ':'ㄹ','ㄼ':'ㄹ','ㄽ':'ㄹ','ㄾ':'ㄹ','ㅀ':'ㄹ',
    'ㅁ':'ㅁ','ㄻ':'ㅁ',
    'ㅂ':'ㅂ','ㅍ':'ㅂ','ㅄ':'ㅂ','ㄿ':'ㅂ',
    'ㅇ':'ㅇ',
  };
  // 종성(받침)이 연주에 영향을 줄지 여부. 지금은 꺼 둠 (길이는 모음이, 높이는 초성이 전부 정함)
  // true 로 바꾸면 아래 FINAL_KIND 의 연주 방식(스타카토·늘어짐·트릴)이 다시 적용된다.
  const FINAL_EFFECTS = false;

  /* 종성(받침) → 옥타브 이동. 소리 나는 대로의 대표음이 아니라 받침 글자 그대로 본다.
   * (ㄳ ㄺ 같은 겹받침과 아래에 없는 받침은 영향 없음) 초성의 옥타브(격음 +1)와는 더해진다. */
  const FINAL_OCTAVE = { 'ㄱ': 1, 'ㄷ': -1, 'ㅋ': 2, 'ㅌ': -2 };

  /* ㅎ 받침 → 코드: 이 글자의 음을 근음으로 한 3화음을 한 옥타브 아래에서 같은 길이로 함께 연주.
   * 스케일 안의 음이면 다이어토닉 3화음(스케일에서 한 칸씩 건너뛴 근음·3음·5음),
   * 스케일 밖의 음(쌍자음)이면 근음 위에 장3화음을 쌓는다. 받침 글자 그대로 본다(ㄶ ㅀ 같은 겹받침은 해당 없음). */
  const FINAL_CHORD = 'ㅎ';
  const CHORD_OCTAVE = -1;      // 멜로디보다 몇 옥타브 아래에서 연주할지
  const CHORD_VEL = 0.55;       // 화음의 각 음 세기 (멜로디보다 작게)
  const FINAL_KIND = {            // 대표음 → 연주 방식
    'ㄱ': 'stop', 'ㄷ': 'stop', 'ㅂ': 'stop',   // 막히는 소리 → 스타카토
    'ㄴ': 'nasalN',                              // 울리는 소리 → 늘어지며 감쇠
    'ㅁ': 'nasalM',                              //   ㅁ: 입을 닫듯 페이드아웃
    'ㅇ': 'nasalNG',                             //   ㅇ: 오래 울림
    'ㄹ': 'liquid',                              // 트릴
  };
  const BASS_DEG = { 'ㄱ':1, 'ㄴ':2, 'ㄷ':3, 'ㄹ':4, 'ㅁ':5, 'ㅂ':6, 'ㅇ':7 };  // 받침 베이스 레이어
  const ALIGN_EPS = 1e-6;          // ~ 정렬에서 "그리드 위인가"를 판단할 때 허용하는 오차(박)
  const NASAL_STRETCH = 1.5;      // 울리는 받침의 길이 배수
  const GRACE_BEATS = 0.125;      // 꾸밈음 길이
  const TRILL_STEP = 0.125;       // 트릴 한 번 길이

  /* ───────────── 스케일 ───────────── */
  const SCALES = {
    major:       { name: 'Major (장음계)',            steps: [0, 2, 4, 5, 7, 9, 11] },
    minor:       { name: 'Natural Minor (단음계)',    steps: [0, 2, 3, 5, 7, 8, 10] },
    harmonic:    { name: 'Harmonic Minor',            steps: [0, 2, 3, 5, 7, 8, 11] },
    dorian:      { name: 'Dorian',                    steps: [0, 2, 3, 5, 7, 9, 10] },
    phrygian:    { name: 'Phrygian',                  steps: [0, 1, 3, 5, 7, 8, 10] },
    lydian:      { name: 'Lydian',                    steps: [0, 2, 4, 6, 7, 9, 11] },
    mixolydian:  { name: 'Mixolydian',                steps: [0, 2, 4, 5, 7, 9, 10] },
    majPent:     { name: 'Major Pentatonic (5음)',    steps: [0, 2, 4, 7, 9] },
    minPent:     { name: 'Minor Pentatonic (5음)',    steps: [0, 3, 5, 7, 10] },
    blues:       { name: 'Blues (6음)',               steps: [0, 3, 5, 6, 7, 10] },
    wholeTone:   { name: 'Whole Tone (6음)',          steps: [0, 2, 4, 6, 8, 10] },
  };
  const NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];

  /* 쌍자음에 대응하는 "스케일 밖의 음" 5개 (으뜸음에서 올라간 반음 수).
   * 7음 스케일은 스케일 밖의 음이 정확히 5개라 그대로 쓰고(C Major → 1,3,6,8,10 = 검은 건반),
   * 5·6음 스케일은 스케일 밖의 음이 더 많아서 고르게 5개를 뽑는다. */
  function blackOffsets(scaleKey) {
    const steps = SCALES[scaleKey].steps;
    const out = [];
    for (let s = 1; s < 12; s++) if (!steps.includes(s)) out.push(s);
    const m = out.length;
    if (m <= 5) return [0, 1, 2, 3, 4].map((i) => out[i % m]);
    return [0, 1, 2, 3, 4].map((i) => out[Math.round((i * (m - 1)) / 4)]);
  }
  const noteName = (midi) => NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);

  /* 3화음 이름 (근음 + 3음·5음 간격으로 판정): Cmaj, Emin, Bdim, Caug */
  function chordName(midis) {
    const [r, t, f] = midis;
    const i3 = (((t - r) % 12) + 12) % 12, i5 = (((f - r) % 12) + 12) % 12;
    const q = i3 === 4 && i5 === 7 ? 'maj' : i3 === 3 && i5 === 7 ? 'min' : i3 === 3 && i5 === 6 ? 'dim'
            : i3 === 4 && i5 === 8 ? 'aug' : '(?)';      // 5음·6음 스케일에서는 일반 3화음이 아닐 수 있다
    return NOTE_NAMES[((r % 12) + 12) % 12] + q;
  }

  /* ───────────── 분해 ───────────── */
  function decompose(ch) {
    const code = ch.charCodeAt(0);
    if (code >= 0xAC00 && code <= 0xD7A3) {
      const c = code - 0xAC00;
      return {
        initial: INITIALS[Math.floor(c / 588)],
        medial: MEDIALS[Math.floor((c % 588) / 28)],
        final: FINALS[c % 28],
      };
    }
    if (INIT_RULES[ch]) return { initial: ch, medial: null, final: '' };   // ㅋㅋㅋ, ㅎㅎ
    if (MEDIAL_RULES[ch]) return { initial: 'ㅇ', medial: ch, final: '' };  // ㅠㅠ, ㅜㅜ
    return null;
  }

  /* ───────────── 1단계: 글자 → 항목 ───────────── */
  function parse(text) {
    const items = [];
    let prev = { deg: 0, oct: 0 };
    let prevCh = '';
    const lastSyl = () => { for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'syl') return items[i]; return null; };
    const rest = (ch, beats, kind) => items.push({ kind: kind || 'rest', ch, beats });

    for (const ch of String(text)) {
      if (ch === '\r') continue;
      const d = decompose(ch);

      if (d) {
        const ir = INIT_RULES[d.initial];
        const vr = d.medial ? MEDIAL_RULES[d.medial] : { beats: 0.5 };
        const rep = d.final ? FINAL_REP[d.final] : '';
        let pitch;
        if (ir.black != null) pitch = { deg: 0, oct: 0, black: ir.black, shift: 0 };              // 쌍자음: 스케일 밖의 음
        else if (ir.deg == null) pitch = { deg: prev.deg, oct: prev.oct, black: prev.black ?? null, shift: prev.shift || 0 };  // ㅇ ㅎ: 직전 음
        else pitch = { deg: ir.deg - 1, oct: ir.oct || 0, black: null, shift: 0 };
        const finalOct = FINAL_OCTAVE[d.final] || 0;             // 받침이 옮기는 옥타브
        pitch = { ...pitch, oct: pitch.oct + finalOct };
        prev = pitch;                                            // ㅇ·ㅎ 이 반복하는 음은 실제로 울린 음(옥타브 이동 포함)
        items.push({
          kind: 'syl', ch, deg: pitch.deg, oct: pitch.oct, black: pitch.black, shift: pitch.shift, finalOct,
          chord: d.final === FINAL_CHORD,
          beats: vr.beats, grace: !!vr.grace, slide: !!vr.slide,
          tense: !!ir.tense, soft: !!ir.soft, accent: false,
          finalKind: FINAL_EFFECTS && rep ? FINAL_KIND[rep] : null,
          bassDeg: rep ? BASS_DEG[rep] : null,
          jamo: [d.initial, d.medial, d.final].filter(Boolean).join(' + '),
        });
      } else if (ch === ' ') {
        rest(' ', 0.5);
      } else if (ch === ',') {
        rest(',', 1);
      } else if (ch === '\n') {
        rest('', 2, 'break');
      } else if (ch === '.' || ch === '…') {
        if (prevCh !== '.' && prevCh !== '…') {
          // 마침표: 으뜸음으로 해소하고 쉼
          items.push({ kind: 'syl', ch: '.', deg: 0, oct: 0, beats: 1, grace: false, slide: false,
                       tense: false, soft: false, accent: false, finalKind: null, bassDeg: null, jamo: '마침표 → 으뜸음' });
          prev = { deg: 0, oct: 0 };
          rest('', 1);
        }
      } else if (ch === '?') {
        const l = lastSyl();
        if (l) {
          if (l.black != null) l.shift = (l.shift || 0) + 1;   // 쌍자음 음은 반음 올림
          else l.deg += 1;                                       // 그 외는 스케일에서 한 칸 올림
          l.raised = true;
          prev = { deg: l.deg, oct: l.oct, black: l.black, shift: l.shift || 0 };
        }
        rest('?', 1);
      } else if (ch === '!') {
        const l = lastSyl();
        if (l) l.accent = true;
        rest('!', 1);
      } else if (ch === '~' || ch === '～' || ch === '〜') {
        items.push({ kind: 'align', ch: '', beats: 0 });   // 화면에는 칩이 없고, schedule() 이 직전 음을 늘린다
      } else if (/[a-zA-Z]/.test(ch)) {
        const deg = (ch.toLowerCase().charCodeAt(0) - 97) % 7;
        prev = { deg, oct: 0 };
        items.push({ kind: 'syl', ch, deg, oct: 0, beats: 0.5, grace: false, slide: false, tense: false,
                     soft: false, accent: false, finalKind: null, bassDeg: null, jamo: '알파벳 → ' + (deg + 1) + '도' });
      } else if (/[0-9]/.test(ch)) {
        const deg = Number(ch) % 7;
        prev = { deg, oct: 0 };
        items.push({ kind: 'syl', ch, deg, oct: 0, beats: 0.5, grace: false, slide: false, tense: false,
                     soft: false, accent: false, finalKind: null, bassDeg: null, jamo: '숫자 → ' + (deg + 1) + '도' });
      }
      // 그 외 문자(이모지, 기호 등)는 무시
      prevCh = ch;
    }
    return items;
  }

  /* ───────────── 2단계: 항목 → 음 ─────────────
   * options: { scale, rootPc (0=C … 11=B), bass (boolean, 받침 베이스 레이어 — 기본 꺼짐),
   *            grid (~ 기호가 맞출 그리드 간격, 박 단위. 기본 1 = 4분음표) }
   * 반환: { slots, totalBeats }
   *   slot.notes[] = { off, dur, midi, vel, shape, slideFrom?, bass? }  (박 단위)
   */
  function schedule(items, options) {
    const o = Object.assign({ scale: 'major', rootPc: 0, bass: false, grid: 1 }, options);
    if (!(o.grid > 0)) o.grid = 1;
    const steps = SCALES[o.scale].steps;
    const n = steps.length;
    const rootMidi = 60 + o.rootPc - (o.rootPc >= 7 ? 12 : 0);
    const blackOffs = blackOffsets(o.scale);
    // abs: 스케일 안에서의 절대 위치 (0 = 으뜸음, n = 한 옥타브 위 으뜸음)
    const midiOf = (abs) => {
      const oct = Math.floor(abs / n);
      const pc = ((abs % n) + n) % n;
      return rootMidi + 12 * oct + steps[pc];
    };

    let t = 0;
    const slots = [];
    for (const it of items) {
      const slot = { item: it, startBeat: t, notes: [], midi: null };

      /* ~ : 직전 항목을 "다음" 그리드 선까지 늘려서, 다음 글자가 그리드 위에서 시작하게 한다.
       *  - 지금 그리드 위가 아니면 바로 다음 선까지, 이미 그리드 위(끝)이면 한 칸 더 늘어난다.
       *    그래서 ~ 를 겹쳐 쓰면 한 칸씩 계속 늘어난다 (온음표 = ㅐ(2박)~~ → 2+1+1).
       *  - 직전이 음(글자)이면 그 음(화음 포함)이 이어지고, 쉼이면 쉼이 길어진다. 맨 앞이면 무시.
       *  - 셋잇단음표 등으로 생긴 부동소수점 오차는 ALIGN_EPS 로 흡수한다. */
      if (it.kind === 'align') {
        let prevSlot = null;                                  // 앞의 ~ 는 건너뛰고 실제 음/쉼을 찾는다
        for (let i = slots.length - 1; i >= 0; i--) if (slots[i].item.kind !== 'align') { prevSlot = slots[i]; break; }
        const target = (Math.floor(t / o.grid + ALIGN_EPS) + 1) * o.grid;
        const extra = target - t;
        if (prevSlot) {
          if (prevSlot.item.kind === 'syl') {
            for (const nt of prevSlot.notes) if (nt.off + nt.dur >= prevSlot.beats - ALIGN_EPS) nt.dur += extra;   // 꾸밈음 제외, 끝까지 울리는 음만
            prevSlot.stretch = (prevSlot.stretch || 0) + extra;
          }
          prevSlot.beats += extra;
          prevSlot.endBeat += extra;
          t = target;
        }
        slot.beats = 0; slot.startBeat = slot.endBeat = t;
        slots.push(slot);
        continue;
      }

      if (it.kind === 'syl') {
        // 음높이: 쌍자음이면 스케일 밖의 음(반음 단위), 아니면 스케일 안의 음
        const chroma = it.black != null;
        const abs = it.deg + n * it.oct;
        const mainMidi = chroma ? rootMidi + blackOffs[it.black] + (it.shift || 0) + 12 * it.oct : midiOf(abs);
        const belowMidi = chroma ? mainMidi - 1 : midiOf(abs - 1);   // 꾸밈음·슬라이드의 출발음
        const aboveMidi = chroma ? mainMidi + 1 : midiOf(abs + 1);   // 트릴의 윗음
        const fk = it.finalKind;
        const nasal = fk && fk.startsWith('nasal');
        const len = it.beats * (nasal ? NASAL_STRETCH : 1);

        let vel = it.soft ? 0.45 : 0.8;
        if (it.tense || it.accent) vel = 1;
        if (it.accent && it.soft) vel = 0.8;

        let shape = { nasalN: 'decay', nasalM: 'fade', nasalNG: 'ring' }[fk];
        if (!shape) shape = (fk === 'stop' || (TENSE_STACCATO && it.tense)) ? 'staccato' : 'normal';

        let off = 0;
        if (it.grace) {
          slot.notes.push({ off: 0, dur: GRACE_BEATS, midi: belowMidi, vel: vel * 0.6, shape: 'normal' });
          off = GRACE_BEATS;
        }
        const mainDur = len - off;
        const slideFrom = it.slide ? belowMidi : null;

        if (fk === 'liquid') {
          const first = mainDur * 0.5;
          slot.notes.push({ off, dur: first, midi: mainMidi, vel, shape, slideFrom, chroma });
          let pos = off + first, up = true;
          while (pos < len - 1e-6) {
            const d = Math.min(TRILL_STEP, len - pos);
            slot.notes.push({ off: pos, dur: d, midi: up ? aboveMidi : mainMidi, vel: vel * 0.85, shape: 'normal', chroma });
            pos += d; up = !up;
          }
        } else {
          slot.notes.push({ off, dur: mainDur, midi: mainMidi, vel, shape, slideFrom, chroma });
        }

        if (o.bass && it.bassDeg) {
          slot.notes.push({ off: 0, dur: len, midi: midiOf(it.bassDeg - 1 - n), vel: 0.7, shape: 'normal', bass: true });
        }
        // ㅎ 받침: 멜로디 음을 근음으로 한 3화음 (한 옥타브 아래, 멜로디와 같은 길이로 동시에)
        if (it.chord) {
          const midis = chroma
            ? [mainMidi + 12 * CHORD_OCTAVE, mainMidi + 12 * CHORD_OCTAVE + 4, mainMidi + 12 * CHORD_OCTAVE + 7]
            : [0, 2, 4].map((k) => midiOf(abs + n * CHORD_OCTAVE + k));
          for (const m of midis) slot.notes.push({ off: 0, dur: len, midi: m, vel: CHORD_VEL, shape: 'normal', chord: true });
          slot.chord = { name: chordName(midis), midis };
        }
        slot.midi = mainMidi;
        slot.beats = len;
        t += len;
      } else {
        slot.beats = it.beats;
        t += it.beats;
      }
      slot.endBeat = t;
      slots.push(slot);
    }
    return { slots, totalBeats: t };
  }

  /* ───────────── 리듬 반주 (4/4 박자) ─────────────
   * 반환: { events: [{ beat, type, accent }], beats }
   *   type: 'click' | 'kick' | 'snare' | 'hat'
   *   beats: 반주를 포함한 전체 길이 (마디 단위로 올림)
   */
  const DRUM_PATTERN = { kick: [0, 4, 5], snare: [2, 6] };   // 8분음표 칸(0~7) 기준, 하이햇은 매 칸
  function rhythm(mode, totalBeats) {
    const bars = Math.ceil(totalBeats / 4);
    const events = [];
    if (mode === 'metronome') {
      for (let b = 0; b < bars * 4; b++) events.push({ beat: b, type: 'click', accent: b % 4 === 0 });
    } else if (mode === 'drums8') {
      for (let bar = 0; bar < bars; bar++) {
        for (let step = 0; step < 8; step++) {
          const beat = bar * 4 + step / 2;
          events.push({ beat, type: 'hat', accent: step % 2 === 0 });
          if (DRUM_PATTERN.kick.includes(step)) events.push({ beat, type: 'kick', accent: step === 0 });
          if (DRUM_PATTERN.snare.includes(step)) events.push({ beat, type: 'snare', accent: false });
        }
      }
    } else {
      return { events, beats: totalBeats };
    }
    return { events, beats: bars * 4 };
  }

  const api = { parse, schedule, rhythm, decompose, noteName, durationInfo, blackOffsets, TENSE, MEDIALS, VOWEL_PARTS, SCALES, NOTE_NAMES, INIT_RULES, MEDIAL_RULES, FINAL_REP, FINAL_KIND };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HM = api;
})(typeof window !== 'undefined' ? window : globalThis);
