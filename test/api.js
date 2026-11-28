'use strict';

/* =============================================================================
   삐삐 P-2012 · 서버 API 테스트 (외부 테스트 프레임워크 없이 node 내장만)
   실행: node test/api.js
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.TEST_PORT || 4511);
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pager-api-'));

process.env.PORT = String(PORT);
process.env.DATA_DIR = DATA_DIR;

const WebSocket = require('ws');
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + name);
  } else {
    failures.push(name);
    console.error('  ✗ ' + name, extra === undefined ? '' : JSON.stringify(extra));
  }
}

async function call(pathname, opts) {
  const o = opts || {};
  const headers = { 'content-type': 'application/json' };
  if (o.token) headers.authorization = 'Bearer ' + o.token;
  const res = await fetch(BASE + pathname, {
    method: o.method || 'GET',
    headers,
    body: o.body ? JSON.stringify(o.body) : undefined
  });
  let data = {};
  try {
    data = await res.json();
  } catch (e) {
    data = {};
  }
  return { status: res.status, data };
}

function waitFor(ws, predicate, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms || 2500);
    const onMsg = (raw) => {
      let d;
      try {
        d = JSON.parse(String(raw));
      } catch (e) {
        return;
      }
      if (predicate(d)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(d);
      }
    };
    ws.on('message', onMsg);
  });
}

(async () => {
  const { server } = { server: null };
  require(path.join(__dirname, '..', 'server.js'));
  await sleep(350);

  console.log('\n[healthz / static]');
  {
    const res = await fetch(BASE + '/healthz');
    const j = await res.json();
    ok('healthz 200 + name', res.status === 200 && j.ok === true && j.name === 'retro-pager-online', j);
    const page = await fetch(BASE + '/');
    const html = await page.text();
    ok('index.html 200', page.status === 200 && html.includes('P-2012'));
    const css = await fetch(BASE + '/style.css');
    ok('style.css 200', css.status === 200);
    ok('SPA fallback', (await fetch(BASE + '/some/deep/link')).status === 200);
  }

  console.log('\n[회원가입 / 로그인]');
  let tokenA = '';
  let tokenB = '';
  {
    const bad = await call('/api/register', { method: 'POST', body: { username: 'a', password: '1234' } });
    ok('짧은 아이디 거절(400)', bad.status === 400 && /2~20/.test(bad.data.error), bad);

    const shortPw = await call('/api/register', { method: 'POST', body: { username: 'testuser', password: '123' } });
    ok('짧은 비밀번호 거절(400)', shortPw.status === 400, shortPw);

    const a = await call('/api/register', { method: 'POST', body: { username: 'hana', password: '1234' } });
    ok('A 가입 성공 + 토큰', a.status === 200 && !!a.data.token && a.data.user.username === 'hana', a.data);
    tokenA = a.data.token;
    ok('가입 직후 번호 없음', a.data.user.pager === null);

    const dup = await call('/api/register', { method: 'POST', body: { username: 'HANA', password: '1234' } });
    ok('아이디 중복 거절(409)', dup.status === 409, dup);

    const wrong = await call('/api/login', { method: 'POST', body: { username: 'hana', password: '0000' } });
    ok('틀린 비밀번호 거절(401)', wrong.status === 401, wrong);

    const login = await call('/api/login', { method: 'POST', body: { username: 'hana', password: '1234' } });
    ok('로그인 성공', login.status === 200 && !!login.data.token, login.status);
    tokenA = login.data.token;

    const b = await call('/api/register', { method: 'POST', body: { username: 'hanb', password: 'abcd' } });
    ok('B 가입 성공', b.status === 200 && !!b.data.token);
    tokenB = b.data.token;

    const noAuth = await call('/api/me');
    ok('토큰 없이 /api/me 401', noAuth.status === 401);
  }

  console.log('\n[내 삐삐 번호]');
  {
    const short = await call('/api/pager', { method: 'POST', token: tokenA, body: { pager: '123' } });
    ok('3자리 번호 거절(400)', short.status === 400, short);

    const free = await call('/api/pager/check?pager=012-1004-1004');
    ok('중복확인 가능(true)', free.data.available === true && free.data.formatted === '012-1004-1004', free.data);

    const setA = await call('/api/pager', { method: 'POST', token: tokenA, body: { pager: '012-1004-1004' } });
    ok('A 번호 등록', setA.status === 200 && setA.data.user.pager === '01210041004' && setA.data.user.pagerFormatted === '012-1004-1004', setA.data.user);

    const taken = await call('/api/pager/check?pager=01210041004');
    ok('등록된 번호는 사용 불가', taken.data.available === false && taken.data.reason === 'taken', taken.data);

    const dup = await call('/api/pager', { method: 'POST', token: tokenB, body: { pager: '012-1004-1004' } });
    ok('남의 번호 등록 거절(409)', dup.status === 409, dup);

    const setB = await call('/api/pager', { method: 'POST', token: tokenB, body: { pager: '01282828282' } });
    ok('B 번호 등록', setB.status === 200 && setB.data.user.pagerFormatted === '012-8282-8282', setB.data.user);

    const tiny = await call('/api/pager', { method: 'POST', token: tokenB, body: { pager: '1004' } });
    ok('4자리 번호 변경 허용', tiny.status === 200 && tiny.data.user.pager === '1004', tiny.data.user);
    await call('/api/pager', { method: 'POST', token: tokenB, body: { pager: '01282828282' } });
  }

  console.log('\n[호출 보내기 / 수신함]');
  {
    const none = await call('/api/send', { method: 'POST', token: tokenA, body: { to: '012-0000-0000', digits: '486' } });
    ok('없는 번호 404', none.status === 404 && /없어/.test(none.data.error), none);

    const self = await call('/api/send', { method: 'POST', token: tokenA, body: { to: '012-1004-1004', digits: '486' } });
    ok('내 번호로 보내기 거절(400)', self.status === 400, self);

    const empty = await call('/api/send', { method: 'POST', token: tokenA, body: { to: '012-8282-8282', digits: '' } });
    ok('빈 숫자 거절(400)', empty.status === 400, empty);

    const letters = await call('/api/send', { method: 'POST', token: tokenA, body: { to: '012-8282-8282', digits: 'abc' } });
    ok('문자만 있으면 거절(400)', letters.status === 400, letters);

    const sent = await call('/api/send', { method: 'POST', token: tokenA, body: { to: '012-8282-8282', digits: '82-82' } });
    ok('숫자+하이픈 전송 성공', sent.status === 200 && sent.data.message.digits === '82-82', sent.data);
    ok('발신 번호/수신 번호 표기', sent.data.message.fromPager === '012-1004-1004' && sent.data.message.toPager === '012-8282-8282', sent.data.message);
    ok('오프라인이라 delivered=false', sent.data.delivered === false, sent.data.delivered);

    const inboxB = await call('/api/me', { token: tokenB });
    ok('B 수신함에 저장됨', inboxB.data.inbox.length === 1 && inboxB.data.inbox[0].digits === '82-82', inboxB.data.inbox);
    ok('안 읽음 1', inboxB.data.unread === 1, inboxB.data.unread);

    const outboxA = await call('/api/me', { token: tokenA });
    ok('A 발신함에 기록', outboxA.data.outbox.length === 1 && outboxA.data.outbox[0].toPager === '012-8282-8282');

    const read = await call('/api/read', { method: 'POST', token: tokenB, body: { id: inboxB.data.inbox[0].id } });
    ok('읽음 처리', read.data.unread === 0, read.data);

    const long = await call('/api/send', { method: 'POST', token: tokenA, body: { to: '012-8282-8282', digits: '10102351010235101023' } });
    ok('20자리까지 허용', long.status === 200 && long.data.message.digits.length === 20, long.status);

    const tooLong = await call('/api/send', { method: 'POST', token: tokenA, body: { to: '012-8282-8282', digits: '1'.repeat(21) } });
    ok('21자리 거절(400)', tooLong.status === 400, tooLong);
  }

  console.log('\n[WebSocket 실시간 수신]');
  {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${tokenB}`);
    const hello = await waitFor(ws, (d) => d.type === 'hello', 3000);
    ok('hello + 내 정보', hello.user.username === 'hanb' && hello.user.pagerFormatted === '012-8282-8282', hello);
    const callP = waitFor(ws, (d) => d.type === 'call', 3000);
    const sent = await call('/api/send', { method: 'POST', token: tokenA, body: { to: '012-8282-8282', digits: '1004' } });
    const pushed = await callP;
    ok('온라인이면 즉시 push', pushed.message.digits === '1004' && sent.data.delivered === true, pushed.message);
    ok('푸시된 발신 번호', pushed.message.fromPager === '012-1004-1004', pushed.message.fromPager);
    ws.close();
    await sleep(200);
  }

  console.log('\n[인증 실패 / 기타]');
  {
    const badWs = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=nope`);
    const closed = await new Promise((resolve) => {
      badWs.on('close', (code) => resolve(code));
      setTimeout(() => resolve('timeout'), 2500);
    });
    ok('잘못된 토큰 WS 연결 종료', closed === 4001 || closed === 'timeout' ? closed === 4001 : false, closed);

    const badTok = await call('/api/me', { token: 'deadbeef' });
    ok('가짜 토큰 401', badTok.status === 401);

    const notFound = await call('/api/nope', { token: tokenA });
    ok('없는 API 404', notFound.status === 404);
  }

  console.log(`\n결과: ${passed}개 통과, ${failures.length}개 실패`);
  if (failures.length) {
    console.error('실패 항목:', failures);
    process.exit(1);
  }
  try {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  } catch (e) {
    /* ignore */
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
