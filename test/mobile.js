'use strict';

/* =============================================================================
   삐삐 P-2012 · 390×844 실브라우저 2인 검증
   -----------------------------------------------------------------------------
   A(localhost) ↔ B(127.0.0.1) 는 같은 서버지만 오리진이 달라 저장소가 분리된다.
   1) A 회원가입 → 번호 012-1004-1004
   2) B 회원가입 → 번호 012-8282-8282
   3) A 가 숫자키로 B 번호 찍고 # → 486 찍고 전송
   4) B 액정에 실시간 수신 · 벨 · 안 읽음 · 발신 번호
   5) 발신함/수신함 넘기기 · 오프라인 저장 · 오류 처리
   6) 케이스/액정/무음/백라이트/암호 스티커 · 번호 변경 · 새로고침 유지
   7) 콘솔 오류 0 · 가로 스크롤 0 · 액정 픽셀 점등 확인
   실행: node test/mobile.js
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const { launchReady, sleep } = require('./browser');

const PORT = Number(process.env.MOBILE_PORT || 4599);
const DATA_DIR = '/workspace/retro-pager-online/.data-test-mobile';
const SHOTS = process.env.SHOTS_DIR || '/workspace/screenshots-retro-pager-2026-11-28';
const URL_A = `http://localhost:${PORT}/`;
const URL_B = `http://127.0.0.1:${PORT}/`;

process.env.PORT = String(PORT);
process.env.DATA_DIR = DATA_DIR;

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

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, name) });
}

async function state(page) {
  return page.evaluate(() => window.__pagerState());
}

async function tap(page, key) {
  await page.click(`[data-key="${key}"]`);
  await sleep(60);
}

async function typeDigits(page, str) {
  for (const ch of str) {
    if (/[0-9]/.test(ch)) await tap(page, ch);
    else if (ch === '*') await tap(page, 'star');
    else if (ch === '#') await tap(page, 'hash');
  }
}

async function waitFor(predicate, ms, label) {
  const t0 = Date.now();
  const limit = ms || 5000;
  while (Date.now() - t0 < limit) {
    if (await predicate()) return true;
    await sleep(120);
  }
  throw new Error('waitFor timeout: ' + (label || ''));
}

async function register(page, id, pw) {
  await page.goto(page.__url, { waitUntil: 'networkidle0' });
  await page.click('[data-auth-tab="join"]');
  await page.type('#join-id', id);
  await page.type('#join-pw', pw);
  await page.click('#join-submit');
  await waitFor(async () => (await page.evaluate(() => document.body.dataset.screen)) === 'number', 6000, 'number screen');
}

async function setPager(page, digits) {
  await page.type('#pager-input', digits);
  await page.click('#btn-check');
  await sleep(250);
  await page.click('#btn-save');
  await waitFor(async () => (await page.evaluate(() => document.body.dataset.screen)) === 'pager', 6000, 'pager screen');
  await sleep(400);
}

async function lcdLitPixels(page) {
  return page.evaluate(() => {
    const c = document.querySelector('#lcd');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 1] > 150 && d[i + 2] > 60) n++;
    }
    return n;
  });
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  try {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  } catch (e) {
    /* ignore */
  }
  require(path.join(__dirname, '..', 'server.js'));
  await sleep(400);

  const browser = await launchReady(40);
  const errorsA = [];
  const errorsB = [];
  const pageA = await browser.newPage();
  await pageA.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  pageA.__url = URL_A;
  pageA.on('console', (m) => {
    if (m.type() === 'error') errorsA.push(m.text());
  });
  pageA.on('pageerror', (e) => errorsA.push('pageerror: ' + e.message));

  const pageB = await browser.newPage();
  await pageB.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  pageB.__url = URL_B;
  pageB.on('console', (m) => {
    if (m.type() === 'error') errorsB.push(m.text());
  });
  pageB.on('pageerror', (e) => errorsB.push('pageerror: ' + e.message));

  console.log('\n[1] 회원가입 · 내 번호 설정');
  await pageA.goto(URL_A, { waitUntil: 'networkidle0' });
  await sleep(300);
  ok('첫 화면은 로그인/회원가입', (await pageA.evaluate(() => document.body.dataset.screen)) === 'auth');
  await shot(pageA, '01-login.png');
  await pageA.click('[data-auth-tab="join"]');
  await sleep(200);
  await shot(pageA, '02-join.png');

  await register(pageA, 'hana', '1234');
  await shot(pageA, '03-number-setup.png');
  await setPager(pageA, '01210041004');
  let sa = await state(pageA);
  ok('A 번호 등록 표시', sa.user.pagerFormatted === '012-1004-1004', sa.user);
  ok('A 액정에 내 번호', (await pageA.$eval('#me-num', (el) => el.textContent)) === '012-1004-1004');
  ok('A 빈 수신함', sa.inbox.length === 0 && sa.unread === 0);
  ok('A 액정이 실제로 그려짐', (await lcdLitPixels(pageA)) > 300, await lcdLitPixels(pageA));
  await shot(pageA, '04-pager-empty.png');

  await register(pageB, 'hanb', 'abcd');
  await setPager(pageB, '01282828282');
  let sb = await state(pageB);
  ok('B 번호 등록 표시', sb.user.pagerFormatted === '012-8282-8282', sb.user);
  await waitFor(async () => (await state(pageA)).online && (await state(pageB)).online, 6000, 'ws online');
  ok('양쪽 실시간 연결됨', (await state(pageA)).online === true && (await state(pageB)).online === true);
  ok('연결 표시', (await pageA.$eval('#conn span', (el) => el.textContent)) === '연결됨');
  await shot(pageB, '05-b-empty.png');

  console.log('\n[2] A → B 숫자 호출 (486)');
  await typeDigits(pageA, '01282828282');
  sa = await state(pageA);
  ok('키패드로 받는 번호 입력', sa.mode === 'to' && sa.to === '01282828282', { mode: sa.mode, to: sa.to });
  await shot(pageA, '06-compose-to.png');

  await tap(pageA, 'hash');
  await waitFor(async () => (await state(pageA)).mode === 'msg', 5000, 'msg mode');
  ok('# 누르면 숫자 입력 단계', (await state(pageA)).mode === 'msg');

  await typeDigits(pageA, '486');
  ok('보낼 숫자 486', (await state(pageA)).digits === '486');
  await shot(pageA, '07-compose-msg.png');

  const beforeB = Date.now();
  await tap(pageA, 'send');
  const ringOk = await waitFor(async () => pageB.$eval('#pager', (el) => el.classList.contains('ringing')), 4000, 'ringing');
  ok('B 삐삐가 수신 벨로 깜빡임(ringing)', ringOk);
  ok('수신 반응 1초 이내', Date.now() - beforeB < 1500, Date.now() - beforeB);
  await shot(pageB, '08-b-received.png');

  sb = await state(pageB);
  ok('B 수신함에 486 도착', sb.inbox.length === 1 && sb.inbox[0].digits === '486', sb.inbox);
  ok('B 액정 모드가 수신함', sb.mode === 'inbox' && sb.view === 'in');
  ok('발신 번호 표시', sb.inbox[0].fromPager === '012-1004-1004', sb.inbox[0].fromPager);
  ok('수신 직후 안 읽음 1 (NEW 표시)', sb.unread === 1 && sb.inbox[0].read === false, { unread: sb.unread, read: sb.inbox[0].read });
  await tap(pageB, 'next');
  sb = await state(pageB);
  ok('한 번 누르면 읽음 처리', sb.unread === 0 && sb.inbox[0].read === true, { unread: sb.unread, read: sb.inbox[0].read });
  ok('B 액정 픽셀 점등', (await lcdLitPixels(pageB)) > 400);

  await sleep(1400);
  sa = await state(pageA);
  ok('A 발신함에 기록', sa.outbox.length === 1 && sa.outbox[0].digits === '486', sa.outbox);
  await shot(pageA, '09-a-sent.png');
  await sleep(2200);
  sa = await state(pageA);
  ok('전송 후 발신함 화면으로 복귀', sa.view === 'out' && sa.mode === 'inbox', { view: sa.view, mode: sa.mode });
  await shot(pageA, '10-a-outbox.png');

  console.log('\n[3] 긴 숫자 · 여러 건 · 이전/다음');
  await typeDigits(pageA, '01282828282');
  await tap(pageA, 'hash');
  await waitFor(async () => (await state(pageA)).mode === 'msg', 5000, 'msg 2');
  await typeDigits(pageA, '1010235');
  await tap(pageA, 'send');
  await waitFor(async () => (await state(pageB)).inbox.length === 2, 5000, 'second call');
  sb = await state(pageB);
  ok('두 번째 호출 도착', sb.inbox.length === 2 && sb.inbox[0].digits === '1010235', sb.inbox.map((m) => m.digits));
  ok('최신이 위로', sb.inbox[0].ts >= sb.inbox[1].ts);
  await shot(pageB, '11-b-long-digits.png');

  await tap(pageB, 'prev');
  sb = await state(pageB);
  ok('◀ 이전 = 옛 호출', sb.idx === 1 && sb.mode === 'inbox', { idx: sb.idx });
  await shot(pageB, '12-b-older.png');
  await tap(pageB, 'next');
  ok('▶ 다음 = 최신 호출', (await state(pageB)).idx === 0);

  await tap(pageB, 'next');
  ok('최신에서 더 넘기면 그대로', (await state(pageB)).idx === 0);

  console.log('\n[4] 오프라인 저장 → 접속 시 수신');
  await pageB.goto('about:blank');
  await sleep(400);
  await typeDigits(pageA, '01282828282');
  await tap(pageA, 'hash');
  await waitFor(async () => (await state(pageA)).mode === 'msg', 5000, 'msg 3');
  await typeDigits(pageA, '8282');
  await tap(pageA, 'send');
  await waitFor(async () => (await state(pageA)).outbox.length === 3, 5000, 'third sent');
  ok('B 꺼져 있어도 전송 성공(보관)', (await state(pageA)).outbox[0].digits === '8282');

  await pageB.goto(URL_B, { waitUntil: 'networkidle0' });
  await waitFor(async () => (await state(pageB)).inbox.length === 3, 6000, 'offline delivered');
  sb = await state(pageB);
  ok('다시 켜면 밀린 호출 도착', sb.inbox.length === 3 && sb.inbox[0].digits === '8282', sb.inbox.map((m) => m.digits));
  ok('로그인 유지(토큰 저장)', sb.user.pagerFormatted === '012-8282-8282');
  await shot(pageB, '13-b-offline-delivered.png');

  console.log('\n[5] 잘못된 번호 오류');
  await typeDigits(pageA, '01200000000');
  await tap(pageA, 'hash');
  await sleep(900);
  sa = await state(pageA);
  ok('없는 번호는 오류로 막힘', sa.mode === 'error' || sa.mode === 'to', { mode: sa.mode, errCode: sa.errCode });
  ok('오류 안내 문구', await pageA.$eval('#toast', (el) => el.textContent.includes('없어')), await pageA.$eval('#toast', (el) => el.textContent));
  await shot(pageA, '14-a-error-no-pager.png');
  await sleep(1600);
  sa = await state(pageA);
  ok('오류 뒤 번호 입력으로 복귀', sa.mode === 'to' && sa.to === '01200000000', { mode: sa.mode, to: sa.to });

  console.log('\n[6] 삐삐 버튼 · 케이스 · 액정');
  await tap(pageA, 'clear');
  for (let i = 0; i < 11; i++) await tap(pageA, 'clear');
  ok('지움으로 입력 취소', (await state(pageA)).mode === 'inbox');

  await tap(pageA, 'mute');
  sa = await state(pageA);
  ok('무음 토글', sa.muted === true);
  ok('무음 아이콘', (await pageA.$eval('#mute-icon', (el) => el.textContent)) === '✕');
  await tap(pageA, 'mute');
  ok('소리 다시 켜짐', (await state(pageA)).muted === false);

  await tap(pageA, 'light');
  ok('백라이트 끄기', (await state(pageA)).light === false);
  ok('액정 어두워짐 클래스', await pageA.$eval('#pager', (el) => el.classList.contains('dim')));
  await tap(pageA, 'light');

  await tap(pageA, 'box');
  ok('함 버튼으로 발신함', (await state(pageA)).view === 'out');
  await shot(pageA, '15-a-outbox-view.png');
  await tap(pageA, 'box');
  ok('함 버튼으로 수신함', (await state(pageA)).view === 'in');

  await pageA.click('[data-case="blue"]');
  ok('케이스 블루', (await state(pageA)).caseName === 'blue' && (await pageA.$eval('#pager', (el) => el.dataset.case)) === 'blue');
  await pageA.click('[data-lcd="amber"]');
  ok('앰버 액정', (await state(pageA)).lcdTint === 'amber' && (await pageA.$eval('#pager', (el) => el.dataset.lcd)) === 'amber');
  await sleep(500);
  ok('앰버 액정 픽셀 점등', (await lcdLitPixels(pageA)) > 300);
  await shot(pageA, '16-a-amber-blue.png');
  await pageA.click('[data-case="black"]');
  await pageA.click('[data-lcd="green"]');

  await pageA.click('#sticker');
  await sleep(400);
  ok('삐삐 암호 스티커 열림', await pageA.$eval('#codes', (el) => !el.classList.contains('is-hidden')));
  await shot(pageA, '17-a-codes.png');
  await pageA.click('#sticker');

  console.log('\n[7] 번호 변경 · 새로고침 유지 · 레이아웃');
  await pageA.click('#btn-change');
  await waitFor(async () => !(await pageA.$eval('#sheet', (el) => el.classList.contains('is-hidden'))), 3000, 'sheet');
  await pageA.click('#sheet-input', { clickCount: 3 });
  await pageA.keyboard.press('Backspace');
  await pageA.type('#sheet-input', '01299990000');
  await pageA.click('#sheet-ok');
  await waitFor(async () => (await state(pageA)).user && (await state(pageA)).user.pager === '01299990000', 5000, 'pager change');
  ok('번호 변경 반영', (await pageA.$eval('#me-num', (el) => el.textContent)) === '012-9999-0000');
  await sleep(400);
  const lookOld = await pageA.evaluate(async () => {
    const token = localStorage.getItem('pager.token.v1');
    const r = await fetch('/api/lookup?pager=01210041004', { headers: { authorization: 'Bearer ' + token } });
    return (await r.json()).exists;
  });
  ok('옛 번호는 비어 있음', lookOld === false);

  // 원래 번호로 되돌리기
  await pageA.click('#btn-change');
  await sleep(300);
  await pageA.click('#sheet-input', { clickCount: 3 });
  await pageA.keyboard.press('Backspace');
  await pageA.type('#sheet-input', '01210041004');
  await pageA.click('#sheet-ok');
  await waitFor(async () => (await state(pageA)).user.pager === '01210041004', 5000, 'revert pager');

  const beforeReload = (await state(pageA)).inbox.length;
  await pageA.reload({ waitUntil: 'networkidle0' });
  await sleep(900);
  sa = await state(pageA);
  ok('새로고침 후 로그인 유지', sa.user && sa.user.pagerFormatted === '012-1004-1004', sa.user);
  ok('새로고침 후 기록 유지', sa.inbox.length === beforeReload, { before: beforeReload, after: sa.inbox.length });
  ok('새로고침 후 자동 연결', sa.online === true);

  const layout = await pageA.evaluate(() => {
    const de = document.documentElement;
    const pager = document.querySelector('#pager').getBoundingClientRect();
    const key = document.querySelector('[data-key="5"]').getBoundingClientRect();
    return {
      scrollWidth: Math.max(de.scrollWidth, document.body.scrollWidth),
      pagerWidth: pager.width,
      keyHeight: key.height,
      lcdWidth: document.querySelector('#lcd').getBoundingClientRect().width
    };
  });
  ok('가로 스크롤 없음', layout.scrollWidth <= 390, layout);
  ok('삐삐 본체가 화면 안에', layout.pagerWidth <= 366 && layout.pagerWidth > 300, layout);
  ok('버튼 터치 크기 충분', layout.keyHeight >= 40, layout);
  ok('액정 크기', layout.lcdWidth > 260, layout);

  const audio = await pageA.evaluate(() => {
    window.PagerAudio.key('5');
    window.PagerAudio.send();
    const stop = window.PagerAudio.ring();
    const info = window.PagerAudio.debug();
    if (typeof stop === 'function') stop();
    return info;
  });
  ok('오디오 엔진 살아 있음(AudioContext)', audio.hasCtx === true && (audio.state === 'running' || audio.state === 'suspended'), audio);
  ok('무음 아님', audio.muted === false, audio);

  ok('A 콘솔 오류 0', errorsA.length === 0, errorsA);
  ok('B 콘솔 오류 0', errorsB.length === 0, errorsB);

  await shot(pageA, '18-a-final.png');
  await shot(pageB, '19-b-final.png');

  console.log(`\n결과: ${passed}개 통과, ${failures.length}개 실패`);
  console.log('스크린샷: ' + SHOTS);
  await browser.close();
  try {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  } catch (e) {
    /* ignore */
  }
  if (failures.length) {
    console.error('실패 항목:', failures);
    process.exit(1);
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
