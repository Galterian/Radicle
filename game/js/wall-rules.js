// Wall rulings (user 2026-12-14, after the phone game Village-1214 where hired builders' Barricades closed the way to
// Thornveil):
//   1. nothing blocks the way to a village — no Barricade / tower / building wall on a village's road;
//   2. every wall has 60 Matter: it falls to a stat buy of 60 Matter (like a fortress), with NO Matter bonus;
//   3. anyone may stat-buy any wall, whoever built it;
//   4. breaking a village's wall counts as attacking that village (`vwall:` edit, as a ram's break).
// Pure, seed + edits only: the resolver (peer.mjs) and the browser card (main.js) both read it.
import { labyrinthWallAt } from './features.js';
import { villageHexAt, villagesNear } from './villages.js';

export const WALL_STAT = 'matter';
export const WALL_VALUE = 60;
// A walled village's road: from its gate straight out along the gate's axis, VILLAGE_ROAD_LEN hexes, 3 hexes wide.
export const VILLAGE_ROAD_LEN = 30;

const _roads = new Map();   // village id → Set('q,r')
function roadOf(v) {
  let s = _roads.get(v.id);
  if (s) return s;
  s = new Set();
  const w = v.wall, R = w?.radius;
  if (w?.gate && R > 0) {
    const dq = (w.gate.q - v.q) / R, dr = (w.gate.r - v.r) / R;   // a unit axis step (the gate sits on an axis)
    if (Number.isInteger(dq) && Number.isInteger(dr)) {
      for (let k = 1; k <= VILLAGE_ROAD_LEN; k++) {
        const q = w.gate.q + dq * k, r = w.gate.r + dr * k;
        s.add(`${q},${r}`);
        for (const [a, b] of [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]) s.add(`${q + a},${r + b}`);
      }
      s.delete(`${w.gate.q},${w.gate.r}`);
    }
  }
  if (_roads.size > 512) _roads.clear();
  _roads.set(v.id, s);
  return s;
}
const _near = new Map();   // seed:chunk → villages whose road may reach the chunk
function villagesFor(seed, q, r) {
  const cq = Math.floor(q / 16), cr = Math.floor(r / 16), k = `${seed}:${cq},${cr}`;
  let l = _near.get(k);
  if (!l) {
    l = villagesNear(seed, cq * 16 + 8, cr * 16 + 8, VILLAGE_ROAD_LEN + 40).filter(v => v.wall?.gate);
    if (_near.size > 256) _near.clear();
    _near.set(k, l);
  }
  return l;
}
// The village whose gate is within d hexes of (q, r), else null — its entrance (user 2026-12-31: building fields must
// "not block the entrance of the village"; the road above leaves the gate hex itself out)
export function villageGateNear(seed, q, r, d = 2) {
  for (const v of villagesFor(seed, q, r)) {
    const g = v.wall.gate, dq = q - g.q, dr = r - g.r;
    if ((Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2 <= d) return v;
  }
  return null;
}
// The village whose road (q, r) lies on, else null — no wall / tower may rise there (ruling 1).
export function villageRoadAt(seed, q, r) {
  const key = `${q},${r}`;
  for (const v of villagesFor(seed, q, r)) if (roadOf(v).has(key)) return v;
  return null;
}

// The wall standing on (q, r) as a stat-buy target (rulings 2 + 3), else null:
// { id: 'wall:q,r', q, r, stat, value, source, wall: 'feature' | 'building', village?, bwall? }.
// A feature wall: a Barricade / mason wall (a `made:` wall), a village's wall ring, a labyrinth wall — not a ~v5
// landmark (ruins); a village tower too (`tower: true`, 2026-12-29 — its HP from hits stands beside it). A building wall: `bwalls` = buildingWalls(edits).
export function wallTargetAt(seed, q, r, bwalls = null) {
  const f = labyrinthWallAt(seed, q, r);
  if (f && !f.landmark) {
    const vh = villageHexAt(seed, q, r);
    // a village tower (user 2026-12-29: "a separate building, so I may attack it like a wall with matter 60"): the same
    // stat buy; its HP from hits / siege shots / rams stays too — whichever brings it down first (the breaker's
    // `moved:q,r` vacated edit is what towerState reads as fallen either way)
    if (vh?.tower) return { id: `wall:${q},${r}`, q, r, stat: WALL_STAT, value: WALL_VALUE, source: `${vh.village?.team || 'village'} tower`, wall: 'feature', tower: true, ...(vh.village ? { village: vh.village.id } : {}) };
    const village = vh?.wall ? vh.village : null;
    return { id: `wall:${q},${r}`, q, r, stat: WALL_STAT, value: WALL_VALUE, source: village ? `${village.team || 'village'} wall` : f.label || 'wall', wall: 'feature', ...(village ? { village: village.id } : {}) };
  }
  const bw = (bwalls || []).find(w => w.q === q && w.r === r);
  return bw ? { id: `wall:${q},${r}`, q, r, stat: WALL_STAT, value: WALL_VALUE, source: bw.label || 'wall', wall: 'building', bwall: bw.id } : null;
}
