// Oracles for game/dragon-stash.mjs (the village Dragon's stash, user 2026-11-30): deposit, a withdraw by another
// character of the same profile (and by another device of it), forged withdraws / deposits refused on every peer,
// a crash at each write-ahead step (the profile file reloaded, reconcile goes forward), a repeated message, and two
// competing withdraws (the loser gives its copy back).
//   node tools/dragon-stash-check.mjs  → "all dragon stash checks passed (N)"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateIdentity } from '../profile-auth.mjs';
import { saveProfile, loadProfile, updateProfile, characterOf, archiveCardsOf } from '../profile.mjs';
import { stashCard, depFor, newNonce, holdOf, makeDeposit, makeWithdraw, verifyDeposit, verifyWithdraw, stashState, stashFor, stashNext, stashPendingOf, stashDoneOf,
  depositBeginOn, depositApplyOn, depositCancelOn, withdrawBeginOn, withdrawApplyOn, withdrawSettleOn, withdrawLoseOn, STASH_SETTLE_ACTIONS } from '../dragon-stash.mjs';

let n = 0, fails = 0;
const ok = (c, msg) => { n++; if (!c) { fails++; console.log(`FAIL ${msg}`); } };

const V = 'vil:12,-7', V2 = 'vil:3,3';
const dev1 = generateIdentity(), dev2 = generateIdentity(), stranger = generateIdentity();
const FX = { kind: 'effect', id: 'fx_fireball' };
const FOREIGN = { kind: 'skill', id: 'sk_glide', ref: { repo: 'chaosD6-Skills', branch: 'teams/Other', sha256: 'ab'.repeat(32) }, met: true };

// ---- a world of units: each unit's own edits (world_edits_json), like js/world-ledger.js ledgerUnits gives them
const world = new Map();   // peer id → edits
const hidden = new Set();   // peers whose edits have not reached this node yet (a partition)
const unitsOf = () => [...world.entries()].filter(([id]) => !hidden.has(id)).map(([peer_id, es]) => ({ peer_id, world_edits_json: JSON.stringify(es) }));
const publish = (peer, e) => world.set(peer, [...(world.get(peer) || []).filter(x => x.id !== e.id), e]);
const editIds = (peer) => new Set((world.get(peer) || []).map(e => e.id));

// ---- pure: signed edits
{
  const nonce = newNonce();
  const d = makeDeposit({ v: V, nonce, card: FX, owners: [dev2.id], identity: dev1, at: 10, name: 'Kestrel' });
  ok(d && d.id === `dsd:${V}:${depFor(dev1.id, nonce)}` && d.owners.includes(dev1.id) && d.owners.includes(dev2.id), 'a deposit names its owners (the signer + the profile devices)');
  ok(verifyDeposit(d), 'a deposit verifies');
  ok(!verifyDeposit({ ...d, card: { kind: 'effect', id: 'fx_meteor' } }), 'a changed card breaks the deposit signature');
  ok(!verifyDeposit({ ...d, owners: [...d.owners, stranger.id].sort() }), 'an owner added afterwards breaks it');
  const w = makeWithdraw({ v: V, dep: d.dep, identity: dev2, at: 20, to: 'peer:b' });
  ok(verifyWithdraw(w, d), 'another device of the profile may withdraw');
  ok(!verifyWithdraw(makeWithdraw({ v: V, dep: d.dep, identity: stranger, at: 20, to: 'peer:x' }), d), 'a stranger may not');
  ok(!verifyWithdraw({ ...w, to: 'peer:x' }, d), 'a withdraw re-addressed afterwards fails');
  ok(stashCard({ ...FOREIGN, where: 'archive', uid: 'u' }).ref.sha256 === FOREIGN.ref.sha256, 'a foreign card keeps its ref');
  ok(stashCard({ kind: 'attack', id: 'x' }) === null, 'only skills and effects');
}

// ---- a profile with two characters (A deposits, B withdraws), on disk: every step is one profile write
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dstash-'));
const PF = path.join(dir, 'profile.json');
saveProfile({ version: 1, team_name: 'T', owners: [dev1.id, dev2.id], team_order: ['A', 'B'], characters: [
  { id: 'A', name: 'A', cards: [{ uid: 'a1', where: 'archive', ...FX }, { uid: 'a2', where: 'archive', ...FOREIGN }, { uid: 'a3', where: 'deck', kind: 'skill', id: 'sk_dodge' }], actions: {} },
  { id: 'B', name: 'B', cards: [], actions: {} }] }, PF);
const store = (charId, fn, ...a) => updateProfile(p => fn(characterOf(p, charId), ...a), PF);
const charOf = (id) => characterOf(loadProfile(PF), id);
const keyOf = { A: dev1, B: dev1, C: dev2 };   // A and B on device 1; C a character on device 2
const peerOf = { A: 'peer:a', B: 'peer:b', B2: 'peer:b2', C: 'peer:c' };

// One reconcile round of a character's pending records (peer.mjs stashForward), `crashAfter` stops after that many steps.
function forward(charId, peer, act, { crashAfter = Infinity, key = keyOf[charId] } = {}) {
  let steps = 0;
  const log = [];
  for (const r0 of [...stashPendingOf(charOf(charId))]) {
    let r = r0;
    for (let g = 0; g < 4 && r; g++) {
      if (steps >= crashAfter) return log;
      const st = stashState(unitsOf(), r.v);
      const step = stashNext(r, { myEditIds: editIds(peer), st, me: peer, keyId: key.id, act });
      if (step === 'wait') break;
      steps++; log.push(step);
      if (step === 'publish') publish(peer, r.op === 'deposit' ? makeDeposit({ v: r.v, nonce: r.nonce, card: r.card, owners: loadProfile(PF).owners, identity: key, at: act, name: charId }) : makeWithdraw({ v: r.v, dep: r.dep, identity: key, at: act, to: peer }));
      else if (step === 'apply') { store(charId, r.op === 'deposit' ? depositApplyOn : withdrawApplyOn, r.dep, { act }); if (r.op === 'deposit') break; }
      else if (step === 'settle') { store(charId, withdrawSettleOn, r.dep); break; }
      else if (step === 'lose') { store(charId, withdrawLoseOn, r.dep); break; }
      r = stashPendingOf(charOf(charId)).find(x => x.dep === r.dep) || null;
    }
  }
  return log;
}
const hasCard = (charId, k, free = true) => (charOf(charId).cards || []).some(x => x.where === 'archive' && x.kind === k.kind && x.id === k.id && (!free || !x.trade_hold));
const copies = (k) => loadProfile(PF).characters.reduce((s, c) => s + c.cards.filter(x => x.kind === k.kind && x.id === k.id).length, 0) + stashFor(unitsOf(), V, dev1.id).filter(x => x.card.id === k.id).length;

// ---- deposit, with a crash after each step
{
  const nonce = newNonce(), dep = depFor(dev1.id, nonce);
  ok(copies(FX) === 1, 'one Fireball to start with');
  const b = store('A', depositBeginOn, { dep, nonce, v: V, card: FX, act: 1 });
  ok(b.ok && charOf('A').cards.find(x => x.uid === 'a1').trade_hold === holdOf(dep), 'begin: the card is held');
  ok(!archiveCardsOf(loadProfile(PF), 'A').some(x => x.id === FX.id), 'a held card is not offered elsewhere (trade / deck)');
  ok(store('A', depositBeginOn, { dep, nonce, v: V, card: FX, act: 1 }).dup, 'a repeated begin is a no-op');
  ok(!store('A', depositBeginOn, { dep: depFor(dev1.id, newNonce()), nonce: newNonce(), v: V, card: FX, act: 1 }).ok, 'the same card cannot go twice');
  // crash after begin (nothing published): reconcile publishes
  ok(forward('A', peerOf.A, 2, { crashAfter: 1 }).join() === 'publish', 'crash before publish: reconcile publishes');
  ok(stashFor(unitsOf(), V, dev1.id).length === 1 && hasCard('A', FX, false), 'crash after publish: in the stash, still held in A (not yet out)');
  ok(copies(FX) === 2 && !hasCard('A', FX, true), '…the held copy is not usable');
  ok(forward('A', peerOf.A, 3).join() === 'apply', 'reconcile after the crash: apply');
  ok(!hasCard('A', FX, false) && stashDoneOf(charOf('A'), dep) && !stashPendingOf(charOf('A')).length, 'applied: out of A, done');
  ok(copies(FX) === 1, 'exactly one Fireball: in the stash');
  ok(store('A', depositApplyOn, dep).dup && forward('A', peerOf.A, 4).length === 0, 'a repeated apply / reconcile is a no-op');
  ok(!store('A', depositBeginOn, { dep, nonce, v: V, card: FX, act: 5 }).ok, 'a finished deposit cannot begin again');
  ok(stashFor(unitsOf(), V2, dev1.id).length === 0, 'one stash per village Dragon: not at another village');
}
// ---- the foreign (met proposal) card, deposited in one go
{
  const nonce = newNonce(), dep = depFor(dev1.id, nonce);
  store('A', depositBeginOn, { dep, nonce, v: V, card: FOREIGN, act: 6 });
  ok(forward('A', peerOf.A, 6).join() === 'publish,apply', 'deposit in one go: publish, apply');
  ok(stashFor(unitsOf(), V, dev1.id).some(x => x.card.ref?.sha256 === FOREIGN.ref.sha256 && x.card.met), 'its ref and met flag are kept in the stash');
}
// ---- a forged withdraw (a stranger, a bad signature) changes nothing anywhere
{
  const [x] = stashFor(unitsOf(), V, dev1.id).filter(y => y.card.id === FX.id);
  publish('peer:evil', makeWithdraw({ v: V, dep: x.dep, identity: stranger, at: 7, to: 'peer:evil' }));
  const good = makeWithdraw({ v: V, dep: x.dep, identity: dev1, at: 7, to: 'peer:evil2' });
  publish('peer:evil2', { ...good, to: 'peer:evil3' });   // a replayed owner's signature re-addressed
  const st = stashState(unitsOf(), V);
  ok(!st.taken.has(x.dep) && stashFor(unitsOf(), V, dev1.id).some(y => y.dep === x.dep), 'forged withdraws: still in my stash');
  ok(st.forged.filter(f => f.id === `dsw:${V}:${x.dep}`).length === 2 && st.forged.some(f => f.why === 'not an owner of that deposit') && st.forged.some(f => f.why === 'withdraw signature'), 'both are reported as ignored, with the reason');
  ok(stashFor(unitsOf(), V, stranger.id).length === 0, 'a stranger sees nothing to withdraw');
  // a forged deposit reusing my dep id (to take over its owners) is refused
  const evilD = makeDeposit({ v: V, nonce: 'aa'.repeat(12), card: FX, owners: [], identity: stranger, at: 1 });
  publish('peer:evil', { ...evilD, id: `dsd:${V}:${x.dep}`, dep: x.dep });
  const st2 = stashState(unitsOf(), V);
  ok(st2.deposits.get(x.dep).owner === dev1.id && st2.forged.some(f => f.id === `dsd:${V}:${x.dep}` && f.why === 'deposit signature'), 'a deposit with another owner\'s dep id is refused');
  world.delete('peer:evil'); world.delete('peer:evil2');
}
// ---- withdraw by character B (same profile, same device), a crash at each step
{
  const [x] = stashFor(unitsOf(), V, dev1.id).filter(y => y.card.id === FX.id);
  const b = store('B', withdrawBeginOn, { dep: x.dep, v: V, card: x.card, act: 10 });
  ok(b.ok && b.rec.state === 'claimed', 'B claims');
  ok(store('B', withdrawBeginOn, { dep: x.dep, v: V, card: x.card, act: 10 }).dup, 'a repeated withdraw click is a no-op');
  ok(forward('B', peerOf.B, 10, { crashAfter: 1 }).join() === 'publish', 'crash before publish: reconcile publishes');
  ok(stashState(unitsOf(), V).taken.get(x.dep)?.author === peerOf.B && !hasCard('B', FX, false), 'crash after publish: taken in the ledger, not yet in B');
  ok(forward('B', peerOf.B, 11, { crashAfter: 1 }).join() === 'apply' && hasCard('B', FX, false) && !hasCard('B', FX, true), 'apply: in B\'s archive, held');
  ok(copies(FX) === 1, 'still exactly one Fireball');
  ok(store('B', withdrawApplyOn, x.dep, { act: 11 }).dup && charOf('B').cards.filter(y => y.id === FX.id).length === 1, 'a repeated apply adds nothing');
  ok(forward('B', peerOf.B, 11 + STASH_SETTLE_ACTIONS - 1).length === 0, 'it waits until it settles');
  ok(forward('B', peerOf.B, 11 + STASH_SETTLE_ACTIONS).join() === 'settle' && hasCard('B', FX, true) && stashDoneOf(charOf('B'), x.dep, 'withdraw'), 'settled: B\'s for good');
  ok(!store('B', withdrawBeginOn, { dep: x.dep, v: V, card: x.card, act: 30 }).ok && stashFor(unitsOf(), V, dev1.id).every(y => y.dep !== x.dep), 'cannot be withdrawn twice');
  ok(charOf('B').cards.find(y => y.id === FX.id).from.startsWith('dragon stash'), 'from: the stash');
}
// ---- the foreign card: another device of the profile (character C on device 2) withdraws it
{
  const [x] = stashFor(unitsOf(), V, dev2.id);
  ok(x && x.card.id === FOREIGN.id, 'device 2 sees the deposit of device 1 (owners)');
  const p = loadProfile(PF); p.characters.push({ id: 'C', name: 'C', cards: [], actions: {} }); saveProfile(p, PF);
  store('C', withdrawBeginOn, { dep: x.dep, v: V, card: x.card, act: 40 });
  ok(forward('C', peerOf.C, 40).join() === 'publish,apply', 'device 2: publish, apply');
  ok(charOf('C').cards.some(y => y.id === FOREIGN.id && y.ref?.sha256 === FOREIGN.ref.sha256 && y.met), 'the withdrawn card keeps its ref');
  ok(forward('C', peerOf.C, 40 + STASH_SETTLE_ACTIONS).join() === 'settle', 'settles');
}
// ---- two competing withdraws of one deposit (B on two nodes at once): the earliest wins, the other gives its copy back
{
  const nonce = newNonce(), dep = depFor(dev1.id, nonce), K = { kind: 'skill', id: 'sk_dodge' };
  const pa = loadProfile(PF); characterOf(pa, 'A').cards.find(y => y.uid === 'a3').where = 'archive'; saveProfile(pa, PF);
  store('A', depositBeginOn, { dep, nonce, v: V, card: K, act: 50 });
  forward('A', peerOf.A, 50);
  const [x] = stashFor(unitsOf(), V, dev1.id).filter(y => y.dep === dep);
  // B on node b and C (device 2) both withdraw it in the same action; then the edits meet
  store('B', withdrawBeginOn, { dep, v: V, card: x.card, act: 51 });
  store('C', withdrawBeginOn, { dep, v: V, card: x.card, act: 52 });
  forward('B', peerOf.B, 51); hidden.add(peerOf.B); forward('C', peerOf.C, 52); hidden.delete(peerOf.B);   // C has not seen B's withdraw yet
  ok(hasCard('B', K, false) && hasCard('C', K, false), 'both got a held copy for now');
  const winner = stashState(unitsOf(), V).taken.get(dep);
  ok(winner.author === peerOf.B, 'the earlier withdraw wins');
  ok(forward('C', peerOf.C, 53).join() === 'lose' && !hasCard('C', K, false) && stashDoneOf(charOf('C'), dep, 'withdraw'), 'the loser gives its copy back');
  ok(forward('B', peerOf.B, 51 + STASH_SETTLE_ACTIONS).join() === 'settle' && hasCard('B', K, true), 'the winner keeps it');
  const all = loadProfile(PF).characters.reduce((s, c) => s + c.cards.filter(y => y.id === K.id).length, 0);
  ok(all === 1, `exactly one copy in the end (${all})`);
}
// ---- the depositing character takes its own card back (the same dep id, the other op — found live 2026-11-30)
{
  const p = loadProfile(PF); characterOf(p, 'A').cards.push({ uid: 'a7', where: 'archive', kind: 'effect', id: 'fx_frost' }); saveProfile(p, PF);
  const K = { kind: 'effect', id: 'fx_frost' }, nonce = newNonce(), dep = depFor(dev1.id, nonce);
  store('A', depositBeginOn, { dep, nonce, v: V, card: K, act: 55 });
  forward('A', peerOf.A, 55);
  ok(!hasCard('A', K, false) && stashFor(unitsOf(), V, dev1.id).some(y => y.dep === dep), 'A deposited it');
  const b = store('A', withdrawBeginOn, { dep, v: V, card: K, act: 56 });
  ok(b.ok && !b.dup, `A may withdraw its own deposit (${b.why || 'ok'})`);
  ok(forward('A', peerOf.A, 56).join() === 'publish,apply' && hasCard('A', K, false), 'back in A, held');
  ok(forward('A', peerOf.A, 56 + STASH_SETTLE_ACTIONS).join() === 'settle' && hasCard('A', K, true) && stashDoneOf(charOf('A'), dep, 'deposit') && stashDoneOf(charOf('A'), dep, 'withdraw'), 'settled; both halves done');
}
// ---- a withdraw of a deposit nobody made: lost at once; a deposit cancelled (key changed) frees the card
{
  store('B', withdrawBeginOn, { dep: 'feedfacefeedface', v: V, card: FX, act: 60 });
  ok(forward('B', peerOf.B, 60).join() === 'lose' && !charOf('B').cards.some(y => y.trade_hold === holdOf('feedfacefeedface')), 'no such deposit: nothing gained');
  const p = loadProfile(PF); characterOf(p, 'B').cards.push({ uid: 'b9', where: 'archive', kind: 'effect', id: 'fx_meteor' }); saveProfile(p, PF);
  const nonce = newNonce(), dep = depFor(dev1.id, nonce);
  store('B', depositBeginOn, { dep, nonce, v: V, card: { kind: 'effect', id: 'fx_meteor' }, act: 61 });
  ok(store('B', depositCancelOn, dep).ok && hasCard('B', { kind: 'effect', id: 'fx_meteor' }, true), 'a cancelled deposit leaves the card free');
}
// ---- order-free: every peer that holds the same edits gets the same stash
{
  const u = unitsOf(), r = [...u].reverse();
  const a = stashState(u, V), b = stashState(r, V);
  ok(JSON.stringify([...a.taken.entries()].sort()) === JSON.stringify([...b.taken.entries()].sort()) && JSON.stringify(stashFor(u, V, dev1.id)) === JSON.stringify(stashFor(r, V, dev1.id)), 'the same answer in any order');
}

fs.rmSync(dir, { recursive: true, force: true });
if (fails) { console.log(`${fails} of ${n} dragon stash checks FAILED`); process.exit(1); }
console.log(`all dragon stash checks passed (${n})`);
