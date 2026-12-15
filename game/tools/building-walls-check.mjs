#!/usr/bin/env node
// Oracles for js/building-walls.js + building-bonus.js wallRing (user ruling 2026-12-01: a walls building's wall lasts
// until destroyed; a complete ring → the building does nothing, "already built"; 50 turns later it may be rebuilt).
//   node tools/building-walls-check.mjs   → "all building wall checks passed (N)" / exit 1
import { WALL_HP, WALL_ELEM, WALL_ARC, WALL_REBUILD_TURNS, wallId, wallDoneId, wallHitId, wallEdits, wallEditsFromUnits, buildingWalls, wallDone, wallRebuildFrom, wallStep, wallFoe } from '../js/building-walls.js';
import { wallRing, wallArc, bonusText } from '../js/building-bonus.js';
import { ledgerUnits } from '../js/world-ledger.js';

let n = 0, fails = 0;
const ok = (c, msg) => { n++; if (!c) { fails++; console.log('FAIL', msg); } };
const hd = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const k = (h) => `${h.q},${h.r}`;

ok(WALL_HP === 6 && WALL_ELEM === 'elem_earth' && WALL_ARC === 5 && WALL_REBUILD_TURNS === 50, 'the spec numbers: 6 hp Earth, 5-hex arcs, rebuild after 50 turns');

// the ring
const SEED = 'walls-check', B = { q: 7, r: -3 };
const ring = wallRing(SEED, B.q, B.r);
ok(ring.length === 30 && new Set(ring.map(k)).size === 30 && ring.every(h => hd(h, B) === 5), 'the ring: 30 distinct hexes, all 5 away');
ok(new Set(ring.map(h => h.slot)).size === 30 && ring.every(h => Number.isInteger(h.slot) && h.slot >= 0 && h.slot < 30), 'each hex has its fixed slot 0..29');
ok(ring.every((h, i) => i === 0 || hd(h, ring[i - 1]) === 1) && hd(ring[0], ring[29]) === 1, 'build order goes round: each hex next to the one before');
ok(JSON.stringify(ring.slice(0, 5).map(k)) === JSON.stringify(wallArc(SEED, B.q, B.r, 0).map(k)), 'the first arc is the old turn-0 arc');
ok(JSON.stringify(wallRing(SEED, B.q, B.r)) === JSON.stringify(ring), 'deterministic per (seed, hex)');
{ const starts = new Set(); for (let i = 0; i < 20; i++) starts.add(wallRing(`s${i}`, B.q, B.r)[0].slot); ok(starts.size >= 5, `the start slot varies per seed (${starts.size} of 20)`); }

// a build run: one stander, ~6 turns to the full ring; a unit on a hex delays it; an unbuildable hex is skipped
const edits = [];
const unbuild = new Set([k(ring[12])]);
const unitOn = new Set([k(ring[3])]);
const stepAt = (turn, extra = {}) => {
  const m = wallEdits(edits);
  const walled = new Set(buildingWalls(m).map(k));
  return wallStep({ ring, walled: (h) => walled.has(k(h)), unbuildable: (h) => unbuild.has(k(h)), occupied: (h) => unitOn.has(k(h)), done: wallDone(m, B.q, B.r), turn, ...extra });
};
const apply = (st, turn, author = 'peer:a', at = turn * 3 + 2) => {
  for (const h of st.raise) edits.push({ id: wallId(B.q, B.r, h.slot, turn), q: h.q, r: h.r, bq: B.q, br: B.r, slot: h.slot, hp: WALL_HP, elem: WALL_ELEM, wall: true, label: 'Quarry wall', owner: author, side: 'player', turn, at });
  if (st.kind === 'complete') edits.push({ id: wallDoneId(B.q, B.r), turn, at });
};
const log = [];
let t = 10, st;
for (; t < 30; t++) { st = stepAt(t); log.push(`${t}:${st.kind}:${st.raise?.length ?? '-'}`); if (st.kind === 'built') break; if (t === 14) unitOn.clear(); apply(st, t); }
ok(log[0] === '10:raise:5' && log[1] === '11:raise:5', `arcs of 5 each turn (${log.join(' ')})`);
const firstDone = log.findIndex(x => x.includes(':complete:'));
ok(firstDone >= 5 && firstDone <= 6, `the ring completes in ~6 turns (turn ${10 + firstDone}; ${log.join(' ')})`);
ok(buildingWalls(edits).length === 29, `29 buildable hexes walled (one unbuildable) — ${buildingWalls(edits).length}`);
ok(!buildingWalls(edits).some(w => k(w) === k(ring[12])), 'no wall on the unbuildable hex');
ok(buildingWalls(edits).some(w => k(w) === k(ring[3])), 'the hex a unit held was walled once it left');
const done = wallDone(edits, B.q, B.r);
ok(done && done.turn === 10 + firstDone && wallRebuildFrom(done) === done.turn + 50, 'the completion is recorded with its turn; rebuild from +50');
ok(st.kind === 'built' && st.until === done.turn + 50, `next turn: already built, rebuild from turn ${done.turn + 50}`);

// walls never expire: still standing 200 turns on (no turn in the rule)
ok(buildingWalls(edits).every(w => w.hp === WALL_HP && w.dim && w.wall && w.elem === 'elem_earth'), 'every hex: 6 hp, a wall (blocks everybody), dimension state');

// rebuild time but nothing fell: still "already built", the completion clock is not reset
{ const w = stepAt(done.turn + 60); ok(w.kind === "built" && w.whole === true && w.until === done.turn + 50, 'whole ring after 50 turns: already built, no new completion'); }
// wear down: hits by the hitter, gone at 0
const w0 = buildingWalls(edits)[0];
edits.push({ id: wallHitId(w0.id, 100, 'p-bad'), d: 4, at: 100 });
ok(buildingWalls(edits).find(w => w.id === w0.id).hp === 2, 'a hit of 4 leaves 2 hp');
edits.push({ id: wallHitId(w0.id, 101, 'p-bad'), d: 2, at: 101 }, { id: w0.id, gone: true, at: 101 });
ok(!buildingWalls(edits).some(w => w.id === w0.id) && buildingWalls(edits).length === 28, 'its last hp: the hex is gone (28 stand)');
ok(!buildingWalls(edits.filter(e => !e.gone)).some(w => w.id === w0.id), 'hits alone take it down too (no gone edit needed)');

// destroyed before the 50 turns: still "already built", nothing refilled
ok(stepAt(done.turn + 49).kind === 'built', 'turn completion+49: already built — nothing rises');
const re = stepAt(done.turn + 50);
ok(re.kind === 'complete' && re.raise.length === 1 && k(re.raise[0]) === `${w0.q},${w0.r}`, 'turn completion+50: the destroyed hex rises again and the ring is complete (a new completion)');
apply(re, done.turn + 50, 'peer:b', 999);
ok(wallDone(edits, B.q, B.r).turn === done.turn + 50 && buildingWalls(edits).length === 29, 'rebuilt by another hero: a new completion turn, 29 stand');
ok(buildingWalls(edits).some(w => w.id === wallId(B.q, B.r, w0.slot, done.turn + 50)), 'the rebuilt hex is a new wall (new id), not the fallen one');

// a ring with many destroyed hexes: an arc a turn until complete
const gone6 = buildingWalls(edits).slice(0, 7);
for (const w of gone6) edits.push({ id: w.id, gone: true, at: 2000 });
const r1 = stepAt(done.turn + 100);
ok(r1.kind === 'raise' && r1.raise.length === 5 && r1.left === 2, `7 fallen, rebuild: 5 this turn, 2 left (${r1.kind} ${r1.raise.length}/${r1.left})`);

// survives the raiser leaving: the ledger carries it (other units' world_ledger_json)
const raiserEdits = edits.filter(e => e.id.startsWith('bwall:') && !e.gone).slice(0, 3);
const units = [{ peer_id: 'peer:c', world_edits_json: '[]', world_ledger_json: JSON.stringify(raiserEdits.map(e => ({ ...e, by: 'peer:a' }))) }];
ok(buildingWalls(wallEditsFromUnits(ledgerUnits(units))).length === 3, 'raiser gone: the walls stand from another unit\'s ledger copy');

// moved by Awake: the same id re-recorded later wins
const mv = raiserEdits[0];
const moved = buildingWalls([...raiserEdits, { ...mv, q: mv.q + 1, at: (mv.at ?? 0) + 5 }]).find(w => w.id === mv.id);
ok(moved && moved.q === mv.q + 1, 'an Awake move (same id, later clock) puts it on the new hex');

// who wears it down
const sides = { 'peer:a': 'A', 'peer:ally': 'A', 'peer:foe': 'B' };
const ctx = (inView) => ({ enemy: (a, b) => sides[a] !== sides[b], inView, sideOfWho: (id) => sides[id] ?? null, sideOf: (al) => al === 'player' ? 'A' : al === 'npc_b' ? 'B' : al });
const wall = { owner: 'peer:a', side: 'player' };
ok(!wallFoe(wall, 'peer:a', ctx(true)) && !wallFoe(wall, 'peer:a', ctx(false)), 'its raiser never wears it');
ok(!wallFoe(wall, 'peer:ally', ctx(true)) && wallFoe(wall, 'peer:foe', ctx(true)), 'raiser in view: its enemies wear it, allies do not');
ok(!wallFoe(wall, 'peer:ally', ctx(false)) && wallFoe(wall, 'peer:foe', ctx(false)), 'raiser gone: judged on the recorded side');

// the description
const txt = bonusText({ stat: {}, power: { kind: 'walls' } });
ok(/until destroyed/.test(txt) && /50 turns/.test(txt) && !/3 turns/.test(txt), `the building text: ${txt}`);

if (fails) { console.log(`${fails} of ${n} building wall checks FAILED`); process.exit(1); }
console.log(`all building wall checks passed (${n})`);
