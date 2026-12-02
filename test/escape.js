'use strict';

/* =============================================================================
   「탈출구는 단 하나」 서버 테스트
   실행: node test/escape.js
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.ESC_TEST_PORT || 4655);
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pager-esc-'));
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

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/escape`);
    ws.msgs = [];
    ws.on('message', (raw) => {
      let d;
      try {
        d = JSON.parse(String(raw));
      } catch (e) {
        return;
      }
      ws.msgs.push(d);
      if (d.t === 'hello') resolve(ws);
    });
    ws.on('error', reject);
    setTimeout(() => reject(new Error('timeout')), 4000);
  });
}
const send = (ws, o) => ws.send(JSON.stringify(o));
async function waitMsg(ws, pred, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < (ms || 4000)) {
    const hit = ws.msgs.find(pred);
    if (hit) return hit;
    await sleep(50);
  }
  throw new Error('waitMsg: ' + (label || ''));
}

(async () => {
  require(path.join(__dirname, '..', 'server.js'));
  const game = require(path.join(__dirname, '..', 'betrayal.js'));
  const MAP = game.MAP;
  const test = game._test;
  await sleep(500);

  console.log('\n[페이지 · API]');
  {
    const page = await fetch(BASE + '/escape');
    const html = await page.text();
    ok('/escape 페이지 200', page.status === 200 && /탈출구는 단 하나/.test(html), page.status);
    ok('no-store 캐시', /no-store/.test(page.headers.get('cache-control') || ''));
    const rooms = await fetch(BASE + '/api/escape/rooms').then((r) => r.json());
    ok('방 목록 API', rooms.ok === true && Array.isArray(rooms.rooms));
    const map = await fetch(BASE + '/api/escape/map').then((r) => r.json());
    ok('맵 5구간 + 체크포인트', map.zones.length === 5 && map.checkpoints.length === 5, { z: map.zones.length, c: map.checkpoints.length });
    const h = await fetch(BASE + '/healthz').then((r) => r.json());
    ok('healthz', h.ok === true && typeof h.escapeRooms === 'number', h);
  }

  console.log('\n[방 만들기 · 코드 입장 · AI]');
  const wsA = await connect();
  const wsB = await connect();
  let room = null;
  {
    send(wsA, { t: 'create', name: '한윤' });
    const lobby = await waitMsg(wsA, (d) => d.t === 'room', 4000, 'lobby');
    room = test.rooms.get(lobby.code);
    ok('4자리 코드', /^[0-9]{4}$/.test(lobby.code), lobby.code);
    ok('1명 로비', lobby.players.length === 1);
    send(wsB, { t: 'join', code: lobby.code, name: '친구' });
    const l2 = await waitMsg(wsB, (d) => d.t === 'room' && d.players.length === 2, 4000, 'join');
    ok('코드로 입장 2인', l2.players.length === 2);
    const bad = await connect();
    send(bad, { t: 'join', code: '0000', name: 'x' });
    const err = await waitMsg(bad, (d) => d.t === 'error', 3000);
    ok('없는 코드 거절', err.code === 'no_room');
    bad.close();
    send(wsB, { t: 'setbots', n: 2 });
    await sleep(200);
    ok('방장만 AI 조절', room.botsWanted === 0, room.botsWanted);
    send(wsA, { t: 'setbots', n: 1 });
    const l3 = await waitMsg(wsA, (d) => d.t === 'room' && d.players.some((p) => p.isBot), 3000);
    ok('AI 라이벌 추가', l3.players.filter((p) => p.isBot).length === 1);
  }

  console.log('\n[시작 · 이동 · 점프]');
  {
    send(wsB, { t: 'start' });
    await sleep(250);
    ok('방장만 시작', room.state === 'lobby');
    send(wsA, { t: 'start' });
    await waitMsg(wsA, (d) => d.t === 'started', 3000);
    ok('게임 시작', room.state === 'playing');
    const p = room.players.get(room.hostId);
    const x0 = p.x;
    send(wsA, { t: 'in', mx: 0, mz: 1, yaw: -Math.PI / 2, sprint: true });
    await sleep(650);
    send(wsA, { t: 'in', mx: 0, mz: 0, yaw: -Math.PI / 2 });
    await sleep(120);
    ok('하체 이동(서버 시뮬)', p.x > x0 + 1.0, { from: x0, to: p.x });
    send(wsA, { t: 'in', mx: 0, mz: 0, jump: true });
    await sleep(160);
    ok('점프', p.y > 0.15 || p.vy > 1, { y: p.y, vy: p.vy });
    await sleep(700);
  }

  console.log('\n[1구역 셔터 · 스폰포인트]');
  {
    const p = room.players.get(room.hostId);
    p.x = MAP.gates[0].switch.x;
    p.z = MAP.gates[0].switch.z;
    await sleep(120);
    send(wsA, { t: 'act', k: 'use' });
    await sleep(250);
    ok('셔터 스위치로 문 열림', room.world.gates.gate1.open === true);
    const snap = await waitMsg(wsA, (d) => d.t === 's' && d.g.g1.o === 1, 3000);
    ok('스냅샷에 문 상태', !!snap);
    // 추락 → 스폰포인트 부활
    p.x = 45.5;
    p.z = 5.5;
    p.y = 0;
    await sleep(1600);
    ok('외나무다리 구멍에서 추락', p.state === 'down' || p.y < 0, { state: p.state, y: p.y, cp: p.cpIndex });
    await sleep(1800);
    ok('스폰포인트에서 부활', p.state === 'alive' && Math.abs(p.x - MAP.checkpoints[p.cpIndex].x) < 3, { state: p.state, x: p.x, cp: p.cpIndex });
  }

  console.log('\n[2구역 체크포인트 저장]');
  {
    const p = room.players.get(room.hostId);
    p.state = 'alive';
    p.x = MAP.checkpoints[1].x;
    p.z = MAXCHECK();
    await sleep(400);
    ok('2구역 스폰포인트 저장', p.cpIndex >= 1, p.cpIndex);
    function MAXCHECK() {
      return MAP.checkpoints[1].z;
    }
  }

  console.log('\n[3구역: 각자 퍼즐 — 단서 3개 → 키패드]');
  {
    const p = room.players.get(room.hostId);
    const q = Array.from(room.players.values()).find((x) => x.isBot) || Array.from(room.players.values()).find((x) => x.id !== p.id);
    p.x = 68.6;
    p.z = 1.0;
    p.state = 'alive';
    await sleep(120);
    send(wsA, { t: 'act', k: 'code', code: '7392' });
    await sleep(250);
    ok('단서 없이는 키패드 거절', !p.ps.kp, p.ps);
    for (const c of MAP.clues.slice(0, 3)) {
      p.x = c.x;
      p.z = c.z;
      await sleep(100);
      send(wsA, { t: 'act', k: 'use' });
      await sleep(150);
    }
    ok('단서 3개 수집', Object.keys(p.ps.clues).length >= 3, Object.keys(p.ps.clues));
    p.x = 68.6;
    p.z = 1.0;
    await sleep(100);
    send(wsA, { t: 'act', k: 'code', code: '0000' });
    await sleep(200);
    ok('틀린 비밀번호 거절', !p.ps.kp);
    send(wsA, { t: 'act', k: 'code', code: '7392' });
    await sleep(250);
    ok('맞는 비밀번호로 내 문 열림', p.ps.kp === true && p.ps.g3 > Date.now());
    if (q) ok('다른 사람 문은 따로', q.ps.kp !== true, { q: q.id, kp: q.ps.kp });
  }

  console.log('\n[4구역: 순서 레버 (틀려도 초기화 안 됨)]');
  {
    const p = room.players.get(room.hostId);
    const wrong = MAP.levers.find((l) => l.order === 2);
    p.x = wrong.x;
    p.z = wrong.z;
    await sleep(100);
    send(wsA, { t: 'act', k: 'lever' });
    await sleep(150);
    ok('순서 틀린 레버는 진행 없음', p.ps.lv === 0, p.ps.lv);
    for (const lv of MAP.levers.slice().sort((a, b) => a.order - b.order)) {
      p.x = lv.x;
      p.z = lv.z;
      await sleep(80);
      send(wsA, { t: 'act', k: 'lever' });
      await sleep(120);
    }
    ok('순서대로 4개 → 내 레버문 열림', p.ps.lv === 4 && p.ps.g4 > Date.now(), { lv: p.ps.lv, g4: p.ps.g4 });
  }

  console.log('\n[5구역: 퓨즈 2개 → 탈출 장치 → 1인 승리]');
  {
    const p = room.players.get(room.hostId);
    p.x = MAP.crates[0].x;
    p.z = MAP.crates[0].z;
    p.y = 3;
    await sleep(120);
    send(wsA, { t: 'act', k: 'use' });
    await sleep(200);
    p.x = MAP.crates[1].x;
    p.z = MAP.crates[1].z;
    await sleep(120);
    send(wsA, { t: 'act', k: 'use' });
    await sleep(200);
    ok('상자에서 퓨즈 2개', p.fuses >= 2, p.fuses);
    p.x = MAP.device.x;
    p.z = MAP.device.z;
    await sleep(150);
    send(wsA, { t: 'act', k: 'use' });
    await sleep(250);
    ok('탈출 장치에 퓨즈 장착', p.ps.fu >= 2 && p.ps.pw === true, p.ps);
    send(wsA, { t: 'act', k: 'use' });
    await sleep(500);
    const res = await waitMsg(wsA, (d) => d.t === 'result', 3000);
    ok('먼저 가동한 1명만 탈출', res.outcome === 'win' && res.winner && res.winner.id === p.id, res.winner);
    ok('게임 종료', room.state === 'over', room.state);
  }

  console.log('\n[채팅 · 퀵채팅]');
  {
    const wsC = await connect();
    send(wsC, { t: 'create', name: '채팅' });
    const lobby = await waitMsg(wsC, (d) => d.t === 'room', 3000);
    const wsD = await connect();
    send(wsD, { t: 'join', code: lobby.code, name: '친구' });
    await waitMsg(wsD, (d) => d.t === 'joined', 3000);
    wsC.msgs.length = 0;
    send(wsD, { t: 'chat', text: '문 닫지 마라', q: 'door' });
    const chat = await waitMsg(wsC, (d) => d.t === 'chat', 3000);
    ok('실시간 채팅', chat.m.tx === '문 닫지 마라' && chat.m.q === 'door', chat.m);
    send(wsD, { t: 'chat', text: 'z'.repeat(200) });
    const long = await waitMsg(wsC, (d) => d.t === 'chat' && d.m.tx.length > 50, 3000);
    ok('120자 제한', long.m.tx.length <= 120, long.m.tx.length);
    const solo = test.rooms.get(lobby.code);
    send(wsC, { t: 'start' });
    await waitMsg(wsC, (d) => d.t === 'started', 3000);
    ok('AI 없이 2인 시작', solo.state === 'playing');
    wsC.close();
    wsD.close();
  }

  console.log('\n[에러 · 방 없이 입력]');
  {
    const wsE = await connect();
    send(wsE, { t: 'in', mx: 1 });
    const e = await waitMsg(wsE, (d) => d.t === 'error', 3000);
    ok('방 없으면 안내', e.code === 'no_room', e);
    wsE.close();
  }

  console.log(`\n결과: ${passed}개 통과, ${failures.length}개 실패`);
  wsA.close();
  wsB.close();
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
