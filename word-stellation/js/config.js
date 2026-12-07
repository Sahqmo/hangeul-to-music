/* 설정과 고정 방 목록.
 * 모든 파일은 전역 객체 WS 하나에 자기 몫을 붙인다 (file:// 로 바로 열어도 되도록 ES 모듈은 쓰지 않는다). */
window.WS = window.WS || {};

(function (WS) {
  'use strict';

  WS.CONFIG = {
    MAX_LEN: 8,                         // 한 단어의 최대 글자 수
    TTL_MS: 24 * 60 * 60 * 1000,        // 별의 수명: 1일 (연장 기능은 나중에)
    MAX_STARS_PER_ROOM: 150,            // 방 하나에 둘 수 있는 별 수. 넘으면 가장 오래된 별부터 지운다
    CHORD_SEC: 30, CHORD_JITTER: 0.2,   // 바닥 화음(1도·4도·5도)이 바뀌는 간격(초)과 흔들림 (±20% → 24~36초)
    PAD_VOLUME: 0.04,                 // 바닥에 깔리는 화음의 음량 (음 하나당. 0 이면 없음, 0.08 이면 꽤 또렷). 멜로디 종소리는 0.3 안팎
    MAX_BRIGHT: 9,                     // 같은 단어를 또 새길 때마다 밝기가 1씩 오르는 상한
    REPORT_HIDE: 1,                     // 신고가 이만큼 쌓이면 숨긴다. 서버가 생기면 3 정도로 (혼자 테스트할 때는 1 이어야 확인할 수 있다)
    // 멜로디와 멜로디 사이 쉬는 시간 (이 사이에 리버브가 남는다). 별자리가 적을수록 길고, 많을수록 짧다.
    //   쉬는 시간 = GAP_MIN_MS + (GAP_MAX_MS - GAP_MIN_MS) × 별 수 ^ -GAP_CURVE
    //   별 1개일 때 GAP_MAX_MS 이고, 별이 늘수록 줄어드는데 처음엔 크게, 갈수록 조금씩 줄어 GAP_MIN_MS 에 다가간다 (그 아래로는 내려가지 않는다).
    //   GAP_CURVE 가 클수록 빨리 줄고 작을수록 천천히 줄어든다. 매번 ±GAP_JITTER 만큼 흔들어 기계처럼 들리지 않게 한다.
    //   (기본값 기준: 1개 12초 · 2개 8.2초 · 4개 5.9초 · 8개 4.5초 · 16개 3.7초 · 50개 3.0초 · 150개 2.7초)
    GAP_MAX_MS: 12000, GAP_MIN_MS: 2500, GAP_CURVE: 0.75, GAP_JITTER: 0.2
  };

  /* 고정 방 = 작은 우주. 방마다 으뜸음(root, 0=C … 11=B)·빠르기·하늘 색조가 다르다.
   * 멜로디는 '도레미솔라' 번호(0~4)로만 저장되므로, 방이 으뜸음을 바꿔 주면 같은 별도 그 방의 높이로 울린다.
   * 이름·설명은 가제. 방을 더하려면 항목만 추가하면 된다. */
  WS.ROOMS = [
    { id: 'dawn',  name: '새벽', desc: '맑고 조용한 우주',   root: 0, bpm: 66, hue: 215 },
    { id: 'dusk',  name: '노을', desc: '따뜻하고 느린 우주', root: 5, bpm: 60, hue: 335 },
    { id: 'night', name: '한밤', desc: '깊고 낮은 우주',     root: 9, bpm: 54, hue: 262 }
  ];
  WS.roomById = function (id) {
    for (var i = 0; i < WS.ROOMS.length; i++) if (WS.ROOMS[i].id === id) return WS.ROOMS[i];
    return WS.ROOMS[0];
  };
})(window.WS);
