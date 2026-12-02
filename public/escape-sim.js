'use strict';

/* =============================================================================
   「탈출구는 단 하나」 공용 시뮬레이션 (서버·클라이언트 동일 코드)
   ============================================================================= */

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EscapeSim = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const CFG = {
    tickHz: 20,
    radius: 0.36,
    eye: 1.62,
    walk: 3.5,
    sprint: 6.0,
    accel: 26,
    friction: 13,
    jump: 5.7,
    gravity: 16.5,
    dashSpeed: 10.5,
    dashTime: 0.22,
    dashCost: 26,
    staminaMax: 100,
    staminaRegen: 14,
    staminaDrain: 20,
    gasTime: 300,
    shoveRange: 2.0,
    shoveArc: 0.7,
    shovePower: 7.6,
    interRange: 1.9
  };

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const dist2 = (ax, az, bx, bz) => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);

  function rectHit(x, z, r, b) {
    const cx = clamp(x, b.x1, b.x2);
    const cz = clamp(z, b.z1, b.z2);
    return (x - cx) * (x - cx) + (z - cz) * (z - cz) < r * r;
  }

  function insideRect(x, z, b) {
    return x >= b.x1 && x <= b.x2 && z >= b.z1 && z <= b.z2;
  }

  function solids(map, opts) {
    const out = [];
    for (const w of map.walls || []) out.push(w);
    for (const g of map.gates || []) {
      const st = (opts && opts.gates) || {};
      if (!st[g.id]) out.push(g);
    }
    for (const p of map.props || []) if (p.solid) out.push(p);
    return out;
  }

  /** 바닥 판정. platforms(계단) > blinks(사라지는 발판) > pits(다리) 순서 */
  function floorAt(map, x, z, opts) {
    if (x < map.bounds.minX || x > map.bounds.maxX || z < map.bounds.minZ || z > map.bounds.maxZ) return null;
    let best = null;
    for (const pl of map.platforms || []) {
      if (x >= pl.x1 && x <= pl.x2 && z >= pl.z1 && z <= pl.z2) {
        if (!best || pl.y > best.y) best = { y: pl.y || 0, platform: pl.id };
      }
    }
    if (best) return best;
    const blinkOn = (opts && opts.blink) || null;
    for (const b of map.blinks || []) {
      if (x >= b.x1 && x <= b.x2 && z >= b.z1 && z <= b.z2) {
        if (!blinkOn || blinkOn[b.id]) return { y: b.y || 0, blink: b.id };
      }
    }
    const bridges = (opts && opts.bridges) || {};
    for (const pit of map.pits || []) {
      if (!insideRect(x, z, pit)) continue;
      for (const br of pit.bridges || []) {
        if (!insideRect(x, z, br)) continue;
        if (br.extends && !bridges[pit.id] && !bridges[br.id]) return null;
        for (const h of br.holes || []) if (x >= h.x1 && x <= h.x2) return null;
        return { y: 0, bridge: br.id || pit.id };
      }
      return null;
    }
    return { y: 0 };
  }

  function moveWithCollision(map, px, pz, dx, dz, r, opts) {
    const boxes = solids(map, opts);
    let x = px + dx;
    let z = pz;
    for (const b of boxes) if (rectHit(x, z, r, b)) x = px;
    z = pz + dz;
    for (const b of boxes) if (rectHit(x, z, r, b)) z = pz;
    const bd = map.bounds;
    x = clamp(x, bd.minX + r, bd.maxX - r);
    z = clamp(z, bd.minZ + r, bd.maxZ - r);
    return { x, z };
  }

  function stepPlayer(p, input, dt, map, opts) {
    const o = opts || {};
    if (p.state && p.state !== 'alive') {
      p.vx = 0;
      p.vz = 0;
      return p;
    }
    let mx = Number(input.mx) || 0;
    let mz = Number(input.mz) || 0;
    const l = Math.hypot(mx, mz);
    if (l > 1) {
      mx /= l;
      mz /= l;
    }
    const yaw = Number(input.yaw);
    if (Number.isFinite(yaw)) p.yaw = yaw;
    p.pitch = clamp(Number(input.pitch) || 0, -1.2, 1.2);
    const stunned = (p.stunUntil || 0) > (o.now || 0);
    const wantSprint = !!input.sprint && !stunned && Math.hypot(mx, mz) > 0.1;
    const sprinting = wantSprint && (p.stamina == null ? CFG.staminaMax : p.stamina) > 1;
    const buff = (p.speedUntil || 0) > (o.now || 0) ? 1.55 : 1;
    const speed = (sprinting ? CFG.sprint : CFG.walk) * buff * (stunned ? 0.1 : 1) * (p.blocking ? 0.6 : 1);

    if (input.dash && !stunned && (p.dashCd || 0) <= 0 && (p.stamina || 0) >= CFG.dashCost) {
      const vl = Math.hypot(p.vx || 0, p.vz || 0);
      const dx = vl > 0.6 ? p.vx / vl : -Math.sin(p.yaw || 0);
      const dz = vl > 0.6 ? p.vz / vl : -Math.cos(p.yaw || 0);
      p.dashVx = dx * CFG.dashSpeed;
      p.dashVz = dz * CFG.dashSpeed;
      p.dashLeft = CFG.dashTime;
      p.dashCd = 1.0;
      p.stamina = Math.max(0, (p.stamina || 0) - CFG.dashCost);
    }
    p.dashCd = Math.max(0, (p.dashCd || 0) - dt);

    const sin = Math.sin(p.yaw || 0);
    const cos = Math.cos(p.yaw || 0);
    let wx = mx * cos - mz * sin;
    let wz = -mx * sin - mz * cos;
    const wl = Math.hypot(wx, wz);
    if (wl > 0.001) {
      wx /= wl;
      wz /= wl;
    }
    const tvx = wl > 0.001 ? wx * speed : 0;
    const tvz = wl > 0.001 ? wz * speed : 0;
    const a = Math.min(1, (wl > 0.001 ? CFG.accel : CFG.friction) * dt);
    p.vx = (p.vx || 0) + (tvx - (p.vx || 0)) * a;
    p.vz = (p.vz || 0) + (tvz - (p.vz || 0)) * a;
    let vx = p.vx;
    let vz = p.vz;
    if ((p.dashLeft || 0) > 0) {
      p.dashLeft -= dt;
      vx = p.dashVx;
      vz = p.dashVz;
    }
    // 넉백 속도
    if (p.knock) {
      vx += p.knock.x;
      vz += p.knock.z;
      p.knock.x *= 0.86;
      p.knock.z *= 0.86;
      if (Math.hypot(p.knock.x, p.knock.z) < 0.2) p.knock = null;
    }
    p.sprinting = sprinting;
    const px = p.x;
    const pz = p.z;
    const moved = moveWithCollision(map, px, pz, vx * dt, vz * dt, CFG.radius, { gates: o.gates });
    p.x = moved.x;
    p.z = moved.z;
    if (Math.abs(p.x - (px + vx * dt)) > 0.001) p.vx *= 0.2;
    if (Math.abs(p.z - (pz + vz * dt)) > 0.001) p.vz *= 0.2;

    const floor = floorAt(map, p.x, p.z, { bridges: o.bridges, blink: o.blink });
    p.y = p.y || 0;
    p.vy = p.vy || 0;
    const groundY = floor ? floor.y : null;
    if (input.jump && p.grounded && groundY != null && Math.abs(p.y - groundY) < 0.2 && !stunned) {
      p.vy = CFG.jump;
      p.grounded = false;
    }
    p.vy -= CFG.gravity * dt;
    p.y += p.vy * dt;
    if (groundY != null) {
      if (p.y <= groundY || (p.grounded && p.vy <= 0 && groundY - p.y <= 0.62)) {
        p.y = groundY;
        p.vy = 0;
        p.grounded = true;
      } else p.grounded = false;
    } else {
      p.grounded = false;
    }

    if (sprinting) p.stamina = Math.max(0, (p.stamina == null ? CFG.staminaMax : p.stamina) - CFG.staminaDrain * dt);
    else p.stamina = Math.min(CFG.staminaMax, (p.stamina || 0) + CFG.staminaRegen * dt);
    p.walked = (p.walked || 0) + Math.hypot(p.x - px, p.z - pz);
    return p;
  }

  function stepFall(ent, dt, map, opts) {
    ent.y = ent.y || 0;
    ent.vy = (ent.vy || 0) - CFG.gravity * dt;
    ent.y += ent.vy * dt;
    const f = floorAt(map, ent.x, ent.z, opts);
    if (f) {
      if (ent.y <= f.y) {
        ent.y = f.y;
        ent.vy = 0;
        ent.grounded = true;
      } else ent.grounded = false;
    } else ent.grounded = false;
  }

  function buildGrid(map, cell) {
    const c = cell || 0.5;
    const b = map.bounds;
    const w = Math.ceil((b.maxX - b.minX) / c);
    const h = Math.ceil((b.maxZ - b.minZ) / c);
    const solid = new Uint8Array(w * h);
    const floor = new Uint8Array(w * h);
    const walls = (map.walls || []).concat((map.props || []).filter((p) => p.solid));
    for (let iz = 0; iz < h; iz++) {
      for (let ix = 0; ix < w; ix++) {
        const x = b.minX + (ix + 0.5) * c;
        const z = b.minZ + (iz + 0.5) * c;
        let s = 0;
        for (const r of walls) {
          if (x > r.x1 - 0.15 && x < r.x2 + 0.15 && z > r.z1 - 0.15 && z < r.z2 + 0.15) {
            s = 1;
            break;
          }
        }
        solid[iz * w + ix] = s;
        floor[iz * w + ix] = floorAt(map, x, z, { bridges: { pitA: true } }) ? 1 : 0;      }
    }
    return { cell: c, w, h, solid, floor, minX: b.minX, minZ: b.minZ };
  }

  function cellOf(grid, x, z) {
    return {
      ix: clamp(Math.floor((x - grid.minX) / grid.cell), 0, grid.w - 1),
      iz: clamp(Math.floor((z - grid.minZ) / grid.cell), 0, grid.h - 1)
    };
  }

  function findPath(grid, sx, sz, tx, tz, maxNodes) {
    const start = cellOf(grid, sx, sz);
    const goal = cellOf(grid, tx, tz);
    const si = start.iz * grid.w + start.ix;
    const gi = goal.iz * grid.w + goal.ix;
    if (si === gi) return [{ x: tx, z: tz }];
    const prev = new Int32Array(grid.w * grid.h).fill(-1);
    const seen = new Uint8Array(grid.w * grid.h);
    const q = new Int32Array(grid.w * grid.h);
    let qh = 0;
    let qt = 0;
    q[qt++] = si;
    seen[si] = 1;
    const dirs = [1, -1, grid.w, -grid.w, grid.w + 1, grid.w - 1, -grid.w + 1, -grid.w - 1];
    let found = false;
    let visited = 0;
    const limit = maxNodes || 9000;
    while (qh < qt && visited < limit) {
      const cur = q[qh++];
      visited++;
      if (cur === gi) {
        found = true;
        break;
      }
      const cx = cur % grid.w;
      const cz = Math.floor(cur / grid.w);
      for (let d = 0; d < dirs.length; d++) {
        const n = cur + dirs[d];
        if (n < 0 || n >= grid.w * grid.h || seen[n]) continue;
        const nx = n % grid.w;
        const nz = Math.floor(n / grid.w);
        if (Math.abs(nx - cx) > 1 || Math.abs(nz - cz) > 1) continue;
        if (grid.solid[n]) continue;
        if (d >= 4 && (grid.solid[cz * grid.w + nx] || grid.solid[nz * grid.w + cx])) continue;
        seen[n] = 1;
        prev[n] = cur;
        q[qt++] = n;
      }
    }
    if (!found) return null;
    const cells = [];
    let cur = gi;
    while (cur !== si && cur >= 0) {
      cells.push(cur);
      cur = prev[cur];
    }
    cells.reverse();
    return cells.map((idx) => ({
      x: grid.minX + ((idx % grid.w) + 0.5) * grid.cell,
      z: grid.minZ + (Math.floor(idx / grid.w) + 0.5) * grid.cell
    }));
  }

  function steerTo(ent, tx, tz, speed, dt, map, opts) {
    const dx = tx - ent.x;
    const dz = tz - ent.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) return d;
    const step = Math.min(d, speed * dt);
    const moved = moveWithCollision(map, ent.x, ent.z, (dx / d) * step, (dz / d) * step, ent.r || CFG.radius, opts);
    ent.x = moved.x;
    ent.z = moved.z;
    ent.yaw = Math.atan2(-dx, -dz);
    return d;
  }

  return {
    CFG,
    clamp,
    dist2,
    rectHit,
    insideRect,
    floorAt,
    moveWithCollision,
    stepPlayer,
    stepFall,
    buildGrid,
    cellOf,
    findPath,
    steerTo
  };
});
