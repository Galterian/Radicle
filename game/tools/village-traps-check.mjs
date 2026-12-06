#!/usr/bin/env node
// Oracles for js/village-traps.js (phase D, 2026-11-29): the wizard's trap sites, what it lays next, armed / sprung
// records, the banish hex. Pure — no catalog, no peers.   node tools/village-traps-check.mjs → "all village trap checks passed"
import { trapSites, trapKindFor, nextTrap, trapsLeft, armedVillageTraps, trapSlots, villageTrapId, isVillageTrapId, banishTile, trapCfg, heroTrapId, isHeroTrapId, heroTrapsLaid, HIRED_WIZARD } from '../js/village-traps.js';

let fails = 0;
const eq = (label, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { fails++; console.log(`FAIL ${label}: got ${a}, want ${b}`); } else console.log(`ok   ${label}`); };
const dist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const v = { id: 'vil:1,2', q: 300, r: 400, radius: 5, clear_radius: 9, wall: { radius: 7, gate: { q: 307, r: 400 }, inner: { q: 306, r: 400 }, outer: { q: 308, r: 400 } } };
// open ground except inside the wall ring and a rock line north of the village (narrow passes)
const rock = (q, r) => r >= 386 && r <= 389 && q !== 306;   // a ridge with a one-hex pass at q 306
const free = (q, r) => dist({ q, r }, v) > 7 && !rock(q, r);
const cfg = trapCfg({ traps: { max: 20, rearm_turns: 10, kinds: [{ effect_id: 'effect_fireball', mode: 'damage' }, { effect_id: 'effect_lightning', mode: 'lock', n: 2 }, { effect_id: 'effect_banish', mode: 'banish', range: 15 }] } });

const sites = trapSites('seed-a', v, free, 20);
eq('20 sites at most, every one free', [sites.length <= 20, sites.every(s => free(s.q, s.r))], [true, true]);
eq('the gate road first: 1..3 past the guard post', sites.slice(0, 3).map(s => [s.site, s.q, s.r]), [['gate', 309, 400], ['gate', 310, 400], ['gate', 311, 400]]);
eq('then the approaches on the ring 2 past the disc (one is the gate road already)', [sites.filter(s => s.site === 'approach').length >= 6, sites.filter(s => s.site === 'approach').every(s => dist(s, v) === 11)], [true, true]);
eq('chokes (the ridge pass) fill the rest', [sites.filter(s => s.site === 'choke').length >= 2, sites.filter(s => s.site === 'choke').every(s => s.q === 306)], [true, true]);
eq('the gate / its inner hex / the guard post / the centre are never trapped', sites.some(s => [v.wall.gate, v.wall.inner, v.wall.outer, v].some(h => h.q === s.q && h.r === s.r)), false);
eq('deterministic: the same seed lays the same sites', JSON.stringify(trapSites('seed-a', v, free, 20)) === JSON.stringify(sites), true);
eq('slots numbered in order', sites.map(s => s.slot), sites.map((_, i) => i));
const k0 = trapKindFor('seed-a', v, 0, 0, cfg.kinds);
eq('a slot kind is one of the wizard kinds, same every time', [cfg.kinds.includes(k0), trapKindFor('seed-a', v, 0, 0, cfg.kinds) === k0], [true, true]);

// laying: the nearest open slot to the wizard
const me = { q: 309, r: 401 };
const n0 = nextTrap('seed-a', v, sites, [], cfg, me, 5);
eq('first trap: the nearest site to me (the gate road)', [n0.slot, n0.gen, n0.q, n0.r], [0, 0, 309, 400]);
const lay = (s, gen, extra = {}) => ({ id: villageTrapId(v.id, s.slot, gen), v: v.id, slot: s.slot, gen, q: s.q, r: s.r, effect_id: 'effect_fireball', mode: 'damage', site: s.site, turn: 5, at: 15, ...extra });
const e1 = [lay(sites[0], 0)];
eq('a laid slot is armed', armedVillageTraps(e1).map(t => t.id), [`vtrp:${v.id}:0:0`]);
eq('the id pattern', [isVillageTrapId(`vtrp:${v.id}:0:0`), isVillageTrapId('wtrap:1,2')], [true, false]);
eq('next after slot 0: another slot', nextTrap('seed-a', v, sites, e1, cfg, me, 5).slot !== 0, true);
eq('traps left: all sites but the one laid', trapsLeft(v, sites, e1, cfg), sites.length - 1);
// sprung: a gone edit of the same id (another author) disarms; re-laid only rearm_turns later, as gen 1
const e2 = [...e1, { id: `vtrp:${v.id}:0:0`, gone: true, at: 30, by: 'peer:victim' }];
eq('a gone edit disarms it', armedVillageTraps(e2).length, 0);
eq('trapSlots: slot 0 gone at action 30', [trapSlots(e2, v.id).get(0).gone, trapSlots(e2, v.id).get(0).goneAt], [true, 30]);
const all = sites.slice(1).map(s => lay(s, 0));
eq('only slot 0 is open: not before rearm (turn 12 < 10 + 10)', nextTrap('seed-a', v, sites, [...e2, ...all], cfg, me, 12), null);
const again = nextTrap('seed-a', v, sites, [...e2, ...all], cfg, me, 20);
eq('… re-laid on turn 20 as gen 1', [again?.slot, again?.gen], [0, 1]);
eq('max 20 armed: nothing more to lay', nextTrap('seed-a', v, sites, [...e1, ...all], cfg, me, 50), null);
eq('worldLens Map input works too', armedVillageTraps(new Map(e1.map(e => [e.id, e]))).length, 1);
eq('only this village', armedVillageTraps(e1, 'vil:9,9').length, 0);
eq('defaults: n 2, range 15', [armedVillageTraps(e1)[0].n, armedVillageTraps(e1)[0].range], [2, 15]);
// the hired wizard's traps (2026-12-06): vtrp:hire:<label>:<n> with an owner — not the village's slots, armed only with an owner
const ht = (n, extra = {}) => ({ id: heroTrapId('vil_1_2_r7_f', n), v: v.id, owner: 'peer:hero', side: 'player', q: 200 + n, r: 200, effect_id: 'effect_fireball', mode: 'damage', site: 'order', turn: 7, at: 21 + n, ...extra });
const hs = [ht(1), ht(2), ht(3, { mode: 'lock', n: 3 })];
eq('hero traps: listed with owner + side when no village is asked', armedVillageTraps(hs).map(t => [t.owner, t.side, t.mode]), [['peer:hero', 'player', 'damage'], ['peer:hero', 'player', 'damage'], ['peer:hero', 'player', 'lock']]);
eq('hero traps: never the village\'s own', [armedVillageTraps(hs, v.id).length, trapSlots(hs, v.id).size], [0, 0]);
eq('hero traps: an id without an owner is no trap', armedVillageTraps([{ ...ht(4), owner: undefined }]).length, 0);
eq('hero traps: a gone edit disarms it, it still counts as laid', [armedVillageTraps([...hs, { id: ht(1).id, gone: true, at: 40 }]).length, heroTrapsLaid([...hs, { id: ht(1).id, gone: true, at: 40 }], 'vil_1_2_r7_f')], [2, 3]);
eq('hero traps: counted since the hire', [heroTrapsLaid(hs, 'vil_1_2_r7_f', 23), heroTrapsLaid(hs, 'other')], [2, 0]);
eq('hero traps: the id is a village-trap id (the springs log)', [isVillageTrapId(ht(1).id), isHeroTrapId(ht(1).id), isHeroTrapId(villageTrapId(v.id, 0, 0))], [true, true, false]);
eq('the hire: 10 traps or 50 turns', [HIRED_WIZARD.traps, HIRED_WIZARD.turns], [10, 50]);
// banish: 15 from the trap, away from the village, the same hex on every peer
const tp = { ...armedVillageTraps(e1)[0], mode: 'banish', range: 15 };
const b1 = banishTile('seed-a', tp, v, free), b2 = banishTile('seed-a', tp, v, free);
eq('banish: 15 hexes from the trap, outside the disc, deterministic', [dist(b1, tp), dist(b1, v) > 11, b1.q === b2.q && b1.r === b2.r], [15, true, true]);
eq('banish: no free hex → null', banishTile('seed-a', tp, v, () => false), null);
console.log(fails ? `${fails} village trap check(s) FAILED` : 'all village trap checks passed');
process.exit(fails ? 1 : 0);
