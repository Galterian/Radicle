// Building fields (user 2026-12-29, items 11–13): a 4-hex field around three kinds of map building, outside villages.
//   library  — a building that teaches an effect (a school's `learn` power, a dungeon's Library): no unit enters a
//              field hex unless it has 20+ in THAT library's stat (its building bonus stat, user 2026-12-30; "an energy field").
//   shrine   — a building that teaches a skill (the `skill` power — every Shrine): only a Move action moves into a field
//              hex, not an Empty Move.
//   fortress — a building broken for a permanent bonus (a keep / fortress stat buy — NOT a Den / Lair / Hive, user 2026-12-31): only an
//              Attack action (an Attack aimed at the hex) moves into a field hex, not an Empty Move.
// A field hex is within FIELD_RADIUS of the building (its own hexes included). No field inside a village, on its road or by its gate,
// and a village's own buildings raise none (user: "4 hexes, not in villages"). Every unit is bound (villagers, monsters,
// summons too). A broken fortress / den raises no field until it stands again (`stands` below). Pure in the seed + the
// catalogs; the resolver (peer.mjs stepsAlong) and the browser (main.js, journeys + map tint) ask the same function.
// Map buildings only (2026-12-30, swarm-0034: a hired builder's Watchtower came in through the per-process overlay of
// made buildings — peers that heard of it at different times split on an Empty Move: 85 divergences).
import { buildingBonus } from './building-bonus.js';
import { mapFeatureAt } from './features.js';
import { villageAround } from './villages.js';
import { villageRoadAt, villageGateNear } from './wall-rules.js';
import { denAt } from './dens.js';

// radius 3 (user 2026-12-31: "from 5 hexes to 4 hexes" — the building's hex + 3 rings; was 4)
export const FIELD_RADIUS = 3, LIBRARY_STAT = 20;
export const FIELD_NAME = { library: 'energy field', shrine: 'shrine field', fortress: 'keep field' };

const _centre = new Map();   // `${seed}|q,r` → { kind, id, q, r, source } | null — the building ON that hex
const _fields = new Map();   // `${seed}|q,r` → [centre …] — every building whose field covers that hex (static part)
const key = (seed, q, r) => `${seed}|${q},${r}`;
// …nor within 2 hexes of a village gate (user 2026-12-31: "not to block the entrance of the village")
const inVillage = (seed, q, r) => !!villageAround(seed, q, r) || !!villageRoadAt(seed, q, r) || !!villageGateNear(seed, q, r, 2);

export const STAT_ORDER = ['vitality', 'world', 'matter', 'will'];
const libraryStatOf = (bonus) => { let st = null; try { st = bonus?.stat; } catch {} if (!st) return null; const ks = STAT_ORDER.filter(k => Number(st[k]) > 0); return ks.sort((x, y) => Number(st[y]) - Number(st[x]) || STAT_ORDER.indexOf(x) - STAT_ORDER.indexOf(y))[0] || null; };
export const STAT_LABEL = { vitality: 'Vitality', world: 'World', matter: 'Matter', will: 'Will' };
function centreAt(seed, q, r) {
  const k = key(seed, q, r);
  if (_centre.has(k)) return _centre.get(k);
  let c = null;
  const f = mapFeatureAt(seed, q, r);
  if (f && !f.part && f.kind !== 'wall' && f.kind !== 'bridge' && !inVillage(seed, q, r)) {
    // a Den / Lair / Hive raises NO field (user 2026-12-31: "should not behave like a Keep / Fortress — it should not
    // require an Attack"); only the building's own power decides
    const bonus = buildingBonus(seed, q, r, f), den = denAt(seed, q, r);
    const kind = den ? null : bonus?.power?.kind === 'fortress' ? 'fortress' : bonus?.dungeon || bonus?.power?.kind === 'learn' ? 'library' : bonus?.power?.kind === 'skill' ? 'shrine' : null;
    // a library's own stat (user 2026-12-30: "No Will of 20+ to reach the Library") = its building bonus stat (the largest)
    const ls = kind === 'library' ? libraryStatOf(bonus) : null;
    if (kind) c = { kind, id: den ? den.id : kind === 'fortress' ? `bld:${q},${r}` : `${kind}:${q},${r}`, q, r, source: f.label || f.id || kind, ...(den ? { den: 1 } : {}), ...(ls ? { stat: ls } : {}) };
  }
  if (_centre.size > 80000) _centre.clear();
  _centre.set(k, c);
  return c;
}

// The fields on (q, r): [{ kind, id, q, r, source, den? }], nearest building first. `stands(centre)` → false drops a
// fortress / den that is broken now (the caller's edits; default: fortressAt with `gone`, dens always stand).
export function fieldsAt(seed, q, r, { gone = null, stands = null } = {}) {
  const k = key(seed, q, r);
  let list = _fields.get(k);
  if (!list) {
    list = [];
    if (!inVillage(seed, q, r)) {
      const R = FIELD_RADIUS;
      for (let dq = -R; dq <= R; dq++) for (let dr = Math.max(-R, -dq - R); dr <= Math.min(R, -dq + R); dr++) {
        const c = centreAt(seed, q + dq, r + dr);
        if (c) list.push({ ...c, d: (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2 });
      }
      list.sort((a, b) => a.d - b.d || a.q - b.q || a.r - b.r);
    }
    if (_fields.size > 80000) _fields.clear();
    _fields.set(k, list);
  }
  if (!list.length) return list;
  return list.filter(c => c.kind !== 'fortress' || (stands ? stands(c) : c.den || !gone?.has?.(c.id)));   // a map fortress stands unless broken (its `bld:q,r` in gone)
}

// May a unit step onto (q, r) with action `code` ('A' tile Attack | 'M' | 'EM')? `stats` = its four stats now
// ({ vitality, world, matter, will }). → null (it may) | { kind, field, why, note } (it may not; `note` = the short
// vanishing text for the walker's screen, user 2026-12-30).
// Overlapping fields (user 2026-12-30, phone lair test): the NEAREST building's field alone rules the hex — a lair's keep
// field over a Shrine's left 18% of lairs with no enterable neighbour when every field barred.
// A library field (user 2026-12-30) takes 20+ in THAT library's stat (its building bonus stat; was: any one of the four).
export function fieldBars(seed, q, r, code, stats, opts = {}) {
  for (const f of fieldsAt(seed, q, r, opts).slice(0, 1)) {
    if (f.kind === 'library') {
      const need = f.stat ? [f.stat] : STAT_ORDER, best = Math.max(0, ...need.map(s => Number(stats?.[s]) || 0));
      if (best < LIBRARY_STAT) return { kind: f.kind, field: f, why: `the energy field of the ${f.source} — ${f.stat ? `${STAT_LABEL[f.stat]}` : 'a stat'} of ${LIBRARY_STAT}+ enters it (yours: ${best})`,
        note: `No ${f.stat ? STAT_LABEL[f.stat] : 'stat'} of ${LIBRARY_STAT}+ to reach the ${f.source}` };
    } else if (f.kind === 'shrine') {
      if (code !== 'M') return { kind: f.kind, field: f, why: `the field of the ${f.source} — only a Move enters it, not ${code === 'A' ? 'an Attack' : 'an Empty Move'}`, note: `No Move to reach the ${f.source}` };
    } else if (f.kind === 'fortress') {
      if (code !== 'A') return { kind: f.kind, field: f, why: `the field of the ${f.source} — only an Attack aimed at the hex enters it, not ${code === 'M' ? 'a Move' : 'an Empty Move'}`, note: `No Attack to reach the ${f.source}` };
    }
  }
  return null;
}
// The action a walker should use to step onto (q, r): 'M' into a shrine field, 'A' into a keep field, else `preferred`
// (a library field takes no action code — it needs the stat). Overlapping fields: the nearest alone.
export function fieldCode(seed, q, r, preferred, opts = {}) {
  for (const f of fieldsAt(seed, q, r, opts).slice(0, 1)) {   // the nearest field alone (as fieldBars)
    if (f.kind === 'shrine') return 'M';
    if (f.kind === 'fortress') return 'A';
  }
  return preferred;
}
