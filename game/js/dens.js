// Dens, lairs and hives (user 2026-11-29, village redesign R5). A den is a map dungeon (js/building-bonus.js
// dungeonAt) whose name says a beast lives there — "Lair (Goblin)", "Lair (Harpy nest)", a den, a hive, a burrow.
// PURE (seed, q, r) + the world-edit ledger, so the resolver, every peer and every browser agree:
//   guardians  2–3 monsters (hash of the seed + hex), labels den_<q>_<r>_<i> (a minus as 'm') — the den's own; a hero
//              who uncovers the den (or the spawner of a raid marching on it) starts them asleep beside it, home = the den
//   fallen     a guardian seen dead: `dgone:<label>` { den: 'q,r', turn } (the hero who sees it first records it)
//   broken     every guardian fallen AND a raider (a village raid party member, or a hero who joined that raid)
//              stood on the den hex for one action: `dden:q,r` { q, r, turn, by_raid } — for good: the den spawns
//              no lurkers and no guardians again, its card says so.
import { hash32 } from './map.js';
import { dungeonAt, onBuildingBonusClear } from './building-bonus.js';

export const DEN = /\bden\b|lair|hive|\bnest\b|burrow|warren/i;
export const DEN_GUARDS_MIN = 2, DEN_GUARDS_MAX = 3;
const mix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0; h ^= h >>> 16; return h >>> 0; };
const roll = (seed, salt) => mix(hash32(`${seed}:den:${salt}`));
// The den on (q, r) — { id: 'den:q,r', q, r, source } — or null (a plain dungeon / cave is no den).
export function denAt(seed, q, r) {
  const dg = dungeonAt(seed, q, r);
  return dg && DEN.test(dg.source || '') ? { id: `den:${q},${r}`, q, r, source: dg.source } : null;
}
export const denLabel = (q, r, i) => `den_${q}_${r}_${i}`.replace(/-/g, 'm');
// The den's guardians: [{ label, creature_id, i }] — `creatures` the sorted wild-monster ids (peer.mjs WILD_MONSTERS);
// without them (a browser) only the labels and the count.
export function denGuardians(seed, den, creatures = []) {
  if (!den) return [];
  const n = DEN_GUARDS_MIN + (roll(seed, `n:${den.q},${den.r}`) % (DEN_GUARDS_MAX - DEN_GUARDS_MIN + 1));
  return Array.from({ length: n }, (_, i) => ({ i, label: denLabel(den.q, den.r, i), creature_id: creatures.length ? creatures[roll(seed, `c:${den.q},${den.r}:${i}`) % creatures.length] : null }));
}
// The den's state from world edits (any iterable of edit objects): { broken: the `dden:` edit | null, fallen: Set of
// guardian labels, cleared: every guardian fallen }.
export function denState(seed, den, edits) {
  const gs = denGuardians(seed, den), labels = new Set(gs.map(g => g.label));
  let broken = null;
  const fallen = new Set();
  for (const e of edits || []) {
    const id = typeof e?.id === 'string' ? e.id : '';
    if (id === `dden:${den.q},${den.r}`) { if (!broken || (e.turn ?? 0) < (broken.turn ?? 0)) broken = e; }
    else if (id.startsWith('dgone:') && labels.has(id.slice(6))) fallen.add(id.slice(6));
  }
  return { broken, fallen, cleared: gs.length > 0 && gs.every(g => fallen.has(g.label)), guardians: gs };
}
// Dens within `radius` of (q, r), nearest first (memoised per seed + centre + radius — the map is pure).
// 2026-12-09: the dens of each 16×16 (q, r) chunk are found once (_chunk) — the old per-centre disc scan re-ran 7–11 k
// denAt calls every time a unit stepped (the top stall of the ~v5 unit hosts). Same set, same order (sorted below).
const _near = new Map(), _chunk = new Map(), CH = 16;
function densOfChunk(seed, cq, cr) {
  const k = `${seed}|${cq},${cr}`;
  let list = _chunk.get(k);
  if (list) return list;
  list = [];
  for (let q = cq * CH; q < cq * CH + CH; q++) for (let r = cr * CH; r < cr * CH + CH; r++) { const d = denAt(seed, q, r); if (d) list.push(d); }
  if (_chunk.size > 20000) _chunk.clear();
  _chunk.set(k, list);
  return list;
}
// opts.budgetMs (hero knowledge / parley only — never the resolver): scan new chunks for at most that long and return
// the dens of the chunks known so far (not memoised while partial) — the first cold call (radius 60 ≈ 64 chunks, ~4 s)
// froze a hero long enough to make its reveal late (swarm-0312 divergence).
export function densNear(seed, q, r, radius = 50, opts = null) {
  const k = `${seed}|${q},${r}|${radius}`;
  if (_near.has(k)) return _near.get(k);
  const out = [];
  const fl = (x) => Math.floor(x / CH);
  const until = opts?.budgetMs > 0 ? Date.now() + opts.budgetMs : Infinity;
  let partial = false;
  for (let cq = fl(q - radius); cq <= fl(q + radius); cq++) for (let cr = fl(r - radius); cr <= fl(r + radius); cr++) {
    if (!_chunk.has(`${seed}|${cq},${cr}`) && Date.now() > until) { partial = true; continue; }
    for (const d of densOfChunk(seed, cq, cr)) {
      const dq = d.q - q, dr = d.r - r, dist = Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
      if (dist <= radius) out.push({ ...d, dist });
    }
  }
  out.sort((a, b) => a.dist - b.dist || a.q - b.q || a.r - b.r);
  if (partial) return out;
  if (_near.size > 64) _near.clear();
  _near.set(k, out);
  return out;
}
export const clearDenMemo = () => { _near.clear(); _chunk.clear(); };
onBuildingBonusClear(clearDenMemo);   // a new catalog / building skill / fortress config can change which hexes are dens
// The card line of a den (browser + peer): who guards it, who fell, broken or not.
export function denCardText(seed, den, edits, nameOf = () => '') {
  const st = denState(seed, den, edits);
  if (st.broken) return `Den — BROKEN on turn ${st.broken.turn ?? '?'}${st.broken.by_raid ? ` by the raid of ${st.broken.by_raid}` : ''}. Nothing lairs here any more: no guardians, no lurkers.`;
  const names = st.guardians.map(g => nameOf(g) || 'a beast');
  return `Den — ${st.guardians.length} guardians lair here (${names.join(', ')}); ${st.fallen.size ? `${st.fallen.size} fallen` : 'none fallen yet'}. `
    + `Break it: kill every guardian, then a raider (a village raid party, or a hero who joined the raid) stands on it for one action — it never spawns again.`;
}
