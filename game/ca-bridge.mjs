// chaosD6 ↔ cryptoAnarchy (user 2026-12-26: "in the chaosD6 startup menu from each character "Edit" I should be able to
// click a toggle … "register resource as tradeable in CryptoAnarchy" … So then on my wallet it should appear as new good
// on my profile. Also … register my entire character"; "a bartered resource really moves to the new holder's chaosD6").
// chaosD6 is one external system of cryptoAnarchy's Resource Gateway (ca-gateway-client.mjs, a copy of its SDK): this
// device's cryptoAnarchy node (desktop :7458 / :7461, the phone's app :7458) signs the registration as the person's own
// event. chaosD6 has its own key for it (<profile dir>/ca-gateway-key.pem, made on the first toggle — never a person's).
//
// Only for chaosD6 people (user 2026-12-29: "ChaosD6 resource trade only with accounts that run a chaosD6 node"): every
// registration says holders 'realm' — the ledger moves it only to someone who paired a chaosD6 system in their wallet.
// Refs (the id the wallet shows):  chaosd6:card:<character id>:<card uid>   one skill / effect card
//                                  chaosd6:character:<character id>         the whole character with its deck
// A registered resource is HELD for whoever trades for it: a card x.ca = { ref, state, holding?, at, handover? } stays in
// the archive (no deck, no in-game trade, no quest); a character c.ca_char (same shape) plays no game (profile.mjs
// caHeld). Turning the toggle off burns it in cryptoAnarchy (only while I still hold it) and frees it here.
// Anchor = the playtime it took: a card won in a game its x.acq_ms, the whole character its c.played_ms (peer.mjs
// playtimeTick). Without one (a starting card) its gL is formed by trades (cryptoAnarchy valuation.mjs).
// Hand-over: someone who got it in a barter collects it in the wallet → owed; this sync takes it out of my profile and
// delivers it (the payload); their chaosD6's sync takes it in (inbox) and says received. Each step writes ahead so a
// crash repeats a step, never loses or doubles the resource.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { loadOrCreateSystemKey, createGatewayClient, canonicalJson } from './ca-gateway-client.mjs';
import { profileDir, loadProfile, updateProfile, characterOf, topCharacter, caHeld, deckSize, CHARACTER_MAX, DECK_MIN, foreignRefOf } from './profile.mjs';

const ENV = globalThis.__chaosUnitEnv?.get(new URL(import.meta.url).search) ?? process.env;
export const CA_REALM = 'chaosd6';
const PAYLOAD_MAX = 12 * 1024;
const SYNC_EVERY_MS = 15_000;
export const cardRef = (charId, cardUid) => `${CA_REALM}:card:${charId}:${cardUid}`;
export const charRef = (charId) => `${CA_REALM}:character:${charId}`;
const keyFile = (file) => path.join(path.dirname(file) || profileDir(), 'ca-gateway-key.pem');
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
const defKey = (prefix, id) => { const s = slug(id); return `${prefix}_${s.startsWith(`${prefix}_`) ? s.slice(prefix.length + 1) : s}`.slice(0, 36).replace(/_+$/, ''); };
const pretty = (id) => String(id || '').replace(/^(effect|skill|class)_/, '').replace(/_/g, ' ');
const hoursOf = (ms) => (ms >= 60_000 ? Math.round(ms / 3600e3 * 1000) / 1000 : 0);   // under a minute: no anchor

// ---- the client (one per profile file) ------------------------------------------------------------------------------
const _st = new Map();   // file → { client, wanted, log, timer, busy, pending }
function st(file) {
  if (!_st.has(file)) _st.set(file, { client: null, wanted: null, log: [], timer: null, busy: Promise.resolve(), code: '' });
  return _st.get(file);
}
const systemName = () => `chaosD6 on ${ENV.CHAOSD6_USER_DATA_DIR ? 'this phone' : os.hostname()}`;
function client(file, { create = false } = {}) {
  const s = st(file);
  if (s.client) return s.client;
  const kf = keyFile(file);
  if (!create && !fs.existsSync(kf)) return null;
  s.client = createGatewayClient({ key: loadOrCreateSystemKey(kf), realm: CA_REALM, name: systemName(), env: ENV });
  return s.client;
}
const note = (file, text) => { const l = st(file).log; l.push({ at: new Date().toISOString(), text }); if (l.length > 20) l.splice(0, l.length - 20); console.log(`[ca] ${text}`); };
// one step at a time per profile (a toggle and the sync never interleave)
const serial = (file, fn) => { const s = st(file); const run = s.busy.then(fn, fn); s.busy = run.catch(() => {}); return run; };

// ---- what a resource is -------------------------------------------------------------------------------------------
const cardInfo = (cat, x) => (x.kind === 'skill' ? cat?.skills?.[x.id] : cat?.effects?.[x.id]) || null;
const cardName = (cat, x) => cardInfo(cat, x)?.name || x.ref?.name || pretty(x.id);
const className = (cat, c) => cat?.classes?.[c.class_id]?.name || c.class_ref?.name || pretty(c.class_id);
function registerFields(cat, c, x) {
  if (x) {
    const name = cardName(cat, x), anchorH = hoursOf(x.acq_ms | 0);
    return { ref: cardRef(c.id, x.uid), kind: 'card', def_key: defKey(x.kind, x.id), units: 1, unit: 'card', holders: 'realm',
      name: `${name} — ${x.kind} card of ${c.name}`.slice(0, 120), def_name: `${name} (chaosD6 ${x.kind} card)`.slice(0, 80), category: 'game card',
      text: String(cardInfo(cat, x)?.data?.text || '').slice(0, 600) || undefined,
      ...(anchorH ? { anchor: { hours: anchorH, evidence: `chaosD6: ${c.name} played ${anchorH} h until it won this card` } } : {}) };
  }
  const cls = className(cat, c), anchorH = hoursOf(c.played_ms | 0);
  return { ref: charRef(c.id), kind: 'character', def_key: defKey('character', c.class_id), units: 1, unit: 'character', holders: 'realm',
    name: `${c.name} — chaosD6 ${cls} character`.slice(0, 120), def_name: `chaosD6 ${cls} character`.slice(0, 80), category: 'game character',
    text: `${c.cards.length} skill / effect cards, kills ${c.kills | 0}, deaths ${c.deaths | 0}`,
    ...(anchorH ? { anchor: { hours: anchorH, evidence: `chaosD6: ${c.name}'s whole playtime` } } : {}) };
}
// What the other chaosD6 needs to take it in (≤ 12 kB): the card, or the character without this team's own records.
const cardOut = (x) => { const ref = foreignRefOf(x); return { kind: x.kind, id: x.id, ...(ref ? { ref } : {}), ...(x.custom ? { custom: true } : {}), ...(x.met ? { met: true } : {}) }; };
function payloadOf(p, c, x) {
  if (x) return { game: 'chaosd6', v: 1, type: 'card', card: cardOut(x), name: cardInfoName(x), from: { team: p.team_name || '', character: c.name } };
  const keep = ['id', 'name', 'created_at', 'base_character', 'stats', 'class_id', 'class_ref', 'resources', 'race', 'combo', 'actions', 'comic_portrait', 'deaths', 'kills', 'quests_abandoned', 'played_ms'];
  const ch = Object.fromEntries(keep.filter(k => c[k] !== undefined).map(k => [k, structuredClone(c[k])]));
  ch.cards = c.cards.map(y => ({ ...cardOut(y), where: y.where }));
  return { game: 'chaosd6', v: 1, type: 'character', character: ch, from: { team: p.team_name || '' } };
}
const cardInfoName = (x) => x.ref?.name || pretty(x.id);

// ---- local state --------------------------------------------------------------------------------------------------
function located(p, ref) {
  for (const c of p.characters) {
    if (c.ca_char?.ref === ref) return { c, x: null, lock: c.ca_char };
    for (const x of c.cards || []) if (x.ca?.ref === ref) return { c, x, lock: x.ca };
  }
  return null;
}
const allLocks = (p) => p.characters.flatMap(c => [...(c.ca_char ? [{ c, x: null, lock: c.ca_char }] : []), ...(c.cards || []).filter(x => x.ca).map(x => ({ c, x, lock: x.ca }))]);
function setLock(file, ref, fn) {
  return updateProfile(p => { const l = located(p, ref); if (!l) return null; const next = fn(l, p); if (next === null) { if (l.x) delete l.x.ca; else delete l.c.ca_char; } else if (next) Object.assign(l.lock, next); return true; }, file);
}

// The reason a card / character cannot be registered now, or ''.
function lockProblem(p, c, x) {
  if (!c) return 'no such character';
  if (x) {
    if (caHeld(c)) return `${c.name} is registered as a whole — its cards go with it`;
    if (x.trade_hold) return 'that card is in a pending trade';
    if (x.ca) return '';
    if (x.where === 'deck' && deckSize(c) - 1 < DECK_MIN) return `it waits in the archive while registered, and the deck needs at least ${DECK_MIN} cards — move another card to the deck first`;
    return '';
  }
  if (c.cards.some(y => y.ca)) return `some of ${c.name}'s cards are registered one by one — turn them off first`;
  if ((c.pending_trades || []).length) return `${c.name} has a pending trade`;
  return '';
}

// ---- the toggle ---------------------------------------------------------------------------------------------------
/** { char, uid?, on } → { ok?, state, pending?, code?, error? } */
export function caToggle(file, cat, { char, uid, on } = {}) {
  return serial(file, () => toggleNow(file, cat, { char: String(char || ''), uid: uid ? String(uid) : '', on: !!on }));
}
async function toggleNow(file, cat, want) {
  const s = st(file);
  const p = loadProfile(file), c = characterOf(p, want.char), x = want.uid ? c?.cards.find(y => y.uid === want.uid) : null;
  if (!c || (want.uid && !x)) return { error: 'no such character / card' };
  const ref = x ? cardRef(c.id, x.uid) : charRef(c.id);
  const ca = client(file, { create: want.on });
  if (!want.on) {
    s.wanted = null;
    const lock = x ? x.ca : c.ca_char;
    if (!lock) return { ok: true, state: 'off', ref };
    if (!ca) { setLock(file, ref, () => null); return { ok: true, state: 'off', ref }; }
    const r = await ca.unregister(ref);
    if (r.offline) return { error: r.error, offline: true, ref };
    if (r.ok || /is not registered/.test(r.error || '')) { setLock(file, ref, () => null); note(file, `turned off ${ref}`); return { ok: true, state: 'off', ref }; }
    return { error: r.error, ref };
  }
  const bad = lockProblem(p, c, x);
  if (bad) return { error: bad, ref };
  if ((x ? x.ca : c.ca_char)?.state === 'registered') return { ok: true, state: 'registered', ref };
  const pr = await ca.pair();
  if (pr.offline) return { error: pr.error, offline: true, ref };
  if (pr.error) return { error: pr.error, ref };
  if (!pr.paired) {
    s.wanted = want; s.code = pr.code || '';
    return { pending: true, code: pr.code, ref, error: `approve “${systemName()}” in your cryptoAnarchy wallet (code ${pr.code}) — it registers then` };
  }
  s.wanted = null;
  const fields = registerFields(cat, c, x);
  // write ahead: held from now on (a crash before the answer is settled by the sync from the node's status)
  updateProfile(q => {
    const cc = characterOf(q, c.id), xx = x ? cc?.cards.find(y => y.uid === x.uid) : null;
    const lock = { ref, state: 'registering', at: new Date().toISOString() };
    if (xx) { xx.ca = lock; xx.where = 'archive'; } else if (cc) cc.ca_char = lock;
  }, file);
  const r = await ca.register(fields);
  if (r.ok || /registered already/.test(r.error || '')) {
    setLock(file, ref, () => ({ state: 'registered', ...(r.holding ? { holding: r.holding } : {}) }));
    note(file, `registered ${ref} (${fields.name})${r.value ? ` — ${(r.value / 100).toFixed(2)} gL` : ' — its gL forms by trades'}`);
    return { ok: true, state: 'registered', ref, value: r.value ?? null, valuation: r.valuation || null };
  }
  if (!r.offline) setLock(file, ref, () => null);   // refused: free again (offline: the sync asks the node later)
  return { error: r.error, ref, ...(r.offline ? { offline: true } : {}) };
}

/** Pair without registering anything (a chaosD6 that only takes resources in). → { paired } | { pending, code } | { error } */
export function caPair(file) {
  return serial(file, async () => {
    const r = await client(file, { create: true }).pair();
    if (r.pending) st(file).code = r.code || '';
    return r;
  });
}

// ---- status (the editor polls it) ---------------------------------------------------------------------------------
export async function caStatus(file, cat) {
  const s = st(file), p = loadProfile(file), ca = client(file);
  const base = { realm: CA_REALM, system: systemName(), log: s.log.slice(-6), wanted: s.wanted };
  if (!ca) {
    const probe = createGatewayClient({ key: { id: '' }, realm: CA_REALM, env: ENV });
    const h = await probe.hello();
    return { ...base, state: h.offline ? 'offline' : 'unpaired', ...(h.offline ? { error: h.error } : { person: h.person, url: h.url }), refs: {} };
  }
  const refs = allLocks(p).map(l => l.lock.ref);
  const r = await ca.status(refs);
  if (r.offline || r.error) return { ...base, state: r.offline ? 'offline' : 'error', error: r.error, refs: Object.fromEntries(allLocks(p).map(l => [l.lock.ref, { local: l.lock.state }])) };
  const out = {};
  for (const l of allLocks(p)) {
    const x = r.refs?.[l.lock.ref] || { state: 'none' };
    out[l.lock.ref] = { local: l.lock.state, state: x.state, value: x.value ?? null, valuation: x.valuation || null, anchor: x.anchor || null,
      held_by_me: x.held_by_me ?? null, units: x.units ?? null, owed: (x.handovers || []).filter(h => h.status === 'owed').length };
  }
  return { ...base, state: r.paired ? 'paired' : r.pending ? 'pending' : 'unpaired', code: r.paired ? '' : s.code, person: r.person, url: ca.url(), refs: out };
}

// ---- the sync: settle, deliver, take in ---------------------------------------------------------------------------
export function caSyncNow(file, cat) { return serial(file, () => syncNow(file, cat)); }
async function syncNow(file, cat) {
  const s = st(file), ca = client(file);
  if (!ca) return { state: 'off' };
  const done = { delivered: 0, received: 0, errors: [] };
  // a toggle waiting for the pairing
  if (s.wanted) {
    const h = await ca.hello();
    if (h.offline) return { state: 'offline' };
    if (h.paired) { const w = s.wanted; s.wanted = null; await toggleNow(file, cat, w); }
  }
  const p = loadProfile(file), locks = allLocks(p);
  if (locks.length) {
    const r = await ca.status(locks.map(l => l.lock.ref));
    if (r.offline || r.error) return { state: 'offline', error: r.error };
    for (const l of locks) {
      const ref = l.lock.ref, x = r.refs?.[ref] || { state: 'none' };
      if (x.state === 'none' || x.state === 'unregistered' || x.state === 'burned') {
        if (l.lock.state === 'registering' && x.state === 'none' && Date.now() - Date.parse(l.lock.at) < 60_000) continue;   // its register may still be on its way
        setLock(file, ref, () => null); note(file, `${ref} is free again here (${x.state === 'none' ? 'not registered' : x.state} in cryptoAnarchy)`);
        continue;
      }
      if (l.lock.state === 'registering') setLock(file, ref, () => ({ state: 'registered', holding: x.holding }));
      const owed = (x.handovers || []).find(h => h.status === 'owed');
      const gone = (x.handovers || []).find(h => h.status !== 'owed' && h.id === l.lock.handover);
      if (gone) { handOut(file, ref, gone.id); done.delivered++; continue; }   // delivered before, not taken out yet
      if (!owed) continue;
      // write ahead: the hand-over named, the payload fixed; then delivered; then out of my profile
      const q = loadProfile(file), m = located(q, ref);
      if (!m) continue;
      const payload = l.lock.payload || payloadOf(q, m.c, m.x);
      if (canonicalJson(payload).length > PAYLOAD_MAX) { note(file, `${ref}: too big to hand over (${canonicalJson(payload).length} bytes)`); continue; }
      setLock(file, ref, () => ({ state: 'delivering', handover: owed.id, payload }));
      const d = await ca.deliver(owed.id, payload);
      if (d.ok || /it is delivered|it is received/.test(d.error || '')) { handOut(file, ref, owed.id); done.delivered++; note(file, `handed over ${ref} to its new holder`); }
      else { note(file, `${ref}: not handed over yet (${d.error})`); done.errors.push(`${ref}: ${d.error}`); }
    }
  }
  // what was handed to me
  const ib = await ca.inbox();
  if (ib.offline || ib.unpaired || ib.error) return { state: ib.offline ? 'offline' : 'unpaired', ...done };
  for (const it of ib.items || []) {
    const q = loadProfile(file);
    if (!q.ca_in?.[it.handover]) {
      const why = takeIn(file, cat, it);
      if (why) { note(file, `${it.name}: not taken in yet — ${why}`); continue; }
      note(file, `took in ${it.name} (from ${it.from_system || 'cryptoAnarchy'})`);
    }
    const r = await ca.received(it.handover);
    if (r.ok || /it is received/.test(r.error || '')) done.received++;
  }
  return { state: 'ok', ...done };
}
// The delivered resource leaves my profile (a character: with a tombstone, so my other devices drop it too — no delete).
function handOut(file, ref, handover) {
  updateProfile(p => {
    const l = located(p, ref);
    if (!l) return;
    if (l.x) { l.c.cards = l.c.cards.filter(y => y !== l.x); return; }
    p.characters = p.characters.filter(c => c !== l.c);
    p.team_order = p.team_order.filter(id => id !== l.c.id);
    p.team_out = (p.team_out || []).filter(id => id !== l.c.id);
    const at = new Date().toISOString();
    (p.deleted ||= {})[l.c.id] = at;
    (p.ca_gone ||= {})[l.c.id] = { at, handover };
  }, file);
}
const newUid = () => `c_${randomBytes(4).toString('hex')}`;
// Take a delivered card / character into my profile (once per hand-over: p.ca_in). → '' or why not (it stays in the inbox)
function takeIn(file, cat, it) {
  const pl = it.payload;
  if (!pl || pl.game !== 'chaosd6' || !['card', 'character'].includes(pl.type)) return 'not a chaosD6 resource';
  return updateProfile(p => {
    if (p.ca_in?.[it.handover]) return '';
    const at = new Date().toISOString(), from = `cryptoAnarchy: ${pl.from?.team || it.from_system || 'another team'}`.slice(0, 60);
    const mkCard = (y, where) => {
      if (!['skill', 'effect'].includes(y?.kind) || !y.id) return null;
      const x = { uid: newUid(), kind: y.kind, id: String(y.id), where, from, new: true, traded: true, taken_at: at };
      const ref = foreignRefOf(y);
      if (ref) { x.ref = ref; x.source = { ...ref, kind: y.kind, ...(y.custom ? { custom: true } : {}) }; }
      if (y.met) x.met = true;
      if (y.custom) x.custom = true;
      return x;
    };
    if (pl.type === 'card') {
      const c = topCharacter(p);
      if (!c) return 'make a character first: the card goes to its archive';
      const x = mkCard(pl.card, 'archive');
      if (!x) return 'a bad card';
      c.cards.push(x);
    } else {
      if (p.characters.length >= CHARACTER_MAX) return `your team has ${CHARACTER_MAX} characters — make room first`;
      const src = pl.character || {};
      if (!src.name || !src.base_character || !src.stats) return 'a bad character';
      const c = structuredClone(src);
      if (!c.id || characterOf(p, c.id) || p.deleted?.[c.id]) c.id = `pc_${randomBytes(4).toString('hex')}`;
      c.cards = (src.cards || []).map(y => mkCard(y, y.where === 'deck' ? 'deck' : 'archive')).filter(Boolean);
      Object.assign(c, { team: p.team_name, locked: true, from, received_at: at });
      if (!c.cards.length && !c.actions) return 'a bad character';
      p.characters.push(c);
      p.team_order.push(c.id);
    }
    (p.ca_in ||= {})[it.handover] = at;
    const keys = Object.keys(p.ca_in);
    if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete p.ca_in[k];
    return '';
  }, file);
}

/** The background sync: only once a toggle made the key (no key, no network). */
export function startCaSync(file, cat) {
  const s = st(file);
  if (s.timer) return;
  s.timer = setInterval(() => {
    if (!fs.existsSync(keyFile(file))) return;
    caSyncNow(file, cat).catch(e => note(file, `sync: ${e.message}`));
  }, ENV.CA_SYNC_EVERY_MS ? Number(ENV.CA_SYNC_EVERY_MS) : SYNC_EVERY_MS);
  s.timer.unref?.();
}
