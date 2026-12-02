// Building walls (user ruling 2026-12-01, memory project_building_walls). Pure, shared by peer.mjs (resolver, the
// stander's turn end, bots) and the browser (renderer obstacle pass, object card).
//
// A `walls` building (js/building-bonus.js power { kind: 'walls' }) raises its wall on the radius-5 ring round it
// (wallRing: 30 hexes, a fixed start per building). Each turn-end a character stands on the building, the next arc
// rises: the first WALL_ARC missing hexes of the ring in build order (skipping hexes walled already, held by a unit
// or not buildable). A wall hex lasts UNTIL DESTROYED — the obstacle wear-down (WALL_HP hp, Earth; an enemy of its
// raiser moving / aiming into it takes round(Matter/10) off) — and is impassable for everyone, its raiser included.
// Once no buildable hex of the ring is missing the ring is complete: the completion is recorded with its turn and
// the building does nothing (it says it is already built) until WALL_REBUILD_TURNS turns later; from then standing
// there fills the missing (destroyed) hexes again, an arc a turn, until it is complete again (a new completion).
//
// Dimension state, not the raiser's (it survives the raiser dying or leaving): world edits (js/world-ledger.js)
//   `bwall:<bq>,<br>:<slot>:<turn>` { q, r, bq, br, slot, hp, elem, wall, label, owner, side, turn, at } — the raiser's
//                                    (an Awake that moves it re-records the same id with the new q, r and a later at)
//   `bwhit:<wall id>#<action>:<hitter>` { d, at } — the hitter's; hp = WALL_HP − Σ d
//   `<wall id>` { gone: true }        — the hitter whose hit took the last hp (a gone edit beats a standing one)
//   `bwdone:<bq>,<br>` { turn, at }   — the stander who completed the ring (the latest `at` wins)

export const WALL_HP = 6;
export const WALL_ELEM = 'elem_earth';
export const WALL_ARC = 5;
export const WALL_REBUILD_TURNS = 50;

export const wallId = (bq, br, slot, turn) => `bwall:${bq},${br}:${slot}:${turn}`;
export const wallDoneId = (bq, br) => `bwdone:${bq},${br}`;
export const wallHitId = (id, action, who) => `bwhit:${id}#${action}:${who}`;

// id → edit, a gone edit beating a standing one, then the latest `at` (peer.mjs worldLens's rule). A Map passes through.
export function wallEdits(edits) {
  if (edits instanceof Map) return edits;
  const m = new Map();
  for (const e of edits || []) {
    if (!e || typeof e.id !== 'string') continue;
    const cur = m.get(e.id);
    if (!cur || (e.gone && !cur.gone) || (!!e.gone === !!cur.gone && (e.at ?? 0) >= (cur.at ?? 0))) m.set(e.id, e);
  }
  return m;
}
// The same from ledger units ([{ peer_id, world_edits_json }], js/world-ledger.js ledgerUnits).
export function wallEditsFromUnits(units) {
  const list = [];
  for (const u of units || []) { let a = []; try { a = JSON.parse(u?.world_edits_json || '[]'); } catch { a = []; } if (Array.isArray(a)) list.push(...a); }
  return wallEdits(list);
}

// Every standing building wall hex: [{ id, q, r, hp, hp_max, elem, wall: true, dim: true, label, owner, side, bq, br, slot, turn }]
// sorted by id (the resolver's obstacle order).
export function buildingWalls(edits) {
  const m = wallEdits(edits);
  const hits = new Map();
  for (const e of m.values()) {
    if (typeof e?.id !== 'string' || !e.id.startsWith('bwhit:')) continue;
    const id = e.id.slice(6, e.id.indexOf('#') > 0 ? e.id.indexOf('#') : undefined);
    hits.set(id, (hits.get(id) || 0) + (Number(e.d) || 1));
  }
  const out = [];
  for (const e of m.values()) {
    if (typeof e?.id !== 'string' || !e.id.startsWith('bwall:') || e.gone || !Number.isInteger(e.q) || !Number.isInteger(e.r)) continue;
    const max = Number.isInteger(e.hp) && e.hp > 0 ? e.hp : WALL_HP;
    const hp = max - (hits.get(e.id) || 0);
    if (hp <= 0) continue;
    out.push({ id: e.id, q: e.q, r: e.r, hp, hp_max: max, elem: e.elem || WALL_ELEM, wall: true, dim: true, label: e.label || 'wall', owner: e.owner || '', side: e.side || '', bq: e.bq, br: e.br, slot: e.slot, turn: e.turn });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
// The ring's completion record ({ turn, at, … }) or null.
export function wallDone(edits, bq, br) {
  const e = wallEdits(edits).get(wallDoneId(bq, br));
  return e && !e.gone && Number.isInteger(e.turn) ? e : null;
}
// The first turn the completed ring may be rebuilt (null: not complete).
export const wallRebuildFrom = (done, rebuild = WALL_REBUILD_TURNS) => done && Number.isInteger(done.turn) ? done.turn + rebuild : null;

// What standing on the building does at this turn end.
//   ring        wallRing(seed, bq, br): [{ q, r, slot }] in build order
//   walled(h)   a wall / obstacle stands on the hex
//   unbuildable(h)  never a wall there (not walkable, a labyrinth / village wall, a building …)
//   occupied(h) a living unit stands there now (skipped this turn, still missing)
// → { kind: 'built', until, whole? }     complete, rebuild not yet allowed (until = first rebuild turn); whole: rebuild
//                                        is allowed but nothing fell (no new completion, the clock keeps its turn)
//   { kind: 'raise', raise, left }        raise these hexes; `left` buildable hexes still missing after them
//   { kind: 'complete', raise, until }    raise these (maybe none) and record the completion on `turn`
export function wallStep({ ring, walled, unbuildable, occupied, done, turn, rebuild = WALL_REBUILD_TURNS, arc = WALL_ARC }) {
  const from = wallRebuildFrom(done, rebuild);
  if (from !== null && turn < from) return { kind: 'built', until: from };
  const missing = ring.filter(h => !unbuildable(h) && !walled(h));
  const raise = missing.filter(h => !occupied(h)).slice(0, arc);
  const left = missing.length - raise.length;
  // rebuild time, but nothing fell: still "already built" — no new completion (the clock is not reset), so the first
  // stander after a hex falls rebuilds it at once
  if (!missing.length && done) return { kind: 'built', until: from, whole: true };
  return left > 0 ? { kind: 'raise', raise, left } : { kind: 'complete', raise, until: turn + rebuild };
}
// Is the wall hit a foe's? (the raiser and its side do not wear their wall down). `enemy`: the resolver's enemyOf when
// the raiser is in the view; else the raiser's recorded side against the hitter's side.
export function wallFoe(wall, who, { enemy, inView, sideOfWho, sideOf }) {
  if (!wall || !who || who === wall.owner) return false;
  if (inView) return !!enemy(wall.owner, who);
  const a = sideOf(wall.side), b = sideOfWho(who);
  return a !== null && a !== undefined && a !== '' && b !== null && b !== undefined && a !== b;
}
