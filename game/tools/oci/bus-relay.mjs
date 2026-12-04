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
function takeToken(s) {
  const now = Date.now();
  s.tokens = Math.min(MAX_EVENTS_PER_MIN_PER_IP, s.tokens + ((now - s.at) / 60_000) * MAX_EVENTS_PER_MIN_PER_IP);
  s.at = now;
  if (s.tokens < 1) return false;
  s.tokens -= 1;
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
  res.end(JSON.stringify({ relay: 'chaosd6-bus', kind: KIND, up_s: Math.round((Date.now() - started) / 1000), clients: clients.size, ...stats }));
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
  });
  ws.on('close', () => { clients.delete(c); slot.conns = Math.max(0, slot.conns - 1); });
  ws.on('error', () => {});
});
// keepalive: a phone that drops off a network leaves a half-open socket — ping every 30 s, drop the silent ones
setInterval(() => { for (const c of clients) { if (!c.alive) { try { c.ws.terminate(); } catch {} continue; } c.alive = false; try { c.ws.ping(); } catch {} } }, 30_000).unref();
setInterval(() => { for (const [ip, s] of perIp) if (!s.conns && s.tokens >= MAX_EVENTS_PER_MIN_PER_IP) perIp.delete(ip); }, 300_000).unref();
server.listen(PORT, HOST, () => console.log(`[bus-relay] listening on ${HOST}:${PORT} (kind ${KIND}, ${MAX_EVENTS_PER_MIN_PER_IP} events/min/IP, ${MAX_CONN_PER_IP} conns/IP)`));
