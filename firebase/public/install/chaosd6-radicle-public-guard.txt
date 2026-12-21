#!/usr/bin/env -S node --no-warnings
// The "no public Radicle networks" rule for a node with dynamic peers (user 2026-12-21: dynamic, the OCI seed preferred,
// one seed is enough — but never iris / rosa / any other public seed). Radicle has no allow-list for dynamic peers, but
// radicle-node 1.10 never connects to a BLOCKED node, either way ("attempted connection with blocked peer" /
// "Disconnecting blocked inbound peer"). Dynamic peers can only dial nodes with an announced address, so this guard
// `rad block`s every node in the address book (~/.radicle/node/node.db, read-only here) that has an address, except the
// OCI seed, this node, the nodes you follow (rad follow) and $CHAOSD6_ALLOW_NIDS. Players behind NAT announce no address
// — they still reach you (inbound, via the seed's gossip). New public seeds show up in the address book over time:
// run it before the node starts, then --loop while it runs (setup-desktop.sh and chaosd6-play do both).
//   node radicle-public-guard.mjs (or ./radicle-public-guard.mjs) [--check] [--loop SEC] [--seed NID]
//   --check: list what would be blocked, exit 1 if any.  --loop: again every SEC s while the Radicle node runs, one
//   loop per machine (pid file ~/.radicle/public-guard.pid), log ~/.radicle/public-guard.log.  Needs Node ≥ 22.13 (node:sqlite).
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
function pass() {
  const nodeDb = open('node.db'), polDb = open('policies.db');
  if (!nodeDb) { say('no address book yet (node never ran) — nothing to block'); return 0; }
  const self = (() => { try { return execFileSync(RAD, ['self', '--did'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().replace(/^did:key:/, ''); } catch { return ''; } })();
  const policy = new Map((polDb?.prepare('select id, policy from following').all() || []).map(r => [r.id, r.policy]));
  const allow = new Set([SEED, self, ...[...policy].filter(([, p]) => p === 'allow').map(([id]) => id),
    ...String(process.env.CHAOSD6_ALLOW_NIDS || '').split(/[\s,]+/).filter(Boolean)]);
  const rows = nodeDb.prepare('select node, group_concat(value, \' \') as addrs from addresses group by node').all();
  nodeDb.close(); polDb?.close();
  const todo = rows.filter(r => !allow.has(r.node) && policy.get(r.node) !== 'block');
  const blocked = rows.filter(r => policy.get(r.node) === 'block').length;
  if (CHECK) {
    for (const r of todo.slice(0, 20)) say(`would block ${r.node} ${r.addrs.slice(0, 80)}`);
    if (todo.length > 20) say(`… +${todo.length - 20} more`);
    say(`${rows.length} addressed node(s): ${blocked} blocked, ${todo.length} to block, allowed: ${[...allow].filter(Boolean).map(n => n.slice(0, 12) + '…').join(' ')}`);
    return todo.length;
  }
  let n = 0;
  for (const r of todo) {
    try { execFileSync(RAD, ['block', r.node], { stdio: 'ignore', timeout: 20e3 }); n++; }
    catch (e) { say(`rad block ${r.node} failed: ${String(e.message).split('\n')[0]}`); }
  }
  if (n || !LOOP) say(`${n} newly blocked, ${blocked + n} of ${rows.length} addressed node(s) blocked (allowed: the seed, you, ${allow.size - 2} followed / listed)`);
  return 0;
}

const nodeUp = () => { try { execFileSync(RAD, ['node', 'status', '--only', 'nid'], { stdio: 'ignore', timeout: 20e3 }); return true; } catch { return false; } };
if (LOOP) {   // one loop per machine: a live pid in the file → that one keeps guarding
  const PID = path.join(HOME, 'public-guard.pid');
  const other = Number((() => { try { return fs.readFileSync(PID, 'utf8'); } catch { return ''; } })());
  if (other && other !== process.pid && (() => { try { process.kill(other, 0); return true; } catch { return false; } })()) { say(`already guarding (pid ${other})`); process.exit(0); }
  fs.writeFileSync(PID, String(process.pid));
  pass();
  let down = 0;
  const t = setInterval(() => {
    if (nodeUp()) { down = 0; pass(); return; }
    if (++down >= 3) { clearInterval(t); try { fs.unlinkSync(PID); } catch {} say('the Radicle node stopped — guard stops'); }
  }, LOOP * 1000);
} else {
  const left = pass();
  if (CHECK) process.exit(left ? 1 : 0);
}
