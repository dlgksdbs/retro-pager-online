'use strict';

/* =============================================================================
   삐삐 P-2012 · 원조 숫자 전용 레트로 호출기 서버
   -----------------------------------------------------------------------------
   · Node.js 내장 http + ws (외부 의존성 ws 하나뿐)
   · 계정/번호/호출 기록은 JSON 파일에 저장 (오프라인 수신함 유지)
   · 같은 번호로 들어온 호출은 WebSocket 으로 즉시 push
   ============================================================================= */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { createPush } = require('./push');
const escapeGame = require('./betrayal');

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const STARTED = Date.now();
const MAX_MESSAGES_PER_USER = 300;
const MAX_TEXT = 120;
const push = createPush({ dataDir: DATA_DIR });
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self' ws: wss:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'"
].join('; ');

/* ------------------------------------------------------------------ storage */

function emptyDb() {
  return { version: 1, users: [], sessions: {}, messages: [], seq: 1 };
}

let db = emptyDb();
let saveTimer = null;
let saving = false;

function loadDb() {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.messages)) {
      db = Object.assign(emptyDb(), parsed);
      db.sessions = db.sessions || {};
    }
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('[db] 읽기 실패:', e.message);
  }
}

function flush() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  } catch (e) {
    console.error('[db] 저장 실패:', e.message);
  }
}

function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(flush, 50);
}

/* ------------------------------------------------------------------- helpers */

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

function makeToken() {
  return crypto.randomBytes(24).toString('hex');
}

function digitsOf(value) {
  return String(value == null ? '' : value).replace(/[^0-9]/g, '');
}

/** 4~11자리 숫자를 옛날 삐삐 번호 모양(012-8282-8282)으로 */
function formatPager(digits) {
  const d = digitsOf(digits);
  if (!d) return '';
  if (d.length <= 4) return d;
  if (d.length <= 7) return d.slice(0, 3) + '-' + d.slice(3);
  return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
}

function normalizeMessageDigits(value) {
  let s = String(value == null ? '' : value).replace(/\s+/g, '').replace(/[^0-9-]/g, '');
  s = s.replace(/-+/g, '-').replace(/^-|-$/g, '');
  return s;
}

/** 문자(한글·영문) — 제어문자·과도한 공백만 정리하고, 렌더링 쪽에서 이스케이프한다 */
function normalizeMessageText(value) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
}

function pubUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    pager: user.pager || null,
    pagerFormatted: user.pager ? formatPager(user.pager) : null,
    createdAt: user.createdAt
  };
}

function pubMessage(m) {
  return {
    id: m.id,
    fromPager: formatPager(m.fromPager),
    toPager: formatPager(m.toPager),
    digits: m.digits || '',
    text: m.text || '',
    ts: m.ts,
    read: !!m.read
  };
}

function findUserById(id) {
  return db.users.find((u) => u.id === id) || null;
}
function findUserByName(name) {
  const lower = String(name || '').trim().toLowerCase();
  return db.users.find((u) => u.usernameLower === lower) || null;
}
function findUserByPager(pager) {
  const d = digitsOf(pager);
  if (!d) return null;
  return db.users.find((u) => u.pager === d) || null;
}

function inboxOf(userId) {
  return db.messages
    .filter((m) => m.toUserId === userId)
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_MESSAGES_PER_USER)
    .map(pubMessage);
}
function outboxOf(userId) {
  return db.messages
    .filter((m) => m.fromUserId === userId)
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_MESSAGES_PER_USER)
    .map(pubMessage);
}
function unreadOf(userId) {
  return db.messages.filter((m) => m.toUserId === userId && !m.read).length;
}

/* --------------------------------------------------------------------- http */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch (e) {
        reject(Object.assign(new Error('bad json'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function authUser(req) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;
  const session = db.sessions[token];
  if (!session) return null;
  return findUserById(session.userId);
}

const sendLog = new Map(); // userId -> [timestamps]
function tooFast(userId) {
  const now = Date.now();
  const arr = (sendLog.get(userId) || []).filter((t) => now - t < 60 * 1000);
  arr.push(now);
  sendLog.set(userId, arr);
  return arr.length > 30;
}

/* --------------------------------------------------------------------- ws */

const sockets = new Map(); // userId -> Set<ws>

function pushTo(userId, payload) {
  const set = sockets.get(userId);
  if (!set) return 0;
  const text = JSON.stringify(payload);
  let n = 0;
  for (const ws of set) {
    if (ws.readyState === ws.OPEN) {
      try {
        ws.send(text);
        n++;
      } catch (e) {
        /* ignore */
      }
    }
  }
  return n;
}

/* ------------------------------------------------------------------- server */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/healthz') {
    return sendJson(res, 200, {
      ok: true,
      name: 'retro-pager-online',
      uptime: Math.round((Date.now() - STARTED) / 1000),
      users: db.users.length,
      messages: db.messages.length,
      pushSubs: push._state.subs.length,
      escapeRooms: escapeGame.rooms.size
    });
  }

  // 방탈출 게임 페이지 (상단 창 전환 버튼이 여기로 보낸다)
  if (pathname === '/escape' || pathname === '/escape/') {
    return fs.readFile(path.join(PUBLIC_DIR, 'escape.html'), (err, data) => {
      if (err) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end('escape page missing');
      }
      res.writeHead(200, {
        'content-type': MIME['.html'],
        'cache-control': 'no-store, no-cache, must-revalidate',
        'content-security-policy': CSP,
        'content-length': data.length
      });
      res.end(data);
    });
  }

  if (pathname === '/api/escape' || pathname.startsWith('/api/escape/')) {
    return escapeGame.handleHttp(req, res, pathname);
  }

  if (pathname.startsWith('/api/')) {
    try {
      return await handleApi(req, res, pathname, url);
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error('[api]', pathname, e);
      return sendJson(res, status, { error: e.status ? e.message : '서버 오류가 났어' });
    }
  }

  // static (정적 파일은 항상 새로 받는다 — 폰 캐시 문제 방지)
  let filePath = pathname === '/' ? '/index.html' : pathname;
  if (!path.extname(filePath)) filePath = '/index.html';
  const full = path.join(PUBLIC_DIR, path.normalize(filePath).replace(/^([/\\])+/, ''));
  if (!full.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'forbidden' });
  fs.readFile(full, (err, data) => {
    if (err) {
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
        if (e2) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          return res.end('not found');
        }
        res.writeHead(200, {
          'content-type': MIME['.html'],
          'cache-control': 'no-store, no-cache, must-revalidate',
          'content-security-policy': CSP
        });
        res.end(html);
      });
      return;
    }
    const ext = path.extname(full).toLowerCase();
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store, no-cache, must-revalidate',
      'content-length': data.length
    };
    if (ext === '.html') headers['content-security-policy'] = CSP;
    res.writeHead(200, headers);
    res.end(data);
  });
});

async function handleApi(req, res, pathname, url) {
  const method = req.method;

  if (pathname === '/api/register' && method === 'POST') {
    const body = await readBody(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!/^[0-9A-Za-z가-힣_\-]{2,20}$/.test(username)) {
      throw { status: 400, message: '아이디는 한글·영문·숫자 2~20자로 정해줘' };
    }
    if (password.length < 4 || password.length > 64) {
      throw { status: 400, message: '비밀번호는 4자 이상으로 정해줘' };
    }
    if (findUserByName(username)) throw { status: 409, message: '이미 쓰고 있는 아이디야' };
    const salt = crypto.randomBytes(12).toString('hex');
    const user = {
      id: crypto.randomUUID(),
      username,
      usernameLower: username.toLowerCase(),
      salt,
      hash: hashPassword(password, salt),
      pager: null,
      createdAt: Date.now()
    };
    db.users.push(user);
    const token = makeToken();
    db.sessions[token] = { userId: user.id, createdAt: Date.now() };
    save();
    return sendJson(res, 200, { token, user: pubUser(user) });
  }

  if (pathname === '/api/login' && method === 'POST') {
    const body = await readBody(req);
    const user = findUserByName(body.username);
    const password = String(body.password || '');
    const ok = user && crypto.timingSafeEqual(
      Buffer.from(hashPassword(password, user.salt), 'hex'),
      Buffer.from(user.hash, 'hex')
    );
    if (!ok) throw { status: 401, message: '아이디나 비밀번호가 맞지 않아' };
    const token = makeToken();
    db.sessions[token] = { userId: user.id, createdAt: Date.now() };
    save();
    return sendJson(res, 200, { token, user: pubUser(user) });
  }

  if (pathname === '/api/pager/check' && method === 'GET') {
    const d = digitsOf(url.searchParams.get('pager'));
    if (d.length < 4 || d.length > 11) {
      return sendJson(res, 200, { available: false, reason: 'length', formatted: formatPager(d) });
    }
    const owner = findUserByPager(d);
    return sendJson(res, 200, {
      available: !owner,
      reason: owner ? 'taken' : null,
      formatted: formatPager(d)
    });
  }

  if (pathname === '/api/push/public-key' && method === 'GET') {
    return sendJson(res, 200, { key: push.publicKey() });
  }

  const me = authUser(req);
  if (!me) throw { status: 401, message: '로그인이 풀렸어. 다시 로그인해줘' };

  if (pathname === '/api/me' && method === 'GET') {
    return sendJson(res, 200, {
      user: pubUser(me),
      inbox: inboxOf(me.id),
      outbox: outboxOf(me.id),
      unread: unreadOf(me.id)
    });
  }

  if (pathname === '/api/logout' && method === 'POST') {
    const header = String(req.headers.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (token && db.sessions[token]) {
      delete db.sessions[token];
      save();
    }
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/pager' && method === 'POST') {
    const body = await readBody(req);
    const d = digitsOf(body.pager);
    if (d.length < 4 || d.length > 11) {
      throw { status: 400, message: '번호는 숫자 4~11자리로 정해줘' };
    }
    const owner = findUserByPager(d);
    if (owner && owner.id !== me.id) throw { status: 409, message: '그 번호는 이미 누가 쓰고 있어' };
    me.pager = d;
    save();
    pushTo(me.id, { type: 'me', user: pubUser(me) });
    return sendJson(res, 200, { user: pubUser(me) });
  }

  if (pathname === '/api/lookup' && method === 'GET') {
    const d = digitsOf(url.searchParams.get('pager'));
    const user = findUserByPager(d);
    if (!user) return sendJson(res, 200, { exists: false, formatted: formatPager(d) });
    const set = sockets.get(user.id);
    return sendJson(res, 200, {
      exists: true,
      formatted: formatPager(user.pager),
      online: !!(set && set.size),
      push: push.countFor(user.id) > 0
    });
  }

  if (pathname === '/api/send' && method === 'POST') {
    if (!me.pager) throw { status: 400, message: '먼저 내 삐삐 번호를 정해줘' };
    if (tooFast(me.id)) throw { status: 429, message: '너무 빨리 많이 보냈어. 잠깐 쉬었다 보내' };
    const body = await readBody(req);
    const to = findUserByPager(body.to);
    if (!to) throw { status: 404, message: '그 번호의 삐삐가 없어. 번호를 다시 확인해줘' };
    if (to.id === me.id) throw { status: 400, message: '내 번호로는 보낼 수 없어' };
    const digits = normalizeMessageDigits(body.digits);
    const text = normalizeMessageText(body.text);
    const count = digitsOf(digits).length;
    if (digits && (count < 1 || count > 20)) {
      throw { status: 400, message: '숫자는 1~20자리로 찍어줘' };
    }
    if (!digits && !text) {
      throw { status: 400, message: '숫자나 문자를 하나는 보내야 해' };
    }
    if (text.length > MAX_TEXT) throw { status: 400, message: '문자는 ' + MAX_TEXT + '자까지 보낼 수 있어' };
    const msg = {
      id: 'm' + (db.seq++),
      fromUserId: me.id,
      fromPager: me.pager,
      toUserId: to.id,
      toPager: to.pager,
      digits,
      text,
      ts: Date.now(),
      read: false
    };
    db.messages.push(msg);
    // 오래된 기록 정리
    if (db.messages.length > 5000) db.messages = db.messages.slice(-4000);
    save();
    const delivered = pushTo(to.id, { type: 'call', message: pubMessage(msg) });
    // 웹 푸시 (앱이 닫혀 있어도 알림)
    const preview = text || digits;
    push
      .sendToUser(to, {
        title: '삐삐 · ' + formatPager(me.pager),
        body: preview.slice(0, 90),
        url: '/?inbox=' + encodeURIComponent(msg.id),
        tag: 'pager-' + msg.id,
        digits,
        text: text.slice(0, 90),
        ts: msg.ts
      })
      .catch(() => {});
    return sendJson(res, 200, { ok: true, message: pubMessage(msg), delivered: delivered > 0 });
  }

  if (pathname === '/api/read' && method === 'POST') {
    const body = await readBody(req);
    let changed = 0;
    if (body.all) {
      for (const m of db.messages) {
        if (m.toUserId === me.id && !m.read) {
          m.read = true;
          changed++;
        }
      }
    } else {
      const m = db.messages.find((x) => x.id === body.id && x.toUserId === me.id);
      if (m && !m.read) {
        m.read = true;
        changed++;
      }
    }
    if (changed) save();
    return sendJson(res, 200, { ok: true, changed, unread: unreadOf(me.id) });
  }

  if (pathname === '/api/push/subscribe' && method === 'POST') {
    const body = await readBody(req);
    const r = push.subscribe(me, body.subscription || body, req.headers['user-agent']);
    if (!r.ok) throw { status: 400, message: '구독 정보가 올바르지 않아' };
    return sendJson(res, 200, { ok: true, count: r.count });
  }

  if (pathname === '/api/push/unsubscribe' && method === 'POST') {
    const body = await readBody(req);
    const n = push.unsubscribe(me.id, body.endpoint);
    return sendJson(res, 200, { ok: true, removed: n });
  }

  if (pathname === '/api/push/status' && method === 'GET') {
    return sendJson(res, 200, { ok: true, count: push.countFor(me.id), key: push.publicKey() });
  }

  throw { status: 404, message: '없는 주소야' };
}

/* --------------------------------------------------------------------- boot */

const wss = new WebSocketServer({ noServer: true });

// /ws(삐삐) 업그레이드 라우팅
server.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch (e) {
    pathname = '';
  }
  if (pathname !== '/ws') return;
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws, req) => {
  let userId = null;
  try {
    const u = new URL(req.url, 'http://localhost');
    const token = u.searchParams.get('token') || '';
    const session = db.sessions[token];
    if (session) userId = session.userId;
  } catch (e) {
    /* ignore */
  }
  if (!userId || !findUserById(userId)) {
    try {
      ws.close(4001, 'auth');
    } catch (e) {
      /* ignore */
    }
    return;
  }

  ws.isAlive = true;
  ws.userId = userId;
  if (!sockets.has(userId)) sockets.set(userId, new Set());
  sockets.get(userId).add(ws);

  const user = findUserById(userId);
  try {
    ws.send(JSON.stringify({
      type: 'hello',
      user: pubUser(user),
      unread: unreadOf(userId)
    }));
  } catch (e) {
    /* ignore */
  }

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    ws.isAlive = true;
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch (e) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ping') {
      try {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      } catch (e) {
        /* ignore */
      }
    }
  });

  ws.on('close', () => {
    const set = sockets.get(userId);
    if (set) {
      set.delete(ws);
      if (!set.size) sockets.delete(userId);
    }
  });

  ws.on('error', () => {
    try {
      ws.terminate();
    } catch (e) {
      /* ignore */
    }
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      try {
        ws.terminate();
      } catch (e) {
        /* ignore */
      }
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch (e) {
      /* ignore */
    }
  }
}, 30000);
heartbeat.unref();

loadDb();
escapeGame.attach(server);
server.listen(PORT, HOST, () => {
  console.log(
    `[삐삐 P-2012] http://${HOST}:${PORT} · users=${db.users.length} messages=${db.messages.length} · push=${push._state.subs.length} · escapeRooms=${escapeGame.rooms.size}`
  );
});

function shutdown() {
  flush();
  clearInterval(heartbeat);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
