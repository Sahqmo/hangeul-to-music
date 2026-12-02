/*
 * 글가락 변환 규칙 (DOM / 오디오 없음, 순수 로직)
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
   * 기본 음은 장조의 5음(펜타토닉): 1·2·3·5·6도 = ㄱ ㄴ ㄷ ㅁ ㅂ  (C Major 에서 도 레 미 솔 라).
   * 4도·7도(파·시)는 반음·삼전음 충돌을 만드는 음이라 길게 울리지 않고, 그 음을 짧게 스친 뒤
   * 이웃 음으로 해소되는 "꾸밈음"으로만 쓴다 (ORNAMENT_DEGREES 참고).
   *
   * deg : 스케일 도수(1~7)
   * tie : 새 음 없이 앞의 음을 이 글자의 모음 길이만큼 이어 늘임 (ㅇ). 따옴표 안에서는 한 칸 분량. 붙여 쓰기는 hasFinalEffect 참고
   *       도수가 ORNAMENT_DEGREES(4·7도)이면 그 음을 스친 뒤 한 도수 위로 해소된다   ㄹ: 4→5  ㅅ: 7→(위의)1
   * resolve : 해소 방향을 직접 정함 (-1 = 한 도수 아래).  ㅈ ㅊ: 7→6
   * oct : +1 이면 한 옥타브 위 (격음)
   * black : 쌍자음 → "스케일 밖의 음" 5개 중 몇 번째(0~4)인지. C Major 에서는 검은 건반
   *         ㄲ=C#  ㄸ=D#  ㅃ=F#  ㅆ=G#  ㅉ=A#   (blackOffsets() 참고)
   * tense : 쌍자음 → 악센트(더 세게). 길이는 일반 글자와 같다 (TENSE_STACCATO 참고)
   * soft : 여리게 (지금 쓰는 초성은 없음)
   * rest : 소리를 내지 않고 모음 길이만큼 쉼 (ㅎ). 받침의 옥타브·코드 효과도 없다
   */
  const INIT_RULES = {
    'ㄱ': { deg: 1 }, 'ㅋ': { deg: 1, oct: 1 },
    'ㄴ': { deg: 2 },
    'ㄷ': { deg: 3 }, 'ㅌ': { deg: 3, oct: 1 },
    'ㄹ': { deg: 4 },
    'ㅁ': { deg: 5 },
    'ㅂ': { deg: 6 }, 'ㅍ': { deg: 6, oct: 1 },
    'ㅅ': { deg: 7 },
    'ㅈ': { deg: 7, resolve: -1 }, 'ㅊ': { deg: 7, oct: 1, resolve: -1 },
    'ㄲ': { black: 0, tense: true }, 'ㄸ': { black: 1, tense: true }, 'ㅃ': { black: 2, tense: true },
    'ㅆ': { black: 3, tense: true }, 'ㅉ': { black: 4, tense: true },
    'ㅇ': { tie: true },
    'ㅎ': { rest: true },
  };
  // 쌍자음을 스타카토(소리 나는 길이를 절반으로)로도 연주할지 여부. 지금은 꺼 둠 — 칸 길이는 모음이 정하고,
  // 쌍자음은 같은 길이로 악센트만 준다. true 로 바꾸면 다시 스타카토가 붙는다.
  const TENSE_STACCATO = false;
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
  // free(자유 모드) 이면 접지 않는다: 4도·7도도 그 도수 그대로 울리고 resolve(ㅈ·ㅊ 의 접는 방향)도 무시한다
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
   * 모음 = 핵모음(ㅏ ㅓ ㅗ ㅜ ㅡ ㅣ) + 변형.  길이(박) = 기본값 × 변형 배율
   *
   *   핵모음 기본값 : 입이 벌어질수록 길다 (BASE_BEATS)
   *   tail (ㅣ로 끝남) : ×2     한 단계 긴 음표      ㅐ ㅔ ㅚ ㅟ ㅢ
   *   y   (ㅣ로 시작)  : ×1.5   점음표 + 꾸밈음      ㅑ ㅕ ㅛ ㅠ ㅒ ㅖ
   *   w   (ㅗ/ㅜ 시작) : ×2 ×2/3  한 단계 긴 음표의 셋잇단음표 + 슬라이드 ㅘ ㅝ ㅙ ㅞ  (핵모음은 시작 모음 ㅗ/ㅜ)
   *                      예) ㅜ = 16분 → ㅝ = 8분 셋잇단,  ㅗ = 8분 → ㅘ = 4분 셋잇단
   *   slide : ㅚ ㅟ ㅢ 도 슬라이드
   *
   * 박 단위: 0.25 = 16분음표, 0.5 = 8분, 1 = 4분, 2 = 2분, 4 = 온음표
   */
  const BASE_BEATS = { 'ㅣ': 0.25, 'ㅜ': 0.25, 'ㅡ': 0.5, 'ㅗ': 0.5, 'ㅓ': 1, 'ㅏ': 2 };
  const DOT = 1.5, TRIPLET = 2 / 3, TAIL = 2;
  const W_UP = 2;   // w 반모음은 한 단계 긴 음표(×2)로 올린 뒤 셋잇단(×2/3)으로 만든다
  // 모든 모음 길이에 곱하는 값. 1 = BASE_BEATS 그대로 (ㅏ = 2박). 한때 0.5 로 줄여 썼다가(ㅏ = 1박) 한 단계 다시 늘렸다.
  // 가장 긴 모음 ㅐ 는 4박(온음표)이다.
  const VOWEL_SCALE = 1;
  // 모음 없이 길이를 정해야 하는 음(영문·숫자, ㅋㅋ 같은 자모 단독)의 길이. 모음 길이와 같은 한 단계 늘려 8분 → 4분.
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
  // 결과: { beats, grace(꾸밈음), slide(슬라이드) }
  const MEDIAL_RULES = {};
  for (const [v, p] of Object.entries(VOWEL_PARTS)) {
    MEDIAL_RULES[v] = {
      beats: VOWEL_SCALE * BASE_BEATS[p.core] * (p.y ? DOT : 1) * (p.w ? W_UP * TRIPLET : 1) * (p.tail ? TAIL : 1),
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

  /* 종성(받침) → 반음 이동: 현재 음정에서 반음 단위로 올리거나 내린다 (스케일 밖의 음이 된다). 받침 글자 그대로 본다.
   * ㅂ = 반음 1개 올림, ㅈ = 반음 1개 내림, ㅍ = 반음 2개 올림, ㅊ = 반음 2개 내림. 옥타브 이동과는 따로 더해진다. */
  const FINAL_SEMITONE = { 'ㅂ': 1, 'ㅈ': -1, 'ㅍ': 2, 'ㅊ': -2 };

  /* ㅅ 받침 → 스타카토: 소리 나는 길이를 STACCATO_BEATS 로 강제하고, 글자의 남은 길이는 쉼. (글자가 더 짧으면 그대로)
   * ㅇ 받침 → 접지 않은 원래 음: ㄹ ㅅ ㅈ ㅊ 처럼 4도·7도가 이웃 음으로 접히는 글자(와 영문·숫자의 4도·7도)가
   *   접히지 않고 원래 음(파·시)으로 울린다. 접히지 않는 글자(1·2·3·5·6도, 쌍자음)는 효과 없음. ㅇ 초성 글자는 자기 받침이 아니라 앞 음에 붙여 쓰기로 효과를 더한다.
   * 둘 다 받침 글자 그대로 본다(ㅆ ㅄ 같은 다른 받침은 해당 없음). */
  const FINAL_STACCATO = 'ㅅ', STACCATO_BEATS = 0.25;
  const FINAL_UNFOLD = 'ㅇ';
  /* ㅆ 받침 → 길이 절반: 이 글자의 길이(모음 길이, 따옴표 안에서는 고정된 길이)를 절반으로 줄인다. 줄어든 만큼 시간도 짧아진다(스타카토와 달리 쉼이 남지 않음).
   * 받침 글자 그대로 본다(ㅅ ㅄ 같은 다른 받침은 해당 없음). 붙여 쓰기로 더해도 한 번만 적용된다. */
  const FINAL_HALF = 'ㅆ';

  /* ㅇ 초성 글자 = 앞의 음을 이어 늘이는 글자(이음). 새 음은 없고, 앞 음이 이 글자의 모음 길이만큼 더 이어진다(따옴표 안에서는 한 칸 분량).
   * 붙여 쓰기: 소리 나는 글자 바로 뒤에 띄어 쓰지 않고 붙인 ㅇ 글자에 효과가 있는 받침(옥타브 ㄱ ㄷ ㅋ ㅌ, 반음 ㅂ ㅈ ㅍ ㅊ, 스타카토 ㅅ, 원래 음 ㅇ, 코드 ㅎ)이 있으면
   * 그 받침의 효과를 앞 글자의 음에 더한다. 예) 갘앗 = ㅋ(+2옥타브) 과 ㅅ(스타카토)를 한 음에 함께, 그리고 ㅏ 길이만큼 이어짐.
   *   - 모음이 ㅡ 이면(갘읏) 길이는 늘리지 않고 효과만 더한다. 다른 모음(갘옷, 갘앗)은 효과를 더하면서 그 모음 길이만큼 이어진다.
   *   - 효과는 더해진다: 옥타브·반음은 합산, 나머지는 켜짐. 이어서 ㅇ 글자를 더 붙여도 같은 앞 글자에 더해진다.
   *   - 공백·기호가 끼거나, 받침이 없거나 효과 없는 받침이면 효과 없이 이어 늘이기만 한다. ㅇ 글자 자신의 받침은 길이에 영향이 없다. */
  const EFFECT_ONLY_MEDIAL = 'ㅡ';
  const hasFinalEffect = (f) => !!(FINAL_OCTAVE[f] || FINAL_SEMITONE[f] || f === FINAL_STACCATO || f === FINAL_HALF || f === FINAL_UNFOLD || f === FINAL_CHORD);
  function addFinalEffect(it, fin, ch, at) {   // at: 입력 글에서 이 ㅇ 글자의 위치(UTF-16 단위) — 입력창에서 강조 표시할 때 쓴다
    const o = FINAL_OCTAVE[fin] || 0;
    if (o) { it.oct += o; it.finalOct += o; }
    const s = FINAL_SEMITONE[fin] || 0;
    if (s) { it.shift = (it.shift || 0) + s; it.finalSemi += s; }
    if (fin === FINAL_STACCATO) it.staccato = true;
    if (fin === FINAL_HALF) it.half = true;
    if (fin === FINAL_CHORD) it.chord = true;
    if (fin === FINAL_UNFOLD && it.gdeg != null) { it.deg = it.gdeg; it.gdeg = null; it.unfolded = true; }   // 접히는 글자만
    (it.mods = it.mods || []).push({ ch, final: fin, at });
  }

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
  /* ───────────── RULES: 쉼 · 구간 기호 ─────────────
   * 띄어쓰기와 문장 부호(, . … ? !)는 쉼이 아니다(길이 없음). 쉼은 ㅎ 초성(모음 길이만큼)과 줄바꿈으로만 만든다.
   */
  const BAR_BEATS = 4;            // 4/4 박자의 한 마디. 줄바꿈은 다음 마디 첫 박까지 쉰다
  const MAX_REPEAT = 99;          // 중괄호의 (N) 으로 정할 수 있는 최대 반복 횟수
  const MAX_UNROLLED = 20000;     // 반복을 겹겹이 써서 연주 순서가 지나치게 길어지는 것을 막는 한도(항목 수)
  const LEN_NATURAL_MEDIAL = 'ㅡ'; // 소괄호 글자의 중성이 이것이면 길이를 고정하지 않고 각 글자가 적힌 모음 길이 그대로 연주한다
  /* 구간 기호. group 이 같은 것끼리 짝을 짓는다.
   *   따옴표(큰·작은) : 구간 표시 — 안쪽에 소괄호로 감싼 ㅇ 초성 글자 (아) 를 쓰면, 그 다음부터 다음 (아) 가 나오기 전까지
   *                     모든 음표·쉼의 길이를 그 글자 모음의 길이로 고정한다. 중성이 ㅡ 이면 (으) 고정 없이 각 글자의 원래 모음 길이.
   *                     소괄호가 나오기 전(따옴표의 처음)도 원래 모음 길이다.
   *                     그 글자의 받침이 ㄱ ㅋ ㄷ ㅌ(옥타브) ㅂ ㅍ ㅈ ㅊ(반음)이면 같은 구간의 모든 음에 그 음정 변화도 적용한다.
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
  const ALIGN_EPS = 1e-6;          // ~ 정렬·줄바꿈에서 "그리드(마디) 위인가"를 판단할 때 허용하는 오차(박)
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
  function parse(text, opts) {
    const free = !!(opts && opts.free);    // 자유 모드: ㄱㄴㄷㄹㅁㅂㅅ = 1~7도 그대로 (4도·7도를 접지 않는다)
    const items = [];
    const lastSyl = () => { for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'syl') return items[i]; return null; };
    const rest = (ch, beats, kind) => items.push({ kind: kind || 'rest', ch, beats });

    const str = String(text);
    let skip = 0;                        // 소괄호 (아) 처럼 한 덩어리로 읽은 글자의 나머지 칸 수
    let chain = null;                    // 바로 앞 글자가 소리 나는 완성형 글자(또는 거기에 붙은 ㅇ 글자)이면 { item } — ㅇ 글자가 받침 효과를 더할 수 있는 대상
    let at = 0;                          // 지금 글자의 위치 (UTF-16 단위: 입력창 문자열의 위치와 같다)
    for (const ch of str) {
      const pos = at; at += ch.length;
      if (skip > 0) { skip--; continue; }
      if (ch === '\r') continue;
      const link = chain; chain = null;  // 글자가 바로 붙어 있어야 하므로, 사이에 다른 글자·기호가 끼면 끊긴다
      const d = decompose(ch);

      if (d) {
        const complete = ch.charCodeAt(0) >= 0xAC00 && ch.charCodeAt(0) <= 0xD7A3;   // ㅠㅠ 같은 자모 단독은 제외
        const ir = INIT_RULES[d.initial];
        const vr = d.medial ? MEDIAL_RULES[d.medial] : { beats: PLAIN_BEATS };
        const rep = d.final ? FINAL_REP[d.final] : '';
        if (ir.rest) {                   // ㅎ 초성: 소리 없이 모음 길이만큼 쉰다 (직전 음 기억·받침 효과 모두 없음)
          items.push({ kind: 'rest', ch, at: pos, beats: vr.beats, hRest: true, jamo: [d.initial, d.medial, d.final].filter(Boolean).join(' + ') });
          continue;
        }
        if (ir.tie) {                    // ㅇ 초성: 새 음 없이 앞의 음을 이 글자의 모음 길이만큼 이어 늘인다 (늘이는 일은 schedule() 이 한다)
          const target = complete && link && hasFinalEffect(d.final) ? link.item : null;   // 붙여 쓰기: 바로 앞의 음에 받침 효과를 더한다
          const effectOnly = !!target && d.medial === EFFECT_ONLY_MEDIAL;                  // ㅡ 는 길이 변화 없이 효과만
          if (target) addFinalEffect(target, d.final, ch, pos);
          items.push({ kind: 'tie', ch, at: pos, beats: effectOnly ? 0 : vr.beats, effectOnly, withEffect: !!target,
                       jamo: [d.initial, d.medial, d.final].filter(Boolean).join(' + ') });
          if (link) chain = link;        // 이어서 붙여 쓴 ㅇ 글자도 같은 앞 음에 더해진다
          continue;
        }
        let pitch;
        if (ir.black != null) pitch = { deg: 0, gdeg: null, oct: 0, black: ir.black, shift: 0 };              // 쌍자음: 스케일 밖의 음
        else pitch = { ...degreePitch(ir.deg - 1, ir.resolve, free), oct: ir.oct || 0, black: null, shift: 0 };
        const finalOct = FINAL_OCTAVE[d.final] || 0;             // 받침이 옮기는 옥타브
        const finalSemi = FINAL_SEMITONE[d.final] || 0;          // 받침이 옮기는 반음 (shift 에 더한다: 쌍자음의 반음 이동과 같은 값)
        pitch = { ...pitch, oct: pitch.oct + finalOct, shift: (pitch.shift || 0) + finalSemi };
        // ㅇ 받침: 접히는 글자(gdeg 가 있는 글자)는 접지 않은 원래 음(4도·7도)으로 울린다
        const unfolded = d.final === FINAL_UNFOLD && pitch.gdeg != null;
        if (unfolded) pitch = { ...pitch, deg: pitch.gdeg, gdeg: null };
        const item = {
          kind: 'syl', ch, at: pos, deg: pitch.deg, gdeg: pitch.gdeg, oct: pitch.oct, black: pitch.black, shift: pitch.shift, finalOct, finalSemi,
          unfolded, staccato: d.final === FINAL_STACCATO, half: d.final === FINAL_HALF,
          chord: d.final === FINAL_CHORD,
          beats: vr.beats, grace: !!vr.grace, slide: !!vr.slide,
          tense: !!ir.tense, soft: !!ir.soft, accent: false,
          finalKind: FINAL_EFFECTS && rep ? FINAL_KIND[rep] : null,
          bassDeg: rep ? BASS_DEG[rep] : null,
          jamo: [d.initial, d.medial, d.final].filter(Boolean).join(' + '),
        };
        items.push(item);
        if (complete) chain = { item };
      } else if (ch === ' ') {
        rest(' ', 0);                    // 띄어쓰기: 쉼 없음 (화면의 글자 띠에서 간격만 띄운다)
      } else if (ch === '\n') {
        rest('', 0, 'break');            // 줄바꿈: 길이는 schedule() 이 정한다 (다음 마디 첫 박까지)
      } else if ((ch === '(' || ch === '（') && /^[(（][0-9]{1,2}[)）]/.test(str.substr(pos, 4))) {
        // (2) : 중괄호 안에서 그 구간을 반복할 횟수를 정하는 표시. 소리는 없다. 중괄호 밖에서는 아무 효과가 없다
        const m = /^[(（]([0-9]{1,2})[)）]/.exec(str.substr(pos, 4));
        items.push({ kind: 'cnt', ch: m[0], at: pos, count: Number(m[1]) });
        skip = m[0].length - 1;
      } else if ((ch === '(' || ch === '（') && /^[(（][가-힣][)）]$/.test(str.substr(pos, 3)) && decompose(str[pos + 1]).initial === 'ㅇ') {
        // (아) : 따옴표 안에서 고정할 길이를 정하는 표시. ㅇ 초성 글자만 인정하고 그 글자의 모음 길이를 쓴다(ㅡ 는 고정 없음).
        // 소리는 없고, 따옴표 밖에서는 아무 효과가 없다. (ㅏ) 처럼 ㅇ 이 없는 것은 표시가 아니라 보통 글자로 읽는다
        // 받침이 ㄱ ㅋ ㄷ ㅌ(옥타브) ㅂ ㅍ ㅈ ㅊ(반음)이면 따옴표 안의 모든 음에 그 음정 변화를 적용한다: (옥) = 8분 길이 + 1옥타브 위
        const dd = decompose(str[pos + 1]);
        items.push({ kind: 'len', ch: str.substr(pos, 3), at: pos, beats: MEDIAL_RULES[dd.medial].beats, medial: dd.medial, final: dd.final,
                     natural: dd.medial === LEN_NATURAL_MEDIAL,      // (으) : 길이 고정 없이 각 글자의 원래 길이
                     octave: FINAL_OCTAVE[dd.final] || 0, semitone: FINAL_SEMITONE[dd.final] || 0 });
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
        items.push({ kind: 'align', ch: '', beats: 0 });   // 화면에는 칩이 없고, schedule() 이 직전 음을 늘린다
      } else if (/[a-zA-Z]/.test(ch)) {
        const idx = (ch.toLowerCase().charCodeAt(0) - 97) % 7;
        const p = degreePitch(idx, 0, free);         // 4도·7도는 한글 글자와 같이 접힘 (자유 모드는 그대로)
        items.push({ kind: 'syl', ch, at: pos, deg: p.deg, gdeg: p.gdeg, oct: 0, beats: PLAIN_BEATS, grace: false, slide: false, tense: false,
                     soft: false, accent: false, finalKind: null, bassDeg: null, jamo: '알파벳 → ' + (idx + 1) + '도' });
      } else if (/[0-9]/.test(ch)) {
        const idx = Number(ch) % 7;
        const p = degreePitch(idx, 0, free);
        items.push({ kind: 'syl', ch, at: pos, deg: p.deg, gdeg: p.gdeg, oct: 0, beats: PLAIN_BEATS, grace: false, slide: false, tense: false,
                     soft: false, accent: false, finalKind: null, bassDeg: null, jamo: '숫자 → ' + (idx + 1) + '도' });
      }
      // 그 외 문자(이모지, 기호 등)는 무시
    }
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
          if (!e.quoted && !e.loop && (k === 'syl' || k === 'tie' || e.item.hRest)) {   // 줄바꿈·~ 는 그대로. ㅇ 이음은 한 칸 분량. 안쪽 따옴표가 정한 값은 유지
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
   * options: { scale, rootPc (0=C … 11=B), bass (boolean, 받침 베이스 레이어 — 기본 꺼짐),
   *            grid (~ 기호가 맞출 그리드 간격, 박 단위. 기본 1 = 4분음표) }
   * 반환: { slots, parSlots, totalBeats, loop, marks }
   *   slots : 연주 순서대로. 따옴표 안의 음표·쉼에는 slot.fixedBeats(고정된 길이)가 붙는다.
   *   parSlots : 병렬 트랙의 slot 들 (slot.par = true, slot.trackId = 번호). 멜로디와 시간이 겹치며, 입력 순서대로 이어 담는다.
   *              트랙 묶음 안에서 번호가 가장 작은 트랙의 slot 은 slots 에 들어간다 (slot.trackId 만 붙음).
   *   slot.notes[] = { off, dur, midi, vel, shape, slideFrom?, bass? }  (박 단위)
   *   slot.ornament : 4도·7도 글자만. 꾸밈음을 치면 { fromMidi, beats }, 너무 짧아 생략했으면 { fromMidi, beats: 0, skipped: true },
   *                   접기(ORNAMENT_PLAY = false)이면 { fromMidi, beats: 0, folded: true }  (fromMidi = 접히기 전의 4도·7도 음)
   *   loop  : 무한 반복 구간 { startBeat, endBeat, fromSlot, toSlot, endItem } 또는 null.
   *           있으면 slots 와 totalBeats 는 "앞부분 + 반복 구간 한 번"까지만 담는다 (그 뒤는 연주되지 않음).
   *   marks : 짝이 맞아 실제로 쓰인 반복 기호 item → { role, side }  (unroll() 참고)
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
    let lineStart = startT;       // 지금 줄이 시작한 박 (빈 줄인지 판단)
    for (const e of entries) {
      const it = e.item;
      if (e.group) {              // 트랙 묶음 [1 …] [2 …]: 모든 트랙을 같은 박에서 동시에 시작하고, 가장 긴 트랙이 끝나면 다음 글이 이어진다
        const from = t;
        let end = from;
        e.group.forEach(([id, list], gi) => {
          const tslots = [];
          const sub = { open: [], loop: null };
          end = Math.max(end, place(list, from, tslots, sub));
          if (sub.loop) parLoops.push({ trackId: id, startBeat: sub.loop.startBeat, endBeat: sub.loop.endBeat, slots: tslots.slice(sub.loop.fromSlot, sub.loop.toSlot) });
          for (const s of tslots) {
            s.trackId = id;
            if (gi === 0) slots.push(s);                  // 번호가 가장 작은 트랙이 멜로디 줄: 글자 띠가 따라가는 쪽
            else { s.par = true; parSlots.push(s); }      // 나머지는 병렬 트랙
          }
        });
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

      /* ~ : 직전 항목을 "다음" 그리드 선까지 늘려서, 다음 글자가 그리드 위에서 시작하게 한다.
       *  - 지금 그리드 위가 아니면 바로 다음 선까지, 이미 그리드 위(끝)이면 한 칸 더 늘어난다.
       *    그래서 ~ 를 겹쳐 쓰면 한 칸씩 계속 늘어난다 (ㅏ(2박)~ → 3박, ㅏ~~ → 4박).
       *  - 직전이 음(글자)이면 그 음(화음 포함)이 이어지고, 쉼이면 쉼이 길어진다. 맨 앞이면 무시.
       *  - 셋잇단음표 등으로 생긴 부동소수점 오차는 ALIGN_EPS 로 흡수한다. */
      if (it.kind === 'align') {
        let prevSlot = null;                                  // 앞의 ~ 는 건너뛰고 실제 음/쉼을 찾는다
        for (let i = slots.length - 1; i >= 0; i--) if (slots[i].item.kind !== 'align') { prevSlot = slots[i]; break; }
        const target = (Math.floor(t / o.grid + ALIGN_EPS) + 1) * o.grid;
        const extra = target - t;
        if (prevSlot) {
          if (prevSlot.item.kind === 'syl') {
            sustain(prevSlot, extra);
            prevSlot.stretch = (prevSlot.stretch || 0) + extra;
          } else if (prevSlot.item.kind === 'tie' && prevSlot.base && prevSlot.base.item.kind === 'syl') {
            sustain(prevSlot.base, extra);                    // ㅇ 이음 뒤의 ~ : 이어진 음이 더 길어진다
            prevSlot.base.tieBeats = (prevSlot.base.tieBeats || 0) + extra;
          }
          prevSlot.beats += extra;
          prevSlot.endBeat += extra;
          t = target;
        }
        slot.beats = 0; slot.startBeat = slot.endBeat = t;
        slots.push(slot);
        continue;
      }

      /* ㅇ 초성 이음: 앞의 음을 이 글자의 모음 길이(따옴표 안에서는 한 칸 분량)만큼 더 울린다. 이 글자의 slot 은 그 시간을 차지한다.
       *  - 앞 항목을 찾을 때 공백·~·다른 이음은 건너뛴다. 줄바꿈이나 맨 앞이어서 이을 음이 없으면 그만큼 쉼이 된다.
       *  - 스타카토(ㅅ 받침) 음은 소리 길이가 그대로이고 쉼만 길어진다. ㅎ 쉼 뒤에서는 쉼이 길어진다.
       *  - ㅡ 로 효과만 더한 글자(effectOnly)는 길이가 0 이다. */
      if (it.kind === 'tie') {
        const len = it.effectOnly ? 0 : e.fix != null ? e.fix : it.beats;
        if (e.fix != null && !it.effectOnly) slot.fixedBeats = e.fix;
        let base = null;
        for (let i = slots.length - 1; i >= 0; i--) {
          const s = slots[i], k = s.item.kind;
          if (k === 'align' || k === 'tie' || (k === 'rest' && s.item.ch === ' ')) continue;
          if (k === 'syl' || s.item.hRest) base = s;
          break;
        }
        if (base) {
          slot.base = base;
          if (base.item.kind === 'syl' && len > 0) { sustain(base, len); base.tieBeats = (base.tieBeats || 0) + len; }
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
        const semi = chroma ? 0 : shift;                             // 받침 ㅂ ㅈ ㅍ ㅊ 의 반음 이동 (쌍자음은 shift 가 아래 mainMidi 에 이미 들어 있다)
        const mainMidi = chroma ? rootMidi + blackOffs[it.black] + shift + 12 * oct : midiOf(abs) + semi;
        const belowMidi = chroma ? mainMidi - 1 : midiOf(abs - 1) + semi;   // 꾸밈음·슬라이드의 출발음
        const aboveMidi = chroma ? mainMidi + 1 : midiOf(abs + 1) + semi;   // 트릴의 윗음
        const fk = it.finalKind;
        const nasal = fk && fk.startsWith('nasal');
        let len = e.fix != null ? e.fix : it.beats * (nasal ? NASAL_STRETCH : 1);   // 따옴표 안: 길이 고정 (울리는 받침으로 늘어나지도 않는다)
        if (e.fix != null) slot.fixedBeats = e.fix;
        if (it.half) len /= 2;                                                       // ㅆ 받침: 길이 절반

        let vel = it.soft ? 0.45 : 0.8;
        if (it.tense || it.accent) vel = 1;
        if (it.accent && it.soft) vel = 0.8;

        let shape = { nasalN: 'decay', nasalM: 'fade', nasalNG: 'ring' }[fk];
        if (!shape) shape = (fk === 'stop' || (TENSE_STACCATO && it.tense)) ? 'staccato' : 'normal';

        let off = 0;
        if (it.grace) {
          slot.notes.push({ off: 0, dur: GRACE_BEATS, midi: belowMidi, vel: vel * 0.6, shape: 'normal' });
          off = GRACE_BEATS;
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
          slot.notes.push({ off, dur: mainDur, midi: mainMidi, vel, shape, slideFrom, chroma, fixed: !!it.staccato });   // fixed: ~ 로 늘리지 않는다
        }

        if (o.bass && it.bassDeg) {
          slot.notes.push({ off: 0, dur: len, midi: midiOf(it.bassDeg - 1 - n), vel: 0.7, shape: 'normal', bass: true });
        }
        // ㅎ 받침: 멜로디 음을 근음으로 한 3화음 (한 옥타브 아래, 멜로디와 같은 길이로 동시에)
        if (it.chord) {
          const midis = chroma
            ? [mainMidi + 12 * CHORD_OCTAVE, mainMidi + 12 * CHORD_OCTAVE + 4, mainMidi + 12 * CHORD_OCTAVE + 7]
            : [0, 2, 4].map((k) => midiOf(abs + n * CHORD_OCTAVE + k) + semi);   // 반음 이동한 음이면 코드도 같이 옮긴다
          for (const m of midis) slot.notes.push({ off: 0, dur: len, midi: m, vel: CHORD_VEL, shape: 'normal', chord: true });
          slot.chord = { name: chordName(midis), midis };
        }
        slot.midi = mainMidi;
        slot.beats = len;
        t += len;
      } else if (it.kind === 'break') {
        /* 줄바꿈: 다음 마디의 첫 박까지 쉰다 → 다음 줄은 항상 마디 처음에서 시작한다.
         *  - 줄이 마디 선에서 딱 끝났으면 쉼 없이 바로 다음 줄로 간다.
         *  - 아무것도 연주하지 않은 빈 줄은 한 마디를 통째로 쉰다. */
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

  const api = { parse, unroll, schedule, rhythm, BAR_BEATS, decompose, noteName, durationInfo, blackOffsets, TENSE, MEDIALS, VOWEL_PARTS, SCALES, NOTE_NAMES, INIT_RULES, MEDIAL_RULES, FINAL_REP, FINAL_KIND };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HM = api;
})(typeof window !== 'undefined' ? window : globalThis);
