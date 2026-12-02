'use strict';

/* =============================================================================
   「탈출구는 단 하나」 클라이언트 (Three.js 1인칭 · 방탈출 + 점프맵 + 방해)
   ============================================================================= */

import * as THREE from '/vendor/three.module.min.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const QP = ['믿는다ㅋㅋ', '문 닫지 마라', '발판 밟아', '빨리 와', '잘 가라ㅋㅋ', '도와줘!'];

const S = {
  ws: null,
  id: null,
  name: '',
  code: '',
  hostId: null,
  lobbyPlayers: [],
  bots: 0,
  map: null,
  started: false,
  over: false,
  lastSnap: null,
  time: 360,
  chat: [],
  keys: {},
  input: { mx: 0, mz: 0, jump: false, dash: false, sprint: false, yaw: -Math.PI / 2, pitch: 0 },
  yaw: -Math.PI / 2,
  pitch: 0,
  me: null,
  players: new Map(),
  world: null,
  seq: 0,
  locked: false,
  keypadOpen: false,
  code: '',
  zone: 1
};

/* ------------------------------------------------------------------- three */
const canvas = $('#gl');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
} catch (e) {
  document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;inset:0;display:grid;place-items:center;background:#05070a;color:#fff;font-size:14px;z-index:999">이 브라우저에서는 3D를 못 켜겠어 (WebGL 없음)</div>');
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070a);
scene.fog = new THREE.Fog(0x05070a, 9, 55);
const camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.06, 160);
camera.rotation.order = 'YXZ';

const hemi = new THREE.HemisphereLight(0x9fc4d8, 0x10161b, 0.85);
scene.add(hemi);
const flash = new THREE.SpotLight(0xfff2d0, 110, 34, 0.52, 0.4, 1.4);
flash.position.set(0, 0, 0);
camera.add(flash);
flash.target.position.set(0, 0, -1);
camera.add(flash.target);
scene.add(camera);
const camLight = new THREE.PointLight(0xbfe9ff, 0.9, 7, 2);
camera.add(camLight);

const MAT = {
  wall: new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: 0.92, metalness: 0.08 }),
  wall2: new THREE.MeshStandardMaterial({ color: 0x1c2329, roughness: 0.95 }),
  floor: new THREE.MeshStandardMaterial({ color: 0x171c21, roughness: 0.96 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x4a555f, roughness: 0.42, metalness: 0.72 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x6b5233, roughness: 0.9 }),
  glow: new THREE.MeshStandardMaterial({ color: 0x0e3b28, emissive: 0x39ffa0, emissiveIntensity: 1.4, roughness: 0.6 }),
  glowCyan: new THREE.MeshStandardMaterial({ color: 0x082733, emissive: 0x4fd8ff, emissiveIntensity: 1.6, roughness: 0.5 }),
  red: new THREE.MeshStandardMaterial({ color: 0x2a0808, emissive: 0xff3344, emissiveIntensity: 1.2, roughness: 0.7 }),
  paper: new THREE.MeshStandardMaterial({ color: 0xd8d2b8, roughness: 0.95 }),
  crate: new THREE.MeshStandardMaterial({ color: 0x6e5231, roughness: 0.85 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x05070a, roughness: 1 })
};

const worldGroup = new THREE.Group();
scene.add(worldGroup);

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  worldGroup.add(m);
  return m;
}

function textTexture(text, opts) {
  const o = opts || {};
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 256;
  const cx = cv.getContext('2d');
  cx.fillStyle = o.bg || '#0b1410';
  cx.fillRect(0, 0, 512, 256);
  cx.strokeStyle = o.border || 'rgba(141,255,192,.5)';
  cx.lineWidth = 6;
  cx.strokeRect(8, 8, 496, 240);
  cx.fillStyle = o.fg || '#c9ffdd';
  cx.font = 'bold 44px "Malgun Gothic","Apple SD Gothic Neo",sans-serif';
  cx.textAlign = 'center';
  cx.textBaseline = 'middle';
  const words = String(text).replace(/\n/g, ' ').split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    if (cx.measureText(line + ' ' + w).width > 440 && line) {
      lines.push(line);
      line = w;
    } else line = line ? line + ' ' + w : w;
  }
  lines.push(line);
  const lh = 56;
  lines.forEach((ln, i) => cx.fillText(ln, 256, 128 + (i - (lines.length - 1) / 2) * lh));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function label(text, x, y, z, w, h, opts) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w || 2.4, h || 1.2),
    new THREE.MeshBasicMaterial({ map: textTexture(text, opts), transparent: true })
  );
  m.position.set(x, y, z);
  worldGroup.add(m);
  return m;
}

/* -------------------------------------------------------------------- HUD */
function toast(t, ms) {
  const el = $('#toast');
  el.textContent = t;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), ms || 2000);
}
function hint(t, ms) {
  const el = $('#hintline');
  el.textContent = t;
  el.classList.add('show');
  clearTimeout(hint._t);
  hint._t = setTimeout(() => el.classList.remove('show'), ms || 2600);
}
function fmtTime(t) {
  const s = Math.max(0, Math.floor(t));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
function chatAdd(name, text, sys) {
  S.chat.push({ name, text, sys });
  if (S.chat.length > 8) S.chat.shift();
  for (const el of [$('#lobby-chat'), $('#game-chat')]) {
    if (!el) continue;
    el.innerHTML = '';
    for (const c of S.chat) {
      const d = document.createElement('div');
      d.className = 'm' + (c.sys ? ' sys' : '');
      if (c.sys) d.textContent = c.text;
      else {
        const b = document.createElement('b');
        b.textContent = c.name;
        d.append(b, document.createTextNode(c.text));
      }
      el.appendChild(d);
    }
    el.scrollTop = el.scrollHeight;
  }
}
function quickButtons(container, onPick) {
  container.innerHTML = '';
  for (const q of QP) {
    const b = document.createElement('button');
    b.textContent = q;
    b.addEventListener('click', () => onPick(q));
    container.appendChild(b);
  }
}
const sendChat = (text) => {
  const t = String(text || '').trim().slice(0, 120);
  if (!t || !S.ws || S.ws.readyState !== 1) return;
  S.ws.send(JSON.stringify({ t: 'chat', text: t }));
};

/* --------------------------------------------------------------------- WS */
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(proto + '://' + location.host + '/ws/escape');
  S.ws = ws;
  ws.onopen = () => {
    chatAdd('', '서버 연결됨', true);
  };
  ws.onmessage = (ev) => {
    let d;
    try {
      d = JSON.parse(ev.data);
    } catch (e) {
      return;
    }
    onMessage(d);
  };
  ws.onclose = () => {
    chatAdd('', '연결이 끊겼어 — 새로고침해줘', true);
  };
}
function wsSend(o) {
  if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(o));
}

function onMessage(d) {
  if (d.t === 'hello') {
    if (d.map) S.map = S.map || d.map.zones;
    return;
  }
  if (d.t === 'joined') {
    S.id = d.id;
    S.code = d.code;
    $('#room-code').textContent = '방 코드 ' + d.code;
    renderLobby();
    return;
  }
  if (d.t === 'room') {
    S.lobbyPlayers = d.players;
    S.hostId = d.hostId;
    S.bots = d.bots;
    renderLobby();
    if (d.state === 'playing' && !S.started) startGame();
    return;
  }
  if (d.t === 'started') {
    startGame();
    return;
  }
  if (d.t === 'error') {
    toast(d.msg || '오류');
    $('#lobby-msg').textContent = d.msg || '';
    return;
  }
  if (d.t === 'chat' && d.m) {
    chatAdd(d.m.n, d.m.tx);
    return;
  }
  if (d.t === 's') return onSnapshot(d);
  if (d.t === 'result') return onResult(d);
}

/* ------------------------------------------------------------------- lobby */
function renderLobby() {
  const ul = $('#player-list');
  ul.innerHTML = '';
  for (const p of S.lobbyPlayers) {
    const li = document.createElement('li');
    if (p.id === S.id) li.className = 'me';
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = p.name + (p.isBot ? ' (AI)' : '');
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = p.id === S.hostId ? '방장' : p.isBot ? '라이벌' : '참가';
    li.append(who, tag);
    ul.appendChild(li);
  }
  $('#btn-start').disabled = !(S.id && S.id === S.hostId);
  $('#room-code').textContent = S.code ? '방 코드 ' + S.code : '방 코드 ----';
}

function bindLobby() {
  $('#nick').value = localStorage.getItem('escape.nick') || '';
  $('#btn-create').addEventListener('click', () => {
    S.name = $('#nick').value.trim() || '탈출자';
    localStorage.setItem('escape.nick', S.name);
    wsSend({ t: 'create', name: S.name, bots: S.bots });
  });
  $('#btn-join').addEventListener('click', () => {
    S.name = $('#nick').value.trim() || '탈출자';
    localStorage.setItem('escape.nick', S.name);
    const code = $('#join-code').value.replace(/[^0-9]/g, '').slice(0, 4);
    if (code.length !== 4) return toast('방 코드 4자리를 넣어줘');
    wsSend({ t: 'join', code, name: S.name });
  });
  $('#btn-start').addEventListener('click', () => wsSend({ t: 'start' }));
  $('#btn-copy-code').addEventListener('click', async () => {
    if (!S.code) return;
    try {
      await navigator.clipboard.writeText(S.code);
      toast('방 코드 ' + S.code + ' 복사');
    } catch (e) {
      toast('방 코드: ' + S.code, 3000);
    }
  });
  $$('#ai-seg button').forEach((b) => {
    b.addEventListener('click', () => {
      $$('#ai-seg button').forEach((x) => x.classList.toggle('on', x === b));
      S.bots = Number(b.dataset.ai);
      wsSend({ t: 'setbots', n: S.bots });
    });
  });
  $('#lobby-chat-send').addEventListener('click', () => {
    sendChat($('#lobby-chat-input').value);
    $('#lobby-chat-input').value = '';
  });
  $('#lobby-chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      sendChat(e.target.value);
      e.target.value = '';
    }
  });
  quickButtons($('#quick-lobby'), sendChat);
  quickButtons($('#quick-game'), sendChat);
  quickButtons($('#quick-box'), (q) => {
    sendChat(q);
    closeChat();
  });
}

/* ------------------------------------------------------------------- world */
let world = null;

function buildWorld(map) {
  worldGroup.clear();
  S.world = {
    gates: {}, blinks: {}, items: {}, crates: {}, levers: {}, cp: [], clues: [], device: null, portal: null
  };
  const b = map.bounds;
  // 바닥
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(b.maxX - b.minX, b.maxZ - b.minZ), MAT.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
  worldGroup.add(floor);
  // 천장
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(b.maxX - b.minX, b.maxZ - b.minZ), MAT.wall2);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set((b.minX + b.maxX) / 2, map.ceiling, (b.minZ + b.maxZ) / 2);
  worldGroup.add(ceil);
  // 벽
  for (const w of map.walls) {
    const wd = Math.abs(w.x2 - w.x1) || 0.3;
    const dd = Math.abs(w.z2 - w.z1) || 0.3;
    box(wd, w.h || map.ceiling, dd, w.mat === 'glass' ? MAT.metal : MAT.wall, (w.x1 + w.x2) / 2, (w.h || map.ceiling) / 2, (w.z1 + w.z2) / 2);
  }
  // 구덩이
  for (const p of map.pits || []) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(p.x2 - p.x1, p.z2 - p.z1), MAT.dark);
    m.rotation.x = -Math.PI / 2;
    m.position.set((p.x1 + p.x2) / 2, -0.12, (p.z1 + p.z2) / 2);
    worldGroup.add(m);
    for (const br of p.bridges || []) {
      // 다리 판자
      const segs = [];
      let x = br.x1;
      const holes = (br.holes || []).slice().sort((a, c) => a.x1 - c.x1);
      for (const h of holes) {
        if (h.x1 > x) segs.push([x, h.x1]);
        x = h.x2;
      }
      segs.push([x, br.x2]);
      for (const [a, c] of segs) {
        const plank = box(c - a, 0.16, br.z2 - br.z1, MAT.wood, (a + c) / 2, -0.08, (br.z1 + br.z2) / 2);
        plank.userData.baseY = -0.08;
        plank.userData.sway = Math.random() * 3;
        (S.world.__planks = S.world.__planks || []).push(plank);
      }
    }
  }
  // 사라지는 발판
  for (const bl of map.blinks || []) {
    const m = box(bl.x2 - bl.x1, 0.16, bl.z2 - bl.z1, MAT.glowCyan, (bl.x1 + bl.x2) / 2, bl.y - 0.08, (bl.z1 + bl.z2) / 2);
    m.material = m.material.clone();
    m.material.transparent = true;
    S.world.blinks[bl.id] = m;
  }
  // 계단/플랫폼
  for (const pl of map.platforms || []) {
    box(pl.x2 - pl.x1, 0.3, pl.z2 - pl.z1, MAT.metal, (pl.x1 + pl.x2) / 2, pl.y - 0.15, (pl.z1 + pl.z2) / 2);
  }
  // 문
  for (const g of map.gates) {
    const m = box(g.x2 - g.x1, 3.2, g.z2 - g.z1, MAT.metal, (g.x1 + g.x2) / 2, 1.6, (g.z1 + g.z2) / 2);
    m.userData.closedY = 1.6;
    S.world.gates[g.id] = m;
    if (g.switch) {
      const sw = box(0.5, 0.8, 0.35, MAT.red, g.switch.x, 1.0, g.switch.z);
      S.world.gates[g.id + '_sw'] = sw;
    }
  }
  // 단서
  for (const c of map.clues) {
    const l = label(c.text, c.x, 1.9, c.z + (c.z > 0 ? -0.35 : 0.35), 2.6, 1.3);
    S.world.clues.push({ def: c, mesh: l });
  }
  // 레버
  for (const lv of map.levers) {
    const base = box(0.6, 1.1, 0.4, MAT.metal, lv.x, 0.55, lv.z);
    const handle = box(0.16, 0.8, 0.16, MAT.red, lv.x, 1.35, lv.z);
    handle.geometry.translate(0, 0.4, 0);
    S.world.levers[lv.id] = { base, handle, def: lv };
    label(lv.sym, lv.x, 2.2, lv.z, 0.8, 0.8, { bg: '#101a16', fg: '#8dffc0' });
  }
  // 키패드
  const kp = map.gates.find((g) => g.id === 'gate3').keypad;
  box(0.8, 1.4, 0.3, MAT.metal, kp.x, 1.0, kp.z);
  label('▦ 키패드', kp.x, 1.85, kp.z, 1.1, 0.55, { fg: '#ffd479' });
  // 상자
  for (const c of map.crates) {
    const m = box(1.1, 1.0, 1.1, MAT.crate, c.x, 0.5, c.z);
    const lid = box(1.15, 0.12, 1.15, MAT.wood, c.x, 1.05, c.z);
    S.world.crates[c.id] = { body: m, lid, def: c };
  }
  // 탈출 장치
  const dev = map.device;
  const dg = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.1, 8, 32), MAT.glowCyan);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(dev.x, dev.y + 0.1, dev.z);
  dg.add(ring);
  const pillar = box(1.2, 1.6, 1.2, MAT.metal, dev.x, dev.y + 0.8, dev.z);
  const screen = label('탈출 장치', dev.x, dev.y + 2.1, dev.z - 0.62, 1.5, 0.75, { fg: '#9df3ff' });
  S.world.device = { ring, pillar, screen, def: dev };
  const devLight = new THREE.PointLight(0x4fd8ff, 6, 12, 2);
  devLight.position.set(dev.x, dev.y + 2, dev.z);
  worldGroup.add(devLight);
  // 체크포인트
  for (const c of map.checkpoints) {
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.7, 1.0, 24), MAT.glow);
    ring2.rotation.x = -Math.PI / 2;
    ring2.position.set(c.x, 0.05, c.z);
    worldGroup.add(ring2);
    S.world.cp.push({ mesh: ring2, def: c });
  }
  // 아이템
  for (const it of map.items) {
    const col = it.type === 'stun' ? 0xffd479 : it.type === 'boost' ? 0x8dffc0 : it.type === 'smoke' ? 0xb9a7ff : 0xffe27a;
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 0), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.1, roughness: 0.4 }));
    m.position.set(it.x, 0.5, it.z);
    worldGroup.add(m);
    S.world.items[it.id] = { mesh: m, def: it };
  }
  // 조명/램프
  for (const l of map.lights || []) {
    const col = l.type === 'red' ? 0xff3344 : l.type === 'yellow' ? 0xffc14d : l.type === 'cyan' ? 0x4fd8ff : 0xfff2d0;
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), new THREE.MeshBasicMaterial({ color: col }));
    lamp.position.set(l.x, 3.1, l.z);
    worldGroup.add(lamp);
    const pl = new THREE.PointLight(col, l.type === 'red' ? 2.2 : 2.8, 14, 2);
    pl.position.set(l.x, 3.0, l.z);
    worldGroup.add(pl);
  }
  // 안내 표지
  label('탈출구는 단 하나 · A-12', 3, 2.4, -6.6, 3.2, 1.1, { fg: '#ffb3bd' });
}

/* ------------------------------------------------------------------ player */
let meModel = null;
const others = new Map();

function makeBody(color) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.85, 0.36), new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.2 }));
  body.position.y = 1.05;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), new THREE.MeshStandardMaterial({ color: 0xd8c5a8, roughness: 0.8 }));
  head.position.y = 1.68;
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.66, 0.16), new THREE.MeshStandardMaterial({ color, roughness: 0.65 }));
  armL.position.set(-0.4, 1.12, 0);
  const armR = armL.clone();
  armR.position.x = 0.4;
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.7, 0.19), new THREE.MeshStandardMaterial({ color: 0x2b3138, roughness: 0.8 }));
  legL.position.set(-0.16, 0.36, 0);
  const legR = legL.clone();
  legR.position.x = 0.16;
  g.add(body, head, armL, armR, legL, legR);
  g.userData.limbs = { armL, armR, legL, legR };
  return g;
}

function makeViewmodel() {
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xd9c3a0, roughness: 0.75 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x38424c, roughness: 0.8 });
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.17, 0.62), sleeve);
  armL.position.set(-0.32, -0.26, -0.42);
  const handL = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.19, 0.2), skin);
  handL.position.set(-0.3, -0.24, -0.76);
  const armR = armL.clone();
  armR.position.x = 0.32;
  const handR = handL.clone();
  handR.position.x = 0.3;
  const shield = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.62, 0.08), MAT.metal);
  shield.position.set(-0.4, -0.16, -0.62);
  shield.rotation.set(0.1, 0.3, 0.12);
  shield.visible = false;
  g.add(armL, handL, armR, handR, shield);
  g.userData = { armL, armR, shield };
  return g;
}

let vm = null;

/* ------------------------------------------------------------------- start */
function startGame() {
  if (S.started) return;
  S.started = true;
  S.over = false;
  $('#lobby').classList.add('hidden');
  $('#hud').classList.remove('hidden');
  $('#result').classList.add('hidden');
  if (!S.mapData) {
    fetch('/escape-map.json', { cache: 'no-store' }).then((r) => r.json()).then((m) => {
      S.mapData = m;
      buildWorld(m);
      spawnSelf();
    });
  } else {
    buildWorld(S.mapData);
    spawnSelf();
  }
  chatAdd('', '탈출 시작! 퍼즐을 풀고 먼저 탈출 장치를 가동해라.', true);
}

function spawnSelf() {
  S.me = { x: S.mapData.spawn.x, z: S.mapData.spawn.z, y: 0, vy: 0, grounded: true, vx: 0, vz: 0, yaw: -Math.PI / 2, pitch: 0, hp: 100, stamina: 100, state: 'alive', cp: 0, blocking: false };
  vm = makeViewmodel();
  camera.add(vm);
  S.started = true;
}

/* ------------------------------------------------------------------ inputs */
function bindInputs() {
  addEventListener('keydown', (e) => {
    if ($('#chat-input') === document.activeElement || $('#nick') === document.activeElement) return;
    S.keys[e.code] = true;
    if (e.code === 'KeyE') doUse();
    if (e.code === 'KeyQ') wsSend({ t: 'act', k: 'item' });
    if (e.code === 'Space') e.preventDefault();
    if (e.code === 'KeyF') toggleFull();
    if (e.code === 'Enter') openChat();
  });
  addEventListener('keyup', (e) => {
    S.keys[e.code] = false;
  });
  canvas.addEventListener('click', () => {
    if (S.started && !S.locked && !S.over) {
      canvas.requestPointerLock && canvas.requestPointerLock();
    }
  });
  document.addEventListener('pointerlockchange', () => {
    S.locked = document.pointerLockElement === canvas;
  });
  addEventListener('mousemove', (e) => {
    if (!S.locked) return;
    S.yaw -= e.movementX * 0.0022;
    S.pitch = clamp(S.pitch - e.movementY * 0.0022, -1.2, 1.2);
  });
  addEventListener('mousedown', (e) => {
    if (!S.started || S.over) return;
    if (e.button === 0) doShove();
    if (e.button === 2) setBlock(true);
  });
  addEventListener('mouseup', (e) => {
    if (e.button === 2) setBlock(false);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // 모바일 조이스틱
  const stick = $('#stick');
  const knob = $('#stick-knob');
  let stickId = null;
  const stickMove = (t) => {
    const r = stick.getBoundingClientRect();
    const dx = (t.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const dy = (t.clientY - (r.top + r.height / 2)) / (r.height / 2);
    S.stickX = clamp(dx, -1, 1);
    S.stickY = clamp(dy, -1, 1);
    knob.style.transform = `translate(calc(-50% + ${S.stickX * 34}px), calc(-50% + ${S.stickY * 34}px))`;
  };
  stick.addEventListener('touchstart', (e) => {
    e.preventDefault();
    stickId = e.changedTouches[0].identifier;
    stickMove(e.changedTouches[0]);
  }, { passive: false });
  stick.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === stickId) stickMove(t);
  }, { passive: false });
  const stickEnd = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === stickId) {
        stickId = null;
        S.stickX = 0;
        S.stickY = 0;
        knob.style.transform = 'translate(-50%, -50%)';
      }
    }
  };
  stick.addEventListener('touchend', stickEnd);
  stick.addEventListener('touchcancel', stickEnd);

  // 시점 드래그
  const look = $('#touch-look');
  let lookId = null;
  let lastX = 0;
  let lastY = 0;
  look.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0];
    lookId = t.identifier;
    lastX = t.clientX;
    lastY = t.clientY;
  }, { passive: true });
  look.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier !== lookId) continue;
      S.yaw -= (t.clientX - lastX) * 0.005;
      S.pitch = clamp(S.pitch - (t.clientY - lastY) * 0.005, -1.2, 1.2);
      lastX = t.clientX;
      lastY = t.clientY;
    }
  }, { passive: true });
  look.addEventListener('touchend', () => {
    lookId = null;
  });

  const hold = (el, fn) => {
    el.addEventListener('touchstart', (e) => {
      e.preventDefault();
      fn(true);
    }, { passive: false });
    el.addEventListener('touchend', (e) => {
      e.preventDefault();
      fn(false);
    }, { passive: false });
    el.addEventListener('mousedown', () => fn(true));
    el.addEventListener('mouseup', () => fn(false));
  };
  $('#b-jump').addEventListener('click', () => { S.input.jump = true; });
  $('#b-dash').addEventListener('click', () => { S.input.dash = true; });
  $('#b-shove').addEventListener('click', doShove);
  hold($('#b-block'), setBlock);
  $('#b-use').addEventListener('click', doUse);
  $('#b-item').addEventListener('click', () => wsSend({ t: 'act', k: 'item' }));
  $('#b-fs').addEventListener('click', toggleFull);
  $('#b-chat').addEventListener('click', openChat);

  $('#keypad-close').addEventListener('click', closeKeypad);
  $('#keypad').addEventListener('click', (e) => { if (e.target.id === 'keypad') closeKeypad(); });
  $('#code-keys').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset.d;
    if (d === 'clear') S.code = '';
    else if (d === 'ok') submitCode();
    else if (S.code.length < 4) S.code += d;
    $('#code-display').textContent = S.code.padEnd(4, '-');
  });
  $('#clue-close').addEventListener('click', () => $('#clue').classList.add('hidden'));
  $('#chat-send').addEventListener('click', () => {
    sendChat($('#chat-input').value);
    $('#chat-input').value = '';
    closeChat();
  });
  $('#chat-close').addEventListener('click', closeChat);
  $('#chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      sendChat(e.target.value);
      e.target.value = '';
      closeChat();
    }
  });
  $('#btn-again').addEventListener('click', () => {
    wsSend({ t: 'again' });
    location.reload();
  });
  $('#btn-lobby').addEventListener('click', () => location.reload());
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
}

let blockOn = false;
function setBlock(on) {
  blockOn = !!on;
  wsSend({ t: 'act', k: 'block', on: blockOn });
  if (vm) vm.userData.shield.visible = blockOn;
  $('#b-block').classList.toggle('on', blockOn);
}
function doShove() {
  wsSend({ t: 'act', k: 'shove' });
  if (vm) {
    vm.userData.armR.rotation.x = -0.9;
    vm.userData.armL.rotation.x = -0.9;
    setTimeout(() => {
      if (vm) {
        vm.userData.armR.rotation.x = 0;
        vm.userData.armL.rotation.x = 0;
      }
    }, 180);
  }
}
function nearby(map, arr, x, z, r) {
  let best = null;
  let bd = r || 2;
  for (const o of arr) {
    const d = Math.hypot(o.x - x, o.z - z);
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  return best;
}
function doUse() {
  if (!S.started || S.over || !S.me) return;
  const map = S.mapData;
  const lever = nearby(map, map.levers, S.me.x, S.me.z, 1.9);
  if (lever) {
    wsSend({ t: 'act', k: 'lever' });
    return;
  }
  const kp = map.gates.find((g) => g.id === 'gate3').keypad;
  if (Math.hypot(kp.x - S.me.x, kp.z - S.me.z) < 2.6) {
    openKeypad();
    return;
  }
  const clue = nearby(map, map.clues, S.me.x, S.me.z, 2.6);
  if (clue) {
    $('#clue-title').textContent = '단서 · ' + (clue.kind || '기록');
    $('#clue-text').textContent = clue.text;
    $('#clue').classList.remove('hidden');
    wsSend({ t: 'act', k: 'use' });
    return;
  }
  wsSend({ t: 'act', k: 'use' });
}
function openKeypad() {
  S.keypadOpen = true;
  S.code = '';
  $('#code-display').textContent = '----';
  $('#keypad').classList.remove('hidden');
}
function closeKeypad() {
  S.keypadOpen = false;
  $('#keypad').classList.add('hidden');
}
function submitCode() {
  wsSend({ t: 'act', k: 'code', code: S.code });
  S.code = '';
  $('#code-display').textContent = '----';
}
function openChat() {
  $('#chat-box').classList.remove('hidden');
  $('#chat-input').focus();
}
function closeChat() {
  $('#chat-box').classList.add('hidden');
  $('#chat-input').blur();
}
function toggleFull() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
  else document.exitFullscreen && document.exitFullscreen();
}

/* --------------------------------------------------------------- snapshot */
function onSnapshot(d) {
  S.lastSnap = d;
  S.time = d.tm;
  if (!S.started) startGame();
  const meSnap = d.p.find((p) => p.i === S.id);
  if (!meSnap) return;
  if (S.me) {
    const err = Math.hypot(S.me.x - meSnap.x, S.me.z - meSnap.z);
    if (err > 1.4 || meSnap.s !== 'alive') {
      S.me.x = meSnap.x;
      S.me.z = meSnap.z;
      S.me.y = meSnap.y;
    } else {
      S.me.x += (meSnap.x - S.me.x) * 0.12;
      S.me.z += (meSnap.z - S.me.z) * 0.12;
      if (Math.abs(S.me.y - meSnap.y) < 1.2) S.me.y += (meSnap.y - S.me.y) * 0.2;
    }
    S.me.hp = meSnap.hp;
    S.me.stamina = meSnap.st;
    S.me.state = meSnap.s;
    S.me.cp = meSnap.cp;
    S.me.blocking = !!meSnap.bk;
  }
  // 다른 플레이어
  const seen = new Set();
  for (const p of d.p) {
    if (p.i === S.id) continue;
    seen.add(p.i);
    let o = others.get(p.i);
    if (!o) {
      const body = makeBody(p.b ? 0x8a4a55 : 0x3f6f8f);
      scene.add(body);
      o = { body, x: p.x, z: p.z, y: p.y, yaw: p.w, hp: p.hp, state: p.s, last: p };
      others.set(p.i, o);
    }
    o.target = p;
  }
  for (const [id, o] of others) {
    if (!seen.has(id)) {
      scene.remove(o.body);
      others.delete(id);
    }
  }
  // 월드 상태
  const w = S.world;
  if (!w) return;
  const g1 = w.gates.gate1;
  if (g1) g1.position.y += ((d.g.g1.o ? 3.9 : 1.6) - g1.position.y) * 0.18;
  const g3 = w.gates.gate3;
  const myPs = meSnap.ps || {};
  if (g3) g3.position.y += (((myPs.g3 || 0) ? 3.9 : 1.6) - g3.position.y) * 0.18;
  const g4 = w.gates.gate4;
  if (g4) g4.position.y += (((myPs.g4 || 0) ? 3.9 : 1.6) - g4.position.y) * 0.18;
  for (const id of Object.keys(w.blinks)) {
    const m = w.blinks[id];
    const on = !!d.bl[id];
    m.visible = on;
    m.material.opacity = on ? 0.95 : 0.15;
  }
  for (const it of d.it) {
    const o = w.items[it.i];
    if (o) o.mesh.visible = !!it.u;
  }
  for (const c of S.mapData.crates) {
    const o = w.crates[c.id];
    if (!o) continue;
    const mine = (myPs.cr || []).includes(c.id);
    o.lid.rotation.x += ((mine ? -1.1 : 0) - o.lid.rotation.x) * 0.2;
  }
  for (const lv of S.mapData.levers) {
    const o = w.levers[lv.id];
    if (!o) continue;
    const done = (myPs.lv || 0) > lv.order;
    o.handle.rotation.x += ((done ? 0.9 : 0) - o.handle.rotation.x) * 0.2;
  }
  if (w.device) {
    const pw = myPs.pw || 0;
    w.device.ring.material.emissiveIntensity = pw ? 3 : 0.4;
    w.device.ring.rotation.z += 0.01;
  }
  for (const c of w.cp) {
    const active = (meSnap.cp || 0) >= c.def.zone - 1;
    c.mesh.material.emissiveIntensity = active ? 2.4 : 0.4;
  }
  // HUD
  $('#timer').textContent = fmtTime(S.time);
  $('#timer').classList.toggle('low', S.time < 60);
  const zone = S.mapData.zones.find((z) => meSnap.x >= z.fromX && meSnap.x < z.toX) || S.mapData.zones[0];
  $('#zone-no').textContent = zone.id + '구간';
  $('#zone-name').textContent = zone.name.replace(/^\d+구간 · /, '');
  $('#objective').textContent = objectiveText(zone, meSnap, d);
  $('#stunv').classList.toggle('hidden', !meSnap.stun);
  $('#flash').classList.toggle('on', meSnap.stun && Math.random() < 0.5);
  renderPlayersHud(d, meSnap);
  renderPrompt(meSnap);
}

function objectiveText(zone, me, d) {
  if (zone.id === 1) return d.g.g1.o ? '셔터가 열렸다! 외나무다리로 달려라' : '오른쪽 벽 스위치를 눌러 셔터를 열어라';
  if (zone.id === 2) return '좁은 다리를 건너라 — 밀치면 떨어진다';
  if (zone.id === 3) {
    const cl = (me.ps && me.ps.cl) || 0;
    return cl < 3 ? `단서를 찾아라 (${cl}/3) · 키패드에 비밀번호 입력` : '키패드에 4자리 비밀번호를 입력하라';
  }
  if (zone.id === 4) {
    const lv = (me.ps && me.ps.lv) || 0;
    return `힌트 순서대로 레버를 당겨라 (${lv}/4) · 틀려도 초기화되지 않는다`;
  }
  return (me.ps && me.ps.pw) ? '탈출 장치 가동! 먼저 눌러라' : `상자에서 퓨즈를 모아라 (${(me.ps && me.ps.fu) || 0}/2)`;
}

function renderPlayersHud(d, me) {
  const wrap = $('#hud-players');
  wrap.innerHTML = '';
  for (const p of d.p) {
    const el = document.createElement('div');
    el.className = 'pl' + (p.i === S.id ? ' me' : '');
    const dot = document.createElement('span');
    dot.className = 'dot' + (p.s !== 'alive' ? ' down' : '');
    const name = document.createElement('span');
    name.textContent = p.n + (p.b ? '(AI)' : '');
    const bar = document.createElement('span');
    bar.className = 'hpbar';
    const fill = document.createElement('i');
    fill.style.width = Math.round((p.hp / 100) * 100) + '%';
    bar.appendChild(fill);
    const cp = document.createElement('span');
    cp.textContent = (p.cp || 0) + 'CP';
    el.append(dot, name, bar, cp);
    wrap.appendChild(el);
  }
}

function renderPrompt(me) {
  const map = S.mapData;
  let text = '';
  if (me.state === 'down') text = '쓰러졌다… 잠시 후 스폰포인트에서 부활';
  else if (nearby(map, map.levers, S.me.x, S.me.z, 1.9)) text = 'E · 레버 당기기';
  else if (Math.hypot(map.gates.find((g) => g.id === 'gate3').keypad.x - S.me.x, map.gates.find((g) => g.id === 'gate3').keypad.z - S.me.z) < 2.6) text = 'E · 키패드';
  else if (nearby(map, map.clues, S.me.x, S.me.z, 2.6)) text = 'E · 단서 읽기';
  else if (nearby(map, map.crates, S.me.x, S.me.z, 1.9)) text = 'E · 상자 열기';
  else if (Math.hypot(map.device.x - S.me.x, map.device.z - S.me.z) < map.device.r + 0.4) text = 'E · 탈출 장치';
  else if (nearby(map, map.items, S.me.x, S.me.z, 1.3)) text = 'E · 아이템 줍기';
  const el = $('#prompt');
  el.textContent = text;
  el.classList.toggle('hidden', !text);
}

/* ------------------------------------------------------------------- loop */
let last = performance.now();
let sendAcc = 0;

function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  if (!S.started || !S.me || !S.mapData) {
    renderer.render(scene, camera);
    return;
  }
  // 입력 수집
  let mx = 0;
  let mz = 0;
  if (S.keys['KeyW'] || S.keys['ArrowUp']) mz += 1;
  if (S.keys['KeyS'] || S.keys['ArrowDown']) mz -= 1;
  if (S.keys['KeyA'] || S.keys['ArrowLeft']) mx -= 1;
  if (S.keys['KeyD'] || S.keys['ArrowRight']) mx += 1;
  if (S.stickX != null) {
    mx += S.stickX;
    mz -= S.stickY;
  }
  const sprint = !!S.keys['ShiftLeft'] || !!S.keys['ShiftRight'] || Math.hypot(mx, mz) > 0.92;
  const input = {
    mx: clamp(mx, -1, 1),
    mz: clamp(mz, -1, 1),
    sprint,
    jump: S.input.jump,
    dash: S.input.dash,
    yaw: S.yaw,
    pitch: S.pitch
  };
  S.input.jump = false;
  S.input.dash = false;
  if (S.me.state === 'alive') {
    const snap = S.lastSnap;
    const myPs = snap ? (snap.p.find((p) => p.i === S.id) || {}).ps || {} : {};
    const gates = {
      gate1: snap ? !!snap.g.g1.o : false,
      gate3: !!myPs.g3,
      gate4: !!myPs.g4
    };
    const blink = snap ? snap.bl : {};
    const ghost = {
      x: S.me.x, z: S.me.z, y: S.me.y, vx: S.me.vx || 0, vz: S.me.vz || 0, vy: S.me.vy || 0,
      yaw: S.yaw, pitch: S.pitch, stamina: S.me.stamina, grounded: S.me.grounded, state: 'alive', dashCd: S.me.dashCd || 0
    };
    window.EscapeSim.stepPlayer(ghost, input, dt, S.mapData, { gates, blink, now: performance.now() });
    S.me.x = ghost.x;
    S.me.z = ghost.z;
    S.me.y = ghost.y;
    S.me.vx = ghost.vx;
    S.me.vz = ghost.vz;
    S.me.vy = ghost.vy;
    S.me.grounded = ghost.grounded;
    S.me.stamina = ghost.stamina;
    S.me.dashCd = ghost.dashCd;
  }
  // 카메라
  camera.position.set(S.me.x, S.me.y + 1.62, S.me.z);
  camera.rotation.y = S.yaw;
  camera.rotation.x = S.pitch;
  // 다른 플레이어 보간
  for (const o of others.values()) {
    const p = o.target;
    if (!p) continue;
    o.x += (p.x - o.x) * 0.25;
    o.z += (p.z - o.z) * 0.25;
    o.y += (p.y - o.y) * 0.3;
    o.body.position.set(o.x, o.y, o.z);
    o.body.rotation.y = p.w;
    const moving = Math.hypot(p.x - o.last.x, p.z - o.last.z) > 0.01;
    const limbs = o.body.userData.limbs;
    const sw = moving ? Math.sin(t * 0.012) * 0.6 : 0;
    limbs.legL.rotation.x = sw;
    limbs.legR.rotation.x = -sw;
    limbs.armL.rotation.x = -sw * 0.6;
    limbs.armR.rotation.x = sw * 0.6;
    o.last = p;
  }
  // 발판 흔들림
  if (S.world && S.world.__planks) {
    for (const pl of S.world.__planks) pl.position.y = pl.userData.baseY + Math.sin(t * 0.0012 + pl.userData.sway) * 0.02;
  }
  // 아이템 회전
  if (S.world) {
    for (const o of Object.values(S.world.items)) {
      o.mesh.rotation.y += dt * 2;
      o.mesh.position.y = 0.5 + Math.sin(t * 0.003 + o.def.x) * 0.08;
    }
  }
  // 바나나
  // 입력 전송용 최신 상태 저장
  S.live = { mx: input.mx, mz: input.mz, sprint: input.sprint, jump: false, dash: false, yaw: S.yaw, pitch: S.pitch };
  renderer.render(scene, camera);
}

/* ------------------------------------------------------------------ result */
function onResult(d) {
  S.over = true;
  $('#result').classList.remove('hidden');
  const win = d.outcome === 'win';
  $('#result-title').textContent = win ? '탈출 성공!' : d.outcome === 'timeout' ? '시간 초과 — 전원 탈출 실패' : '탈출 실패';
  $('#result-sub').textContent = win && d.winner ? d.winner.name + ' 님이 마지막 탈출구를 차지했다. 탈출구는 단 하나.' : '아무도 탈출하지 못했다.';
  const ul = $('#result-list');
  ul.innerHTML = '';
  for (const p of d.players || []) {
    const li = document.createElement('li');
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = (p.id === S.id ? '나 · ' : '') + p.name;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = (p.state === 'escaped' ? '탈출' : p.state === 'down' ? '쓰러짐' : '잔류') + ` · CP${p.cp || 0}`;
    li.append(who, tag);
    ul.appendChild(li);
  }
}

/* -------------------------------------------------------------------- boot */
bindLobby();
bindInputs();
connect();
fetch('/escape-map.json', { cache: 'no-store' }).then((r) => r.json()).then((m) => {
  S.mapData = m;
  buildWorld(m);
  renderer.render(scene, camera);
}).catch(() => {});
requestAnimationFrame(frame);
setInterval(() => {
  if (!S.started || !S.live || !S.ws || S.ws.readyState !== 1) return;
  S.sent = (S.sent || 0) + 1;
  wsSend({ t: 'in', mx: S.live.mx, mz: S.live.mz, sprint: S.live.sprint, jump: S.live.jump, dash: S.live.dash, yaw: S.yaw, pitch: S.pitch, seq: ++S.seq });
  S.live.jump = false;
  S.live.dash = false;
}, 50);
window.__escapeState = () => ({
  id: S.id,
  code: S.code,
  started: S.started,
  over: S.over,
  time: S.time,
  me: S.me,
  keys: S.keys,
  sent: S.sent || 0,
  players: (S.lastSnap ? S.lastSnap.p : []).map((p) => ({ id: p.i, name: p.n, x: p.x, z: p.z, hp: p.hp, cp: p.cp, ps: p.ps })),
  gates: S.lastSnap ? S.lastSnap.g : null,
  zone: S.lastSnap ? S.lastSnap.st : null
});
