'use strict';

/* =============================================================================
   라이브(Railway) 2인 실브라우저 검증 — 390×844
   실행: node test/live.js [https://도메인]
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { launchReady, sleep } = require('./browser');

const URL = process.env.LIVE_URL || 'https://retro-pager-online-production.up.railway.app/';
const SHOTS = process.env.SHOTS_DIR || '/workspace/screenshots-retro-pager-live';
const ROOT = path.join(__dirname, '..');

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

const state = (page) => page.evaluate(() => window.__pagerState());
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name) });
const sleepq = sleep;

async function tap(page, key) {
  await page.click(`[data-key="${key}"]`);
  await sleepq(70);
}
async function typeDigits(page, str) {
  for (const ch of str) {
    if (/[0-9]/.test(ch)) await tap(page, ch);
    else if (ch === '*') await tap(page, 'star');
    else if (ch === '#') await tap(page, 'hash');
  }
}
async function waitFor(pred, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < (ms || 8000)) {
    if (await pred()) return true;
    await sleepq(130);
  }
  throw new Error('waitFor timeout: ' + (label || ''));
}

async function register(page, id, pw) {
  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 90000 });
  await page.click('[data-auth-tab="join"]');
  await page.type('#join-id', id);
  await page.type('#join-pw', pw);
  await page.click('#join-submit');
  await waitFor(async () => (await page.evaluate(() => document.body.dataset.screen)) === 'number', 20000, 'number screen');
}

async function setPager(page, digits) {
  await page.type('#pager-input', digits);
  await page.click('#btn-check');
  await sleepq(400);
  const msg = await page.$eval('#num-msg', (el) => el.textContent);
  if (!/쓸 수 있는/.test(msg)) return false;
  await page.click('#btn-save');
  await waitFor(async () => (await page.evaluate(() => document.body.dataset.screen)) === 'pager', 20000, 'pager screen');
  await sleepq(700);
  return true;
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const stamp = String(Date.now()).slice(-6);
  const idA = 'chkA' + stamp;
  const idB = 'chkB' + stamp;
  let numA = '012' + String(Date.now()).slice(-8);
  let numB = '012' + String(Date.now() + 7).slice(-8);

  console.log('\n[0] 라이브 상태 · 서빙 파일 일치');
  {
    const h = await fetch(URL + 'healthz').then((r) => r.json());
    ok('라이브 /healthz ok', h.ok === true && h.name === 'retro-pager-online', h);
    for (const f of ['public/app.js', 'public/lcd.js', 'public/audio.js', 'public/style.css', 'public/index.html']) {
      const local = fs.readFileSync(path.join(ROOT, f));
      const remote = Buffer.from(await (await fetch(URL + path.basename(f))).arrayBuffer());
      const a = crypto.createHash('sha1').update(local).digest('hex');
      const b = crypto.createHash('sha1').update(remote).digest('hex');
      ok('서빙 일치: ' + f, a === b, { local: a, remote: b });
    }
  }

  const bA = await launchReady(40);
  const pageA = await bA.newPage();
  await pageA.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errA = [];
  pageA.on('console', (m) => { if (m.type() === 'error') errA.push(m.text()); });
  pageA.on('pageerror', (e) => errA.push('pageerror: ' + e.message));

  const bB = await launchReady(40);
  const pageB = await bB.newPage();
  await pageB.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errB = [];
  pageB.on('console', (m) => { if (m.type() === 'error') errB.push(m.text()); });
  pageB.on('pageerror', (e) => errB.push('pageerror: ' + e.message));

  console.log('\n[1] 라이브 회원가입 · 번호 설정');
  await register(pageA, idA, '1234');
  await shot(pageA, '01-live-number.png');
  let setOk = await setPager(pageA, numA);
  if (!setOk) {
    numA = '019' + String(Date.now() + 31).slice(-8);
    await pageA.reload({ waitUntil: 'networkidle2' });
    setOk = await setPager(pageA, numA);
  }
  ok('A 번호 등록', setOk);
  await shot(pageA, '02-live-a-home.png');

  await register(pageB, idB, '1234');
  setOk = await setPager(pageB, numB);
  if (!setOk) {
    numB = '019' + String(Date.now() + 71).slice(-8);
    await pageB.reload({ waitUntil: 'networkidle2' });
    setOk = await setPager(pageB, numB);
  }
  ok('B 번호 등록', setOk);
  await waitFor(async () => (await state(pageA)).online && (await state(pageB)).online, 15000, 'live ws');
  ok('라이브 양쪽 실시간 연결', (await state(pageA)).online && (await state(pageB)).online);
  await shot(pageB, '03-live-b-home.png');

  console.log('\n[2] 라이브 실시간 호출');
  const fmtB = String((await state(pageB)).user.pagerFormatted).replace(/-/g, '');
  await typeDigits(pageA, fmtB);
  ok('받는 번호 입력', (await state(pageA)).to === fmtB);
  await tap(pageA, 'hash');
  await waitFor(async () => (await state(pageA)).mode === 'msg', 12000, 'msg');
  await typeDigits(pageA, '486');
  await shot(pageA, '04-live-compose.png');
  const t0 = Date.now();
  await tap(pageA, 'send');
  await waitFor(async () => pageB.$eval('#pager', (el) => el.classList.contains('ringing')).catch(() => false), 12000, 'ringing');
  ok('B 라이브 수신 벨', true);
  ok('라이브 수신 지연 1.5초 이내', Date.now() - t0 < 1500, Date.now() - t0);
  await shot(pageB, '05-live-b-received.png');

  const sb = await state(pageB);
  ok('B 수신함 486', sb.inbox.length >= 1 && sb.inbox[0].digits === '486', sb.inbox);
  ok('B 발신 번호 표시', sb.inbox[0].fromPager === (await state(pageA)).user.pagerFormatted, sb.inbox[0].fromPager);
  await sleepq(1600);
  await shot(pageA, '06-live-a-sent.png');
  const sa = await state(pageA);
  ok('A 발신함 기록', sa.outbox.length >= 1 && sa.outbox[0].digits === '486', sa.outbox);

  console.log('\n[3] 라이브 오프라인 저장 · 재접속');
  await pageB.goto('about:blank');
  await sleepq(500);
  await typeDigits(pageA, fmtB);
  await tap(pageA, 'hash');
  await waitFor(async () => (await state(pageA)).mode === 'msg', 12000, 'msg2');
  await typeDigits(pageA, '8282');
  await tap(pageA, 'send');
  await waitFor(async () => (await state(pageA)).outbox.length >= 2, 12000, 'sent2');
  await pageB.goto(URL, { waitUntil: 'networkidle2' });
  await waitFor(async () => (await state(pageB)).inbox.length >= 2, 15000, 'delivered');
  const sb2 = await state(pageB);
  ok('B 다시 켜면 밀린 8282 도착', sb2.inbox[0].digits === '8282', sb2.inbox.map((m) => m.digits));
  await shot(pageB, '07-live-b-delivered.png');

  ok('A 콘솔 오류 0', errA.length === 0, errA);
  ok('B 콘솔 오류 0', errB.length === 0, errB);

  const layout = await pageB.evaluate(() => ({
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    pager: document.querySelector('#pager').getBoundingClientRect().width
  }));
  ok('라이브 가로 스크롤 없음', layout.scrollWidth <= 390, layout);

  await shot(pageA, '08-live-a-final.png');
  await shot(pageB, '09-live-b-final.png');

  console.log(`\n결과: ${passed}개 통과, ${failures.length}개 실패`);
  console.log('라이브: ' + URL);
  console.log('스크린샷: ' + SHOTS);
  console.log('테스트 계정: ' + idA + ' / ' + idB + ' · 번호 ' + numA + ' / ' + numB);

  await bA.close();
  await bB.close();
  if (failures.length) {
    console.error('실패 항목:', failures);
    process.exit(1);
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
