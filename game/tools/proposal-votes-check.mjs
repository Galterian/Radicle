// Oracles for game/proposal-votes.mjs (proposal votes on foreign defs, 2026-11-17).
// `node tools/proposal-votes-check.mjs` → "all proposal-votes checks passed". Needs `git` for the publish/collect part.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as V from '../proposal-votes.mjs';
import { generateIdentity, idFromRawPublicKey, rawPublicKeyFromId } from '../profile-auth.mjs';
import * as P from '../proposal-votes-publish.mjs';
import { effectRef, parseEffectRef, effectHash, loadEffectsFrom } from '../effects-repo.mjs';
import { makeFxRef, parseFxRef, compactRef, fxKey } from '../effects-handshake.mjs';

process.env.PV_PUBLISH = '0';                                         // no background publish from the WS tests
const RAD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-rad-'));
process.env.RAD_HOME = RAD_TMP;                                         // localNodeNid() must not read the real node key
delete process.env.CHAOSD6_RADICLE_BRIDGE;
let fails = 0, n = 0;
const ok = (cond, msg) => { n++; if (!cond) { fails++; console.log(`FAIL ${msg}`); } };
const throwsCode = (fn, code, msg) => { try { fn(); ok(false, `${msg}: did not throw`); } catch (e) { ok(e instanceof V.VoteError && e.code === code, `${msg}: ${e.code} ${e.message}`); } };

const SHA = 'a'.repeat(64), SHA2 = 'b'.repeat(64), COMMIT = 'c'.repeat(40);
const ref = { repo: 'chaosD6-Effects', branch: 'players/ana/fire-whip', id: 'effect_fire_whip', sha256: SHA, commit: COMMIT, name: 'Fire Whip', verdict: 'ok' };
const A = 'z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK';
const base = (o = {}) => ({ ...ref, voter: A, value: 3, comment: '', at: '2026-11-17T10:00:00.000Z', ...o });

// ---- targets / keys
ok(V.voteKey(V.normalizeTarget(ref)) === `chaosD6-Effects|players/ana/fire-whip|effect_fire_whip|${SHA}`, 'key uses sha256');
ok(V.normalizeTarget({ ...ref, sha256: undefined }).key.endsWith(`|${COMMIT}`), 'key falls back to commit');
ok(V.normalizeTarget({ id: 'skill_dodge', branch: 'players/ana/quick-dodge', sha256: SHA }).repo === 'chaosD6-Skills', 'default repo per kind (skill)');
ok(V.normalizeTarget({ class_id: 'class_seer', branch: 'players/bo/seer', commit: COMMIT }).kind === 'class', 'class ref via class_id');
throwsCode(() => V.normalizeTarget({ ...ref, branch: 'main' }), 'ref', 'main branch is not foreign');
throwsCode(() => V.normalizeTarget({ ...ref, branch: 'players/ana' }), 'ref', 'players/<who> without slug');
throwsCode(() => V.normalizeTarget({ ...ref, sha256: 'xyz', commit: 'abc1234' }), 'ref', 'no full version');
throwsCode(() => V.normalizeTarget({ ...ref, id: '../etc' }), 'ref', 'id path traversal');
throwsCode(() => V.normalizeTarget({ ...ref, id: 'fire_whip', kind: undefined }), 'ref', 'kind unknown');

// ---- value / comment rules
for (let x = -6; x <= 6; x++) { try { V.validateVote(base({ value: x, comment: x < 0 ? 'too strong' : '' })); ok(true, ''); } catch (e) { ok(false, `value ${x}: ${e.message}`); } }
throwsCode(() => V.validateVote(base({ value: 7 })), 'value', '+7');
throwsCode(() => V.validateVote(base({ value: -7, comment: 'x' })), 'value', '-7');
throwsCode(() => V.validateVote(base({ value: 2.5 })), 'value', 'fraction');
throwsCode(() => V.validateVote(base({ value: '3' })), 'value', 'string value');
throwsCode(() => V.validateVote(base({ value: -1 })), 'comment', 'minus without comment');
throwsCode(() => V.validateVote(base({ value: -1, comment: '   \u0001 ' })), 'comment', 'minus with blank comment');
throwsCode(() => V.validateVote(base({ value: -2, comment: 'x'.repeat(V.COMMENT_MAX + 1) })), 'comment', 'comment too long');
ok(V.validateVote(base({ value: -2, comment: '  dmg x2  ' })).comment === 'dmg x2', 'comment trimmed');
ok(V.validateVote(base({ value: 4, comment: 'fun' })).comment === 'fun', 'positive may comment');
throwsCode(() => V.validateVote(base({ voter: 'bob' })), 'voter', 'bad voter');
throwsCode(() => V.validateVote(base({ at: 'yesterday' })), 'at', 'bad time');
throwsCode(() => V.validateVote(base({ key: 'other' })), 'key', 'wrong key');

// ---- upsert: one per voter per version
let vs = [];
vs = V.upsertVote(vs, base({ value: 2 }));
vs = V.upsertVote(vs, base({ value: 5, at: '2026-11-17T11:00:00.000Z' }));
ok(vs.length === 1 && vs[0].value === 5, 'later vote replaces earlier');
vs = V.upsertVote(vs, base({ value: 1, at: '2026-11-17T09:00:00.000Z' }));
ok(vs.length === 1 && vs[0].value === 5, 'older vote does not replace newer');
vs = V.upsertVote(vs, base({ sha256: SHA2, value: -3, comment: 'nerf shield' }));
ok(vs.length === 2, 'new def version = new vote');
const B = 'peer:12D3KooWabc';
vs = V.upsertVote(vs, base({ voter: B, value: -6, comment: 'breaks the game' }));
vs = V.upsertVote(vs, base({ voter: 'z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH', value: 0 }));
const key = V.normalizeTarget(ref).key;
const agg = V.aggregate(vs, key);
ok(agg.n === 3 && agg.min === -6 && agg.max === 5 && agg.mean === Math.round(((5 - 6 + 0) / 3) * 100) / 100, `aggregate ${JSON.stringify(agg)}`);
ok(agg.negatives.length === 1 && agg.negatives[0].comment === 'breaks the game' && agg.negatives[0].voter === B, 'negatives carry comments');
ok(V.aggregate([], key).n === 0 && V.aggregate([], key).mean === null, 'empty aggregate');
ok(Object.keys(V.aggregateAll(vs)).length === 2, 'aggregateAll per version');
const def = { id: 'effect_fire_whip', element_cost: ['elem_fire'] };
const withC = V.withVoteCollection(def, ref, vs);
ok(withC.proposal_votes.n === 3 && !('proposal_votes' in def), 'collection attached in memory only');

// ---- signatures
const id1 = generateIdentity(), id2 = generateIdentity();
const s1 = V.signVote(id1.privateKeyPem, base({ value: -4, comment: 'too cheap' }));
ok(s1.voter === id1.id && V.verifyVote(s1), 'signed vote verifies');
ok(!V.verifyVote({ ...s1, value: 4 }), 'tampered value fails');
ok(!V.verifyVote({ ...s1, voter: id2.id }), 'other voter fails');
ok(!V.verifyVote(base()), 'unsigned fails');
ok(V.parseVote(V.serializeVote(s1)).value === -4, 'serialize/parse round trip');
ok(!V.serializeVote(s1).includes('"sig"'), 'serialized bytes exclude sig');

// ---- local store + WS glue (temp profile dir)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-'));
const pf = path.join(dir, 'profile.json');
fs.writeFileSync(pf, '{"version":1,"characters":[]}');
const before = fs.readFileSync(pf, 'utf8');
let r = V.pvHandle({ kind: 'proposal_vote', ref, value: -2 }, { profileFile: pf, name: 'Moonblade', dimension: 'Ashfall', door: 'door-1', peerId: '12D3x' });
ok(!r.ok && /comment/.test(r.error) && r.key === key, 'WS: minus without comment refused');
r = V.pvHandle({ kind: 'proposal_vote', ref, value: -2, comment: 'damage too high for 2 elements' }, { profileFile: pf, name: 'Moonblade', dimension: 'Ashfall', door: 'door-1', peerId: '12D3x' });
ok(r.ok && r.mine[key]?.value === -2, `WS: saved ${JSON.stringify(r)}`);
r = V.pvHandle({ kind: 'proposal_vote', ref, value: 4 }, { profileFile: pf, peerId: '12D3x' });
ok(r.ok && r.mine[key]?.value === 4 && Object.keys(r.mine).length === 1, 'WS: re-vote replaces');
r = V.pvHandle({ kind: 'proposal_vote', ref: { ...ref, branch: 'main' }, value: 1 }, { profileFile: pf });
ok(!r.ok, 'WS: built-in refused');
const stored = V.loadVotes(V.votesFile(pf));
ok(stored.length === 1 && V.verifyVote(stored[0]) && stored[0].voter.startsWith('z6Mk'), 'stored vote signed by the profile key');
ok(fs.existsSync(path.join(dir, 'radicle', 'identity.pem')), 'identity in <profile dir>/radicle (shared with profile sync)');
ok(fs.readFileSync(pf, 'utf8') === before, 'profile.json untouched');
ok(V.pvHello({ profileFile: pf }).mine[key].value === 4, 'hello lists my votes');
fs.writeFileSync(V.votesFile(pf), '{"version":1,"votes":{"x":{"value":99}}}');
ok(V.loadVotes(V.votesFile(pf)).length === 0, 'damaged entries dropped');

// ---- git: publish votes/<voter>, collect
let haveGit = true;
try { execFileSync('git', ['--version'], { stdio: 'ignore' }); } catch { haveGit = false; }
if (haveGit) {
  const gd = path.join(dir, 'repo.git');
  execFileSync('git', ['init', '-q', '--bare', gd]);
  const v1 = V.signVote(id1.privateKeyPem, base({ value: -4, comment: 'too cheap' }));
  const v1b = V.signVote(id1.privateKeyPem, base({ sha256: SHA2, value: 6 }));
  const v2 = V.signVote(id2.privateKeyPem, base({ value: 2 }));
  const c1 = V.publishVotesCommit({ gitdir: gd, votes: [v1, v1b, v2, base()], repo: 'chaosD6-Effects', voter: id1.id });
  ok(/^[0-9a-f]{40}$/.test(c1 || ''), 'publish commit');
  ok(V.publishVotesCommit({ gitdir: gd, votes: [v1, v1b], repo: 'chaosD6-Effects', voter: id1.id }) === null, 'publish idempotent');
  V.publishVotesCommit({ gitdir: gd, votes: [v2], repo: 'chaosD6-Effects', voter: id2.id });
  // a forged file on id2's branch claiming id1 + a Radicle-style namespaced ref
  const forged = { ...v1, value: 6, comment: '' };
  const blob = execFileSync('git', ['--git-dir', gd, 'hash-object', '-w', '--stdin'], { input: JSON.stringify(forged), encoding: 'utf8' }).trim();
  const t1 = execFileSync('git', ['--git-dir', gd, 'mktree'], { input: `100644 blob ${blob}\t${V.votePath(forged).split('/')[2]}\n`, encoding: 'utf8' }).trim();
  const t2 = execFileSync('git', ['--git-dir', gd, 'mktree'], { input: `040000 tree ${t1}\t${forged.id}\n`, encoding: 'utf8' }).trim();
  const t3 = execFileSync('git', ['--git-dir', gd, 'mktree'], { input: `040000 tree ${t2}\tvotes\n`, encoding: 'utf8' }).trim();
  const fc = execFileSync('git', ['--git-dir', gd, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit-tree', t3, '-m', 'forged'], { encoding: 'utf8' }).trim();
  execFileSync('git', ['--git-dir', gd, 'update-ref', `refs/namespaces/${id2.id}/refs/heads/votes/${id2.id}`, fc]);
  const col = V.collectVotesFromGit({ gitdir: gd });
  ok(col.votes.length === 3, `collect 3 genuine votes (got ${col.votes.length})`);
  ok(col.rejected.length === 1 && /voter/.test(col.rejected[0].why), `forged vote rejected ${JSON.stringify(col.rejected)}`);
  const a2 = V.aggregate(col.votes, key);
  ok(a2.n === 2 && a2.min === -4 && a2.max === 2 && a2.negatives[0].comment === 'too cheap', `collected aggregate ${JSON.stringify(a2)}`);
  const files = execFileSync('git', ['--git-dir', gd, 'ls-tree', '-r', '--name-only', `refs/heads/votes/${id1.id}`], { encoding: 'utf8' }).trim().split('\n');
  ok(files.length === 2 && files.every(f => /^votes\/effect_fire_whip\/players~ana~fire-whip@[0-9a-f]{64}\.json$/.test(f)), `tree layout ${files}`);
} else console.log('(git not found: publish/collect skipped)');

// ---- HUD module (js/proposal_vote_ui.js) agrees with the peer on keys + the comment rule
const UI = await import('../js/proposal_vote_ui.js');
const ES = await import('../js/effect_source.js');
for (const r0 of [ref, { ...ref, sha256: undefined }, { id: 'skill_dodge', kind: 'skill', branch: 'players/ana/quick-dodge', sha256: SHA2 }, { id: 'class_seer', kind: 'class', branch: 'players/bo/seer', commit: COMMIT }]) {
  const src = ES.normalizeSource(r0);
  ok(UI.pvKey(src) === V.normalizeTarget(src).key, `UI key = peer key for ${r0.id}`);
}
ok(UI.pvKey(ES.normalizeSource({ ...ref, branch: 'main' })) === null && UI.pvKey(null) === null, 'UI: built-in has no key');
ok(UI.commentNeeded(-1, ' ') && !UI.commentNeeded(-1, 'why') && !UI.commentNeeded(0, ''), 'UI comment rule');
ok(UI.VALUE_MIN === V.VALUE_MIN && UI.VALUE_MAX === V.VALUE_MAX && UI.COMMENT_MAX === V.COMMENT_MAX, 'UI limits mirror the peer');
ok(UI.pvSeen({ effect_id: 'effect_fire_whip', source: ref }) === true && UI.pvSeen(ref) === false && UI.pvSeen({ effect_id: 'effect_fireball' }) === false, 'UI pvSeen: once per version, built-ins ignored');


// ==== ruling 1: no vote from the author ===========================================================
const idA = generateIdentity(), idN = generateIdentity();          // idA = Ana's profile key, idN = Ana's node NID
const refNs = { ...ref, ns: idN.id };
ok(V.normalizeTarget(refNs).ns === idN.id && V.normalizeTarget({ ...ref, ns: 'bogus' }).ns === undefined, 'target keeps a valid ns only');
ok(V.normalizeTarget(refNs).key === key, 'ns is not part of the vote key');
ok(/published/.test(V.authorConflict(refNs, { voter: idA.id, nid: idN.id, handles: [] }) || ''), 'author: my node NID owns the namespace');
ok(!!V.authorConflict({ ...ref, ns: idA.id }, { voter: idA.id, handles: [] }), 'author: my profile key owns the namespace');
ok(!!V.authorConflict({ ...ref, branch: 'players/p-larkin/heavy-swing' }, { voter: A, handles: ['P-Larkin'] }), 'author: handle P-Larkin = branch <who> p-larkin');
ok(!!V.authorConflict({ ...ref, branch: 'players/moonguard/x' }, { voter: A, handles: ['Moon Guard', 'MoonGuard'] }), 'author: team name = branch <who>');
ok(!!V.authorConflict({ ...ref, branch: 'players/x1/y', author: 'Ána' }, { voter: A, handles: ['ana'] }), 'author: ref author vs handle (accents folded)');
ok(V.authorConflict(refNs, { voter: A, nid: idA.id, handles: ['Bo', 'Moonblade'] }) === null, 'not the author: other names, other namespace');
throwsCode(() => V.validateVote(base({ ns: idN.id, voter_nid: idN.id })), 'author', 'vote whose voter_nid is the ns');
throwsCode(() => V.validateVote(base({ voter_name: 'ANA' })), 'author', 'vote whose voter_name is the branch <who>');
{
  const d1 = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-a-')), pf1 = path.join(d1, 'profile.json');
  fs.writeFileSync(pf1, JSON.stringify({ version: 1, team_name: 'MoonGuard', characters: [{ name: 'Moonblade' }] }));
  let r1 = V.pvHandle({ kind: 'proposal_vote', ref, value: 5 }, { profileFile: pf1, name: 'Ana' });
  ok(!r1.ok && r1.code === 'author', `WS: author (name) refused ${r1.error}`);
  r1 = V.pvHandle({ kind: 'proposal_vote', ref: { ...ref, branch: 'players/moonguard/fire-whip' }, value: 5 }, { profileFile: pf1, name: 'Moonblade' });
  ok(!r1.ok && r1.code === 'author', 'WS: author (team in profile.json) refused');
  r1 = V.pvHandle({ kind: 'proposal_vote', ref: refNs, value: 5 }, { profileFile: pf1, name: 'Moonblade', nid: idN.id });
  ok(!r1.ok && r1.code === 'author', 'WS: author (node NID = ns) refused');
  r1 = V.pvHandle({ kind: 'proposal_vote', ref: refNs, value: 5 }, { profileFile: pf1, name: 'Moonblade', nid: idA.id });
  ok(r1.ok, 'WS: a non-author votes');
  ok(V.loadVotes(V.votesFile(pf1)).length === 1, 'only the non-author vote stored');
  // node NID from $RAD_HOME/keys/radicle.pub (OpenSSH ed25519)
  const raw = rawPublicKeyFromId(idN.id);
  const sshStr = (b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); };
  fs.mkdirSync(path.join(RAD_TMP, 'keys'), { recursive: true });
  fs.writeFileSync(path.join(RAD_TMP, 'keys', 'radicle.pub'), `ssh-ed25519 ${Buffer.concat([sshStr(Buffer.from('ssh-ed25519')), sshStr(Buffer.from(raw))]).toString('base64')} radicle\n`);
  ok(V.localNodeNid({ radHome: RAD_TMP, fresh: true }) === idN.id && idFromRawPublicKey(raw) === idN.id, 'localNodeNid from radicle.pub');
  ok(V.localNodeNid({ radHome: path.join(RAD_TMP, 'none'), fresh: true }) === null, 'localNodeNid: no key → null');
  fs.rmSync(d1, { recursive: true, force: true });
}
// ref plumbing: ns travels (defs-repo ref/parseRef, handshake makeFxRef/parseFxRef/compactRef) without touching any hash
{
  const def0 = { id: 'effect_fire_whip', name: 'Fire Whip', element_cost: ['elem_fire'] };
  const r0 = effectRef(def0, { branch: 'players/ana/fire-whip', commit: COMMIT }), r1 = effectRef(def0, { branch: 'players/ana/fire-whip', commit: COMMIT, ns: idN.id });
  ok(r0.sha256 === r1.sha256 && r1.sha256 === effectHash(def0) && r1.ns === idN.id && !('ns' in r0), 'defs-repo ref: ns added, sha256 unchanged');
  ok(parseEffectRef({ ...r1 }).ns === idN.id && !('ns' in parseEffectRef({ ...r1, ns: 'nope' })), 'parseRef keeps a valid ns only');
  const f0 = makeFxRef(def0, {}, { branch: 'players/ana/fire-whip', commit: COMMIT }), f1 = makeFxRef(def0, {}, { branch: 'players/ana/fire-whip', commit: COMMIT, ns: idN.id });
  ok(f1.ns === idN.id && f1.sha256 === f0.sha256 && fxKey(f1) === fxKey(f0), 'makeFxRef: ns, same sha256 + fxKey');
  ok(compactRef(f1).ns === idN.id && parseFxRef(compactRef(f1)).ns === idN.id && !('ns' in compactRef(f0)), 'compactRef / parseFxRef carry ns over the wire');
  ok(UI.pvKey(ES.normalizeSource(compactRef(f1))) === UI.pvKey(ES.normalizeSource(compactRef(f0))) && ES.normalizeSource(compactRef(f1)).ns === idN.id, 'HUD source keeps ns, same key');
  let haveGit2 = true; try { execFileSync('git', ['--version'], { stdio: 'ignore' }); } catch { haveGit2 = false; }
  if (haveGit2) {
    const gd = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-ns-')) + '/s.git';
    execFileSync('git', ['init', '-q', '--bare', gd]);
    const b = execFileSync('git', ['--git-dir', gd, 'hash-object', '-w', '--stdin'], { input: JSON.stringify(def0), encoding: 'utf8' }).trim();
    const t1 = execFileSync('git', ['--git-dir', gd, 'mktree'], { input: `100644 blob ${b}\teffect_fire_whip.json\n`, encoding: 'utf8' }).trim();
    const t2 = execFileSync('git', ['--git-dir', gd, 'mktree'], { input: `040000 tree ${t1}\teffects\n`, encoding: 'utf8' }).trim();
    const c = execFileSync('git', ['--git-dir', gd, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit-tree', t2, '-m', 'def'], { encoding: 'utf8' }).trim();
    execFileSync('git', ['--git-dir', gd, 'update-ref', `refs/namespaces/${idN.id}/refs/heads/players/ana/fire-whip`, c]);
    const L = await loadEffectsFrom({ gitdir: gd, commit: `refs/namespaces/${idN.id}/refs/heads/players/ana/fire-whip`, engine: 'git' });
    const lr = L.refs.effect_fire_whip;
    ok(lr && lr.ns === idN.id && lr.branch === 'players/ana/fire-whip' && lr.commit === c && lr.sha256 === effectHash(def0), `loadFrom: ns + branch from a Radicle storage ref ${JSON.stringify(lr)}`);
    // collector: the def branch lives in idN's namespace → votes from that namespace / by that NID are author votes
    const vAuthor = V.signVote(idA.privateKeyPem, base({ value: 6, voter_nid: idA.id }));          // signed by idA, pushed from namespace idN
    const vOther = V.signVote(id2.privateKeyPem, base({ value: -2, comment: 'too strong' }));
    V.publishVotesCommit({ gitdir: gd, votes: [vAuthor], voter: idA.id });
    V.publishVotesCommit({ gitdir: gd, votes: [vOther], voter: id2.id });
    for (const [vid, nsId] of [[idA.id, idN.id], [id2.id, id1.id]]) {
      const tip = execFileSync('git', ['--git-dir', gd, 'rev-parse', `refs/heads/votes/${vid}`], { encoding: 'utf8' }).trim();
      execFileSync('git', ['--git-dir', gd, 'update-ref', `refs/namespaces/${nsId}/refs/heads/votes/${vid}`, tip]);
      execFileSync('git', ['--git-dir', gd, 'update-ref', '-d', `refs/heads/votes/${vid}`]);
    }
    const col2 = V.collectVotesFromGit({ gitdir: gd });
    ok(col2.votes.length === 1 && col2.votes[0].voter === id2.id, `collector keeps the non-author vote (${col2.votes.length})`);
    ok(col2.rejected.length === 1 && /author vote/.test(col2.rejected[0].why), `collector drops the author's vote ${JSON.stringify(col2.rejected)}`);
    const col3 = V.collectVotesFromGit({ gitdir: gd, authors: { 'players/ana/fire-whip': [id1.id] } });
    ok(col3.votes.length === 0 && col3.rejected.length === 2, 'collector: authors map (handshake ns) drops the namespace id1 vote too');
    fs.rmSync(path.dirname(gd), { recursive: true, force: true });
  }
}
ok(UI.pvIsMine(ES.normalizeSource(refNs), { voter: A, nid: idN.id, handles: [] }) && UI.pvIsMine(ES.normalizeSource({ ...ref, branch: 'players/p-larkin/x' }), { voter: A, handles: ['P-Larkin'] })
  && !UI.pvIsMine(ES.normalizeSource(refNs), { voter: A, nid: idA.id, handles: ['Bo'] }), 'HUD pvIsMine mirrors authorConflict');
ok(UI.handleSlug('Ána Ström') === V.handleSlug('Ána Ström') && V.handleSlug('Ána Ström') === 'ana-strom', 'handleSlug HUD = peer');

// ==== ruling 2: the first-time popup queue (state only; the DOM part needs a browser) =================
{
  const r2 = { ...ref, branch: 'players/zed/fire-whip-2', sha256: 'd'.repeat(64) };
  const r3 = { ...ref, branch: 'players/zed/fire-whip-2', sha256: 'e'.repeat(64) };
  const mineCard = { ...ref, branch: 'players/moonblade/own', sha256: 'f'.repeat(64) };
  const k2 = UI.pvKey(ES.normalizeSource(r2)), k3 = UI.pvKey(ES.normalizeSource(r3)), kOwn = UI.pvKey(ES.normalizeSource(mineCard));
  UI.pvSeen(r2); UI.pvSeen(r3); UI.pvSeen(mineCard);
  UI.pvOnMessage({ kind: 'proposal_votes', mine: { [key]: { value: 4, at: '2026-11-17T10:00:00.000Z', pub: 'saved' } }, me: { voter: A, handles: ['Moonblade'] }, collections: {} });
  let q = UI.pvPopupCandidates();
  ok(!q.includes(key) && q[0] === k2 && q[1] === k3 && !q.includes(kOwn), `popup: queued in order, voted + own cards skipped ${q.length}`);
  UI.pvPopupDismiss(k2);
  q = UI.pvPopupCandidates();
  ok(!q.includes(k2) && q[0] === k3, '"Later" dismisses that card for the session');
  ok(UI.pvSeen(r2) === false && !UI.pvPopupCandidates().includes(k2), 'popup not shown again for the same version');
  UI.pvOnMessage({ kind: 'proposal_vote_saved', ok: true, key: k3, mine: { [key]: { value: 4, at: 'x' }, [k3]: { value: 1, at: 'y', pub: 'saved' } } });
  ok(UI.pvPopupCandidates().length === 0, 'a vote closes it for good');
  const r4 = { ...r3, sha256: '9'.repeat(64) };
  UI.pvSeen(r4);
  ok(UI.pvPopupCandidates()[0] === UI.pvKey(ES.normalizeSource(r4)), 'a NEW version of a voted card asks again (ruling 5)');
  UI.pvOnMessage({ kind: 'proposal_vote_saved', ok: false, key: UI.pvKey(ES.normalizeSource(r4)), code: 'author', error: 'own' });
  ok(UI.pvPopupCandidates().length === 0, 'peer says "author" → hidden');
}

// ==== ruling 3: automatic publish, OCI seed only, saved / published / pending ============================
{
  const d3 = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-pub-')), pf3 = path.join(d3, 'profile.json');
  fs.writeFileSync(pf3, '{"version":1,"characters":[]}');
  V.recordVote({ ref: { ...ref, branch: 'players/zed/fire-whip' }, value: 2, profileFile: pf3, name: 'Moonblade', now: new Date('2026-11-17T12:00:00Z') });
  V.recordVote({ ref: { id: 'skill_dodge', kind: 'skill', branch: 'players/zed/quick-dodge', sha256: SHA2 }, value: -1, comment: 'too swingy', profileFile: pf3, name: 'Moonblade', now: new Date('2026-11-17T12:01:00Z') });
  const st0 = V.myVotesForUI(V.loadVotes(V.votesFile(pf3)), V.loadPublishStatus(V.publishFile(pf3)));
  ok(Object.values(st0).every(x => x.pub === 'saved'), 'fresh votes: saved');
  ok(V.publishStateOf({ voter: 'peer:x', at: 'z' }, null) === 'saved', 'unsigned (no profile key) = saved, local only');
  ok(V.schedulePublish({ profileFile: pf3 }) === 'off' && !V.publishScheduler.pending, 'PV_PUBLISH=0 → no publish');
  if (haveGit) {
    const remotes = path.join(d3, 'remotes'); fs.mkdirSync(remotes);
    const urlFor = (rid) => { const g = path.join(remotes, `${rid.replace(/^rad:/, '')}.git`); if (!fs.existsSync(g)) execFileSync('git', ['init', '-q', '--bare', g]); return g; };
    let st = await P.publishAll({ profileFile: pf3, via: 'git', remoteUrlFor: () => path.join(d3, 'no-such-remote.git'), radSync: false, now: () => new Date('2026-11-17T12:05:00Z') });
    const rids = Object.keys(st.repos);
    ok(rids.length === 2 && rids.every(r => st.repos[r].state === 'pending' && /push/.test(st.repos[r].error)), `push failure → pending ${JSON.stringify(st.repos)}`);
    let ui = V.myVotesForUI(V.loadVotes(V.votesFile(pf3)), V.loadPublishStatus(V.publishFile(pf3)));
    ok(Object.values(ui).every(x => x.pub === 'pending' && x.pub_error) && V.loadVotes(V.votesFile(pf3)).length === 2, 'votes kept locally, HUD shows pending + why');
    st = await P.publishAll({ profileFile: pf3, via: 'git', remoteUrlFor: urlFor, radSync: false, now: () => new Date('2026-11-17T12:10:00Z') });
    ok(Object.values(st.repos).every(r => r.state === 'published' && r.tries === 0), 'retry succeeds → published');
    ui = V.myVotesForUI(V.loadVotes(V.votesFile(pf3)), V.loadPublishStatus(V.publishFile(pf3)));
    ok(Object.values(ui).every(x => x.pub === 'published'), 'HUD shows published');
    const me3 = V.voterIdentity(pf3, '', { create: false }).id;
    const fx = path.join(remotes, `${V.DEFAULT_RIDS.effect.replace(/^rad:/, '')}.git`);
    const files3 = execFileSync('git', ['--git-dir', fx, 'ls-tree', '-r', '--name-only', `refs/heads/votes/${me3}`], { encoding: 'utf8' }).trim().split('\n');
    ok(files3.length === 1 && files3[0].startsWith('votes/effect_fire_whip/players~zed~fire-whip@'), `pushed votes/<voter> to the effects repo only ${files3}`);
    V.recordVote({ ref: { ...ref, branch: 'players/zed/fire-whip' }, value: 5, profileFile: pf3, name: 'Moonblade', now: new Date('2026-11-17T12:20:00Z') });
    ui = V.myVotesForUI(V.loadVotes(V.votesFile(pf3)), V.loadPublishStatus(V.publishFile(pf3)));
    ok(Object.values(ui).filter(x => x.pub === 'saved').length === 1, 'a changed vote is "saved" again until the next publish');
  }
  // phone: bridge path
  let st = await P.publishAll({ profileFile: pf3, via: 'bridge', bridgeFile: path.join(d3, 'none.json') });
  ok(Object.values(st.repos).some(r => r.state === 'pending' && /bridge/.test(r.error)), 'phone without a running node → pending');
  const bf = path.join(d3, 'bridge.json');
  fs.writeFileSync(bf, JSON.stringify({ port: 1, token: 't', nid: idN.id, features: ['publish'] }));
  st = await P.publishAll({ profileFile: pf3, via: 'bridge', bridgeFile: bf });
  ok(Object.values(st.repos).some(r => r.state === 'pending' && /"votes" feature/.test(r.error)), 'phone bridge without "votes" → pending, says why');
  fs.writeFileSync(bf, JSON.stringify({ port: 1, token: 't', nid: idN.id, features: ['publish', 'votes'] }));
  const bodies = [];
  const fakeFetch = async (url, o) => { bodies.push({ url, body: JSON.parse(o.body), token: o.headers['x-bridge-token'] }); return { status: 200, json: async () => ({ ok: true, oid: 'a'.repeat(40) }) }; };
  st = await P.publishAll({ profileFile: pf3, via: 'bridge', bridgeFile: bf, fetchImpl: fakeFetch });
  ok(Object.values(st.repos).every(r => r.state === 'published') && Object.values(st.repos).some(r => r.via === 'bridge'), 'phone bridge publish → published');
  ok(bodies.length >= 1 && bodies.every(b => b.url === 'http://127.0.0.1:1/publish' && b.token === 't' && b.body.seed === V.OCI_SEED_NID && /^refs\/heads\/votes\/z6Mk/.test(b.body.ref)
    && b.body.mode === 'snapshot' && Object.keys(b.body.files).every(p => p.startsWith('votes/'))), 'bridge body: votes/<voter> snapshot, OCI seed only');
  const src = fs.readFileSync(new URL('../proposal-votes-publish.mjs', import.meta.url), 'utf8');
  const syncs = src.match(/run\('rad', \['sync'[^\n]*/g) || [];
  ok(syncs.length === 1 && syncs[0].includes("'--seed', OCI_SEED_NID") && syncs[0].includes("'--announce'"), 'the only rad sync announces to the OCI seed');
  ok(V.OCI_SEED_NID === 'z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT' || !!process.env.CHAOSD6_OCI_SEED_NID, 'OCI seed NID default');

  // ==== ruling 4: review flag only with n ≥ 10 and mean ≤ −3; validator verdict otherwise untouched ===============
  const many = (n, val) => Array.from({ length: n }, (_, i) => base({ voter: `peer:v${i}`, value: val, comment: 'weak' }));
  ok(!V.aggregate(many(9, -6), key).review, '9 votes at −6: no effect');
  ok(V.aggregate(many(10, -3), key).review, '10 votes at −3: review');
  ok(!V.aggregate([...many(9, -3), base({ voter: 'peer:v9', value: -2, comment: 'meh' })], key).review, '10 votes, mean −2.9: no review');
  ok(!V.aggregate(many(30, 6), key).review, 'positive collection: no review');
  const vq = V.verdictWithVotes({ verdict: 'nerf', reasons: ['+12 %'] }, V.aggregate(many(9, -6), key));
  ok(vq.verdict === 'nerf' && vq.reasons[0] === '+12 %' && vq.review === false && vq.votes.n === 9, 'validator verdict untouched below 10 votes');
  ok(V.verdictWithVotes('ok', V.aggregate(many(10, -4), key)).review === true && V.verdictWithVotes('ok', V.aggregate(many(10, -4), key)).verdict === 'ok', 'review added, verdict ok kept');
  V.saveCollections(many(12, -5), V.collectedFile(pf3));
  const wrapped = V.validatorWithVotes(() => ({ verdict: 'ok', reasons: [] }), { profileFile: pf3 });
  ok(wrapped({}, ref).review === true && wrapped({}, { ...ref, sha256: SHA2 }).review === false, 'validatorWithVotes: review for that version only');
  ok(V.collectionsForUI(pf3)[key]?.review === true && V.collectionOf(ref, pf3).n === 12, 'collections for the HUD');
  fs.writeFileSync(V.collectedFile(pf3), JSON.stringify({ version: 1, collections: { [key]: { n: 3, mean: -6, review: true } } }));
  ok(V.collectionOf(ref, pf3).review === false, 'a cached review flag is re-derived (n 3 → no review)');
  ok(UI.reviewFlag({ n: 10, mean: -3 }) && !UI.reviewFlag({ n: 9, mean: -6 }) && UI.REVIEW_MIN_VOTES === V.REVIEW_MIN_VOTES && UI.REVIEW_MEAN_MAX === V.REVIEW_MEAN_MAX, 'HUD review rule mirrors the peer');
  if (haveGit) {
    const sd = path.join(d3, 'storage.git'); execFileSync('git', ['init', '-q', '--bare', sd]);
    const vs3 = Array.from({ length: 10 }, () => V.signVote(generateIdentity().privateKeyPem, base({ value: -4, comment: 'broken' })));
    for (const v of vs3) V.publishVotesCommit({ gitdir: sd, votes: [v], voter: v.voter });
    const c = P.collectAll({ profileFile: pf3, rids: [V.DEFAULT_RIDS.effect], storageDirFor: () => sd });
    ok(c.votes.filter(v => v.key === key).length === 10 && V.collectionOf(ref, pf3).review === true, 'collectAll: 10 votes from storage → review');
  }
  fs.rmSync(d3, { recursive: true, force: true });
}

// ==== ruling 5: votes do not carry over to a new version ======================================================
{
  const vOld = Array.from({ length: 12 }, (_, i) => base({ voter: `peer:o${i}`, value: -6, comment: 'bad' }));
  const keyNew = V.normalizeTarget({ ...ref, sha256: SHA2 }).key;
  ok(keyNew !== key && V.aggregate(vOld, keyNew).n === 0 && !V.aggregate(vOld, keyNew).review, 'new version starts with an empty collection');
  ok(V.aggregate(vOld, key).review, '…while the old version keeps its review');
  const both = V.upsertVote(V.upsertVote([], base({ value: -2, comment: 'x' })), base({ sha256: SHA2, value: 3 }));
  ok(both.length === 2 && V.aggregate(both, keyNew).n === 1 && V.aggregate(both, keyNew).mean === 3, 'a voter votes again on the new version, old vote stays on the old key');
  ok(V.withVoteCollection({ id: 'effect_fire_whip' }, { ...ref, sha256: SHA2 }, vOld).proposal_votes.n === 0, 'withVoteCollection of the new version ignores old votes');
  ok(V.normalizeTarget({ ...ref, sha256: undefined, commit: 'd'.repeat(40) }).key !== V.normalizeTarget({ ...ref, sha256: undefined }).key, 'commit-only refs: new commit = new key');
}

// ==== rulings 6–8 (2026-11-28): tags, needs rework, publishable ===============================================
{
  // tags: normalisation, unknown dropped, every kind
  ok(JSON.stringify(V.normalizeTags([' Weak ', 'OVERPOWERED', 'weak', 'nonsense', '', null, 'fun'])) === '["fun","overpowered","weak"]', 'normalizeTags: trim, lower, dedupe, sort, unknown dropped');
  ok(V.normalizeTags('weak').length === 0 && V.normalizeTags(undefined).length === 0, 'normalizeTags: non-array → []');
  ok(V.TAGS.every(t => typeof V.TAG_LABELS[t] === 'string') && Object.keys(V.TAG_LABELS).length === V.TAGS.length, 'every tag has a label');
  const tv = V.validateVote(base({ value: -2, comment: 'too strong', tags: ['overpowered', 'bogus', 'Too_Simple'] }));
  ok(JSON.stringify(tv.tags) === '["overpowered","too_simple"]', `validateVote keeps known tags only ${JSON.stringify(tv.tags)}`);
  ok(!('tags' in V.validateVote(base({ tags: ['bogus'] }))) && !('tags' in V.validateVote(base())), 'no (known) tags → no tags field');
  for (const r0 of [{ id: 'skill_dodge', branch: 'players/zed/quick-dodge', sha256: SHA2 }, { id: 'class_seer', branch: 'players/zed/seer', commit: COMMIT }, { id: 'npc_old_miller', branch: 'players/zed/miller', commit: COMMIT }])
    ok(V.validateVote({ ...r0, voter: A, value: 1, comment: '', at: '2026-11-28T10:00:00.000Z', tags: ['fun'] }).tags?.[0] === 'fun', `tags on a ${r0.id.split('_')[0]} vote`);
  // tags are signed: round trip + tamper
  const ts = V.signVote(id1.privateKeyPem, base({ value: 2, tags: ['weak', 'fun'] }));
  ok(V.verifyVote(ts) && JSON.stringify(V.parseVote(V.serializeVote(ts)).tags) === '["fun","weak"]', 'tags survive sign → serialize → parse, signature verifies');
  ok(V.serializeVote(ts).includes('"tags":["fun","weak"]'), 'tags are in the signed bytes');
  ok(!V.verifyVote({ ...ts, tags: ['weak'] }) && !V.verifyVote({ ...ts, tags: ['weak', 'fun', 'buggy'] }), 'tampered tags fail the signature');
  ok(V.verifyVote({ ...ts, tags: ['WEAK', 'fun', 'bogus'] }), 'tags are normalised before verifying (order / case / unknown)');
  // aggregate tag counts
  const tagged = [base({ voter: 'peer:t0', value: -2, comment: 'x', tags: ['overpowered', 'too_simple'] }), base({ voter: 'peer:t1', value: -1, comment: 'x', tags: ['overpowered'] }),
    base({ voter: 'peer:t2', value: 3, tags: ['fun', 'overpowered'] }), base({ voter: 'peer:t3', value: 0 })];
  const ta = V.aggregate(tagged, key);
  ok(JSON.stringify(ta.tags) === JSON.stringify({ overpowered: 3, too_simple: 1, fun: 1 }) || (ta.tags.overpowered === 3 && ta.tags.too_simple === 1 && ta.tags.fun === 1 && Object.keys(ta.tags).length === 3), `aggregate tag counts ${JSON.stringify(ta.tags)}`);
  ok(ta.positive === 1 && JSON.stringify(V.aggregate([], key).tags) === '{}', 'aggregate positive count + empty tags');
  // WS: tags saved + shown back as mine
  const d6 = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-tags-')), pf6 = path.join(d6, 'profile.json');
  fs.writeFileSync(pf6, '{"version":1,"characters":[]}');
  const r6 = V.pvHandle({ kind: 'proposal_vote', ref, value: -3, comment: 'too strong', tags: ['overpowered', 'xyz'] }, { profileFile: pf6, peerId: 'p6' });
  ok(r6.ok && JSON.stringify(r6.mine[key]?.tags) === '["overpowered"]', `WS: tags saved ${JSON.stringify(r6.mine?.[key])}`);
  const h6 = V.pvHello({ profileFile: pf6 });
  ok(JSON.stringify(h6.mine[key].tags) === '["overpowered"]' && h6.tags.length === V.TAGS.length && h6.tags.every(t => t.label === V.TAG_LABELS[t.id]), 'hello: my tags + the tag list with labels');
  ok(h6.limits.publish_min_votes === V.PUBLISH_MIN_VOTES && h6.limits.publish_positive_share === V.PUBLISH_POSITIVE_SHARE, 'hello: publish limits');
  fs.rmSync(d6, { recursive: true, force: true });

  // publishable: n ≥ 10 and > 60 % positive; never while it needs rework
  const mix = (pos, rest, restVal = 0) => [...Array.from({ length: pos }, (_, i) => base({ voter: `peer:p${i}`, value: 4 })),
    ...Array.from({ length: rest }, (_, i) => base({ voter: `peer:r${i}`, value: restVal, comment: restVal < 0 ? 'meh' : '' }))];
  ok(!V.aggregate(mix(9, 0), key).publishable, '9 votes, all positive: not publishable');
  ok(V.aggregate(mix(7, 3), key).publishable, '10 votes, 7 positive: publishable');
  ok(!V.aggregate(mix(6, 4), key).publishable, '10 votes, 6 positive (exactly 60 %): not publishable');
  ok(!V.aggregate(mix(6, 4, -1), key).publishable && !V.aggregate(mix(0, 10, 0), key).publishable, '0 is not positive');
  ok(V.publishableFlag({ n: 10, mean: 2, positive: 7 }) && !V.publishableFlag({ n: 10, mean: -3, positive: 7 }), 'review (needs rework) blocks publishable');
  const rw = V.aggregate(mix(7, 3, -6), key);   // 7×+4, 3×−6 → mean +1: publishable, no rework
  ok(rw.publishable && !rw.review, `7×+4 3×−6: publishable ${JSON.stringify({ n: rw.n, mean: rw.mean })}`);
  ok(!V.publishableFlag(null) && !V.publishableFlag({ n: 10, mean: 1 }), 'publishable needs a positive count');
  // needsRework = review
  ok(V.needsRework({ n: 10, mean: -3 }) && !V.needsRework({ n: 9, mean: -6 }) && !V.needsRework({ n: 10, mean: -2.9 }), 'needsRework: n ≥ 10 and mean ≤ −3');
  ok(V.needsRework === V.reviewFlag, 'needsRework is the review flag');
  const vw = V.verdictWithVotes('ok', V.aggregate(mix(8, 2), key));
  ok(vw.publishable === true && vw.review === false && vw.verdict === 'ok', 'verdictWithVotes carries publishable');
  // collections for the HUD (+ cached flags re-derived)
  const d7 = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-col-')), pf7 = path.join(d7, 'profile.json');
  V.saveCollections([...mix(8, 2), ...tagged.map(v => ({ ...v, voter: v.voter + 'x' }))].map((v, i) => ({ ...v, tags: i < 3 ? ['fun'] : v.tags })), V.collectedFile(pf7));
  const ui7 = V.collectionsForUI(pf7)[key];
  ok(ui7 && ui7.n === 14 && ui7.positive === 9 && ui7.publishable === true && ui7.tags.fun >= 3 && ui7.tags.overpowered === 3, `collectionsForUI: n, positive, publishable, tags ${JSON.stringify(ui7)}`);
  fs.writeFileSync(V.collectedFile(pf7), JSON.stringify({ version: 1, collections: { [key]: { n: 4, mean: 5, positive: 4, publishable: true } } }));
  ok(V.collectionOf(ref, pf7).publishable === false && V.collectionsForUI(pf7)[key].publishable === false, 'a cached publishable flag is re-derived (n 4 → no)');
  fs.rmSync(d7, { recursive: true, force: true });

  // HUD mirrors
  ok(JSON.stringify(UI.TAGS) === JSON.stringify(V.TAGS) && JSON.stringify(UI.TAG_LABELS) === JSON.stringify(V.TAG_LABELS), 'HUD tag list mirrors the peer');
  ok(UI.PUBLISH_MIN_VOTES === V.PUBLISH_MIN_VOTES && UI.PUBLISH_POSITIVE_SHARE === V.PUBLISH_POSITIVE_SHARE, 'HUD publish limits mirror the peer');
  for (const c of [{ n: 9, mean: 3, positive: 9 }, { n: 10, mean: 2, positive: 7 }, { n: 10, mean: 1, positive: 6 }, { n: 10, mean: -3, positive: 7 }, { n: 12, mean: -4, positive: 0 }, null])
    ok(UI.publishableFlag(c) === V.publishableFlag(c) && UI.needsRework(c) === V.needsRework(c), `HUD flags = peer flags for ${JSON.stringify(c)}`);
  ok(JSON.stringify(UI.normalizeTags([' Weak', 'bogus', 'fun', 'weak'])) === JSON.stringify(V.normalizeTags([' Weak', 'bogus', 'fun', 'weak'])), 'HUD normalizeTags = peer');
  ok(JSON.stringify(UI.topTags({ weak: 2, fun: 5, overpowered: 2, buggy: 1 })) === '[["fun",5],["overpowered",2],["weak",2]]', 'HUD topTags: top 3 by count, ties in tag order');
  ok(/needs rework/.test(UI.REWORK_TEXT) && /not playable/.test(UI.REWORK_TEXT) && /publishable/.test(UI.PUBLISHABLE_TEXT), 'HUD flag texts');
  ok(/NEEDS REWORK/.test(ES.sourceTitle({ ...ES.normalizeSource(ref), review: true })) && /not playable/.test(ES.sourceTitle({ ...ES.normalizeSource(ref), review: true })), 'source tooltip says needs rework / not playable');
  ok(!/still playable/.test(fs.readFileSync(new URL('../js/effect_source.js', import.meta.url), 'utf8')), 'no "still playable" left in effect_source.js');
}

// ==== phone collection (2026-11-28): engine 'iso' (isomorphic-git, no git binary) = the git CLI path ==================
if (haveGit) {
  let iso = null; try { iso = (await import('isomorphic-git')).default; } catch {}
  ok(!!iso, 'isomorphic-git is installed (the phone collects with it)');
  const sd = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-iso-')), gd = path.join(sd, 'storage.git');
  execFileSync('git', ['init', '-q', '--bare', gd]);
  const g = (args, input) => execFileSync('git', ['--git-dir', gd, '-c', 'user.name=x', '-c', 'user.email=x@x', ...args], { input, encoding: 'utf8' }).trim();
  const vA = generateIdentity(), vB = generateIdentity(), vC = generateIdentity(), auth = generateIdentity();
  const tagsOf = (i) => [['fun'], ['weak', 'buggy'], [], ['creative']][i % 4];
  const mk = (idn, o) => V.signVote(idn.privateKeyPem, base({ tags: tagsOf(o.value + 6), ...o }));
  const vAs = [mk(vA, { value: 5 }), mk(vA, { sha256: SHA2, value: -2, comment: 'too cheap' }), mk(vA, { id: 'effect_frost', branch: 'players/bo/frost', value: 3 })];
  const vBs = [mk(vB, { value: -6, comment: 'breaks the game' })];
  const vCs = [mk(vC, { value: 1 })];
  const vAuth = [mk(auth, { value: 6 })];                                  // the author's own vote: dropped
  // Radicle storage layout: each voter's branch in its own namespace (publishVotesCommit on refs/heads, then moved)
  const place = (idn, list) => {
    const c = V.publishVotesCommit({ gitdir: gd, votes: list, voter: idn.id });
    g(['update-ref', `refs/namespaces/${idn.id}/refs/heads/votes/${idn.id}`, c]); g(['update-ref', '-d', `refs/heads/votes/${idn.id}`]);
  };
  place(vA, vAs); place(vB, vBs); place(auth, vAuth);
  // vC: a working-clone style remote ref; the author owns players/ana/fire-whip in its namespace
  const cC = V.publishVotesCommit({ gitdir: gd, votes: vCs, voter: vC.id });
  g(['update-ref', `refs/remotes/rad/votes/${vC.id}`, cC]); g(['update-ref', '-d', `refs/heads/votes/${vC.id}`]);
  const dblob = g(['hash-object', '-w', '--stdin'], '{"id":"effect_fire_whip"}');
  const dtree = g(['mktree'], `040000 tree ${g(['mktree'], `100644 blob ${dblob}\teffect_fire_whip.json\n`)}\teffects\n`);
  g(['update-ref', `refs/namespaces/${auth.id}/refs/heads/players/ana/fire-whip`, g(['commit-tree', dtree, '-m', 'def'])]);
  // a junk votes/<vC> branch in vB's namespace: a forged file (vA's vote), a garbage file, a mis-named file (vC's own vote), a non-votes file
  const forged = { ...vAs[0], value: 6 };
  const leaf = [[V.votePath(forged).split('/')[2], JSON.stringify(forged)], ['wrong-name.json', JSON.stringify(vCs[0])], ['zz-garbage.json', 'not json {']]
    .sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([n, t]) => `100644 blob ${g(['hash-object', '-w', '--stdin'], t)}\t${n}`).join('\n') + '\n';
  const idDir = g(['mktree'], `040000 tree ${g(['mktree'], leaf)}\teffect_fire_whip\n`);
  const root = g(['mktree'], `100644 blob ${dblob}\tREADME\n040000 tree ${idDir}\tvotes\n`);
  g(['update-ref', `refs/namespaces/${vB.id}/refs/heads/votes/${vC.id}`, g(['commit-tree', root, '-m', 'junk'])]);
  const show = (c) => JSON.stringify({ votes: c.votes.map(v => `${v.voter.slice(0, 10)}:${v.id}:${v.value}`), rejected: c.rejected });
  for (const packed of [false, true]) {
    if (packed) g(['pack-refs', '--all']);   // the phone's storage may hold packed refs: iso reads both
    const cg = V.collectVotesFromGit({ gitdir: gd });
    const pi = V.collectVotesFromGit({ gitdir: gd, engine: 'iso' });
    ok(pi && typeof pi.then === 'function', `iso engine returns a Promise${packed ? ' (packed refs)' : ''}`);
    const ci = await pi;
    ok(JSON.stringify(ci) === JSON.stringify(cg), `iso = git collection${packed ? ' (packed refs)' : ''}\n git ${show(cg)}\n iso ${show(ci)}`);
    ok(cg.votes.length === 5 && cg.votes.every(v => v.voter !== auth.id), `git: 5 genuine votes, author dropped (got ${show(cg)})`);
    ok(cg.rejected.some(r => /author vote/.test(r.why)) && cg.rejected.some(r => /^voter .* on /.test(r.why)) && cg.rejected.some(r => /file name/.test(r.why)) && cg.rejected.some(r => r.path.endsWith('zz-garbage.json')),
      `rejections: author, forged voter, file name, garbage ${JSON.stringify(cg.rejected.map(r => r.why))}`);
    const ca = V.collectVotesFromGit({ gitdir: gd, authors: { 'players/bo/frost': [vA.id] } });
    const cia = await V.collectVotesFromGit({ gitdir: gd, authors: { 'players/bo/frost': [vA.id] }, engine: 'iso' });
    ok(JSON.stringify(ca) === JSON.stringify(cia) && ca.votes.length === 4, `authors map: iso = git (${ca.votes.length})`);
  }
  // collectAll: the phone's collected file = the desktop's (a profile with one local vote; storage via phoneStorageDir)
  const pd = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-isop-')), ppf = path.join(pd, 'profile.json');
  fs.writeFileSync(ppf, '{"version":1,"characters":[]}');
  ok(V.pvHandle({ kind: 'proposal_vote', ref: { ...ref, id: 'effect_frost', branch: 'players/bo/frost' }, value: -1, comment: 'meh', tags: ['weak'] }, { profileFile: ppf }).ok, 'local vote for the collectAll comparison');
  const rid = V.DEFAULT_RIDS.effect, bare = rid.replace(/^rad:/, '');
  const bridge = path.join(pd, 'rad', 'bridge.json');
  fs.mkdirSync(path.join(pd, 'rad', 'storage'), { recursive: true });
  fs.cpSync(gd, path.join(pd, 'rad', 'storage', bare), { recursive: true });
  ok(P.phoneStorageDir(rid, bridge) === path.join(pd, 'rad', 'storage', bare), 'phoneStorageDir = <dirname bridge.json>/storage/<rid>');
  const at = new Date('2026-11-28T12:00:00.000Z');
  const sdf = (r) => P.phoneStorageDir(r, bridge);
  const cgA = P.collectAll({ profileFile: ppf, rids: [rid], storageDirFor: sdf, now: at });
  const fileGit = fs.readFileSync(V.collectedFile(ppf), 'utf8');
  fs.rmSync(V.collectedFile(ppf));
  const ciA = await P.collectAll({ profileFile: ppf, rids: [rid], storageDirFor: sdf, now: at, engine: 'iso' });
  const fileIso = fs.readFileSync(V.collectedFile(ppf), 'utf8');
  ok(fileIso === fileGit, 'collectAll engine iso writes the same proposal_votes.collected.json as git');
  ok(JSON.stringify(ciA) === JSON.stringify(cgA) && cgA.votes.length === 6 && cgA.repos.length === 1, `collectAll iso = git (${cgA.votes.length} votes)`);
  ok(V.collectionsForUI(ppf)[key]?.n === 3, `collections for the phone HUD from the iso run ${JSON.stringify(V.collectionsForUI(ppf)[key])}`);
  ok(P.collectAll({ profileFile: ppf, rids: [rid], storageDirFor: () => path.join(pd, 'nope') }).repos.length === 0, 'no storage → nothing collected (git)');
  ok((await P.collectAll({ profileFile: ppf, rids: [rid], storageDirFor: () => path.join(pd, 'nope'), engine: 'iso' })).repos.length === 0, 'no storage → nothing collected (iso)');
  fs.rmSync(pd, { recursive: true, force: true });
  fs.rmSync(sd, { recursive: true, force: true });
}

// ==== author rating (ruling 9, user 2026-11-28): per team slug of the proposal branch, over every vote on every version
// of every proposal of that team (all kinds); a Bayesian mean (10 prior votes at 0) shown 0..100 ======================
{
  const rv = (o, i, val) => base({ voter: `peer:r${o.tag || ''}${i}`, value: val, comment: val < 0 ? 'too strong' : '', ...o, tag: undefined });
  const votesN = (n, val, o = {}) => Array.from({ length: n }, (_, i) => rv(o, i, val));
  ok(V.ratingScore(0, 0) === 50 && V.unratedAuthor('zed').score === 50 && V.unratedAuthor('zed').n === 0, 'no votes → 50');
  ok(V.ratingScore(10, 60) === 75, `10 votes of +6 → 75 (${V.ratingScore(10, 60)})`);
  ok(V.ratingScore(1, 6) === 55, `1 vote of +6 → 55 (${V.ratingScore(1, 6)})`);
  ok(V.ratingScore(10, -60) === 25 && V.ratingScore(1000, 6000) === 100 && V.ratingScore(1000, -6000) === 0, 'score bounds: many −6 → 0, many +6 → 100');
  ok(JSON.stringify(V.authorRatings([])) === '{}', 'no votes → no ratings');
  const anaFx = { branch: 'players/ana/fire-whip' };
  const rvotes = [
    ...votesN(10, 6, { ...anaFx, tag: 'a' }),                                                        // ana, effect v1: publishable
    ...votesN(2, 1, { ...anaFx, sha256: SHA2, tag: 'b' }),                                           // ana, effect v2 (same proposal)
    ...votesN(1, 3, { repo: 'chaosD6-Skills', kind: 'skill', id: 'skill_quick_dodge', branch: 'players/Ana/quick-dodge', tag: 'c' }),   // "Ana" = ana
    ...votesN(1, -2, { repo: 'chaosD6-GameModels', kind: 'gamemodels', id: 'npc_old_tom', branch: 'players/ana/old-tom', tag: 'd' }),
    ...votesN(12, -5, { repo: 'chaosD6-Classes', kind: 'class', id: 'class_seer', branch: 'players/bo/seer', commit: COMMIT, sha256: undefined, tag: 'e' }),   // bo: needs rework
    ...votesN(1, 6, { branch: 'players/cy/spark', id: 'effect_spark', tag: 'f' }),
    rv({ tag: 'a' }, 0, 6),                                                                            // a duplicate (same voter, same version): deduped
  ];
  const R = V.authorRatings(rvotes);
  ok(JSON.stringify(Object.keys(R)) === '["ana","bo","cy"]', `ratings keyed by team slug, sorted ${JSON.stringify(Object.keys(R))}`);
  const ra = R.ana;
  ok(ra && ra.n === 14 && ra.score === V.ratingScore(14, 63) && ra.score === 72 && ra.proposals === 3 && ra.versions === 4 && ra.publishable === 1 && ra.rework === 0,
    `ana grouped across kinds / versions / branch spelling: ${JSON.stringify(ra)}`);
  ok(R.bo && R.bo.n === 12 && R.bo.score === 27 && R.bo.rework === 1 && R.bo.publishable === 0 && R.bo.proposals === 1, `bo: rework counted ${JSON.stringify(R.bo)}`);
  ok(R.cy && R.cy.score === 55 && R.cy.n === 1, `cy: 1 vote of +6 → 55 ${JSON.stringify(R.cy)}`);
  ok(V.authorRatings(votesN(10, 6, { ...anaFx, tag: 'a' })).ana.score === 75 && V.authorRatings(votesN(10, 6, { ...anaFx, tag: 'a' })).ana.publishable === 1, '10 × +6 on one proposal → 75, publishable 1');
  // written by saveCollections (desktop git + phone iso collect both go through it), read back for the UI
  const dr = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-rate-')), pfr = path.join(dr, 'profile.json');
  fs.writeFileSync(pfr, JSON.stringify({ version: 1, team_name: 'Ana', characters: [] }));
  ok(JSON.stringify(V.ratingsForUI(pfr)) === '{}' && V.ratingOf('Ana', pfr).score === 50 && V.ratingOf('Ana', pfr).n === 0, 'before a collect: unrated 50');
  V.saveCollections(rvotes, V.collectedFile(pfr));
  const saved = JSON.parse(fs.readFileSync(V.collectedFile(pfr), 'utf8'));
  ok(saved.ratings && JSON.stringify(saved.ratings) === JSON.stringify(R), 'saveCollections writes ratings = authorRatings');
  ok(V.ratingOf('Ana', pfr).score === 72 && V.ratingOf('BO', pfr).rework === 1 && V.ratingOf('nobody', pfr).score === 50 && V.ratingOf('', pfr) === null, 'ratingOf: slugged lookup, unrated 50, none for no author');
  const hr = V.pvHello({ profileFile: pfr, team: 'Ana' });
  ok(hr.my_author === 'ana' && hr.ratings?.ana?.score === 72 && hr.ratings?.bo?.score === 27, `hello carries ratings + my_author (${hr.my_author})`);
  ok(V.pvHello({ profileFile: pfr }).my_author === null, 'hello without a team: my_author null');
  // HUD mirror (js/proposal_vote_ui.js): constants + ratingScore identical, the author line
  ok(UI.RATING_PRIOR_VOTES === V.RATING_PRIOR_VOTES && UI.RATING_PRIOR_MEAN === V.RATING_PRIOR_MEAN, 'HUD rating prior mirrors the peer');
  ok(String(UI.ratingScore) === String(V.ratingScore), 'HUD ratingScore source = peer ratingScore');
  let same = true;
  for (let k = 0; k <= 40; k++) for (let sum = -6 * k; sum <= 6 * k; sum++) if (UI.ratingScore(k, sum) !== V.ratingScore(k, sum)) same = false;
  ok(same, 'HUD ratingScore = peer over n 0..40, every sum');
  const la = UI.authorLine('ana', UI.authorRatingOf('ana', R));
  ok(la.text === 'by ana ★72' && la.title.startsWith('14 votes on 3 proposals, 1 publishable, 0 needing rework'), `HUD author line ${JSON.stringify(la)}`);
  const lz = UI.authorLine('Zed', UI.authorRatingOf('Zed', R));
  ok(lz.text === 'by Zed ★50 new author' && /no test votes/.test(lz.title), `HUD unrated author ${JSON.stringify(lz)}`);
  ok(UI.authorLine('cy', R.cy).title.startsWith('1 vote on 1 proposal, 0 publishable, 0 needing rework'), 'HUD author tooltip singular');
  ok(UI.authorLine('', null) === null && UI.authorRatingOf('', R) === null, 'HUD: no author → no line');
  UI.pvOnMessage({ kind: 'proposal_votes', mine: {}, me: { voter: A, handles: [] }, collections: {}, ratings: hr.ratings, my_author: hr.my_author });
  ok(UI.pvMyRating()?.score === 72, 'HUD pvMyRating from the hello');
  ok(UI.pvAuthorLine(ES.normalizeSource({ ...ref, branch: 'players/bo/frost' })).text === 'by bo ★27' && UI.pvAuthorLine(ES.normalizeSource({ ...ref, branch: 'main' })) === null, 'HUD pvAuthorLine per source');
  // profile page line (js/profile-ui.js ratingSummary)
  const PU = await import('../js/profile-ui.js');
  const ps = PU.ratingSummary(hr.ratings.ana);
  ok(ps && ps.text === 'Your author rating ★72 — 14 votes on 3 proposals, 1 publishable, 0 needing rework' && /other players' test votes on your proposals/.test(ps.why) && /everyone sees it/.test(ps.why), `profile rating line ${JSON.stringify(ps)}`);
  ok(PU.ratingSummary(V.unratedAuthor('ana')).text === 'Your author rating ★50 new author — no test votes on your proposals yet' && PU.ratingSummary(null) === null, 'profile rating line: unrated / none');
  fs.rmSync(dr, { recursive: true, force: true });
}

// ==== signed proposals only (user 2026-11-29: "the rating counts only proposals signed by the team's own devices") ====
// temp Radicle-style storages: chaosD6-Profiles (teams/<team> owners) + chaosD6-Effects (player branches + vote branches)
if (haveGit) {
  const { signDefinition, verifyDefinitionSignature } = await import('../editor-publish.mjs');
  const { canonicalJson, sha256Hex } = await import('../defs-repo.mjs');
  const shaOf = (d) => sha256Hex(canonicalJson(d));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-pv-sig-'));
  const prof = path.join(root, 'profiles.git'), eff = path.join(root, 'effects.git');
  for (const d of [prof, eff]) execFileSync('git', ['init', '-q', '--bare', d]);
  const gx = (gd) => (args, input) => execFileSync('git', ['--git-dir', gd, '-c', 'user.name=x', '-c', 'user.email=x@x', ...args], { input, encoding: 'utf8' }).trim();
  const gp = gx(prof), ge = gx(eff);
  const deleg = generateIdentity(), ana1 = generateIdentity(), ana2 = generateIdentity(), boDev = generateIdentity(), cyDev = generateIdentity(), squat = generateIdentity();
  const anaNode = generateIdentity();
  // Profiles: the delegate's teams/ana (2 owner devices), teams/bo; a squatter's OWN teams/bo naming itself (ignored);
  // a plain refs/heads/teams/cy (a non-Radicle repo layout)
  const team = (ref, owners) => {
    const blob = gp(['hash-object', '-w', '--stdin'], JSON.stringify({ name: 'x', owners: owners.map(o => ({ id: o.id, label: 'dev' })) }, null, 2) + '\n');
    gp(['update-ref', ref, gp(['commit-tree', gp(['mktree'], `100644 blob ${blob}\tprofile.json\n`), '-m', 'profile'])]);
  };
  team(`refs/namespaces/${deleg.id}/refs/heads/teams/ana`, [ana1, ana2]);
  team(`refs/namespaces/${deleg.id}/refs/heads/teams/bo`, [boDev]);
  team(`refs/namespaces/${squat.id}/refs/heads/teams/bo`, [squat]);
  team('refs/heads/teams/cy', [cyDev]);
  // Effects: one commit per def version, signed (or not) like editor-publish.mjs
  const commitDef = (def, { signer = null, parent = null, message = null } = {}) => {
    const blob = ge(['hash-object', '-w', '--stdin'], JSON.stringify(def, null, 2) + '\n');
    const tree = ge(['mktree'], `040000 tree ${ge(['mktree'], `100644 blob ${blob}\t${def.id}.json\n`)}\teffects\n`);
    const msg = message ?? `${def.id} ${def.version}: test\n\nNew effect by team x.\n${signer ? `\nChaosd6-Author: ${signer.id}\nChaosd6-Signature: ${signDefinition(signer.privateKeyPem, def)}\n` : ''}`;
    return ge(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', '-'], msg);
  };
  const dWhip1 = { id: 'effect_fire_whip', version: '1.0.0', name: 'Fire Whip' }, dWhip2 = { ...dWhip1, version: '1.1.0', name: 'Fire Whip+' };
  const dFake = { id: 'effect_fake', version: '1.0.0' }, dNosig = { id: 'effect_nosig', version: '1.0.0' }, dCopy = { id: 'effect_copy', version: '1.0.0' };
  const dSeer = { id: 'effect_seer', version: '1.0.0' }, dSpark = { id: 'effect_spark', version: '1.0.0' };
  const cW1 = commitDef(dWhip1, { signer: ana1 }), cW2 = commitDef(dWhip2, { signer: ana2, parent: cW1 });   // two owner devices, two versions
  const nsRef = (ns, b) => `refs/namespaces/${ns}/refs/heads/${b}`;
  ge(['update-ref', nsRef(anaNode.id, 'players/ana/fire-whip'), cW2]);
  ge(['update-ref', nsRef(squat.id, 'players/ana/fake'), commitDef(dFake, { signer: squat })]);                // squatted name, own key
  ge(['update-ref', nsRef(squat.id, 'players/ana/nosig'), commitDef(dNosig)]);                                 // no trailers
  const w1msg = ge(['cat-file', 'commit', cW1]).split('\n\n').slice(1).join('\n\n');
  ge(['update-ref', nsRef(squat.id, 'players/ana/copy'), commitDef(dCopy, { message: w1msg })]);              // ana's real trailer copied
  ge(['update-ref', nsRef(squat.id, 'players/bo/seer'), commitDef(dSeer, { signer: squat })]);                // squatter owns its own teams/bo only
  const cSpark = commitDef(dSpark, { signer: cyDev });
  ge(['update-ref', nsRef(cyDev.id, 'players/cy/spark'), cSpark]);
  ok(verifyDefinitionSignature(dWhip1, trailersOfMsg(w1msg)['Chaosd6-Signature'], ana1.id) && P.verifyShaSignature(shaOf(dWhip1), trailersOfMsg(w1msg)['Chaosd6-Signature'], ana1.id)
    && !P.verifyShaSignature(shaOf(dCopy), trailersOfMsg(w1msg)['Chaosd6-Signature'], ana1.id) && !P.verifyShaSignature(shaOf(dWhip1), trailersOfMsg(w1msg)['Chaosd6-Signature'], ana2.id),
    'verifyShaSignature = editor-publish verifyDefinitionSignature over the content sha');
  // 3 voters vote +6 on every version (their branches in their own namespaces)
  const voters = [generateIdentity(), generateIdentity(), generateIdentity()];
  const targets = [
    { branch: 'players/ana/fire-whip', id: dWhip1.id, sha256: shaOf(dWhip1), commit: cW1 },   // signed by owner ana1 → counts
    { branch: 'players/ana/fire-whip', id: dWhip1.id, sha256: shaOf(dWhip2), commit: cW2 },   // signed by owner ana2 → counts
    { branch: 'players/ana/fake', id: dFake.id, sha256: shaOf(dFake) },                         // foreign-signed
    { branch: 'players/ana/nosig', id: dNosig.id, sha256: shaOf(dNosig) },                      // unsigned
    { branch: 'players/ana/copy', id: dCopy.id, sha256: shaOf(dCopy) },                         // copied trailer: does not verify
    { branch: 'players/bo/seer', id: dSeer.id, sha256: shaOf(dSeer) },                          // squatted namespace: foreign
    { branch: 'players/cy/spark', id: dSpark.id, sha256: undefined, commit: cSpark },          // commit-only vote, plain teams/cy
    { branch: 'players/dee/gone', id: 'effect_gone', sha256: shaOf({ id: 'effect_gone' }) },    // not in the storage
  ];
  for (const vr of voters) {
    const list = targets.map((t, i) => V.signVote(vr.privateKeyPem, { repo: 'chaosD6-Effects', kind: 'effect', ...t, voter: vr.id, value: 6, comment: '', at: `2026-11-29T10:00:0${i}.000Z` }));
    const c = V.publishVotesCommit({ gitdir: eff, votes: list, voter: vr.id });
    ge(['update-ref', nsRef(vr.id, `votes/${vr.id}`), c]); ge(['update-ref', '-d', `refs/heads/votes/${vr.id}`]);
  }
  const effRid = V.DEFAULT_RIDS.effect;
  const pfs = path.join(root, 'p', 'profile.json'); fs.mkdirSync(path.dirname(pfs)); fs.writeFileSync(pfs, '{"version":1,"characters":[]}');
  const opts = { profileFile: pfs, rids: [effRid], storageDirFor: (r) => (r === effRid ? eff : path.join(root, 'none')), profilesDir: prof, profilesDelegate: deleg.id, now: new Date('2026-11-29T12:00:00.000Z') };
  const keyOf = (t) => V.normalizeTarget({ repo: 'chaosD6-Effects', kind: 'effect', ...t }).key;
  const showV = (x) => JSON.stringify({ ...x, verified: x.verified ? [...x.verified].sort() : x.verified });
  for (const packed of [false, true]) {
    if (packed) { ge(['pack-refs', '--all']); gp(['pack-refs', '--all']); }
    const vg = P.verifiedVersions({ votes: P.collectAll(opts).votes, ...opts });
    const vi = await P.verifiedVersions({ votes: P.collectAll(opts).votes, ...opts, engine: 'iso' });
    ok(showV(vg) === showV(vi), `verifiedVersions iso = git${packed ? ' (packed refs)' : ''}\n git ${showV(vg)}\n iso ${showV(vi)}`);
    ok(vg.available && vg.teams === 3, `owners read: delegate ana + bo, plain cy, the squatter's teams/bo ignored (${vg.teams})`);
    const exp = ['ok', 'ok', 'foreign', 'unsigned', 'unsigned', 'foreign', 'ok', 'missing'];
    const got = targets.map(t => (vg.verified.has(keyOf(t)) ? 'ok' : vg.why[keyOf(t)]));
    ok(JSON.stringify(got) === JSON.stringify(exp), `per version: owner-signed ×2, foreign, unsigned, copied trailer, squatted bo, commit-only cy, missing\n got ${JSON.stringify(got)}`);
  }
  const cg = P.collectAll(opts);
  const fileGit = fs.readFileSync(V.collectedFile(pfs), 'utf8');
  fs.rmSync(V.collectedFile(pfs));
  const ci = await P.collectAll({ ...opts, engine: 'iso' });
  const fileIso = fs.readFileSync(V.collectedFile(pfs), 'utf8');
  ok(fileIso === fileGit && JSON.stringify(ci) === JSON.stringify(cg), 'collectAll iso = git (collected file + result) with verification');
  ok(cg.votes.length === 24 && cg.verification.verified === 3 && sortedJson(cg.verification.unverified) === '{"foreign":2,"missing":1,"unsigned":2}',
    `collectAll verification summary ${JSON.stringify(cg.verification)}`);
  const RS = V.ratingsForUI(pfs), saved = JSON.parse(fileGit);
  ok(saved.ratings_verified === true && RS.ana.verified === true && RS.ana.n === 6 && RS.ana.score === V.ratingScore(6, 36) && RS.ana.proposals === 1 && RS.ana.versions === 2
    && RS.ana.unverified === 9 && sortedJson(RS.ana.unverified_why) === '{"foreign":3,"unsigned":6}', `ana: only the 6 votes on owner-signed versions count ${JSON.stringify(RS.ana)}`);
  ok(RS.bo.n === 0 && RS.bo.score === 50 && RS.bo.unverified === 3 && RS.bo.unverified_why.foreign === 3, `bo: squatted namespace counts nothing ${JSON.stringify(RS.bo)}`);
  ok(RS.cy.n === 3 && RS.cy.unverified === 0 && !RS.cy.unverified_why, `cy: commit-only votes verified from the def file ${JSON.stringify(RS.cy)}`);
  ok(RS.dee.n === 0 && RS.dee.unverified_why.missing === 3, `dee: branch not in storage → not counted ${JSON.stringify(RS.dee)}`);
  ok(V.collectionsForUI(pfs)[keyOf(targets[2])]?.n === 3, 'unverified versions still keep their own collection (n 3)');
  // no chaosD6-Profiles in the storage (or no team branch in it): computed over every vote, marked unverified
  for (const pdir of [path.join(root, 'none'), eff]) {
    const cu = P.collectAll({ ...opts, profilesDir: pdir });
    const RU = V.ratingsForUI(pfs);
    ok(!cu.verification.available && JSON.parse(fs.readFileSync(V.collectedFile(pfs), 'utf8')).ratings_verified === false && RU.ana.verified === false && RU.ana.n === 15
      && RU.ana.unverified === undefined && RU.bo.n === 3, `no owners readable (${path.basename(pdir)}) → every vote counts, verified false ${JSON.stringify(RU.ana)}`);
  }
  const ciu = await P.collectAll({ ...opts, profilesDir: path.join(root, 'none'), engine: 'iso' });
  ok(!ciu.verification.available && V.ratingsForUI(pfs).ana.verified === false, 'no Profiles repo (iso) → unverified');
  const plain = V.authorRatings(cg.votes);
  ok(plain.ana.verified === undefined && plain.ana.unverified === undefined && plain.ana.n === 15, 'authorRatings without the option: the plain count, no verification fields');
  // the UI words (HUD, profile page, editor)
  const la = UI.authorLine('ana', RS.ana), lu = UI.authorLine('ana', { ...RS.ana, verified: false, unverified: undefined });
  ok(la.text === `by ana ★${RS.ana.score}` && la.title.endsWith(' — 9 votes on unsigned/foreign-signed proposals not counted'), `HUD line, votes not counted ${JSON.stringify(la)}`);
  ok(lu.text === `by ana ★${RS.ana.score} unverified` && /unverified: this device has no copy of the chaosD6-Profiles team list/.test(lu.title), `HUD line unverified ${JSON.stringify(lu)}`);
  ok(UI.authorLine('bo', RS.bo).text === 'by bo ★50 new author' && /3 votes on unsigned\/foreign-signed proposals not counted$/.test(UI.authorLine('bo', RS.bo).title), 'HUD: only unverified votes → new author + note');
  const PU = await import('../js/profile-ui.js');
  const pu = PU.ratingSummary({ ...RS.ana, verified: false });
  ok(/^Your author rating ★\d+ unverified — 6 votes/.test(pu.text) && /9 votes on proposals not signed by your team's own devices are not counted/.test(pu.why) && /Unverified:/.test(pu.why), `profile line ${JSON.stringify(pu)}`);

  // ==== one canonical team key (user 2026-11-29: names that differ only in capitals must not split or spoof a rating) ====
  {
    const A = await import('../profile-auth.mjs');
    ok(['Moon_Guard', 'moon-guard', ' MOON guard ', 'Moon--Guard!'].every(n => A.teamKey(n) === 'moon-guard') && A.teamKey('MoonGuard') === 'moonguard' && A.teamKey('') === '' && A.teamKey('!!') === '',
      `teamKey: case-folded, '_' / '-' / spaces one '-' (${A.teamKey('Moon_Guard')})`);
    ok(A.caseTwins('moon guard', ['Moon-Guard', 'moon-guard', 'Sun']).join() === 'Moon-Guard' && A.caseTwins('Moon-Guard', ['Moon-Guard']).length === 0, 'caseTwins: the other spellings, never the name itself');
    const dTwo = { id: 'effect_fire_two', version: '1.0.0' }, dThree = { id: 'effect_ana_three', version: '1.0.0' };
    ge(['update-ref', nsRef(squat.id, 'players/ANA/fire-two'), commitDef(dTwo, { signer: squat })]);   // a squatter writes under ANA with its own key
    ge(['update-ref', nsRef(anaNode.id, 'players/Ana/three'), commitDef(dThree, { signer: ana1 })]);   // the real team, with a capital
    const tv = (t) => V.signVote(voters[0].privateKeyPem, { repo: 'chaosD6-Effects', kind: 'effect', ...t, value: 6, comment: '', at: '2026-11-29T11:00:00.000Z' });
    const vTwo = tv({ branch: 'players/ANA/fire-two', id: dTwo.id, sha256: shaOf(dTwo) }), vThree = tv({ branch: 'players/Ana/three', id: dThree.id, sha256: shaOf(dThree) });
    ok(V.authorOf(vTwo) === 'ana' && V.authorOf(vThree) === 'ana' && V.authorOf({ branch: 'players/Moon_Guard/x' }) === 'moon-guard', 'authorOf: players/ANA/…, players/Ana/… and players/ana/… are one author');
    const rk = V.authorRatings([vTwo, vThree]);
    ok(Object.keys(rk).join() === 'ana' && rk.ana.n === 2, `authorRatings: one entry for ANA + Ana (${Object.keys(rk).join()})`);
    ok(V.ratingOf('ANA', pfs)?.author === 'ana' && V.ratingOf('a_n_a', pfs)?.author === 'a-n-a', 'ratingOf: the same key (ANA → ana)');
    let r = P.verifiedVersions({ votes: [vTwo, vThree], ...opts });
    ok(r.verified.has(vThree.key) && r.why[vTwo.key] === 'foreign' && !r.contested.length, `players/Ana/… verifies against teams/ana's owners, the squatter's players/ANA/… does not (${JSON.stringify(r.why)})`);
    // an old seed let a case twin teams/ANA into the delegate namespace, owned by the squatter: the key is contested,
    // its owners are the devices owning BOTH (none) — the twin adds nothing, and nothing counts until it is resolved
    const twinRef = `refs/namespaces/${deleg.id}/refs/heads/teams/ANA`;
    team(twinRef, [squat]);
    r = P.verifiedVersions({ votes: [vTwo, vThree], ...opts });
    const ri = await P.verifiedVersions({ votes: [vTwo, vThree], ...opts, engine: 'iso' });
    ok(r.contested.join() === 'ana' && !r.verified.has(vTwo.key) && r.why[vTwo.key] === 'contested' && r.why[vThree.key] === 'contested' && showV(r) === showV(ri),
      `case twin teams/ANA: contested, the squatter's key never counts (iso = git) ${JSON.stringify(r.why)}`);
    const mo = P.mergeTeamOwners(new Map([['ana', new Set(['a1', 'a2'])], ['ANA', new Set(['a1', 'sq'])]]));
    ok(mo.owners.size === 1 && [...mo.owners.get('ana')].join() === 'a1' && mo.contested.has('ana'), 'mergeTeamOwners: twins → the owners of every variant only');
    gp(['update-ref', '-d', twinRef]);

    // decision 3 (OFF by default): the owners from the OCI Profiles copy — flag CHAOSD6_RATINGS_OWNERS=oci + a cache file
    r = P.verifiedVersions({ votes: [vTwo, vThree], ...opts, profilesDir: path.join(root, 'none'), seedOwners: new Map([['Ana', new Set([ana1.id])]]) });
    ok(r.available && r.source === 'oci' && r.verified.has(vThree.key) && r.why[vTwo.key] === 'foreign', `seedOwners (teams/Ana on the seed) → the same verification, source oci ${JSON.stringify(r.why)}`);
    const envWas = process.env.CHAOSD6_RATINGS_OWNERS;
    delete process.env.CHAOSD6_RATINGS_OWNERS;
    ok(P.ratingsOwnersFrom() === 'local' && (await P.refreshSeedOwners({ profileFile: pfs, read: async () => { throw new Error('must not be called'); } })).off === true && !fs.existsSync(P.seedOwnersFile(pfs)), 'flag unset: off, no seed read, no cache');
    const so = await P.refreshSeedOwners({ profileFile: pfs, force: true, now: opts.now, read: async () => new Map([['ana', new Set([ana1.id, ana2.id])], ['bo', new Set([boDev.id])]]) });
    ok(so.ok && so.teams === 2 && P.loadSeedOwners(pfs, opts.now)?.get('ana')?.has(ana2.id) && P.loadSeedOwners(pfs, new Date(+opts.now + 7 * 3600_000)) === null, 'refreshSeedOwners → cache file; older than 6 h → ignored');
    const off = P.collectAll({ ...opts, profilesDir: path.join(root, 'none') });
    const on = P.collectAll({ ...opts, profilesDir: path.join(root, 'none'), ownersFrom: 'oci' });
    ok(!off.verification.available && on.verification.available && on.verification.source === 'oci' && on.verification.verified === 2, `collectAll: local without the flag (unverified), the OCI cache with it ${JSON.stringify(on.verification)}`);
    process.env.CHAOSD6_RATINGS_OWNERS = 'oci';
    ok(P.ratingsOwnersFrom() === 'oci' && P.collectAll({ ...opts, profilesDir: path.join(root, 'none') }).verification.source === 'oci', 'CHAOSD6_RATINGS_OWNERS=oci turns it on');
    if (envWas === undefined) delete process.env.CHAOSD6_RATINGS_OWNERS; else process.env.CHAOSD6_RATINGS_OWNERS = envWas;
  }
  fs.rmSync(root, { recursive: true, force: true });
}
function sortedJson(o) { return JSON.stringify(Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => (a < b ? -1 : 1)))); }
function trailersOfMsg(msg) { return Object.fromEntries(String(msg).split('\n').map(l => /^([A-Za-z0-9-]+): (.+)$/.exec(l.trim())).filter(Boolean).map(m => [m[1], m[2]])); }

fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(RAD_TMP, { recursive: true, force: true });
console.log(fails ? `${fails} of ${n} proposal-votes check(s) FAILED` : `all proposal-votes checks passed (${n})`);
process.exit(fails ? 1 : 0);
