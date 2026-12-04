// bus-relay-probe.mjs — how fast does one relay carry the game bus? Two processes ("a", "b") open the real
// nostr-bus.mjs transport on a throwaway dimension tag, each publishes N pings 100 ms apart, and each prints how
// many of the other's it got and the latency (median / max). Used to compare the OCI bus relay with the public ones.
//
//   node tools/bus-relay-probe.mjs wss://92-5-138-121.sslip.io/nostr [count=30]
//   node tools/bus-relay-probe.mjs wss://relay.primal.net
//
// The URL is probed as a FAST relay when it is listed in NOSTR_FAST_RELAYS (the default lists the OCI relay), else
// through the public 50/min bucket — exactly what the game would do with it.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [url, countArg = '30', role] = process.argv.slice(2);
if (!url) { console.error('usage: node tools/bus-relay-probe.mjs <relay-url> [count]'); process.exit(2); }
const COUNT = Math.max(1, Number(countArg) || 30);
const DIM = process.env.PROBE_DIM || `relay-probe-${process.pid}`;

if (role) {
  const { createNostrBus, FAST_RELAYS } = await import('../nostr-bus.mjs');
  const got = [];
  let opened = false;
  const bus = createNostrBus({ relays: [url], dimId: DIM, label: role, log: () => {}, warn: (s) => console.log(s),
    onOpen: () => { opened = true; },
    onEvent: (type, p) => { if (type === 'probe-ping' && p.from !== role) got.push(Date.now() - p.t); } });
  for (let i = 0; i < 100 && !opened; i++) await new Promise(r => setTimeout(r, 100));
  if (!opened) { console.log(`${role}: could not open ${url} in 10 s`); process.exit(1); }
  await new Promise(r => setTimeout(r, 1500));   // the other side subscribes too
  for (let i = 0; i < COUNT; i++) { bus.publish('probe-ping', { t: Date.now(), i, from: role }); await new Promise(r => setTimeout(r, 100)); }
  await new Promise(r => setTimeout(r, 4000));
  const s = [...got].sort((x, y) => x - y), st = bus.stats();
  console.log(`${role}: ${FAST_RELAYS.includes(url) ? 'fast lane' : 'public lane'} · received ${got.length}/${COUNT} · latency median ${s[Math.floor(s.length / 2)] ?? '-'} ms, max ${s[s.length - 1] ?? '-'} ms · relay events ${st.events}${st.dropped ? `, rejected ${st.dropped}` : ''}`);
  bus.close();
  process.exit(got.length ? 0 : 1);
} else {
  const self = fileURLToPath(import.meta.url);
  const run = (r) => new Promise(res => spawn(process.execPath, [self, url, String(COUNT), r], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, PROBE_DIM: DIM } }).on('exit', res));
  const codes = await Promise.all([run('a'), run('b')]);
  process.exit(codes.every(c => c === 0) ? 0 : 1);
}
