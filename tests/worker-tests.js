/* 최애 기념관 — 공유 백엔드(Cloudflare Worker) 골격 테스트
   브라우저에서 worker.js 를 ES 모듈로 불러와, 가짜 KV 로 엔드포인트를 검증합니다. */
(function () {
  'use strict';

  function makeKV() {
    const map = new Map();
    return {
      _map: map,
      async get(key, type) {
        if (!map.has(key)) return null;
        const v = map.get(key);
        return type === 'json' ? JSON.parse(v) : v;
      },
      async put(key, value) {
        map.set(key, String(value));
      },
      async delete(key) {
        map.delete(key);
      }
    };
  }

  function makeEnv(extra) {
    return Object.assign({
      MEMORIAL_KV: makeKV(),
      ALLOWED_ORIGINS: 'https://monpick.github.io,http://localhost:8788'
    }, extra || {});
  }

  const ORIGIN = 'https://monpick.github.io';

  async function call(worker, env, path, options) {
    const opts = options || {};
    const headers = Object.assign({ Origin: ORIGIN }, opts.headers || {});
    let body = opts.body;
    if (body && typeof body !== 'string') {
      body = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    const request = new Request('https://worker.example' + path, {
      method: opts.method || 'GET',
      headers,
      body: methodAllowsBody(opts.method) ? body : undefined
    });
    const res = await worker.fetch(request, env);
    let data = null;
    try { data = await res.clone().json(); } catch (e) { data = null; }
    return { status: res.status, data: data, headers: res.headers };
  }

  function methodAllowsBody(method) {
    return method && method !== 'GET' && method !== 'HEAD';
  }

  function boardPayload(over) {
    return Object.assign({
      name: '루미나', anniv: '데뷔 4주년', date: '2026-12-24',
      intro: '무대 위의 모든 순간', theme: 'starlight', emoji: '🎂', goal: 1004
    }, over || {});
  }

  window.runWorkerTests = async function () {
    const results = [];
    function pass(name, detail) { results.push({ name, pass: true, detail: detail || '' }); }
    function fail(name, detail) { results.push({ name, pass: false, detail: detail || '' }); }
    function check(name, cond, detail) { cond ? pass(name, detail) : fail(name, detail); }

    let mod;
    try {
      const url = URL.createObjectURL(new Blob([window.__WORKER_SOURCE__], { type: 'text/javascript' }));
      mod = await import(url);
      check('Worker 모듈 로드', typeof mod.default.fetch === 'function');
    } catch (e) {
      fail('Worker 모듈 로드', String(e));
      return results;
    }
    const worker = mod.default;

    try {
      /* 1. health */
      const env = makeEnv();
      let r = await call(worker, env, '/api/health');
      check('GET /api/health → 200', r.status === 200 && r.data.ok === true, JSON.stringify(r.data));

      /* 2. CORS preflight */
      const pre = await call(worker, env, '/api/boards', { method: 'OPTIONS' });
      check('OPTIONS preflight → 204 + 허용 출처',
        pre.status === 204 && pre.headers.get('Access-Control-Allow-Origin') === ORIGIN,
        pre.status + ' / ' + pre.headers.get('Access-Control-Allow-Origin'));

      /* 3. 보드 생성 */
      const create = await call(worker, env, '/api/boards', { method: 'POST', body: { board: boardPayload() } });
      check('POST 보드 생성 → 201 + id/editKey',
        create.status === 201 && /^b[a-z0-9]+$/.test(create.data.id) && create.data.editKey && create.data.board.name === '루미나',
        JSON.stringify(create.data && create.data.id));
      const boardId = create.data.id;
      const editKey = create.data.editKey;

      /* 4. 보드 조회 */
      r = await call(worker, env, '/api/boards/' + boardId);
      check('GET 보드 → 설정·빈 카드 목록', r.status === 200 && r.data.messages.length === 0 && r.data.board.goal === 1004,
        JSON.stringify(r.data && r.data.board && r.data.board.name));
      check('보드 응답에 editKeyHash 미노출', !('editKeyHash' in (r.data.board || {})), Object.keys(r.data.board || {}).join(','));

      /* 5. 카드 등록 */
      const post = await call(worker, env, '/api/boards/' + boardId + '/messages', {
        method: 'POST', body: { nick: '테스트팬', text: '생일 축하해!', badge: 'b2', tag: 'birthday' }
      });
      check('POST 카드 → 201 + 저장', post.status === 201 && post.data.message.hearts === 0 && post.data.message.tag === 'birthday',
        JSON.stringify(post.data));
      const msgId = post.data.message.id;

      r = await call(worker, env, '/api/boards/' + boardId);
      check('카드 등록 후 목록 1장', r.status === 200 && r.data.messages.length === 1 && r.data.stats.cards === 1,
        JSON.stringify(r.data && r.data.stats));

      /* 6. 검증 실패 */
      r = await call(worker, env, '/api/boards/' + boardId + '/messages', { method: 'POST', body: { nick: '', text: '' } });
      check('빈 카드 → 400 거부', r.status === 400, String(r.status));
      r = await call(worker, env, '/api/boards/' + boardId + '/messages', {
        method: 'POST', body: { nick: '팬', text: new Array(142).join('가') }
      });
      check('141자 카드 → 400 거부', r.status === 400, String(r.status));
      r = await call(worker, env, '/api/boards/' + boardId + '/messages', {
        method: 'POST', body: { nick: '팬', text: '1\n2\n3\n4\n5\n6\n7' }
      });
      check('7줄 카드 → 400 거부', r.status === 400, String(r.status));
      r = await call(worker, env, '/api/boards/' + boardId + '/messages', {
        method: 'POST', body: { nick: '팬', text: '정상 문구', tag: '해킹', badge: 'nope' }
      });
      check('없는 태그·배지는 기본값으로 저장', r.status === 201 && r.data.message.tag === '' && r.data.message.badge === 'b1',
        JSON.stringify(r.data && r.data.message));

      /* 7. 하트 */
      let heart = await call(worker, env, '/api/boards/' + boardId + '/messages/' + msgId + '/heart', { method: 'POST', body: { op: 'inc' } });
      check('하트 inc → 1', heart.status === 200 && heart.data.hearts === 1, JSON.stringify(heart.data));
      heart = await call(worker, env, '/api/boards/' + boardId + '/messages/' + msgId + '/heart', { method: 'POST', body: { op: 'dec' } });
      check('하트 dec → 0 (음수 없음)', heart.status === 200 && heart.data.hearts === 0, JSON.stringify(heart.data));

      /* 8. 하트 레이트리밋 */
      let limited = 0;
      for (let i = 0; i < 42; i++) {
        const h = await call(worker, env, '/api/boards/' + boardId + '/messages/' + msgId + '/heart', { method: 'POST', body: { op: 'inc' } });
        if (h.status === 429) limited++;
      }
      check('하트 레이트리밋(분당 40회) 동작', limited >= 1, '429 응답 ' + limited + '회');

      /* 9. 보드 수정 권한 */
      r = await call(worker, env, '/api/boards/' + boardId, { method: 'PUT', body: { name: '새 이름' } });
      check('PUT 보드: 키 없으면 403', r.status === 403, String(r.status));
      r = await call(worker, env, '/api/boards/' + boardId, {
        method: 'PUT', headers: { 'X-Edit-Key': 'wrong' }, body: { name: '새 이름' }
      });
      check('PUT 보드: 틀린 키는 403', r.status === 403, String(r.status));
      r = await call(worker, env, '/api/boards/' + boardId, {
        method: 'PUT', headers: { 'X-Edit-Key': editKey }, body: { name: '새 이름', goal: 500 }
      });
      check('PUT 보드: 올바른 키는 200 + 반영', r.status === 200 && r.data.board.name === '새 이름' && r.data.board.goal === 500,
        JSON.stringify(r.data && r.data.board));

      /* 10. 없는 보드 */
      r = await call(worker, env, '/api/boards/nope999');
      check('없는 보드 → 404', r.status === 404, String(r.status));

      /* 11. 도배 방지 */
      const env2 = makeEnv();
      const create2 = await call(worker, env2, '/api/boards', { method: 'POST', body: { board: boardPayload() } });
      const b2 = create2.data.id;
      r = await call(worker, env2, '/api/boards/' + b2 + '/messages', { method: 'POST', body: { nick: '팬', text: '같은 문구' } });
      check('도배 방지: 첫 등록 성공', r.status === 201, String(r.status));
      r = await call(worker, env2, '/api/boards/' + b2 + '/messages', { method: 'POST', body: { nick: '팬', text: '같은 문구' } });
      check('도배 방지: 60초 내 같은 문구 429', r.status === 429, String(r.status));

      /* 12. 메시지 레이트리밋 */
      const env3 = makeEnv();
      const create3 = await call(worker, env3, '/api/boards', { method: 'POST', body: { board: boardPayload() } });
      const b3 = create3.data.id;
      let okCount = 0;
      let hitLimit = false;
      for (let i = 0; i < 8; i++) {
        const res = await call(worker, env3, '/api/boards/' + b3 + '/messages', {
          method: 'POST', body: { nick: '팬', text: '문구 번호 ' + i } // 문구가 달라 도배 방지는 통과
        });
        if (res.status === 201) okCount++;
        if (res.status === 429) { hitLimit = true; break; }
      }
      check('메시지 레이트리밋(10분 6회) 동작', okCount === 6 && hitLimit, '성공 ' + okCount + '회');

      /* 13. 출처 제한 (브라우저에서는 Origin 헤더를 직접 못 넣으므로 요청 스텁으로 검증) */
      const evilRequest = {
        url: 'https://worker.example/api/health',
        method: 'GET',
        headers: { get: (name) => (name === 'Origin' ? 'https://evil.example' : null) },
        json: async () => null
      };
      const badOrigin = await worker.fetch(evilRequest, env);
      check('허용되지 않은 출처 → 403', badOrigin.status === 403, String(badOrigin.status));
      const goodRequest = {
        url: 'https://worker.example/api/health',
        method: 'GET',
        headers: { get: (name) => (name === 'Origin' ? ORIGIN : null) },
        json: async () => null
      };
      const okOrigin = await worker.fetch(goodRequest, env);
      check('허용된 출처(monpick.github.io) → 200', okOrigin.status === 200, String(okOrigin.status));

      /* 14. 보드 생성 검증 */
      const badBoard = await call(worker, env, '/api/boards', { method: 'POST', body: { board: { name: '', date: 'x' } } });
      check('잘못된 보드 설정 → 400', badBoard.status === 400, String(badBoard.status));

      /* 15. 카드 삭제 */
      r = await call(worker, env, '/api/boards/' + boardId + '/messages/' + msgId, {
        method: 'DELETE', headers: { 'X-Edit-Key': editKey }
      });
      check('카드 삭제(키 보유) → 200', r.status === 200, String(r.status));
      r = await call(worker, env, '/api/boards/' + boardId);
      check('삭제 후 목록에서 사라짐', r.status === 200 && !r.data.messages.some(function (m) { return m.id === msgId; }));

      /* 16. KV 바인딩 누락 */
      const noKv = await worker.fetch(new Request('https://worker.example/api/health'), {});
      check('KV 없으면 500 + 안내', noKv.status === 500, String(noKv.status));
    } catch (e) {
      fail('Worker 테스트 실행', String(e && e.stack || e));
    }
    return results;
  };
})();
