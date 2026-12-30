// Building fields (user 2026-12-29, items 11–13): a 4-hex field around three kinds of map building, outside villages.
//   library  — a building that teaches an effect (a school's `learn` power, a dungeon's Library): no unit enters a
//              field hex unless one of its four stats is LIBRARY_STAT (20) or more ("an energy field").
//   shrine   — a building that teaches a skill (the `skill` power — every Shrine): only a Move action moves into a field
//              hex, not an Empty Move.
//   fortress — a building broken for a permanent bonus (a keep / fortress stat buy, a Den / Lair / Hive): only an
//              Attack action (an Attack aimed at the hex) moves into a field hex, not an Empty Move.
// A field hex is within FIELD_RADIUS of the building (its own hexes included). No field inside a village or on its road,
// and a village's own buildings raise none (user: "4 hexes, not in villages"). Every unit is bound (villagers, monsters,
// summons too). A broken fortress / den raises no field until it stands again (`stands` below). Pure in the seed + the
// catalogs; the resolver (peer.mjs stepsAlong) and the browser (main.js, journeys + map tint) ask the same function.
// Map buildings only (2026-12-30, swarm-0034: a hired builder's Watchtower came in through the per-process overlay of
// made buildings — peers that heard of it at different times split on an Empty Move: 85 divergences).
import { buildingBonus } from './building-bonus.js';
import { mapFeatureAt } from './features.js';
import { villageAround } from './villages.js';
import { villageRoadAt } from './wall-rules.js';
import { denAt } from './dens.js';

export const FIELD_RADIUS = 4, LIBRARY_STAT = 20;
export const FIELD_NAME = { library: 'energy field', shrine: 'shrine field', fortress: 'keep field' };

const _centre = new Map();   // `${seed}|q,r` → { kind, id, q, r, source } | null — the building ON that hex
const _fields = new Map();   // `${seed}|q,r` → [centre …] — every building whose field covers that hex (static part)
const key = (seed, q, r) => `${seed}|${q},${r}`;
const inVillage = (seed, q, r) => !!villageAround(seed, q, r) || !!villageRoadAt(seed, q, r);

function centreAt(seed, q, r) {
  const k = key(seed, q, r);
  if (_centre.has(k)) return _centre.get(k);
  let c = null;
  const f = mapFeatureAt(seed, q, r);
  if (f && !f.part && f.kind !== 'wall' && f.kind !== 'bridge' && !inVillage(seed, q, r)) {
    const bonus = buildingBonus(seed, q, r, f), den = denAt(seed, q, r);
    const kind = den || bonus?.power?.kind === 'fortress' ? 'fortress' : bonus?.dungeon || bonus?.power?.kind === 'learn' ? 'library' : bonus?.power?.kind === 'skill' ? 'shrine' : null;
    if (kind) c = { kind, id: den ? den.id : kind === 'fortress' ? `bld:${q},${r}` : `${kind}:${q},${r}`, q, r, source: f.label || f.id || kind, ...(den ? { den: 1 } : {}) };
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
// ({ vitality, world, matter, will }). → null (it may) | { kind, field, why } (it may not — the first field that bars it).
export function fieldBars(seed, q, r, code, stats, opts = {}) {
  for (const f of fieldsAt(seed, q, r, opts)) {
    if (f.kind === 'library') {
      const best = Math.max(0, ...['vitality', 'world', 'matter', 'will'].map(s => Number(stats?.[s]) || 0));
      if (best < LIBRARY_STAT) return { kind: f.kind, field: f, why: `the energy field of the ${f.source} — a stat of ${LIBRARY_STAT}+ enters it (yours: ${best} at most)` };
    } else if (f.kind === 'shrine') {
      if (code !== 'M') return { kind: f.kind, field: f, why: `the field of the ${f.source} — only a Move enters it, not ${code === 'A' ? 'an Attack' : 'an Empty Move'}` };
    } else if (f.kind === 'fortress') {
      if (code !== 'A') return { kind: f.kind, field: f, why: `the field of the ${f.source} — only an Attack aimed at the hex enters it, not ${code === 'M' ? 'a Move' : 'an Empty Move'}` };
    }
  }
  return null;
}
// The action a walker should use to step onto (q, r): 'M' into a shrine field, 'A' into a keep field, else `preferred`
// (a library field takes no action code — it needs the stat). Two fields wanting different codes: the nearest wins.
export function fieldCode(seed, q, r, preferred, opts = {}) {
  for (const f of fieldsAt(seed, q, r, opts)) {
    if (f.kind === 'shrine') return 'M';
    if (f.kind === 'fortress') return 'A';
  }
  return preferred;
}
