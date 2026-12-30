// Vassals and the empire (user 2026-12-29, items 9 and 14). Pure in the world-edit ledger; the callers inject the
// village rulers, relationships and the hash (no import of villages.js — it imports this file).
//
// A converting stat buy (by a raid of a village that has a ruler, or by the ruler himself) makes a lair / den / hive or
// an outpost the VASSAL of that village instead of breaking it: `vvas:<target>` { kind: 'den' | 'outpost', v: the lord
// village, lord: its ruler then, turn, at } in the converter's edits (the latest per target counts).
//   - destroyed after that (a `dden:` break of the den at or after the conversion) → free for good (item 14; a rebuilt
//     den is not a vassal).
//   - the ruler changes (a new one, or none): an outpost stays the village's vassal when its relationship with the new
//     ruler is at least VASSAL_OUTPOST_MIN, else it declares independence; of the monster yards converted under the old
//     ruler HALF declare independence and the other half stay LOYAL to the old ruler personally — it may "Call to duty":
//     they attack the village at once (`vduty:<vid>#<n>` { v, turn } in the old ruler's edits, VASSAL_DUTY_TURNS long).
// A vassal never attacks its lord, the village's people or its allies; the village's raids never target it. Once per
// VASSAL_PERIOD turns a third of a village's vassals declare they join its raids, and one of them pays the ruler a
// tribute (a creature card of its monsters). Villages with the same ruler are allied (the empire, EMPIRE_MIN).
export const VASSAL_RANGE = 40, VASSAL_PERIOD = 200, VASSAL_OUTPOST_MIN = 50, VASSAL_DUTY_TURNS = 30, EMPIRE_MIN = 90;
// Outposts at any range (user 2026-12-30; lairs / dens / hives keep VASSAL_RANGE): asked by word, an outpost farther
// than VASSAL_RANGE from the ruler's village takes CONVERT_FAR_PENALTY % off the relationship per CONVERT_FAR_STEP
// hexes beyond it (half up) — the farther, the less it bows without a fight. Stat buys and surrenders: no penalty.
export const CONVERT_FAR_STEP = 10, CONVERT_FAR_PENALTY = 1;
export const convertPenalty = (d) => Number.isFinite(d) && d > VASSAL_RANGE ? Math.round((d - VASSAL_RANGE) / CONVERT_FAR_STEP) * CONVERT_FAR_PENALTY : 0;

const editsOf = (u) => { let e = []; try { e = JSON.parse(u?.world_edits_json || '[]'); } catch {} return Array.isArray(e) ? e : []; };
// → Map target → { target, kind, v, lord, turn, at, by } (the latest conversion of each target)
export function vassalRecords(ledger) {
  const out = new Map();
  for (const u of ledger || []) for (const e of editsOf(u)) {
    if (typeof e?.id !== 'string' || !e.id.startsWith('vvas:') || !e.v || !e.lord || !Number.isInteger(e.turn)) continue;
    const target = e.id.slice(5), cur = out.get(target);
    if (!cur || (e.at ?? 0) > cur.at || ((e.at ?? 0) === cur.at && u.peer_id < cur.by)) out.set(target, { target, kind: e.kind === 'outpost' ? 'outpost' : 'den', v: e.v, lord: e.lord, turn: e.turn, at: e.at ?? 0, by: u.peer_id });
  }
  return out;
}
// The den breaks: 'q,r' → [turn …] (`dden:q,r` edits)
function denBreaks(ledger) {
  const out = new Map();
  for (const u of ledger || []) for (const e of editsOf(u)) {
    const m = typeof e?.id === 'string' && /^dden:(-?\d+,-?\d+)$/.exec(e.id);
    if (m && Number.isInteger(e.turn)) (out.get(m[1]) || out.set(m[1], []).get(m[1])).push(e.turn);
  }
  return out;
}
// Every vassal's status now: [{ target, kind, v, lord, status: 'vassal' | 'loyal' | 'free', why }]. rulerOf(vid) → the
// ruler's peer id | null; relOf(outpostVid, peer) → that peer's relationship with the outpost (%); hash(str) → uint.
export function vassalsNow(ledger, { rulerOf, relOf, hash }) {
  const recs = [...vassalRecords(ledger).values()].sort((a, b) => (a.target < b.target ? -1 : 1));
  const breaks = denBreaks(ledger), out = [], loyalGroups = new Map();
  for (const r of recs) {
    if (r.kind === 'den' && (breaks.get(r.target.replace(/^den:/, '')) || []).some(t => t >= r.turn)) { out.push({ ...r, status: 'free', why: 'destroyed' }); continue; }
    const ruler = rulerOf(r.v) || null;
    if (ruler === r.lord) { out.push({ ...r, status: 'vassal', why: '' }); continue; }
    if (r.kind === 'outpost') {
      const rel = ruler ? relOf(r.target, ruler) : -1;
      out.push(ruler && rel >= VASSAL_OUTPOST_MIN ? { ...r, lord: ruler, status: 'vassal', why: `the new ruler stands at ${rel}%` } : { ...r, status: 'free', why: ruler ? `independent — the new ruler stands at ${rel}%` : 'independent — no ruler' });
      continue;
    }
    const k = `${r.v}|${r.lord}`;
    (loyalGroups.get(k) || loyalGroups.set(k, []).get(k)).push(r);
  }
  for (const list of loyalGroups.values()) {   // half stay loyal to the old ruler, half declare independence
    const sorted = [...list].sort((a, b) => hash(`${a.target}:${a.lord}:loyal`) - hash(`${b.target}:${b.lord}:loyal`) || (a.target < b.target ? -1 : 1));
    const keep = Math.ceil(sorted.length / 2);
    sorted.forEach((r, i) => out.push(i < keep ? { ...r, status: 'loyal', why: 'loyal to its old ruler' } : { ...r, status: 'free', why: 'independent — the ruler changed' }));
  }
  return out.sort((a, b) => (a.target < b.target ? -1 : 1));
}
const villageVassals = (now, vid) => now.filter(x => x.v === vid && x.status === 'vassal');
// The vassals of village vid that join its raids in period n (a third, at least one when it has any).
export function joiningVassals(now, vid, n, hash) {
  const list = villageVassals(now, vid).sort((a, b) => hash(`${a.target}:join:${n}`) - hash(`${b.target}:join:${n}`) || (a.target < b.target ? -1 : 1));
  return new Set(list.slice(0, list.length ? Math.max(1, Math.round(list.length / 3)) : 0).map(x => x.target));
}
// The one vassal of village vid that pays the tribute of period n (or null).
export function tributeVassal(now, vid, n, hash) {
  const list = villageVassals(now, vid).sort((a, b) => (a.target < b.target ? -1 : 1));
  return list.length ? list[hash(`${vid}:tribute:${n}`) % list.length] : null;
}
// Is a "Call to duty" of the old ruler `lord` on village vid live on `turn`? (`vduty:` edits in its own list)
export function dutyCalled(ledger, lord, vid, turn) {
  const u = (ledger || []).find(x => x.peer_id === lord);
  return editsOf(u).some(e => typeof e?.id === 'string' && e.id.startsWith(`vduty:${vid}#`) && Number.isInteger(e.turn) && turn >= e.turn && turn - e.turn < VASSAL_DUTY_TURNS);
}
// ---- pacts between rulers (user 2026-12-29: "the ruler of a village may sign an Empire pact (they are beneath you), a
// Vassalage pact (you are beneath them), an Alliance pact (no attacks, get involved when the other wants help)") ----
// Each signer writes its half, `vpact:<vid a>|<vid b>` { v: its village, v2: the other, kind, with, turn, at } (the pair
// sorted); kind 'none' ends it. A pact holds while both halves agree (empire ↔ vassalage, alliance ↔ alliance) and both
// signers still rule their villages. → [{ a, b, kind: 'alliance' | 'empire', over?: a }] (empire: `over` rules over the other)
export const PACT_KINDS = ['empire', 'vassalage', 'alliance'];
const mirror = { empire: 'vassalage', vassalage: 'empire', alliance: 'alliance' };
export function pactsNow(ledger, rulerOf) {
  const halves = new Map();   // pair → Map author → latest edit
  for (const u of ledger || []) for (const e of editsOf(u)) {
    if (typeof e?.id !== 'string' || !e.id.startsWith('vpact:') || !e.v || !e.v2) continue;
    const k = e.id.slice(6), m = halves.get(k) || halves.set(k, new Map()).get(k), cur = m.get(u.peer_id);
    if (!cur || (e.at ?? 0) > (cur.at ?? 0)) m.set(u.peer_id, e);
  }
  const out = [];
  for (const [k, m] of [...halves].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const [a, b] = k.split('|'), ra = rulerOf(a), rb = rulerOf(b);
    if (!ra || !rb || ra === rb) continue;   // the same ruler: the empire holds without a pact
    const ea = m.get(ra), eb = m.get(rb);
    if (!ea || !eb || ea.v !== a || eb.v !== b || !PACT_KINDS.includes(ea.kind) || mirror[ea.kind] !== eb.kind) continue;
    out.push(ea.kind === 'alliance' ? { a, b, kind: 'alliance' } : { a, b, kind: 'empire', over: ea.kind === 'empire' ? a : b });
  }
  return out;
}
