#!/usr/bin/env node
// Proposal votes — publisher + collector (ruling 3, 2026-11-17). Spawned in the background by proposal-votes.mjs
// schedulePublish() after a vote (debounced; retried with back-off while a vote is owed). Also a CLI:
//   node game/proposal-votes-publish.mjs [--profile-file <profile.json>] [--nid <z6Mk… node NID>] [--no-sync] [--collect-only]
//
// Desktop (via 'git'), per def repo (rid) holding my signed votes:
//   1. <profile dir>/proposal-votes-git/<rid>.git (bare, created on first use), remote `rad` = rad://<rid>/<nid>
//   2. git fetch rad +refs/heads/votes/<voter> (my earlier tip, so the next commit fast-forwards; failure ignored)
//   3. publishVotesCommit → refs/heads/votes/<voter> = all my votes for that repo
//   4. git push rad refs/heads/votes/<voter>  → the LOCAL Radicle node's storage (my namespace)
//   5. rad sync <rid> --seed <OCI seed NID> --announce   — the OCI seed ONLY, never public seeds
// Phone (via 'bridge'): POST http://127.0.0.1:<port>/publish of the in-app node (bridge.json, feature "votes"):
//   { rid, ref: refs/heads/votes/<voter>, mode: 'snapshot', files: { votes/<id>/<file>: json }, prune_prefix: 'votes/',
//     remove: [], name, email, timestamp, message, seed: <OCI seed NID> } — the node commits in its namespace and
//   announces to `seed` only. A bridge without the "votes" feature → pending ("phone node cannot publish votes yet").
// Success → status.repos[rid] = { state: 'published', upto: <latest vote at>, count, voter, commit, at }.
// Failure (no ssh-agent, node down, repo not seeded locally, …) → { state: 'pending', error, tries, at }: the votes
// stay local (HUD "pending"); the scheduler retries later.
// Afterwards collectAll() (desktop: git CLI here; phone: engine 'iso' from proposal-votes.mjs after the bridge publish): every votes/* branch in the local Radicle storage of the three def repos
// (author votes dropped) + my local votes → <profile dir>/proposal_votes.collected.json (ruling 4 review flag).
// Test hooks: remoteUrlFor(rid, nid) (e.g. a bare repo path), radSync: false, bridgeFile, storageDirFor(rid).
const ENV = globalThis.__chaosUnitEnv?.get(new URL(import.meta.url).search) ?? process.env;   // team peers T1a: a unit in a unit-host.mjs isolate reads its own env
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { canonicalJson, sha256Hex, SHA_RE, COMMIT_RE } from './defs-repo.mjs';
import { loadVotes, votesFile, votesDir, voterIdentity, dedupeVotes, verifyVote, ridOf, voteBranch, votePath, publishVotesCommit,
  loadPublishStatus, savePublishStatus, publishFile, OCI_SEED_NID, NID_RE, DEFAULT_RIDS, REPO_NAMES, collectVotesFromGit,
  saveCollections, collectedFile, branchWho } from './proposal-votes.mjs';
import { rawPublicKeyFromId, ownerIds, teamKey } from './profile-auth.mjs';
import { PROFILES_RID, OCI_NID as PROFILES_DELEGATE_NID } from './profile-sync.mjs';

const ridBare = (rid) => String(rid).replace(/^rad:/, '');
export const defaultRemoteUrl = (rid, nid) => `rad://${ridBare(rid)}${nid ? `/${nid}` : ''}`;
const radHome = () => ENV.RAD_HOME || path.join(os.homedir(), '.radicle');
export const defaultStorageDir = (rid) => path.join(radHome(), 'storage', ridBare(rid));
// The phone's in-app node keeps its storage next to its bridge.json (RadicleBoot.gd; gm-proposals.mjs gmStorageDir).
export const phoneStorageDir = (rid, bridgeFile = ENV.CHAOSD6_RADICLE_BRIDGE || '') =>
  (bridgeFile ? path.join(path.dirname(bridgeFile), 'storage', ridBare(rid)) : defaultStorageDir(rid));

function toolEnv() {
  const env = { ...ENV };
  const radBin = path.join(os.homedir(), '.radicle', 'bin');
  if (fs.existsSync(radBin) && !String(env.PATH || '').includes(radBin)) env.PATH = `${radBin}${path.delimiter}${env.PATH || ''}`;
  // `wsl -- bash` shells skip ~/.bashrc → no SSH_AUTH_SOCK; the user's agent socket lives in ~/.ssh/agent.sock.
  const sock = path.join(os.homedir(), '.ssh', 'agent.sock');
  if (!env.SSH_AUTH_SOCK && fs.existsSync(sock)) env.SSH_AUTH_SOCK = sock;
  return env;
}
const run = (cmd, args, { env, timeout = 60e3, input } = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', env, timeout, input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const clipErr = (s) => s.split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300);
const errText = (e) => clipErr(String(e?.stderr || '').trim() || e?.message || String(e));

/** My node NID (`rad self --nid`), or null. */
export function radNid(env = toolEnv()) {
  try { const n = run('rad', ['self', '--nid'], { env, timeout: 15e3 }); return NID_RE.test(n) ? n : null; } catch { return null; }
}

/** bridge.json of the phone's in-app node when it can publish votes, else { error }. */
export function readVotesBridge(file = ENV.CHAOSD6_RADICLE_BRIDGE || '') {
  let b;
  try { b = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { error: 'phone Radicle node not running (no bridge.json)' }; }
  if (!b?.port || !b?.token) return { error: 'phone Radicle bridge.json incomplete' };
  if (!Array.isArray(b.features) || !b.features.includes('votes')) return { error: 'phone Radicle node cannot publish votes yet (bridge lacks the "votes" feature)' };
  return { bridge: b };
}

async function publishRepoGit({ rid, votes, me, nid, gitdir, remoteUrlFor, radSync, env }) {
  const branch = `refs/heads/${voteBranch(me.id)}`;
  let step = 'init';
  try {
    if (!fs.existsSync(path.join(gitdir, 'HEAD'))) { fs.mkdirSync(gitdir, { recursive: true }); run('git', ['init', '-q', '--bare', gitdir], { env }); }
    step = 'remote';
    const url = remoteUrlFor(rid, nid);
    try { run('git', ['--git-dir', gitdir, 'remote', 'set-url', 'rad', url], { env }); } catch { run('git', ['--git-dir', gitdir, 'remote', 'add', 'rad', url], { env }); }
    step = 'fetch';
    try { run('git', ['--git-dir', gitdir, 'fetch', '-q', 'rad', `+${branch}:${branch}`], { env, timeout: 60e3 }); } catch { /* first publish / offline: build on what we have */ }
    step = 'commit';
    publishVotesCommit({ gitdir, votes, voter: me.id, message: `proposal votes (${votes.length})` });
    const commit = run('git', ['--git-dir', gitdir, 'rev-parse', branch], { env });
    step = 'push';
    run('git', ['--git-dir', gitdir, 'push', '-q', 'rad', `${branch}:${branch}`], { env, timeout: 90e3 });
    if (radSync) {
      step = 'announce to the OCI seed';
      run('rad', ['sync', rid, '--seed', OCI_SEED_NID, '--announce', '--timeout', '30'], { env, timeout: 60e3 });
    }
    return { ok: true, commit };
  } catch (e) { return { ok: false, error: `${step}: ${errText(e)}` }; }
}

async function publishRepoBridge({ rid, votes, me, bridgeFile, fetchImpl = globalThis.fetch }) {
  const vb = readVotesBridge(bridgeFile);
  if (!vb.bridge) return { ok: false, error: vb.error };
  const files = {};
  for (const v of votes) files[votePath(v)] = canonicalJson(v) + '\n';
  const stamp = new Date();
  const body = JSON.stringify({ rid, ref: `refs/heads/${voteBranch(me.id)}`, mode: 'snapshot', files, remove: [], prune_prefix: 'votes/',
    name: me.id, email: `${me.id}@chaosd6`, timestamp: Math.floor(stamp.getTime() / 1000), message: `proposal votes (${votes.length})`, seed: OCI_SEED_NID });
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 60e3);
  try {
    const r = await fetchImpl(`http://127.0.0.1:${vb.bridge.port}/publish`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bridge-token': vb.bridge.token }, body, signal: ctl.signal });
    const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    if (!j?.ok) return { ok: false, error: `bridge: ${j?.error || 'unknown error'}` };
    return { ok: true, commit: j.oid || null };
  } catch (e) { return { ok: false, error: `bridge: ${e.name === 'AbortError' ? 'timeout' : e.message}` }; }
  finally { clearTimeout(t); }
}

export async function publishAll({ profileFile = '', nid = null, via = ENV.CHAOSD6_MOBILE === '1' ? 'bridge' : 'git', remoteUrlFor = defaultRemoteUrl,
  radSync = true, bridgeFile = ENV.CHAOSD6_RADICLE_BRIDGE || '', fetchImpl = globalThis.fetch, now = () => new Date() } = {}) {
  const env = toolEnv();
  const me = voterIdentity(profileFile, '', { create: false });
  const status = loadPublishStatus(publishFile(profileFile));
  if (!me.privateKeyPem) return status;   // no profile key → nothing publishable (votes stay 'saved', local only)
  const mine = dedupeVotes(loadVotes(votesFile(profileFile))).filter(v => v.voter === me.id && verifyVote(v));
  const byRid = new Map();
  for (const v of mine) { const r = ridOf(v); if (!byRid.has(r)) byRid.set(r, []); byRid.get(r).push(v); }
  if (via === 'git' && byRid.size && radSync && !nid) nid = radNid(env);
  for (const [rid, votes] of byRid) {
    const upto = votes.map(v => v.at).sort().pop();
    const prev = status.repos[rid] || {};
    if (prev.state === 'published' && prev.voter === me.id && String(prev.upto) >= upto && prev.count === votes.length) continue;   // nothing new
    const res = via === 'bridge'
      ? await publishRepoBridge({ rid, votes, me, bridgeFile, fetchImpl })
      : await publishRepoGit({ rid, votes, me, nid, gitdir: path.join(votesDir(profileFile), 'proposal-votes-git', `${ridBare(rid)}.git`), remoteUrlFor, radSync, env });
    status.repos[rid] = res.ok
      ? { state: 'published', upto, count: votes.length, voter: me.id, commit: res.commit, via, at: now().toISOString(), tries: 0 }
      : { ...prev, state: 'pending', error: res.error, via, tries: (prev.tries | 0) + 1, at: now().toISOString() };
  }
  savePublishStatus(status, publishFile(profileFile));
  return status;
}

/** Everyone's votes from the local Radicle storage of the def repos (author votes dropped) + my local votes →
 *  <profile dir>/proposal_votes.collected.json. → { votes, rejected, repos, verification }.
 *  engine 'git' (default, desktop: git CLI, synchronous) | 'iso' (the phone: isomorphic-git, no git binary — returns a
 *  Promise of the same result; use storageDirFor: phoneStorageDir there).
 *  The author ratings count only votes on versions signed by the team's own devices (verifiedVersions below): the
 *  owners come from chaosD6-Profiles in the same local storage (profilesDir, default storageDirFor(PROFILES_RID)). */
export function collectAll({ profileFile = '', rids = Object.values(DEFAULT_RIDS), storageDirFor = defaultStorageDir, now = new Date(), engine = 'git',
  profilesDir = storageDirFor(PROFILES_RID), profilesDelegate = defaultProfilesDelegate(), ownersFrom = ratingsOwnersFrom() } = {}) {
  const seedOwners = ownersFrom === 'oci' ? loadSeedOwners(profileFile, now) : null;   // null (no fresh cache): the local storage, as before
  if (engine === 'iso') return _collectAllIso({ profileFile, rids, storageDirFor, now, profilesDir, profilesDelegate, seedOwners });
  const votes = [...loadVotes(votesFile(profileFile)).filter(verifyVote)];
  const rejected = [], repos = [];
  for (const rid of [...new Set(rids)]) {
    const gitdir = storageDirFor(rid);
    if (!gitdir || !fs.existsSync(gitdir)) continue;
    try { const c = collectVotesFromGit({ gitdir }); votes.push(...c.votes); rejected.push(...c.rejected); repos.push(rid); }
    catch (e) { rejected.push({ ref: rid, path: '', why: errText(e) }); }
  }
  const all = dedupeVotes(votes);
  const ver = verifiedVersions({ votes: all, rids: repos, storageDirFor, profilesDir, profilesDelegate, seedOwners });
  saveCollections(all, collectedFile(profileFile), now, ratingOpts(ver));
  return { votes: all, rejected, repos, verification: verSummary(ver) };
}
async function _collectAllIso({ profileFile, rids, storageDirFor, now, profilesDir, profilesDelegate, seedOwners = null }) {
  const votes = [...loadVotes(votesFile(profileFile)).filter(verifyVote)];
  const rejected = [], repos = [];
  for (const rid of [...new Set(rids)]) {
    const gitdir = storageDirFor(rid);
    if (!gitdir || !fs.existsSync(gitdir)) continue;
    try { const c = await collectVotesFromGit({ gitdir, engine: 'iso' }); votes.push(...c.votes); rejected.push(...c.rejected); repos.push(rid); }
    catch (e) { rejected.push({ ref: rid, path: '', why: errText(e) }); }
  }
  const all = dedupeVotes(votes);
  const ver = await verifiedVersions({ votes: all, rids: repos, storageDirFor, profilesDir, profilesDelegate, engine: 'iso', seedOwners });
  saveCollections(all, collectedFile(profileFile), now, ratingOpts(ver));
  return { votes: all, rejected, repos, verification: verSummary(ver) };
}
// no owners readable → the ratings stay computed over every vote, marked verified: false (the UI says "unverified")
const ratingOpts = (ver) => (ver.available ? { verified: ver.verified, why: ver.why } : { verified: false });
const verSummary = (ver) => ({ available: ver.available, teams: ver.teams, verified: ver.verified ? ver.verified.size : 0,
  unverified: Object.values(ver.why).reduce((o, w) => { o[w] = (o[w] || 0) + 1; return o; }, {}),
  ...(ver.contested?.length ? { contested: ver.contested } : {}), ...(ver.source ? { source: ver.source } : {}) });

// ---- the OCI Profiles copy as the owner list (user 2026-11-29 decision 3: written for the future, OFF by default) ----
// CHAOSD6_RATINGS_OWNERS=oci: the verified owners of teams/<Team> come from the OCI seed's chaosD6-Profiles (the
// delegate namespace the push service writes; tools/oci/profiles-ratings-deploy.sh sets it up there) instead of this
// device's own Radicle storage. refreshSeedOwners() (async: HTTPS, profile-sync.mjs teamOwnersFromSeed) writes
// <votes dir>/team_owners.seed.json; collectAll (sync) reads it while it is younger than SEED_OWNERS_MAX_AGE_MS. No
// cache / a stale one: the local storage, exactly as with the flag off. Unset / anything else: off.
export const SEED_OWNERS_FILE = 'team_owners.seed.json';
export const SEED_OWNERS_MAX_AGE_MS = 6 * 3600_000;
export const ratingsOwnersFrom = () => (String(ENV.CHAOSD6_RATINGS_OWNERS || '').trim().toLowerCase() === 'oci' ? 'oci' : 'local');
export const seedOwnersFile = (profileFile = '') => path.join(votesDir(profileFile), SEED_OWNERS_FILE);
/** The cached seed owner list: Map(<branch team> -> Set(ids)), or null (none / stale / unreadable). */
export function loadSeedOwners(profileFile = '', now = new Date()) {
  try {
    const j = JSON.parse(fs.readFileSync(seedOwnersFile(profileFile), 'utf8'));
    if (!j?.teams || typeof j.teams !== 'object' || !(now - new Date(j.at) <= SEED_OWNERS_MAX_AGE_MS)) return null;
    return new Map(Object.entries(j.teams).map(([t, ids]) => [t, new Set((Array.isArray(ids) ? ids : []).filter(id => NID_RE.test(String(id))))]));
  } catch { return null; }
}
/** Read the team owners from the OCI seed (only when the flag is on, or force) into the cache file. -> { ok, teams, error? }
 *  read: tests (an async () => Map(<branch team> -> Set(ids))). */
export async function refreshSeedOwners({ profileFile = '', force = false, read = null, now = new Date() } = {}) {
  if (!force && ratingsOwnersFrom() !== 'oci') return { ok: false, off: true, teams: 0 };
  let teams;
  try {
    if (read) teams = await read();
    else { const { teamOwnersFromSeed } = await import('./profile-sync.mjs'); teams = await teamOwnersFromSeed({ dir: path.join(votesDir(profileFile), 'seed-owners') }); }
  } catch (e) { return { ok: false, teams: 0, error: errText(e) }; }
  const out = Object.fromEntries([...teams].map(([t, ids]) => [t, [...ids].sort()]).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.mkdirSync(votesDir(profileFile), { recursive: true });
  fs.writeFileSync(seedOwnersFile(profileFile), JSON.stringify({ version: 1, at: now.toISOString(), source: 'oci', teams: out }, null, 1) + '\n');
  return { ok: true, teams: Object.keys(out).length };
}

// ---------------------------------------------------------------------------------------------
// Signed proposals only (user 2026-11-29: "the rating counts only proposals signed by the team's own devices").
// Anyone can push players/<team>/… from their OWN Radicle namespace under another team's name, so the author rating
// (proposal-votes.mjs authorRatings) counts a vote only when the version it names carries a Chaosd6-Signature
// (editor-publish.mjs: ed25519 over the UTF-8 hex sha256 of the definition / of the GameModels bundle's signed content)
// whose Chaosd6-Author is listed in `owners` of the team's profile branch teams/<team> of chaosD6-Profiles, read
// OFFLINE from the local Radicle storage — the delegate's namespace only (refs/namespaces/<OCI NID>/refs/heads/teams/*,
// promoted there by the push service that enforces "only a listed owner moves the branch"; a plain refs/heads/teams/*
// too, for a non-Radicle repo). teams/* in any other namespace is ignored: anyone can write those.
//   vote naming sha256 S on branch B: some commit within VERIFY_DEPTH of a tip of B (any namespace) signs S by an
//     owner of B's team. The signature binds S, so a copied trailer verifies only on the owner's own content.
//   vote naming only a commit C: C is on B and the def file at C (<subdir>/<id>.json) hashes to what C's trailer signs
//     (GameModels votes always carry the bundle sha256 — gm-proposals.mjs — so a commit-only one does not verify).
// Why a version does not verify: 'missing' (branch / commit / repo not in the storage), 'unsigned' (no valid
// signature), 'foreign' (a valid signature, by a device that is not an owner of that team).
// One generator for both engines: it yields reader calls [op, gitdir, …args]; the git CLI answers them synchronously,
// isomorphic-git asynchronously — the same walk, the same answer.
export const VERIFY_DEPTH = 64;
const DEF_SUBDIRS = { effect: 'effects', skill: 'skills', class: 'classes' };   // = editor-publish.mjs SUBDIRS
const SIG_PREFIX = 'ed25519:';                                                   // = editor-publish.mjs SIG_PREFIX
const trailersOf = (msg) => Object.fromEntries(String(msg || '').split('\n').map(l => /^([A-Za-z0-9-]+): (.+)$/.exec(l.trim())).filter(Boolean).map(m => [m[1], m[2]]));
const ridKey = (rid) => `rad:${ridBare(rid)}`;
const KIND_OF_RID = () => Object.fromEntries(Object.entries(DEFAULT_RIDS).map(([k, r]) => [ridKey(r), k]));
export const defaultProfilesDelegate = () => ENV.PROFILES_NAMESPACE || PROFILES_DELEGATE_NID;

/** = editor-publish.mjs verifyDefinitionSignature, given the content sha256 (hex) instead of the def. */
export function verifyShaSignature(sha, signature, authorId) {
  try {
    if (!SHA_RE.test(String(sha)) || !String(signature || '').startsWith(SIG_PREFIX)) return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), rawPublicKeyFromId(authorId)]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(String(sha), 'utf8'), key, Buffer.from(String(signature).slice(SIG_PREFIX.length), 'base64'));
  } catch { return false; }
}

/** teams/<team> → Set(owner device ids), from the Profiles storage (delegate namespace, else plain refs/heads), keyed
 *  by the canonical team key (profile-auth.mjs teamKey, user 2026-11-29). Two branches of one key (teams/MoonGuard +
 *  teams/moonguard — the push service refuses the second claim, but an older copy may hold both): the owners are the
 *  devices that own EVERY variant (never the union: a case twin must not add its own keys), and the key is `contested`. */
export function mergeTeamOwners(byBranch) {
  const owners = new Map(), contested = new Set();
  for (const [team, set] of [...byBranch].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const k = teamKey(team); if (!k) continue;
    if (!owners.has(k)) { owners.set(k, new Set(set)); continue; }
    contested.add(k);
    owners.set(k, new Set([...owners.get(k)].filter(id => set.has(id))));
  }
  return { owners, contested };
}
function* _teamOwnersGen(gd, delegate) {
  const cands = new Map();
  for (const r of (yield ['refs', gd]) || []) {
    const m = /^(?:refs\/namespaces\/([^/]+)\/)?refs\/heads\/teams\/([^/]+)$/.exec(r);
    if (!m || (m[1] && m[1] !== delegate)) continue;
    if (!cands.has(m[2]) || m[1]) cands.set(m[2], r);   // the delegate's copy wins over a plain one
  }
  const byBranch = new Map();
  for (const [team, ref] of [...cands].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const oid = yield ['resolve', gd, ref]; if (!oid) continue;
    const text = yield ['file', gd, oid, 'profile.json']; if (text == null) continue;
    let p; try { p = JSON.parse(text); } catch { continue; }
    byBranch.set(team, new Set(ownerIds(p).filter(id => NID_RE.test(String(id)))));
  }
  return mergeTeamOwners(byBranch);
}

function* _verifyRepoGen(gd, kind, votes, { owners, contested }, depth) {
  const tipsOf = new Map();
  for (const r of (yield ['refs', gd]) || []) {
    const m = /^(?:refs\/namespaces\/[^/]+\/)?refs\/heads\/(players\/[^/]+\/[^/]+)$/.exec(r);
    if (m) { if (!tipsOf.has(m[1])) tipsOf.set(m[1], []); tipsOf.get(m[1]).push(r); }
  }
  const commits = new Map(), onBranch = new Map(), ok = new Set(), why = {};
  const keys = new Map(); for (const v of votes) if (!keys.has(v.key)) keys.set(v.key, v);
  for (const [key, v] of keys) {
    let seen = onBranch.get(v.branch);
    if (!seen) {
      seen = new Set();
      for (const ref of tipsOf.get(v.branch) || []) {          // breadth first from every tip, ≤ depth commits each
        const tip = yield ['resolve', gd, ref]; if (!tip) continue;
        const queue = [tip]; let k = 0;
        while (queue.length && k < depth) {
          const oid = queue.shift(); if (seen.has(oid)) continue;
          let c = commits.get(oid);
          if (c === undefined) { c = (yield ['commit', gd, oid]) || null; if (c) c.tr = trailersOf(c.message); commits.set(oid, c); }
          seen.add(oid); k++;
          if (c) queue.push(...c.parents);
        }
      }
      onBranch.set(v.branch, seen);
    }
    if (!seen.size) { why[key] = 'missing'; continue; }
    let sha = SHA_RE.test(String(v.sha256 || '')) ? v.sha256 : null, cand = [...seen];
    if (!sha) {
      if (!COMMIT_RE.test(String(v.commit || '')) || !seen.has(v.commit)) { why[key] = 'missing'; continue; }
      cand = [v.commit];
      const text = DEF_SUBDIRS[kind] ? yield ['file', gd, v.commit, `${DEF_SUBDIRS[kind]}/${v.id}.json`] : null;
      try { sha = text == null ? null : sha256Hex(canonicalJson(JSON.parse(text))); } catch { sha = null; }
      if (!sha) { why[key] = 'unsigned'; continue; }
    }
    const tk = teamKey(branchWho(v.branch));   // players/MoonGuard/… and players/moonguard/…: the owners of the one key
    const own = owners.get(tk) || new Set();
    let res = 'unsigned';
    for (const oid of cand) {
      const tr = commits.get(oid)?.tr, a = tr?.['Chaosd6-Author'];
      if (!a || !verifyShaSignature(sha, tr['Chaosd6-Signature'], a)) continue;
      if (own.has(a)) { res = 'ok'; break; }
      res = contested.has(tk) ? 'contested' : 'foreign';
    }
    if (res === 'ok') ok.add(key); else why[key] = res;
  }
  return { ok, why };
}

function* _verifiedGen({ votes, rids, storageDirFor, profilesDir, profilesDelegate, depth, seedOwners = null }) {
  const none = { available: false, teams: 0, verified: null, why: {}, contested: [] };
  let T;
  if (seedOwners) T = mergeTeamOwners(seedOwners);   // the OCI Profiles copy (flag CHAOSD6_RATINGS_OWNERS=oci, off by default)
  else {
    if (!profilesDir || !fs.existsSync(profilesDir)) return none;
    T = yield* _teamOwnersGen(profilesDir, profilesDelegate);
  }
  const owners = T.owners;
  if (!owners.size) return none;   // no team branch readable (delegate namespace not fetched yet): same as no repo
  const verified = new Set(), why = {}, kinds = KIND_OF_RID();
  for (const rid of [...new Set(rids.map(ridKey))]) {
    const kind = kinds[rid], gd = storageDirFor(rid);
    const vs = votes.filter(v => kind && v.repo === REPO_NAMES[kind]);
    if (!vs.length || !gd || !fs.existsSync(gd)) continue;
    const r = yield* _verifyRepoGen(gd, kind, vs, T, depth);
    for (const k of r.ok) verified.add(k);
    Object.assign(why, r.why);
  }
  for (const v of votes) if (!verified.has(v.key) && !why[v.key]) why[v.key] = 'missing';
  return { available: true, teams: owners.size, verified, why, contested: [...T.contested].sort(), ...(seedOwners ? { source: 'oci' } : {}) };
}

// the reader calls of _verifiedGen: refs → [refname] sorted | resolve → oid | commit → { message, parents } | file → text; null on a failure
const _gitRead = {
  refs: (gd) => execFileSync('git', ['--git-dir', gd, 'for-each-ref', '--format=%(refname)', 'refs/namespaces/', 'refs/heads/'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 }).split('\n').filter(Boolean).sort(),
  resolve: (gd, ref) => execFileSync('git', ['--git-dir', gd, 'rev-parse', '--verify', '-q', `${ref}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
  commit: (gd, oid) => {
    const raw = execFileSync('git', ['--git-dir', gd, 'cat-file', 'commit', oid], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 << 20 });
    const i = raw.indexOf('\n\n');
    const head = i < 0 ? raw : raw.slice(0, i);
    return { message: i < 0 ? '' : raw.slice(i + 2), parents: head.split('\n').map(l => /^parent ([0-9a-f]{40})$/.exec(l)?.[1]).filter(Boolean) };
  },
  file: (gd, oid, p) => execFileSync('git', ['--git-dir', gd, 'cat-file', 'blob', `${oid}:${p}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 << 20 }),
};
async function _isoRead() {
  const iso = (await import('isomorphic-git')).default;
  const o = (gd) => ({ fs, gitdir: gd });
  return {
    refs: async (gd) => [...(await iso.listRefs({ ...o(gd), filepath: 'refs/namespaces' }).catch(() => [])).map(r => `refs/namespaces/${r}`),
      ...(await iso.listRefs({ ...o(gd), filepath: 'refs/heads' }).catch(() => [])).map(r => `refs/heads/${r}`)].sort(),
    resolve: async (gd, ref) => { const oid = await iso.resolveRef({ ...o(gd), ref }); return (await iso.readCommit({ ...o(gd), oid })).oid; },
    commit: async (gd, oid) => { const { commit: c } = await iso.readCommit({ ...o(gd), oid }); return { message: c.message, parents: c.parent || [] }; },
    file: async (gd, oid, p) => Buffer.from((await iso.readBlob({ ...o(gd), oid, filepath: p })).blob).toString('utf8'),
  };
}
const _call = (rd, [op, ...args]) => { try { return rd[op](...args); } catch { return op === 'refs' ? [] : null; } };

/** Which voted versions are signed by an owner device of their team: { available, teams, verified: Set(key) | null,
 *  why: { <key>: 'missing'|'unsigned'|'foreign' } }. available false = no owners readable (no chaosD6-Profiles). */
export function verifiedVersions({ votes, rids = Object.values(DEFAULT_RIDS), storageDirFor = defaultStorageDir, profilesDir = storageDirFor(PROFILES_RID),
  profilesDelegate = defaultProfilesDelegate(), depth = VERIFY_DEPTH, engine = 'git', seedOwners = null }) {
  const gen = _verifiedGen({ votes: dedupeVotes(votes), rids, storageDirFor, profilesDir, profilesDelegate, depth, seedOwners });
  if (engine !== 'iso') {
    let r = gen.next();
    while (!r.done) r = gen.next(_call(_gitRead, r.value));
    return r.value;
  }
  return (async () => {
    const rd = await _isoRead();
    let r = gen.next();
    while (!r.done) {
      const [op] = r.value;
      let val; try { val = await _call(rd, r.value); } catch { val = op === 'refs' ? [] : null; }
      r = gen.next(val);
    }
    return r.value;
  })();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : ''; };
  const profileFile = opt('--profile-file') || '';
  let pending = false;
  if (!argv.includes('--collect-only')) {
    const st = await publishAll({ profileFile, nid: opt('--nid') || null, radSync: !argv.includes('--no-sync') });
    for (const [rid, r] of Object.entries(st.repos)) console.log(`${rid} ${r.state}${r.error ? ` — ${r.error}` : ''}`);
    pending = Object.values(st.repos).some(r => r.state === 'pending');
  }
  if (ratingsOwnersFrom() === 'oci') { const so = await refreshSeedOwners({ profileFile }); console.log(`team owners from the OCI Profiles copy: ${so.ok ? `${so.teams} team(s)` : `not read (${so.error}), the local storage instead`}`); }
  try { const c = collectAll({ profileFile }); console.log(`collected ${c.votes.length} vote(s) from ${c.repos.length} repo(s), ${c.rejected.length} rejected; ratings ${c.verification.available
    ? `count ${c.verification.verified} signed version(s), not ${JSON.stringify(c.verification.unverified)}` : 'unverified (no chaosD6-Profiles team branches in the local storage)'}`); }
  catch (e) { console.log(`collect failed: ${errText(e)}`); }
  process.exit(pending ? 1 : 0);
}
