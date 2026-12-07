/* 한글 자모 분해. 완성형 음절과, 'ㅋㅋ' 처럼 따로 쓴 자모를 모두 다룬다. */
(function (WS) {
  'use strict';

  var CHO  = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'.split('');
  var JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'.split('');
  var JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
  var COMPAT_CONSONANTS = 'ㄱㄲㄳㄴㄵㄶㄷㄸㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅃㅄㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

  /* 한 글자 → { type:'syl', cho, jung, jong('' 이면 받침 없음) } | { type:'con', c } | { type:'vow', v } | null (한글이 아님) */
  function decompose(ch) {
    var code = ch.charCodeAt(0);
    if (ch.length === 1 && code >= 0xAC00 && code <= 0xD7A3) {
      var s = code - 0xAC00;
      return { type: 'syl', cho: CHO[Math.floor(s / 588)], jung: JUNG[Math.floor((s % 588) / 28)], jong: JONG[s % 28] };
    }
    if (ch.length === 1 && COMPAT_CONSONANTS.indexOf(ch) >= 0) return { type: 'con', c: ch };
    if (ch.length === 1 && JUNG.indexOf(ch) >= 0) return { type: 'vow', v: ch };
    return null;
  }

  var chars = function (s) { return Array.from(s); };         // 이모지 같은 두 칸짜리 글자도 한 글자로 센다

  /* 입력에서 한글(음절·자모)만 남기고 공백 등은 지운다. → { text, removed(지워진 글자가 있었는지) } */
  function clean(s) {
    var kept = chars(s).filter(function (ch) { return decompose(ch); });
    var removed = kept.length !== chars(s).filter(function (ch) { return !/\s/.test(ch); }).length;
    return { text: kept.join(''), removed: removed };
  }

  /* 글자를 자모 배열로 풀어 문자열로 만든다 (금칙어 비교용): '시발' 과 'ㅅㅣㅂㅏㄹ' 이 같아진다 */
  function toJamo(s) {
    return chars(s).map(function (ch) {
      var d = decompose(ch);
      if (!d) return ch;
      if (d.type === 'syl') return d.cho + d.jung + d.jong;
      return d.type === 'con' ? d.c : d.v;
    }).join('');
  }

  WS.hangul = { decompose: decompose, clean: clean, toJamo: toJamo, chars: chars };
})(window.WS);
