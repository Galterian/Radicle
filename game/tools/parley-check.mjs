// Oracles for game/parley.mjs + the trade half of game/profile.mjs (Phase C, 2026-11-29).
//   node tools/parley-check.mjs  → "all parley checks passed (N)"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fallbackSpot, stepAway, hexDist, cleanCard, sameCard, cardKey, pickTradePair, newTradeId, TRADE_ID, questSubject, searchCandidates, questionTemplate,
  answerFacts, answerTemplate, factWords, splitBalloon, askLine, createRateGate, normFollowCmd, FOLLOW_CMDS, FOLLOW_CMD_ASK, FOLLOW_CMD_SAY, searchQuestionPrompt, factsAnswerPrompt,
  loadOrder, saveOrder, orderFileName, tradeNext, parleyModels, OVERHEAR_RADIUS, watchersNear, cleanOverheard, bulkLinesPrompt, askLines, createLineBatcher } from '../parley.mjs';
import { saveProfile, loadProfile, tradeArchivedCard, archiveCardsOf, sameArchiveCard, characterOf, removeArchivedCard, setFollowOrder,
  tradeStateOf, pendingTradesOf, tradeBegin, tradeApply, tradeRevert, tradeVoid, tradeSettle } from '../profile.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, msg) => { n++; if (!c) { fails++; console.log(`FAIL ${msg}`); } };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

// ---- ally commands
eq(FOLLOW_CMDS, ['follow', 'hold', 'fallback', 'kill', 'patrol'], 'five commands (+ kill 2026-12-05, + patrol 2026-12-06)');
eq([normFollowCmd('hold'), normFollowCmd('fallback'), normFollowCmd(''), normFollowCmd('x'), normFollowCmd(undefined)], ['hold', 'fallback', 'follow', 'follow', 'follow'], 'unknown → follow');
eq(FOLLOW_CMD_ASK.hold, 'Hold the line!', 'ask text');
{
  const free = () => true;
  const hero = { q: 0, r: 0 }, foe = { q: 4, r: 0 }, me = { q: 2, r: 0 };
  const s = fallbackSpot({ me, hero, threats: [foe], free });
  ok(s && hexDist(s, foe) > hexDist(hero, foe), `fall back: the spot ${JSON.stringify(s)} is farther from the enemy than my hero`);
  ok(s && hexDist(s, hero) <= 2 && !(s.q === 0 && s.r === 0), 'within 2 of the hero, not on it');
  const blocked = fallbackSpot({ me, hero, threats: [foe], free: () => false });
  ok(blocked === null, 'nothing free → null');
  const away = stepAway({ me, threats: [foe], free });
  ok(away && hexDist(away, foe) > hexDist(me, foe) && hexDist(away, me) === 1, 'step away: one hex farther');
  eq(fallbackSpot({ me, hero, threats: [], free }), null, 'no threat → no spot');
}

// ---- cards / trades
const SHA = 'a'.repeat(64), SHA2 = 'b'.repeat(64);
const fx = { kind: 'effect', id: 'effect_fireball', name: 'Fireball' };
const fxForeign = { kind: 'effect', id: 'effect_frost_nova', ref: { id: 'effect_frost_nova', sha256: SHA, libs: {}, branch: 'teams/X' }, met: true };
ok(cleanCard(fx) && !cleanCard(fx).ref, 'built-in card');
eq(cleanCard(fxForeign).ref.sha256, SHA, 'ref kept');
ok(cleanCard(fxForeign).met === true, 'met flag kept');
ok(cleanCard({ kind: 'creature', id: 'mon_x' }) === null && cleanCard({ kind: 'effect', id: 'skill_dodge' }) === null && cleanCard({ kind: 'effect', id: 'effect_<b>' }) === null, 'bad cards refused');
ok(cleanCard({ kind: 'effect', id: 'effect_x', ref: { id: 'effect_y', sha256: SHA } }).ref === undefined, 'a ref of another id is dropped');
ok(sameCard(fxForeign, { ...fxForeign, name: 'x' }) && !sameCard(fxForeign, { ...fxForeign, ref: { ...fxForeign.ref, sha256: SHA2 } }) && !sameCard(fx, fxForeign), 'card identity = kind + id + ref sha');
eq(cardKey(fx), 'effect:effect_fireball:', 'key');
{
  const seq = [0.1, 0.9, 0.5];
  let i = 0;
  const pr = pickTradePair([fx, fxForeign], [fx, { kind: 'skill', id: 'skill_dodge' }], () => seq[i++ % seq.length]);
  ok(pr && !sameCard(pr.give, pr.take), 'a pair never trades a card for itself');
  eq(pickTradePair([fx], [fx]), null, 'only identical cards → no pair');
  eq(pickTradePair([], [fx]), null, 'empty archive → no pair');
  const seen = new Set();
  for (let k = 0; k < 40; k++) { const q = pickTradePair([fx, fxForeign], [{ kind: 'skill', id: 'skill_dodge' }, { kind: 'effect', id: 'effect_haste' }]); seen.add(`${q.give.id}>${q.take.id}`); }
  ok(seen.size >= 3, `random pairs (${seen.size} of 4 seen)`);
}
ok(TRADE_ID.test(newTradeId('peer:player-1')) && TRADE_ID.test(newTradeId('peer:P-Agent2')), 'trade ids');

// ---- "I am searching for …"
const cat = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'assets', 'gamemodels', 'catalog.json'), 'utf8'));
{
  const eqk = questSubject(cat.quests.quest_barbarians_elders, () => 'Earthquake');
  eq([eqk?.kind, eqk?.id, eqk?.name], ['card', 'effect_earthquake', 'Earthquake'], 'quest needing an effect');
  const brute = questSubject(cat.quests.quest_empire_supply);
  eq([brute?.kind, brute?.tags], ['monster', ['brute', 'bruiser']], 'quest needing a tagged monster card');
  const any = questSubject(cat.quests.quest_orcs_trade_creature);
  eq([any?.kind, any?.tags], ['monster', []], 'any monster card');
  const c = searchCandidates({ cards: [{ id: 'effect_fireball', name: 'Fireball' }, { id: 'effect_fireball', name: 'Fireball' }], quests: [brute, eqk], elemsOf: () => ['elem_fire'] });
  eq(c.map(x => x.kind), ['monster', 'card', 'card'], 'quests first, cards once each');
  eq(searchCandidates({}).map(x => x.kind), ['any'], 'nothing → news');
  ok(/^I am searching for/.test(questionTemplate(c[0], (e) => e)) && /Fire/.test(questionTemplate(c[2], () => 'Fire')), 'question templates');
  const prompt = searchQuestionPrompt({ me: { name: 'Kestrel' }, them: { name: 'Anna' }, candidates: c });
  ok(prompt.includes('1. a monster') && prompt.includes('"choice"'), 'question prompt numbers the candidates');
  ok(factsAnswerPrompt({ speaker: 'Anna', question: 'q', factsText: 'I met a Brute.' }).includes('ONLY these facts'), 'answer prompt');
}
{
  const know = { me: { q: 0, r: 0 }, turn: 20,
    sightings: [{ creature_id: 'mon_rhox_brute', name: 'Rhox Brute', tags: ['brute'], q: 10, r: -2, turn: 15 }, { creature_id: 'mon_rat', name: 'Rat', tags: ['vermin'], q: 2, r: 0, turn: 19 }],
    dens: [{ name: 'Spider lair', q: -5, r: 5, broken: false }, { name: 'Old den', q: 1, r: 1, broken: true }],
    places: [{ kind: 'item', name: 'Ember Shrine', elem: 'Fire', elem_id: 'elem_fire', q: 3, r: 3 }, { kind: 'school', name: 'Academy', q: -8, r: 0 }] };
  const words = { compass: () => 'east', walkWords: (h) => `${h} hexes` };
  const fb = answerFacts({ kind: 'monster', tags: ['brute'] }, know);
  eq(fb.map(f => f.name), ['Rhox Brute'], 'a tagged monster: only matching sightings');
  eq(fb[0].ago, 5, 'turns since the sighting');
  ok(/I met a Rhox Brute 5 turns ago — east of here, 10 hexes \(10,-2\)\./.test(answerTemplate({ kind: 'monster' }, fb, know.me, words)), `answer words: ${answerTemplate({ kind: 'monster' }, fb, know.me, words)}`);
  const fa = answerFacts({ kind: 'monster', tags: [] }, know);
  ok(fa[0].name === 'Rat' && fa.some(f => f.kind === 'den' && f.name === 'Spider lair') && !fa.some(f => f.name === 'Old den'), 'any monster: newest first, then dens (not broken)');
  const fc = answerFacts({ kind: 'card', elems: ['elem_fire'] }, know);
  eq(fc.map(f => f.name), ['Ember Shrine', 'Academy'], 'a card: places of its element, then schools');
  eq(answerFacts({ kind: 'card', elems: ['elem_water'] }, know).map(f => f.kind), ['none', 'school'], 'no water place → "not seen" + the school');
  // swarm-1451: the answer must be about the element(s) ASKED, never another element's place
  const know2 = { ...know, places: [{ kind: 'item', name: 'Sphere of Fire', elem: 'Fire', elem_id: 'elem_fire', q: 1, r: 1 }, { kind: 'item', name: 'Void Scar', elem: 'Space', elem_id: 'elem_space', q: 2, r: 2 }], elemName: (e) => ({ elem_fire: 'Fire', elem_space: 'Space', elem_souls: 'Souls', elem_light: 'Light' })[e] };
  const ld = { kind: 'card', name: 'Light / Darkness', elems: ['elem_fire'], quest: 'The Secret of Light Darkness' };
  const tLd = answerTemplate(ld, answerFacts(ld, know2), know2.me, words);
  ok(/^Light \/ Darkness draws on Fire\. Sphere of Fire holds Fire power/.test(tLd), `the answer names the card's element first: ${tLd}`);
  ok(/power of Light \/ Darkness \(Fire\)/.test(questionTemplate(ld, (e) => know2.elemName(e))), 'the question names the element too');
  const ss = { kind: 'card', name: 'Banish', elems: ['elem_space', 'elem_souls'] };
  const tSs = answerTemplate(ss, answerFacts(ss, know2), know2.me, words);
  ok(/Void Scar holds Space power/.test(tSs) && /I have not seen a place of Souls power/.test(tSs) && !/Fire/.test(tSs), `each asked element: a place or "not seen", nothing else: ${tSs}`);
  const lt = { kind: 'card', name: 'Glow', elems: ['elem_light'] };
  const tLt = answerTemplate(lt, answerFacts(lt, { ...know2, places: know2.places }), know2.me, words);
  ok(/I have not seen a place of Light power/.test(tLt) && !/Fire|Space/.test(tLt), `nothing matching → says so, no other element: ${tLt}`);
  ok(/not met/.test(answerTemplate({ kind: 'monster', name: 'a dragon' }, [], know.me, words)), 'nothing known → says so');
  ok(factWords({ kind: 'guards', count: 2, fallen: 1 }, know.me, words) === '2 guardians still lair there, 1 fallen already.', 'guards fact without a hex');
}
{
  const parts = splitBalloon('word '.repeat(60), 90);
  ok(parts.length === 4 && parts.every(x => x.length <= 90), 'balloons ≤ 90 chars, ≤ 4');
  eq(splitBalloon('short line'), ['short line'], 'one balloon');
  eq(splitBalloon(''), [], 'empty');
}
// ---- the model call (fake server)
{
  const fake = (content, status = 200) => async (url, init) => { const b = JSON.parse(init.body); fake.last = b; return { ok: status === 200, status, json: async () => ({ choices: [{ message: { content } }] }) }; };
  let a = await askLine({ url: 'http://x', model: 'm' }, { system: 's', user: 'u', choices: 3, fetchImpl: fake('{"choice": 2, "line": "I am searching for a brute."}') });
  eq([a.choice, a.line], [2, 'I am searching for a brute.'], 'choice + line');
  ok(JSON.stringify(fake.last.response_format).includes('"enum":[1,2,3]'), 'the choice is an enum of the offered subjects');
  a = await askLine({ url: 'http://x' }, { system: 's', user: 'u', choices: 3, fetchImpl: fake('{"choice": 7, "line": "x"}') });
  ok(a.error === 'malformed answer', 'out-of-range choice refused');
  a = await askLine({ url: 'http://x' }, { system: 's', user: 'u', fetchImpl: fake('{"line": "<b>hi</b>"}') });
  eq(a.line, 'b hi /b', 'markup stripped');
  a = await askLine({ url: 'http://x' }, { system: 's', user: 'u', fetchImpl: fake('', 503) });
  eq(a.error, 'http 503 (empty body)', 'http error');
  a = await askLine({ url: 'http://x' }, { system: 's', user: 'u', fetchImpl: async () => ({ ok: false, status: 404, text: async () => '{"ok":false,"error":"no such service"}' }) });
  eq(a.error, 'http 404 (body: {"ok":false,"error":"no such service"})', 'the server body is kept (gate route vs model)');
  a = await askLine({ url: 'http://x' }, { system: 's', user: 'u', fetchImpl: async () => ({ ok: false, status: 404, text: async () => '', headers: new Map([['content-type', 'text/plain; charset=utf-8'], ['server', 'Caddy']]) }) });
  eq(a.error, 'http 404 (empty body; content-type text/plain, server Caddy)', 'an empty 404: content-type + server say who answered');
  a = await askLine({ url: 'http://x' }, { system: 's', user: 'u', fetchImpl: async () => { throw Object.assign(new Error('x'), { cause: { code: 'ECONNREFUSED' } }); } });
  eq(a.error, 'ECONNREFUSED', 'down');
  eq(await askLine({ url: '' }, { system: 's', user: 'u' }), null, 'no url → null');
}
{
  let t = 0;
  const g = createRateGate(2, 1000, () => t);
  ok(g('a') && g('a') && !g('a') && g('b'), 'rate gate per key');
  t = 1500; ok(g('a'), 'gate reopens');
}

// ---- profile trades: once per trade id, refs kept, nothing duplicated
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parley-check-'));
  const file = path.join(dir, 'profile.json');
  const mk = (id, cards) => ({ id, name: id, cards: cards.map((c, i) => ({ uid: `u${id}${i}`, where: 'archive', ...c })), actions: {} });
  saveProfile({ version: 1, team_name: 'T', team_order: ['A', 'B'], characters: [mk('A', [fx, { kind: 'skill', id: 'skill_dodge', where: 'deck' }]), mk('B', [fxForeign])] }, file);
  eq(archiveCardsOf(loadProfile(file), 'A').map(c => c.id), ['effect_fireball'], 'archive cards only (a deck card is not offered)');
  eq(archiveCardsOf(loadProfile(file), 'B')[0].ref.sha256, SHA, 'archive card keeps its ref');
  const tid = 'tr_check_abcdef12';
  // A gives Fireball, takes Frost Nova (foreign, met); B the mirror
  const ra = tradeArchivedCard(file, 'A', { tid, give: fx, take: cleanCard(fxForeign), from: 'B' });
  const rb = tradeArchivedCard(file, 'B', { tid, give: cleanCard(fxForeign), take: fx, from: 'A' });
  ok(ra.ok && rb.ok && !ra.dup && !rb.dup, 'both sides applied');
  const p1 = loadProfile(file);
  const A = p1.characters.find(c => c.id === 'A'), B = p1.characters.find(c => c.id === 'B');
  eq(A.cards.filter(c => c.where === 'archive').map(c => c.id), ['effect_frost_nova'], 'A: Fireball out, Frost Nova in');
  eq(B.cards.filter(c => c.where === 'archive').map(c => c.id), ['effect_fireball'], 'B: the mirror');
  const got = A.cards.find(c => c.id === 'effect_frost_nova');
  ok(got.ref?.sha256 === SHA && got.source?.sha256 === SHA && got.met === true && got.traded === true && got.new === true && /^trade: B/.test(got.from), 'the received card keeps ref / source / met, glows new');
  ok(A.cards.some(c => c.id === 'skill_dodge' && c.where === 'deck'), 'deck untouched');
  // the same message again: a no-op
  const again = tradeArchivedCard(file, 'A', { tid, give: fx, take: cleanCard(fxForeign), from: 'B' });
  ok(again.ok && again.dup, 'a repeated trade id is a no-op');
  const p2 = loadProfile(file);
  eq(p2.characters.find(c => c.id === 'A').cards.filter(c => c.where === 'archive').length, 1, 'no duplicate card after the repeat');
  ok(p2.characters.find(c => c.id === 'A').trades.includes(tid), 'the trade id is kept');
  // a card no longer there: refused, nothing changes
  const gone = tradeArchivedCard(file, 'A', { tid: 'tr_check_other123', give: fx, take: { kind: 'skill', id: 'skill_dodge' }, from: 'B' });
  ok(!gone.ok && /no longer/.test(gone.why), 'the given card must still be in the archive');
  eq(JSON.stringify(loadProfile(file).characters.find(c => c.id === 'A').cards), JSON.stringify(p2.characters.find(c => c.id === 'A').cards), 'refused trade changes nothing');
  ok(!tradeArchivedCard(file, 'A', { tid: 'tr_check_bad12345', give: got, take: { kind: 'creature', id: 'mon_x' } }).ok, 'only skills / effects come in');
  ok(sameArchiveCard(got, cleanCard(fxForeign)), 'profile and wire identity agree');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- bot parleys: templates only (user 2026-11-29); a human's: 8B local → 8B remote → 1.7B → template
{
  const cfgs = [{ tag: '8B' }, { tag: '8B (remote)' }, { tag: 'qwen-1.7b' }];
  eq(parleyModels(cfgs, { bot: true }), [], 'a bot-started parley calls no model');
  eq(parleyModels(cfgs, {}).map(c => c.tag), ['8B', '8B (remote)', 'qwen-1.7b'], 'a human-started parley keeps the model order');
  let calls = 0;
  const spy = async () => { calls++; return { ok: true, json: async () => ({ choices: [{ message: { content: '{"line":"x"}' } }] }) }; };
  for (const c of parleyModels([{ url: 'http://x' }], { bot: true })) await askLine(c, { system: 's', user: 'u', fetchImpl: spy });
  eq(calls, 0, 'no request leaves for a bot parley (the question / answer stay the templates)');
  ok(/^I am searching for/.test(questionTemplate({ kind: 'monster', name: 'a brute', tags: ['brute'] }, (e) => e)), "the bot's question is the template");
}
// ---- a bot talk a player overhears (within 5 hexes): ONE batched model call on the player's node; far → no call
{
  const peers = [
    { peer_id: 'peer:human', watcher: '1', life: 5, tile_q: 3, tile_r: 0 },
    { peer_id: 'peer:far', watcher: '1', life: 5, tile_q: 30, tile_r: 0 },
    { peer_id: 'peer:botc', watcher: '', life: 5, tile_q: 1, tile_r: 0 },
    { peer_id: 'peer:merc', watcher: '1', owner_peer_id: 'peer:human', life: 3, tile_q: 2, tile_r: 0 },
  ];
  const a = { peer_id: 'peer:botA', q: 0, r: 0 }, b = { peer_id: 'peer:botB', q: 1, r: 1 };
  eq(watchersNear(peers, a, b), ['peer:human'], 'a watched hero within 5 hears it (not a far one, a bot, a follower)');
  eq(watchersNear(peers, { peer_id: 'x', q: 50, r: 50 }, null), [], 'nobody near → nobody');
  eq(OVERHEAR_RADIUS, 5, 'radius 5');
  const L = [
    { id: 's1:q', who: 'peer:botA', name: 'Ash', kind: 'question', text: 'I am searching for a brute.' },
    { id: 's1:a', who: 'peer:botB', name: 'Bree', kind: 'answer', text: 'I met a Rhox Brute 5 turns ago — east of here, 10 hexes (10,-2).' },
    { id: 'tr1:o', who: 'peer:botA', name: 'Ash', kind: 'trade', text: 'Trade me Haste for Fireball?' },
    { id: 'tr1:a', who: 'peer:botB', name: 'Bree', kind: 'trade_answer', text: 'No.' },
  ].map(cleanOverheard);
  ok(L.every(Boolean) && cleanOverheard({ id: '', who: 'x', text: 'y' }) === null && cleanOverheard({ id: 'a', who: 'x', text: '<b>' }).text === 'b', 'overheard lines cleaned');
  ok(bulkLinesPrompt(L).includes('s1:q') && bulkLinesPrompt(L).includes('tr1:a'), 'one prompt lists every line id');
  let calls = 0, lastBody = null;
  const fetchOk = async (u, init) => { calls++; lastBody = JSON.parse(init.body); return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ lines: L.map(l => ({ id: l.id, text: `~${l.text}` })).slice(0, 3) }) } }] }) }; };
  const fetchBad = async () => { calls++; return { ok: true, json: async () => ({ choices: [{ message: { content: 'not json at all' } }] }) }; };
  const mk = (fetchImpl, out) => createLineBatcher({ windowMs: 10_000, setTimer: () => null, clearTimer: () => {},
    phrase: async (lines) => (await askLines({ url: 'http://x' }, { system: 's', lines, fetchImpl }))?.texts || null, emit: (ls) => out.push(...ls) });
  // near: two talks' lines (search + trade) arrive in the window → one call
  const out = [], bt = mk(fetchOk, out);
  bt.add(L.slice(0, 2)); bt.add(L.slice(2));
  await bt.flush();
  eq(calls, 1, 'two bot talks near the player → ONE model request');
  ok(JSON.stringify(lastBody.response_format).includes('"minItems":4') && JSON.stringify(lastBody.response_format).includes('"enum":["s1:q","s1:a","tr1:o","tr1:a"]'), 'the schema: an array, one entry per line id');
  eq(out.map(l => l.text), ['~I am searching for a brute.', '~I met a Rhox Brute 5 turns ago — east of here, 10 hexes (10,-2).', '~Trade me Haste for Fireball?', 'No.'], 'phrased lines; a line the model missed keeps its template');
  ok(out[0].phrased && !out[3].phrased && out.every(l => l.who && l.template), 'each line keeps its speaker and template');
  // the batch answer does not parse → every line is its template, still one call
  calls = 0;
  const out2 = [], bt2 = mk(fetchBad, out2);
  bt2.add(L); await bt2.flush();
  eq([calls, out2.map(l => l.text)], [1, L.map(l => l.text)], 'a batch parse failure → the templates');
  eq((await askLines({ url: 'http://x' }, { system: 's', lines: L, fetchImpl: fetchBad })).error, 'malformed answer', 'askLines: malformed');
  const echo = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ lines: [{ id: 'tr1:o', text: 'P-Rune (trade): Trade me Artifice?' }] }) } }] }) });
  eq((await askLines({ url: 'http://x' }, { system: 's', lines: L, fetchImpl: echo })).texts.get('tr1:o'), 'Trade me Artifice?', 'an echoed "Name (kind):" prefix is cut');
  // far: no watcher near → the bot sends nothing, so no call at all
  calls = 0;
  const to = watchersNear(peers, { peer_id: 'peer:botA', q: -40, r: 0 }, { peer_id: 'peer:botB', q: -41, r: 0 });
  if (to.length) { const bt3 = mk(fetchOk, []); bt3.add(L); await bt3.flush(); }
  eq([to.length, calls], [0, 0], 'a bot talk far from every player → no call (templates only)');
  // the maxLines cap flushes at once
  let flushed = 0;
  const bt4 = createLineBatcher({ windowMs: 10_000, maxLines: 2, setTimer: () => null, clearTimer: () => {}, phrase: async () => null, emit: () => { flushed++; } });
  await bt4.add(L.slice(0, 2));
  eq(flushed, 1, 'a full batch goes at once');
}
// ---- the saved ally command ("a unit stays in the state last ordered"), the "Full back!" label
{
  eq(FOLLOW_CMD_ASK.fallback, 'Full back!', 'the label is "Full back!" (id stays fallback)');
  ok(!JSON.stringify(FOLLOW_CMD_SAY).includes('Fall back') && !Object.values(FOLLOW_CMD_ASK).includes('Fall back!'), 'no "Fall back" left in what the player sees');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parley-orders-'));
  const f = path.join(dir, 'dim-x', orderFileName('unit_peer:player-1_npc/merc'));
  eq(loadOrder(f), '', 'never ordered → nothing (the caller defaults to follow)');
  ok(saveOrder(f, 'hold') && loadOrder(f) === 'hold', 'saved → restored');
  ok(saveOrder(f, 'fallback') && loadOrder(f) === 'fallback', 'the last order wins');
  ok(!saveOrder(f, 'bogus') && loadOrder(f) === 'fallback', 'an unknown order is not saved');
  ok(!/[:/]/.test(orderFileName('unit_peer:player-1_npc/merc')), 'a safe file name');
  const pf = path.join(dir, 'profile.json');
  saveProfile({ version: 1, team_name: 'T', team_order: ['H'], characters: [{ id: 'H', name: 'H', cards: [], actions: {} }] }, pf);
  ok(setFollowOrder(pf, 'H', 'hold') && loadProfile(pf).characters[0].follow_cmd === 'hold', 'a hero\'s command is kept in its profile character');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- half-done trades: write-ahead records, reconcile by trade id (crash after every step, either side)
{
  const T = (m, t) => tradeNext(m, t);
  eq([T('offered', 'none'), T('reserved', 'void'), T('reserved', 'offered'), T('offered', 'reserved'), T('reserved', 'applied'), T('offered', 'applied')], ['void', 'void', 'drive', 'wait', 'apply', 'apply'], 'tradeNext: nothing applied');
  eq([T('applied', 'none'), T('applied', 'void'), T('applied', 'reserved'), T('applied', 'applied'), T('applied', 'settled')], ['revert', 'revert', 'wait', 'settle', 'settle'], 'tradeNext: my half applied');
  eq([T('applied', 'unreachable'), T('reserved', 'unreachable'), T('reserved', 'asked'), T('offered', 'busy')], ['wait', 'wait', 'wait', 'wait'], 'tradeNext: counterpart away / busy → wait');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parley-trades-'));
  const FX = { kind: 'effect', id: 'effect_fireball' }, FN = { kind: 'effect', id: 'effect_frost_nova', ref: { id: 'effect_frost_nova', sha256: SHA, libs: {}, branch: 'teams/B' }, met: true };
  let k = 0;
  // two players, two profile files: O offers Fireball for A's (foreign) Frost Nova
  const setup = () => {
    k++;
    const O = path.join(dir, `O${k}.json`), A = path.join(dir, `A${k}.json`);
    saveProfile({ version: 1, team_name: 'TO', team_order: ['o'], characters: [{ id: 'o', name: 'O', cards: [{ uid: 'o1', where: 'archive', ...FX }, { uid: 'o2', where: 'archive', kind: 'skill', id: 'skill_dodge' }], actions: {} }] }, O);
    saveProfile({ version: 1, team_name: 'TA', team_order: ['a'], characters: [{ id: 'a', name: 'A', cards: [{ uid: 'a1', where: 'archive', ...FN, ref: FN.ref, source: { ...FN.ref, kind: 'effect' } }], actions: {} }] }, A);
    return { O: { file: O, id: 'o' }, A: { file: A, id: 'a' }, tid: `tr_sim${k}_abcdef12` };
  };
  const ch = (S) => characterOf(loadProfile(S.file), S.id);
  const st = (S, tid) => tradeStateOf(ch(S), tid);
  const rec = (S, tid) => pendingTradesOf(ch(S)).find(r => r.tid === tid) || null;
  // the protocol, one write per step (what peer.mjs does): 1 O offers, 2 A accepts, 3 O applies (commit), 4 A applies,
  // 5 O settles (A's status), 6 A settles
  const steps = (w) => [
    () => tradeBegin(w.O.file, 'o', { tid: w.tid, role: 'offer', peer: 'peer:A', peer_char: 'TA/a', name: 'A', give: FX, take: cleanCard(FN) }),
    () => tradeBegin(w.A.file, 'a', { tid: w.tid, role: 'accept', peer: 'peer:O', peer_char: 'TO/o', name: 'O', give: cleanCard(FN), take: FX }),
    () => tradeApply(w.O.file, 'o', w.tid, { from: 'A' }),
    () => tradeApply(w.A.file, 'a', w.tid, { from: 'O' }),
    () => tradeSettle(w.O.file, 'o', w.tid),
    () => tradeSettle(w.A.file, 'a', w.tid),
  ];
  // one side's step on a reconcile (peer.mjs tradeAct): apply that fails (card gone) voids
  const act = (S, w, a) => {
    if (a === 'apply') { const r = tradeApply(S.file, S.id, w.tid); if (!r.ok) tradeVoid(S.file, S.id, w.tid); }
    else if (a === 'revert') tradeRevert(S.file, S.id, w.tid);
    else if (a === 'void') tradeVoid(S.file, S.id, w.tid);
    else if (a === 'settle') tradeSettle(S.file, S.id, w.tid);
    else if (a === 'drive') {   // the accepter re-sends trade_accept: the offerer applies (if still offered), then the accepter
      if (st(w.O, w.tid) === 'offered') tradeApply(w.O.file, 'o', w.tid);
      if (st(w.O, w.tid) === 'applied') act(w.A, w, 'apply');
    }
  };
  // trade_status from X to Y (Y's handler acts first, then X on Y's answer); `away` = Y unreachable
  const status = (X, Y, w, away = false) => {
    const mine = st(X, w.tid);
    if (!rec(X, w.tid)) return 'no record';
    let theirs;
    if (away) theirs = 'unreachable';
    else {
      if (!rec(Y, w.tid)) { if (st(Y, w.tid) === 'none') tradeVoid(Y.file, Y.id, w.tid); }
      else { const a = tradeNext(st(Y, w.tid), mine); if (a !== 'wait') act(Y, w, a); }
      theirs = st(Y, w.tid);
    }
    const a = tradeNext(st(X, w.tid), theirs);
    if (a !== 'wait') act(X, w, a);
    return a;
  };
  const reconcile = (w, order = ['O', 'A']) => { for (let i = 0; i < 4; i++) for (const s of order) { const X = w[s], Y = w[s === 'O' ? 'A' : 'O']; status(X, Y, w); } };
  const arch = (S) => ch(S).cards.filter(c => c.where === 'archive').map(c => c.id).sort().join(',');
  const count = (w, id) => [w.O, w.A].reduce((a, S) => a + ch(S).cards.filter(c => c.id === id).length, 0);
  const swapped = (w) => arch(w.O) === 'effect_frost_nova,skill_dodge' && arch(w.A) === 'effect_fireball';
  const unchanged = (w) => arch(w.O) === 'effect_fireball,skill_dodge' && arch(w.A) === 'effect_frost_nova';
  const clean = (w) => !rec(w.O, w.tid) && !rec(w.A, w.tid) && ![w.O, w.A].some(S => ch(S).cards.some(c => c.trade_hold));
  // a crash after step c (0 = before anything) on whichever side wrote it, then both are in a game again
  const expect = ['unchanged', 'unchanged', 'swapped', 'swapped', 'swapped', 'swapped', 'swapped'];
  for (let c = 0; c <= 6; c++) for (const order of [['O', 'A'], ['A', 'O']]) {
    const w = setup(), S = steps(w);
    for (let i = 0; i < c; i++) ok(S[i]().ok, `crash after ${c}: step ${i + 1} ok`);
    if (c === 3) ok(count(w, 'effect_frost_nova') === 2 && count(w, 'effect_fireball') === 0 && ch(w.O).cards.find(x => x.id === 'effect_frost_nova').trade_hold === w.tid, 'only one profile changed: the received card is held');
    reconcile(w, order);
    const got = swapped(w) ? 'swapped' : unchanged(w) ? 'unchanged' : `broken: O ${arch(w.O)} / A ${arch(w.A)}`;
    eq(got, expect[c], `crash after step ${c}, ${order[0]} reconciles first`);
    ok(count(w, 'effect_fireball') === 1 && count(w, 'effect_frost_nova') === 1, `crash after step ${c}: nothing duplicated, nothing lost`);
    ok(clean(w), `crash after step ${c}: no pending record, no held card`);
    if (expect[c] === 'swapped') {
      const fn = ch(w.O).cards.find(x => x.id === 'effect_frost_nova');
      ok(fn.ref?.sha256 === SHA && fn.met === true && fn.traded === true, `crash after step ${c}: the foreign card keeps its ref`);
    }
    // a repeat of everything: no change
    const before = JSON.stringify([ch(w.O).cards, ch(w.A).cards]);
    for (const f of S.slice(0, c)) f();   // every message already sent, again
    reconcile(w); tradeRevert(w.O.file, 'o', w.tid); tradeApply(w.A.file, 'a', w.tid);
    eq(JSON.stringify([ch(w.O).cards, ch(w.A).cards]), before, `crash after step ${c}: repeated messages change nothing`);
  }
  // the counterpart applied nothing and cannot (its card went another way): the side that gave gets its card back
  {
    const w = setup(), S = steps(w);
    S[0](); S[1](); S[2]();
    // A's card vanishes outside the trade (another device's edit) — A's apply fails, A voids, O reverts
    const pA = loadProfile(w.A.file); characterOf(pA, 'a').cards = []; saveProfile(pA, w.A.file);
    reconcile(w, ['A', 'O']);
    eq(arch(w.O), 'effect_fireball,skill_dodge', 'counterpart cannot finish → my card is back');
    ok(!ch(w.O).cards.some(x => x.id === 'effect_frost_nova') && ch(w.O).cards.find(x => x.id === 'effect_fireball').returned === true, 'their card is out again, mine marked returned');
    ok(clean(w) && st(w.O, w.tid) === 'void' && st(w.A, w.tid) === 'void', 'both void');
  }
  // the counterpart lost the record (fresh profile): it tombstones the id, I revert
  {
    const w = setup(), S = steps(w);
    S[0](); S[2] = () => { const p = loadProfile(w.O.file); const c = characterOf(p, 'o'); c.pending_trades[0].state = 'offered'; saveProfile(p, w.O.file); return { ok: true }; };
    tradeApply(w.O.file, 'o', w.tid);
    eq(status(w.O, w.A, w), 'revert', 'unknown to them → I revert');
    ok(unchanged(w) && st(w.A, w.tid) === 'void', 'cards back; they will never apply it');
    ok(!tradeBegin(w.A.file, 'a', { tid: w.tid, role: 'accept', give: cleanCard(FN), take: FX }).ok, 'a tombstoned trade id cannot start again');
  }
  // counterpart gone for good: stays pending, the card stays held (not tradeable, not consumable)
  {
    const w = setup(), S = steps(w);
    S[0](); S[1]();
    for (let i = 0; i < 3; i++) eq(status(w.A, w.O, w, true), 'wait', 'unreachable → wait');
    ok(st(w.A, w.tid) === 'reserved' && rec(w.A, w.tid), 'still pending');
    eq(archiveCardsOf(loadProfile(w.A.file), 'a').length, 0, 'a held card is not offered for trade');
    eq(removeArchivedCard(w.A.file, 'a', FN), null, 'a held card is not consumed by a quest');
    ok(!tradeBegin(w.A.file, 'a', { tid: 'tr_other_abcdef12', role: 'accept', give: cleanCard(FN), take: FX }).ok, 'a held card cannot enter a second trade');
    ok(!tradeVoid(w.O.file, 'o', 'tr_sim_unknown1').dup, 'void of an unknown id tombstones it');
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

if (fails) { console.log(`${fails} of ${n} parley checks FAILED`); process.exit(1); }
console.log(`all parley checks passed (${n})`);
