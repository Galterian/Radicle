#!/usr/bin/env node
// Unit host (team peers T1a, user 2026-12-02: "each team one peer with its own heap"): ONE process / isolate runs
// several units. Each unit stays a full peer — its own ports, libp2p node, Gun relay, envelopes and resolver, so
// nothing changes on the wire or in the rules — but the heap, the compiled libraries and the process are shared
// (measured: ~35 MB for the first unit, ~10 MB per further one, against ~95–150 MB per process).
//
// A unit = an env object like the one a standalone `node peer.mjs` gets (PEER_LABEL required). Each is imported as
// peer.mjs?unit=<label>&n=<k> (unit-host-hook.mjs gives every game module that query → per-unit module state); its
// env is registered first (globalThis.__chaosUnitEnv, read as ENV), and peer.mjs's exits / stops come back here
// (globalThis.__chaosUnitHost) instead of ending the process. Per unit: its log file (UNIT_LOG_FILE, else stdout),
// its timers (cleared when it stops), its uncaught errors (that unit stops, like its process would have died).
//
//   UNITS_JSON='[{"PEER_LABEL":"foe-1",...},...]' node unit-host.mjs
//   UNIT_HOST_CHAIN=1   each unit after the first gets the earlier units' multiaddrs in BOOTSTRAP (the launcher's way)
//   UNIT_HOST_STDIN=1   JSON lines on stdin: {"op":"add","env":{...}} | {"op":"remove","label":"x"} | {"op":"list"}
//   UNIT_HOST_KEEP=1    keep running when the last unit has stopped (default: exit)
//
// Team hosts (T2, user 2026-12-02 "make the relevant changes for the phone memory usage as well"): a spawning peer
// (team-hosts.mjs) runs me in a worker thread (the phone: mobile-entry.mjs with UNIT_HOST_WORKER=1, for its Node 18
// polyfills) or as a child process with an IPC channel (desktop TEAM_HOSTS=1). The same messages either way:
//   in:  {op:'add', env} | {op:'remove', label, why} | {op:'list'}
//   out: {ev:'ready', hook, pid} once (hook false = the loader hook does not work here: the spawner must not host)
//        {ev:'stopped', label, code, why} per unit | {ev:'list', units}
import * as nodeModule from 'node:module';
import { isMainThread, parentPort, threadId } from 'node:worker_threads';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import util from 'node:util';
import readline from 'node:readline';

// The loader hook (per-unit game modules), proved on a probe import before any unit starts: nodejs-mobile's Node 18
// may lack register() or not run its hooks in a worker — then every hosted unit would SHARE every game module.
let hookOk = false;
try { nodeModule.register('./unit-host-hook.mjs', import.meta.url); } catch (e) { console.error(`[unithost] loader hook unavailable: ${e.message}`); }
try { hookOk = /\?unit=__probe/.test((await import('./unit-host-probe.mjs?unit=__probe&n=0')).depUrl); } catch (e) { console.error(`[unithost] hook probe failed: ${e.message}`); }
const HOST = process.env.UNIT_HOST_LABEL || 'unithost';
const HOST_NAME = process.env.UNIT_HOST_NAME || HOST;
// The spawner's channel: the worker port, else the IPC channel of a child process, else none (stdin / UNITS_JSON).
const chan = !isMainThread && parentPort ? { on: (fn) => parentPort.on('message', fn), send: (m) => parentPort.postMessage(m) }
  : typeof process.send === 'function' ? { on: (fn) => process.on('message', fn), send: (m) => { try { process.send(m); } catch {} } } : null;
const als = new AsyncLocalStorage();
// T1b (2026-12-03): read-only data parsed once for all units of this host (host-shared.mjs sharedJson)
globalThis.__chaosHostShared ??= new Map();
const units = new Map();   // key -> { key, label, env, log, timers: Set, state: 'starting'|'up'|'stopping'|'stopped', stop }
let generation = 0, everHosted = false;
// A team host whose spawner is gone (its IPC channel closed: the hero's process died) is nobody's to close: it ends
// itself when its last unit stops, like a host without UNIT_HOST_KEEP.
let orphaned = false;

// Which unit's code is running: the nearest stack frame of a hosted game module (its URL carries ?unit=…) — exact;
// the async context (als) only when no such frame is near: a library callback (libp2p, Gun) may run in another unit's
// context (seen 2026-12-02: one foe-2 line in foe-1's log when the context alone decided).
const unitFromStack = (stack) => {
  for (const line of String(stack || '').split('\n').slice(1)) { const m = /(\?unit=[^:\s)]+)/.exec(line); if (m && units.has(m[1])) return units.get(m[1]); }
  return null;
};
const currentUnit = () => {
  const lim = Error.stackTraceLimit; Error.stackTraceLimit = 6;
  const st = new Error().stack;
  Error.stackTraceLimit = lim;
  return unitFromStack(st) || als.getStore() || null;
};

// --- per-unit console: a hosted unit's lines go to its own log, like its process's stdout did ---
const native = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
for (const k of Object.keys(native)) console[k] = (...a) => {
  const u = currentUnit();
  if (!u?.log) return native[k](...a);
  try { u.log.write(util.format(...a) + '\n'); } catch {}
};
const hostLog = (...a) => native.log(`[${HOST}]`, ...a);

// --- per-unit timers: a timer belongs to the unit whose game module created it (the caller's frame carries its
// ?unit= query); a library's own timers (Gun's scheduler, libp2p) stay the host's — libp2p.stop() ends a unit's. ---
const ownerKey = () => {
  const lim = Error.stackTraceLimit; Error.stackTraceLimit = 4;
  const st = new Error().stack || '';
  Error.stackTraceLimit = lim;
  const caller = st.split('\n')[3] || '';   // [1] ownerKey, [2] the timer wrapper, [3] whoever set the timer
  if (caller.includes('/node_modules/')) return null;
  const m = /(\?unit=[^:\s)]+)/.exec(caller);
  return m && units.has(m[1]) ? m[1] : null;
};
const nT = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearTimeout: globalThis.clearTimeout, clearInterval: globalThis.clearInterval };
const copyProps = (dst, src) => { for (const k of [...Object.getOwnPropertyNames(src), ...Object.getOwnPropertySymbols(src)]) { if (['length', 'name', 'prototype'].includes(k)) continue; try { dst[k] = src[k]; } catch {} } return dst; };
globalThis.setTimeout = copyProps(function (fn, ...a) {
  const key = typeof fn === 'function' ? ownerKey() : null;
  if (!key) return nT.setTimeout(fn, ...a);
  const set = units.get(key).timers;
  const h = nT.setTimeout(function (...b) { set.delete(h); return fn.apply(this, b); }, ...a);
  set.add(h); return h;
}, nT.setTimeout);
globalThis.setInterval = copyProps(function (...a) {
  const key = ownerKey(), h = nT.setInterval(...a);
  if (key) units.get(key).timers.add(h);
  return h;
}, nT.setInterval);
globalThis.clearTimeout = function (h) { for (const u of units.values()) u.timers.delete(h); return nT.clearTimeout(h); };
globalThis.clearInterval = function (h) { for (const u of units.values()) u.timers.delete(h); return nT.clearInterval(h); };
const clearTimersOf = (u) => { for (const h of u.timers) { nT.clearTimeout(h); nT.clearInterval(h); } u.timers.clear(); };

// --- the API peer.mjs sees (UNIT_HOST) ---
class UnitExit extends Error {
  constructor(key, code) { super(`unit ${key} exits (${code})`); this.unitKey = key; this.code = code; this.isUnitExit = true; }
}
globalThis.__chaosUnitEnv = new Map();
globalThis.__chaosUnitHost = {
  label: HOST,
  name: HOST_NAME,
  uid: `${HOST}@${process.pid}.${threadId}`,   // unique in the app (the phone runs every host in one process)
  count: () => [...units.values()].filter(u => u.state !== 'stopped').length,
  UnitExit,
  has: (key) => units.has(key),
  register(key, { stop } = {}) { const u = units.get(key); if (u) u.stop = stop; },
  exit(key, code) { const u = units.get(key); if (u && u.code == null) u.code = code; stopUnit(key, `exit ${code}`).catch(() => {}); },
};

const unitOfError = (e) => unitFromStack(e?.stack) || als.getStore() || null;
process.on('uncaughtException', (e) => {
  if (e?.isUnitExit) return;
  const u = unitOfError(e);
  if (!u) { hostLog('UNCAUGHT (no unit)', e?.stack || e); return; }
  u.log ? u.log.write(`[${u.label}] UNCAUGHT ${e?.stack || e}\n`) : hostLog(`[${u.label}] UNCAUGHT`, e?.stack || e);
  if (u.code == null) u.code = 1;
  nT.setTimeout(() => stopUnit(u.key, 'uncaught exception').catch(() => {}), 50);   // its process would have exited(1)
});
process.on('unhandledRejection', (e) => {
  if (e?.isUnitExit) return;
  const u = unitOfError(e);
  if (u?.log) u.log.write(`[${u.label}] UNHANDLED REJECTION ${e?.stack || e}\n`);
  else hostLog(`${u ? `[${u.label}] ` : ''}UNHANDLED REJECTION`, e?.stack || e);
});

export async function addUnit(spec) {
  const label = spec?.PEER_LABEL;
  if (!label) throw new Error('a unit needs PEER_LABEL');
  if ([...units.values()].some(u => u.label === label && u.state !== 'stopped')) throw new Error(`${label} is already hosted`);
  if (!hookOk) throw new Error('the loader hook does not work here — units would share their game modules');
  const key = `?unit=${encodeURIComponent(label)}&n=${++generation}`;
  const env = { ...process.env, ...spec };
  for (const k of ['UNITS_JSON', 'UNIT_HOST_CHAIN', 'UNIT_HOST_STDIN', 'UNIT_HOST_KEEP', 'UNIT_HOST_LABEL', 'UNIT_LOG_FILE']) delete env[k];
  let log = null;
  if (spec.UNIT_LOG_FILE) {
    log = fs.createWriteStream(spec.UNIT_LOG_FILE, { flags: 'a' });
    log.on('error', (e) => hostLog(`log for ${label} failed: ${e.message}`));
    log.write(`\n===== ${new Date().toISOString()} — session start for peer:${label} in dimension "${env.DIM_NAME || ''}" (unit host ${HOST}, pid ${process.pid}) =====\n`);
  }
  const u = { key, label, env, log, timers: new Set(), state: 'starting', stop: null };
  units.set(key, u);
  globalThis.__chaosUnitEnv.set(key, env);
  everHosted = true;
  hostLog(`unit ${label} starting (${key})`);
  als.run(u, () => import(`./peer.mjs${key}`))
    .then(() => { if (u.state === 'starting') u.state = 'up'; })
    .catch((e) => { if (e?.isUnitExit) return; (u.log ? (m) => u.log.write(m + '\n') : hostLog)(`[${label}] failed to start: ${e?.stack || e}`); if (u.code == null) u.code = 1; stopUnit(key, 'start failed').catch(() => {}); });
  return u;
}

export async function stopUnit(key, why = 'removed') {
  const u = units.get(key);
  if (!u || u.state === 'stopping' || u.state === 'stopped') return;
  u.state = 'stopping';
  clearTimersOf(u);
  try { await Promise.race([als.run(u, () => u.stop?.()), new Promise(r => nT.setTimeout(r, 5000))]); } catch (e) { hostLog(`${u.label} stop: ${e.message}`); }
  clearTimersOf(u);
  u.state = 'stopped';
  hostLog(`unit ${u.label} stopped (${why}); ${[...units.values()].filter(x => x.state !== 'stopped').length} still hosted`);
  try { u.log?.write(`[unithost] ${u.label} stopped (${why})\n`); u.log?.end(); } catch {}
  globalThis.__chaosUnitEnv.delete(key);
  chan?.send({ ev: 'stopped', label: u.label, code: u.code ?? 0, why });
  if ((!process.env.UNIT_HOST_KEEP || orphaned) && everHosted && [...units.values()].every(x => x.state === 'stopped')) { hostLog('no unit left — exiting'); process.exit(0); }
}
export const removeUnit = (label, why) => Promise.all([...units.values()].filter(u => u.label === label).map(u => stopUnit(u.key, why)));
export const listUnits = () => [...units.values()].map(u => ({ label: u.label, key: u.key, state: u.state, http: Number(u.env.PEER_PORT_HTTP) || null, timers: u.timers.size }));

// A unit is up when its UI/HTTP port answers /status; returns its multiaddrs (the launcher's bootstrap chain).
async function addrsWhenUp(u, ms = 60_000) {
  const port = Number(u.env.PEER_PORT_HTTP);
  for (const end = Date.now() + ms; Date.now() < end && u.state !== 'stopped';) {
    try { const st = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1500) }).then(r => r.json()); return st.multiaddrs || []; }
    catch { await new Promise(r => nT.setTimeout(r, 300)); }
  }
  return [];
}

const stopAll = async (sig) => {
  hostLog(`${sig}: stopping ${listUnits().filter(u => u.state !== 'stopped').length} unit(s)`);
  // a unit whose stop() never settles kept the host alive through SIGTERM (2026-12-09, 4 hosts): exit regardless
  nT.setTimeout(() => { hostLog(`${sig}: units still stopping after 10 s — exiting anyway`); process.exit(0); }, 10_000).unref?.();
  await Promise.all([...units.keys()].map(k => stopUnit(k, sig)));
  process.exit(0);
};
if (isMainThread) {   // a worker gets no signals; its spawner terminates it
  process.on('SIGINT', () => { stopAll('SIGINT').catch(() => process.exit(1)); });
  process.on('SIGTERM', () => { stopAll('SIGTERM').catch(() => process.exit(1)); });
}

let initial = [];
try { initial = JSON.parse(process.env.UNITS_JSON || '[]'); } catch (e) { hostLog(`UNITS_JSON unreadable: ${e.message}`); }
hostLog(`pid ${process.pid}${isMainThread ? '' : ' (worker)'}: ${initial.length} unit(s) to host${process.env.UNIT_HOST_CHAIN === '1' ? ' (bootstrap chained)' : ''}${hookOk ? '' : ' — LOADER HOOK NOT WORKING, hosting refused'}`);
const chain = [];
for (const spec of Array.isArray(initial) ? initial : []) {
  const s = process.env.UNIT_HOST_CHAIN === '1' && chain.length ? { ...spec, BOOTSTRAP: [spec.BOOTSTRAP, ...chain].filter(Boolean).join(',') } : spec;
  try {
    const u = await addUnit(s);
    if (process.env.UNIT_HOST_CHAIN === '1') chain.push(...await addrsWhenUp(u));
  } catch (e) { hostLog(`unit ${spec?.PEER_LABEL || '?'} not started: ${e.message}`); }
}
if (process.env.UNIT_HOST_STDIN === '1') {
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return hostLog('stdin: not JSON'); }
    if (m.op === 'add') addUnit(m.env || {}).catch(e => hostLog(`add: ${e.message}`));
    else if (m.op === 'remove') removeUnit(m.label, m.why || 'removed');
    else if (m.op === 'list') hostLog(JSON.stringify(listUnits()));
  });
}
if (chan) {
  chan.on((m) => {
    if (!m || typeof m !== 'object') return;
    if (m.op === 'add') addUnit(m.env || {}).catch(e => { hostLog(`add ${m.env?.PEER_LABEL || '?'}: ${e.message}`); chan.send({ ev: 'stopped', label: m.env?.PEER_LABEL, code: 1, why: `not started: ${e.message}` }); });
    else if (m.op === 'remove') removeUnit(m.label, m.why || 'removed');
    else if (m.op === 'list') chan.send({ ev: 'list', units: listUnits() });
  });
  chan.send({ ev: 'ready', hook: hookOk, pid: process.pid });
  // 2026-12-09: villagers / monsters never stop by themselves, so "close when my last unit stops" left orphaned hosts
  // playing at ~100 % CPU for hours (Swarm-2306/2322/0000) → after UNIT_HOST_ORPHAN_MS (default 30 s) stop them all.
  if (isMainThread) process.on('disconnect', () => {
    orphaned = true;
    const ms = Number(process.env.UNIT_HOST_ORPHAN_MS) || 30_000;
    hostLog(`my spawner is gone — I close in ${Math.round(ms / 1000)} s or when my last unit stops`);
    if (everHosted && [...units.values()].every(x => x.state === 'stopped')) process.exit(0);
    nT.setTimeout(() => { stopAll('spawner gone').catch(() => process.exit(1)); }, ms);
  });
}
