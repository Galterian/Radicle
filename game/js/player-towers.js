// Player towers and hire terms (user spec 2026-11-30, memory project_hired_builder_towers). Pure, used by
// peer.mjs (resolver, hero, hired builder) and the browser (object card).
//
//  - A hired Builder builds TOWERS for the hero who hired it: at most PTOWER_MAX of that hero's towers stand at
//    once (any lost tower frees a slot, however it fell). A tower is a real tower: once a turn it throws a stone at
//    the nearest enemy of its owner within PTOWER_RANGE (1 damage, like a village tower — R8), PTOWER_HP hit points
//    (an enemy's Attack on it from next to it, or a siege shot, wears it down).
//  - It is torn down like a fortress: stat-buy PTOWER_VALUE. Its element is picked at build time from the build
//    record (owner, hex, action), so every peer agrees; the element's stat is the one the stat buy banks.
//  - A hired Builder raises at most HIRE_WALLS wall hexes per hire (a new hire starts again from 0).
//  - EVERY hired NPC serves HIRE_TURNS turns from the hire, then it leaves its hero's party and walks home.
//
// World edits: the builder's `made:q,r` { made: <payload below> } (made.bonus.tower = { owner, elem, ... }), the
// hitters' `ptwr:q,r#<action>:<label>` { d: 1 }, a fallen / torn-down tower `bld:q,r` gone + `made:q,r` gone.
// The hire record is the hero's `vrec:<label>` { turn, at, by_hire | by_quest }, ended by a newer `vrec:<label>`
// { ended: <turn> } (the ledger keeps the newest per author and id).

export const PTOWER_MAX = 3;
export const PTOWER_VALUE = 40;
export const PTOWER_HP = 4;
export const PTOWER_RANGE = 4;
export const HIRE_TURNS = 100;
export const HIRE_WALLS = 30;

// A build entry of a builder's menu (GameModels npc.builds[]) that raises a player tower.
export const isTowerBuild = (b) => !!b && !b.wall && (b.tower === true || b.id === 'tower');

// The element of a new tower: deterministic from the build record. `elemIds`: the element ids that feed a stat.
export function ptowerElem(sha, elemIds, { owner, q, r, at }) {
  const list = [...(elemIds || [])].sort();
  if (!list.length) return null;
  return list[parseInt(sha(`ptower:${owner}:${q},${r}:${at}`).slice(0, 8), 16) % list.length];
}

// The world-edit payload of a player tower (a fortress building that shoots).
export function ptowerMade({ def, npcName, owner, ownerName, elem, elemName, stat }) {
  const statName = stat ? stat[0].toUpperCase() + stat.slice(1) : '?';
  const who = ownerName || 'its hero';
  return {
    label: `${def?.name || 'Watchtower'} (${elemName || elem})`,
    path: def?.sprites?.base || '',
    desc: `${def?.text ? `${def.text} ` : ''}Raised by a hired ${npcName || 'Builder'} for ${who}. A tower of ${elemName || elem}: once a turn it throws a stone at the nearest enemy of ${who} within ${PTOWER_RANGE} hexes (1 damage); ${PTOWER_HP} HP — an enemy's Attack from next to it or a siege shot wears it down. Tear it down like a fortress: stat-buy ${PTOWER_VALUE} ${statName} — emit ${elemName || elem} (Posture / Empty Posture) within 1 hex.`,
    biome: '',
    made_by: 'npc_builder',
    bonus: { power: { kind: 'fortress', stat, value: PTOWER_VALUE }, tower: { owner, owner_name: ownerName || '', elem, hp: PTOWER_HP, range: PTOWER_RANGE } },
  };
}

// id → edit, a gone edit beating a standing one, then the latest `at` (peer.mjs worldLens's rule).
function byId(edits) {
  if (edits instanceof Map) return edits;
  const m = new Map();
  for (const e of edits || []) {
    if (!e || typeof e.id !== 'string') continue;
    const cur = m.get(e.id);
    if (!cur || (e.gone && !cur.gone) || (!!e.gone === !!cur.gone && (e.at ?? 0) >= (cur.at ?? 0))) m.set(e.id, e);
  }
  return m;
}
// Hits on the tower at q,r since it was made (`ptwr:` edits later than the made edit).
export function ptowerHits(edits, q, r, madeAt) {
  let n = 0;
  for (const e of byId(edits).values()) if (typeof e?.id === 'string' && e.id.startsWith(`ptwr:${q},${r}#`) && (e.at ?? 0) > (madeAt ?? -Infinity)) n += Number(e.d) || 1;
  return n;
}
// Every standing player tower: [{ q, r, owner, owner_name, elem, stat, value, hp, at, label }] sorted by hex.
export function playerTowers(edits) {
  const m = byId(edits), out = [];
  for (const e of m.values()) {
    const mm = typeof e?.id === 'string' && /^made:(-?\d+),(-?\d+)$/.exec(e.id);
    const tw = mm && !e.gone ? e.made?.bonus?.tower : null;
    if (!tw || typeof tw.owner !== 'string') continue;
    const q = Number(mm[1]), r = Number(mm[2]);
    if (m.get(`bld:${q},${r}`)?.gone) continue;
    const hp = Math.max(0, (tw.hp || PTOWER_HP) - ptowerHits(m, q, r, e.at));
    if (hp <= 0) continue;
    out.push({ q, r, owner: tw.owner, owner_name: tw.owner_name || '', elem: tw.elem, stat: e.made.bonus.power?.stat, value: e.made.bonus.power?.value, hp, hp_max: tw.hp || PTOWER_HP, range: tw.range || PTOWER_RANGE, at: e.at ?? 0, label: e.made.label || 'Tower' });
  }
  return out.sort((a, b) => a.q - b.q || a.r - b.r);
}
export const towersOf = (towers, owner) => (towers || []).filter(t => t.owner === owner);
// A hex that once held a fallen tower / broken building stays unbuildable for a tower (a gone edit beats a new one).
export const towerHexSpent = (edits, q, r) => { const m = byId(edits); return !!(m.get(`bld:${q},${r}`)?.gone || m.get(`made:${q},${r}`)?.gone); };
// The tower's target: the nearest of `cands` ({ id, q, r, life }) within its range; ties the weaker, then the id.
export function ptowerTarget(tower, cands) {
  const d = (c) => (Math.abs(tower.q - c.q) + Math.abs(tower.r - c.r) + Math.abs(tower.q + tower.r - c.q - c.r)) / 2;
  return [...(cands || [])].filter(c => Number.isInteger(c?.q) && (c.life ?? 1) > 0 && d(c) <= (tower.range || PTOWER_RANGE))
    .sort((a, b) => d(a) - d(b) || (a.life ?? 0) - (b.life ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] || null;
}

// ---- hire terms ----
// The hero's hire record of the villager `label` (its `vrec:` edit; the newest when the list holds several).
export function hireRec(edits, label) {
  let best = null;
  for (const e of edits instanceof Map ? edits.values() : edits || []) if (e?.id === `vrec:${label}` && (!best || (e.at ?? 0) >= (best.at ?? 0))) best = e;
  return best;
}
// A paid hire (the hire talk, or a quest's allies reward) — not an escort / homeward walk / spy mission.
export const isPaidHire = (rec) => !!rec && !rec.ended && (!!rec.by_hire || !!rec.by_quest);
export const hireStartTurn = (rec, roundsPerTurn = 3) => Number.isInteger(rec?.turn) ? rec.turn : Math.floor((rec?.at ?? 0) / Math.max(1, roundsPerTurn));
export const hireUntil = (rec, roundsPerTurn = 3, turns = HIRE_TURNS) => hireStartTurn(rec, roundsPerTurn) + turns;
export const hireOver = (rec, turn, roundsPerTurn = 3, turns = HIRE_TURNS) => isPaidHire(rec) && turn >= hireUntil(rec, roundsPerTurn, turns);
// The wall hexes I (a hired builder) raised since my hire's action `hireAt`.
export const wallsThisHire = (myEdits, hireAt) => (myEdits || []).filter(e => typeof e?.id === 'string' && e.id.startsWith('made:') && !e.gone && e.made?.kind === 'wall' && (e.at ?? 0) >= (hireAt ?? 0)).length;
