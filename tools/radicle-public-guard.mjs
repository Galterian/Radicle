#!/usr/bin/env -S node --no-warnings
// The "no public Radicle networks" rule for a node with dynamic peers (user 2026-12-21: dynamic, the OCI seed PREFERRED —
// not the only one: when OCI is down the node must still reach other chaosD6 peers — but never iris / rosa / any other
// public seed). Radicle has no allow-list for dynamic peers, but radicle-node 1.10 never connects to a BLOCKED node, either
// way ("attempted connection with blocked peer" / "Disconnecting blocked inbound peer"). Dynamic peers can only dial nodes
// with an announced address, so this guard `rad block`s every node in the address book (~/.radicle/node/node.db,
// read-only here) that has an address and is NOT a chaosD6 peer. A chaosD6 peer = the OCI seed, this node, a node you
// follow, $CHAOSD6_ALLOW_NIDS, any node with its own namespace (refs it published) in a repo this node seeds — players'
// doors / profiles / team branches land there; public seeds only replicate and never publish refs of their own — or any
// node in the project's registry (Firestore peers/<nid>, written by game/local-seeds.mjs publishSeedPresence; read every
// 10 min, cached in ~/.radicle/public-guard-project.json for when the network is down). A node
// that becomes a chaosD6 peer later is unblocked again (only blocks this guard made: ~/.radicle/public-guard-blocked.txt;
// a block of yours stays). New public seeds show up in the address book over time: run it before the node starts, then
// --loop while it runs (setup-desktop.sh and chaosd6-play do both).
//   node radicle-public-guard.mjs (or ./radicle-public-guard.mjs) [--check] [--loop SEC] [--seed NID]
//   --check: list what would be blocked / unblocked, exit 1 if any.  --loop: again every SEC s while the Radicle node
//   runs, one loop per machine (pid file ~/.radicle/public-guard.pid), log ~/.radicle/public-guard.log.
// node:sqlite needs Node ≥ 22.13 — say so instead of a stack trace (the system node may be older than nvm's)
const { DatabaseSync } = await import('node:sqlite').catch(() => {
  console.error(`[public-guard] this node (${process.version}) has no node:sqlite — run it with Node ≥ 22.13 (nvm use 22)`); process.exit(2);
});
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const CHECK = argv.includes('--check');
const LOOP = Number(opt('--loop')) || 0;
const HOME = process.env.RAD_HOME || path.join(process.env.HOME, '.radicle');
const SEED = opt('--seed') || process.env.CHAOSD6_OCI_SEED_NID || process.env.OCI_SEED_NID || 'z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT';
const RAD = [path.join(HOME, 'bin', 'rad'), 'rad'].find(r => r === 'rad' || fs.existsSync(r));
const say = (s) => console.log(`[public-guard] ${s}`);

const open = (f) => { try { return new DatabaseSync(path.join(HOME, 'node', f), { readOnly: true }); } catch { return null; } };
const MINE = path.join(HOME, 'public-guard-blocked.txt');   // the blocks this guard made (the only ones it lifts)
const readMine = () => { try { return new Set(fs.readFileSync(MINE, 'utf8').split('\n').filter(Boolean)); } catch { return null; } };
/** NIDs with their own namespace in a repo this node seeds (storage refs/namespaces/<nid>/…) — the chaosD6 peers. */
function namespaced(polDb) {
  const out = new Set();
  for (const { id } of polDb?.prepare("select id from seeding where policy = 'allow'").all() || []) {
    const dir = path.join(HOME, 'storage', id.replace(/^rad:/, ''));
    if (!fs.existsSync(dir)) continue;
    try {
      const refs = execFileSync('git', ['--git-dir', dir, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/namespaces'], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60e3 });
      for (const l of refs.split('\n')) { const n = l.slice(0, l.indexOf('/')); if (n.startsWith('z6Mk')) out.add(n); }
    } catch {}
  }
  return out;
}
// the project's node registry (same project + public web-app key as game/local-seeds.mjs; FIREBASE_* env overrides)
const FS_PROJECT = process.env.FIREBASE_PROJECT_ID || 'dimensions-4e9ae';
const FS_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyBhdSRv94CpmE7rOYjupz0MfEzBR1YyqZg';
const REG = path.join(HOME, 'public-guard-project.json');
async function projectNodes() {
  let cache = { at: 0, nids: [] };
  try { cache = JSON.parse(fs.readFileSync(REG, 'utf8')); } catch {}
  if (Date.now() - cache.at < 10 * 60e3 || process.env.FIREBASE_SEEDS_DISABLE === '1') return new Set(cache.nids);
  try {
    const nids = new Set(); let page = '';
    for (let i = 0; i < 10; i++) {
      const url = `https://firestore.googleapis.com/v1/projects/${FS_PROJECT}/databases/(default)/documents/peers?pageSize=300&mask.fieldPaths=nid`
        + `${page ? '&pageToken=' + encodeURIComponent(page) : ''}&key=${encodeURIComponent(FS_KEY)}`;
      const r = await fetch(url, { signal: AbortSignal.timeout(15e3) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      for (const d of j.documents || []) { const n = d.fields?.nid?.stringValue || d.name.split('/').pop(); if (/^z6Mk/.test(n)) nids.add(n); }
      if (!(page = j.nextPageToken)) break;
    }
    if (!CHECK) fs.writeFileSync(REG, JSON.stringify({ at: Date.now(), nids: [...nids] }));
    return nids;
  } catch (e) { say(`project registry not reachable (${e.message}) — using the cached ${cache.nids.length}`); return new Set(cache.nids); }
}
async function pass() {
  const registry = await projectNodes();
  const nodeDb = open('node.db'), polDb = open('policies.db');
  if (!nodeDb) { say('no address book yet (node never ran) — nothing to block'); return 0; }
  const self = (() => { try { return execFileSync(RAD, ['self', '--did'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().replace(/^did:key:/, ''); } catch { return ''; } })();
  const policy = new Map((polDb?.prepare('select id, policy from following').all() || []).map(r => [r.id, r.policy]));
  const peers = namespaced(polDb);
  const allow = new Set([SEED, self, ...[...policy].filter(([, p]) => p === 'allow').map(([id]) => id), ...peers, ...registry,
    ...String(process.env.CHAOSD6_ALLOW_NIDS || '').split(/[\s,]+/).filter(Boolean)]);
  allow.delete('');
  const rows = nodeDb.prepare('select node, group_concat(value, \' \') as addrs from addresses group by node').all();
  nodeDb.close(); polDb?.close();
  // first run of this version: the blocks already there were made by the guard's first version (2026-12-21) — adopt them
  let mine = readMine();
  if (!mine) { mine = new Set([...policy].filter(([, p]) => p === 'block').map(([id]) => id)); if (!CHECK) fs.writeFileSync(MINE, [...mine].join('\n') + '\n'); }
  const todo = rows.filter(r => !allow.has(r.node) && policy.get(r.node) !== 'block');
  const lift = [...mine].filter(n => allow.has(n) && policy.get(n) === 'block');
  const blocked = rows.filter(r => policy.get(r.node) === 'block').length;
  const addressedPeers = rows.filter(r => allow.has(r.node)).map(r => r.node);
  const summary = (nb, nu) => `${rows.length} addressed node(s): ${blocked + nb - nu} blocked; chaosD6 peers ${allow.size} (${peers.size} with a namespace in our repos, ${registry.size} in the registry), `
    + `${addressedPeers.length} of them reachable by address${addressedPeers.length ? ': ' + addressedPeers.map(n => n.slice(0, 12) + '…').join(' ') : ''}`;
  if (CHECK) {
    for (const r of todo.slice(0, 20)) say(`would block ${r.node} ${r.addrs.slice(0, 80)}`);
    if (todo.length > 20) say(`… +${todo.length - 20} more`);
    for (const n of lift) say(`would unblock ${n} (a chaosD6 peer now)`);
    say(`${todo.length} to block, ${lift.length} to unblock — ${summary(0, 0)}`);
    return todo.length + lift.length;
  }
  let nb = 0, nu = 0;
  for (const r of todo) {
    try { execFileSync(RAD, ['block', r.node], { stdio: 'ignore', timeout: 20e3 }); mine.add(r.node); nb++; }
    catch (e) { say(`rad block ${r.node} failed: ${String(e.message).split('\n')[0]}`); }
  }
  for (const n of lift) {
    try { execFileSync(RAD, ['unblock', n], { stdio: 'ignore', timeout: 20e3 }); mine.delete(n); nu++; say(`unblocked ${n} — a chaosD6 peer now`); }
    catch (e) { say(`rad unblock ${n} failed: ${String(e.message).split('\n')[0]}`); }
  }
  if (nb || nu) fs.writeFileSync(MINE, [...mine].join('\n') + '\n');
  if (nb || nu || !LOOP) say(`${nb} newly blocked, ${nu} unblocked — ${summary(nb, nu)}`);
  return 0;
}

const nodeUp = () => { try { execFileSync(RAD, ['node', 'status', '--only', 'nid'], { stdio: 'ignore', timeout: 20e3 }); return true; } catch { return false; } };
if (LOOP) {   // one loop per machine: a live pid in the file → that one keeps guarding
  const PID = path.join(HOME, 'public-guard.pid');
  const other = Number((() => { try { return fs.readFileSync(PID, 'utf8'); } catch { return ''; } })());
  if (other && other !== process.pid && (() => { try { process.kill(other, 0); return true; } catch { return false; } })()) { say(`already guarding (pid ${other})`); process.exit(0); }
  fs.writeFileSync(PID, String(process.pid));
  await pass();
  let down = 0, busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    if (nodeUp()) { down = 0; busy = true; try { await pass(); } finally { busy = false; } return; }
    if (++down >= 3) { clearInterval(t); try { fs.unlinkSync(PID); } catch {} say('the Radicle node stopped — guard stops'); }
  }, LOOP * 1000);
} else {
  const left = await pass();
  if (CHECK) process.exit(left ? 1 : 0);
}
