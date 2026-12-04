/*
 * 가락글 변환 규칙 (DOM / 오디오 없음, 순수 로직)
 *
 *   parse(text, {free})          글자를 "음절 항목" 목록으로 분해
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
   * ㄱ ㄴ ㄷ ㄹ ㅁ ㅂ ㅅ = 도 레 미 파 솔 라 시 (1~7도), 그 한 옥타브 위가 ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ (같은 순서로 도′ 레′ 미′ 파′ 솔′ 라′ 시′).
   * 간단 모드에서는 4도·7도(파·시)가 길게 울리지 않고 이웃 음으로 접힌다 (ORNAMENT_DEGREES 참고): ㄹ→솔, ㅅ→위의 도, ㅋ→솔′, ㅎ→위의 도′.
   * 쌍자음 ㄲ ㄸ ㅃ ㅆ ㅉ 는 자유 모드에서 "스케일 밖의 음" 5개이고(옥타브 이동 없음), 간단 모드에서는 ㄱ ㄷ ㅂ ㅅ ㅈ 와 같은 음을 악센트로 친다.
   *
   * deg : 스케일 도수(1~7)
   * oct : +1 이면 한 옥타브 위
   * resolve : 접는 방향을 직접 정함 (-1 = 한 도수 아래). 지금 쓰는 초성은 없음
   * black : 쌍자음 → "스케일 밖의 음" 5개 중 몇 번째(0~4)인지. C Major 에서는 검은 건반
   *         ㄲ=C#  ㄸ=D#  ㅃ=F#  ㅆ=G#  ㅉ=A#   (blackOffsets() 참고)
   * alias : (쌍자음) 간단 모드에서 대신 따르는 초성
   * tense : 쌍자음 → 악센트(더 세게). 길이는 일반 글자와 같다 (TENSE_STACCATO 참고)
   * soft : 여리게 (지금 쓰는 초성은 없음)
   * (이음·쉼은 이제 초성이 아니라 종성의 효과다: FINAL_FX 의 tie · rest)
   */
  const INIT_RULES = {
    'ㄱ': { deg: 1 }, 'ㄴ': { deg: 2 }, 'ㄷ': { deg: 3 }, 'ㄹ': { deg: 4 }, 'ㅁ': { deg: 5 }, 'ㅂ': { deg: 6 }, 'ㅅ': { deg: 7 },
    'ㅇ': { deg: 1, oct: 1 }, 'ㅈ': { deg: 2, oct: 1 }, 'ㅊ': { deg: 3, oct: 1 }, 'ㅋ': { deg: 4, oct: 1 },
    'ㅌ': { deg: 5, oct: 1 }, 'ㅍ': { deg: 6, oct: 1 }, 'ㅎ': { deg: 7, oct: 1 },
    'ㄲ': { black: 0, tense: true, alias: 'ㄱ' }, 'ㄸ': { black: 1, tense: true, alias: 'ㄷ' }, 'ㅃ': { black: 2, tense: true, alias: 'ㅂ' },
    'ㅆ': { black: 3, tense: true, alias: 'ㅅ' }, 'ㅉ': { black: 4, tense: true, alias: 'ㅈ' },
  };
  // 쌍자음을 스타카토(소리 나는 길이를 절반으로)로도 연주할지 여부. 지금은 꺼 둠 — 칸 길이는 모음이 정하고,
  // 쌍자음은 같은 길이로 악센트만 준다. true 로 바꾸면 다시 스타카토가 붙는다.
  const TENSE_STACCATO = false;
  /* 불러올 수 있는(적용되는) 초성. 여기에 없는 초성의 글자는 입력해도 읽히지 않고 무시된다
   * (소리·길이·쉼이 모두 없음, 영문·기호처럼 건너뜀). 지금은 열아홉 초성 전부를 쓴다.
   * 일부를 잠시 꺼 두고 싶으면 이 목록에서 빼면 된다. */
  const ENABLED_INITIALS = new Set(INITIALS);
  const TENSE = ['ㄲ', 'ㄸ', 'ㅃ', 'ㅆ', 'ㅉ'];   // 가나다 순서 = 낮은 음 → 높은 음

  /* 꾸밈음(4도·7도의 해소): 도수는 0부터 센 번호의 7로 나눈 나머지 (3 = 4도, 6 = 7도).
   * 꾸밈음 = 그 음을 스친 뒤 이웃 음으로 해소되는 두 음. 해소된 음이 글자의 음(코드의 근음)이다.
   * 글자 길이의 ORN_FRACTION 만큼 (최대 ORN_MAX_BEATS) 약하게 스치고, ORN_MIN_BEATS 보다 짧은 글자는 꾸밈음 없이 해소 음만 친다. */
  const ORNAMENT_DEGREES = new Set([3, 6]);
  // 꾸밈음 소리를 실제로 낼지 여부. 지금은 꺼 둠 = "접기": 4도·7도는 스치지 않고 해소된 음(ㄹ→솔, ㅅ→높은 도, ㅈ·ㅊ→라)만 친다.
  // true 로 바꾸면 다시 파·시를 짧게 스친 뒤 해소된다.
  const ORNAMENT_PLAY = false;
  const ORN_FRACTION = 1 / 3, ORN_MAX_BEATS = 0.25, ORN_MIN_BEATS = 0.5, ORN_VEL = 0.6;
  const mod7 = (i) => ((i % 7) + 7) % 7;
  // 도수(0부터)로 음을 정한다: { deg: 울리는 음, gdeg: 먼저 스치는 음 | null }
  // free(자유 모드) 이면 접지 않는다: 4도·7도도 그 도수 그대로 울리고 resolve(접는 방향을 직접 정한 경우)도 무시한다
  function degreePitch(idx, resolve, free) {
    if (free) return { deg: idx, gdeg: null };
    if (resolve) return { deg: idx + resolve, gdeg: idx };
    if (ORNAMENT_DEGREES.has(mod7(idx))) return { deg: idx + 1, gdeg: idx };
    return { deg: idx, gdeg: null };
  }
  // ? : 한 칸 올림. 4도·7도 자리는 건너뛴다. 꾸밈음이 붙은 글자는 꾸밈음도 같은 폭만큼 올린다.
  function raiseStep(it, free) {
    let step = 1;
    while (!free && ORNAMENT_DEGREES.has(mod7(it.deg + step))) step++;
    it.deg += step;
    if (it.gdeg != null) it.gdeg += step;
  }

  /* ───────────── RULES: 중성 → 음표 길이 ─────────────
   * 길이를 받은 모음은 아래 열 개뿐이고, 나머지 모음은 모두 8분음표다.
   *
   *   음표  : ㅣ = 16분 · ㅏ = 8분 · ㅓ = 4분 · ㅗ = 2분 · ㅜ = 온음표 (NOTE_VOWEL)
   *   점음표 : y 반모음이 붙은 ㅑ ㅕ ㅛ ㅠ = 위 핵모음(ㅏ ㅓ ㅗ ㅜ)의 점음표 (×1.5)  ㅑ = 점8분 · ㅕ = 점4분 · ㅛ = 점2분 · ㅠ = 점온음표
   *           ㅣ 에는 y 가 붙은 모음이 없어서 점16분음표는 ㅢ 가 예외로 맡는다 (DOTTED_16_VOWEL)
   *   그 밖 : ㅡ ㅐ ㅔ ㅚ ㅟ ㅒ ㅖ ㅘ ㅝ ㅙ ㅞ = 8분음표 (OTHER_BEATS)
   *   셋잇단음표는 지금 쓰지 않는다 (durationInfo 가 이름을 붙일 줄은 안다).
   *
   * 박 단위: 0.25 = 16분음표, 0.5 = 8분, 1 = 4분, 2 = 2분, 4 = 온음표
   */
  const NOTE_VOWEL = { 'ㅣ': 0.25, 'ㅏ': 0.5, 'ㅓ': 1, 'ㅗ': 2, 'ㅜ': 4 };
  const DOT = 1.5, TRIPLET = 2 / 3;
  const DOTTED_16_VOWEL = 'ㅢ';
  const OTHER_BEATS = 0.5;
  // 모음 없이 길이를 정해야 하는 음(영문·숫자, ㅋㅋ 같은 자모 단독)의 길이: 4분.
  const PLAIN_BEATS = 1;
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
  // 결과: { beats, kind('note' 음표 | 'dotted' 점음표 | 'other' 그 밖), grace(꾸밈음), slide(슬라이드) }
  const MEDIAL_RULES = {};
  for (const [v, p] of Object.entries(VOWEL_PARTS)) {
    let beats = OTHER_BEATS, kind = 'other';
    if (NOTE_VOWEL[v] != null) { beats = NOTE_VOWEL[v]; kind = 'note'; }
    else if (v === DOTTED_16_VOWEL) { beats = NOTE_VOWEL['ㅣ'] * DOT; kind = 'dotted'; }
    else if (p.y && !p.tail) { beats = NOTE_VOWEL[p.core] * DOT; kind = 'dotted'; }
    MEDIAL_RULES[v] = { beats, kind, grace: VOWEL_ORNAMENTS && !!p.y, slide: VOWEL_ORNAMENTS && !!p.slide };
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
   * 받침 글자 그대로 본다 (소리 나는 대로의 대표음으로 묶지 않는다). 한 글자에는 효과가 하나이고, 아래 표에 없는 받침은 효과가 없다.
   *
   * 효과 이름
   *   oct: n      옥타브를 n 만큼 옮김 (초성의 옥타브와 합산)
   *   semi: n     반음 n 만큼 올림(+) / 내림(−). 스케일 밖의 음이 된다
   *   staccato    소리 나는 길이를 STACCATO_BEATS 로 줄이고 글자의 남은 길이는 쉼
   *   vibrato     비브라토
   *   legato      바로 앞의 음에서 이 음으로 미끄러져 들어온다 (바로 앞이 음일 때만) (지금 배정 없음)
   *   grace: n    이 음의 n 반음 아래 꾸밈음. 글자 길이 안의 머리 부분(GRACE_BEATS, 글자가 짧으면 절반)에서 치므로 길이는 늘지 않는다
   *   chord: N    스케일(조성)의 N도 위에 쌓은 다이어토닉 3화음을 멜로디 한 옥타브 아래에서 같은 길이로 함께 연주.
   *               "으" + 코드 받침(읅 읆 …)이면 멜로디 음 없이 코드만 친다(kind 'chord'). 코드 옥타브는 바로 뒤에 붙인 으+옥타브 받침(윽 읔 읃 읕)이 옮긴다
   *   modulate    전조: 이 글자의 음이 이 글자 다음부터 으뜸음이 된다 (스케일 종류는 그대로, 이 글자 자신은 옛 조로 연주)
   *   rest        글자가 쉼표가 된다: 초성을 무시하고 모음 길이만큼 쉰다
   *   tie         연음: 초성을 무시하고 앞 음을 모음 길이만큼 이어 늘인다
   *   half        길이 절반 (지금 배정 없음)
   *   unfold      접지 않은 원래 음 — ㄹ ㅅ 처럼 4도·7도가 접히는 글자만 (지금 배정 없음)
   */
  const FINAL_FX = {
    'ㄱ': { oct: 1 }, 'ㅋ': { oct: 2 }, 'ㄷ': { oct: -1 }, 'ㅌ': { oct: -2 },
    'ㅍ': { semi: 1 }, 'ㅂ': { semi: -1 },
    'ㅅ': { staccato: true }, 'ㄹ': { vibrato: true },
    'ㅈ': { grace: 1 }, 'ㅊ': { grace: 2 },
    'ㅎ': { rest: true }, 'ㅁ': { tie: true },
    'ㄺ': { chord: 1 }, 'ㄻ': { chord: 2 }, 'ㄼ': { chord: 3 }, 'ㄽ': { chord: 4 }, 'ㄾ': { chord: 5 }, 'ㄿ': { chord: 6 }, 'ㅀ': { chord: 7 },
    'ㄳ': { modulate: true },
  };
  // 종성(받침) 기능 전체 스위치. false 이면 어떤 받침이 붙어도 연주가 달라지지 않는다.
  const FINALS_ENABLED = true;
  const STACCATO_BEATS = 0.25;
  const CHORD_OCTAVE = -1;      // 코드를 멜로디보다 몇 옥타브 아래에서 연주할지
  const CHORD_VEL = 0.55;       // 화음의 각 음 세기 (멜로디보다 작게)
  const CHORD_ONLY_VEL = 0.7;   // 멜로디 없이 코드만 있는 글자(으+ㄺ…)의 각 음 세기

  /* 붙여 쓰기: "으" 글자(ㅇ 초성 + ㅡ 중성)에 받침을 붙이면 새 음 없이, 소리 나는 글자 바로 뒤에 붙은 "으+받침" 이 그 받침의 효과를 앞 글자의 음에 더한다.
   * 예) 가읔 = 가(도)에 ㄱ(+1옥타브)을 더함. 길이는 늘지 않는다(길이 0).
   *   - 효과는 더해진다: 옥타브·반음은 합산, 나머지는 켜짐(꾸밈음·코드는 마지막 것이 우선). 이어서 으+받침을 더 붙여도 같은 앞 글자에 더해진다.
   *   - 쉼표·연음처럼 글자 자신의 시간을 쓰는 받침과, 효과 없는 받침은 붙지 않는다(그냥 소리 나는 글자 "으"로 읽힌다).
   *   - 사이에 공백·기호가 끼거나 앞이 소리 나는 글자가 아니면 붙지 않는다. */
  const ATTACH_INITIAL = 'ㅇ', ATTACH_MEDIAL = 'ㅡ';
  const attachable = (fx) => !!fx && !fx.rest && !fx.tie;
  function applyFinalFx(it, fx) {
    // 코드(으+ㄺ… 코드만 있는 글자, 또는 코드 받침 글자)에 붙은 옥타브 받침(윽 읔 읃 읕)은 코드의 옥타브를 옮긴다. 멜로디 음은 그대로.
    // 코드만 있는 글자에는 옥타브 말고는 더할 것이 없다.
    if (it.kind === 'chord') { if (fx.oct) it.chordOct += fx.oct; return; }
    if (fx.oct && it.chordDeg) { it.chordOct += fx.oct; return; }
    if (fx.oct) { it.oct += fx.oct; it.finalOct += fx.oct; }
    if (fx.semi) { it.shift = (it.shift || 0) + fx.semi; it.finalSemi += fx.semi; }
    if (fx.staccato) it.staccato = true;
    if (fx.vibrato) it.vibrato = true;
    if (fx.legato) it.legato = true;
    if (fx.grace) it.graceSemi = fx.grace;
    if (fx.chord) it.chordDeg = fx.chord;
    if (fx.modulate) it.modulate = true;
    if (fx.half) it.half = true;
    if (fx.unfold && it.gdeg != null) { it.deg = it.gdeg; it.gdeg = null; it.unfolded = true; }   // 접히는 글자만
  }
  /* ───────────── RULES: 쉼 · 구간 기호 ─────────────
   * 띄어쓰기와 문장 부호(, . … ? !)는 쉼이 아니다(길이 없음). 쉼은 ~ (다음 마디 첫 박까지)로만 만든다. 줄바꿈은 화면에서 줄만 나눈다.
   */
  const BAR_BEATS = 4;            // 4/4 박자의 한 마디. ~ 는 다음 마디 첫 박까지 쉰다
  const MAX_REPEAT = 99;          // 중괄호의 (N) 으로 정할 수 있는 최대 반복 횟수
  const MAX_UNROLLED = 20000;     // 반복을 겹겹이 써서 연주 순서가 지나치게 길어지는 것을 막는 한도(항목 수)
  const LEN_NATURAL_MEDIAL = 'ㅡ'; // 소괄호 글자의 중성이 이것이면 길이를 고정하지 않고 각 글자가 적힌 모음 길이 그대로 연주한다
  /* 구간 기호. group 이 같은 것끼리 짝을 짓는다.
   *   따옴표(큰·작은) : 구간 표시 — 안쪽에 소괄호로 감싼 ㅇ 초성 글자 (아) 를 쓰면, 그 다음부터 다음 (아) 가 나오기 전까지
   *                     모든 음표·쉼의 길이를 그 글자 모음의 길이로 고정한다. 중성이 ㅡ 이면 (으) 고정 없이 각 글자의 원래 모음 길이.
   *                     소괄호가 나오기 전(따옴표의 처음)도 원래 모음 길이다.
   *                     그 글자의 받침이 ㄱ ㅋ ㄷ ㅌ(옥타브) ㅍ ㅂ(반음)이면 같은 구간의 모든 음에 그 음정 변화도 적용한다.
   *                     표시가 나올 때마다 길이와 음정 변화가 통째로 바뀐다 (받침 없는 (아) 는 음정 변화를 없앤다).
   *   중괄호 { }      : 반복 — 안쪽에 (숫자) 가 없으면 무한 반복: 정지할 때까지 안쪽을 되풀이 (} 뒤는 연주되지 않는다).
   *                     (N) 이 있으면 안쪽을 N 번 연주하고 다음으로 넘어간다. 중괄호를 겹쳐 쓸 수 있다:
   *                     {{가나(2)}{다라(3)}} = 가나 두 번, 다라 세 번을 한 바퀴로 해서 무한 반복.
   *   [숫자 …]        : 병렬 트랙 — [ 바로 뒤의 첫 글자가 숫자(0~9)이면 그 숫자가 트랙 번호. 번호가 다른 블록 [1 …] [2 …] 는 이어 붙지 않고
   *                     같은 박에서 동시에 연주한다. 번호가 같은 블록은 그 트랙 안에서 차례로 이어진다.
   *                     (공백·줄바꿈만 사이에 둔 블록들이 한 묶음. 묶음이 끝나면 가장 긴 트랙이 끝난 박에서 다음 글이 이어진다.)
   *                     번호가 가장 작은 트랙이 "멜로디 줄"(slots), 나머지는 병렬 트랙(parSlots). 트랙 안의 중괄호는 그대로 적용된다:
   *                     {(N)} 은 그 트랙에서 N번 연주하고, 무한 반복 { } 는 그 트랙만 정지할 때까지 되풀이한다(다른 트랙은 한 번만 연주).
   *                     트랙 블록 안의 다른 트랙 블록은 같은 트랙으로 합친다.
   * side: 곧은 따옴표(" ')는 여는 글자와 닫는 글자가 같아서 'toggle' (열려 있으면 닫고, 아니면 연다) */
  const MARKS = {
    '"': { group: 'dq', side: 'toggle' }, '“': { group: 'dq', side: 'open' }, '”': { group: 'dq', side: 'close' },
    "'": { group: 'sq', side: 'toggle' }, '‘': { group: 'sq', side: 'open' }, '’': { group: 'sq', side: 'close' },
    '{': { group: 'br', side: 'open' }, '}': { group: 'br', side: 'close' },       // 무한 반복
    '｛': { group: 'br', side: 'open' }, '｝': { group: 'br', side: 'close' },
    ']': { group: 'tr', side: 'close' }, '］': { group: 'tr', side: 'close' },       // 트랙 블록의 끝 (여는 쪽은 [숫자 — parse 가 따로 읽는다)
  };
  const ALIGN_EPS = 1e-6;          // ~ 에서 "마디 위인가"를 판단할 때 허용하는 오차(박)
  const GRACE_BEATS = 0.125;      // 꾸밈음 길이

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
  function chordQuality(midis) {
    const [r, t, f] = midis;
    const i3 = (((t - r) % 12) + 12) % 12, i5 = (((f - r) % 12) + 12) % 12;
    return i3 === 4 && i5 === 7 ? 'maj' : i3 === 3 && i5 === 7 ? 'min' : i3 === 3 && i5 === 6 ? 'dim'
         : i3 === 4 && i5 === 8 ? 'aug' : '(?)';      // 5음·6음 스케일에서는 일반 3화음이 아닐 수 있다
  }
  function chordName(midis) {
    return NOTE_NAMES[((midis[0] % 12) + 12) % 12] + chordQuality(midis);
  }

  /* 선택한 키·스케일의 다이어토닉 3화음 7개 (종성 코드 N도가 치는 화음) — 입력창의 코드 도움말 표가 쓴다.
   * 반환: [{ degree: N, roman: 'I' | 'iim' | 'viidim' …, name: 'C' | 'Dm' | 'Bdim' …, quality, midis }]
   * roman: 장3화음은 대문자, 단3화음은 소문자+m, 감3화음은 소문자+dim, 증3화음은 대문자+aug (5·6음 스케일의 애매한 화음은 대문자+?) */
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  function diatonicChords(scaleKey, rootPc) {
    const steps = SCALES[scaleKey].steps, n = steps.length;
    const root = 60 + rootPc - (rootPc >= 7 ? 12 : 0);
    const midiOf = (abs) => root + 12 * Math.floor(abs / n) + steps[((abs % n) + n) % n];
    return ROMAN.map((rn, i) => {
      const midis = [0, 2, 4].map((k) => midiOf(i + k));
      const quality = chordQuality(midis);
      const base = NOTE_NAMES[((midis[0] % 12) + 12) % 12];
      const [roman, name] = {
        maj: [rn, base], min: [rn.toLowerCase() + 'm', base + 'm'], dim: [rn.toLowerCase() + 'dim', base + 'dim'],
        aug: [rn + 'aug', base + 'aug'],
      }[quality] || [rn + '?', base + '?'];
      return { degree: i + 1, roman, name, quality, midis };
    });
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
  function parse(text, opts) {
    const free = !!(opts && opts.free);    // 자유 모드: ㄱㄴㄷㄹㅁㅂㅅ = 1~7도 그대로 (4도·7도를 접지 않는다)
    const items = [];
    const lastSyl = () => { for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'syl') return items[i]; return null; };
    const rest = (ch, beats, kind) => items.push({ kind: kind || 'rest', ch, beats });

    const str = String(text);
    let skip = 0;                        // 소괄호 (아) 처럼 한 덩어리로 읽은 글자의 나머지 칸 수
    let chain = null;                    // 바로 앞 글자가 소리 나는 완성형 글자(또는 거기에 붙은 ㅇ 글자)이면 { item } — ㅇ 글자가 받침 효과를 더할 수 있는 대상
    let at = 0;                          // 지금 글자의 위치 (UTF-16 단위: 입력창 문자열의 위치와 같다)
    let atLineStart = true;              // 지금 글자가 줄의 맨 앞인가 (# 주석 판단)
    let commentAt = -1;                  // 주석이 시작한 위치 (-1 = 주석 중이 아님)
    for (const ch of str) {
      const pos = at; at += ch.length;
      const lineStartHere = atLineStart;
      atLineStart = ch === '\n' || (ch === '\r' && atLineStart);
      /* 주석: 줄 맨 앞의 # 부터 그 줄 끝까지는 읽지 않는다 (소리·길이·쉼·기호 모두 없음). 줄바꿈은 그대로 읽는다. */
      if (commentAt >= 0) {
        if (ch !== '\n') continue;
        items.push({ kind: 'comment', ch: str.slice(commentAt, pos), at: commentAt });
        commentAt = -1;                  // 줄바꿈은 아래에서 보통대로 처리한다
      } else if (ch === '#' && lineStartHere && skip === 0) {
        commentAt = pos; chain = null;
        continue;
      }
      if (skip > 0) { skip--; continue; }
      if (ch === '\r') continue;
      const link = chain; chain = null;  // 글자가 바로 붙어 있어야 하므로, 사이에 다른 글자·기호가 끼면 끊긴다
      const d0 = decompose(ch);
      const d = d0 && ENABLED_INITIALS.has(d0.initial) ? d0 : null;   // 꺼 둔 초성의 글자는 읽지 않는다 (ENABLED_INITIALS)

      if (d) {
        const complete = ch.charCodeAt(0) >= 0xAC00 && ch.charCodeAt(0) <= 0xD7A3;   // ㅠㅠ 같은 자모 단독은 제외
        const ir0 = INIT_RULES[d.initial];
        const ir = !free && ir0.alias ? { ...INIT_RULES[ir0.alias], tense: true } : ir0;   // 간단 모드의 쌍자음: 짝이 되는 평음의 음을 악센트로
        const vr = d.medial ? MEDIAL_RULES[d.medial] : { beats: PLAIN_BEATS };
        // 글자 바로 뒤에 하이픈(-)이 붙어 있으면 그 글자의 받침 효과를 무시한다 (받침이 없는 글자처럼 읽는다. 하이픈 자체는 소리·길이가 없다)
        const dashAfter = str[at] === '-';
        let fx = FINALS_ENABLED && d.final && !dashAfter ? FINAL_FX[d.final] || null : null;       // 이 글자의 받침 효과
        // 맨 첫 글자(앞에 소리 나는 글자·쉼·이음이 하나도 없음)의 연음(ㅁ 받침)은 이을 음이 없으므로 받침을 무시하고 보통 글자로 읽는다
        if (fx && fx.tie && !items.some((i) => i.kind === 'syl' || i.kind === 'tie' || i.noteRest)) fx = null;
        const jamo = [d.initial, d.medial, d.final].filter(Boolean).join(' + ');
        // 으 + 코드 받침(ㄺ ㄻ ㄼ ㄽ ㄾ ㄿ ㅀ): 멜로디 음(탑노트) 없이 코드만 친다. 길이는 "으"의 모음 길이.
        // 이 글자 바로 뒤에 으+옥타브 받침(윽 읔 읃 읕)을 붙이면 코드의 옥타브가 옮겨진다
        if (complete && d.initial === ATTACH_INITIAL && d.medial === ATTACH_MEDIAL && fx && fx.chord) {
          const item = { kind: 'chord', ch, at: pos, beats: vr.beats, chordDeg: fx.chord, chordOct: 0, jamo };
          items.push(item);
          chain = { item };
          continue;
        }
        // 으 + 받침: 새 음 없이 앞 글자의 음에 받침 효과를 더한다 (길이 0)
        if (complete && link && d.initial === ATTACH_INITIAL && d.medial === ATTACH_MEDIAL && attachable(fx)) {
          applyFinalFx(link.item, fx);
          (link.item.mods = link.item.mods || []).push({ ch, final: d.final, at: pos });
          items.push({ kind: 'tie', ch, at: pos, beats: 0, effectOnly: true, withEffect: true, jamo });
          chain = link;                  // 이어서 붙여 쓴 으+받침도 같은 앞 음에 더해진다
          continue;
        }
        if (fx && fx.rest) {             // 쉼표: 초성을 무시하고 모음 길이만큼 쉰다 (직전 음 기억은 끊긴다)
          items.push({ kind: 'rest', ch, at: pos, beats: vr.beats, noteRest: true, jamo });
          continue;
        }
        if (fx && fx.tie) {              // 연음: 초성을 무시하고 앞의 음을 이 글자의 모음 길이만큼 이어 늘인다 (늘이는 일은 schedule() 이 한다)
          items.push({ kind: 'tie', ch, at: pos, beats: vr.beats, effectOnly: false, withEffect: false, jamo });
          if (link) {                    // 바로 붙어 있는 앞 글자에 이어 붙인다 (입력창에서 앞 글자와 함께 노란 밑줄). 이어지는 연음도 같은 앞 글자에 더해진다
            (link.item.ties = link.item.ties || []).push({ ch, at: pos });
            chain = link;
          }
          continue;
        }
        let pitch;
        if (ir.black != null) pitch = { deg: 0, gdeg: null, oct: 0, black: ir.black, shift: 0 };              // 쌍자음: 스케일 밖의 음
        else pitch = { ...degreePitch(ir.deg - 1, ir.resolve, free), oct: ir.oct || 0, black: null, shift: 0 };
        const item = {
          kind: 'syl', ch, at: pos, deg: pitch.deg, gdeg: pitch.gdeg, oct: pitch.oct, black: pitch.black, shift: pitch.shift, finalOct: 0, finalSemi: 0,
          unfolded: false, staccato: false, half: false, vibrato: false, legato: false, graceSemi: vr.grace ? 1 : 0, chordDeg: 0, chordOct: 0, modulate: false,
          beats: vr.beats, slide: !!vr.slide,
          tense: !!ir.tense, soft: !!ir.soft, accent: false, finalOff: dashAfter && !!d.final,
          jamo,
        };
        if (fx) applyFinalFx(item, fx);
        items.push(item);
        if (complete) chain = { item };
      } else if (ch === ' ') {
        rest(' ', 0);                    // 띄어쓰기: 쉼 없음 (화면의 글자 띠에서 간격만 띄운다)
      } else if (ch === '\n') {
        rest('', 0, 'break');            // 줄바꿈: 화면에서 글자 띠의 줄만 나눈다. 박자에는 영향이 없다 (쉼은 ~ 가 만든다)
      } else if ((ch === '(' || ch === '（') && /^[(（][0-9]{1,2}[)）]/.test(str.substr(pos, 4))) {
        // (2) : 중괄호 안에서 그 구간을 반복할 횟수를 정하는 표시. 소리는 없다. 중괄호 밖에서는 아무 효과가 없다
        const m = /^[(（]([0-9]{1,2})[)）]/.exec(str.substr(pos, 4));
        items.push({ kind: 'cnt', ch: m[0], at: pos, count: Number(m[1]) });
        skip = m[0].length - 1;
      } else if ((ch === '(' || ch === '（') && /^[(（][가-힣][)）]$/.test(str.substr(pos, 3)) && ENABLED_INITIALS.has('ㅇ') && decompose(str[pos + 1]).initial === 'ㅇ') {
        // (아) : 따옴표 안에서 고정할 길이를 정하는 표시. ㅇ 초성 글자만 인정하고 그 글자의 모음 길이를 쓴다(ㅡ 는 고정 없음).
        // 소리는 없고, 따옴표 밖에서는 아무 효과가 없다. (ㅏ) 처럼 ㅇ 이 없는 것은 표시가 아니라 보통 글자로 읽는다
        // 받침이 ㄱ ㅋ ㄷ ㅌ(옥타브) ㅍ ㅂ(반음)이면 따옴표 안의 모든 음에 그 음정 변화를 적용한다: (옥) = 8분 길이 + 1옥타브 위
        const dd = decompose(str[pos + 1]);
        const ddFx = FINALS_ENABLED && dd.final ? FINAL_FX[dd.final] || {} : {};
        items.push({ kind: 'len', ch: str.substr(pos, 3), at: pos, beats: MEDIAL_RULES[dd.medial].beats, medial: dd.medial, final: dd.final,
                     natural: dd.medial === LEN_NATURAL_MEDIAL,      // (으) : 길이 고정 없이 각 글자의 원래 길이
                     octave: ddFx.oct || 0, semitone: ddFx.semi || 0 });
        skip = 2;
      } else if ((ch === '[' || ch === '［') && /^[0-9]$/.test(str[pos + 1] || '')) {
        // [1 … : 대괄호 바로 뒤의 첫 글자가 숫자이면 그 번호의 트랙 블록을 연다. 숫자는 번호로 쓰이고 음이 되지 않는다.
        // 숫자로 시작하지 않는 [ 는 아무 뜻이 없어 무시한다 (무한 반복은 중괄호 { })
        items.push({ kind: 'mark', ch: ch + str[pos + 1], at: pos, beats: 0, group: 'tr', side: 'open', track: Number(str[pos + 1]) });
        skip = 1;
      } else if (MARKS[ch]) {
        items.push({ kind: 'mark', ch, at: pos, beats: 0, group: MARKS[ch].group, side: MARKS[ch].side });   // 구간 기호: unroll() 이 짝을 짓는다
      } else if (ch === '?') {
        const l = lastSyl();
        if (l) {
          if (l.black != null) l.shift = (l.shift || 0) + 1;   // 쌍자음 음은 반음 올림
          else raiseStep(l, free);                               // 그 외는 한 칸 올림 (펜타토닉 모드: 4도·7도 자리는 건너뜀)
          l.raised = true;
        }
      } else if (ch === '!') {
        const l = lastSyl();
        if (l) l.accent = true;
      } else if (ch === '~' || ch === '～' || ch === '〜') {
        items.push({ kind: 'rest', ch: '~', at: pos, beats: 0, bar: true });   // ~ : 다음 마디 첫 박까지 쉼 (길이는 schedule() 이 정한다)
      } else if (/[a-zA-Z]/.test(ch)) {
        const idx = (ch.toLowerCase().charCodeAt(0) - 97) % 7;
        const p = degreePitch(idx, 0, free);         // 4도·7도는 한글 글자와 같이 접힘 (자유 모드는 그대로)
        items.push({ kind: 'syl', ch, at: pos, deg: p.deg, gdeg: p.gdeg, oct: 0, beats: PLAIN_BEATS, grace: false, slide: false, tense: false,
                     soft: false, accent: false, jamo: '알파벳 → ' + (idx + 1) + '도' });
      } else if (/[0-9]/.test(ch)) {
        const idx = Number(ch) % 7;
        const p = degreePitch(idx, 0, free);
        items.push({ kind: 'syl', ch, at: pos, deg: p.deg, gdeg: p.gdeg, oct: 0, beats: PLAIN_BEATS, grace: false, slide: false, tense: false,
                     soft: false, accent: false, jamo: '숫자 → ' + (idx + 1) + '도' });
      }
      // 그 외 문자(이모지, 기호 등)는 무시
    }
    if (commentAt >= 0) items.push({ kind: 'comment', ch: str.slice(commentAt), at: commentAt });   // 글 끝까지 이어진 주석
    return items;
  }

  /* ───────────── 구간 기호 풀기: 항목 → 연주 순서 ─────────────
   * 반환: { seq, marks }
   *   seq   : 연주 순서대로의 목록. { item, fix? } 또는 무한 반복의 경계 { item, loop: 'start' | 'end', openItem }
   *           fix : 따옴표 안의 음표·쉼(ㅎ)이면 고정된 길이(박). 소괄호 (아) 가 나온 뒤에만 있고(ㅡ 글자·처음에는 없음 = 원래 길이),
   *                 안쪽에 따옴표가 또 있으면 안쪽 것이 우선한다.
   *           qOct, qSemi : 따옴표 안의 음에 적용할 옥타브·반음 변화
   *   marks : 짝이 맞은 기호 item → { role: 'fixed' | 'loop' | 'repeat' | 'track', side: 'open' | 'close',
   *                                   beats(따옴표의 닫는 기호만: 마지막으로 고정된 길이, 없으면 null), count(repeat 의 닫는 기호: 반복 횟수) }
   *           횟수로 쓰인 (N) 표시 item → { role: 'cnt', count }
   *           따옴표 안에서 쓰인 (아) 표시 item → { role: 'len', beats(ㅡ 이면 null), octave, semitone }
   * 짝이 없는 기호는 무시한다: 닫지 않은 여는 기호, 여는 기호 없는 닫는 기호, 엇갈려서 안쪽에 남은 기호.
   * (모음) 표시는 seq 에 넣지 않는다(소리·길이 없음). 따옴표 밖의 것은 효과가 없다.
   */
  function unroll(items) {
    const seq = [];
    const open = [];              // 아직 닫히지 않은 기호: { item, at(seq 에서의 시작 위치), lensAt(그 시점까지 모인 (아) 표시 수) }
    const lens = [];              // (아) 표시: { item, pos(seq 에서의 위치: 이 위치부터 적용), used(어느 따옴표에 이미 쓰였나) }
    const cnts = [];              // (2) 표시: { item, used(어느 중괄호가 이미 횟수로 썼나) }
    const marks = new Map();
    for (const it of items) {
      if (it.kind === 'comment') continue;       // 주석은 연주 순서에 넣지 않는다
      if (it.kind === 'len') { lens.push({ item: it, pos: seq.length, used: false }); continue; }
      if (it.kind === 'cnt') { cnts.push({ item: it, used: false }); continue; }
      if (it.kind !== 'mark') { seq.push({ item: it }); continue; }
      let k = -1;
      if (it.side !== 'open') for (let i = open.length - 1; i >= 0; i--) if (open[i].item.group === it.group) { k = i; break; }
      if (k < 0) {
        if (it.side !== 'close') open.push({ item: it, at: seq.length, lensAt: lens.length, cntAt: cnts.length });
        continue;
      }
      const o = open[k];
      open.length = k;            // 안쪽에 열린 채 남은 기호는 버린다
      // 중괄호 안(안쪽 중괄호에 쓰이지 않은 것)의 첫 (숫자) 가 반복 횟수. 없으면 무한 반복. 나머지 (숫자) 는 효과 없음
      const cnt = it.group === 'br' ? cnts.slice(o.cntAt).find((c) => !c.used) : null;
      if (it.group === 'br' || it.group === 'tr') for (const c of cnts.slice(o.cntAt)) c.used = true;   // 이 괄호 안의 (숫자) 는 여기서 정리된다 (따옴표는 건드리지 않는다)
      const role = it.group === 'br' ? (cnt ? 'repeat' : 'loop') : it.group === 'tr' ? 'track' : 'fixed';
      marks.set(o.item, { role, side: 'open', close: it });      // close: 짝이 되는 닫는 기호 (글자 띠가 트랙 구간을 가릴 때 쓴다)
      if (role === 'track') {
        /* [숫자 … ] : 안쪽을 떼어 내어 트랙 블록 하나로 만들고, 그 자리에는 블록을 담은 자리표시 항목 하나만 남긴다.
         * 안쪽에 또 있는 트랙 블록은 같은 트랙으로 합친다. 묶는 일은 맨 끝에서 한다. */
        marks.set(it, { role, side: 'close' });
        const body = seq.splice(o.at);
        const flat = [];
        for (const e of body) {
          if (e.track) { marks.delete(e.item); marks.delete(e.open); flat.push(...e.track); continue; }
          flat.push(e);          // 안쪽의 무한 반복 { } 는 그대로 둔다: 그 트랙만 되풀이한다 (schedule 참고)
        }
        for (let i = lens.length - 1; i >= o.lensAt; i--) if (!lens[i].used) lens.splice(i, 1);   // 트랙 안에서 쓰이지 못한 (아) 는 효과 없음
        seq.push({ item: it, open: o.item, id: o.item.track, track: flat });
        continue;
      }
      if (role === 'loop') {
        marks.set(it, { role, side: 'close' });
        seq.splice(o.at, 0, { item: o.item, loop: 'start' });
        lens.forEach((l, idx) => { if (idx >= o.lensAt) l.pos++; });      // 끼워 넣은 경계 때문에 한 칸씩 밀린다
        seq.push({ item: it, loop: 'end', openItem: o.item });
      } else if (role === 'repeat') {
        // { … (N) } : 안쪽을 N 번 연주한다. 같은 항목이 여러 번 나온다(slot 이 여러 개). 0 이면 연주하지 않는다.
        // 안쪽에 무한 반복 { } 가 있으면 어차피 거기서 끝나지 않으므로 되풀이하지 않는다.
        const n = Math.min(cnt.item.count, MAX_REPEAT);
        marks.set(cnt.item, { role: 'cnt', count: n });
        marks.set(it, { role, side: 'close', count: n });
        const seg = seq.slice(o.at);
        if (n === 0) seq.length = o.at;
        else if (!seg.some((e) => e.loop)) {
          for (let r = 1; r < n && seq.length + seg.length <= MAX_UNROLLED; r++) for (const e of seg) seq.push(e);
        }
      } else {
        // 따옴표 안의 상태: 고정 길이 + 음정 변화(옥타브·반음). (아) 표시가 나오면 그 표시의 값으로 통째로 바뀐다 (받침이 없으면 음정 변화 없음)
        let cur = null, curOct = 0, curSemi = 0;                     // cur: 고정 길이(박), null 이면 고정 없음(원래 모음 길이)
        const mine = lens.slice(o.lensAt).filter((l) => !l.used);    // 이 따옴표 안의 (아) 표시 (안쪽 따옴표에 쓰인 것은 제외)
        const take = (l) => { cur = l.item.natural ? null : l.item.beats; curOct = l.item.octave; curSemi = l.item.semitone; };
        const apply = (e) => {
          const k = e.item.kind;
          if (!e.quoted && !e.loop && (k === 'syl' || k === 'chord' || k === 'tie' || e.item.noteRest)) {   // 줄바꿈·~ 는 그대로. ㅇ 이음은 한 칸 분량. 안쪽 따옴표가 정한 값은 유지
            e.quoted = true;
            if (cur != null) e.fix = cur;
            if (k === 'syl') { e.qOct = curOct; e.qSemi = curSemi; }    // 음정 변화는 소리 나는 글자에만
          }
        };
        let li = 0;
        for (let i = o.at; i < seq.length; i++) {
          while (li < mine.length && mine[li].pos <= i) take(mine[li++]);
          const e = seq[i];
          if (e.track) e.track.forEach(apply); else apply(e);        // 트랙 블록 안의 글자도 이 시점의 값을 받는다
        }
        while (li < mine.length) take(mine[li++]);
        for (const l of mine) { l.used = true; marks.set(l.item, { role: 'len', beats: l.item.natural ? null : l.item.beats, octave: l.item.octave, semitone: l.item.semitone }); }   // 쓰인 (아) 표시
        marks.set(it, { role, side: 'close', beats: cur });
      }
    }
    /* 트랙 블록 묶기: 공백·줄바꿈만 사이에 둔 트랙 블록들을 한 묶음(group)으로 만든다.
     * 묶음 안에서 번호가 같은 블록은 이어 붙이고, 번호 순서로 정렬한다. 사이의 공백·줄바꿈은 버린다(묶음의 뒤쪽 줄바꿈은 그대로 남는다). */
    const grouped = [];
    for (let i = 0; i < seq.length; i++) {
      if (!seq[i].track) { grouped.push(seq[i]); continue; }
      const byId = new Map();
      const add = (p) => { if (!byId.has(p.id)) byId.set(p.id, []); byId.get(p.id).push(...p.track); };
      add(seq[i]);
      let last = i;
      for (let j = i + 1; j < seq.length; j++) {
        const e = seq[j];
        if (e.track) { add(e); last = j; }
        else if (!e.loop && (e.item.kind === 'break' || (e.item.kind === 'rest' && e.item.ch === ' '))) continue;
        else break;
      }
      grouped.push({ item: seq[i].item, group: [...byId.entries()].sort((a, b) => a[0] - b[0]) });
      i = last;
    }
    seq.splice(0, seq.length, ...grouped);
    return { seq, marks };
  }

  /* ───────────── 2단계: 항목 → 음 ─────────────
   * options: { scale, rootPc (0=C … 11=B) }
   * 반환: { slots, parSlots, totalBeats, loop, marks }
   *   slots : 연주 순서대로. 따옴표 안의 음표·쉼에는 slot.fixedBeats(고정된 길이)가 붙는다.
   *   parSlots : 병렬 트랙의 slot 들 (slot.par = true, slot.trackId = 번호). 멜로디와 시간이 겹치며, 입력 순서대로 이어 담는다.
   *              트랙 묶음 안에서 번호가 가장 작은 트랙의 slot 은 slots 에 들어간다 (slot.trackId 만 붙음).
   *   slot.notes[] = { off, dur, midi, vel, shape, slideFrom?, vibrato?, chord? }  (박 단위)
   *   slot.grace : 종성 ㅈ ㅊ 의 꾸밈음 { fromMidi, beats, semis }.  slot.legatoFrom : 레가토로 미끄러져 들어온 앞 음.
   *   slot.chord : 종성 코드 { name, midis, degree }.  slot.modulate : 전조 { from, to } (으뜸음의 음이름 번호 0~11)
   *   slot.ornament : 4도·7도 글자만. 꾸밈음을 치면 { fromMidi, beats }, 너무 짧아 생략했으면 { fromMidi, beats: 0, skipped: true },
   *                   접기(ORNAMENT_PLAY = false)이면 { fromMidi, beats: 0, folded: true }  (fromMidi = 접히기 전의 4도·7도 음)
   *   loop  : 무한 반복 구간 { startBeat, endBeat, fromSlot, toSlot, endItem } 또는 null.
   *           있으면 slots 와 totalBeats 는 "앞부분 + 반복 구간 한 번"까지만 담는다 (그 뒤는 연주되지 않음).
   *   marks : 짝이 맞아 실제로 쓰인 반복 기호 item → { role, side }  (unroll() 참고)
   */
  function schedule(items, options) {
    const o = Object.assign({ scale: 'major', rootPc: 0 }, options);
    const steps = SCALES[o.scale].steps;
    const n = steps.length;
    const rootOfPc = (pc) => 60 + pc - (pc >= 7 ? 12 : 0);
    let rootMidi = rootOfPc(o.rootPc);     // 전조(ㄳ)를 만나면 바뀐다
    const blackOffs = blackOffsets(o.scale);
    // abs: 스케일 안에서의 절대 위치 (0 = 으뜸음, n = 한 옥타브 위 으뜸음)
    const midiOf = (abs) => {
      const oct = Math.floor(abs / n);
      const pc = ((abs % n) + n) % n;
      return rootMidi + 12 * oct + steps[pc];
    };

    // 음 슬롯을 extra 박만큼 더 울린다 (~ 와 ㅇ 이음이 쓴다). 꾸밈음·스타카토는 제외하고 끝까지 울리는 음(화음 포함)만 늘어난다.
    // sustainEnd: 소리가 지금 끝나는 위치(박, 슬롯 시작 기준) — 이음 때문에 slot.beats 보다 길어질 수 있다
    const sustain = (base, extra) => {
      const end = base.sustainEnd != null ? base.sustainEnd : base.beats;
      for (const nt of base.notes) if (!nt.fixed && nt.off + nt.dur >= end - ALIGN_EPS) nt.dur += extra;
      base.sustainEnd = end + extra;
    };

    const { seq, marks } = unroll(items);
    let loop = null;
    const loopOpen = [];          // 열려 있는 무한 반복: { t, slot }
    const parSlots = [];          // 병렬 트랙(번호가 가장 작은 트랙 외)의 slot 전부 (slot.par = true). 멜로디 slots 와 따로 둔다
    const parLoops = [];          // 트랙 안의 무한 반복: { trackId, startBeat, endBeat, slots(반복 구간의 slot 객체들) }

    /* entries 를 startT 박부터 차례로 배치해 slots 에 담고, 끝나는 박을 돌려준다.
     * 트랙 안(병렬로 배치될 때, tctx 가 있음)에도 같은 규칙을 쓴다. 트랙 안에는 트랙 묶음이 없다(unroll 이 합침).
     * 트랙 안의 무한 반복 { } 는 그 트랙만 되풀이한다: tctx.loop 에 구간을 기록하고 그 뒤는 배치하지 않는다. */
    const place = (entries, startT, slots, tctx) => {
    let t = startT;
    let lineStart = startT;       // 마지막 ~ 가 끝난 박 (처음엔 시작 박): ~ 가 바로 겹쳤는지 판단
    for (const e of entries) {
      const it = e.item;
      if (e.group) {              // 트랙 묶음 [1 …] [2 …]: 모든 트랙을 같은 박에서 동시에 시작하고, 가장 긴 트랙이 끝나면 다음 글이 이어진다
        const from = t;
        let end = from;
        const keyIn = rootMidi;       // 트랙마다 같은 조에서 시작한다 (전조는 그 트랙 안에서만). 묶음이 끝난 뒤에는 가장 늦게 끝난 트랙의 조를 잇는다
        let keyOut = rootMidi;
        e.group.forEach(([id, list], gi) => {
          const tslots = [];
          const sub = { open: [], loop: null };
          rootMidi = keyIn;
          const tEnd = place(list, from, tslots, sub);
          if (tEnd > end) { end = tEnd; keyOut = rootMidi; }
          if (sub.loop) parLoops.push({ trackId: id, startBeat: sub.loop.startBeat, endBeat: sub.loop.endBeat, slots: tslots.slice(sub.loop.fromSlot, sub.loop.toSlot) });
          for (const s of tslots) {
            s.trackId = id;
            if (gi === 0) slots.push(s);                  // 번호가 가장 작은 트랙이 멜로디 줄: 글자 띠가 따라가는 쪽
            else { s.par = true; parSlots.push(s); }      // 나머지는 병렬 트랙
          }
        });
        rootMidi = keyOut;
        t = end;
        continue;
      }
      /* 무한 반복: } 에 닿으면 { 부터 여기까지가 반복 구간이 되고, 그 뒤는 연주되지 않으므로 여기서 끝낸다.
       * 길이가 0 인 구간(빈 중괄호, 띄어쓰기뿐)은 반복할 것이 없으므로 무시하고 계속 간다. */
      const stack = tctx ? tctx.open : loopOpen;
      if (e.loop === 'start') { stack.push({ t, slot: slots.length }); continue; }
      if (e.loop === 'end') {
        const s = stack.pop();
        if (s && t - s.t > ALIGN_EPS) {
          const found = { startBeat: s.t, endBeat: t, fromSlot: s.slot, toSlot: slots.length, endItem: it };
          if (tctx) tctx.loop = found; else loop = found;
          break;
        }
        marks.delete(it); marks.delete(e.openItem);
        continue;
      }
      const slot = { item: it, startBeat: t, notes: [], midi: null };

      /* 연음(종성 ㅁ): 앞의 음을 이 글자의 모음 길이(따옴표 안에서는 한 칸 분량)만큼 더 울린다. 이 글자의 slot 은 그 시간을 차지한다.
       *  - 앞 항목을 찾을 때 공백·~·다른 이음은 건너뛴다. 줄바꿈이나 맨 앞이어서 이을 음이 없으면 그만큼 쉼이 된다.
       *  - 스타카토(ㅅ 받침) 음은 소리 길이가 그대로이고 쉼만 길어진다. 쉼표(ㅎ 받침) 뒤에서는 쉼이 길어진다.
       *  - 으+받침으로 효과만 더한 글자(effectOnly)는 길이가 0 이다. */
      if (it.kind === 'tie') {
        const len = it.effectOnly ? 0 : e.fix != null ? e.fix : it.beats;
        if (e.fix != null && !it.effectOnly) slot.fixedBeats = e.fix;
        let base = null;
        for (let i = slots.length - 1; i >= 0; i--) {
          const s = slots[i], k = s.item.kind;
          if (k === 'tie' || k === 'break' || (k === 'rest' && s.item.ch === ' ')) continue;
          if (k === 'syl' || k === 'chord' || s.item.noteRest) base = s;
          break;
        }
        if (base) {
          slot.base = base;
          if ((base.item.kind === 'syl' || base.item.kind === 'chord') && len > 0) { sustain(base, len); base.tieBeats = (base.tieBeats || 0) + len; }
        } else if (len > 0) slot.tieRest = true;
        slot.beats = len;
        t += len;
        slot.endBeat = t;
        slots.push(slot);
        continue;
      }

      if (it.kind === 'syl') {
        // 음높이: 쌍자음이면 스케일 밖의 음(반음 단위), 아니면 스케일 안의 음
        const chroma = it.black != null;
        // 따옴표 안이면 (옥) 같은 표시가 정한 옥타브·반음 변화를 글자 자신의 값에 더한다
        const oct = it.oct + (e.qOct || 0), shift = (it.shift || 0) + (e.qSemi || 0);
        if (e.qOct || e.qSemi) { slot.quoteOct = e.qOct || 0; slot.quoteSemi = e.qSemi || 0; }
        const abs = it.deg + n * oct;
        const semi = chroma ? 0 : shift;                             // 받침 ㅍ ㅂ 의 반음 이동 (쌍자음은 shift 가 아래 mainMidi 에 이미 들어 있다)
        const mainMidi = chroma ? rootMidi + blackOffs[it.black] + shift + 12 * oct : midiOf(abs) + semi;
        const belowMidi = chroma ? mainMidi - 1 : midiOf(abs - 1) + semi;   // 꾸밈음·슬라이드의 출발음
        let len = e.fix != null ? e.fix : it.beats;                                  // 따옴표 안: 길이 고정
        if (e.fix != null) slot.fixedBeats = e.fix;
        if (it.half) len /= 2;                                                       // 길이 절반 (지금 배정 없음)

        let vel = it.soft ? 0.45 : 0.8;
        if (it.tense || it.accent) vel = 1;
        if (it.accent && it.soft) vel = 0.8;

        const shape = TENSE_STACCATO && it.tense ? 'staccato' : 'normal';

        let off = 0;
        if (it.graceSemi) {
          // 꾸밈음: 이 음의 graceSemi 반음 아래를 글자 머리에서 짧게 치고 곧바로 본음으로 간다. 본음이 그만큼 짧아질 뿐 글자 길이는 그대로다.
          const g = Math.min(GRACE_BEATS, len / 2);
          const fromMidi = mainMidi - it.graceSemi;
          slot.notes.push({ off: 0, dur: g, midi: fromMidi, vel: vel * 0.6, shape: 'grace', chroma });
          off = g;
          slot.grace = { fromMidi, beats: g, semis: it.graceSemi };
        } else if (!chroma && it.gdeg != null) {
          /* 4도·7도 꾸밈음: 그 음을 짧게 스친 뒤(글자 길이의 1/3, 최대 16분음표) 해소 음으로 넘어간다.
           * 스치는 음은 약하게 치고 빨리 끊는다(shape 'grace'). 너무 짧은 글자는 해소 음만 친다. */
          const fromMidi = midiOf(it.gdeg + n * oct) + semi;
          if (!ORNAMENT_PLAY) {
            slot.ornament = { fromMidi, beats: 0, folded: true };     // 접기: 4도·7도를 스치지 않고 해소된 음만 친다
          } else if (len >= ORN_MIN_BEATS - ALIGN_EPS) {
            const g = Math.min(len * ORN_FRACTION, ORN_MAX_BEATS);
            slot.notes.push({ off: 0, dur: g, midi: fromMidi, vel: vel * ORN_VEL, shape: 'grace', orn: true });
            off = g;
            slot.ornament = { fromMidi, beats: g };
          } else {
            slot.ornament = { fromMidi, beats: 0, skipped: true };
          }
        }
        const mainDur = it.staccato ? Math.min(STACCATO_BEATS, len - off) : len - off;   // ㅅ 받침: 0.25박만 울리고 나머지는 쉼

        // 슬라이드: 모음(ㅚ ㅟ ㅢ ㅘ…)이면 한 칸 아래에서, 레가토(ㄴ 받침)이면 바로 앞 음에서 미끄러져 들어온다
        let slideFrom = it.slide ? belowMidi : null;
        if (it.legato) {
          for (let i = slots.length - 1; i >= 0; i--) {              // 줄바꿈·띄어쓰기는 건너뛰고, 박자가 이어진 앞 음만 인정한다
            const ps = slots[i], pk = ps.item.kind;
            if (pk === 'break' || (pk === 'rest' && ps.item.ch === ' ')) continue;
            if (pk === 'syl' && ps.midi != null && Math.abs(ps.endBeat - t) < ALIGN_EPS) { slideFrom = ps.midi; slot.legatoFrom = ps.midi; }
            break;
          }
        }

        slot.notes.push({ off, dur: mainDur, midi: mainMidi, vel, shape, slideFrom, chroma, fixed: !!it.staccato, vibrato: !!it.vibrato });   // fixed: ~ 로 늘리지 않는다

        // 코드(종성 ㄺ…ㅀ): 스케일의 N도 위에 쌓은 3화음 (조성 기준, 멜로디 글자의 음과 상관없이 한 옥타브 아래에서 같은 길이로 동시에)
        if (it.chordDeg) {
          const root = it.chordDeg - 1 + n * (CHORD_OCTAVE + it.chordOct);
          const midis = [0, 2, 4].map((k) => midiOf(root + k));
          for (const m of midis) slot.notes.push({ off: 0, dur: len, midi: m, vel: CHORD_VEL, shape: 'normal', chord: true });
          slot.chord = { name: chordName(midis), midis, degree: it.chordDeg, octave: it.chordOct };
        }
        // 전조(종성 ㄳ): 이 글자의 음이 이후의 으뜸음이 된다 (가장 가까운 한 옥타브 안에서 으뜸음 자리를 다시 잡는다)
        if (it.modulate) {
          const pc = ((mainMidi % 12) + 12) % 12;
          slot.modulate = { from: ((rootMidi % 12) + 12) % 12, to: pc };
          rootMidi = rootOfPc(pc);
        }
        slot.midi = mainMidi;
        slot.beats = len;
        t += len;
      } else if (it.kind === 'chord') {
        // 코드만 있는 글자(으+ㄺ…): 탑노트 없이 3화음만. 소리 나는 음이 없으므로 slot.midi 는 null 이다
        const len = e.fix != null ? e.fix : it.beats;
        if (e.fix != null) slot.fixedBeats = e.fix;
        const root = it.chordDeg - 1 + n * (CHORD_OCTAVE + it.chordOct);
        const midis = [0, 2, 4].map((k) => midiOf(root + k));
        for (const m of midis) slot.notes.push({ off: 0, dur: len, midi: m, vel: CHORD_ONLY_VEL, shape: 'normal', chord: true });
        slot.chord = { name: chordName(midis), midis, degree: it.chordDeg, octave: it.chordOct };
        slot.beats = len;
        t += len;
      } else if (it.kind === 'break') {
        slot.beats = 0;                 // 줄바꿈: 화면에서만 줄을 나눈다 (박자에 영향 없음)
      } else if (it.bar) {
        /* ~ : 다음 마디의 첫 박까지 쉰다 → 다음 글은 항상 마디 처음에서 시작한다.
         *  - 마디 선에서 딱 끝났으면 쉼 없이 바로 이어 간다.
         *  - 바로 앞이 마디 선인데 그 뒤로 아무것도 연주하지 않았으면(~~ 처럼 겹치거나 맨 앞) 한 마디를 통째로 쉰다. */
        let target = Math.ceil(t / BAR_BEATS - ALIGN_EPS) * BAR_BEATS;
        if (target - t < ALIGN_EPS) target = t - lineStart < ALIGN_EPS ? t + BAR_BEATS : t;
        slot.beats = target - t;
        t = target;
        lineStart = t;
      } else {
        const b = e.fix != null ? e.fix : it.beats;      // ㅎ 쉼도 따옴표 안에서는 고정 길이
        if (e.fix != null) slot.fixedBeats = e.fix;
        slot.beats = b;
        t += b;
      }
      slot.endBeat = t;
      slots.push(slot);
    }
    return t;
    };

    const slots = [];
    const mainEnd = place(seq, 0, slots);
    // 무한 반복이 있으면 반복 구간이 끝난 뒤에 시작하는 병렬 트랙 소리는 연주되지 않는다
    return {
      slots, parSlots: loop ? parSlots.filter((s) => s.startBeat < loop.endBeat - ALIGN_EPS) : parSlots,
      parLoops: loop ? parLoops.filter((l) => l.startBeat < loop.endBeat - ALIGN_EPS) : parLoops, totalBeats: mainEnd, loop, marks,
    };
  }

  /* ───────────── 리듬 반주 (4/4 박자) ─────────────
   * 반환: { events: [{ beat, type, accent, soft? }], beats }
   *   type: 'click' | 'kick' | 'snare' | 'clap' | 'hat'(닫힌 하이햇) | 'ohat'(열린 하이햇)
   *   accent: 강하게, soft: 아주 여리게(고스트 노트)
   *   beats: 반주를 포함한 전체 길이 (마디 단위로 올림)
   *
   * 드럼 프리셋: 한 마디를 16분음표 16칸(한 칸 = 0.25박)으로 나눈 패턴. 소리마다 16글자 문자열이고,
   *   X = 강하게 · x = 보통 · o = 여리게(고스트) · . = 없음.   swing: 홀수 칸(16분음표 뒷박)을 늦추는 정도 (1/3 = 셋잇단 셔플)
   */
  const STEPS = 16, STEP_BEATS = 0.25;
  const DRUM_LANES = ['kick', 'snare', 'clap', 'hat', 'ohat'];
  const DRUM_PRESETS = {
    kick4:   { name: '4박자 킥',
               kick:  'X...x...x...x...' },
    drums8:  { name: '8비트',
               kick:  'X.......x.x.....', snare: '....x.......x...', hat: 'X.x.X.x.X.x.X.x.' },
    drums16: { name: '16비트',
               kick:  'X......x..x.....', snare: '....x.......x...', hat: 'XoxoXoxoXoxoXoxo' },
    disco:   { name: '디스코',
               kick:  'X...x...x...x...', snare: '....x.......x...', hat: 'X...X...X...X...', ohat: '..x...x...x...x.' },
    house:   { name: '하우스',
               kick:  'X...x...x...x...', clap:  '....x.......x...', hat: '...o...o...o...o', ohat: '..x...x...x...x.' },
    ukg:     { name: 'UK 개러지 (2-step)', swing: 1 / 3,
               kick:  'X..o......x.....', snare: '....x..o....x..o', hat: 'xoxoxo.oxoxoxo.o', ohat: '......x.......x.' },
    dnb:     { name: '드럼 앤 베이스',
               kick:  'X.........x.....', snare: '....X..o....X.o.', hat: 'x.x.x.x.x.x.x...', ohat: '..............x.' },
  };
  function rhythm(mode, totalBeats) {
    const bars = Math.ceil(totalBeats / 4);
    const events = [];
    const preset = DRUM_PRESETS[mode];
    if (mode === 'metronome') {
      for (let b = 0; b < bars * 4; b++) events.push({ beat: b, type: 'click', accent: b % 4 === 0 });
    } else if (preset) {
      for (let bar = 0; bar < bars; bar++) {
        for (let step = 0; step < STEPS; step++) {
          const beat = bar * 4 + step * STEP_BEATS + (step % 2 === 1 ? (preset.swing || 0) * STEP_BEATS : 0);
          for (const lane of DRUM_LANES) {
            const c = (preset[lane] || '')[step];
            if (!c || c === '.') continue;
            events.push({ beat, type: lane, accent: c === 'X', soft: c === 'o' });
          }
        }
      }
    } else {
      return { events, beats: totalBeats };
    }
    return { events, beats: bars * 4 };
  }

  const api = { parse, unroll, schedule, rhythm, BAR_BEATS, decompose, noteName, durationInfo, blackOffsets, TENSE, MEDIALS, VOWEL_PARTS, SCALES, NOTE_NAMES, INIT_RULES, MEDIAL_RULES, FINAL_FX, ENABLED_INITIALS, DRUM_PRESETS, diatonicChords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HM = api;
})(typeof window !== 'undefined' ? window : globalThis);
