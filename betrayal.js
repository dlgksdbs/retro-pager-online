'use strict';

/* =============================================================================
   「탈출구는 단 하나」 · 서버 권위 엔진 (방탈출 퍼즐 + 점프맵 + 상대 방해)
   -----------------------------------------------------------------------------
   1 함정 복도 → 2 외나무다리 → 3 단서·키패드 → 4 순서 레버 → 5 퓨즈·탈출 장치
   체크포인트(스폰포인트) · 밀치기/막기/문 닫기/함정/아이템 · 채팅
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const Sim = require('./public/escape-sim.js');

const MAP = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'escape-map.json'), 'utf8'));
const DT = 1 / Sim.CFG.tickHz;
const MAX_PLAYERS = 4;
const ITEM_RESPAWN = 18000;
const GAS = 360;
const RESPAWN_MS = 1500;
const CODE = '7392';

const rooms = new Map();

/* ------------------------------------------------------------------ helpers */

function newCode() {
  for (let i = 0; i < 300; i++) {
    const c = String(1000 + Math.floor(Math.random() * 9000));
    if (!rooms.has(c)) return c;
  }
  return String(Date.now()).slice(-4);
}
function cleanName(raw) {
  const s = String(raw == null ? '' : raw).replace(/[\u0000-\u001f<>]/g, '').trim();
  return (s || '탈출자').slice(0, 12);
}
function cleanChat(raw) {
  return String(raw == null ? '' : raw).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}
function alive(room) {
  return Array.from(room.players.values()).filter((p) => p.state === 'alive' || p.state === 'down');
}
function dist2(ax, az, bx, bz) {
  return (ax - bx) * (ax - bx) + (az - bz) * (az - bz);
}
function ps(p) {
  if (!p.ps) p.ps = { kp: false, kpFails: 0, lv: 0, g3: 0, g4: 0, fu: 0, pw: false, active: false, crates: {}, clues: {} };
  return p.ps;
}
function inSafe(x, z) {
  for (const s of MAP.safeZones || []) if (x >= s.x1 && x <= s.x2 && z >= s.z1 && z <= s.z2) return s;
  return null;
}
function near(p, o, r) {
  return dist2(p.x, p.z, o.x, o.z) < (r || 1.6) * (r || 1.6);
}

/* ---------------------------------------------------------------- entities */

function makePlayer(opts) {
  return {
    id: (opts.isBot ? 'b' : 'p') + crypto.randomBytes(3).toString('hex'),
    name: cleanName(opts.name),
    isBot: !!opts.isBot,
    x: opts.x != null ? opts.x : MAP.spawn.x,
    z: opts.z != null ? opts.z : MAP.spawn.z,
    y: 0,
    yaw: MAP.spawn.yaw,
    pitch: 0,
    vx: 0,
    vz: 0,
    vy: 0,
    grounded: true,
    stamina: Sim.CFG.staminaMax,
    hp: 100,
    maxHp: 100,
    state: 'alive',
    blocking: false,
    attackCd: 0,
    stunUntil: 0,
    speedUntil: 0,
    knock: null,
    fuses: 0,
    inventory: null,
    cpIndex: 0,
    respawnAt: 0,
    joinedAt: Date.now(),
    input: { mx: 0, mz: 0, sprint: false, jump: false, dash: false, yaw: MAP.spawn.yaw, pitch: 0, shove: false, block: false, use: false, item: false },
    seq: 0,
    lastHurt: 0,
    botIdx: 0,
    botWait: 0,
    botGoal: null,
    stats: { shoves: 0, items: 0, falls: 0, deaths: 0 }
  };
}

function makeWorld() {
  return {
    gates: { gate1: { open: false, until: 0 } },
    blink: {},
    items: MAP.items.map((it) => ({ id: it.id, type: it.type, x: it.x, z: it.z, up: true, respawnAt: 0 })),
    bananas: [],
    crates: MAP.crates.map((c) => ({ id: c.id, fuse: c.fuse, x: c.x, z: c.z })),
    beamHold: 0
  };
}

function resetRoom(room) {
  room.world = makeWorld();
  room.timeLeft = GAS;
  room.startedAt = Date.now();
  room.endedAt = 0;
  room.chat = [];
  room.events = [];
  room.tick = 0;
}

/* ------------------------------------------------------------------- lobby */

function createRoom() {
  const room = {
    code: newCode(),
    hostId: null,
    players: new Map(),
    sockets: new Map(),
    botsWanted: 0,
    state: 'lobby',
    createdAt: Date.now(),
    lastActive: Date.now(),
    tickTimer: null,
    world: null,
    chat: [],
    events: [],
    tick: 0,
    autoBot: true
  };
  rooms.set(room.code, room);
  return room;
}

function destroyRoom(room) {
  if (room.tickTimer) clearInterval(room.tickTimer);
  rooms.delete(room.code);
}

function lobbyPayload(room) {
  return {
    t: 'room',
    code: room.code,
    hostId: room.hostId,
    state: room.state,
    bots: room.botsWanted,
    max: MAX_PLAYERS,
    players: Array.from(room.players.values()).map((p) => ({ id: p.id, name: p.name, isBot: p.isBot }))
  };
}

function broadcast(room, payload) {
  const text = JSON.stringify(payload);
  for (const ws of room.sockets.values()) {
    if (ws.readyState === ws.OPEN) {
      try {
        ws.send(text);
      } catch (e) {
        /* ignore */
      }
    }
  }
}

function fillBots(room) {
  const humans = Array.from(room.players.values()).filter((p) => !p.isBot).length;
  const bots = Array.from(room.players.values()).filter((p) => p.isBot);
  let want = Math.min(room.botsWanted, Math.max(0, MAX_PLAYERS - humans));
  if (humans === 1 && room.autoBot && room.state === 'lobby') want = Math.max(want, 1);
  while (bots.length > want) room.players.delete(bots.pop().id);
  const names = ['라이벌', '추격자', '그림자'];
  let i = bots.length;
  while (bots.length < want) {
    const b = makePlayer({ isBot: true, name: 'AI ' + names[i % 3], x: MAP.spawn.x - 1.6, z: MAP.spawn.z + 0.6 });
    room.players.set(b.id, b);
    bots.push(b);
    i++;
  }
}

function startGame(room) {
  if (room.state !== 'lobby') return;
  if (!room.players.size) return;
  fillBots(room);
  room.state = 'playing';
  resetRoom(room);
  let i = 0;
  for (const p of room.players.values()) {
    p.x = MAP.spawn.x - (i === 0 ? 0 : 1.8);
    p.z = i === 0 ? MAP.spawn.z : MAP.spawn2.z + (i - 1) * 1.6;
    p.y = 0;
    p.yaw = MAP.spawn.yaw;
    p.pitch = 0;
    p.vx = 0;
    p.vz = 0;
    p.vy = 0;
    p.state = 'alive';
    p.hp = p.maxHp;
    p.stamina = Sim.CFG.staminaMax;
    p.stunUntil = 0;
    p.knock = null;
    p.fuses = 0;
    p.inventory = null;
    p.cpIndex = 0;
    p.respawnAt = 0;
    p.botIdx = 0;
    p.botGoal = null;
    p.stats = { shoves: 0, items: 0, falls: 0, deaths: 0 };
    p.ps = null;
    ps(p);
    i++;
  }
  room.events.push({ e: 'start' });
  broadcast(room, Object.assign(lobbyPayload(room), { t: 'started' }));
  if (!room.tickTimer) room.tickTimer = setInterval(() => tickRoom(room), 50);
}

/* ------------------------------------------------------------------ combat */

function shove(room, p) {
  const now = Date.now();
  if (now < (p.attackCd || 0) || now < (p.stunUntil || 0)) return;
  p.attackCd = now + 700;
  p.stats.shoves++;
  const fx = -Math.sin(p.yaw || 0);
  const fz = -Math.cos(p.yaw || 0);
  let hit = false;
  for (const q of room.players.values()) {
    if (q.id === p.id || q.state === 'dead' || q.state === 'escaped') continue;
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > Sim.CFG.shoveRange) continue;
    const dot = d > 0.001 ? (dx / d) * fx + (dz / d) * fz : 1;
    if (dot < Math.cos(Sim.CFG.shoveArc)) continue;
    const blocked = q.blocking;
    const power = blocked ? 1.8 : Sim.CFG.shovePower;
    q.knock = { x: (dx / d) * power, z: (dz / d) * power };
    q.stunUntil = now + (blocked ? 120 : inSafe(q.x, q.z) ? 1200 : 420);
    if (blocked) {
      p.knock = { x: -(dx / d) * 1.5, z: -(dz / d) * 1.5 };
      p.stunUntil = now + 160;
    }
    q.lastHurt = now;
    hit = true;
    room.events.push({ e: 'shove', by: p.id, to: q.id, blocked: blocked ? 1 : 0, x: q.x, z: q.z });
  }
  if (!hit) room.events.push({ e: 'swing', by: p.id });
}

function kill(room, p, reason) {
  if (p.state !== 'alive') return;
  p.state = 'down';
  p.hp = 0;
  p.respawnAt = Date.now() + RESPAWN_MS;
  p.stats.deaths++;
  if (reason === 'fall') p.stats.falls++;
  p.fuses = 0;
  room.events.push({ e: 'die', id: p.id, name: p.name, reason, at: p.cpIndex });
}

function respawn(room, p) {
  const cp = MAP.checkpoints[Math.min(p.cpIndex, MAP.checkpoints.length - 1)];
  p.x = cp.x;
  p.z = cp.z;
  p.y = 0;
  p.vy = 0;
  p.vx = 0;
  p.vz = 0;
  p.hp = p.maxHp;
  p.stamina = Sim.CFG.staminaMax;
  p.state = 'alive';
  p.invulnUntil = Date.now() + 1600;
  p.knock = null;
  room.events.push({ e: 'respawn', id: p.id, cp: p.cpIndex });
}

/* -------------------------------------------------------------------- bots */

function botRoute(room, p) {
  const route = MAP.botRoute;
  const idx = Math.min(p.botIdx, route.length - 1);
  return route[idx];
}

function botAction(room, p, node, now) {
  const w = room.world;
  if (!node || !node.act) return false;
  if (!near(p, node, 1.9)) return false;
  if (node.act === 'gate1') {
    if (!w.gates.gate1.open) {
      p.input.use = true;
      if (now - (p.botWait || 0) > 250) {
        p.botWait = now;
        w.gates.gate1.open = true;
        w.gates.gate1.until = now + 6000;
        room.events.push({ e: 'gate', id: 'gate1', o: 1 });
      }
      return false;
    }
    p.botIdx++;
    return true;
  }
  if (node.act === 'read') {
    p.botIdx++;
    return true;
  }
  if (node.act === 'keypad') {
    const st = ps(p);
    if (!st.kp) {
      if (now - (p.botWait || 0) > 900) {
        p.botWait = now;
        st.kp = true;
        st.g3 = now + 12000;
        room.events.push({ e: 'code', ok: 1, by: p.id });
      }
      return false;
    }
    st.g3 = now + 12000;
    p.botIdx++;
    return true;
  }
  if (node.act && node.act.startsWith('lever')) {
    const n = Number(node.act.slice(5));
    const st = ps(p);
    if (st.g4) {
      p.botIdx++;
      return true;
    }
    if (st.lv === n) {
      st.lv++;
      room.events.push({ e: 'lever', n, ok: 1, by: p.id });
      if (st.lv >= MAP.levers.length) {
        st.g4 = now + 12000;
        room.events.push({ e: 'leverDone', by: p.id });
      }
      p.botIdx++;
      return true;
    }
    return false;
  }
  if (node.act === 'crate') {
    const st = ps(p);
    for (const c of w.crates) {
      if (st.crates[c.id] || !near(p, c, 1.8)) continue;
      st.crates[c.id] = true;
      p.fuses++;
      room.events.push({ e: 'crate', id: c.id, by: p.id });
      break;
    }
    p.botIdx++;
    return true;
  }
  if (node.act === 'device') {
    const st = ps(p);
    if (st.fu >= 2) {
      if (!st.pw) {
        st.pw = true;
        room.events.push({ e: 'device', on: 1, by: p.id });
      }
      st.active = true;
      finishRoom(room, 'win', { id: p.id, name: p.name });
      return true;
    }
    if (p.fuses > 0 && st.fu < 2) {
      const take = Math.min(p.fuses, 2 - st.fu);
      st.fu += take;
      p.fuses -= take;
      room.events.push({ e: 'fuse', n: st.fu, by: p.id });
      if (st.fu >= 2 && !st.pw) {
        st.pw = true;
        room.events.push({ e: 'device', on: 1, by: p.id });
      }
    }
    return false;
  }
  p.botIdx++;
  return true;
}

function botThink(room, p, now) {
  const inp = p.input;
  inp.mx = 0;
  inp.mz = 0;
  inp.jump = false;
  inp.dash = false;
  inp.sprint = false;
  inp.use = false;
  inp.shove = false;

  // 가까운 상대 밀치기
  let foe = null;
  let fd = 99;
  for (const q of room.players.values()) {
    if (q.id === p.id || q.state !== 'alive') continue;
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < fd) {
      fd = d;
      foe = q;
    }
  }
  const onBridges = p.x > 24 && p.x < 46;
  if (foe && fd > 0.9 && fd < 1.9 && now - room.startedAt > 6000 && (onBridges || now - (p.lastShoveAi || 0) > 6000)) {
    p.lastShoveAi = now;
    p.yaw = Math.atan2(-(foe.x - p.x), -(foe.z - p.z));
    inp.yaw = p.yaw;
    inp.shove = true;
    return;
  }

  let node = botRoute(room, p);
  // 행동 노드 처리
  if (node && node.act && near(p, node, 1.9)) {
    const done = botAction(room, p, node, now);
    if (done) node = botRoute(room, p);
    else return;
  }
  if (!node) return;
  const dx = node.x - p.x;
  const dz = node.z - p.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.7 && !node.act) {
    p.botIdx++;
    return;
  }
  const yaw = Math.atan2(-dx, -dz);
  p.yaw = yaw;
  inp.yaw = yaw;
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const fwd = -dx * sin - dz * cos;
  const right = dx * cos - dz * sin;
  inp.mx = right / (d || 1);
  inp.mz = fwd / (d || 1);
  inp.sprint = true;
  // 앞이 비었으면 점프
  const ahead = Sim.floorAt(MAP, p.x + (dx / d) * 1.15, p.z + (dz / d) * 1.15, { blink: room.world.blink, bridges: {} });
  if (!ahead && p.grounded) inp.jump = true;
}

/* -------------------------------------------------------------------- tick */

function tickRoom(room) {
  if (room.state !== 'playing') return;
  const now = Date.now();
  room.tick++;
  room.lastActive = now;
  const w = room.world;
  room.timeLeft = Math.max(0, GAS - (now - room.startedAt) / 1000);

  // 사라지는 발판 위상
  for (const b of MAP.blinks) {
    const t = (now / 1000 + b.phase) % b.period;
    w.blink[b.id] = t < b.period * 0.55;
  }
  // 문 자동 닫힘 (공용 셔터)
  if (w.gates.gate1.open && w.gates.gate1.until && now > w.gates.gate1.until) {
    w.gates.gate1.open = false;
    w.gates.gate1.until = 0;
    room.events.push({ e: 'gate', id: 'gate1', o: 0 });
  }

  for (const p of room.players.values()) {
    if (p.state === 'down') {
      if (now >= p.respawnAt) respawn(room, p);
      continue;
    }
    if (p.state !== 'alive') continue;
    if (p.isBot) botThink(room, p, now);
    p.blocking = !!p.input.block && now >= (p.stunUntil || 0);
    const inp = {
      mx: p.input.mx,
      mz: p.input.mz,
      sprint: p.input.sprint,
      jump: p.input.jump,
      dash: p.input.dash,
      yaw: p.input.yaw,
      pitch: p.input.pitch
    };
    if (Number.isFinite(Number(inp.yaw))) p.yaw = Number(inp.yaw);
    p.pitch = Sim.clamp(Number(p.pitch) || 0, -1.2, 1.2);
    const st = ps(p);
    const gates = { gate1: w.gates.gate1.open, gate3: st.g3 > now, gate4: st.g4 > now };
    Sim.stepPlayer(p, inp, DT, MAP, { gates, blink: w.blink, now });
    p.input.jump = false;
    p.input.dash = false;

    // 체크포인트 발판
    for (let i = MAP.checkpoints.length - 1; i > p.cpIndex; i--) {
      const cp = MAP.checkpoints[i];
      if (dist2(p.x, p.z, cp.x, cp.z) < 2.2 * 2.2 && Math.abs((p.y || 0) - 0) < 1.2) {
        p.cpIndex = i;
        room.events.push({ e: 'checkpoint', id: p.id, cp: i, zone: cp.zone });
        break;
      }
    }

    // 추락
    if (p.y < -5) {
      kill(room, p, 'fall');
      continue;
    }

    // 함정 스위치 / 문 스위치 / 아이템 줍기 / 상호작용
    if (p.input.use) {
      p.input.use = false;
      let used = false;
      const g1 = MAP.gates.find((g) => g.id === 'gate1');
      if (near(p, g1.switch, 1.7)) {
        if (w.gates.gate1.open) {
          w.gates.gate1.open = false;
          w.gates.gate1.until = 0;
          room.events.push({ e: 'gate', id: 'gate1', o: 0 });
        } else {
          w.gates.gate1.open = true;
          w.gates.gate1.until = now + (g1.hold || 5) * 1000;
          room.events.push({ e: 'gate', id: 'gate1', o: 1 });
        }
        used = true;
      }
      const kp = MAP.gates.find((g) => g.id === 'gate3').keypad;
      if (near(p, kp, kp.r || 1.8)) {
        p.nearKeypad = true;
        room.events.push({ e: 'keypadShow', id: p.id });
        used = true;
      }
      // 레버 문: 열려 있으면 닫기(방해)
      const myst = ps(p);
      // 단서 읽기 (퍼즐 진행도)
      if (!used) {
        for (const c of MAP.clues) {
          if (!myst.clues[c.id] && near(p, c, 2.2)) {
            myst.clues[c.id] = true;
            room.events.push({ e: 'clue', id: c.id, by: p.id, n: Object.keys(myst.clues).length });
            used = true;
            break;
          }
        }
      }
      if (!used) {
        const crate = w.crates.find((c) => !myst.crates[c.id] && near(p, c, 1.8));
        if (crate) {
          myst.crates[crate.id] = true;
          p.fuses++;
          room.events.push({ e: 'crate', id: crate.id, by: p.id });
          used = true;
        }
      }
      if (!used && near(p, MAP.device, MAP.device.r)) {
        if (p.fuses > 0 && myst.fu < 2) {
          const take = Math.min(p.fuses, 2 - myst.fu);
          myst.fu += take;
          p.fuses -= take;
          room.events.push({ e: 'fuse', n: myst.fu, by: p.id });
          if (myst.fu >= 2) {
            myst.pw = true;
            room.events.push({ e: 'device', on: 1, by: p.id });
          }
        } else if (myst.pw && !myst.active) {
          myst.active = true;
          p.state = 'escaped';
          room.events.push({ e: 'escape', id: p.id, name: p.name });
          finishRoom(room, 'win', { id: p.id, name: p.name });
          return;
        }
        used = true;
      }
      if (!used) {
        for (const it of w.items) {
          if (!it.up || dist2(p.x, p.z, it.x, it.z) > 1.3 * 1.3) continue;
          it.up = false;
          it.respawnAt = now + ITEM_RESPAWN;
          p.inventory = { type: it.type };
          room.events.push({ e: 'pick', id: p.id, type: it.type });
          break;
        }
      }
    }

    if (p.input.item) {
      p.input.item = false;
      useItem(room, p);
    }

    if (now - (p.lastHurt || 0) > 9000 && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + 3 * DT);
  }

  // 아이템 리스폰 / 바나나
  for (const it of w.items) {
    if (!it.up && it.respawnAt && now > it.respawnAt) {
      it.up = true;
      it.respawnAt = 0;
    }
  }
  for (const b of w.bananas) {
    if (b.used) continue;
    for (const p of room.players.values()) {
      if (p.state !== 'alive') continue;
      if (dist2(p.x, p.z, b.x, b.z) > 0.9 * 0.9) continue;
      p.stunUntil = Math.max(p.stunUntil || 0, now + 1200);
      p.knock = { x: (Math.random() - 0.5) * 3, z: (Math.random() - 0.5) * 3 };
      b.used = true;
      room.events.push({ e: 'slip', id: p.id });
      break;
    }
  }

  if (room.timeLeft <= 0) finishRoom(room, 'timeout', null);
  broadcastSnapshot(room);
}

function useItem(room, p) {
  if (!p.inventory) return;
  const type = p.inventory.type;
  p.inventory = null;
  p.stats.items++;
  const now = Date.now();
  if (type === 'boost') {
    p.speedUntil = now + 5000;
    room.events.push({ e: 'boost', id: p.id });
  } else if (type === 'smoke') {
    room.events.push({ e: 'smoke', by: p.id, x: p.x, z: p.z });
  } else if (type === 'stun') {
    const fx = -Math.sin(p.yaw || 0);
    const fz = -Math.cos(p.yaw || 0);
    const tx = p.x + fx * 8;
    const tz = p.z + fz * 8;
    let hit = false;
    for (const q of room.players.values()) {
      if (q.id === p.id || q.state !== 'alive') continue;
      if (dist2(q.x, q.z, tx, tz) > 3.2 * 3.2) continue;
      q.stunUntil = Math.max(q.stunUntil || 0, now + 2200);
      hit = true;
      room.events.push({ e: 'stun', by: p.id, to: q.id });
    }
    room.events.push({ e: 'throw', by: p.id, x: tx, z: tz, hit: hit ? 1 : 0 });
  } else if (type === 'banana') {
    room.world.bananas.push({ x: p.x, z: p.z, used: false });
    room.events.push({ e: 'banana', x: p.x, z: p.z });
  }
}

function finishRoom(room, outcome, winner) {
  if (room.state !== 'playing') return;
  room.state = 'over';
  room.endedAt = Date.now();
  broadcast(room, {
    t: 'result',
    outcome,
    winner: winner || null,
    elapsed: room.endedAt - room.startedAt,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      state: p.state,
      hp: Math.max(0, Math.round(p.hp)),
      cp: p.cpIndex,
      shoves: p.stats.shoves,
      deaths: p.stats.deaths
    }))
  });
  room.events.push({ e: outcome });
  if (room.tickTimer) {
    clearInterval(room.tickTimer);
    room.tickTimer = null;
  }
}

/* ----------------------------------------------------------------- snapshot */

function broadcastSnapshot(room) {
  const w = room.world;
  const now = Date.now();
  const payload = {
    t: 's',
    k: room.tick,
    st: room.state,
    tm: Math.max(0, Math.round(room.timeLeft * 10) / 10),
    g: {
      g1: { o: w.gates.gate1.open ? 1 : 0, l: Math.max(0, Math.round((w.gates.gate1.until - now) / 100) / 10) },
      g3: { o: 0, s: 0 },
      g4: { o: 0, s: 0 }
    },
    bl: w.blink,
    it: w.items.map((it) => ({ i: it.id, t: it.type, x: it.x, z: it.z, u: it.up ? 1 : 0 })),
    bn: w.bananas.filter((b) => !b.used).map((b) => ({ x: b.x, z: b.z })),
    lvN: MAP.levers.length,
    p: Array.from(room.players.values()).map((p) => ({
      i: p.id,
      n: p.name,
      b: p.isBot ? 1 : 0,
      x: Math.round(p.x * 1000) / 1000,
      z: Math.round(p.z * 1000) / 1000,
      y: Math.round((p.y || 0) * 1000) / 1000,
      w: Math.round((p.yaw || 0) * 1000) / 1000,
      pt: Math.round((p.pitch || 0) * 1000) / 1000,
      s: p.state,
      hp: Math.max(0, Math.round(p.hp)),
      st: Math.round(p.stamina || 0),
      bk: p.blocking ? 1 : 0,
      stun: p.stunUntil > now ? 1 : 0,
      inv: p.inventory ? p.inventory.type : null,
      fs: p.fuses,
      cp: p.cpIndex,
      sp: p.speedUntil > now ? 1 : 0,
      ps: { kp: ps(p).kp ? 1 : 0, lv: ps(p).lv, g3: ps(p).g3 > now ? 1 : 0, g4: ps(p).g4 > now ? 1 : 0, fu: ps(p).fu, pw: ps(p).pw ? 1 : 0, cr: Object.keys(ps(p).crates), cl: Object.keys(ps(p).clues).length }
    })),
    cp: MAP.checkpoints.map((c, i) => ({ i, x: c.x, z: c.z, z2: c.zone })),
    dev: { x: MAP.device.x, z: MAP.device.z },
    ev: room.events,
    ch: room.chat.length ? room.chat.slice(-3) : undefined
  };
  room.events = [];
  broadcast(room, payload);
}

/* --------------------------------------------------------------------- ws */

function handleMessage(room, ws, msg) {
  if (!msg || typeof msg !== 'object') return;
  room.lastActive = Date.now();
  const p = ws.playerId ? room.players.get(ws.playerId) : null;

  if (msg.t === 'chat') {
    if (!p) return;
    const text = cleanChat(msg.text);
    if (!text) return;
    const entry = { id: p.id, n: p.name, tx: text, ts: Date.now(), q: msg.q || null };
    room.chat.push(entry);
    if (room.chat.length > 30) room.chat.shift();
    broadcast(room, { t: 'chat', m: entry });
    return;
  }
  if (!p) return;

  if (msg.t === 'in') {
    const inp = p.input;
    const stunned = (p.stunUntil || 0) > Date.now();
    inp.mx = stunned ? 0 : Math.max(-1, Math.min(1, Number(msg.mx) || 0));
    inp.mz = stunned ? 0 : Math.max(-1, Math.min(1, Number(msg.mz) || 0));
    inp.sprint = !!msg.sprint;
    if (msg.jump) inp.jump = true;
    if (msg.dash) inp.dash = true;
    if (Number.isFinite(Number(msg.yaw))) inp.yaw = Number(msg.yaw);
    if (Number.isFinite(Number(msg.pitch))) inp.pitch = Number(msg.pitch);
    p.seq = msg.seq || p.seq;
    return;
  }
  if (msg.t === 'act') {
    if (msg.k === 'shove') {
      if (p.state === 'alive') shove(room, p);
    } else if (msg.k === 'block') {
      p.input.block = !!msg.on;
    } else if (msg.k === 'use') {
      if (p.state === 'alive') p.input.use = true;
    } else if (msg.k === 'item') {
      if (p.state === 'alive') p.input.item = true;
    } else if (msg.k === 'code') {
      const w = room.world;
      if (!w) return;
      const kp = MAP.gates.find((g) => g.id === 'gate3').keypad;
      if (p.state !== 'alive' || !near(p, kp, (kp.r || 1.8) + 0.8)) return;
      const code = String(msg.code || '').replace(/[^0-9]/g, '').slice(0, 6);
      const st = ps(p);
      if (st.kp) {
        st.g3 = Date.now() + 12000;
        return;
      }
      if (Object.keys(st.clues).length < 3) {
        room.events.push({ e: 'need_clues', by: p.id, n: Object.keys(st.clues).length });
        return;
      }
      if (code === CODE) {
        st.kp = true;
        st.g3 = Date.now() + 12000;
        room.events.push({ e: 'code', ok: 1, by: p.id });
      } else {
        st.kpFails++;
        p.stunUntil = Math.max(p.stunUntil || 0, Date.now() + 800);
        room.events.push({ e: 'code', ok: 0, by: p.id });
      }
    } else if (msg.k === 'lever') {
      if (p.state !== 'alive') return;
      const lv = MAP.levers.find((l) => near(p, l, 1.8));
      if (!lv) return;
      const st = ps(p);
      if (st.g4) return;
      if (st.lv === lv.order) {
        st.lv++;
        room.events.push({ e: 'lever', n: lv.order, ok: 1, by: p.id });
        if (st.lv >= MAP.levers.length) {
          st.g4 = Date.now() + 12000;
          room.events.push({ e: 'leverDone', by: p.id });
        }
      } else {
        room.events.push({ e: 'lever', n: lv.order, ok: 0, by: p.id, safe: 1 });
      }
      return;
    }
    return;
  }
  if (msg.t === 'setbots') {
    if (room.hostId !== p.id || room.state !== 'lobby') return;
    room.botsWanted = Math.max(0, Math.min(3, Number(msg.n) || 0));
    room.autoBot = false;
    fillBots(room);
    broadcast(room, lobbyPayload(room));
    return;
  }
  if (msg.t === 'start') {
    if (room.hostId !== p.id) return;
    fillBots(room);
    startGame(room);
    return;
  }
  if (msg.t === 'again') {
    if (room.hostId !== p.id || room.state === 'playing') return;
    room.state = 'lobby';
    room.world = null;
    for (const x of room.players.values()) {
      x.botIdx = 0;
      x.fuses = 0;
      x.inventory = null;
    }
    broadcast(room, lobbyPayload(room));
    return;
  }
  if (msg.t === 'ping') {
    try {
      ws.send(JSON.stringify({ t: 'pong', ts: Date.now() }));
    } catch (e) {
      /* ignore */
    }
  }
}

function attach(server) {
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch (e) {
      pathname = '';
    }
    if (pathname !== '/ws/escape') return;
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.room = null;
    ws.playerId = null;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    try {
      ws.send(JSON.stringify({ t: 'hello', now: Date.now(), map: { title: MAP.title, zones: MAP.zones } }));
    } catch (e) {
      /* ignore */
    }

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch (e) {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.t === 'create') {
        if (ws.room) return;
        const room = createRoom();
        const p = makePlayer({ name: msg.name });
        room.players.set(p.id, p);
        room.hostId = p.id;
        ws.room = room;
        ws.playerId = p.id;
        room.sockets.set(p.id, ws);
        ws.send(JSON.stringify(lobbyPayload(room)));
        ws.send(JSON.stringify({ t: 'joined', id: p.id, code: room.code }));
        return;
      }
      if (msg.t === 'join') {
        if (ws.room) return;
        const code = String(msg.code || '').replace(/[^0-9]/g, '').slice(0, 4);
        const room = rooms.get(code);
        if (!room) return ws.send(JSON.stringify({ t: 'error', code: 'no_room', msg: '그 코드의 방이 없어' }));
        if (room.state !== 'lobby') return ws.send(JSON.stringify({ t: 'error', code: 'started', msg: '이미 시작한 방이야' }));
        if (room.players.size >= MAX_PLAYERS) return ws.send(JSON.stringify({ t: 'error', code: 'full', msg: '방이 꽉 찼어 (4명)' }));
        const p = makePlayer({ name: msg.name });
        room.players.set(p.id, p);
        ws.room = room;
        ws.playerId = p.id;
        room.sockets.set(p.id, ws);
        broadcast(room, lobbyPayload(room));
        ws.send(JSON.stringify({ t: 'joined', id: p.id, code: room.code }));
        return;
      }

      const room = ws.room;
      if (!room) return ws.send(JSON.stringify({ t: 'error', code: 'no_room', msg: '먼저 방을 만들거나 입장해줘' }));
      handleMessage(room, ws, msg);
    });

    ws.on('close', () => {
      const room = ws.room;
      if (!room) return;
      const p = room.players.get(ws.playerId);
      room.sockets.delete(ws.playerId);
      if (p && !p.isBot) {
        room.players.delete(p.id);
        if (room.hostId === p.id) {
          const next = Array.from(room.players.values()).find((x) => !x.isBot);
          room.hostId = next ? next.id : null;
        }
        broadcast(room, lobbyPayload(room));
      }
      if (room.players.size === 0) {
        setTimeout(() => {
          const r = rooms.get(room.code);
          if (r && r.players.size === 0) destroyRoom(r);
        }, 5000);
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

  const hb = setInterval(() => {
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
  hb.unref();

  const janitor = setInterval(() => {
    const now = Date.now();
    for (const room of Array.from(rooms.values())) {
      if ((now - room.lastActive > 90000 && (room.players.size === 0 || room.state !== 'playing')) || now - room.createdAt > 2 * 60 * 60 * 1000) {
        destroyRoom(room);
      }
    }
  }, 20000);
  janitor.unref();

  return wss;
}

function handleHttp(req, res, pathname) {
  if (pathname === '/api/escape/rooms' && req.method === 'GET') {
    const list = Array.from(rooms.values()).map((r) => ({ code: r.code, state: r.state, players: r.players.size, bots: r.botsWanted, max: MAX_PLAYERS }));
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, rooms: list, title: MAP.title }));
  }
  if (pathname === '/api/escape/map' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(MAP));
  }
  res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  return res.end(JSON.stringify({ ok: false, error: 'not found' }));
}

module.exports = {
  attach,
  handleHttp,
  rooms,
  MAP,
  CODE,
  _test: { rooms, createRoom, startGame, makePlayer, tickRoom, finishRoom, shove, useItem, MakeWorld: makeWorld }
};
