// Public real-time bus over Nostr relays (NIP-01). Every peer in a dimension
// publishes ephemeral events (kind 29517 — relays forward but never store
// them) tagged with the dimension id, and subscribes to the same tag. This is
// what lets players on different machines, all behind NAT, exchange the
// commit/reveal handshake without anyone hosting anything: the relays are
// public, plentiful and speak WSS on :443, so corporate proxies let them
// through where libp2p's TCP/hole-punching would not. libp2p still runs for
// LAN/direct speed; the bus is the path that is always there.
//
//   const bus = createNostrBus({ relays, dimId, label, onEvent(type, payload, meta) })
//   bus.publish('env', envelope)      // queued, bundled, fanned out to every connected relay
//   bus.pubkey                        // this process's (or machine hub's) ephemeral identity
//   bus.stats()                       // { open, sent, received, dropped, relays, lat }
//   bus.close()
//
// Keys are ephemeral (one per process) — authority over game state stays with
// the signed hashgraph envelopes, the Nostr signature only proves "same sender
// as before" within a session.
//
// Bundling (2026-12-03, phone test "4S - Ashfall Micro"): one key, one socket per relay and one event per
// item per unit put the phone (6 units, one IP) and the desktop (8 unit processes, one IP) far over the public
// relays' limits — relay.nostr.net "too many events from this key (60/60s)" / "from your IP (120/60s)";
// P-Fenwick sent 283 events, 221 rejections, and nothing re-sends a rejected event — and the reveals that got
// through came ~3.5 s late, past the 0.4 + 1.2 s window, both ways. Now:
//   - every bus in a PROCESS shares one transport (globalThis, so the team host's per-unit module copies share
//     it too): one key, one socket per relay, one REQ per dimension tag;
//   - publishes are queued and flushed every NOSTR_BATCH_MS (80) as ONE event per dimension tag, the items
//     deflate-compressed when that pays (content {z}), split when a bundle passes MAX_EVENT_BYTES;
//   - a token bucket keeps the transport under NOSTR_MAX_PER_MIN (50) events per minute — a bundle waits for a
//     token and only grows meanwhile (latency, never a rejection);
//   - with NOSTR_HUB_URL (the desktop launcher sets it, ui-server.mjs /nostr-hub) a unit process hands its items
//     to the launcher, whose transport bundles for the whole machine — one IP, one key; if the hub is gone the
//     process falls back to its own transport;
//   - the other buses of the same transport (sibling units, hub clients) get each item at once, as they used to
//     through the relays under their own keys.
// Receivers read both the bundle and the old one-item event; NOSTR_BATCH=0 sends the old form (older builds).
//
// Fast lane (2026-12-04, user: "Try with relay over OCI if it will be faster and fallback to as it is"): our own relay
// (tools/oci/bus-relay.mjs behind Caddy on the OCI seed, NOSTR_FAST_RELAYS) is listed first. It allows far more than
// the public 60/min, so it gets its own queue flushed every BATCH_MS with its own generous bucket (NOSTR_FAST_MAX_PER_MIN)
// — the public relays keep their 50/min bucket and still carry every item (fallback, and the path older builds read).
// Each item carries `iid` (sender key + counter); a receiver delivers an item once, from whichever copy came first.

import './system-ca.mjs';   // OS trust store (TLS inspection) - before any TLS connection
import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

// `nostr.bitcoiner.social` is intentionally left out: it enforces a
// web-of-trust policy and rejects every event from our ephemeral chaosD6
// identities. Every publish there used to spit a "Policy violated and pubkey
// is not in our web of trust" line into the log. The remaining three relays
// accept us without a trust graph.
// BUS_WS=ws: the `ws` package rather than the global WebSocket (Node 22's undici one failed on some relays from WSL)
const WebSocketImpl = process.env.BUS_WS === 'ws' || typeof globalThis.WebSocket !== 'function' ? (await import('ws')).default : globalThis.WebSocket;
const splitList = (s) => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
// a WebSocket error event's reason (undici ErrorEvent .error.cause / .message; the ws package: an Error)
export const wsErrText = (e) => { const x = e?.error ?? e; const c = x?.cause; return [x?.message || e?.message || String(x?.type || e?.type || 'error'), c?.code || x?.code, c?.message].filter(Boolean).join(' · ').slice(0, 200); };
export const FAST_RELAYS = splitList(process.env.NOSTR_FAST_RELAYS ?? 'wss://92-5-138-121.sslip.io/nostr');
export const DEFAULT_RELAYS = process.env.NOSTR_RELAYS ? splitList(process.env.NOSTR_RELAYS)
  : [...new Set([...FAST_RELAYS, 'wss://relay.primal.net', 'wss://relay.snort.social', 'wss://relay.nostr.net'])];
export const CHAOS_KIND = 29517;            // ephemeral range 20000–29999
const TAG_PREFIX = 'chaosd6:';
const LOOKBACK_SEC = 30;                    // how far back a fresh subscription asks for
const MAX_AGE_SEC = 30;                     // ignore anything older — a replay from a previous run, not a live peer
const BATCH = process.env.NOSTR_BATCH !== '0';
const BATCH_MS = Math.max(0, Number(process.env.NOSTR_BATCH_MS ?? 80));
const MAX_PER_MIN = Math.max(6, Number(process.env.NOSTR_MAX_PER_MIN || 50));   // relay.nostr.net: 60/60s per key
const BURST = 6;
const FAST_MAX_PER_MIN = Math.max(60, Number(process.env.NOSTR_FAST_MAX_PER_MIN || 1200));   // bus-relay.mjs: 3000/min per IP
const FAST_BURST = 20;
const MAX_EVENT_BYTES = 48_000;             // content of one bundle (relays cap events at ~64–128 KB)
const ZIP_FROM = 1024;                      // deflate a bundle from this many JSON bytes on
const IDLE_CLOSE_MS = 60_000;               // a transport with no bus left closes its sockets after this
// Same-process fast lane (lag program P6, 2026-12-11): the phone's hero and its team-host workers are isolates of ONE
// process with no machine hub, so their commits / reveals went out to the internet relays and back (phone /lag: every
// unit still missing at a wait's end sat in another isolate of the same phone). A BroadcastChannel per dimension tag
// hands env / state / clock items to every other isolate at once; a realm (this module instance) skips its own
// messages — its buses already get the transport's local echo. Receivers dedupe as for any copy (envelope _hash,
// idempotent state merges); the relays still carry every item. LOCAL_LANE=0: off, =1: on even beside a machine hub; default: only without one (2026-12-11 desktop A/B, hub present: lane on swarm-0446 16 div / 620 catch-ups vs off swarm-0505 0 / 464 — the hub's echo already covers it, the lane only doubled every item).
const LOCAL_LANE = process.env.LOCAL_LANE === '0' ? 'off' : process.env.LOCAL_LANE === '1' ? 'on' : 'auto';
const LOCAL_TYPES = new Set(['env', 'state', 'clock']);
const REALM = Math.random().toString(36).slice(2, 12);
let LocalBC = globalThis.BroadcastChannel || null;
let WT = null; try { WT = await import('node:worker_threads'); } catch { WT = null; }
if (!LocalBC) LocalBC = WT?.BroadcastChannel || null;
// Device hub (lag program P7, 2026-12-13): one transport per DEVICE, not per isolate. The main thread serves it on
// HUB_CH; a worker registers per dimension tag (its isolate id = its reply channel) and hands every item over; the
// main thread's transport bundles them with its own and sends what the relays bring to each worker's channel.
// Items the P6 lane already carried between isolates (env / state / clock, flagged laned) are not echoed across
// isolates a second time — exactly the copies each isolate got before. NOSTR_DEVICE_HUB=0: every isolate its own.
const DEVICE_HUB = process.env.NOSTR_DEVICE_HUB !== '0';
const LOG_EVERY_MS = Number(process.env.RELAY_LOG_EVERY_MS) || 600_000;   // socket errors / reopens of a relay: one line per this, at most
const IS_MAIN = !WT || WT.isMainThread !== false;
const ISOLATE = (globalThis.__chaosIsolateId ??= Math.random().toString(36).slice(2, 10));
const HUB_CH = 'chaosd6-nostr-device-hub';
const HUB_WAIT_MS = 1500;
const HUB_STALL_MS = Math.max(1000, Number(process.env.NOSTR_HUB_STALL_MS || 2000));   // main thread silent that long → own transport

const utf8 = new TextEncoder();

function signEvent(sk, pk, { kind, tags, content, created_at }) {
  const ser = JSON.stringify([0, pk, created_at, kind, tags, content]);
  const idBytes = sha256(utf8.encode(ser));
  const sig = bytesToHex(schnorr.sign(idBytes, sk));
  return { id: bytesToHex(idBytes), pubkey: pk, created_at, kind, tags, content, sig };
}

// Event content ⇄ items. An item is { type, payload, from, sent_at } (the old event body).
export function encodeItems(items) {
  if (!BATCH) return items.map(it => JSON.stringify(it));
  const out = [];
  const pack = (list) => {
    const json = JSON.stringify({ batch: list });
    const content = json.length >= ZIP_FROM ? JSON.stringify({ z: deflateRawSync(Buffer.from(json)).toString('base64') }) : json;
    if (content.length <= MAX_EVENT_BYTES || list.length === 1) { out.push(content); return; }
    const h = Math.ceil(list.length / 2); pack(list.slice(0, h)); pack(list.slice(h));
  };
  pack(items);
  return out;
}
export function decodeItems(content) {
  let body = JSON.parse(content);
  if (body && typeof body.z === 'string') body = JSON.parse(inflateRawSync(Buffer.from(body.z, 'base64')).toString());
  if (Array.isArray(body?.batch)) return body.batch;
  return body && body.type ? [body] : [];
}

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

// One set of relay sockets + one key + the bundling queue, shared by every bus registered on it.
function createTransport(relays) {
  const sk = randomBytes(32);
  const pk = bytesToHex(schnorr.getPublicKey(sk));
  const subs = new Map();                  // dTag -> subId
  const buses = new Set();                 // registered bus instances { dTag, deliver(item, meta), opened(url), note(...) }
  const seen = new Set(), seenOrder = [];  // event ids already delivered (dedupe across relays)
  const RATE_REST_MS = Math.max(1000, Number(process.env.NOSTR_RATE_REST_MS || 30_000));
  const sockets = new Map();               // url -> { ws, open, backoff, timer }
  const queue = new Map();                 // dTag -> items (public relays)
  const fastQueue = new Map();             // dTag -> items (our own relays, FAST_RELAYS)
  const fastUrls = new Set(relays.filter(u => FAST_RELAYS.includes(u)));
  const seenItems = new Set(), seenItemOrder = [];   // item iids already delivered (one item reaches us on both lanes)
  let iidSeq = 0;
  const wins = {};                         // relay url -> items it delivered first (which lane is faster, in the stats)
  const stats = { open: 0, events: 0, dropped: 0, relays: {} };
  const lat = [];                          // ms from sent_at to delivery, last 200
  let flushTimer = null, idleTimer = null, closed = false;
  let tokens = BURST, tokenAt = Date.now();
  let fastTokens = FAST_BURST, fastTokenAt = Date.now(), fastTimer = null;
  const log = (...a) => { for (const b of buses) return b.log(...a); };
  const warn = (...a) => { for (const b of buses) return b.warn(...a); };

  function remember(id) {
    if (seen.has(id)) return false;
    seen.add(id); seenOrder.push(id);
    if (seenOrder.length > 4000) for (const old of seenOrder.splice(0, 2000)) seen.delete(old);
    return true;
  }
  function rememberItem(iid) {
    if (seenItems.has(iid)) return false;
    seenItems.add(iid); seenItemOrder.push(iid);
    if (seenItemOrder.length > 20000) for (const old of seenItemOrder.splice(0, 10000)) seenItems.delete(old);
    return true;
  }
  const req = (slot, dTag) => {
    if (!subs.has(dTag)) subs.set(dTag, `chaos-${Math.random().toString(36).slice(2, 8)}`);
    try { slot.ws.send(JSON.stringify(['REQ', subs.get(dTag), { kinds: [CHAOS_KIND], '#d': [dTag], since: Math.floor(Date.now() / 1000) - LOOKBACK_SEC }])); } catch {}
  };

  function handleFrame(url, raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!Array.isArray(m)) return;
    if (m[0] === 'EVENT' && m[2]) {
      const ev = m[2];
      if (ev.kind !== CHAOS_KIND || ev.pubkey === pk) return;
      const dTag = (ev.tags || []).find(t => t[0] === 'd')?.[1];
      if (!dTag || ![...buses].some(b => b.dTag === dTag)) return;
      if (Math.floor(Date.now() / 1000) - ev.created_at > MAX_AGE_SEC) return;
      if (!remember(ev.id)) { for (const b of buses) if (b.dTag === dTag) b.meter?.('in', 'dup', null, raw.length); return; }
      let items; try { items = decodeItems(ev.content); } catch { return; }
      const share = Math.round(raw.length / Math.max(1, items.length));
      for (const it of items) {
        if (typeof it.iid === 'string' && !rememberItem(it.iid)) { for (const b of buses) if (b.dTag === dTag) b.meter?.('in', 'dup', null, share); continue; }
        wins[url] = (wins[url] || 0) + 1;
        if (typeof it.sent_at === 'number') { lat.push(Date.now() - it.sent_at); if (lat.length > 200) lat.shift(); }
        const meta = { from: it.from, pubkey: ev.pubkey, relay: url, created_at: ev.created_at, sent_at: it.sent_at };
        for (const b of buses) if (b.dTag === dTag) b.deliver(it, meta, share);
      }
    } else if (m[0] === 'OK' && m[2] === false) {
      stats.dropped++;
      const sl = sockets.get(url);
      if (sl && /rate.?limit|too many/i.test(String(m[3] || '')) && !(sl.restUntil > Date.now())) {
        sl.rest = Math.min(300_000, sl.rest ? sl.rest * 2 : RATE_REST_MS); sl.restUntil = Date.now() + sl.rest; stats.rests = (stats.rests || 0) + 1;
        warn(`nostr ${url} rate-limits me — no events to it for ${Math.round(sl.rest / 1000)} s (still reading it; rest #${stats.rests})`);
      }
      if (stats.dropped <= 3 || stats.dropped % 50 === 0) warn(`nostr ${url} rejected event (#${stats.dropped}): ${m[3]}`);
    } else if (m[0] === 'OK' && m[2] === true) {
      const sl = sockets.get(url); if (sl?.rest && !(sl.restUntil > Date.now())) sl.rest = 0;   // took one again: the next rest starts short
    } else if (m[0] === 'NOTICE') {
      warn(`nostr ${url} notice: ${String(m[1]).slice(0, 120)}`);
    } else if (m[0] === 'CLOSED') {
      warn(`nostr ${url} closed subscription: ${m[2]}`);
    }
  }

  function connect(url) {
    if (closed) return;
    const slot = sockets.get(url) || { ws: null, open: false, backoff: 1000, timer: null };
    sockets.set(url, slot);
    let ws;
    try { ws = new WebSocketImpl(url); } catch (e) { return scheduleReconnect(url, slot); }
    slot.ws = ws;
    ws.onopen = () => {
      slot.open = true; slot.backoff = 1000; stats.open++;
      stats.relays[url] = 'open';
      for (const dTag of new Set([...buses].map(b => b.dTag))) req(slot, dTag);
      // the first open, then reopens at most every LOG_EVERY_MS (a relay that drops us — 16 sockets per IP — reopened every backoff)
      slot.opens = (slot.opens || 0) + 1;
      if (slot.opens === 1 || Date.now() - (slot.openLogAt || 0) >= LOG_EVERY_MS) { log(`nostr ↔ ${url}${slot.opens > 1 ? ` (open #${slot.opens}${slot.errs ? `, ${slot.errs} socket error(s) so far` : ''})` : ''}`); slot.openLogAt = Date.now(); }
      for (const b of buses) b.opened(url);
    };
    ws.onmessage = (e) => handleFrame(url, typeof e.data === 'string' ? e.data : e.data.toString());
    ws.onerror = (e) => {
      if (slot.ws !== ws) return;   // a socket already handled (our close() below fires a 2nd error on Node 22)
      stats.relays[url] = 'error';
      // the reason, on the first error, then at most every LOG_EVERY_MS: a relay that never opens said only "error" in the bus line
      slot.errs = (slot.errs || 0) + 1;
      if (Date.now() - (slot.errLogAt || 0) >= LOG_EVERY_MS) slot.errLogAt = Date.now(), warn(`nostr ${url} socket error #${slot.errs}: ${wsErrText(e)}`);
      // Node 22's WebSocket fires no 'close' after a failed connect — without this the relay was never tried again
      if (ws.readyState !== 1) setTimeout(() => { ws.onclose?.(); try { ws.close(); } catch {} }, 0);
    };
    ws.onclose = () => {
      if (sockets.get(url) !== slot || slot.ws !== ws) return;   // closed on purpose (idle transport), or already handled
      if (slot.open) stats.open--;
      slot.open = false; slot.ws = null; stats.relays[url] = 'closed';
      scheduleReconnect(url, slot);
    };
  }
  function scheduleReconnect(url, slot) {
    if (closed || slot.timer) return;
    slot.timer = setTimeout(() => { slot.timer = null; connect(url); }, slot.backoff);
    slot.backoff = Math.min(slot.backoff * 2, 30_000);
  }
  const openSlots = () => [...sockets.values()].filter(s => s.open && s.ws?.readyState === 1);
  const openOf = (fast) => {
    const all = [...sockets.entries()].filter(([u, s]) => fastUrls.has(u) === fast && s.open && s.ws?.readyState === 1).map(([, s]) => s);
    const awake = all.filter(s => !(s.restUntil > Date.now()));
    if (awake.length || fast) return awake.length ? awake : all;
    // every public relay resting: the fast lane carries it alone; with no fast lane open, use them anyway
    return openOf(true).length ? [] : all;
  };
  function sendEvent(slots, dTag, kindTag, content) {
    const now = Math.floor(Date.now() / 1000);
    const ev = signEvent(sk, pk, { kind: CHAOS_KIND, created_at: now, tags: [['d', dTag], ['t', kindTag], ['expiration', String(now + 300)]], content });
    remember(ev.id);   // never echo our own event back through another relay
    const frame = JSON.stringify(['EVENT', ev]);
    for (const s of slots) { try { s.ws.send(frame); } catch {} }
    stats.events++;
  }

  function refill() {
    const now = Date.now();
    tokens = Math.min(BURST, tokens + (now - tokenAt) * MAX_PER_MIN / 60_000); tokenAt = now;
  }
  function schedule(ms) { if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; flush(); }, ms); }
  function flushFast() {
    if (!fastQueue.size) return;
    const slots = openOf(true);
    if (!slots.length) { fastQueue.clear(); return; }
    const now = Date.now();
    fastTokens = Math.min(FAST_BURST, fastTokens + (now - fastTokenAt) * FAST_MAX_PER_MIN / 60_000); fastTokenAt = now;
    for (const [dTag, items] of fastQueue) {
      if (fastTokens < 1) { scheduleFast(Math.ceil((1 - fastTokens) * 60_000 / FAST_MAX_PER_MIN)); return; }
      fastQueue.delete(dTag);
      for (const content of encodeItems(items)) { fastTokens -= 1; sendEvent(slots, dTag, 'batch', content); }
    }
  }
  function scheduleFast(ms) { if (!fastTimer) fastTimer = setTimeout(() => { fastTimer = null; flushFast(); }, ms); }
  function flush() {
    if (!queue.size) return;
    const slots = openOf(false);
    if (!slots.length) { queue.clear(); return; }   // no relay open: dropped, as an unbundled publish was
    for (const [dTag, items] of queue) {
      const contents = encodeItems(items);
      refill();
      if (tokens < contents.length && tokens < 1) { schedule(Math.ceil((1 - tokens) * 60_000 / MAX_PER_MIN)); return; }   // wait for a token; the bundle only grows
      queue.delete(dTag);
      for (const content of contents) { tokens -= 1; sendEvent(slots, dTag, BATCH ? 'batch' : (items[0]?.type || 'env'), content); }
    }
    if (queue.size) schedule(BATCH_MS);
  }

  const t = {
    pubkey: pk, relays: [...relays],
    register(b) {
      clearTimeout(idleTimer); idleTimer = null;
      const fresh = ![...buses].some(x => x.dTag === b.dTag);
      buses.add(b);
      if (!sockets.size) for (const url of relays) connect(url);
      else { if (fresh) for (const s of openSlots()) req(s, b.dTag); setTimeout(() => { for (const s of sockets.entries()) if (s[1].open) b.opened(s[0]); }, 0); }
    },
    unregister(b) {
      buses.delete(b);
      if (![...buses].some(x => x.dTag === b.dTag) && subs.has(b.dTag)) { for (const s of openSlots()) { try { s.ws.send(JSON.stringify(['CLOSE', subs.get(b.dTag)])); } catch {} } subs.delete(b.dTag); }
      if (!buses.size && !idleTimer) idleTimer = setTimeout(() => { idleTimer = null; if (buses.size) return; const old = [...sockets.values()]; sockets.clear(); stats.open = 0; for (const s of old) { clearTimeout(s.timer); s.timer = null; try { s.ws?.close(); } catch {} } }, IDLE_CLOSE_MS);
    },
    // An item from bus `from` (null = from outside, e.g. a hub client): to the other buses of this tag now, to the
    // relays with the next flush. Returns how many relays are open (the old publish() result).
    enqueue(from, dTag, item, opts = {}) {
      if (!opts.echoed) for (const b of buses) if (b !== from && b.dTag === dTag && b.local !== false && !(opts.laned && (b.proxy || null) !== (from?.proxy || null))) b.deliver(item, { from: item.from, pubkey: pk, relay: 'local', created_at: Math.floor(Date.now() / 1000), sent_at: item.sent_at }, 0);
      const n = openSlots().length;
      if (!n) return 0;
      if (BATCH && typeof item.iid !== 'string') item.iid = `${pk.slice(0, 10)}:${(++iidSeq).toString(36)}`;
      if (BATCH && openOf(true).length) { const f = fastQueue.get(dTag) || []; f.push(item); fastQueue.set(dTag, f); if (!BATCH_MS) flushFast(); else scheduleFast(BATCH_MS); }
      if (openOf(false).length) { const q = queue.get(dTag) || []; q.push(item); queue.set(dTag, q); if (!BATCH_MS) flush(); else schedule(BATCH_MS); }
      return n;
    },
    openCount() { return openSlots().length; },
    stats() { return { open: stats.open, events: stats.events, dropped: stats.dropped, relays: { ...stats.relays }, lat_ms: median(lat), lat_n: lat.length, first: { ...wins } }; },
  };
  return t;
}

// Per process, per relay list: the shared transport (globalThis — the team host loads a module copy per unit).
function sharedTransport(relays) {
  const reg = (globalThis.__chaosNostrTransports ??= new Map());
  const key = relays.join(',');
  if (!reg.has(key)) reg.set(key, createTransport(relays));
  return reg.get(key);
}

// NOSTR_HUB_URL: hand items to the machine's hub (ui-server.mjs /nostr-hub) instead of our own transport.
function hubTransport(url, relays) {
  const reg = (globalThis.__chaosNostrHubs ??= new Map());
  if (reg.has(url)) return reg.get(url);
  const buses = new Set();
  let ws = null, up = false, failed = false, hubPk = null, opened = [];
  const pending = [];
  let fallback = null;
  const toFallback = (why) => {
    if (fallback) return;
    failed = true; fallback = sharedTransport(relays);
    for (const b of buses) { b.warn(`nostr hub ${url} ${why} — using my own relay connections`); fallback.register(b); }
  };
  const connect = () => {
    try { ws = new WebSocketImpl(url); } catch (e) { toFallback(`unreachable (${e.message})`); return; }
    const timer = setTimeout(() => { if (!up) { try { ws.close(); } catch {} toFallback('did not answer in 3 s'); } }, 3000);
    ws.onopen = () => { up = true; clearTimeout(timer); for (const b of buses) ws.send(JSON.stringify({ op: 'reg', dTag: b.dTag, relays })); for (const p of pending.splice(0)) ws.send(p); };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(typeof e.data === 'string' ? e.data : e.data.toString()); } catch { return; }
      if (m.op === 'hello') hubPk = m.pubkey;
      else if (m.op === 'open') { opened.push(m.url); for (const b of buses) if (b.dTag === m.dTag) b.opened(m.url); }
      else if (m.op === 'ev') { for (const b of buses) if (b.dTag === m.dTag) b.deliver(m.item, m.meta, m.bytes || 0); }   // braces: a bare `else` here bound to the inner if (stats never landed)
      else if (m.op === 'stats') t._stats = m.stats;
    };
    ws.onclose = () => { clearTimeout(timer); const was = up; up = false; if (!failed) toFallback(was ? 'closed' : 'refused'); };
    ws.onerror = () => {};
  };
  const t = {
    get pubkey() { return fallback ? fallback.pubkey : hubPk; }, relays: [...relays], _stats: null,
    register(b) { buses.add(b); if (fallback) return fallback.register(b); if (!ws) connect(); else if (up) ws.send(JSON.stringify({ op: 'reg', dTag: b.dTag, relays })); },
    unregister(b) {
      buses.delete(b);
      if (fallback) fallback.unregister(b);
      else if (up && ![...buses].some(x => x.dTag === b.dTag)) ws.send(JSON.stringify({ op: 'unreg', dTag: b.dTag }));   // a sibling unit may still read this tag
    },
    enqueue(from, dTag, item) {
      if (fallback) return fallback.enqueue(from, dTag, item);
      for (const b of buses) if (b !== from && b.dTag === dTag) b.deliver(item, { from: item.from, pubkey: hubPk, relay: 'local', created_at: Math.floor(Date.now() / 1000), sent_at: item.sent_at }, 0);
      const msg = JSON.stringify({ op: 'pub', dTag, item });
      if (up) ws.send(msg); else pending.push(msg);
      return t._stats?.open ?? 1;
    },
    openCount() { return fallback ? fallback.openCount() : (t._stats?.open ?? (up ? 1 : 0)); },
    stats() { return fallback ? fallback.stats() : (t._stats || { open: up ? 1 : 0, events: 0, dropped: 0, relays: {}, lat_ms: null, lat_n: 0 }); },
  };
  reg.set(url, t);
  return t;
}

// P7 server: the main thread's side of the device hub (once per process).
function startDeviceHub() {
  if (globalThis.__chaosNostrDeviceHub || !LocalBC) return;
  let up; try { up = new LocalBC(HUB_CH); } catch { return; }
  up.unref?.();
  const clients = new Map();   // `${iso}|${dTag}` -> { b, tr }
  const downs = new Map();     // iso -> reply channel
  const downOf = (iso) => { let d = downs.get(iso); if (!d) { d = new LocalBC(`${HUB_CH}:${iso}`); d.unref?.(); downs.set(iso, d); } return d; };
  const post = (iso, m) => { try { downOf(iso).postMessage(m); } catch {} };
  up.onmessage = (ev) => {
    const m = ev?.data;
    if (!m || typeof m.iso !== 'string' || typeof m.dTag !== 'string') return;
    const k = `${m.iso}|${m.dTag}`;
    let c = clients.get(k);
    if (m.op === 'reg') {
      if (!c) {
        const tr = sharedTransport(Array.isArray(m.relays) && m.relays.length ? m.relays : DEFAULT_RELAYS);
        const b = { dTag: m.dTag, proxy: m.iso, log: () => {}, warn: (x) => console.warn(`[nostr-device-hub] ${x}`),
          deliver: (item, meta, bytes) => post(m.iso, { op: 'ev', dTag: m.dTag, item, meta, bytes }),
          opened: (url) => post(m.iso, { op: 'open', dTag: m.dTag, url }) };
        c = { b, tr }; clients.set(k, c); tr.register(b);
      }
      post(m.iso, { op: 'hello', dTag: m.dTag, pubkey: c.tr.pubkey });
    } else if (m.op === 'unreg') { if (c) { c.tr.unregister(c.b); clients.delete(k); } }
    else if (m.op === 'pub' && c && m.item) c.tr.enqueue(c.b, m.dTag, m.item, { laned: !!m.laned });
  };
  const timer = setInterval(() => { for (const [k, c] of clients) post(k.split('|')[0], { op: 'stats', dTag: c.b.dTag, stats: c.tr.stats() }); }, 2000);
  timer.unref?.();
  const beat = setInterval(() => { for (const iso of downs.keys()) post(iso, { op: 'beat', dTag: '' }); }, 500);   // liveness for the workers
  beat.unref?.();
  globalThis.__chaosNostrDeviceHub = { clients };
}
if (DEVICE_HUB && IS_MAIN && LocalBC && !process.env.NOSTR_HUB_URL) startDeviceHub();

// P7 client: a worker isolate's transport — the main thread's, through the channel (own transport if it never answers).
function deviceHubTransport(relays) {
  const reg = (globalThis.__chaosNostrDeviceClients ??= new Map());
  const key = relays.join(',');
  if (reg.has(key)) return reg.get(key);
  const buses = new Set(), helloed = new Set();
  let fallback = null, hubPk = null, stats = null, lastOpen = [];
  const pending = [];   // [from, dTag, item, opts] until the hub answers (or replayed into my own transport)
  const recent = [];    // [at, from, dTag, item, opts] handed to the hub lately — re-sent if it turns out to be frozen
  let hubAt = Date.now(), tickAt = Date.now();
  const up = new LocalBC(HUB_CH), down = new LocalBC(`${HUB_CH}:${ISOLATE}`);
  up.unref?.(); down.unref?.();
  const send = (m) => { try { up.postMessage({ ...m, iso: ISOLATE }); } catch {} };
  const toFallback = (why) => {
    if (fallback) return;
    fallback = sharedTransport(relays);
    for (const b of buses) { b.warn(`nostr device hub ${why} — using my own relay connections`); fallback.register(b); }
    for (const [from, dTag, item, opts] of pending.splice(0)) fallback.enqueue(from, dTag, item, { ...opts, echoed: true });
    for (const [, from, dTag, item, opts] of recent.splice(0)) fallback.enqueue(from, dTag, item, { ...opts, echoed: true });
    clearInterval(watch);
    try { up.close(); down.close(); } catch {}
  };
  const watch = setInterval(() => {
    const now = Date.now(), late = now - tickAt > 1000;   // my own loop was frozen: the hub's messages may still be queued
    tickAt = now;
    if (late) { hubAt = now; return; }
    while (recent.length && recent[0][0] < now - HUB_STALL_MS - 1000) recent.shift();
    if (helloed.size && now - hubAt > HUB_STALL_MS) toFallback(`(the main thread) silent for ${now - hubAt} ms`);
  }, 250);
  watch.unref?.();
  const timer = setTimeout(() => { if (!helloed.size) toFallback(`did not answer in ${HUB_WAIT_MS} ms`); }, HUB_WAIT_MS);
  timer.unref?.();
  down.onmessage = (ev) => {
    const m = ev?.data;
    if (!m || fallback) return;
    hubAt = Date.now();
    if (m.op === 'beat') return;
    if (m.op === 'hello') {
      hubPk = m.pubkey;
      if (!helloed.size) for (const b of buses) b.log(`nostr: relays via the main thread (device hub)`);
      helloed.add(m.dTag);
      for (let i = 0; i < pending.length;) { const p = pending[i]; if (p[1] === m.dTag) { send({ op: 'pub', dTag: p[1], item: p[2], laned: !!p[3].laned }); pending.splice(i, 1); } else i++; }
    } else if (m.op === 'ev') { for (const b of buses) if (b.dTag === m.dTag) b.deliver(m.item, m.meta, m.bytes || 0); }
    else if (m.op === 'open') { lastOpen.push(m.url); for (const b of buses) if (b.dTag === m.dTag) b.opened(m.url); }
    else if (m.op === 'stats') stats = m.stats;
  };
  const t = {
    get pubkey() { return fallback ? fallback.pubkey : hubPk; }, relays: [...relays],
    register(b) { buses.add(b); if (fallback) return fallback.register(b); send({ op: 'reg', dTag: b.dTag, relays }); },
    unregister(b) {
      buses.delete(b);
      if (fallback) return fallback.unregister(b);
      if (![...buses].some(x => x.dTag === b.dTag)) { send({ op: 'unreg', dTag: b.dTag }); helloed.delete(b.dTag); }
    },
    enqueue(from, dTag, item, opts = {}) {
      if (fallback) return fallback.enqueue(from, dTag, item, opts);
      // my isolate's other buses at once, as the shared transport does
      for (const b of buses) if (b !== from && b.dTag === dTag) b.deliver(item, { from: item.from, pubkey: hubPk, relay: 'local', created_at: Math.floor(Date.now() / 1000), sent_at: item.sent_at }, 0);
      if (helloed.has(dTag)) { send({ op: 'pub', dTag, item, laned: !!opts.laned }); recent.push([Date.now(), from, dTag, item, opts]); }
      else pending.push([from, dTag, item, opts]);
      return stats?.open ?? 1;
    },
    openCount() { return fallback ? fallback.openCount() : (stats?.open ?? (helloed.size ? 1 : 0)); },
    stats() { return fallback ? fallback.stats() : { ...(stats || { open: 0, events: 0, dropped: 0, relays: {}, lat_ms: null, lat_n: 0 }), device_hub: true }; },
  };
  reg.set(key, t);
  return t;
}

// `meter(dir, type, envType, bytes)` (optional, telemetry only): called once per published item with its
// length × relays, and once per received item (duplicates across relays → type 'dup').
// `onOpen(url)` (optional): a relay socket just opened and subscribed — the first moment a publish can go out
// (peer.mjs sends its `who` + full state there: a publish before any relay is open reaches nobody).
export function createNostrBus({ relays = DEFAULT_RELAYS, dimId, label = 'peer', onEvent, onOpen = null, log = console.log, warn = console.warn, meter = null }) {
  const dTag = `${TAG_PREFIX}${dimId}`;
  const hub = process.env.NOSTR_HUB_URL || '';
  const tr = hub ? hubTransport(hub, relays) : (DEVICE_HUB && !IS_MAIN && LocalBC) ? deviceHubTransport(relays) : sharedTransport(relays);
  const counts = { sent: 0, received: 0, local: 0 };
  let closed = false;
  const me = {
    dTag, meter,
    log: (s) => log(`[${label}] ${s}`), warn: (s) => warn(`[${label}] ${s}`),
    deliver(item, meta, bytes) {
      if (closed) return;
      counts.received++;
      meter?.('in', item.type, item.payload?.type, bytes || JSON.stringify(item.payload ?? null).length);
      try { onEvent?.(item.type, item.payload, meta); } catch (e) { warn(`[${label}] nostr handler error: ${e.message}`); }
    },
    opened(url) { if (closed) return; try { onOpen?.(url); } catch (e) { warn(`[${label}] nostr onOpen error: ${e.message}`); } },
  };
  tr.register(me);
  let bc = null;
  if (LocalBC && (LOCAL_LANE === 'on' || (LOCAL_LANE === 'auto' && !hub))) {
    try {
      bc = new LocalBC(`chaosd6-local:${dTag}`);
      bc.onmessage = (ev) => {
        const m = ev?.data;
        if (closed || !m || m.realm === REALM || !m.item) return;
        counts.local++;
        me.deliver(m.item, { from: m.item.from, relay: 'local', created_at: Math.floor(Date.now() / 1000), sent_at: m.item.sent_at }, m.bytes || 0);
      };
      bc.unref?.();
    } catch { bc = null; }
  }
  return {
    get pubkey() { return tr.pubkey; },
    relays: [...relays],
    publish(type, payload) {
      if (closed) return 0;
      const item = { type, payload, from: label, sent_at: Date.now() };
      const n = tr.enqueue(me, dTag, item, { laned: !!(bc && LOCAL_TYPES.has(type)) });
      if (n) { counts.sent++; meter?.('out', type, payload?.type, JSON.stringify(payload ?? null).length * n); }
      if (bc && LOCAL_TYPES.has(type)) { try { bc.postMessage({ realm: REALM, item }); } catch {} }   // P6 same-process lane
      return n;
    },
    stats() { const s = tr.stats(); return { ...s, sent: counts.sent, received: counts.received, local: counts.local }; },
    close() { closed = true; tr.unregister(me); try { bc?.close(); } catch {} },
  };
}

// The machine hub (ui-server.mjs): local unit processes connect with NOSTR_HUB_URL and their items go out on this
// process's shared transport, bundled for the whole machine. `wss` = a ws WebSocketServer in noServer mode.
export function attachNostrHub(wss, { log = console.log } = {}) {
  wss.on('connection', (ws) => {
    const regs = new Map();   // dTag -> bus registered on the transport for this client
    let tr = null;
    const send = (o) => { try { if (ws.readyState === 1) ws.send(JSON.stringify(o)); } catch {} };
    const statsTimer = setInterval(() => { if (tr) send({ op: 'stats', stats: tr.stats() }); }, 2000);
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.op === 'reg' && m.dTag && !regs.has(m.dTag)) {
        tr ??= sharedTransport(Array.isArray(m.relays) && m.relays.length ? m.relays : DEFAULT_RELAYS);
        send({ op: 'hello', pubkey: tr.pubkey });
        const b = { dTag: m.dTag, log: () => {}, warn: (s) => log(`[nostr-hub] ${s}`),
          deliver: (item, meta, bytes) => send({ op: 'ev', dTag: m.dTag, item, meta, bytes }),
          opened: (url) => send({ op: 'open', dTag: m.dTag, url }) };
        regs.set(m.dTag, b); tr.register(b);
      } else if (m.op === 'unreg' && regs.has(m.dTag)) { tr.unregister(regs.get(m.dTag)); regs.delete(m.dTag); }
      else if (m.op === 'pub' && m.item && regs.has(m.dTag)) tr.enqueue(regs.get(m.dTag), m.dTag, m.item);
    });
    ws.on('close', () => { clearInterval(statsTimer); for (const b of regs.values()) tr?.unregister(b); regs.clear(); });
  });
}
