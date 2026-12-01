/* 최애 기념관 — 코어 로직 단위 테스트 (브라우저에서 실행)
   사용: tests/logic.test.py 가 index.html 을 연 뒤 window.runCoreTests() 를 호출합니다. */
(function () {
  'use strict';

  window.runCoreTests = function () {
    var C = window.MemorialCore;
    var results = [];
    var NOW = new Date(2026, 10, 30, 13, 0, 0).getTime(); // 2026-11-30 13:00 (로컬)
    var DAY = 86400000;

    function pass(name, detail) { results.push({ name: name, pass: true, detail: detail || '' }); }
    function fail(name, detail) { results.push({ name: name, pass: false, detail: detail || '' }); }
    function eq(name, actual, expected) {
      var a = JSON.stringify(actual);
      var e = JSON.stringify(expected);
      if (a === e) pass(name, a);
      else fail(name, '기대 ' + e + ' / 실제 ' + a);
    }
    function ok(name, cond, detail) {
      if (cond) pass(name, detail || '');
      else fail(name, detail || '조건 불충족');
    }
    function run(name, fn) {
      try { fn(); } catch (e) { fail(name, String(e && e.message || e)); }
    }

    /* 1. XSS 이스케이프 */
    run('XSS 문자 이스케이프 (& < > " \' `)', function () {
      var raw = '<img src=x onerror="alert(1)"> & \'quoted\' `tick`';
      var esc = C.escapeHtml(raw);
      ok('XSS 문자 이스케이프 (& < > " \' `)',
        esc.indexOf('<') === -1 && esc.indexOf('>') === -1 && esc.indexOf('&lt;img') === 0 && esc.indexOf('&amp;') > 0,
        esc);
    });

    /* 2. 공백/제어문자 정리 */
    run('입력 정리', function () {
      var cleaned = C.cleanText('  안녕   하세요\u0000\u0007  ');
      eq('cleanText: 공백 축약·제어문자 제거', cleaned, '안녕 하세요');
      var multi = C.cleanText('첫 줄\n\n\n\n둘째 줄   ', { multiline: true });
      eq('cleanText: 줄바꿈은 최대 2줄까지 유지', multi, '첫 줄\n\n둘째 줄');
    });

    /* 3~6. D-Day */
    eq('D-Day: 미래 날짜는 D-N', C.computeDDay('2026-12-24', NOW), { valid: true, days: 24, abs: 24, label: 'D-24', kind: 'future' });
    eq('D-Day: 당일은 D-DAY', C.computeDDay('2026-11-30', NOW), { valid: true, days: 0, abs: 0, label: 'D-DAY', kind: 'today' });
    eq('D-Day: 과거 날짜는 D+N', C.computeDDay('2026-11-20', NOW), { valid: true, days: -10, abs: 10, label: 'D+10', kind: 'past' });
    eq('D-Day: 해를 넘기는 계산', C.computeDDay('2027-01-01', new Date(2026, 11, 31, 9, 0, 0).getTime()).label, 'D-1');
    eq('D-Day: 달력에 없는 날짜(2/30)는 거부', C.computeDDay('2026-02-30', NOW).valid, false);
    eq('D-Day: 빈 값은 계산 불가', C.computeDDay('', NOW).label, '—');

    /* 7. 글자 수(이모지 1자) */
    eq('글자 수: 이모지는 1자로 센다', C.countChars('🎂🎂'), 2);

    /* 8~12. 메시지 검증 */
    var empty = C.validateMessage({ nick: '   ', text: '   ' });
    ok('메시지: 빈 닉네임·빈 내용 거부', empty.ok === false && !!empty.errors.nick && !!empty.errors.text, JSON.stringify(empty.errors));

    var longNick = C.validateMessage({ nick: '가나다라마바사아자차카타파', text: '안녕' });
    ok('메시지: 닉네임 13자는 거부', longNick.ok === false && /12자/.test(longNick.errors.nick), JSON.stringify(longNick.errors));

    var longText = C.validateMessage({ nick: '팬', text: new Array(142).join('가') });
    ok('메시지: 141자는 거부', longText.ok === false && /140자/.test(longText.errors.text), JSON.stringify(longText.errors));

    var manyLines = C.validateMessage({ nick: '팬', text: '1\n2\n3\n4\n5\n6\n7' });
    ok('메시지: 7줄은 거부 (6줄까지)', manyLines.ok === false && /6줄/.test(manyLines.errors.text), JSON.stringify(manyLines.errors));

    var validMsg = C.validateMessage({ nick: '  별빛  ', text: '  생일 축하해!  ', badge: 'nope', tag: 'legend' });
    ok('메시지: 유효 입력 통과 + 배지 기본값·태그 유지',
      validMsg.ok && validMsg.value.nick === '별빛' && validMsg.value.text === '생일 축하해!' && validMsg.value.badge === 'b1' && validMsg.value.tag === 'legend',
      JSON.stringify(validMsg.value));

    var badTag = C.validateMessage({ nick: '팬', text: '안녕', tag: 'hack' });
    eq('메시지: 없는 태그는 빈 값으로 정리', badTag.value.tag, '');

    /* 13~15. 메시지 추가·하트 */
    var state = C.sampleState(NOW);
    var beforeIds = state.messages.map(function (m) { return m.id; });
    var added = C.addMessage(state, { nick: '새팬', text: '첫 카드!', tag: 'birthday' }, NOW + 1000);
    ok('카드 추가: 맨 앞에 삽입 + own 표시 + 하트 0',
      added.ok && added.state.messages[0].nick === '새팬' && added.state.messages[0].own === true &&
      added.state.messages[0].hearts === 0 && added.state.messages.length === state.messages.length + 1 &&
      added.state.messages[0].tag === 'birthday' && added.state.messages[1].id === beforeIds[0],
      JSON.stringify(added.state.messages[0]));

    var rejected = C.addMessage(state, { nick: '', text: '' });
    ok('카드 추가: 검증 실패 시 상태를 바꾸지 않음', rejected.ok === false && rejected.state === state);

    var hearted = C.toggleHeart(state, state.messages[0].id);
    ok('하트: 누르면 +1, 다시 누르면 -1',
      hearted.ok && hearted.hearts === state.messages[0].hearts + 1 && hearted.state.hearted[state.messages[0].id] === true,
      JSON.stringify(hearted.hearts));
    var unhearted = C.toggleHeart(hearted.state, state.messages[0].id);
    ok('하트: 취소하면 원래 수로 복귀', unhearted.ok && unhearted.hearts === state.messages[0].hearts && !unhearted.state.hearted[state.messages[0].id], String(unhearted.hearts));

    var unknownHeart = C.toggleHeart(state, 'nope');
    ok('하트: 없는 카드는 실패 처리', unknownHeart.ok === false && unknownHeart.state === state);

    /* 16. 삭제 */
    var removed = C.removeMessage(hearted.state, state.messages[0].id);
    ok('카드 삭제: 목록과 하트 기록에서 함께 제거',
      removed.ok && removed.state.messages.length === state.messages.length - 1 && !removed.state.hearted[state.messages[0].id]);
    eq('카드 삭제: 없는 카드는 실패', C.removeMessage(state, 'nope').ok, false);

    /* 17~19. 정렬·검색 */
    var dated = [
      { id: 'a', nick: '가', text: '셋째 카드', badge: 'b1', tag: 'cheer', hearts: 1, createdAt: new Date(NOW).toISOString() },
      { id: 'b', nick: '민트', text: '첫째 카드', badge: 'b2', tag: 'origin', hearts: 9, createdAt: new Date(NOW - 2 * DAY).toISOString() },
      { id: 'c', nick: '다', text: '둘째 카드', badge: 'b3', tag: 'legend', hearts: 5, createdAt: new Date(NOW - DAY).toISOString() }
    ];
    eq('정렬: 최신순', C.sortMessages(dated, 'new').map(function (m) { return m.id; }), ['a', 'c', 'b']);
    eq('정렬: 인기순(하트 많은 순)', C.sortMessages(dated, 'popular').map(function (m) { return m.id; }), ['b', 'c', 'a']);
    eq('정렬: 원본 배열을 바꾸지 않음', dated.map(function (m) { return m.id; }), ['a', 'b', 'c']);

    eq('검색: 닉네임', C.searchMessages(dated, '민트').map(function (m) { return m.id; }), ['b']);
    eq('검색: 메시지 본문', C.searchMessages(dated, '둘째 카드').map(function (m) { return m.id; }), ['c']);
    eq('검색: 태그 이름', C.searchMessages(dated, '입덕').map(function (m) { return m.id; }), ['b']);
    eq('검색: 빈 검색어는 전체', C.searchMessages(dated, '   ').length, 3);
    eq('검색: 결과 없음', C.searchMessages(dated, '없는말').length, 0);

    /* 20~22. 보드 설정 검증 */
    var goodBoard = C.validateBoard({ name: '루미나', anniv: '데뷔 4주년', date: '2026-12-24', intro: '', theme: 'ocean', emoji: '🌊', goal: '1004' });
    ok('보드: 정상 설정 통과(목표 1004)', goodBoard.ok && goodBoard.value.goal === 1004 && goodBoard.value.theme === 'ocean', JSON.stringify(goodBoard.errors));
    var badBoard = C.validateBoard({ name: '', anniv: '', date: '2026-13-01', goal: '' });
    ok('보드: 이름·기념일·날짜·목표 오류를 모두 잡음',
      badBoard.ok === false && !!badBoard.errors.name && !!badBoard.errors.anniv && !!badBoard.errors.date && !!badBoard.errors.goal,
      JSON.stringify(badBoard.errors));
    ok('보드: 목표 경계값(1, 99999) 통과 / 0·100000·12.5 거부',
      C.validateBoard({ name: 'a', anniv: 'b', date: '2026-01-01', goal: 1 }).ok &&
      C.validateBoard({ name: 'a', anniv: 'b', date: '2026-01-01', goal: 99999 }).ok &&
      !C.validateBoard({ name: 'a', anniv: 'b', date: '2026-01-01', goal: 0 }).ok &&
      !C.validateBoard({ name: 'a', anniv: 'b', date: '2026-01-01', goal: 100000 }).ok &&
      !C.validateBoard({ name: 'a', anniv: 'b', date: '2026-01-01', goal: 12.5 }).ok);

    /* 23. 타임라인 */
    var tl = C.addTimeline(state, { date: '2024-02-14', title: '첫 팬미팅', body: '설렜던 날', kind: '콘서트' }, NOW);
    ok('타임라인: 추가 + 최신 날짜가 위', tl.ok && tl.state.timeline[0].title === '데뷔 4주년 · 팬미팅' && tl.state.timeline.some(function (t) { return t.title === '첫 팬미팅'; }), JSON.stringify(tl.state.timeline.map(function (t) { return t.date; })));
    var tlBad = C.addTimeline(state, { date: '', title: '' });
    ok('타임라인: 날짜·제목 없으면 거부', tlBad.ok === false && !!tlBad.errors.date && !!tlBad.errors.title);
    var tlRemoved = C.removeTimeline(tl.state, tl.entry.id);
    ok('타임라인: 삭제', tlRemoved.ok && !tlRemoved.state.timeline.some(function (t) { return t.id === tl.entry.id; }));

    /* 24~25. 공유 링크 왕복 */
    var rich = C.addMessage(C.sampleState(NOW), { nick: '한글😊', text: '줄바꿈\n포함 <b>태그</b> & 따옴표 "q"', tag: 'cheer', badge: 'b4' }, NOW + 5);
    rich.state.board.goal = 2026;
    var link = C.encodeShareState(rich.state);
    var decoded = C.decodeShareState(link);
    ok('공유 링크: 인코딩→디코딩 왕복 성공', decoded.ok === true, decoded.error || '');
    eq('공유 링크: 보드 설정 유지', [decoded.state.board.name, decoded.state.board.anniv, decoded.state.board.date, decoded.state.board.theme, decoded.state.board.emoji, decoded.state.board.goal],
      ['루미나', '데뷔 4주년', C.sampleState(NOW).board.date, 'starlight', '🎂', 2026]);
    eq('공유 링크: 메시지 수·태그·하트 유지', [decoded.state.messages.length, decoded.state.messages[0].tag, decoded.state.messages[0].hearts, decoded.state.messages[0].nick],
      [5, 'cheer', 0, '한글😊']);
    eq('공유 링크: 특수문자·줄바꿈 보존', decoded.state.messages[0].text, '줄바꿈\n포함 <b>태그</b> & 따옴표 "q"');
    eq('공유 링크: 타임라인 유지', decoded.state.timeline.length, 3);

    ok('공유 링크: 전체 URL 형태(#s=)로 생성', link.indexOf('#s=') === 0 && link.length > 100);

    var badLinks = ['#s=@@@not-base64@@@', '#s=e30', 'hello', '', '#'];
    var badResults = badLinks.map(function (bad) { return C.decodeShareState(bad).ok; });
    ok('공유 링크: 손상된 링크는 모두 거부', badResults.every(function (v) { return v === false; }), JSON.stringify(badResults));

    /* 26~27. 손상 JSON 복구 */
    eq('저장 복구: 깨진 JSON 문자열은 실패로 처리', C.normalizeState('{"board": {broken').ok, false);
    eq('저장 복구: 배열은 보드가 아님', C.normalizeState('[1,2,3]').ok, false);

    var repaired = C.normalizeState({
      board: { name: '   ', anniv: '', date: '2026-02-30', theme: 'neon', emoji: 'x', goal: 'abc' },
      messages: [
        { id: 'ok1', nick: '팬', text: '정상', hearts: '7', badge: 'b2', tag: 'birthday', createdAt: new Date(NOW).toISOString() },
        { nick: '', text: '닉네임 없음' },
        null,
        { nick: '팬', text: '' }
      ],
      timeline: [{ date: 'nope', title: 'x' }, { date: '2023-05-20', title: '정상 기록' }],
      hearted: { ok1: true, ghost: true }
    });
    ok('저장 복구: 깨진 항목은 버리고 기본값으로 복구',
      repaired.ok && repaired.state.board.name === '나의 최애' && repaired.state.board.goal === 1004 &&
      repaired.state.board.theme === 'starlight' && repaired.state.board.emoji === '🎂' &&
      repaired.state.messages.length === 1 && repaired.state.messages[0].hearts === 7 &&
      repaired.state.timeline.length === 1 && repaired.state.hearted.ok1 === true && repaired.state.hearted.ghost === undefined &&
      repaired.dropped === 4,
      JSON.stringify({ dropped: repaired.dropped, board: repaired.state.board, msgs: repaired.state.messages.length }));

    /* 28. 텍스트 길이 상한 정리 */
    var clamped = C.normalizeState({
      board: { name: new Array(60).join('가'), anniv: '생일', date: '2026-01-01' },
      messages: [{ nick: new Array(30).join('나'), text: new Array(400).join('다'), badge: 'b1', hearts: 0 }]
    });
    ok('저장 복구: 초과 길이는 상한으로 잘라 저장',
      C.countChars(clamped.state.board.name) === 24 && C.countChars(clamped.state.messages[0].nick) === 12 && C.countChars(clamped.state.messages[0].text) === 140,
      JSON.stringify([C.countChars(clamped.state.board.name), C.countChars(clamped.state.messages[0].nick), C.countChars(clamped.state.messages[0].text)]));

    /* 29. 하트 음수 방지 */
    var zero = { v: 1, sample: false, board: { id: 'b', name: 'a', anniv: 'b', date: '2026-01-01', intro: '', theme: 'starlight', emoji: '🎂', goal: 1004 }, messages: [{ id: 'x', nick: 'n', text: 't', badge: 'b1', tag: '', hearts: 0, createdAt: new Date(NOW).toISOString() }], timeline: [], hearted: { x: true } };
    eq('하트: 0에서 취소해도 음수가 되지 않음', C.toggleHeart(zero, 'x').hearts, 0);

    /* 30~34. 월-일 파싱과 다음 기념일 계산 */
    eq('월-일: 12-24 파싱', C.parseMonthDay('12-24'), { mo: 12, d: 24, key: '12-24' });
    eq('월-일: 연도가 붙어도 월·일만 사용', C.parseMonthDay('2026-09-04').key, '09-04');
    eq('월-일: 한 자리 월·일도 정리', C.parseMonthDay('9-4').key, '09-04');
    eq('월-일: 없는 날짜(02-30) 거부', C.parseMonthDay('02-30'), null);
    eq('월-일: 평년 2/29(2026-02-29) 거부', C.parseMonthDay('2026-02-29'), null);
    eq('월-일: 윤년 2/29(2024-02-29) 허용', C.parseMonthDay('2024-02-29').key, '02-29');
    eq('월-일: 빈 값·이상한 형식 거부', [C.parseMonthDay(''), C.parseMonthDay('생일'), C.parseMonthDay(null)], [null, null, null]);

    var occ = C.nextOccurrence('11-30', NOW);
    eq('다음 기념일: 오늘은 D-DAY', [occ.days, occ.label], [0, 'D-DAY']);
    eq('다음 기념일: 12-24는 D-24', [C.nextOccurrence('12-24', NOW).days, C.nextOccurrence('12-24', NOW).label], [24, 'D-24']);
    eq('다음 기념일: 지난 날짜는 내년으로 넘어간다', C.nextOccurrence('11-01', NOW).days, 336);
    eq('다음 기념일: 2/29 생일은 평년에 2/28', C.nextOccurrence('02-29', new Date(2027, 0, 15).getTime()).iso, '2027-02-28');
    eq('다음 기념일: 없는 값은 null', C.nextOccurrence('', NOW), null);

    /* 35~39. 아티스트 목록과 기념일 캘린더 */
    var base = C.sampleState(NOW);
    ok('샘플: 허브용 아티스트 목록을 함께 준다', Array.isArray(base.roster) && base.roster.length >= 3 && base.roster.every(function (b) { return !!b.board.id; }));
    ok('샘플: 각 아티스트 보드에 카테고리·생일이 있다', C.artistBundles(base).every(function (b) { return !!b.board.category && !!b.board.birth; }));

    var events = C.anniversaryEvents(base, NOW);
    ok('캘린더: 모든 아티스트의 기념일을 모은다',
      events.length >= 5 && events.some(function (e) { return e.artistName === '노바'; }) && events.some(function (e) { return e.artistName === '모모'; }),
      JSON.stringify(events.map(function (e) { return e.artistName + ':' + e.kind + ':' + e.days; })));
    ok('캘린더: D-Day 오름차순으로 정렬', events.every(function (e, i) { return i === 0 || events[i - 1].days <= e.days; }));
    ok('캘린더: 이번 주 ⊂ 이번 달 ⊂ 전체',
      C.filterEvents(events, 'week').length <= C.filterEvents(events, 'month').length &&
      C.filterEvents(events, 'month').length <= C.filterEvents(events, 'all').length &&
      C.filterEvents(events, 'week').every(function (e) { return e.days <= 7; }) &&
      C.filterEvents(events, 'month').every(function (e) { return e.days <= 30; }));
    ok('캘린더: 이번 달에 다가오는 기념일이 있다', C.filterEvents(events, 'month').length >= 3, String(C.filterEvents(events, 'month').length));

    var dup = { board: { id: 'x', name: '테스트', anniv: '생일', date: '2026-12-05', category: 'actor', birth: '12-05', debut: '2019-12-05', theme: 'starlight', emoji: '🎂', goal: 1004, intro: '' }, messages: [], timeline: [], hearted: {}, roster: [] };
    var dupEvents = C.anniversaryEvents(dup, NOW);
    eq('캘린더: 같은 월-일은 한 줄로 합친다', dupEvents.length, 1);
    eq('캘린더: 합칠 때 대표 기념일 이름을 남긴다', dupEvents[0].title, '생일');

    /* 40~42. 아티스트 등록 검증 */
    var badArtist = C.validateArtist({ name: '', anniv: '', date: '2026-02-30', birth: '13-40', debut: '2026-02-30' });
    ok('아티스트: 이름·생일·데뷔일 오류를 모두 잡음',
      badArtist.ok === false && !!badArtist.errors.name && !!badArtist.errors.birth && !!badArtist.errors.debut && !!badArtist.errors.date,
      JSON.stringify(badArtist.errors));
    var goodArtist = C.validateArtist({ name: '새별', category: 'kpop-solo', emoji: '🌟', anniv: '데뷔 2주년', date: '2027-03-01', birth: '2024-02-29', debut: '2025-03-01', goal: 500 });
    ok('아티스트: 정상 입력 통과 + 생일은 월-일로 정리',
      goodArtist.ok && goodArtist.value.birth === '02-29' && goodArtist.value.category === 'kpop-solo' && goodArtist.value.goal === 500 && goodArtist.value.name === '새별',
      JSON.stringify(goodArtist.value));
    eq('아티스트: 없는 카테고리는 기타로', C.validateArtistMeta({ category: 'nope' }).value.category, 'other');
    eq('아티스트: 데뷔일은 선택', C.validateArtistMeta({ category: 'actor', birth: '', debut: '' }).ok, true);

    /* 43~46. 아티스트 추가·전환·삭제 */
    var novaId = base.roster[0].board.id;
    var sw = C.switchArtistState(base, novaId);
    ok('아티스트 전환: 보드와 카드가 함께 바뀐다',
      sw.ok && sw.state.board.id === novaId && sw.state.board.name === '노바' && sw.state.messages.length === 2,
      JSON.stringify({ ok: sw.ok, name: sw.state && sw.state.board.name }));
    ok('아티스트 전환: 이전 보드는 목록으로 들어간다', sw.state.roster.some(function (b) { return b.board.id === 'sample'; }));
    eq('아티스트 전환: 전체 인원은 그대로', C.artistBundles(sw.state).length, C.artistBundles(base).length);
    eq('아티스트 전환: 없는 id는 실패', C.switchArtistState(base, 'nope').ok, false);
    eq('아티스트 전환: 같은 id는 실패', C.switchArtistState(base, base.board.id).ok, false);

    var added = C.addArtistState(base, { name: '새별', category: 'actor', anniv: '생일', date: '2027-01-02', goal: 300 });
    ok('아티스트 추가: 목록 끝에 쌓인다',
      added.ok && C.artistBundles(added.state).length === C.artistBundles(base).length + 1 &&
      added.state.roster[added.state.roster.length - 1].board.name === '새별' &&
      added.bundle.messages.length === 0);

    var many = C.sampleState(NOW);
    var guard = 0;
    while (C.artistBundles(many).length < C.MAX_ARTISTS && guard < 20) {
      many = C.addArtistState(many, { name: '추가' + C.artistBundles(many).length, category: 'other', anniv: '생일', date: '2027-01-02' }).state;
      guard++;
    }
    eq('아티스트 추가: 최대 인원까지 채운다', C.artistBundles(many).length, C.MAX_ARTISTS);
    eq('아티스트 추가: 최대 인원을 넘으면 거부', C.addArtistState(many, { name: '하나더', category: 'other', anniv: '생일', date: '2027-01-02' }).ok, false);

    var removed = C.removeArtistState(base, novaId);
    ok('아티스트 삭제: 목록에서 빠진다',
      removed.ok && C.artistBundles(removed.state).length === C.artistBundles(base).length - 1 &&
      !removed.state.roster.some(function (b) { return b.board.id === novaId; }));
    eq('아티스트 삭제: 마지막 한 명은 지울 수 없다',
      C.removeArtistState({ board: base.board, messages: [], timeline: [], hearted: {}, roster: [] }, base.board.id).ok, false);
    var removeActive = C.removeArtistState(base, base.board.id);
    ok('아티스트 삭제: 보던 아티스트를 지우면 다른 보드로 바뀐다', removeActive.ok && removeActive.state.board.id === novaId);

    /* 47~49. 저장 데이터에 아티스트 목록 포함·복구 */
    var withRoster = C.normalizeState({
      board: { name: '본보드', anniv: '생일', date: '2026-12-01', category: 'actor', birth: '09-14', debut: '2019-05-02' },
      messages: [], timeline: [], hearted: {},
      roster: [
        { board: { id: 'r1', name: '두번째', anniv: '데뷔', date: '2026-12-02', category: 'kpop-group', birth: '02-29', debut: 'nope' }, messages: [{ nick: '팬', text: '안녕', badge: 'b1', hearts: 3 }], timeline: [], hearted: {} },
        { board: { id: 'r1', name: '중복', anniv: '생일', date: '2026-12-03' } },
        { nope: true },
        { board: { id: 'r2', name: '세번째', anniv: '생일', date: '2026-12-04' } }
      ]
    });
    ok('저장 복구: 아티스트 목록을 살린다', withRoster.ok && withRoster.state.roster.length === 2,
      withRoster.ok ? String(withRoster.state.roster.length) : withRoster.error);
    ok('저장 복구: 중복 id와 깨진 항목은 버린다',
      withRoster.state.roster[0].board.name === '두번째' && withRoster.state.roster[1].board.name === '세번째');
    ok('저장 복구: 아티스트별 카드·생일 유지',
      withRoster.state.roster[0].messages.length === 1 && withRoster.state.roster[0].messages[0].hearts === 3 &&
      withRoster.state.roster[0].board.birth === '02-29' && withRoster.state.roster[0].board.debut === '' &&
      withRoster.state.board.category === 'actor' && withRoster.state.board.birth === '09-14');

    /* 50~52. 인스타 홍보 문구·해시태그 */
    var caption = C.buildPromoCaption(base, NOW, 'https://example.com/board/');
    ok('홍보 문구: 아티스트·D-Day·링크·다음 기념일 포함',
      caption.indexOf('루미나') > -1 && caption.indexOf('D-23') > -1 &&
      caption.indexOf('https://example.com/board/') > -1 && caption.indexOf('생일') > -1 && caption.indexOf('카드 4장') > -1,
      caption);
    var tags = C.buildPromoHashtags(base, NOW);
    ok('해시태그: #로 시작하고 15개 이하', tags.charAt(0) === '#' && tags.indexOf('  ') === -1 && tags.split(' ').length <= 15, tags);
    ok('해시태그: 아티스트 이름·카테고리 태그 포함', tags.indexOf('#루미나') > -1 && tags.indexOf('#아이돌') > -1, tags);

    return results;
  };
})();
