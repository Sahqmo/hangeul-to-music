/* 입력 금지 단어. 시작용 목록이니 운영하면서 이 파일만 고쳐 가면 된다.
 *
 * 두 가지로 나뉜다.
 *  - BANNED_WORDS : 글자(음절)로 쓴 단어. 입력 안에 '글자 단위로 이어서' 들어 있으면 걸린다 ('조치' 가 '좆' 에 걸리는 식의 우연은 없다).
 *                  입력에 따로 쓴 자모가 섞여 있을 때만 자모 단위로도 비교해서 'ㅅㅣㅂㅏㄹ' 같은 쪼개 쓰기를 잡는다.
 *                  평범한 낱말도 함께 걸릴 만한 짧은 말(보지, 자지, 뒤져 …)은 일부러 넣지 않았다.
 *  - BANNED_ABBR  : 'ㅅㅂ' 처럼 자음만 쓴 줄임말. 입력 글자 그대로 비교한다.
 * 같은 말의 된소리·모음 변형(시발/씨발/시팔…)은 일부러 모두 적는다 (소리를 뭉개 합치면 '십', '씹' 같은 평범한 말까지 걸리기 때문).
 */
(function (WS) {
  'use strict';

  var BANNED_WORDS = [
    // 욕설
    '시발', '씨발', '시팔', '씨팔', '시벌', '씨벌', '씨바알', '시이발',
    '개새끼', '개색기', '개세끼', '개샛기', '씹새끼', '씹새', '씹년', '씹창',
    '병신', '븅신', '빙신', '지랄', '좆', '염병', '엠창', '엿먹',
    '니미', '니애미', '느금', '니엄마',
    '미친놈', '미친년', '쌍년', '쌍놈', '걸레년', '썅',
    // 혐오·비하
    '한남충', '김치녀', '된장녀', '맘충', '틀딱', '급식충', '일베충',
    '짱깨', '짱개', '쪽바리', '쪽발이', '깜둥이', '검둥이', '똥남아',
    // 폭력
    '뒈져', '디져', '죽여버'
  ];

  var BANNED_ABBR = ['ㅅㅂ', 'ㅆㅂ', 'ㅂㅅ', 'ㅄ', 'ㅈㄹ', 'ㅁㅊ', 'ㄲㅈ', 'ㄴㄱㅁ', 'ㄴㅇㅁ', 'ㅈㅅㅂ'];

  var H = WS.hangul;

  /* 글자마다 하나씩: 음절은 자모 묶음('ㅅㅣㅂ'), 따로 쓴 자모는 그 자모 */
  function tokens(s) {
    return H.chars(s).map(function (ch) {
      var d = H.decompose(ch);
      if (!d) return ch;
      return d.type === 'syl' ? d.cho + d.jung + d.jong : (d.type === 'con' ? d.c : d.v);
    });
  }
  var banned = BANNED_WORDS.map(function (w) { return { tok: tokens(w), jamo: H.toJamo(w) }; });

  function hasRun(hay, needle) {                              // 토큰 배열 hay 안에 needle 이 이어서 들어 있나
    for (var i = 0; i + needle.length <= hay.length; i++) {
      for (var j = 0; j < needle.length && hay[i + j] === needle[j]; j++);
      if (j === needle.length) return true;
    }
    return false;
  }

  /* → { ok: true } | { ok: false }  (어떤 말이 걸렸는지는 알려 주지 않는다: 우회 연습을 돕지 않으려고) */
  function check(word) {
    var raw = String(word).replace(/\s+/g, '');
    var tok = tokens(raw), i;
    for (i = 0; i < banned.length; i++) if (hasRun(tok, banned[i].tok)) return { ok: false };
    var loose = H.chars(raw).some(function (ch) { var d = H.decompose(ch); return d && d.type !== 'syl'; });
    if (loose) {                                              // 따로 쓴 자모가 섞였으면 자모 단위로도 본다
      var jamo = H.toJamo(raw);
      for (i = 0; i < banned.length; i++) if (jamo.indexOf(banned[i].jamo) >= 0) return { ok: false };
    }
    for (i = 0; i < BANNED_ABBR.length; i++) if (raw.indexOf(BANNED_ABBR[i]) >= 0) return { ok: false };
    return { ok: true };
  }

  WS.banned = { check: check };
})(window.WS);
