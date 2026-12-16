// chaosD6 bus relay — a minimal NIP-01 Nostr relay for the game's ephemeral bus events only (user 2026-12-04: "Try
// with relay over OCI if it will be faster and fallback to as it is"). Phone test 2026-12-03: the public relays
// delivered the phone ↔ desktop handshake at ~1.3 s median (one of the desktop's three often closed), so a hero reachable
// only over the bus fell behind its 4 s cohort and lost actions to catch-ups. nostr-bus.mjs sends every bundle to every
// relay it is connected to and keeps the first copy (dedupe by event id), so this relay is simply listed first: when it
// is faster it wins, when it is down the public relays carry the bus exactly as before.
//
// Scope, on purpose small: kind 29517 (ephemeral) only, never stored; REQ filters on kinds / #d / since; no history
// (an ephemeral event is never replayed — the bus asks for 30 s back, public relays return nothing for that either);
// signatures are not checked (authority stays with the signed hashgraph envelopes, nostr-bus.mjs header). Limits per
// IP keep a stray client from flooding it. GET / answers a JSON health line.
//
//   node bus-relay.mjs                      # BUS_RELAY_PORT (7447) on BUS_RELAY_HOST (127.0.0.1, behind Caddy)
import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.BUS_RELAY_PORT || 7447);
const HOST = process.env.BUS_RELAY_HOST || '127.0.0.1';
const KIND = 29517;
const MAX_FRAME = 256 * 1024;          // nostr-bus bundles stay under 48 KB of content
const MAX_SUBS = 32;                   // per connection
const MAX_CONN_PER_IP = Number(process.env.BUS_RELAY_MAX_CONN_PER_IP || 64);
const MAX_EVENTS_PER_MIN_PER_IP = Number(process.env.BUS_RELAY_MAX_EVENTS_PER_MIN || 3000);
const MAX_SKEW_SEC = 120;

const started = Date.now();
const stats = { conns: 0, events: 0, forwarded: 0, rejected: 0 };
const perIp = new Map();               // ip -> { conns, tokens, at }
const clients = new Set();             // { ws, ip, subs: Map(subId -> { kinds:Set|null, d:Set|null, since }) }

const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
const ipSlot = (ip) => { let s = perIp.get(ip); if (!s) { s = { conns: 0, tokens: MAX_EVENTS_PER_MIN_PER_IP, at: Date.now() }; perIp.set(ip, s); } return s; };
// two buckets per IP: bus events, and the battle sequencer (its own, so a busy bus never starves a battle — P8)
const MAX_SEQ_PER_MIN_PER_IP = Number(process.env.BUS_RELAY_MAX_SEQ_PER_MIN || 6000);
function takeToken(s, kind = 'ev') {
  const now = Date.now(), cap = kind === 'seq' ? MAX_SEQ_PER_MIN_PER_IP : MAX_EVENTS_PER_MIN_PER_IP;
  const t = kind === 'seq' ? 'stokens' : 'tokens', at = kind === 'seq' ? 'sat' : 'at';
  if (s[t] === undefined) { s[t] = cap; s[at] = now; }
  s[t] = Math.min(cap, s[t] + ((now - s[at]) / 60_000) * cap);
  s[at] = now;
  if (s[t] < 1) return false;
  s[t] -= 1;
  return true;
}
const send = (c, arr) => { if (c.ws.readyState === 1) { try { c.ws.send(JSON.stringify(arr)); } catch {} } };
const matches = (f, ev, dTag) =>
  (!f.kinds || f.kinds.has(ev.kind)) && (!f.d || (dTag && f.d.has(dTag))) && (!(f.since > 0) || ev.created_at >= f.since);

function onEvent(c, ev, raw) {
  const ok = (accepted, msg = '') => send(c, ['OK', ev?.id || '', accepted, msg]);
  if (!ev || typeof ev !== 'object' || typeof ev.id !== 'string' || typeof ev.content !== 'string') { stats.rejected++; return ok(false, 'invalid: malformed event'); }
  if (ev.kind !== KIND) { stats.rejected++; return ok(false, `blocked: only kind ${KIND} is relayed here`); }
  const dTag = Array.isArray(ev.tags) ? ev.tags.find(t => Array.isArray(t) && t[0] === 'd')?.[1] : null;
  if (!dTag || !String(dTag).startsWith('chaosd6:')) { stats.rejected++; return ok(false, 'blocked: chaosd6 bus events only'); }
  if (Math.abs(Date.now() / 1000 - Number(ev.created_at)) > MAX_SKEW_SEC) { stats.rejected++; return ok(false, 'invalid: created_at too far from now'); }
  if (!takeToken(ipSlot(c.ip))) { stats.rejected++; return ok(false, 'rate-limited: too many events from your IP'); }
  stats.events++;
  ok(true);
  // forward the sender's own frame bytes to every other matching subscription (no re-serialisation of the event)
  for (const o of clients) {
    if (o === c) continue;
    for (const [subId, f] of o.subs) {
      if (!matches(f, ev, dTag)) continue;
      if (o.ws.readyState === 1) { try { o.ws.send(`["EVENT",${JSON.stringify(subId)},${raw}]`); stats.forwarded++; } catch {} }
      break;   // one copy per connection is enough (the bus dedupes by id anyway)
    }
  }
}

// Battle sequencer (lag program P8, 2026-12-10; client: game/battle-relay.mjs). While a battle is on, the units near
// it send their commits ('c'), reveals ('r') and fallbacks ('f') per action key `a`, and the relay gives every unit's
// action ONE final VERDICT, broadcast to every subscriber of the dimension:
//   in    its reveal arrived within LATE_MS of its commit (sent on at once, the reveal inside — to a subscriber whose
//         CHAOS_SEQ_SUB said {lite: 1} only the reveal's { _hash, type }; an ask always gets the full verdict)
//   late  it did not reveal within LATE_MS of its commit (the relay's timer — never a peer's ask: asks that closed
//         committed units judged hundreds of units' own reveals late under load, swarm-12102223 / swarm-2238), or a
//         follower past its own phase end asked about it and it has no commit here — its fallback rides along. Anything a unit sends for an action after its verdict is ignored.
// Per unit, not per group: a follower waits only for the verdicts of its own region (swarm-2010: one group seal per
// connected region chained the whole map — everyone waited for the slowest unit, catch-ups 63 → 701).
// Only the last SEQ_KEEP actions of a dimension are held.
const LATE_MS = Number(process.env.BUS_RELAY_LATE_MS || 3000);
const SEQ_KEEP = 24;
const MAX_ASK = 200;
const seq = new Map();   // dim → { subs: Set(c), acts: Map(a → act), top, at }
stats.v_in = 0; stats.v_late = 0; stats.seq_late = 0; stats.asks = 0; stats.v_lite = 0;
function seqDim(dim) { let d = seq.get(dim); if (!d) { d = { subs: new Set(), acts: new Map(), top: -1, at: Date.now() }; seq.set(dim, d); } d.at = Date.now(); return d; }
function seqAct(d, a) {
  let x = d.acts.get(a);
  if (x) return x;
  if (a <= d.top - SEQ_KEEP) return null;
  x = { commits: new Map(), revs: new Map(), rh: new Map(), fbs: new Map(), verdicts: new Map(), timers: new Map(), first: 0 };
  d.acts.set(a, x); d.top = Math.max(d.top, a);
  if (d.acts.size > SEQ_KEEP) for (const k of [...d.acts.keys()].sort((p, q) => p - q).slice(0, d.acts.size - SEQ_KEEP)) { for (const t of d.acts.get(k).timers.values()) clearTimeout(t); d.acts.delete(k); }
  return x;
}
function verdict(dim, d, a, x, id, v) {
  if (x.verdicts.has(id)) return;
  clearTimeout(x.timers.get(id)); x.timers.delete(id);
  const env = (v === 'in' ? x.revs.get(id) : x.fbs.get(id)) || 'null';
  const head = `["CHAOS_V",${JSON.stringify(dim)},${a},${JSON.stringify(id)},"${v}",`;
  const raw = `${head}${env}]`;
  x.verdicts.set(id, raw);   // what an ask gets back: always the full one
  stats[v === 'in' ? 'v_in' : 'v_late']++;
  // lite (2026-12-16, Mix30-1215: ~35 subscribers × ~35 units a 3 KB reveal per action took this lane from 35 ms to 1-1.3 s):
  // an `in` verdict to a lite subscriber carries only the judged reveal's hash; `late` keeps its fallback (libp2p only)
  const h = v === 'in' ? x.rh.get(id) : null;
  const lite = h ? `${head}{"_hash":${JSON.stringify(h)},"type":"evt_action_reveal"}]` : raw;
  for (const o of d.subs) if (o.ws.readyState === 1) { const l = lite !== raw && o.seqLite?.has(dim); if (l) stats.v_lite++; try { o.ws.send(l ? lite : raw); } catch {} }
}
function onSeq(c, m) {
  const [, dim, a, kind, actor, env] = m;
  if (typeof dim !== 'string' || !dim || dim.length > 120 || !Number.isInteger(a) || a < 0 || typeof actor !== 'string' || !actor || actor.length > 160) return;
  if (!takeToken(ipSlot(c.ip), 'seq')) { stats.rejected++; return; }
  const d = seqDim(dim), x = seqAct(d, a);
  if (!x) { stats.seq_late++; return; }
  if (x.verdicts.has(actor)) { stats.seq_late++; return; }
  if (kind === 'c') {
    if (!x.commits.has(actor)) { x.commits.set(actor, Date.now()); x.first ||= Date.now(); x.timers.set(actor, setTimeout(() => verdict(dim, d, a, x, actor, 'late'), LATE_MS)); }
    return;
  }
  if (kind !== 'r' && kind !== 'f') return;
  if (!env || typeof env !== 'object' || env.actor_peer_id !== actor || typeof env._hash !== 'string') return;
  const raw = JSON.stringify(env);
  if (raw.length > MAX_FRAME) return;
  if (kind === 'f') { x.fbs.set(actor, raw); return; }
  x.revs.set(actor, raw); x.rh.set(actor, env._hash);
  verdict(dim, d, a, x, actor, 'in');
}
function onSeqMsg(c, m) {
  if (m[0] === 'CHAOS_SEQ') return onSeq(c, m);
  if (typeof m[1] !== 'string' || !m[1] || m[1].length > 120) return;
  if (m[0] === 'CHAOS_SEQ_SUB') { const d = seqDim(m[1]); d.subs.add(c); (c.seqDims ||= new Set()).add(m[1]); if (m[2]?.lite) (c.seqLite ||= new Set()).add(m[1]); else c.seqLite?.delete(m[1]); send(c, ['CHAOS_SEQ_OK', m[1], LATE_MS]); }
  else if (m[0] === 'CHAOS_SEQ_ASK' && Number.isInteger(m[2]) && Array.isArray(m[3])) {
    // the verdicts held go back to the asker; an asked unit with no commit here is judged late now
    stats.asks++;
    const d = seqDim(m[1]), x = seqAct(d, m[2]);
    if (!x) return;
    for (const id of m[3].slice(0, MAX_ASK)) {
      if (typeof id !== 'string' || !id || id.length > 160) continue;
      const v = x.verdicts.get(id);
      if (v) { if (c.ws.readyState === 1) { try { c.ws.send(v); } catch {} } }
      else if (!x.commits.has(id)) verdict(m[1], d, m[2], x, id, 'late');
    }
  }
}
setInterval(() => { for (const [dim, d] of seq) if (!d.subs.size && Date.now() - d.at > 600_000) { for (const x of d.acts.values()) for (const t of x.timers.values()) clearTimeout(t); seq.delete(dim); } }, 60_000).unref();

function onReq(c, subId, filters) {
  if (typeof subId !== 'string' || !subId) return;
  if (!c.subs.has(subId) && c.subs.size >= MAX_SUBS) return send(c, ['CLOSED', subId, 'error: too many subscriptions']);
  // NIP-01: several filters are OR-ed; the bus sends one. Keep the first usable one (kinds / #d / since).
  const f0 = filters.find(f => f && typeof f === 'object') || {};
  c.subs.set(subId, {
    kinds: Array.isArray(f0.kinds) ? new Set(f0.kinds) : null,
    d: Array.isArray(f0['#d']) ? new Set(f0['#d'].map(String)) : null,
    since: Number(f0.since) || 0,
  });
  send(c, ['EOSE', subId]);   // nothing stored: the end of stored events comes at once
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify({ relay: 'chaosd6-bus', kind: KIND, up_s: Math.round((Date.now() - started) / 1000), clients: clients.size, seq_dims: seq.size, ...stats }));
});
const wss = new WebSocketServer({ server, maxPayload: MAX_FRAME, perMessageDeflate: false });
wss.on('connection', (ws, req) => {
  const ip = ipOf(req), slot = ipSlot(ip);
  if (slot.conns >= MAX_CONN_PER_IP) { try { ws.close(1013, 'too many connections from your IP'); } catch {} return; }
  slot.conns++; stats.conns++;
  const c = { ws, ip, subs: new Map(), alive: true };
  clients.add(c);
  ws.on('pong', () => { c.alive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const raw = data.toString();
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!Array.isArray(m)) return;
    if (m[0] === 'EVENT') { const evRaw = raw.slice(raw.indexOf(',') + 1, raw.lastIndexOf(']')).trim(); onEvent(c, m[1], evRaw); }
    else if (m[0] === 'REQ') onReq(c, m[1], m.slice(2));
    else if (m[0] === 'CLOSE') c.subs.delete(m[1]);
    else if (typeof m[0] === 'string' && m[0].startsWith('CHAOS_SEQ')) onSeqMsg(c, m);
  });
  ws.on('close', () => { clients.delete(c); slot.conns = Math.max(0, slot.conns - 1); for (const dim of c.seqDims || []) seq.get(dim)?.subs.delete(c); });
  ws.on('error', () => {});
});
// keepalive: a phone that drops off a network leaves a half-open socket — ping every 30 s, drop the silent ones
setInterval(() => { for (const c of clients) { if (!c.alive) { try { c.ws.terminate(); } catch {} continue; } c.alive = false; try { c.ws.ping(); } catch {} } }, 30_000).unref();
setInterval(() => { for (const [ip, s] of perIp) if (!s.conns && s.tokens >= MAX_EVENTS_PER_MIN_PER_IP) perIp.delete(ip); }, 300_000).unref();
server.listen(PORT, HOST, () => console.log(`[bus-relay] listening on ${HOST}:${PORT} (kind ${KIND}, ${MAX_EVENTS_PER_MIN_PER_IP} events/min/IP, ${MAX_CONN_PER_IP} conns/IP)`));
