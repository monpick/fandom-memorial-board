/**
 * 최애 기념관 — 공유 백엔드 (Cloudflare Worker + KV) 골격
 * ------------------------------------------------------------
 * 기본값은 "브라우저 저장 모드"이며, 이 Worker는 팬들이 한 보드에 함께
 * 글을 남기고 싶을 때만 배포해서 쓰는 선택 부품입니다. (이 저장소에서는 배포하지 않습니다.)
 *
 * 배포 방법은 README.md 의 "공유 백엔드 연결" 항목을 참고하세요.
 *
 * 엔드포인트
 *   GET    /api/health
 *   POST   /api/boards                       보드 생성/등록  { id?, board }
 *   GET    /api/boards/:boardId              보드 + 카드 목록
 *   PUT    /api/boards/:boardId              보드 설정 수정 (X-Edit-Key 필요)
 *   POST   /api/boards/:boardId/messages     축하 카드 등록
 *   DELETE /api/boards/:boardId/messages/:id 카드 삭제 (X-Edit-Key, 작성자 키)
 *   POST   /api/boards/:boardId/messages/:id/heart  응원 하트 토글
 *
 * KV 키
 *   board:{id}            보드 설정 + editKey 해시
 *   msg:{boardId}:{msgId} 카드 한 장
 *   idx:{boardId}         카드 id 배열 (최신순, 최대 500)
 *   rl:{scope}:{ip}       레이트리밋 카운터 (TTL)
 *   last:{ip}             도배 방지용 최근 문구 해시 (TTL 60초)
 *
 * ⚠️ 한계(정직하게)
 *   - KV 는 eventually consistent 입니다. 짧은 순간 같은 카드가 중복으로 보일 수 있어,
 *     엄격한 동시성이 필요하면 Durable Objects 로 바꾸는 것이 좋습니다.
 *   - 하트는 로그인 없는 공개 API라 IP 기준 레이트리밋만 겁니다. 악의적 반복 클릭을
 *     완전히 막지는 못합니다(카운트가 부풀 수 있음). 필요하면 Turnstile 을 붙이세요.
 */

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer'
};

const LIMITS = { name: 24, anniv: 30, intro: 80, nick: 12, msg: 140, tlTitle: 40, boardId: 32, tag: 16 };
const TAGS = new Set(['', 'birthday', 'origin', 'legend', 'cheer']);
const BADGES = new Set(['b1', 'b2', 'b3', 'b4', 'b5', 'b6']);
const THEMES = new Set(['starlight', 'cherry', 'ocean', 'gold']);
const MAX_MESSAGES = 500;

/* ------------------------------ 유틸 ------------------------------ */

function json(data, status = 200, origin = '*') {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, 'Access-Control-Allow-Origin': origin }
  });
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,X-Edit-Key',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function allowedOrigin(request, env) {
  const origin = request.headers.get('Origin') || '';
  const list = (env.ALLOWED_ORIGINS || 'https://monpick.github.io,http://localhost:8788,http://127.0.0.1:8000')
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (list.includes(origin)) return origin;
  return list[0]; // 허용 목록 밖이면 기본 배포 도메인만 허용
}

function isAllowedOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return true; // 서버-서버/curl 요청
  return allowedOrigin(request, env) === origin;
}

function cleanText(value, max, multiline = false) {
  let s = String(value == null ? '' : value).replace(/\r\n?/g, '\n');
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (multiline) {
    s = s.split('\n').map((line) => line.replace(/[ \t\u00A0]+/g, ' ').trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n');
  } else {
    s = s.replace(/[\s\u00A0]+/g, ' ');
  }
  s = s.trim();
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('') : s;
}

function countChars(v) {
  return Array.from(String(v == null ? '' : v)).length;
}

function parseISODate(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return value;
}

function randomId(prefix, len = 10) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return prefix + out;
}

async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
}

/** KV 기반 고정 윈도우 레이트리밋. 통과 시 true. */
async function rateLimit(env, scope, ip, limit, windowSec) {
  const bucket = Math.floor(Date.now() / (windowSec * 1000));
  const key = `rl:${scope}:${ip}:${bucket}`;
  const current = Number(await env.MEMORIAL_KV.get(key)) || 0;
  if (current >= limit) return false;
  await env.MEMORIAL_KV.put(key, String(current + 1), { expirationTtl: windowSec + 10 });
  return true;
}

function validBoardInput(raw) {
  const board = raw && typeof raw === 'object' ? raw : {};
  const name = cleanText(board.name, LIMITS.name);
  const anniv = cleanText(board.anniv, LIMITS.anniv);
  const date = parseISODate(board.date);
  const intro = cleanText(board.intro, LIMITS.intro);
  const theme = THEMES.has(board.theme) ? board.theme : 'starlight';
  const emoji = cleanText(board.emoji, 8) || '🎂';
  const goalNum = Math.floor(Number(board.goal));
  const goal = Number.isFinite(goalNum) && goalNum >= 1 && goalNum <= 99999 ? goalNum : 1004;
  if (!name || !anniv || !date) return null;
  if (countChars(name) > LIMITS.name || countChars(anniv) > LIMITS.anniv) return null;
  return { name, anniv, date, intro, theme, emoji, goal };
}

async function readBoard(env, boardId) {
  const raw = await env.MEMORIAL_KV.get(`board:${boardId}`, 'json');
  return raw || null;
}

async function readMessages(env, boardId, limit = MAX_MESSAGES) {
  const ids = (await env.MEMORIAL_KV.get(`idx:${boardId}`, 'json')) || [];
  const slice = ids.slice(0, limit);
  const rows = await Promise.all(slice.map((id) => env.MEMORIAL_KV.get(`msg:${boardId}:${id}`, 'json')));
  return rows.filter(Boolean);
}

function publicBoard(board) {
  const { editKeyHash, ...rest } = board;
  return rest;
}

/* ------------------------------ 라우팅 ------------------------------ */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = allowedOrigin(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...JSON_HEADERS, ...corsHeaders(origin) } });
    }
    if (!isAllowedOrigin(request, env)) {
      return json({ message: '허용되지 않은 출처입니다.' }, 403, origin);
    }
    if (!env.MEMORIAL_KV) {
      return json({ message: 'KV 바인딩(MEMORIAL_KV)이 없습니다. wrangler 설정을 확인하세요.' }, 500, origin);
    }

    const parts = url.pathname.replace(/\/+$/, '').split('/').filter(Boolean);

    try {
      // GET /api/health
      if (parts[0] === 'api' && parts[1] === 'health' && request.method === 'GET') {
        return json({ ok: true, service: 'fandom-memorial-board', time: new Date().toISOString() }, 200, origin);
      }

      // /api/boards
      if (parts[0] === 'api' && parts[1] === 'boards') {
        const boardId = parts[2] || '';
        const rest = parts.slice(3);

        // POST /api/boards — 생성 또는 같은 id로 재등록(멱등)
        if (!boardId && request.method === 'POST') {
          return await createBoard(request, env, origin);
        }

        if (!boardId) return json({ message: '보드 id가 필요합니다.' }, 400, origin);
        if (!/^[A-Za-z0-9_-]{4,40}$/.test(boardId)) return json({ message: '보드 id 형식이 올바르지 않습니다.' }, 400, origin);

        const board = await readBoard(env, boardId);
        if (!board) return json({ message: '보드를 찾을 수 없습니다.' }, 404, origin);

        // GET /api/boards/:id
        if (rest.length === 0 && request.method === 'GET') {
          const limitParam = Math.min(MAX_MESSAGES, Math.max(1, Number(url.searchParams.get('limit')) || 200));
          const messages = await readMessages(env, boardId, limitParam);
          return json({
            board: publicBoard(board),
            messages,
            stats: { cards: messages.length, hearts: messages.reduce((s, m) => s + (Number(m.hearts) || 0), 0) }
          }, 200, origin);
        }

        // PUT /api/boards/:id
        if (rest.length === 0 && request.method === 'PUT') {
          const key = request.headers.get('X-Edit-Key') || '';
          if (!key || (await sha256(key)) !== board.editKeyHash) {
            return json({ message: '수정 권한이 없습니다. (X-Edit-Key)' }, 403, origin);
          }
          const body = await safeJson(request);
          const patch = validBoardInput({ ...board, ...(body || {}) });
          if (!patch) return json({ message: '보드 설정 값이 올바르지 않습니다.' }, 400, origin);
          const next = { ...board, ...patch };
          await env.MEMORIAL_KV.put(`board:${boardId}`, JSON.stringify(next));
          return json({ ok: true, board: publicBoard(next) }, 200, origin);
        }

        // /api/boards/:id/messages
        if (rest[0] === 'messages') {
          const messageId = rest[1] || '';

          if (!messageId && request.method === 'POST') {
            return await createMessage(request, env, origin, boardId);
          }
          if (!messageId) return json({ message: '메시지 id가 필요합니다.' }, 400, origin);

          const msgKey = `msg:${boardId}:${messageId}`;
          const message = await env.MEMORIAL_KV.get(msgKey, 'json');
          if (!message) return json({ message: '카드를 찾을 수 없습니다.' }, 404, origin);

          // POST /api/boards/:id/messages/:mid/heart
          if (rest[2] === 'heart' && request.method === 'POST') {
            const ip = clientIp(request);
            if (!(await rateLimit(env, 'heart', ip, 40, 60))) {
              return json({ message: '너무 빠르게 누르고 있어요. 잠시 후 다시 시도해 주세요.' }, 429, origin);
            }
            const body = await safeJson(request);
            const op = body && body.op === 'dec' ? 'dec' : 'inc';
            const hearts = Math.max(0, Math.min(999999, (Number(message.hearts) || 0) + (op === 'inc' ? 1 : -1)));
            const next = { ...message, hearts };
            await env.MEMORIAL_KV.put(msgKey, JSON.stringify(next));
            return json({ ok: true, id: messageId, hearts }, 200, origin);
          }

          // DELETE /api/boards/:id/messages/:mid
          if (request.method === 'DELETE') {
            const key = request.headers.get('X-Edit-Key') || '';
            if (!key || (await sha256(key)) !== board.editKeyHash) {
              return json({ message: '삭제 권한이 없습니다.' }, 403, origin);
            }
            await env.MEMORIAL_KV.delete(msgKey);
            const ids = (await env.MEMORIAL_KV.get(`idx:${boardId}`, 'json')) || [];
            await env.MEMORIAL_KV.put(`idx:${boardId}`, JSON.stringify(ids.filter((id) => id !== messageId)));
            return json({ ok: true }, 200, origin);
          }
          return json({ message: '지원하지 않는 메서드입니다.' }, 405, origin);
        }

        return json({ message: '없는 엔드포인트입니다.' }, 404, origin);
      }

      return json({ message: '없는 엔드포인트입니다.' }, 404, origin);
    } catch (err) {
      // 내부 오류는 자세히 노출하지 않습니다.
      return json({ message: '서버에서 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.' }, 500, origin);
    }
  }
};

async function safeJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function createBoard(request, env, origin) {
  const ip = clientIp(request);
  if (!(await rateLimit(env, 'board', ip, 5, 3600))) {
    return json({ message: '보드를 너무 많이 만들었어요. 한 시간 뒤에 다시 시도해 주세요.' }, 429, origin);
  }
  const body = await safeJson(request);
  const board = validBoardInput(body && body.board);
  if (!board) return json({ message: '보드 설정이 올바르지 않습니다.' }, 400, origin);

  let id = typeof (body && body.id) === 'string' ? body.id : '';
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(id)) id = randomId('b', 10);

  const existing = await readBoard(env, id);
  if (existing) {
    return json({ id, board: publicBoard(existing), existing: true }, 200, origin);
  }

  const editKey = randomId('ek_', 24);
  const record = {
    id,
    ...board,
    createdAt: new Date().toISOString(),
    editKeyHash: await sha256(editKey)
  };
  await env.MEMORIAL_KV.put(`board:${id}`, JSON.stringify(record));
  await env.MEMORIAL_KV.put(`idx:${id}`, JSON.stringify([]));
  return json({ ok: true, id, editKey, board: publicBoard(record) }, 201, origin);
}

async function createMessage(request, env, origin, boardId) {
  const ip = clientIp(request);
  if (!(await rateLimit(env, 'msg', ip, 6, 600))) {
    return json({ message: '카드를 너무 많이 남겼어요. 10분 뒤에 다시 시도해 주세요.' }, 429, origin);
  }

  const body = await safeJson(request);
  const nick = cleanText(body && body.nick, 400);
  const text = cleanText(body && body.text, 4000, true);
  const badge = BADGES.has(body && body.badge) ? body.badge : 'b1';
  const tag = TAGS.has(body && body.tag) ? body.tag : '';

  if (!nick || !text) return json({ message: '닉네임과 메시지를 입력해 주세요.' }, 400, origin);
  if (countChars(nick) > LIMITS.nick) return json({ message: `닉네임은 ${LIMITS.nick}자까지 가능합니다.` }, 400, origin);
  if (countChars(text) > LIMITS.msg) return json({ message: `메시지는 ${LIMITS.msg}자까지 가능합니다.` }, 400, origin);
  if (text.split('\n').length > 6) return json({ message: '줄바꿈은 6줄까지 가능합니다.' }, 400, origin);

  // 도배 방지: 같은 IP가 60초 안에 같은 문구를 다시 보내면 거부
  const fingerprint = await sha256(`${ip}|${nick}|${text}`);
  const last = await env.MEMORIAL_KV.get(`last:${ip}`);
  if (last === fingerprint) {
    return json({ message: '같은 내용을 방금 남겼어요. 잠시 후 다시 시도해 주세요.' }, 429, origin);
  }
  await env.MEMORIAL_KV.put(`last:${ip}`, fingerprint, { expirationTtl: 60 });

  const id = randomId('m', 12);
  const message = {
    id,
    nick,
    text,
    badge,
    tag,
    hearts: 0,
    createdAt: new Date().toISOString()
  };
  await env.MEMORIAL_KV.put(`msg:${boardId}:${id}`, JSON.stringify(message));
  const ids = (await env.MEMORIAL_KV.get(`idx:${boardId}`, 'json')) || [];
  const nextIds = [id, ...ids.filter((x) => x !== id)].slice(0, MAX_MESSAGES);
  await env.MEMORIAL_KV.put(`idx:${boardId}`, JSON.stringify(nextIds));
  return json({ ok: true, message }, 201, origin);
}
