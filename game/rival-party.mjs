// Rival parties (user 2026-12-05/06: "Each 100 turns there should be an enemy team of 3-5 units that will raid to
// somewhere. They may be dialogued to join a village raid or I may join them."; decisions: rival HEROES with classes,
// they raid villages / dens, NEUTRAL to a hero unless it attacks them or its relationship with them is low).
// PURE: the seed, the world-edit ledger and the turn — the spawner hero's peer, every resolver and every browser agree.
//
// Records (world edits):
//   rvp:<n>:<spawner short>   the spawner hero's: party n (= ⌊turn / every⌋) { n, turn, at, q, r, band, target, units:
//                             [{ label, character_id, name }] } — target { kind: 'den' | 'village', id, q, r, name }
//   rvj:<party id>            a hero's: the party joins that hero's village raid { raid: { v, n }, target, turn }
//   rvme:<party id>           a hero's: I ride with that party { turn }
//   rvrel:<why>:<key>         a hero's: its relationship with the rival bands moves by d (talks, a fight, a won raid)
// A hero's relationship with the rival bands = start (50) + Σ its rvrel d, clamped 0..100; under `hostile` (40) the
// bands fight it; one riding with a party (rvme) is never its foe.
import { hash32 } from './js/map.js';
import { densNear, denState } from './js/dens.js';
import { villagesNear } from './js/villages.js';

export const RIVAL = {
  every: 100, min: 3, max: 5, life_turns: 150, spawn_min: 20, spawn_max: 30, den_radius: 60, village_radius: 100,
  start: 50, hostile: 40, cluster: 100, talk_step: 5, win: 10, fight: -100,
};
const dist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const roll = (seed, salt) => (hash32(`${seed}:rival:${salt}`) >>> 0) / 4294967296;
const parse = (u) => { try { const a = JSON.parse(u?.world_edits_json || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
const RVX = /^rvp:(\d+):([A-Za-z0-9_-]+)$/;

// The party number a turn belongs to (0 = none yet: the first one comes on turn `every`).
export const rivalPartyNo = (turn, cfg = RIVAL) => turn >= cfg.every ? Math.floor(turn / cfg.every) : 0;
export const rivalPartyId = (n, short) => `rvp:${n}:${short}`;
export const isRivalPartyId = (id) => RVX.test(String(id || ''));
// Every party record in an edit list / Map (by any author), sorted by id.
export function rivalParties(edits) {
  const byId = new Map();
  for (const e of edits instanceof Map ? edits.values() : edits || []) if (RVX.test(String(e?.id || '')) && Number.isInteger(e.q) && !byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}
// Is party `n` already out within `cfg.cluster` hexes of `at`? (one party per region per period)
export const rivalPartyNear = (edits, n, at, cfg = RIVAL) => rivalParties(edits).some(p => p.n === n && dist(p, at) <= cfg.cluster);
// Still out: younger than life_turns.
export const rivalPartyLive = (rec, turn, cfg = RIVAL) => !!rec && turn - (rec.turn ?? 0) < cfg.life_turns;
// 3..5 units.
export const rivalSize = (seed, id, cfg = RIVAL) => cfg.min + Math.floor(roll(seed, `size:${id}`) * (cfg.max - cfg.min + 1));
// The band's name ("the Crimson Jackals").
const ADJ = ['Crimson', 'Ashen', 'Iron', 'Howling', 'Gilded', 'Black', 'Laughing', 'Thorned', 'Silent', 'Rusted', 'Wandering', 'Grim'];
const NOUN = ['Jackals', 'Blades', 'Ravens', 'Wolves', 'Lanterns', 'Vipers', 'Hammers', 'Crows', 'Banners', 'Hounds', 'Owls', 'Torches'];
export const rivalBandName = (seed, id) => `the ${ADJ[Math.floor(roll(seed, `adj:${id}`) * ADJ.length)]} ${NOUN[Math.floor(roll(seed, `noun:${id}`) * NOUN.length)]}`;
// Its heroes: `size` character ids drawn (without repeats while the list lasts) from `chars` (sorted ids).
export function rivalCharacters(seed, id, size, chars) {
  const pool = [...(chars || [])].sort(), out = [];
  for (let i = 0; i < size && pool.length; i++) {
    const j = Math.floor(roll(seed, `char:${id}:${i}`) * pool.length);
    out.push(pool.splice(j, 1)[0]);
    if (!pool.length && out.length < size) pool.push(...[...(chars || [])].sort());
  }
  return out;
}
// Where it enters: spawn_min..spawn_max hexes from the spawner hero in a hashed direction; `ok(q, r)` a free hex.
export function rivalSpawnAt(seed, id, hero, ok, cfg = RIVAL) {
  const d = cfg.spawn_min + Math.floor(roll(seed, `d:${id}`) * (cfg.spawn_max - cfg.spawn_min + 1));
  const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const ring = (R) => { const out = []; let q = hero.q + DIRS[4][0] * R, r = hero.r + DIRS[4][1] * R; for (let s = 0; s < 6; s++) for (let j = 0; j < R; j++) { out.push({ q, r }); q += DIRS[s][0]; r += DIRS[s][1]; } return out; };
  for (const R of [d, d + 1, d - 1, d + 2, d - 2]) {
    const rg = ring(R), k = Math.floor(roll(seed, `a:${id}`) * rg.length);
    for (let i = 0; i < rg.length; i++) { const h = rg[(k + i) % rg.length]; if (ok(h.q, h.r)) return h; }
  }
  return null;
}
// Its target: a den not broken within den_radius of where it enters, or a village within village_radius — when both
// exist a hash picks the kind; the nearest of that kind. → { kind, id, q, r, name } | null
export function pickRivalTarget(seed, id, at, edits, cfg = RIVAL) {
  const dens = densNear(seed, at.q, at.r, cfg.den_radius).filter(d => !denState(seed, d, edits).broken);
  const vils = villagesNear(seed, at.q, at.r, cfg.village_radius);
  const den = dens[0] ? { kind: 'den', id: dens[0].id, q: dens[0].q, r: dens[0].r, name: dens[0].source || 'a den' } : null;
  const v = vils[0], vil = v ? { kind: 'village', id: v.id, q: (v.wall?.outer || v).q, r: (v.wall?.outer || v).r, name: v.team } : null;
  if (den && vil) return roll(seed, `kind:${id}`) < 0.5 ? den : vil;
  return den || vil;
}
// A hero's relationship with the rival bands (percent), from its own rvrel edits.
export function rivalRelation(ledger, heroId, cfg = RIVAL) {
  const u = (ledger || []).find(x => x.peer_id === heroId);
  let r = cfg.start;
  for (const e of parse(u)) if (typeof e?.id === 'string' && e.id.startsWith('rvrel:')) r += Number(e.d) || 0;
  return Math.max(0, Math.min(100, r));
}
// The heroes riding with party `pid` (their rvme edits).
export function rivalRiders(ledger, pid) {
  const out = [];
  for (const u of ledger || []) if (parse(u).some(e => e?.id === `rvme:${pid}`)) out.push(u.peer_id);
  return out.sort();
}
// The village raid the party was talked into (the newest rvj of any hero) → { raid: { v, n }, target, by, turn } | null
export function rivalJoinedRaid(ledger, pid) {
  let best = null;
  for (const u of ledger || []) for (const e of parse(u)) if (e?.id === `rvj:${pid}` && e.target && (!best || (e.turn ?? 0) > (best.turn ?? 0))) best = { ...e, by: u.peer_id };
  return best;
}
// The hostile list a party unit publishes (hostile_to_csv): the heroes in `heroIds` under `hostile`, not riding with it.
export function rivalHostiles(ledger, pid, heroIds, cfg = RIVAL) {
  const riders = new Set(rivalRiders(ledger, pid));
  return [...new Set(heroIds)].filter(id => !riders.has(id) && rivalRelation(ledger, id, cfg) < cfg.hostile).sort();
}
