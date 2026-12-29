// Village raids (user 2026-11-29, village redesign R6 + R7). PURE: the seed, the turn and the world-edit ledger
// (ledgerEdits shape: edits carrying `by`, their author) — every peer reads the same raid. Planning only: nothing here
// is read by the resolver; the villagers' raid steps are their own plans (peer.mjs goal 'raid').
//
// The record (world edits):
//   vrd:<vid>:<n>   { v, n, turn, at, target: { kind: den | village, id, q, r, name }, party: [labels], lead, ask, allies? }
//                   written by the village's spawner hero (the one that keeps its units walking) when the GateKeeper
//                   prepares raid n — a later edit of the same id (the allies called at the march) replaces it
//   vrj:<vid>:<n>   { v, n, turn } — a hero's own: it joined (the GateKeeper's "Join the raid on …?")
//   vraa:<vid>:<n>:<label> { v, n, label, v2, turn } — a joined hero's own: it asked that unit (of village v2) along
//                   ("Join our raid on …?", 2026-12-25) — the unit marches as an ally of raid n
//   vrde:<vid>:<n>  { v, n, turn, result: success | failed | timeout } — the raid is over
//   vraid:<vid>:<n> { v, n, d: +10 } — a hero's own: it joined, survived the success → its relationship +10 (villageRep)
//   vally:<vid>:<n> { v, v2, d: −10 } — the trader + diplomat called village v2 in: the two villages −10 (diplomacyLedger)
//   vgone:<label>   { …, raid: '<vid>:<n>' } — a raider who fell on the raid: its slot is ready RAID respawn_turns later
// A raid is prepared when (a) a den within den_radius of the village is known (on the spawner's map) and not broken,
// or the village is at war with a village found; (b) the village is at full strength again (every resident slot
// filled — the fallen reborn — and, for a village with producers, the cap of 20); (c) cooldown_turns since the last
// raid ended; one raid at a time. It waits wait_turns for a hero to join, then marches with or without one.
import { villageResidents, villageWanderers, npcHasRole, villageCatalog, villageTemplate, villageById, villageRelations, WAR_BELOW, realmOf } from './js/villages.js';
import { densNear, denState } from './js/dens.js';
import { homeLabel } from './village-life.mjs';

const dist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
// Defaults; a village template's `raid` block (GameModels) overrides them.
export const RAID = {
  den_radius: 50, cooldown_turns: 50, wait_turns: 25,   // cooldown 50 (user 2026-12-05: a raid once per 50 turns; was 30)
  max_turns: 150, respawn_turns: 50, max_party: 6, reward: 10,
  ally_price: 10, ally_units: 3, ally_radius: 150,
  party_roles: ['quest_giver', 'storyteller', 'smith', 'wizard', 'builder', 'engineer', 'wanderer', 'fighter', 'mercenary', 'healer', 'trap_seeker', 'diplomat'],   // the leader first (2026-12-23: + the builder — towers by the target, peer raidTowerPlan — and the guild roles the ~v7 villages fill, so a raid finds its 6)
};
export function raidCfg(v, over = {}) {
  const t = villageTemplate(v);
  return { ...RAID, ...(t?.raid || {}), ...Object.fromEntries(Object.entries(over || {}).filter(([, x]) => x !== undefined && x !== null && x !== '')) };
}
const RX = /^(vrd|vrj|vrde):(vil:-?\d+,-?\d+):(\d+)$/;
// Every raid of a village: [{ n, rec, end, joiners: Map(hero id → edit) }], oldest first.
export function raidsOf(edits, vid) {
  const recs = new Map(), ends = new Map(), joins = new Map();
  for (const e of edits || []) {
    const m = RX.exec(String(e?.id || ''));
    if (!m || m[2] !== vid) continue;
    const n = Number(m[3]);
    if (m[1] === 'vrd') { const cur = recs.get(n); if (!cur || (e.at ?? 0) >= (cur.at ?? 0)) recs.set(n, e); }
    else if (m[1] === 'vrde') { const cur = ends.get(n); if (!cur || (e.turn ?? 0) < (cur.turn ?? 0)) ends.set(n, e); }
    else if (e.by) { (joins.get(n) || joins.set(n, new Map()).get(n)).set(e.by, e); }
  }
  return [...recs].map(([n, rec]) => ({ n, rec, end: ends.get(n) || null, joiners: joins.get(n) || new Map() })).sort((a, b) => a.n - b.n);
}
export const openRaid = (raids) => (raids || []).find(x => !x.end) || null;
// Every open raid of any village whose party (or allied contingent) holds `label` (a unit's home label).
export function raidOfUnit(edits, label) {
  const vids = new Set();
  for (const e of edits || []) { const m = RX.exec(String(e?.id || '')); if (m && m[1] === 'vrd') vids.add(m[2]); }
  for (const vid of [...vids].sort()) {
    const o = openRaid(raidsOf(edits, vid));
    if (!o) continue;
    if ((o.rec.party || []).includes(label)) return { ...o, vid, ally: false };
    const al = o.rec.allies;
    if (al && (al.labels || []).includes(label)) return { ...o, vid, ally: true };
    // a unit a joined hero asked along (2026-12-25): only while that hero is in the raid
    if ((edits || []).some(e => e?.id === `vraa:${vid}:${o.n}:${label}` && e.by && o.joiners.has(e.by))) return { ...o, vid, ally: true, asked: true };
  }
  return null;
}
// The unit that heads a village's raids (2026-12-25, outposts raid too): its gate post (the GateKeeper); an outpost has
// none — its fighter, else its quest giver, else its first resident. → the resident { label, npc, … } | null
export function raidHead(seed, v) {
  const res = villageResidents(seed, v), cat = villageCatalog();
  return res.find(r => r.post === 'gate') || res.find(r => cat?.npcs?.[r.npc]?.role === 'fighter') || res.find(r => cat?.npcs?.[r.npc]?.role === 'quest_giver') || res[0] || null;
}
// "I'll join you on the raid to …" — the target's words (a village by its name, a den / lair / hive as "the …")
export function raidJoinLine(t) {
  const n = String(t?.name || (t?.kind === 'den' ? 'the den' : 'that village'));
  return `I'll join you on the raid to ${t?.kind === 'den' && !/^the /i.test(n) ? `the ${n}` : n}!`;
}
// Is the cooldown over and no raid open? → true, or the reason why not.
export function raidSlotFree(raids, turn, cfg) {
  if (openRaid(raids)) return 'a raid is out';
  const last = [...(raids || [])].reverse().find(x => x.end);
  if (last && turn - (last.end.turn ?? 0) < cfg.cooldown_turns) return `the last raid ended on turn ${last.end.turn} (${cfg.cooldown_turns} turns' rest)`;
  return true;
}
// Full strength (condition b): every resident slot holds a living unit (a unit led away by a hero, `gone` null, does not
// block), and a village whose buildings produce is at its cap.
export function villageFull(seed, v, units, gone = new Map()) {
  const t = villageTemplate(v), cat = villageCatalog();
  if (!t) return false;
  const have = new Set((units || []).map(u => homeLabel(u.label)));
  const slotsOk = villageResidents(seed, v).every(r => have.has(r.label) || (gone instanceof Map && gone.get(r.label) === null));
  const produces = (t.layout || []).some(l => cat?.buildings?.[l.building]?.produces);
  return slotsOk && (!produces || (units || []).length >= (t.cap || v.cap || 20));
}
// The target (condition a): the nearest known den not broken within den_radius (past the village's own cleared disc),
// else the nearest found village at war. `known(q, r)`: on the spawner's map. → { kind, id, q, r, name, dist } | null.
export function pickRaidTarget(seed, v, edits, ledger, cfg, known = () => true) {
  const realm = realmOf(seed, ledger), mine = (id) => realm.any && realm.vassals.some(x => x.target === id && x.v === v.id && x.status === 'vassal');   // its vassals are never raided (2026-12-29)
  const dens = densNear(seed, v.q, v.r, cfg.den_radius, { full: true }).filter(d => d.dist > (v.clear_radius ?? 6) && known(d.q, d.r) && !denState(seed, d, edits).broken && !mine(d.id));
  if (dens.length) { const d = dens[0]; return { kind: 'den', id: d.id, q: d.q, r: d.r, name: d.source || 'the den', dist: d.dist }; }
  const war = villageRelations(seed, v, ledger).filter(x => x.war)[0];
  if (war) { const o = war.village, at = o.wall?.outer || { q: o.q, r: o.r }; return { kind: 'village', id: o.id, q: at.q, r: at.r, name: o.team, dist: Math.round(dist(v, o)) }; }
  return null;
}
// The party (user: "max 6 + the hero: the wanderer (if rescued), smith, wizard, engineer, quest giver+guard,
// storyteller+healer"; the quest giver + guard leads): [{ label, npc, role, name, q, r }] from the living units, leader
// first. The gate unit and the dragon never go. The wanderer goes only once a hero walked it home (`vhome:<label>`):
// it lives in the village then and marches as '<label>_h'.
export function raidParty(seed, v, units, edits, cfg) {
  const cat = villageCatalog(), out = [], taken = new Set();
  const home = new Set((edits || []).filter(e => typeof e?.id === 'string' && e.id.startsWith('vhome:')).map(e => e.id.slice(6)));
  for (const role of cfg.party_roles || []) {
    if (out.length >= cfg.max_party) break;
    if (role === 'wanderer') {
      const w = villageWanderers(seed, v).find(x => home.has(x.label));
      // phase D (2026-11-29): home again it is its village's trap seeker (GameModels npc rescued_from = the wanderer)
      const ts = w && Object.keys(cat?.npcs || {}).sort().find(id => cat.npcs[id]?.rescued_from === w.npc);
      if (w && !(edits || []).some(e => e?.id === `vrec:${w.label}_h`)) { const at = v.wall?.outer || v; out.push({ label: `${w.label}_h`, npc: ts || w.npc, role, name: w.name, q: at.q, r: at.r, rescued: true }); }
      continue;
    }
    const ok = (u) => !taken.has(u.label) && u.post !== 'gate' && u.post !== 'siege' && cat?.npcs?.[u.npc]?.role !== 'dragon';
    const u = (units || []).find(x => ok(x) && cat?.npcs?.[x.npc]?.role === role) || (units || []).find(x => ok(x) && npcHasRole(cat?.npcs?.[x.npc], role));
    if (u) { taken.add(u.label); out.push({ label: u.label, npc: u.npc, role, name: u.name, q: u.q, r: u.r }); }
  }
  return out;
}
// R7: the village the trader + diplomat calls in (paid with the two villages' relation, −ally_price): a found village
// at peace that stays at peace after the price (relation − price ≥ WAR_BELOW), within ally_radius of the target, not
// the target itself — the nearest to the raiding village. Only while the village's trader + diplomat lives.
export function allyVillage(seed, v, units, ledger, target, cfg) {
  const cat = villageCatalog();
  // an alliance pact (2026-12-29: "get involved when the other wants help"): the partner comes, free, no diplomat needed
  const realm = realmOf(seed, ledger);
  if (realm.any) {
    const ally = [...realm.pacts, ...realm.npcPacts].filter(p => p.kind === 'alliance' && (p.a === v.id || p.b === v.id)).map(p => villageById(seed, p.a === v.id ? p.b : p.a)).filter(o => o && o.id !== target?.id).sort((x, y) => dist(x, v) - dist(y, v))[0];
    if (ally) return { village: ally, relation: 100, pact: true };
  }
  if (!(units || []).some(u => npcHasRole(cat?.npcs?.[u.npc], 'diplomat'))) return null;
  const c = villageRelations(seed, v, ledger).filter(x => !x.war && x.relation - cfg.ally_price >= WAR_BELOW && x.village.id !== target?.id && dist(x.village, target || v) <= cfg.ally_radius)[0];
  return c ? { village: c.village, relation: c.relation } : null;
}
// Where the raid stands: gather (waiting for a hero, wait_turns) → march → success | failed (every raider fell, no
// joined hero left) | timeout (max_turns). `alive(label | hero id)` answers for the units / heroes now.
export function raidPhase(seed, raid, edits, turn, cfg, alive = () => true) {
  const r = raid.rec;
  if (raid.end) return raid.end.result || 'over';
  if (raidSuccess(seed, r, edits)) return 'success';
  const raiders = [...(r.party || []), ...(r.allies?.labels || [])];
  const fell = (l) => (edits || []).some(e => e?.id === `vgone:${l}` && (e.turn ?? 0) >= (r.turn ?? 0));
  const going = raid.joiners.size > 0 || turn >= (r.turn ?? 0) + cfg.wait_turns;
  if (going && raiders.length && raiders.every(fell) && ![...raid.joiners.keys()].some(alive)) return 'failed';
  if (turn >= (r.turn ?? 0) + cfg.max_turns) return 'timeout';
  return going ? 'march' : 'gather';
}
// Success: the den broken since the raid began / the enemy village's gate unit killed since.
export function raidSuccess(seed, rec, edits) {
  const t = rec?.target;
  if (!t) return false;
  if (t.kind === 'den') {
    const b = denState(seed, { q: t.q, r: t.r }, edits).broken;
    if (b && (b.turn ?? 0) >= (rec.turn ?? 0)) return true;
    return (edits || []).some(e => e?.id === `vvas:den:${t.q},${t.r}` && (e.turn ?? 0) >= (rec.turn ?? 0));   // converted into a vassal (2026-12-29)
  }
  const o = villageById(seed, t.id), gate = o && raidHead(seed, o);   // its GateKeeper (an outpost: its fighter — 2026-12-25)
  if (!gate) return false;
  return (edits || []).some(e => typeof e?.id === 'string' && e.id.startsWith('vgone:') && homeLabel(e.id.slice(6)) === gate.label && (e.turn ?? 0) >= (rec.turn ?? 0));
}
// The next raid number of a village.
export const nextRaidNo = (raids) => (raids || []).reduce((a, x) => Math.max(a, x.n), 0) + 1;
