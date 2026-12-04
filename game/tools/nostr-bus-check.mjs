// nostr-bus.mjs bundling / hub check (2026-12-03) against a local fake relay (NIP-01 subset: REQ / EVENT / OK / CLOSE).
// Two "machines" = two transports (the same relay under two URLs), siblings on one transport, a hub client, the
// old one-item event, compression, splitting, the per-minute budget. No public relay is touched.
//   node tools/nostr-bus-check.mjs   → "all nostr-bus checks passed"
import http from 'node:http';
import { WebSocketServer } from 'ws';
process.env.NOSTR_MAX_PER_MIN = '60';   // read at import: 1 token/s, burst 6
process.env.NOSTR_BATCH_MS = '80';
const { createNostrBus, encodeItems, decodeItems, attachNostrHub } = await import('../nostr-bus.mjs');

let fails = 0;
const ok = (cond, what) => { if (cond) console.log(`ok   ${what}`); else { fails++; console.log(`FAIL ${what}`); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// fake relay
const relayEvents = [];
const conns = new Set();
const srv = http.createServer();
const wss = new WebSocketServer({ server: srv });
wss.on('connection', (ws) => {
  const c = { ws, subs: new Map() }; conns.add(c);
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m[0] === 'REQ') c.subs.set(m[1], m[2]);
    else if (m[0] === 'CLOSE') c.subs.delete(m[1]);
    else if (m[0] === 'EVENT') {
      const ev = m[1]; relayEvents.push(ev);
      ws.send(JSON.stringify(['OK', ev.id, true, '']));
      const d = ev.tags.find(t => t[0] === 'd')?.[1];
      for (const o of conns) for (const [id, f] of o.subs) if ((f['#d'] || []).includes(d)) o.ws.send(JSON.stringify(['EVENT', id, ev]));
    }
  });
  ws.on('close', () => conns.delete(c));
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const R = `ws://127.0.0.1:${srv.address().port}`;
const A = [`${R}/?machine=a`], B = [`${R}/?machine=b`], C = [`${R}/?machine=c`];

const mk = (relays, label, dimId = 'dimX') => {
  const got = [];
  const bus = createNostrBus({ relays, dimId, label, log: () => {}, warn: () => {}, onEvent: (type, payload, meta) => got.push({ type, payload, meta }) });
  return { bus, got };
};

// 1. encode / decode
{
  const small = [{ type: 'env', payload: { a: 1 }, from: 'x', sent_at: 1 }];
  ok(JSON.stringify(decodeItems(encodeItems(small)[0])) === JSON.stringify(small), 'one small item round-trips');
  const big = Array.from({ length: 5 }, (_, i) => ({ type: 'env', payload: { i, s: 'abc'.repeat(2000) }, from: 'x', sent_at: i }));
  const enc = encodeItems(big);
  ok(enc.length === 1 && JSON.parse(enc[0]).z, 'a compressible bundle is one deflated event');
  ok(JSON.stringify(decodeItems(enc[0])) === JSON.stringify(big), 'the deflated bundle round-trips');
  const rnd = () => Array.from({ length: 30000 }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join('');
  const hard = Array.from({ length: 6 }, (_, i) => ({ type: 'env', payload: { i, s: rnd() }, from: 'x', sent_at: i }));
  const parts = encodeItems(hard);
  ok(parts.length > 1 && parts.every(p => p.length <= 48_000 || decodeItems(p).length === 1), `an incompressible 180 KB bundle splits (${parts.length} events)`);
  ok(JSON.stringify(parts.flatMap(decodeItems)) === JSON.stringify(hard), 'the split bundle round-trips in order');
  ok(decodeItems(JSON.stringify({ type: 'state', payload: { p: 1 }, from: 'old', sent_at: 5 }))[0].type === 'state', 'an old one-item event still decodes');
}

// 2. two machines, siblings, bundling
const a1 = mk(A, 'a1'), a2 = mk(A, 'a2'), a3 = mk(A, 'a3'), b1 = mk(B, 'b1');
await sleep(400);
ok(a1.bus.pubkey === a2.bus.pubkey && a1.bus.pubkey !== b1.bus.pubkey, 'buses of one process share a key; another machine has its own');
relayEvents.length = 0;
for (let i = 0; i < 10; i++) a1.bus.publish('env', { n: i, type: 'evt_action_reveal' });
await sleep(500);
ok(b1.got.filter(g => g.type === 'env').length === 10 && b1.got.map(g => g.payload.n).join() === '0,1,2,3,4,5,6,7,8,9', 'the other machine gets all 10 items, in order');
ok(relayEvents.length === 1, `10 publishes in one burst = ${relayEvents.length} relay event(s)`);
ok(a2.got.length === 10 && a3.got.length === 10 && a2.got.every(g => g.meta.relay === 'local'), 'siblings get them at once, locally');
ok(a1.got.length === 0, 'the sender does not hear itself');
b1.bus.publish('state', { peer_id: 'b1' });
await sleep(400);
ok([a1, a2, a3].every(x => x.got.some(g => g.type === 'state' && g.payload.peer_id === 'b1')), 'all three siblings hear the other machine');
ok(a1.bus.stats().events >= 1 && typeof a1.bus.stats().lat_ms !== 'undefined', 'stats carry the event count and latency');

// 3. budget: 1 token/s after a burst of 6 — 40 publishes over 4 s stay well under one event per publish
relayEvents.length = 0;
for (let i = 0; i < 40; i++) { a1.bus.publish('env', { k: i }); await sleep(100); }
await sleep(1500);
const evs = relayEvents.length;
ok(evs <= 6 + 6, `40 publishes over 4 s → ${evs} relay events (budget: burst 6 + 1/s)`);
ok(b1.got.filter(g => g.payload?.k !== undefined).length === 40, 'none of the 40 is lost while waiting for tokens');

// 4. the machine hub
const hubSrv = http.createServer();
const hubWss = new WebSocketServer({ noServer: true });
attachNostrHub(hubWss, { log: () => {} });
hubSrv.on('upgrade', (req, socket, head) => hubWss.handleUpgrade(req, socket, head, (ws) => hubWss.emit('connection', ws, req)));
await new Promise(r => hubSrv.listen(0, '127.0.0.1', r));
process.env.NOSTR_HUB_URL = `ws://127.0.0.1:${hubSrv.address().port}/nostr-hub`;
const h1 = mk(C, 'h1', 'dimH'), h2 = mk(C, 'h2', 'dimH');
delete process.env.NOSTR_HUB_URL;
const b2 = mk(B, 'b2', 'dimH');
await sleep(700);
relayEvents.length = 0;
h1.bus.publish('env', { h: 1 }); h2.bus.publish('env', { h: 2 });
await sleep(500);
ok(b2.got.filter(g => g.payload?.h).length === 2, 'two hub clients → the other machine gets both');
ok(relayEvents.length === 1, `…in ${relayEvents.length} relay event (bundled by the hub)`);
ok(h2.got.some(g => g.payload?.h === 1) && h1.got.some(g => g.payload?.h === 2), 'hub clients hear each other');
b2.bus.publish('env', { fromB: 1 });
await sleep(400);
ok(h1.got.some(g => g.payload?.fromB) && h2.got.some(g => g.payload?.fromB), 'the other machine reaches both hub clients');
ok(!!h1.bus.pubkey && h1.bus.pubkey === h2.bus.pubkey, 'hub clients carry the hub key');
await sleep(2300);   // the hub reports its transport's stats every 2 s
{ const s = h1.bus.stats(); ok(Object.keys(s.relays || {}).length === C.length && s.events >= 1, `hub clients see the hub's relay stats (${JSON.stringify(s.relays)}, events ${s.events})`); }

for (const x of [a1, a2, a3, b1, h1, h2, b2]) x.bus.close();
console.log(fails ? `${fails} nostr-bus check(s) FAILED` : 'all nostr-bus checks passed');
process.exit(fails ? 1 : 0);
