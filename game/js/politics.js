// The political game (user 2026-12-29, items 3, 4, 6, 7, 10). Pure in the world-edit ledger ([{ peer_id,
// world_edits_json }], the shape villageRep reads) — peer.mjs writes the edits, villageRep and the browser read them.
//
// Pretenders: the heroes of the ledger ranked by their relationship with a village; the Hearth shows the top
// PRETENDERS_SHOWN (item 3).
// Words spread in a village (told to one of its people; heard by that village only — decision 2026-12-29), each a
// `vpol:<vid>:<n>` edit { v, kind, about, about_name, turn } in the teller's own edits:
//   lie      "{pretender} says that …"   teller −1 at once; the pretender −5 unless caught within POL_WINDOW turns;
//                                         caught → the pretender is clear and the teller −5 more.
//   promise  "{pretender} promises …"    teller −1 at once; the pretender −3 unless it fulfils (a quest done for that
//                                         village or a raid of it won) within POL_WINDOW; fulfilled → the teller −3 more.
//   slander  (I killed {pretender})      the pretender −15 (villain), the teller +5 (hero) — unless the pretender
//                                         comes back and refutes it within POL_WINDOW: then it +5 and the teller −15.
//   vlie     a lie about another village (v2): the two villages −5 (diplomacyLedger) unless caught in time; the teller
//                                         −1 at once with v, −5 more when caught (item 7, "the same mechanics").
// Telling any of them needs more than POL_MIN_REL % with that village (peer.mjs checks it when it writes).
// Caught: the one it is about refutes it to a villager of that village (`vref:<vid>:<teller>:<vpol id>` { v, turn } in
// its own edits; for a vlie any hero but the teller may) or its detective — a Trap Seeker it sent — reached the village
// (`vdet:<vid>:<n>` { v, turn } in the sender's edits: it catches every lie / slander about the sender told there before
// it arrived, and every vlie). Two tellers simply add (decision 2026-12-29). A pretender who is a guild Master pays −1
// more for each of these negatives (item 7: "many thrones = more vulnerable").
// Penalties land at once and are undone when caught — after the window that is exactly "−5 if unrevealed in time".
// Relation epoch (item 10): a village whose Hearth was destroyed forgets every relation edit older than the fall.
export const POL_WINDOW = 200, POL_MIN_REL = 60, PRETENDERS_SHOWN = 6;
export const POL = {
  lie: { teller: -1, about: -5, caught_teller: -5 },
  promise: { teller: -1, about: -3, kept_teller: -3 },
  slander: { teller: 5, about: -15, refuted_teller: -15, refuted_about: 5 },
  vlie: { teller: -1, pair: -5, caught_teller: -5 },
  master: -1,
};
export const POL_KINDS = Object.keys(POL).filter(k => k !== 'master');

const editsOf = (u) => { let e = []; try { e = JSON.parse(u?.world_edits_json || '[]'); } catch {} return Array.isArray(e) ? e : []; };
const inWindow = (t, t0) => Number.isInteger(t) && Number.isInteger(t0) && t >= t0 && t - t0 <= POL_WINDOW;

// Every word spread in village vid: [{ teller, id, e, caught: turn|null, kept: turn|null }]. A vlie counts in the village
// it was told to (`v`).
export function polWords(ledger, vid) {
  const words = [], refs = [], dets = [], deeds = new Map();   // deeds: hero → [turn] (quest done / raid won there)
  for (const u of ledger || []) {
    for (const e of editsOf(u)) {
      if (typeof e?.id !== 'string' || e.v !== vid) continue;
      if (e.id.startsWith(`vpol:${vid}:`) && POL_KINDS.includes(e.kind) && Number.isInteger(e.turn) && (e.kind === 'vlie' ? !!e.v2 : !!e.about)) words.push({ teller: u.peer_id, id: e.id, e });
      else if (e.id.startsWith(`vref:${vid}:`) && Number.isInteger(e.turn)) refs.push({ by: u.peer_id, id: e.id, turn: e.turn });
      else if (e.id.startsWith(`vdet:${vid}:`) && Number.isInteger(e.turn)) dets.push({ by: u.peer_id, turn: e.turn });
      else if ((e.id.startsWith('vq:') || e.id.startsWith('vraid:')) && Number.isInteger(e.turn)) (deeds.get(u.peer_id) || deeds.set(u.peer_id, []).get(u.peer_id)).push(e.turn);
    }
  }
  for (const w of words) {
    const t0 = w.e.turn, ref = `vref:${vid}:${w.teller}:${w.id}`;
    const byRef = refs.filter(r => r.id === ref && inWindow(r.turn, t0) && (w.e.kind === 'vlie' ? r.by !== w.teller : r.by === w.e.about)).map(r => r.turn);
    const byDet = w.e.kind === 'promise' ? [] : dets.filter(d => inWindow(d.turn, t0) && (w.e.kind === 'vlie' || d.by === w.e.about)).map(d => d.turn);
    const first = (l) => l.length ? Math.min(...l) : null;
    w.caught = w.e.kind === 'promise' ? null : first([...byRef, ...byDet]);
    w.kept = w.e.kind === 'promise' ? first((deeds.get(w.e.about) || []).filter(t => inWindow(t, t0))) : null;
  }
  return words.sort((a, b) => a.e.turn - b.e.turn || (a.teller < b.teller ? -1 : a.teller > b.teller ? 1 : 0) || (a.id < b.id ? -1 : 1));
}
// The heroes that hold a guild Master title among the ledger (agendas.js masterOf, scores from their `e.g` edits).
export function ledgerMasters(ledger, guildScores, masterOf, guilds) {
  const known = (ledger || []).map(u => ({ key: u.peer_id, name: u.peer_id, scores: guildScores(editsOf(u)) }));
  const out = new Set();
  for (const g of guilds || []) { const m = masterOf(g, known); if (m) out.add(m.key); }
  return out;
}
// → Map hero → Δ relationship with village vid from the words spread there. masters: Set of guild-Master hero ids.
export function politicsAdjust(ledger, vid, masters = null) {
  const out = new Map(), add = (h, d) => { if (h && d) out.set(h, (out.get(h) || 0) + d); };
  for (const w of polWords(ledger, vid)) {
    const k = w.e.kind, P = POL[k], about = w.e.about;
    let onAbout = 0;
    if (k === 'lie') { add(w.teller, P.teller); if (w.caught !== null) add(w.teller, P.caught_teller); else onAbout = P.about; }
    else if (k === 'promise') { add(w.teller, P.teller); if (w.kept !== null) add(w.teller, P.kept_teller); else onAbout = P.about; }
    else if (k === 'slander') { if (w.caught !== null) { add(w.teller, P.refuted_teller); onAbout = P.refuted_about; } else { add(w.teller, P.teller); onAbout = P.about; } }
    else if (k === 'vlie') { add(w.teller, P.teller); if (w.caught !== null) add(w.teller, P.caught_teller); }
    if (about && about !== w.teller) { add(about, onAbout); if (onAbout < 0 && masters?.has(about)) add(about, POL.master); }
  }
  return out;
}
// The pair deltas of the vlie words (pairKey → Δ, the diplomacyLedger shape): an uncaught lie about v2 told to v.
export function politicsPairs(ledger, vids, pairKey) {
  const out = new Map();
  for (const vid of vids || []) for (const w of polWords(ledger, vid)) if (w.e.kind === 'vlie' && w.caught === null) { const k = pairKey(vid, w.e.v2); out.set(k, (out.get(k) || 0) + POL.vlie.pair); }
  return out;
}
// What is pending against hero `me` (the agenda pills): [{ vid, kind, teller, id, until, why }] — words about me still
// inside their window and not yet caught / kept. `turn` = now.
export function polAgainst(ledger, vids, me, turn) {
  const out = [];
  for (const vid of vids || []) for (const w of polWords(ledger, vid)) {
    if (w.e.about !== me || w.teller === me) continue;
    const until = w.e.turn + POL_WINDOW;
    if (turn > until || (w.e.kind === 'promise' ? w.kept !== null : w.caught !== null)) continue;
    out.push({ vid, kind: w.e.kind, teller: w.teller, teller_name: w.e.teller_name || '', id: w.id, until, text: w.e.text || '' });
  }
  return out;
}
// The relation epoch of a village (item 10): the action its Hearth last fell on (a `bld:q,r` gone edit on one of its
// Hearth hexes) — edits of that village older than it no longer count. isHearth(q, r) → bool. → action | -Infinity
export function relationEpoch(ledger, isHearth) {
  let at = -Infinity;
  for (const u of ledger || []) for (const e of editsOf(u)) {
    if (!e?.gone || typeof e.id !== 'string') continue;
    const m = /^bld:(-?\d+),(-?\d+)$/.exec(e.id);
    if (m && isHearth(Number(m[1]), Number(m[2])) && Number.isInteger(e.at) && e.at > at) at = e.at;
  }
  return at;
}
// The top pretenders of a village: [{ peer_id, rep }] by relationship (ties → peer id), at most n. repOf(peer_id) → %.
export function pretenders(ledger, repOf, n = PRETENDERS_SHOWN, isHero = () => true) {
  return (ledger || []).filter(u => u?.peer_id && isHero(u)).map(u => ({ peer_id: u.peer_id, rep: repOf(u.peer_id) }))
    .sort((a, b) => b.rep - a.rep || (a.peer_id < b.peer_id ? -1 : 1)).slice(0, n);
}
