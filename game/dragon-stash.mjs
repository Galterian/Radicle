// Dragon stash (user 2026-11-30): a hero near a village Dragon deposits archive cards with it ("Depose to dragon stash:")
// and any character of the same PROFILE withdraws them later ("Withdraw from dragon stash:"), in any later game of that
// dimension. User decisions: one stash per village Dragon (village id) per profile; the profile identity is proven by
// the profile's own device signature; reaching the Dragon is enough (the village gate already decides who gets in);
// any archive card (built-in, won, a met proposal card — its ref is kept).
//
// The stash is DIMENSION state: world edits (js/world-ledger.js) authored by the hero that acts, kept by every unit's
// world_ledger_json and the autosaves, so it is there whoever hosts the dimension next.
//   deposit  { id: 'dsd:<vid>:<dep>', v, dep, owner, owners[], card, name, at, sig }   sig by `owner`, owner ∈ owners
//   withdraw { id: 'dsw:<vid>:<dep>', v, dep, key, to, at, sig }                        sig by `key`, key ∈ that deposit's owners
// owners = the profile's device ids (profile.json owners) + the signing device: another device of the same team
// withdraws too. Every peer recomputes the stash from the ledger and checks each signature itself: a forged withdraw
// (bad signature, or a key that is not an owner) changes nothing anywhere. Two valid withdraws of one deposit (two of
// my characters at once): the earliest (at, author, key) wins; the other gives its card back when it settles.
//
// Write-ahead (like the Phase C trades, profile.mjs): character.stash_pending = [{ op: 'deposit'|'withdraw', dep, v,
// card, state, at, act? }], character.stash_done = 'd:<dep>' / 'w:<dep>' finished (last 200; my own deposit may come back to me). Each step is one profile write:
//   deposit:  begin (card held: trade_hold 'ds:<dep>', 'reserved') → edit published → apply (card out, done)
//   withdraw: begin ('claimed') → edit published → apply (card in, still held, 'held') → settle after
//             STASH_SETTLE_ACTIONS (hold off, done) or lose (another withdraw won: the card goes again, done)
// A crash leaves the step before or the step after; reconcile goes forward from there. A repeated message is a no-op.
import crypto from 'node:crypto';
import { rawPublicKeyFromId, idFromPrivateKeyPem } from './profile-auth.mjs';

export const STASH_DEPOSIT = 'dsd:', STASH_WITHDRAW = 'dsw:';
export const STASH_SETTLE_ACTIONS = 6;
export const STASH_KEEP = 200;
const DOMAIN = 'chaosd6-dragon-stash/1';
const NID_RE = /^z6Mk[1-9A-HJ-NP-Za-km-z]{40,50}$/;
const DEP_RE = /^[a-z0-9]{8,32}$/;
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');

function canon(x) {
  if (Array.isArray(x)) return `[${x.map(canon).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => `${JSON.stringify(k)}:${canon(x[k])}`).join(',')}}`;
  return JSON.stringify(x);
}
/** The card as the stash keeps it: { kind, id, ref?, met?, custom? } (a foreign card keeps its ref). */
export function stashCard(c) {
  if (!c || !['effect', 'skill'].includes(c.kind) || typeof c.id !== 'string' || !c.id) return null;
  return { kind: c.kind, id: c.id, ...(c.ref && typeof c.ref === 'object' ? { ref: c.ref } : {}), ...(c.met ? { met: true } : {}), ...(c.custom ? { custom: true } : {}) };
}
export const sameStashCard = (a, b) => !!a && !!b && a.kind === b.kind && a.id === b.id && (a.ref?.sha256 || '') === (b.ref?.sha256 || '');
// A deposit id is bound to its owner key: dep = sha256(owner + nonce)[0..16] — nobody can sign a deposit with someone
// else's dep id (it would take over that deposit's owner list), and a fresh nonce per click keeps two deposits apart.
export const newNonce = () => crypto.randomBytes(12).toString('hex');
export const depFor = (owner, nonce) => crypto.createHash('sha256').update(`${owner}|${nonce}`).digest('hex').slice(0, 16);
export const holdOf = (dep) => `ds:${dep}`;

const depositText = (d) => [DOMAIN, 'deposit', d.v, d.dep, d.nonce, [...d.owners].sort().join(','), canon(d.card)].join('\n');
const withdrawText = (w) => [DOMAIN, 'withdraw', w.v, w.dep, w.key, w.to || ''].join('\n');
const sign = (pem, text) => crypto.sign(null, Buffer.from(text), crypto.createPrivateKey(pem)).toString('base64');
function verify(id, text, sig) {
  try {
    if (!NID_RE.test(String(id)) || typeof sig !== 'string') return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI, rawPublicKeyFromId(id)]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(text), key, Buffer.from(sig, 'base64'));
  } catch { return false; }
}

/** identity = { id, privateKeyPem } (the profile device key); owners = the profile's device ids. → the deposit edit. */
export function makeDeposit({ v, nonce, card, owners = [], identity, at, name = '' }) {
  const c = stashCard(card);
  if (!c || !v || !/^[a-f0-9]{16,48}$/.test(String(nonce)) || !identity?.privateKeyPem) return null;
  const owner = identity.id || idFromPrivateKeyPem(identity.privateKeyPem), dep = depFor(owner, nonce);
  const own = [...new Set([owner, ...owners.filter(o => NID_RE.test(String(o)))])].sort();
  const d = { id: `${STASH_DEPOSIT}${v}:${dep}`, v, dep, nonce, owner, owners: own, card: c, name: String(name).slice(0, 60), at };
  return { ...d, sig: sign(identity.privateKeyPem, depositText(d)) };
}
/** to = the withdrawing hero's peer id. → the withdraw edit. */
export function makeWithdraw({ v, dep, identity, at, to = '' }) {
  if (!v || !DEP_RE.test(String(dep)) || !identity?.privateKeyPem) return null;
  const key = identity.id || idFromPrivateKeyPem(identity.privateKeyPem);
  const w = { id: `${STASH_WITHDRAW}${v}:${dep}`, v, dep, key, to: String(to), at };
  return { ...w, sig: sign(identity.privateKeyPem, withdrawText(w)) };
}
export function verifyDeposit(d) {
  return !!d && typeof d.id === 'string' && d.id === `${STASH_DEPOSIT}${d.v}:${d.dep}` && DEP_RE.test(String(d.dep)) && d.dep === depFor(d.owner, d.nonce) && !!stashCard(d.card)
    && Array.isArray(d.owners) && d.owners.includes(d.owner) && d.owners.every(o => NID_RE.test(String(o))) && verify(d.owner, depositText(d), d.sig);
}
export function verifyWithdraw(w, d) {
  return !!w && !!d && w.id === `${STASH_WITHDRAW}${d.v}:${d.dep}` && w.v === d.v && w.dep === d.dep && d.owners.includes(w.key) && verify(w.key, withdrawText(w), w.sig);
}

const parse = (s) => { if (Array.isArray(s)) return s; try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const cmpW = (a, b) => (a.at ?? 0) - (b.at ?? 0) || (a.author < b.author ? -1 : a.author > b.author ? 1 : 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
/** The stash of village `v` from ledger units ([{ peer_id, world_edits_json }], js/world-ledger.js ledgerUnits):
 *  → { deposits: Map dep → { ...deposit, author }, taken: Map dep → winning withdraw { ...w, author }, forged: [{ id, author, why }] }.
 *  Pure, order-free: every peer that holds the same edits gets the same answer. */
export function stashState(units, v) {
  const deposits = new Map(), wds = new Map(), forged = [];
  for (const u of units || []) {
    const author = String(u?.peer_id || '');
    for (const e of parse(u?.world_edits_json)) {
      if (typeof e?.id !== 'string' || e.v !== v) continue;
      if (e.id.startsWith(STASH_DEPOSIT)) {
        if (!verifyDeposit(e)) { forged.push({ id: e.id, author, why: 'deposit signature' }); continue; }
        const cur = deposits.get(e.dep);
        if (!cur || cmpW({ ...e, author, key: e.owner }, { ...cur, key: cur.owner }) < 0) deposits.set(e.dep, { ...e, author });   // one dep id, two authors: the earliest
      } else if (e.id.startsWith(STASH_WITHDRAW)) (wds.get(e.dep) || wds.set(e.dep, []).get(e.dep)).push({ ...e, author });
    }
  }
  const taken = new Map();
  for (const [dep, list] of wds) {
    const d = deposits.get(dep);
    const ok = [];
    for (const w of list) {
      if (d && verifyWithdraw(w, d)) ok.push(w);
      else forged.push({ id: w.id, author: w.author, key: w.key, why: !d ? 'no such deposit' : d.owners.includes(w.key) ? 'withdraw signature' : 'not an owner of that deposit' });
    }
    if (ok.length) taken.set(dep, ok.sort(cmpW)[0]);
  }
  return { deposits, taken, forged };
}
/** What `keyId` may withdraw at village `v`: [{ dep, card, name, at, owner }] (oldest first). */
export function stashFor(units, v, keyId, st = stashState(units, v)) {
  return [...st.deposits.values()].filter(d => !st.taken.has(d.dep) && d.owners.includes(keyId))
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || (a.dep < b.dep ? -1 : 1)).map(d => ({ dep: d.dep, card: d.card, name: d.name, at: d.at, owner: d.owner }));
}

// ---- the write-ahead steps on a character object (profile.mjs characterOf, or a profile-less game's memory copy) ----
// one record / done mark per (op, dep): my own deposit may come back to me (the same dep id, the other op)
const recOf = (c, dep, op) => (Array.isArray(c?.stash_pending) ? c.stash_pending : []).find(r => r.dep === dep && r.op === op) || null;
const drop = (c, dep, op) => { c.stash_pending = (c.stash_pending || []).filter(r => !(r.dep === dep && r.op === op)); };
const doneKey = (dep, op) => `${op === 'withdraw' ? 'w' : 'd'}:${dep}`;
const done = (c, dep, op) => { const a = Array.isArray(c.stash_done) ? c.stash_done : []; const k = doneKey(dep, op); if (!a.includes(k)) a.push(k); if (a.length > STASH_KEEP) a.splice(0, a.length - STASH_KEEP); c.stash_done = a; };
const uid = () => `ds_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
export const stashPendingOf = (c) => (Array.isArray(c?.stash_pending) ? c.stash_pending : []);
export const stashDoneOf = (c, dep, op = 'deposit') => !!c?.stash_done?.includes(doneKey(dep, op));
/** Deposit step 1: hold the card. → { ok, dup?, rec?, why? } */
export function depositBeginOn(c, { dep, nonce, v, card, act = 0, at = new Date().toISOString() }) {
  if (!c || !DEP_RE.test(String(dep)) || !v) return { ok: false, why: 'bad deposit' };
  const old = recOf(c, dep, 'deposit');
  if (old) return { ok: true, dup: true, rec: old };
  if (stashDoneOf(c, dep, 'deposit')) return { ok: false, why: 'that deposit is done' };
  const k = stashCard(card);
  const x = k && (c.cards || []).find(y => y.where === 'archive' && !y.trade_hold && sameStashCard(y, k));
  if (!x) return { ok: false, why: 'the card is no longer free in the archive' };
  x.trade_hold = holdOf(dep);
  const rec = { op: 'deposit', dep, nonce, v, card: { ...k, ...(x.met ? { met: true } : {}), ...(x.custom ? { custom: true } : {}) }, state: 'reserved', at, act };
  (c.stash_pending ||= []).push(rec);
  return { ok: true, rec };
}
/** Deposit step 3 (its edit is out): the held card leaves the archive. → { ok, dup?, gave?, why? } */
export function depositApplyOn(c, dep) {
  const r = recOf(c, dep, 'deposit');
  if (!r) return stashDoneOf(c, dep, 'deposit') ? { ok: true, dup: true } : { ok: false, why: 'no such deposit' };
  const i = (c.cards || []).findIndex(y => y.trade_hold === holdOf(dep));
  const gave = i >= 0 ? c.cards.splice(i, 1)[0] : null;
  drop(c, dep, 'deposit'); done(c, dep, 'deposit');
  return { ok: true, gave: gave ? stashCard(gave) : null };
}
/** A deposit that never went out (no identity): the card is free again. */
export function depositCancelOn(c, dep) {
  const r = recOf(c, dep, 'deposit');
  if (!r) return { ok: !!stashDoneOf(c, dep, 'deposit'), dup: true };
  for (const y of c.cards || []) if (y.trade_hold === holdOf(dep)) delete y.trade_hold;
  drop(c, dep, 'deposit');
  return { ok: true };
}
/** Withdraw step 1: the claim is written before its edit goes out. */
export function withdrawBeginOn(c, { dep, v, card, act = 0, at = new Date().toISOString() }) {
  if (!c || !DEP_RE.test(String(dep)) || !v || !stashCard(card)) return { ok: false, why: 'bad withdraw' };
  const old = recOf(c, dep, 'withdraw');
  if (old) return { ok: true, dup: true, rec: old };
  if (stashDoneOf(c, dep, 'withdraw')) return { ok: false, why: 'already withdrawn' };
  const rec = { op: 'withdraw', dep, v, card: { ...stashCard(card), ...(card.met ? { met: true } : {}), ...(card.custom ? { custom: true } : {}) }, state: 'claimed', at, act };
  (c.stash_pending ||= []).push(rec);
  return { ok: true, rec };
}
/** Withdraw step 3 (its edit is out): the card enters the archive, held until it settles. */
export function withdrawApplyOn(c, dep, { from = 'dragon stash', act = 0 } = {}) {
  const r = recOf(c, dep, 'withdraw');
  if (!r) return stashDoneOf(c, dep, 'withdraw') ? { ok: true, dup: true } : { ok: false, why: 'no such withdraw' };
  if (r.state === 'held') return { ok: true, dup: true };
  const k = r.card;
  const x = { uid: uid(), kind: k.kind, id: k.id, where: 'archive', from: String(from).slice(0, 60), new: true, stashed: true, taken_at: new Date().toISOString(), trade_hold: holdOf(dep) };
  if (k.ref) { x.ref = k.ref; x.source = { ...k.ref, kind: k.kind, ...(k.custom ? { custom: true } : {}) }; }
  if (k.met) x.met = true;
  if (k.custom) x.custom = true;
  (c.cards ||= []).push(x);
  r.state = 'held'; r.got_uid = x.uid; r.held_act = act;
  return { ok: true, got: x };
}
/** My withdraw won: the card is free. */
export function withdrawSettleOn(c, dep) {
  const r = recOf(c, dep, 'withdraw');
  if (!r) return stashDoneOf(c, dep, 'withdraw') ? { ok: true, dup: true } : { ok: false, why: 'no such withdraw' };
  if (r.state !== 'held') return { ok: false, why: 'not applied yet' };
  for (const y of c.cards || []) if (y.trade_hold === holdOf(dep)) delete y.trade_hold;
  drop(c, dep, 'withdraw'); done(c, dep, 'withdraw');
  return { ok: true };
}
/** Another withdraw of that deposit won (or the deposit is gone): my copy goes again. */
export function withdrawLoseOn(c, dep) {
  const r = recOf(c, dep, 'withdraw');
  if (!r) return { ok: true, dup: true };
  const i = (c.cards || []).findIndex(y => y.trade_hold === holdOf(dep));
  const removed = i >= 0 ? c.cards.splice(i, 1)[0] : null;
  drop(c, dep, 'withdraw'); done(c, dep, 'withdraw');
  return { ok: true, removed: removed ? stashCard(removed) : null };
}

/** What reconcile does next with record `r` (pure). edits = my own published world edits; st = stashState of r.v.
 *  → 'publish' (re-send its edit) | 'apply' | 'settle' | 'lose' | 'wait' */
export function stashNext(r, { myEditIds, st, me, keyId, act }) {
  if (!r) return 'wait';
  const editId = `${r.op === 'deposit' ? STASH_DEPOSIT : STASH_WITHDRAW}${r.v}:${r.dep}`;
  if (r.op === 'deposit') return myEditIds.has(editId) ? 'apply' : 'publish';
  if (r.state === 'claimed') {
    if (!st.deposits.has(r.dep)) return 'lose';                      // the deposit is not there (or forged): nothing to take
    const w = st.taken.get(r.dep);
    if (w && !(w.author === me || (w.key === keyId && w.to === me))) return 'lose';   // somebody else took it first
    return myEditIds.has(editId) ? 'apply' : 'publish';
  }
  if (r.state === 'held') {
    const w = st.taken.get(r.dep);
    if (w && !(w.author === me || (w.key === keyId && w.to === me))) return 'lose';
    return act - (r.held_act ?? act) >= STASH_SETTLE_ACTIONS && w ? 'settle' : 'wait';
  }
  return 'wait';
}
