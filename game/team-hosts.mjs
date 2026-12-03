// Team hosts (team peers T2, user 2026-12-02: "each team is one peer and has its own heap … make the relevant changes
// for the phone memory usage as well"). A unit this game starts — a summon, a villager, a lurker, a den guardian, a
// stand-in, a hired follower, a team ally, a skirmish bot — no longer gets an isolate of its own: it joins the TEAM
// HOST of its team, one unit-host.mjs isolate per team (a worker thread on the phone, a child process with an IPC
// channel on the desktop under TEAM_HOSTS=1). Each hosted unit stays a full peer on the wire (own ports, libp2p,
// Gun, envelopes — user's choice: units stay their own actors), so no rule and no resolver changes.
//
// Team key (teamOf): a unit with an owner → the owner's team (my summons, followers, possessed creatures, the stand-ins
// of my summons); an unattended hero's shadow → that hero's team; a villager → its village; a stand-in → the team of
// the unit it stands in for; a wild / den / lurker monster → the monsters. Callers that know better (mobile-entry's
// allies, rivals, builders) pass the team themselves.
// At most `cap` units per host (UNITS_PER_HOST, default 6): a full team opens a second host — one thread's CPU stays
// bounded (swarm-0439: three full peers on one desktop thread stalled 2–4 s, their reveals came late). A host whose
// last unit stopped is closed.
// The registry lives on globalThis (__chaosTeamHosts): every peer.mjs copy and mobile-entry.mjs of this thread share it,
// so my allies and my summons meet in one host. When a host cannot host (its loader hook does not work — nodejs-mobile's
// Node 18 is not proved yet), hosting is switched off for the game and hostUnit returns null: the caller starts the unit
// the old way (an isolate of its own).
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const UNITS_PER_HOST_DEFAULT = 6;
const READY_MS = 45_000;
const slug = (s) => String(s || 'team').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'team';
const reg = () => (globalThis.__chaosTeamHosts ||= { hosts: [], seq: 0, off: '' });

// { key, name } of the team a unit env belongs to. lookup(peer_id) → that peer's latest snapshot (or null);
// nameOf(peer_id) → a display name.
export function teamOf(env, { lookup = () => null, nameOf = (id) => String(id || '').replace(/^peer:/, '') } = {}) {
  const team = (id) => ({ key: `team:${id}`, name: `${nameOf(id)}'s team` });
  const village = (id, name) => ({ key: `village:${id}`, name: name || String(id) });
  if (env.OWNER_PEER_ID) return team(env.OWNER_PEER_ID);
  if (env.SHADOW_OF) return team(env.SHADOW_OF);
  if (env.VILLAGE_ID) return village(env.VILLAGE_ID, env.PROFILE_TEAM);
  if (env.STANDIN_OF) {
    const o = lookup(env.STANDIN_OF);
    if (o?.village_id) return village(o.village_id, o.team_name);
    if (o?.owner_peer_id) return team(o.owner_peer_id);
  }
  if (env.CREATURE_ID && (!env.ALLIANCE || env.ALLIANCE === 'npc_b')) return { key: 'monsters', name: 'monsters' };
  return { key: `side:${env.ALLIANCE || 'none'}`, name: `${env.ALLIANCE || 'unaligned'} units` };
}

// One hosted unit, with the child-process surface the callers use (on('exit'), kill(), stdout / stderr).
class HostedUnit extends EventEmitter {
  constructor(label, host) {
    super();
    this.label = label; this.host = host; this.hosted = true; this.exited = false;
    this.stdout = new PassThrough(); this.stderr = new PassThrough();   // the unit writes to its log / the host's stdout
  }
  kill() { if (!this.exited) this.host.send({ op: 'remove', label: this.label, why: 'killed by its spawner' }); return true; }
  _exit(code) {
    if (this.exited) return;
    this.exited = true;
    try { this.stdout.end(); this.stderr.end(); } catch {}
    this.emit('exit', code, null);
  }
}

function closeHost(h, why) {
  if (h.dead) return;
  h.dead = true;
  const R = reg(), i = R.hosts.indexOf(h);
  if (i >= 0) R.hosts.splice(i, 1);
  for (const u of h.units.values()) u._exit(1);
  h.units.clear();
  h.log?.(`team host ${h.id} closed (${why})`);
  setTimeout(() => { try { h.kill(); } catch {} }, 1000).unref?.();
}

// opts: mode 'worker' | 'process'; limits (worker resourceLimits); nodeArgs (process); baseEnv; logDir (process: the
// host's own log file); pipe(stdout, stderr) (worker: where its output goes); log(line) (the spawner's log).
function openHost(team, opts) {
  const R = reg(), id = `teamhost-${slug(team.key)}-${++R.seq}`;
  const env = { ...opts.baseEnv, UNIT_HOST_LABEL: id, UNIT_HOST_NAME: team.name, UNIT_HOST_KEEP: '1', UNITS_JSON: '[]', UNIT_HOST_CHAIN: '', UNIT_HOST_STDIN: '' };
  delete env.JOIN_URI; delete env.UNIT_LOG_FILE;
  const h = { id, team, units: new Map(), dead: false, log: opts.log || (() => {}) };
  const ee = new EventEmitter();
  if (opts.mode === 'worker') {
    env.UNIT_HOST_WORKER = '1';
    const { Worker } = opts.workerThreads;
    const w = new Worker(new URL('./mobile-entry.mjs', import.meta.url), { env, stdout: true, stderr: true, resourceLimits: opts.limits });
    (globalThis.__chaosWorkers ||= []).push(w);   // the phone's Dimension Out stops it with everything else (mobile-entry.mjs)
    h.worker = w;   // …and finds it here as well (mobile-entry.mjs stopWs)
    w.once('exit', () => { const all = globalThis.__chaosWorkers || [], i = all.indexOf(w); if (i >= 0) all.splice(i, 1); });
    opts.pipe?.(w.stdout, w.stderr);
    w.on('message', (m) => ee.emit('msg', m));
    w.on('error', (e) => h.log(`team host ${id} error: ${e.message}`));
    w.on('exit', (code) => ee.emit('gone', code));
    h.send = (m) => { try { w.postMessage(m); } catch {} };
    h.kill = () => w.terminate().catch(() => {});
  } else {
    const child = opts.spawn(process.execPath, [...(opts.nodeArgs || []), fileURLToPath(new URL('./unit-host.mjs', import.meta.url))], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    if (opts.logDir) {
      const own = fs.createWriteStream(path.join(opts.logDir, `unithost_${slug(team.key)}-${R.seq}.log`), { flags: 'a' });
      own.on('error', () => {});
      child.stdout.on('data', b => own.write(b)); child.stderr.on('data', b => own.write(b));
      child.on('exit', () => own.end());
    } else opts.pipe?.(child.stdout, child.stderr);
    child.on('message', (m) => ee.emit('msg', m));
    child.on('error', (e) => h.log(`team host ${id} error: ${e.message}`));
    child.on('exit', (code) => ee.emit('gone', code));
    h.send = (m) => { try { if (child.connected) child.send(m); } catch {} };
    h.kill = () => { try { child.kill('SIGTERM'); } catch {} };
  }
  h.ready = new Promise((res) => {
    const t = setTimeout(() => res(false), READY_MS); t.unref?.();
    ee.on('msg', (m) => { if (m?.ev === 'ready') { clearTimeout(t); res(!!m.hook); } });
    ee.on('gone', () => { clearTimeout(t); res(false); });
  });
  ee.on('msg', (m) => {
    if (m?.ev !== 'stopped' || !m.label) return;
    const u = h.units.get(m.label);
    if (!u) return;
    h.units.delete(m.label);
    u._exit(Number.isFinite(m.code) ? m.code : 0);
    if (!h.units.size) closeHost(h, 'its last unit stopped');
  });
  ee.on('gone', (code) => { if (!h.dead) closeHost(h, `exited (${code})`); });
  h.log(`team host ${id} opened for ${team.name} (${opts.mode})`);
  R.hosts.push(h);
  return h;
}

// Start `env` (a unit env, PEER_LABEL set) in its team's host. → a HostedUnit, or null when hosting is off (the caller
// starts the unit the old way).
export async function hostUnit(env, team, opts) {
  const R = reg();
  if (R.off) return null;
  const cap = Math.max(1, Number(opts.cap) || UNITS_PER_HOST_DEFAULT);
  const label = env.PEER_LABEL;
  let h = R.hosts.find(x => !x.dead && x.team.key === team.key && x.units.size < cap);
  if (!h) h = openHost(team, opts);
  const u = new HostedUnit(label, h);
  h.units.set(label, u);   // reserved now: a second spawn of the same team counts it before this host is ready
  const ok = await h.ready;
  if (!ok || h.dead) {
    h.units.delete(label);
    if (!R.off && !ok) { R.off = `team host ${h.id} could not host (loader hook / start)`; h.log(`team hosts OFF for this game: ${R.off} — units start in their own isolates`); }
    if (!h.units.size) closeHost(h, 'not ready');
    return null;
  }
  h.send({ op: 'add', env });
  return u;
}

// Display: which host a unit runs in (the memory panel groups by it). [{ id, team, units: [label] }]
export const teamHostsNow = () => reg().hosts.filter(h => !h.dead).map(h => ({ id: h.id, team: h.team.name, units: [...h.units.keys()] }));
