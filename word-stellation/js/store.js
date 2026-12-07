/* 별 저장소 (지금은 이 브라우저의 localStorage).
 *
 * 나중에 서버를 붙일 때는 이 파일의 WS.store 와 같은 모양(함수 이름·Promise 반환)으로 서버용 구현을 만들어
 * 바꿔 끼우면 되고, 화면 쪽(app.js, sky.js)은 손대지 않는다.
 *
 * 별 하나의 모양
 *   { id, word, notes: [{ d, l }], v: 멜로디 규칙 버전,
 *     x, y: 하늘 위 위치 (0~1),  born, expires: 새긴 시각·사라질 시각 (ms),
 *     bright: 1~MAX_BRIGHT (같은 단어를 또 새기면 오른다),  reports: 신고 수,  by: 새긴 사람 (이 브라우저의 익명 ID) }
 *
 * 서버가 생기면 '만료 정리', '방 정원 넘으면 오래된 별 지우기', '자리 정하기(pickSpot)', '신고 쌓기' 는 서버가 맡는다.
 */
(function (WS) {
  'use strict';

  var PREFIX = 'word-stellation:v1:';
  var C = WS.CONFIG;

  function load(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(PREFIX + key)); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function save(key, value) { try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (e) {} }

  var myId = load('me', null);
  if (!myId) { myId = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); save('me', myId); }

  function readRoom(roomId) { var a = load('stars:' + roomId, []); return Array.isArray(a) ? a : []; }
  function alive(arr) { var now = Date.now(); return arr.filter(function (s) { return s.expires > now; }); }
  function visible(s) { return (s.reports || 0) < C.REPORT_HIDE; }

  /* 새 별의 자리: 후보를 여럿 뽑아 기존 별들과 가장 멀리 떨어진 곳을 고른다 (화면 비율을 16:9 로 보고 거리를 잰다) */
  function pickSpot(stars) {
    var best = null, bestD = -1;
    for (var i = 0; i < 28; i++) {
      var c = { x: 0.08 + Math.random() * 0.84, y: 0.12 + Math.random() * 0.76 }, d = Infinity;
      for (var j = 0; j < stars.length; j++) {
        var dx = (stars[j].x - c.x) * 16, dy = (stars[j].y - c.y) * 9;
        d = Math.min(d, dx * dx + dy * dy);
      }
      if (d > bestD) { bestD = d; best = c; }
    }
    return best;
  }

  var api = {
    me: function () { return myId; },

    /* 방의 별 목록 (만료되었거나 신고로 숨겨진 별은 빼고). 만료된 별은 저장소에서도 지운다 */
    list: function (roomId) {
      var all = readRoom(roomId), live = alive(all);
      if (live.length !== all.length) save('stars:' + roomId, live);
      return Promise.resolve(live.filter(visible));
    },

    /* 별을 새긴다. 같은 단어가 이미 있으면 새로 만들지 않고 그 별을 더 밝게 한다.
     * → { star, dup: boolean } */
    add: function (roomId, data) {
      var arr = alive(readRoom(roomId)), now = Date.now(), dup = null;
      arr.forEach(function (s) { if (s.word === data.word && visible(s)) dup = s; });
      if (dup) {
        dup.bright = Math.min((dup.bright || 1) + 1, C.MAX_BRIGHT);
        save('stars:' + roomId, arr);
        return Promise.resolve({ star: dup, dup: true });
      }
      var spot = pickSpot(arr.filter(visible));
      var star = {
        id: 's' + now.toString(36) + Math.random().toString(36).slice(2, 7),
        word: data.word, notes: data.notes, v: data.v,
        x: spot.x, y: spot.y, born: now, expires: now + C.TTL_MS,
        bright: 1, reports: 0, by: data.by || myId        // data.by 는 개발용 '남의 별' 샘플을 넣을 때만
      };
      arr.push(star);
      if (arr.length > C.MAX_STARS_PER_ROOM) {                // 정원이 넘으면 가장 오래된 별부터
        arr.sort(function (a, b) { return a.born - b.born; });
        arr = arr.slice(arr.length - C.MAX_STARS_PER_ROOM);
      }
      save('stars:' + roomId, arr);
      return Promise.resolve({ star: star, dup: false });
    },

    /* 별 지우기: 자기가 새긴 별만 (개발 모드 ?dev=1 에서는 누구 것이든) */
    remove: function (roomId, id, force) {
      var arr = readRoom(roomId), n = arr.length;
      arr = arr.filter(function (s) { return !(s.id === id && (force || s.by === myId)); });
      save('stars:' + roomId, arr);
      return Promise.resolve(arr.length !== n);
    },

    /* 신고: 한 사람이 같은 별을 두 번 신고할 수는 없다. 쌓인 신고가 REPORT_HIDE 이상이면 목록에서 사라진다 */
    report: function (roomId, id) {
      var done = load('reported', []);
      if (done.indexOf(id) >= 0) return Promise.resolve(false);
      var arr = readRoom(roomId);
      arr.forEach(function (s) { if (s.id === id) s.reports = (s.reports || 0) + 1; });
      done.push(id); save('reported', done);
      save('stars:' + roomId, arr);
      return Promise.resolve(true);
    },

    /* 개발용 */
    clearRoom: function (roomId) { save('stars:' + roomId, []); return Promise.resolve(); },
    clearReported: function () { save('reported', []); },
    devExpire: function (roomId, remainingMs) {              // 모든 별의 남은 수명을 이만큼으로 (흐려지는 모습 확인용)
      var arr = readRoom(roomId), t = Date.now() + remainingMs;
      arr.forEach(function (s) { s.expires = t; });
      save('stars:' + roomId, arr);
      return Promise.resolve();
    },
    hiddenCount: function (roomId) { return readRoom(roomId).filter(function (s) { return !visible(s); }).length; },

    /* 다른 탭에서 저장소가 바뀌면 알려 준다 */
    subscribe: function (fn) {
      window.addEventListener('storage', function (e) { if (e.key && e.key.indexOf(PREFIX + 'stars:') === 0) fn(); });
    }
  };

  WS.store = api;
})(window.WS);
