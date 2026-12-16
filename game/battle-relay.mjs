// Battle relay client (lag program P8, user 2026-12-10: "proceed with the temporary OCI relay in case there is a battle
// with more teams and players … once there are few teams and units on your 15 hexes range not to rely on this temporary
// relay"). The OCI bus relay (tools/oci/bus-relay.mjs) doubles as a SEQUENCER: while a battle is on, every unit near it
// sends its commits / reveals / fallbacks there too and the relay gives each unit's action one final verdict — `in`
// (its reveal came within the relay's limit after its commit; the reveal rides along) or `late` (it did not, or it never
// committed there; its fallback rides along). Every battle peer resolves a relay unit by its verdict, so a reveal that
// reached some peers late is in everybody's resolution or in nobody's. Gossip / the bus keep carrying everything.
//
// Temporary: the socket opens only while a battle is near (`engage()` keeps it wanted) and closes IDLE_MS after the
// last engage. `up` = the relay answered CHAOS_SEQ_OK (an older relay without the sequencer never does → never up).
//   wire: → ["CHAOS_SEQ_SUB", dim, {lite: 1}?]  ← ["CHAOS_SEQ_OK", dim, late_ms]
//         → ["CHAOS_SEQ", dim, a, "c"|"r"|"f", actor, env?]   → ["CHAOS_SEQ_ASK", dim, a, [ids]]
//         ← ["CHAOS_V", dim, a, actor, "in"|"late", env|null]
//
// One subscription per DEVICE (2026-12-16, Mix30-1215: every unit had its own socket and got every verdict with the whole
// envelope — ~35 subscribers × ~35 units a 3 KB reveal per action; the OCI relay's lane went from 35 ms to 1-1.3 s and 36%
// of the verdicts came late; user: "fix 1 and 2"):
//   - every client of one isolate (a team host's units, per-unit module copies too — globalThis) shares one LINK per
//     url + dimension: one socket, one verdict store;
//   - a worker isolate (the phone's team peers) uses the main thread's link through a BroadcastChannel (device hub, as
//     nostr-bus.mjs does for the bus); it falls back to a link of its own if the main thread does not answer / goes silent.
//     BATTLE_DEVICE_HUB=0: every isolate its own.
// Lite verdicts (fix 2): the SUB asks for {lite: 1} — an `in` verdict then carries only { _hash, type } of the judged
// reveal (every peer has it from gossip; peer.mjs resolves by the hash and asks the relay for the full copy if it never
// arrived: an ask's answer is the full verdict and replaces the stub). `late` verdicts keep the fallback. An older relay
// ignores the flag (full verdicts, as before). BATTLE_RELAY_LITE=0: full verdicts.
const ENV = globalThis.process?.env || {};
const IDLE_MS = 30_000;
const KEEP_ACTIONS = 16;
// `unreachable` (2026-12-15, Crowd-1215: 16 desktop heroes whose network refused the OCI relay waited SEAL_WAIT_MS 4 s
// on every battle action for verdicts that could never come — 80 catch-ups each, the phone waited for them in turn):
// wanted for this long without the relay's CHAOS_SEQ_OK = no verdict will reach me; peer.mjs then resolves from gossip
const UNREACHABLE_MS = Math.max(500, Number(ENV.BATTLE_RELAY_UNREACHABLE_MS || 3000));
const LITE = ENV.BATTLE_RELAY_LITE !== '0';
// stall watchdog (2026-12-16 Mix30b-1216: the phone's socket stayed open with nothing coming in for ~8 turns): sent since
// the last frame in, and nothing in for this long → reconnect. A verdict for my own reveal is normally back within ~1 s.
// 12 s, not 4 (Mix30c-1216: 4 s fired 11× on the phone while its path to OCI ran at 0.6-1.7 s — congestion, not a dead
// socket; every reconnect dropped what was in flight and asked full copies: 82/197 skipped vs 18/105 without it)
const STALL_MS = Math.max(1500, Number(ENV.BATTLE_RELAY_STALL_MS || 12000));
// Node < 22 (the phone's nodejs-mobile, a worker isolate there) has no global WebSocket — the `ws` package then, as
// mobile-entry.mjs does for the main thread
let WSImpl = ENV.BUS_WS === 'ws' ? null : globalThis.WebSocket;   // BUS_WS=ws: the ws package (see nostr-bus.mjs)
if (typeof WSImpl !== 'function') { try { WSImpl = (await import('ws')).default; } catch { WSImpl = null; } }
let LocalBC = globalThis.BroadcastChannel || null;
let WT = null; try { WT = await import('node:worker_threads'); } catch { WT = null; }
if (!LocalBC) LocalBC = WT?.BroadcastChannel || null;
const IS_MAIN = !WT || WT.isMainThread !== false;
const DEVICE_HUB = ENV.BATTLE_DEVICE_HUB !== '0' && !!LocalBC;
const HUB_CH = 'chaosd6-battle-hub';
const HUB_WAIT_MS = 2500, HUB_STALL_MS = 3000;
const ISOLATE = Math.random().toString(36).slice(2, 12);

const LOG_EVERY_MS = Number(ENV.RELAY_LOG_EVERY_MS) || 600_000;   // connection trouble: one line per this, at most
const isStub = (env) => !!env && !env.payload;

// The verdict store + message handling every link kind shares.
function verdictStore(L) {
  L.verdicts = new Map();   // action → Map(actor → { v, env, seal? })
  L.stats = { in: 0, late: 0, adopted: 0, drops: 0, full: 0 };
  L.clients = new Set();
  L.verdictsOf = (a) => {
    let vs = L.verdicts.get(a);
    if (!vs) {
      L.verdicts.set(a, vs = new Map());
      if (L.verdicts.size > KEEP_ACTIONS) for (const k of [...L.verdicts.keys()].sort((x, y) => x - y).slice(0, L.verdicts.size - KEEP_ACTIONS)) L.verdicts.delete(k);
    }
    return vs;
  };
  L.onVerdictMsg = (m) => {
    const vs = L.verdictsOf(m[2]);
    const cur = vs.get(m[3]);
    const env = m[5] && typeof m[5] === 'object' ? m[5] : null;
    // a verdict is final (a re-asked copy) — but a seal's stub gives way to the relay's own, and a lite stub to the full
    // copy an ask brought back (same verdict, its envelope)
    if (cur && !cur.seal && !(isStub(cur.env) && env?.payload && env._hash === cur.env._hash)) return;
    if (cur && !cur.seal) L.stats.full++;
    vs.set(m[3], { v: m[4], env }); if (!cur) L.stats[m[4]]++;
    for (const c of L.clients) { try { c.onVerdict?.(m[2], m[3], m[4], env); } catch (err) { c.warn(`[${c.label}] battle relay verdict handler: ${err.message}`); } }
  };
  L.adopt = (a, id, v, env) => { const vs = L.verdictsOf(a); if (vs.has(id)) return false; vs.set(id, { v, env: env || null, seal: true }); L.stats.adopted++; return true; };
  L.logger = () => [...L.clients][0] || { label: 'battle-relay', log: console.log, warn: console.warn };
}

// A socket of my own (the main thread, a desktop process, or a worker whose hub is gone).
function socketLink(url, dimId) {
  const L = { url, dimId, kind: 'socket' };
  verdictStore(L);
  let ws = null, ok = false, wantUntil = 0, nextTry = 0, backoff = 2000, lateMs = 3000, downSince = 0;
  let errs = 0, errsLogged = 0, errLogAt = 0;   // socket errors this outage; the last one logged (LOG_EVERY_MS)
  let rxAt = 0, txAt = 0;   // last frame in / last send (stall watchdog)
  L.opens = 0; L.stalls = 0;
  const lg = () => L.logger();
  function connect() {
    if (!WSImpl || !url) return;
    try { ws = new WSImpl(url); } catch (e) { ws = null; nextTry = Date.now() + backoff; return; }
    const me = ws;
    me.onopen = () => { try { me.send(JSON.stringify(['CHAOS_SEQ_SUB', dimId, ...(LITE ? [{ lite: 1 }] : [])])); } catch {} };
    me.onmessage = (e) => {
      rxAt = Date.now();
      const raw = typeof e.data === 'string' ? e.data : e.data.toString();
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (!Array.isArray(m) || m[1] !== dimId) return;
      if (m[0] === 'CHAOS_SEQ_OK') { if (Number(m[2]) > 0) lateMs = Number(m[2]); if (!ok) { ok = true; downSince = 0; L.opens++; backoff = 2000; const c = lg(); c.log(`[${c.label}] battle relay up (${url}, late after ${m[2]} ms${L.clients.size > 1 ? `, shared by ${L.clients.size} units here` : ''})${errs ? ` — after ${errs} socket error(s), ${errs - errsLogged} not logged` : ''}`); errs = 0; errsLogged = 0; } }
      else if (m[0] === 'CHAOS_V' && Number.isInteger(m[2]) && typeof m[3] === 'string' && (m[4] === 'in' || m[4] === 'late')) L.onVerdictMsg(m);
      else return;
      L.onRaw?.(m);   // the device hub passes it on to the worker isolates
    };
    me.onerror = (e) => {   // the reason, on the first failure, then at most every LOG_EVERY_MS (2026-12-15: WSL never got up — why was nowhere)
      if (ws !== me) return;   // already handled (our close() fires a 2nd error on Node 22)
      errs++; if (Date.now() - errLogAt >= LOG_EVERY_MS) { errLogAt = Date.now(); errsLogged = errs; const x = e?.error ?? e, c = x?.cause, l = lg(); l.warn(`[${l.label}] battle relay socket error #${errs} (${url}): ${[x?.message || e?.message || 'error', c?.code || x?.code, c?.message].filter(Boolean).join(' · ').slice(0, 200)}`); }
      if (me.readyState !== 1) setTimeout(() => { me.onclose?.(); try { me.close(); } catch {} }, 0);   // Node 22: no 'close' after a failed connect
    };
    me.onclose = () => {
      if (ws === me) { ws = null; if (ok) { const c = lg(); c.log(`[${c.label}] battle relay closed`); } ok = false; nextTry = Date.now() + backoff; backoff = Math.min(30_000, backoff * 2); }
    };
  }
  const watch = setInterval(() => {
    const now = Date.now();
    if (!ok || !ws || now > wantUntil || txAt <= rxAt || now - txAt < STALL_MS || now - txAt > STALL_MS * 4) return;
    L.stalls++; const c = lg(); c.warn(`[${c.label}] battle relay stalled — nothing in for ${now - txAt} ms since I sent (#${L.stalls}); reconnecting`);
    const w = ws; ws = null; ok = false; backoff = 2000; nextTry = 0; downSince = now; rxAt = now;
    try { w.close(); } catch {}
    connect();
  }, 500);
  watch.unref?.();
  const tidy = setInterval(() => {
    if (Date.now() > wantUntil) downSince = 0;
    if (ws && Date.now() > wantUntil) { const w = ws; ws = null; ok = false; try { w.close(); } catch {} const c = lg(); c.log(`[${c.label}] battle relay released (no battle near)`); }
  }, 5000);
  tidy.unref?.();
  Object.defineProperties(L, {
    up: { get: () => ok && !!ws && ws.readyState === 1 },
    engaged: { get: () => Date.now() <= wantUntil },
    lateMs: { get: () => lateMs },
    unreachable: { get: () => !(ok && !!ws && ws.readyState === 1) && downSince > 0 && Date.now() - downSince >= UNREACHABLE_MS },
  });
  L.engage = () => { wantUntil = Date.now() + IDLE_MS; if (!(ok && ws && ws.readyState === 1) && !downSince) downSince = Date.now(); if (!ws && Date.now() >= nextTry) connect(); };
  L.sendRaw = (arr) => { if (!ok || !ws || ws.readyState !== 1) return false; try { ws.send(JSON.stringify(arr)); if (txAt <= rxAt && (arr[0] === 'CHAOS_SEQ_ASK' || arr[3] === 'r')) txAt = Date.now(); return true; /* a reveal / an ask: answered at once */ } catch { L.stats.drops++; return false; } };
  L.close = () => { clearInterval(tidy); clearInterval(watch); if (ws) try { ws.close(); } catch {} ws = null; ok = false; };
  return L;
}

// Worker side: the main thread's link through the channel; a socket of my own when the hub does not answer / stalls.
function hubLink(url, dimId) {
  const L = { url, dimId, kind: 'hub' };
  verdictStore(L);
  let st = { up: false, unreachable: false, lateMs: 3000, engaged: false }, helloAt = 0, hubAt = Date.now(), tickAt = Date.now(), engagePostAt = 0, wantUntil = 0;
  const regAt = Date.now();
  let own = null;
  L.opens = 0;
  const up = new LocalBC(HUB_CH), down = new LocalBC(`${HUB_CH}:${dimId}`);
  up.unref?.(); down.unref?.();
  const post = (m) => { try { up.postMessage({ ...m, iso: ISOLATE, url, dim: dimId }); } catch {} };
  const toOwn = (why) => {
    if (own) return;
    own = socketLink(url, dimId); L.kind = 'own';
    // the store stays mine: the own socket's messages land in it
    own.onVerdictMsg = L.onVerdictMsg; own.clients = L.clients;
    const c = L.logger(); c.warn(`[${c.label}] battle relay device hub ${why} — using a socket of my own`);
    clearInterval(watch); try { up.close(); down.close(); } catch {}
    if (Date.now() <= wantUntil) own.engage();
  };
  down.onmessage = (ev) => {
    const m = ev?.data;
    if (!m || own) return;
    hubAt = Date.now();
    if (m.op === 'st') { if (!helloAt) helloAt = Date.now(); if (m.up && !st.up) L.opens++; st = m; }
    else if (m.op === 'm' && Array.isArray(m.m) && m.m[1] === dimId && m.m[0] === 'CHAOS_V') L.onVerdictMsg(m.m);
  };
  const watch = setInterval(() => {
    const now = Date.now(), late = now - tickAt > 1000;   // my own loop was frozen: the hub's messages may still be queued
    tickAt = now;
    if (late) { hubAt = now; return; }
    if (!helloAt && now - regAt > HUB_WAIT_MS) toOwn(`(the main thread) did not answer in ${HUB_WAIT_MS} ms`);
    else if (helloAt && Date.now() <= wantUntil && now - hubAt > HUB_STALL_MS) toOwn(`(the main thread) silent for ${now - hubAt} ms`);
  }, 250);
  watch.unref?.();
  post({ op: 'reg' });
  Object.defineProperties(L, {
    up: { get: () => own ? own.up : !!st.up && Date.now() - hubAt < HUB_STALL_MS },
    engaged: { get: () => own ? own.engaged : Date.now() <= wantUntil },
    lateMs: { get: () => own ? own.lateMs : (st.lateMs || 3000) },
    unreachable: { get: () => own ? own.unreachable : !!st.unreachable },
  });
  L.engage = () => {
    wantUntil = Date.now() + IDLE_MS;
    if (own) return own.engage();
    if (Date.now() - engagePostAt >= 1000) { engagePostAt = Date.now(); post({ op: 'engage' }); }   // the hub's link stays wanted
  };
  L.sendRaw = (arr) => { if (own) return own.sendRaw(arr); if (!L.up) return false; post({ op: 'send', arr }); return true; };
  L.close = () => { clearInterval(watch); if (own) own.close(); else { post({ op: 'unreg' }); try { up.close(); down.close(); } catch {} } };
  return L;
}

// Main thread: serves its links to the worker isolates of this device.
function startDeviceHub() {
  if (globalThis.__chaosBattleHub) return;
  const ch = new LocalBC(HUB_CH);
  ch.unref?.();
  const downs = new Map();   // dim → BroadcastChannel to that dimension's workers
  const served = new Map();   // url|dim → { L, isos: Set }
  const downOf = (dim) => { let d = downs.get(dim); if (!d) { d = new LocalBC(`${HUB_CH}:${dim}`); d.unref?.(); downs.set(dim, d); } return d; };
  const stOf = (L) => ({ op: 'st', up: L.up, unreachable: L.unreachable, lateMs: L.lateMs, engaged: L.engaged });
  ch.onmessage = (ev) => {
    const m = ev?.data;
    if (!m || typeof m.url !== 'string' || typeof m.dim !== 'string') return;
    const k = `${m.url}|${m.dim}`;
    let s = served.get(k);
    if (m.op === 'reg') {
      if (!s) {
        const L = linkOf(m.url, m.dim, true);
        s = { L, isos: new Set() }; served.set(k, s);
        const prev = L.onRaw;
        L.onRaw = (msg) => { prev?.(msg); if (msg[0] === 'CHAOS_V') { try { downOf(m.dim).postMessage({ op: 'm', m: msg }); } catch {} } };
      }
      s.isos.add(m.iso);
      try { downOf(m.dim).postMessage(stOf(s.L)); } catch {}
    } else if (!s) return;
    else if (m.op === 'engage') s.L.engage();
    else if (m.op === 'send' && Array.isArray(m.arr) && m.arr[1] === m.dim) { if (!s.L.sendRaw(m.arr)) s.L.stats.drops++; }
    else if (m.op === 'unreg') s.isos.delete(m.iso);
  };
  const beat = setInterval(() => { for (const [k, s] of served) if (s.isos.size) { try { downOf(k.slice(k.indexOf('|') + 1)).postMessage(stOf(s.L)); } catch {} } }, 500);
  beat.unref?.();
  globalThis.__chaosBattleHub = { served };
}
if (DEVICE_HUB && IS_MAIN) startDeviceHub();

// The link of this isolate for url + dimension (one per isolate; hub = the main thread's own, never proxied).
function linkOf(url, dimId, forHub = false) {   // forHub: the hub's own link (a socket even if this were a worker)
  const reg = (globalThis.__chaosBattleLinks ??= new Map());
  const k = `${url}|${dimId}`;
  let L = reg.get(k);
  if (!L) { L = DEVICE_HUB && !IS_MAIN && !forHub ? hubLink(url, dimId) : socketLink(url, dimId); reg.set(k, L); }
  return L;
}

export function createBattleRelay({ url, dimId, label = 'peer', onVerdict, log = console.log, warn = console.warn }) {
  const L = linkOf(url, dimId);
  const me = { label, onVerdict, log, warn };
  L.clients.add(me);
  const own = { sent: 0, asks: 0 };
  return {
    get up() { return L.up; },
    get engaged() { return L.engaged; },
    get lateMs() { return L.lateMs; },
    get unreachable() { return L.unreachable; },
    get shared() { return L.clients.size; },
    engage() { L.engage(); },
    // kind 'c' commit (no env), 'r' reveal, 'f' fallback; a = actionKey(turn, round)
    send(kind, a, env) { const r = L.sendRaw(['CHAOS_SEQ', dimId, a, kind, env.actor_peer_id, ...(kind === 'c' ? [] : [env])]); if (r) own.sent++; return r; },
    ask(a, ids) { own.asks++; return L.sendRaw(['CHAOS_SEQ_ASK', dimId, a, ids.slice(0, 200)]); },
    verdicts(a) { return L.verdicts.get(a) || new Map(); },
    // a verdict passed on over gossip by a follower (peer.mjs evt_relay_seal) — final like the relay's own; env = the judged
    // envelope or a { _hash, type } stub of it. Returns true when it was new here.
    adopt(a, id, v, env) { return L.adopt(a, id, v, env); },
    // in / late / adopted / full: the shared store's (every unit of this link); sent / asks: mine
    stats() { return { ...L.stats, ...own, up: L.up, opens: L.opens, stalls: L.stalls || 0, link: L.kind, shared: L.clients.size }; },
    close() { L.clients.delete(me); if (!L.clients.size && !globalThis.__chaosBattleHub?.served?.has(`${url}|${dimId}`)) { L.close(); globalThis.__chaosBattleLinks?.delete(`${url}|${dimId}`); } },
  };
}
