'use strict';

/* =============================================================================
   「탈출구는 단 하나」 5구간 방탈출 맵 → public/escape-map.json
   1 함정 복도+셔터 → 2 외나무다리 → 3 단서·키패드 → 4 순서 레버 → 5 퓨즈·탈출 장치
   실행: node tools/build-map.js
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const Sim = require('../public/escape-sim.js');

const walls = [];
const W = (x1, z1, x2, z2, mat) => walls.push({ x1, z1, x2, z2, h: 4.2, mat: mat || 'concrete' });

/* 1구간: 함정 복도 + 셔터 */
W(-6, -7, 20.6, -6.4);
W(-6, 6.4, 20.6, 7);
W(-6, -7, -5.4, 7);
W(20, -6.4, 20.6, -2);
W(20, 2, 20.6, 6.4);

/* 2구간: 외나무다리 (pit 24..46) */
W(20.6, -7, 46.6, -6.4);
W(20.6, 6.4, 46.6, 7);
W(20.6, -2.4, 24, -1.8);
W(20.6, 1.8, 24, 2.4);
W(46, -2.4, 46.6, -1.8);
W(46, 1.8, 46.6, 2.4);

/* 3구간: 단서실 + 키패드 문 */
W(46.6, -8, 70.6, -7.4);
W(46.6, 7.4, 70.6, 8);
W(46.6, -8, 47.2, -2.4);
W(46.6, 2.4, 47.2, 8);
W(70, -7.4, 70.6, -2);
W(70, 2, 70.6, 7.4);
// 단서 오브젝트 뒤 벽
W(52, -4.6, 55.4, -4.2, 'glass');
W(60, -4.6, 63.4, -4.2, 'glass');
W(52, 4.6, 55.4, 5, 'glass');
W(60, 4.6, 63.4, 5, 'glass');

/* 4구간: 순서 레버실 */
W(70.6, -6.4, 92.6, -5.8);
W(70.6, 5.8, 92.6, 6.4);
W(92, -5.8, 92.6, -2);
W(92, 2, 92.6, 5.8);
// 레버 칸막이
W(78, -5.8, 78.6, -2.2, 'glass');
W(78, 2.2, 78.6, 5.8, 'glass');
W(85, -5.8, 85.6, -2.2, 'glass');
W(85, 2.2, 85.6, 5.8, 'glass');

/* 5구간: 오르막 + 퓨즈 + 탈출 장치 */
W(92.6, -6.4, 112.6, -5.8);
W(92.6, 5.8, 112.6, 6.4);
W(112, -5.8, 112.6, 5.8);

const stairs = [
  { id: 's1', x1: 96, z1: -5.8, x2: 97.6, z2: 5.8, y: 0.6 },
  { id: 's2', x1: 97.8, z1: -5.8, x2: 99.4, z2: 5.8, y: 1.2 },
  { id: 's3', x1: 99.6, z1: -5.8, x2: 101.2, z2: 5.8, y: 1.8 },
  { id: 's4', x1: 101.4, z1: -5.8, x2: 103, z2: 5.8, y: 2.4 },
  { id: 's5', x1: 103.2, z1: -5.8, x2: 104.8, z2: 5.8, y: 3.0 },
  { id: 'top', x1: 105, z1: -5.8, x2: 112, z2: 5.8, y: 3.0 }
];

const map = {
  version: 3,
  title: 'A-12 · 탈출구는 단 하나',
  ceiling: 4.2,
  bounds: { minX: -6, maxX: 112.6, minZ: -9, maxZ: 9 },
  spawn: { x: 0.5, z: -0.8, yaw: -Math.PI / 2 },
  spawn2: { x: 0.5, z: 1.4 },
  checkpoints: [
    { x: 0.5, z: 0, zone: 1 },
    { x: 21.2, z: 0, zone: 2 },
    { x: 48.2, z: 0, zone: 3 },
    { x: 71.4, z: 0, zone: 4 },
    { x: 93.4, z: 0, zone: 5 }
  ],
  zones: [
    { id: 1, name: '1구간 · 함정 복도', fromX: -6, toX: 20.6, objective: '셔터 스위치를 눌러 문을 열고 달려라' },
    { id: 2, name: '2구간 · 외나무다리', fromX: 20.6, toX: 46.6, objective: '좁은 다리를 건너라 — 밀치면 떨어진다' },
    { id: 3, name: '3구간 · 단서와 키패드', fromX: 46.6, toX: 70.6, objective: '벽·모니터의 단서로 4자리 비밀번호를 찾아 문에 입력하라' },
    { id: 4, name: '4구간 · 순서 레버', fromX: 70.6, toX: 92.6, objective: '힌트의 순서대로 레버를 당겨라 — 틀리면 처음부터' },
    { id: 5, name: '5구간 · 퓨즈와 탈출', fromX: 92.6, toX: 112.6, objective: '상자에서 퓨즈 2개를 찾아 탈출 장치를 가동하라' }
  ],
  walls,
  gates: [
    { id: 'gate1', x1: 20, z1: -2, x2: 20.6, z2: 2, label: '셔터 A', switch: { x: 17.6, z: 2.6 }, hold: 5.0 },
    { id: 'gate3', x1: 70, z1: -2, x2: 70.6, z2: 2, label: '키패드 문', keypad: { x: 68.6, z: 1.0, r: 1.8 } },
    { id: 'gate4', x1: 92, z1: -2, x2: 92.6, z2: 2, label: '레버 문', locked: true }
  ],
  platforms: stairs,
  pits: [
    {
      id: 'pitA',
      x1: 24, z1: -7, x2: 46, z2: 7,
      bridges: [
        { id: 'beamA', x1: 24, x2: 46, z1: -4.7, z2: -3.3, holes: [{ x1: 30, x2: 31.6 }] },
        { id: 'beamB', x1: 24, x2: 46, z1: -0.7, z2: 0.7, holes: [{ x1: 35, x2: 36.6 }] },
        { id: 'beamC', x1: 24, x2: 46, z1: 3.3, z2: 4.7, holes: [{ x1: 40, x2: 41.6 }] }
      ]
    }
  ],
  blinks: [
    { id: 'bl1', x1: 35, z1: -0.7, x2: 36.6, z2: 0.7, y: 0, period: 3.6, phase: 0 },
    { id: 'bl2', x1: 40, z1: 3.3, x2: 41.6, z2: 4.7, y: 0, period: 3.6, phase: 0.9 },
    { id: 'bl3', x1: 30, z1: -4.7, x2: 31.6, z2: -3.3, y: 0, period: 4.2, phase: 1.8 }
  ],
  clues: [
    { id: 'c1', x: 53.6, z: -3.4, kind: 'memo', text: '메모: 첫째 자리는 7' },
    { id: 'c2', x: 61.6, z: -3.4, kind: 'monitor', text: '모니터: 둘째·셋째 = 3 9' },
    { id: 'c3', x: 53.6, z: 3.4, kind: 'statue', text: '조형물: 마지막 자리는 2' },
    { id: 'c4', x: 61.6, z: 3.4, kind: 'poster', text: '낙서: 순서는 ■ → ▲ → ★ → ●' }
  ],
  levers: [
    { id: 'lv0', x: 75.2, z: -4.2, sym: '■', order: 0 },
    { id: 'lv1', x: 82.2, z: 4.2, sym: '▲', order: 1 },
    { id: 'lv2', x: 88.4, z: -4.2, sym: '★', order: 2 },
    { id: 'lv3', x: 82.2, z: -4.2, sym: '●', order: 3 }
  ],
  hazards: [],
  spinners: [],
  crates: [
    { id: 'crate1', x: 106.6, z: -3.2, fuse: 'fuse1' },
    { id: 'crate2', x: 106.6, z: 3.2, fuse: 'fuse2' }
  ],
  safeZones: [
    { x1: 46.6, x2: 70.6, z1: -9, z2: 9, label: '단서실' },
    { x1: 70.6, x2: 92.6, z1: -9, z2: 9, label: '레버실' },
    { x1: 104.8, x2: 112.6, z1: -9, z2: 9, label: '탈출 장치실' }
  ],
  device: { x: 108.5, z: 0, r: 2.0, y: 3.0 },
  items: [
    { id: 'i1', type: 'stun', x: 4.2, z: -4.2 },
    { id: 'i2', type: 'boost', x: 11.6, z: 4.6 },
    { id: 'i3', type: 'banana', x: 21.6, z: 0.6 },
    { id: 'i4', type: 'smoke', x: 49.4, z: -1.2 },
    { id: 'i5', type: 'stun', x: 57.4, z: -6.2 },
    { id: 'i6', type: 'boost', x: 66.4, z: 6.2 },
    { id: 'i7', type: 'smoke', x: 74.4, z: 1.4 },
    { id: 'i8', type: 'banana', x: 80.4, z: -1.6 },
    { id: 'i9', type: 'stun', x: 90.4, z: 1.2 },
    { id: 'i10', type: 'boost', x: 97.6, z: 0.4 }
  ],
  props: [
    { type: 'pillar', x: 2.5, z: -5.4, w: 1, d: 1, h: 4.2, solid: true },
    { type: 'pillar', x: 2.5, z: 5.4, w: 1, d: 1, h: 4.2, solid: true },
    { type: 'crate', x: 56.4, z: 1.2, w: 1.2, d: 1.2, h: 1.0, solid: true },
    { type: 'crate', x: 64.4, z: -1.2, w: 1.2, d: 1.2, h: 1.0, solid: true },
    { type: 'barrel', x: 49.6, z: 1.8, w: 0.8, d: 0.8, h: 1.1, solid: true },
    { type: 'barrel', x: 73.4, z: -1.6, w: 0.8, d: 0.8, h: 1.1, solid: true },
    { type: 'pipe', x: 47.6, z: 6.2, w: 0.3, d: 0.3, h: 4.0 },
    { type: 'pipe', x: 19.2, z: -6.2, w: 0.3, d: 0.3, h: 4.0 }
  ],
  lights: [
    { x: 4, z: -6.4, type: 'red' }, { x: 12, z: 6.4, type: 'white' },
    { x: 22, z: 0, type: 'red' }, { x: 36, z: 0, type: 'red' },
    { x: 50, z: 0, type: 'white' }, { x: 57, z: -7.4, type: 'yellow' },
    { x: 64, z: 7.4, type: 'yellow' }, { x: 68.6, z: 1.6, type: 'white' },
    { x: 74, z: 0, type: 'red' }, { x: 82, z: 0, type: 'red' },
    { x: 90, z: 0, type: 'red' }, { x: 100, z: 0, type: 'white' },
    { x: 108, z: 0, type: 'cyan' }
  ],
  botRoute: [
    { x: 6.4, z: -4.6 },
    { x: 17.6, z: 2.3, act: 'gate1' },
    { x: 21.6, z: 0 },
    { x: 29, z: 0 },
    { x: 30.8, z: 0 },
    { x: 33.5, z: 0 },
    { x: 35.8, z: 0 },
    { x: 38.5, z: 0 },
    { x: 44.5, z: 0 },
    { x: 47.4, z: 0 },
    { x: 53.6, z: -3.4, act: 'read' },
    { x: 61.6, z: -3.4, act: 'read' },
    { x: 53.6, z: 3.4, act: 'read' },
    { x: 61.6, z: 3.4, act: 'read' },
    { x: 68.6, z: 1.0, act: 'keypad' },
    { x: 72, z: 0 },
    { x: 75.2, z: -4.2, act: 'lever0' },
    { x: 82.2, z: 4.2, act: 'lever1' },
    { x: 88.4, z: -4.2, act: 'lever2' },
    { x: 82.2, z: -4.2, act: 'lever3' },
    { x: 94.4, z: 0 },
    { x: 106.6, z: -3.2, act: 'crate' },
    { x: 106.6, z: 3.2, act: 'crate' },
    { x: 104, z: 0 },
    { x: 108.5, z: 0, act: 'device' }
  ],
  ambient: { sky: '#05070a', fog: '#05070a' }
};

for (const p of map.props) {
  if (p.w) {
    p.x1 = p.x - p.w / 2;
    p.x2 = p.x + p.w / 2;
    p.z1 = p.z - p.d / 2;
    p.z2 = p.z + p.d / 2;
  }
}

fs.writeFileSync(path.join(__dirname, '..', 'public', 'escape-map.json'), JSON.stringify(map, null, 2));

const grid = Sim.buildGrid(map, 0.4);
const reach = (a, b) => Sim.findPath(grid, a.x, a.z, b.x, b.z, 60000);
const checks = [
  ['스폰 → 셔터 스위치', map.spawn, map.gates[0].switch],
  ['다리 건너', { x: 25, z: 0 }, { x: 45.5, z: 0 }],
  ['단서실 입구', { x: 47.4, z: 0 }, { x: 50, z: 0 }],
  ['키패드', { x: 50, z: 0 }, map.gates[1].keypad],
  ['레버실', { x: 71.4, z: 0 }, { x: 90, z: 0 }],
  ['퓨즈 상자 1', { x: 93.4, z: 0 }, map.crates[0]],
  ['탈출 장치', { x: 93.4, z: 0 }, map.device]
];
let bad = 0;
for (const [name, a, b] of checks) {
  const p = reach(a, b);
  console.log((p ? '✓' : '✗') + ' ' + name + (p ? ' (' + p.length + '칸)' : ' — 길 없음'));
  if (!p) bad++;
}
if (bad) {
  console.error('맵 검증 실패 ' + bad);
  process.exit(1);
}
console.log('맵 저장 완료 · 구간 ' + map.zones.length + ' · 단서 ' + map.clues.length + ' · 레버 ' + map.levers.length);
