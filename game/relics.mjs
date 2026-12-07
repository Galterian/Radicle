// City-Heart Relics — the pure part (user 2026-12-07). A relic is a GameModels building (role city_heart_relic, see
// gamemodels.mjs RELIC_*); its charge, its cooldown and who it hits come from its catalog `relic` block (JsonLogic with
// the library's conditions already expanded). Every activation is a world edit of the activator
//   rlc:<village id>:<turn>:<action>   { v, b, q, r, by, turn, action }
// so every peer derives the same pool from the same ledger (relicUses → relicState). The resolver (peer.mjs) checks
// canActivate for a reveal's `relic` command, then relicOutcomes turns the ops into per-unit outcomes each unit applies
// to itself (tokens, riders, heals, cleanses, locks), plus the zone-wide ones (night, walls, summons) the activator
// records. Pure: no I/O; seeded picks through the sha the caller passes.
import jsonLogic from 'json-logic-js';

export const RELIC_EDIT = 'rlc:';
export const RELIC_STATS = ['vitality', 'world', 'matter', 'will'];
export const RELIC_LOCK_TURNS = 3;
// a relic's token id: ONE per stat and sign across all relics ("never more than +6 / −6 on a stat"): a second relic, or
// the same one again, replaces it instead of stacking
export const relicTokenId = (stat, value) => `relic:${stat}:${value > 0 ? '+' : '-'}`;

const hexDist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
export const relicEditId = (vid, turn, action) => `${RELIC_EDIT}${vid}:${turn}:${action}`;

// The activations of one village's relic, oldest first (standing edits only; a gone one never counts).
export function relicUses(edits, vid) {
  const out = [];
  for (const [id, e] of edits instanceof Map ? edits : Object.entries(edits || {})) {
    if (!id.startsWith(`${RELIC_EDIT}${vid}:`) || !e || e.gone) continue;
    if (Number.isInteger(e.turn)) out.push({ turn: e.turn, action: Number(e.action) || 0, by: String(e.by || '') });
  }
  return out.sort((a, b) => a.turn - b.turn || a.action - b.action || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0));
}

// The pool at `turn`: { charge, last_used (null: never), regen_from, uses } — starts at charge.current; each use costs
// cost_per_use and restarts the regen clock; logic.regen (relic_regen_due) gives regen_amount back, never over the max.
export function relicState(def, uses, turn, { broken = false } = {}) {
  const c = def.relic.charge, regenL = def.relic.logic.regen;
  const st = { charge: c.current, last_used: null, regen_from: 0, broken: broken ? 1 : 0, ...c };
  const ctx = (t) => ({ relic: { ...st }, turn: t });
  const regenUpTo = (t) => {
    for (let guard = 0; guard < 100; guard++) {
      const due = st.regen_from + c.regen_delay_turns;
      if (due > t || !jsonLogic.apply(regenL, ctx(due))) break;
      st.charge = Math.min(c.max_capacity, st.charge + c.regen_amount);
      st.regen_from = due;
    }
  };
  for (const u of uses) {
    if (u.turn > turn) break;
    regenUpTo(u.turn);
    st.charge = Math.max(0, st.charge - c.cost_per_use);
    st.last_used = u.turn;
    st.regen_from = u.turn;
  }
  regenUpTo(turn);
  return { charge: st.charge, last_used: st.last_used, regen_from: st.regen_from, broken: st.broken, uses: uses.filter(u => u.turn <= turn).length };
}

const relicCtx = (def, state) => ({ ...def.relic.charge, ...state });
// May this hero fire the relic now? hero = { rep, dist }.
export const canActivate = (def, state, hero, turn) => !!jsonLogic.apply(def.relic.logic.can_activate, { relic: relicCtx(def, state), zone: def.relic.zone, hero, turn });
// Does the village fire it itself? village = { alarm: 0|1, foes_in_zone }.
export const autoActivate = (def, state, village, turn) => !!jsonLogic.apply(def.relic.logic.auto, { relic: relicCtx(def, state), zone: def.relic.zone, village, turn });
// Why not (for the UI line): the first failing piece, in the order a player would fix it.
export function whyNot(def, state, hero, turn) {
  const z = def.relic.zone, c = def.relic.charge;
  if (state.broken) return 'the relic is broken';
  if (hero.dist > z.radius) return `come within ${z.radius} hexes`;
  if (hero.rep < z.min_reputation) return `the village must trust you ${z.min_reputation} % (now ${hero.rep} %)`;
  if (state.charge < c.cost_per_use) return `charge ${state.charge}/${c.max_capacity} — it needs ${c.cost_per_use}`;
  if (state.last_used !== null && turn < state.last_used + c.cooldown_turns) return `ready again on turn ${state.last_used + c.cooldown_turns}`;
  return canActivate(def, state, hero, turn) ? null : 'not now';
}

// units: [{ id, dist (to the relic), friendly 0|1, hostile 0|1, race }] → { allies, foes } (id order).
export function relicSides(def, units) {
  const L = def.relic.logic, z = def.relic.zone;
  const pick = (l) => units.filter(u => { try { return !!jsonLogic.apply(l, { unit: u, zone: z }); } catch { return false; } }).map(u => u.id).sort();
  return { allies: pick(L.ally), foes: pick(L.foe) };
}

// The outcomes of one activation (pure, in op order):
//   { kind: 'token', on, stat, value, name, until, vs?, id }   the unit places it on itself (permanent)
//   { kind: 'rider', on, rider, value, name }                    a rule token (reflect / on_kill_heal / attack_wins_ties)
//   { kind: 'heal', on, value } · { kind: 'cleanse', on }
//   { kind: 'cast', on, effect, every, permanent } · { kind: 'bolt', on, effect }
//   { kind: 'banish', on, range } (the resolver picks the hex) · { kind: 'limit', on, card, max, until }
//   { kind: 'vision', on, radius, until } · { kind: 'night', until } · { kind: 'summon', npc | unit, count, turns, near }
//   { kind: 'walls', arcs: [{ quadrant, radius, gap }] }
// ctx = { allies, foes, chosen (a foe id or null), turn, seed (string), sha (hex hash) }
export function relicOutcomes(def, { allies, foes, chosen = null, turn, seed, sha }) {
  const roll = (tag, n) => parseInt(sha(`${seed}:${tag}`).slice(0, 8), 16) % n;
  const until = turn + RELIC_LOCK_TURNS;
  const target = chosen && foes.includes(chosen) ? chosen : null;
  const out = [];
  const each = (to) => to === 'allies' ? allies : to === 'foes' ? foes : to === 'target' ? (target ? [target] : []) : [];
  def.relic.ops.forEach((o, i) => {
    switch (o.op) {
      case 'token': for (const on of each(o.to)) {
        const stat = o.stat === 'random' ? RELIC_STATS[roll(`stat:${i}:${on}`, 4)] : o.stat;
        out.push({ kind: 'token', on, stat, value: o.value, name: o.name || def.name, until: o.until || 'destroyed', ...(o.vs ? { vs: o.vs } : {}), id: relicTokenId(stat, o.value) });
      } break;
      case 'rider': for (const on of each(o.to)) out.push({ kind: 'rider', on, rider: o.kind, value: o.value ?? 1, name: o.name || def.name }); break;
      case 'heal': for (const on of each(o.to)) out.push({ kind: 'heal', on, value: o.value }); break;
      case 'cleanse': for (const on of each(o.to)) out.push({ kind: 'cleanse', on }); break;
      case 'cast': for (const on of each(o.to)) out.push({ kind: 'cast', on, effect: o.effect, every: !!o.every, permanent: !!o.permanent }); break;
      case 'bolt': if (target) out.push({ kind: 'bolt', on: target, effect: o.effect }); break;
      case 'banish': for (const on of each(o.to)) out.push({ kind: 'banish', on, range: o.range }); break;
      case 'limit': for (const on of each(o.to)) out.push({ kind: 'limit', on, card: o.card, max: o.max, until }); break;
      case 'vision': for (const on of each(o.to)) out.push({ kind: 'vision', on, radius: o.radius, until }); break;
      case 'night': out.push({ kind: 'night', until }); break;
      case 'summon': out.push({ kind: 'summon', ...(o.npc ? { npc: o.npc } : { unit: o.unit }), count: o.count, turns: o.turns, near: o.near || 'relic' }); break;
      case 'walls': {
        const [lo, hi] = o.radius;
        out.push({ kind: 'walls', arcs: Array.from({ length: o.quadrants }, (_, k) => ({ quadrant: k, radius: lo + roll(`wall:${k}`, hi - lo + 1), gap: o.gap ?? 1 })) });
      } break;
    }
  });
  return out;
}

// A village's relic: { vid, q, r (the relic's hex), building, def } or null (an outpost has none). tplOf(village) = its
// template in the dimension's layout (js/villages.js villageTemplate).
export function relicOf(village, catalog, tplOf) {
  if (!village || !catalog?.buildings) return null;
  const t = tplOf(village);
  const l = (t?.layout || []).find(x => catalog.buildings[x.building]?.role === 'city_heart_relic');
  if (!l) return null;
  return { vid: village.id, q: village.q + l.at[0], r: village.r + l.at[1], building: l.building, def: catalog.buildings[l.building] };
}
export const inZone = (relic, at) => hexDist(relic, at) <= relic.def.relic.zone.radius;

// A token's `vs` (the Knights' "+6 Matter against Shadow / Chaos"): JsonLogic over { target: { alignment_pct } } — the
// token counts only against such a target (a wild monster has alignment 0: Chaos).
export const relicVsOk = (vs, alignmentPct) => { try { return !!jsonLogic.apply(vs, { target: { alignment_pct: alignmentPct } }); } catch { return false; } };
// The element a relic token sits on (Rule 24 strikes tokens by element): the relic's own when it feeds that stat, else
// the first element of the stat (elemToStat: id → stat).
export const relicTokenElem = (stat, relicElem, elemToStat) => elemToStat[relicElem] === stat ? relicElem : Object.keys(elemToStat).sort().find(e => elemToStat[e] === stat) || relicElem;
// Snapshot CSVs (2026-12-07): riders "kind:value,…", limits "EM:1:43,…" (card:max:until turn), use "turn:EM:EP".
export const ridersCsv = (list) => (list || []).map(x => `${x.kind}:${x.value}`).sort().join(',');
export const ridersOf = (csv) => Object.fromEntries(String(csv || '').split(',').filter(Boolean).map(x => { const [k, v] = x.split(':'); return [k, Number(v) || 0]; }));
export const limitsCsv = (list) => (list || []).map(x => `${x.card}:${x.max}:${x.until}`).sort().join(',');
export const limitsOf = (csv, turn) => String(csv || '').split(',').filter(Boolean).map(x => { const [card, max, until] = x.split(':'); return { card, max: Number(max), until: Number(until) }; }).filter(l => (l.card === 'EM' || l.card === 'EP') && turn < l.until);
export const useOf = (s, turn) => { const [t, em, ep] = String(s || '').split(':').map(Number); return t === turn ? { EM: em || 0, EP: ep || 0 } : { EM: 0, EP: 0 }; };
// Over the limit? → the card it becomes instead (EM → EP, EP → EM, both in place) or null.
export function limitSwap(code, limits, used) {
  for (const l of limits) if (l.card === code && (used[code] || 0) >= l.max) return code === 'EM' ? 'EP' : 'EM';
  return null;
}
// The killer of a unit from its damage list (the largest summed amount, ties by id — the same rule as dropDeathCard).
export function killerOf(list, victim = null, known = () => true) {
  const by = new Map();
  for (const d of list || []) if (d.amount > 0 && d.attacker && d.attacker !== victim && known(d.attacker)) by.set(d.attacker, (by.get(d.attacker) || 0) + d.amount);
  return [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] || null;
}
