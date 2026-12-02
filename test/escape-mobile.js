'use strict';

/* 「탈출구는 단 하나」 390×844 모바일 E2E — 실행: node test/escape-mobile.js */

const fs = require('fs');
const path = require('path');
const { launchReady, sleep } = require('./browser');

const PORT = Number(process.env.ESC_MOBILE_PORT || 4666);
const DATA_DIR = '/workspace/retro-pager-online/.data-test-escape';
const SHOTS = process.env.SHOTS_DIR || '/workspace/screenshots-escape';
const URL = `http://localhost:${PORT}/escape`;

process.env.PORT = String(PORT);
process.env.DATA_DIR = DATA_DIR;

let passed = 0;
const fails = [];
const ok = (n, c, x) => {
  if (c) {
    passed++;
    console.log('  ✓ ' + n);
  } else {
    fails.push(n);
    console.error('  ✗ ' + n, x === undefined ? '' : JSON.stringify(x));
  }
};

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  try {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  } catch (e) {
    /* ignore */
  }
  require(path.join(__dirname, '..', 'server.js'));
  await sleep(400);
  const b = await launchReady(40);
  const p = await b.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  await p.goto(URL, { waitUntil: 'networkidle0' });
  await sleep(500);
  ok('로비 렌더', (await p.$('#btn-create')) !== null);
  ok('가로 스크롤 없음', await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  await p.screenshot({ path: path.join(SHOTS, 'm1-lobby.png') });

  await p.type('#nick', '한윤');
  await p.click('#btn-create');
  await sleep(500);
  ok('방 코드 발급', /[0-9]{4}/.test(await p.$eval('#room-code', (el) => el.textContent)));
  ok('시작 버튼 활성', !(await p.$eval('#btn-start', (el) => el.disabled)));
  await p.click('#btn-start');
  await sleep(1800);
  const st = await p.evaluate(() => window.__escapeState());
  ok('게임 시작', st.started === true);
  ok('AI 라이벌 포함 2명', st.players.length === 2, st.players.length);
  ok('HUD 표시', await p.evaluate(() => !document.querySelector('#hud').classList.contains('hidden')));
  await p.screenshot({ path: path.join(SHOTS, 'm2-ingame.png') });

  const x0 = st.me.x;
  await p.keyboard.down('KeyW');
  await sleep(800);
  await p.keyboard.up('KeyW');
  await sleep(250);
  const st2 = await p.evaluate(() => window.__escapeState());
  ok('전진 이동', st2.me.x > x0 + 0.5, { from: x0, to: st2.me.x });
  await p.screenshot({ path: path.join(SHOTS, 'm3-move.png') });

  // 퀵 채팅
  await p.click('#b-chat');
  await sleep(300);
  ok('채팅 입력 열림', await p.evaluate(() => !document.querySelector('#chat-box').classList.contains('hidden')));
  await p.click('#quick-box button');
  await sleep(300);
  await p.screenshot({ path: path.join(SHOTS, 'm4-chat.png') });

  // 키패드 퍼즐 (3구역 소환 없이 근처에서 열리는지만 확인)
  const keypadShown = await p.evaluate(() => {
    window.__escapeState();
    return !!document.querySelector('#keypad');
  });
  ok('키패드 UI 존재', keypadShown);

  ok('콘솔 오류 0', errors.length === 0, errors.slice(0, 4));
  const layout = await p.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    hud: !!document.querySelector('#hud'),
    btns: document.querySelectorAll('.gbtn').length
  }));
  ok('모바일 버튼 7개', layout.btns >= 7, layout);

  await p.screenshot({ path: path.join(SHOTS, 'm5-final.png') });
  console.log(`\n결과: ${passed}개 통과, ${fails.length}개 실패`);
  await b.close();
  try {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  } catch (e) {
    /* ignore */
  }
  if (fails.length) {
    console.error('실패:', fails);
    process.exit(1);
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
