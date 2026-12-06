// Village traps (user 2026-11-29, village redesign phase D). The village wizard lays up to `max` (20) traps near its
// village at key places — the gate road, the approaches, the narrow passes — damage, locking and banishing traps
// (GameModels npc `traps`). PURE: the seed, the village and the world-edit ledger, so the wizard's peer, every
// resolver and every browser agree. The resolver (peer.mjs simulate, the enter-trap loop) springs an armed one on a
// unit HOSTILE to the village that steps onto its hex — a wild monster, a hero (or a unit of one) the village is
// hostile to, a villager of a village at war with it; everyone else walks over it (a friendly hero sees it).
//
// The record (world edits, the wizard's own):
//   vtrp:<vid>:<slot>:<gen>   { v, slot, gen, q, r, effect_id, mode: damage | lock | banish, n?, range?, site, turn, at }
//                             armed from the next resolution on; `gen` counts how often that slot was laid
//   the same id { gone: true, at }   sprung or disabled (written by the victim / the Cleric — a gone edit wins,
//                             world-ledger + worldLens); the wizard re-lays the slot `rearm_turns` later (gen + 1)
// Nothing else: the sites and the trap kinds come from the seed (sha-free hash32 rolls), so a wizard reborn or
// another peer lays the same trap on the same hex.
import { hash32 } from './map.js';

const dist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const roll = (seed, salt) => (hash32(`${seed}:vtrap:${salt}`) >>> 0) / 4294967296;
function ring(c, R) {
  if (!(R >= 1)) return [c];
  const out = [];
  let q = c.q + DIRS[4][0] * R, r = c.r + DIRS[4][1] * R;
  for (let s = 0; s < 6; s++) for (let j = 0; j < R; j++) { out.push({ q, r }); q += DIRS[s][0]; r += DIRS[s][1]; }
  return out;
}
export const TRAP_DEFAULTS = { max: 20, rearm_turns: 10, kinds: [] };
export const TRAP_MODES = ['damage', 'lock', 'banish'];
export const trapCfg = (npc) => ({ ...TRAP_DEFAULTS, ...(npc?.traps || {}) });

// The key places around a village, in laying order (at most `max`): { slot, q, r, site: gate | approach | choke }.
//   gate      the road out of the gate: 1..3 hexes past the gate guard's post (outer), straight out
//   approach  the six axis hexes and the six between them on the ring 2 past the cleared disc
//   choke     narrow passes in the band around the disc (a free hex with at most 3 free neighbours — between rocks,
//             water, trees), seeded order
// `free(q, r)`: walkable, no building / wall / scenery (the caller's map test). The gate itself, its inner hex, the
// guard's post and the centre are never trapped.
export function trapSites(seed, v, free, max = TRAP_DEFAULTS.max) {
  if (!v || typeof free !== 'function') return [];
  const out = [], taken = new Set();
  const add = (h, site) => {
    const k = `${h.q},${h.r}`;
    if (out.length >= max || taken.has(k) || !free(h.q, h.r)) return;
    taken.add(k); out.push({ slot: out.length, q: h.q, r: h.r, site });
  };
  const w = v.wall;
  for (const h of [w?.gate, w?.inner, w?.outer, { q: v.q, r: v.r }]) if (h) taken.add(`${h.q},${h.r}`);
  const cr = v.clear_radius ?? (v.radius ?? 6) + 3;
  if (w?.gate && w?.outer) {
    const dq = w.outer.q - w.gate.q, dr = w.outer.r - w.gate.r;
    for (let k = 1; k <= 3; k++) add({ q: w.outer.q + dq * k, r: w.outer.r + dr * k }, 'gate');
  }
  const R = cr + 2, rg = ring({ q: v.q, r: v.r }, R);
  for (let i = 0; i < 12; i++) add(rg[Math.round(i * rg.length / 12) % rg.length], 'approach');
  const band = [];
  for (let d = (w?.radius ?? v.radius ?? 3) + 2; d <= cr + 4; d++) for (const h of ring({ q: v.q, r: v.r }, d)) {
    if (!free(h.q, h.r)) continue;
    const n = DIRS.filter(([a, b]) => free(h.q + a, h.r + b)).length;
    if (n >= 2 && n <= 3) band.push({ ...h, k: roll(seed, `${v.id}:choke:${h.q},${h.r}`) });
  }
  band.sort((a, b) => a.k - b.k || a.q - b.q || a.r - b.r);
  for (const h of band) add(h, 'choke');
  return out;
}
// The trap kind a slot holds in its gen-th laying: one of the wizard's `kinds` ({ effect_id, mode, n?, range? }).
export function trapKindFor(seed, v, slot, gen, kinds) {
  if (!Array.isArray(kinds) || !kinds.length) return null;
  return kinds[Math.floor(roll(seed, `${v.id}:kind:${slot}:${gen}`) * kinds.length) % kinds.length];
}
const RX = /^vtrp:(vil:-?\d+,-?\d+):(\d+):(\d+)$/;
export const isVillageTrapId = (id) => RX.test(String(id || '')) || HRX.test(String(id || ''));
export const villageTrapId = (vid, slot, gen) => `vtrp:${vid}:${slot}:${gen}`;
// A HIRED wizard's traps (user 2026-12-06: "hire the wizard to place 10 traps for me or until 50 turns passed"): laid
// on the hexes its hero orders, `vtrp:hire:<wizard label>:<n>` { v, owner: the hero's peer id, side: its alliance, q, r,
// effect_id, mode, n?, range?, site: 'order', turn, at } — they spring only on the OWNER's enemies and are seen by the
// owner and its side. The village's own slots (trapSlots / nextTrap) never count them.
const HRX = /^vtrp:hire:([A-Za-z0-9_.-]+):(\d+)$/;
export const heroTrapId = (wizLabel, n) => `vtrp:hire:${wizLabel}:${n}`;
export const isHeroTrapId = (id) => HRX.test(String(id || ''));
export const HIRED_WIZARD = { turns: 50, traps: 10 };
// How many traps the hired wizard `wizLabel` laid since action `sinceAt` (gone ones count: they were laid).
export function heroTrapsLaid(edits, wizLabel, sinceAt = 0) {
  const ids = new Set();
  for (const e of edits instanceof Map ? edits.values() : edits || []) { const m = HRX.exec(String(e?.id || '')); if (m && m[1] === wizLabel && !e.gone && (e.at ?? 0) >= sinceAt) ids.add(e.id); }
  return ids.size;
}
// Every laying of a village's traps in a merged edit map / list (worldLens edits: one per id, gone wins):
// → Map slot → { gen, edit, gone } for the slot's newest gen.
export function trapSlots(edits, vid) {
  const out = new Map();
  for (const e of edits instanceof Map ? edits.values() : edits || []) {
    const m = RX.exec(String(e?.id || ''));
    if (!m || m[1] !== vid) continue;
    const slot = Number(m[2]), gen = Number(m[3]);
    let cur = out.get(slot);
    if (cur && gen < cur.gen) continue;
    if (!cur || gen > cur.gen) { cur = { gen, edit: null, gone: false, goneAt: null }; out.set(slot, cur); }
    if (e.gone) { cur.gone = true; cur.goneAt = Math.max(cur.goneAt ?? -Infinity, Number(e.at) || 0); }
    else if (!cur.edit) cur.edit = e;
  }
  return out;
}
// The armed traps of every village in an edit map / list: [{ id, v, slot, gen, q, r, effect_id, mode, n, range }],
// sorted by id. A gone edit of the same id (any author) disarms it.
export function armedVillageTraps(edits, vid = null) {
  const byId = new Map();
  for (const e of edits instanceof Map ? edits.values() : edits || []) {
    const id = String(e?.id || '');
    // a village's own (vid given: only its slots) — with vid null also the hired wizards' traps (owner set)
    if (!(RX.test(id) || (!vid && HRX.test(id))) || (vid && e.v !== vid)) continue;
    const cur = byId.get(id);
    if (!cur) byId.set(id, e);
    else if (e.gone && !cur.gone) byId.set(id, e);
    else if (!e.gone && !cur.gone && !cur.owner && e.owner) byId.set(id, e);   // a bare gone-less copy never hides the owner
  }
  return [...byId.values()].filter(e => !e.gone && Number.isInteger(e.q) && Number.isInteger(e.r) && typeof e.effect_id === 'string' && (!HRX.test(e.id) || typeof e.owner === 'string'))
    .map(e => ({ id: e.id, v: e.v, slot: e.slot, gen: e.gen, q: e.q, r: e.r, effect_id: e.effect_id, mode: TRAP_MODES.includes(e.mode) ? e.mode : 'damage', n: Number.isInteger(e.n) ? e.n : 2, range: Number.isInteger(e.range) ? e.range : 15, site: e.site || '',
      ...(HRX.test(e.id) ? { owner: e.owner, side: typeof e.side === 'string' ? e.side : '' } : {}) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
// What the wizard lays next: the nearest site (to `me`) whose slot holds no armed trap and whose last trap went off
// at least rearm_turns ago — { slot, gen, q, r, site, kind } — or null (all laid / waiting / max reached).
// `goneTurn(edit)`: the turn a gone edit happened (its `at` / 3).
export function nextTrap(seed, v, sites, edits, cfg, me, turn) {
  const slots = trapSlots(edits, v.id);
  const armed = [...slots.values()].filter(s => !s.gone).length;
  if (armed >= cfg.max) return null;
  const cands = [];
  for (const s of sites) {
    const cur = slots.get(s.slot);
    if (cur && !cur.gone) continue;
    if (cur?.gone && Number.isFinite(cur.goneAt) && turn - Math.floor(cur.goneAt / 3) < cfg.rearm_turns) continue;
    const gen = cur ? cur.gen + 1 : 0;
    const kind = trapKindFor(seed, v, s.slot, gen, cfg.kinds);
    if (kind) cands.push({ ...s, gen, kind, d: me ? dist(me, s) : 0 });
  }
  cands.sort((a, b) => a.d - b.d || a.slot - b.slot);
  return cands[0] || null;
}
export const trapsLeft = (v, sites, edits, cfg) => {
  const slots = trapSlots(edits, v.id);
  return Math.max(0, Math.min(cfg.max, sites.length) - [...slots.values()].filter(s => !s.gone).length);
};
// The hex a banishing trap throws its victim to: a free hex `range` (15) hexes from the trap, away from the village
// (the ring hexes farther from the centre first), picked by a hash of the trap id — every resolver picks the same.
export function banishTile(seed, trap, v, ok) {
  const R = Math.max(3, trap.range || 15);
  const rg = ring({ q: trap.q, r: trap.r }, R).filter(h => ok(h.q, h.r) && (!v || dist(h, v) > (v.clear_radius ?? 9) + 2));
  if (!rg.length) return null;
  const far = v ? Math.max(...rg.map(h => dist(h, v))) : 0;
  const pool = v ? rg.filter(h => dist(h, v) >= far - R / 2) : rg;
  return pool[Math.floor(roll(seed, `banish:${trap.id}`) * pool.length) % pool.length];
}
