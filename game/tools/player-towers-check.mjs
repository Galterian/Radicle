#!/usr/bin/env node
// Oracles for js/player-towers.js (hired Builder towers + hire terms, user spec 2026-11-30).
//   node tools/player-towers-check.mjs   → "all player tower checks passed (N)" / exit 1
import { createHash } from 'node:crypto';
import { PTOWER_MAX, PTOWER_VALUE, PTOWER_HP, PTOWER_RANGE, HIRE_TURNS, HIRE_WALLS, isTowerBuild, ptowerElem, ptowerMade, ptowerHits, playerTowers, towersOf, towerHexSpent, ptowerTarget,
  hireRec, isPaidHire, hireStartTurn, hireUntil, hireOver, wallsThisHire } from '../js/player-towers.js';

const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
let n = 0, fails = 0;
const ok = (c, msg) => { n++; if (!c) { fails++; console.log('FAIL', msg); } };

ok(PTOWER_MAX === 3 && PTOWER_VALUE === 40 && HIRE_TURNS === 100 && HIRE_WALLS === 30 && PTOWER_HP === 4 && PTOWER_RANGE === 4, 'the spec numbers: 3 towers, stat buy 40, 100 turns, 30 walls, village tower HP 4 / range 4');
ok(isTowerBuild({ id: 'tower', building: 'bld_x_tower' }) && !isTowerBuild({ id: 'tower', wall: true }) && !isTowerBuild({ id: 'temple' }) && isTowerBuild({ id: 'keep', tower: true }) && !isTowerBuild(null), 'a tower build: id tower or tower:true, never a wall');

// element: deterministic from the build record, one of the given ids, varies with the record
const ELEMS = ['elem_fire', 'elem_water', 'elem_souls', 'elem_vitality', 'elem_harmony'];
const rec = { owner: 'peer:hero', q: 3, r: -2, at: 77 };
const e1 = ptowerElem(sha, ELEMS, rec);
ok(ELEMS.includes(e1) && ptowerElem(sha, [...ELEMS].reverse(), rec) === e1, `element in the list, independent of its order (${e1})`);
const seen = new Set(); for (let at = 0; at < 40; at++) seen.add(ptowerElem(sha, ELEMS, { ...rec, at }));
ok(seen.size >= 3, `the element varies with the record (${seen.size} kinds over 40 builds)`);
ok(ptowerElem(sha, [], rec) === null, 'no element ids → none');

const made = ptowerMade({ def: { name: 'Watchtower', text: 'A tall tower.', sprites: { base: 'assets/x.png' } }, npcName: 'Builder', owner: 'peer:hero', ownerName: 'Oran', elem: 'elem_fire', elemName: 'Fire', stat: 'matter' });
ok(made.bonus.power.kind === 'fortress' && made.bonus.power.stat === 'matter' && made.bonus.power.value === 40, 'the payload is a fortress: stat buy 40 of its element\'s stat');
ok(made.bonus.tower.owner === 'peer:hero' && made.bonus.tower.elem === 'elem_fire' && made.bonus.tower.hp === 4 && made.kind === undefined && made.made_by === 'npc_builder', 'owned, its element, 4 HP; a building (not a wall kind)');
ok(/Fire/.test(made.label) && /stat-buy 40 Matter/.test(made.desc) && /Oran/.test(made.desc) && made.path === 'assets/x.png', 'the card names the element, the stat buy and the owner');
ok(typeof JSON.stringify(made) === 'string' && JSON.parse(JSON.stringify(made)).bonus.tower.elem === 'elem_fire', 'plain JSON (snapshot strings)');

// standing towers from the ledger
const mk = (q, r, owner, at, extra = {}) => ({ id: `made:${q},${r}`, q, r, at, made: { ...made, bonus: { ...made.bonus, tower: { ...made.bonus.tower, owner } } }, ...extra });
const edits = [mk(0, 0, 'peer:a', 10), mk(2, 0, 'peer:a', 11), mk(4, 0, 'peer:b', 12), { id: 'made:6,0', q: 6, r: 0, at: 5, made: { label: 'Barricade', kind: 'wall' } }];
let all = playerTowers(edits);
ok(all.length === 3 && all.every(t => t.hp === 4) && towersOf(all, 'peer:a').length === 2 && towersOf(all, 'peer:b').length === 1, 'three towers, two of a, one of b; a Barricade is no tower');
const hits = [{ id: 'ptwr:0,0#20:x', d: 1, at: 20 }, { id: 'ptwr:0,0#21:x', d: 1, at: 21 }, { id: 'ptwr:0,0#9:x', d: 1, at: 9 }];
ok(ptowerHits([...edits, ...hits], 0, 0, 10) === 2, 'hits count only after the tower rose');
all = playerTowers([...edits, ...hits]);
ok(all.find(t => t.q === 0).hp === 2, 'its HP: 4 less the hits');
all = playerTowers([...edits, ...hits, { id: 'ptwr:0,0#22:y', d: 1, at: 22 }, { id: 'ptwr:0,0#23:y', d: 1, at: 23 }]);
ok(!all.some(t => t.q === 0 && t.r === 0) && towersOf(all, 'peer:a').length === 1, 'at 0 HP it is lost — a slot is free');
all = playerTowers([...edits, { id: 'bld:2,0', gone: true, at: 30 }]);
ok(!all.some(t => t.q === 2) && towersOf(all, 'peer:a').length === 1, 'a fortress stat buy (bld gone) takes it down');
all = playerTowers([...edits, { id: 'made:4,0', q: 4, r: 0, gone: true, at: 31 }]);
ok(!all.some(t => t.q === 4), 'a made gone edit beats the standing one, whatever its clock');
ok(towerHexSpent([{ id: 'bld:2,0', gone: true, at: 30 }], 2, 0) && towerHexSpent([{ id: 'made:2,0', gone: true, at: 1 }], 2, 0) && !towerHexSpent(edits, 2, 0), 'a hex where a tower fell stays spent');
const asMap = new Map(edits.map(e => [e.id, e]));
ok(JSON.stringify(playerTowers(asMap)) === JSON.stringify(playerTowers(edits)), 'a Map (the resolver\'s worldEditsNow) reads the same');
ok(JSON.stringify(playerTowers([...edits].reverse())) === JSON.stringify(playerTowers(edits)), 'order-free (every peer the same)');

// the target
const tw = { q: 0, r: 0, range: 4 };
const cands = [{ id: 'z', q: 3, r: 0, life: 3 }, { id: 'a', q: 0, r: 3, life: 3 }, { id: 'm', q: 2, r: 0, life: 5 }, { id: 'far', q: 5, r: 0, life: 1 }];
ok(ptowerTarget(tw, cands)?.id === 'm', 'the nearest');
ok(ptowerTarget(tw, cands.filter(c => c.id !== 'm'))?.id === 'a', 'ties: the weaker, then the id');
ok(ptowerTarget(tw, [{ id: 'far', q: 5, r: 0, life: 1 }]) === null, 'none beyond its range 4');

// hire terms
const led = [{ id: 'vrec:vil_r8', v: 'v1', by_hire: 'npc_x', turn: 12, at: 37 }];
const r0 = hireRec(led, 'vil_r8');
ok(isPaidHire(r0) && hireStartTurn(r0) === 12 && hireUntil(r0) === 112, 'hired on turn 12 → serves until turn 112');
ok(!hireOver(r0, 111) && hireOver(r0, 112), 'over on turn 112, not before');
ok(hireStartTurn({ at: 37 }, 3) === 12 && hireUntil({ at: 37, by_quest: 'q' }, 3, 10) === 22, 'an older record without turn: action / 3; a short test term');
ok(!isPaidHire({ id: 'vrec:x', by_escort: 'v2', at: 1 }) && !isPaidHire({ id: 'vrec:x', by_homeward: 1 }) && !isPaidHire({ id: 'vrec:x', by_spy: 'v2' }), 'escort / homeward / spy are missions, not hires');
const ended = [...led, { id: 'vrec:vil_r8', v: 'v1', turn: 12, ended: 112, at: 340 }];
ok(hireRec(ended, 'vil_r8').ended === 112 && !isPaidHire(hireRec(ended, 'vil_r8')) && !hireOver(hireRec(ended, 'vil_r8'), 500), 'the newest record wins; an ended hire is over once (no second end)');
const again = [...ended, { id: 'vrec:vil_r8', v: 'v1', by_hire: 'npc_x', turn: 200, at: 601 }];
ok(isPaidHire(hireRec(again, 'vil_r8')) && hireUntil(hireRec(again, 'vil_r8')) === 300, 'hired again: a new 100 turns');
const myEd = [{ id: 'made:1,1', at: 5, made: { kind: 'wall' } }, { id: 'made:1,2', at: 40, made: { kind: 'wall' } }, { id: 'made:1,3', at: 41, made: { label: 'Hut' } }, { id: 'made:1,4', at: 42, made: { kind: 'wall' } }];
ok(wallsThisHire(myEd, 40) === 2 && wallsThisHire(myEd, 0) === 3, 'walls count from the hire on (a new hire starts from 0)');

console.log(fails ? `${fails} of ${n} player tower checks FAILED` : `all player tower checks passed (${n})`);
process.exit(fails ? 1 : 0);
