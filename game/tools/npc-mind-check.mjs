#!/usr/bin/env node
// Oracles for js/behaviour.js (team pattern, NPC personality ±2 steps) and npc-mind.mjs (facts, tales and lies,
// contradictions, GateKeeper intel, quizzes, profiles) — user 2026-12-06. Pure.   node tools/npc-mind-check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setVillageCatalog, villageRep, diplomacyLedger, villageRelation, pairKey } from '../js/villages.js';
import { behaviourReady, raceStep, personaCandidates, teamPattern, npcPersona, npcBehaviour, behaviourLine } from '../js/behaviour.js';
import { MIND, interestKinds, gullibilityOf, heroFacts, informOutcome, informEdit, informAdjust, INFORM_CONTRA, intelOptions, intelEditId, quizScore, quizFallback, parseQuiz, quizSchema, quizPrompt, profileFallback, profileSchema, parseProfile, parseMind, MIND_LINES, DEFAULT_LINES, MIND_QUIZZES, MIND_REGEN_TURNS, MIND_NEAR, MIND_FACTS_BATCH, INFO_SYSTEM, infoPrompt, parseInfo, reactSchema, parseReactions, quizId, slotsFree, seeded } from '../npc-mind.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const cat = JSON.parse(fs.readFileSync(path.resolve(HERE, '../../assets/gamemodels/catalog.json'), 'utf8'));
setVillageCatalog(cat);
let fails = 0;
const eq = (label, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { fails++; console.log(`FAIL ${label}: got ${a}, want ${b}`); } else console.log(`ok   ${label}`); };
const led = (id, edits) => ({ peer_id: id, world_edits_json: JSON.stringify(edits) });

// ---- behaviour.js
eq('behaviours in the catalog', [behaviourReady(), Object.keys(cat.behaviours.races).length, Object.values(cat.behaviours.patterns).every(l => l.length === 4), cat.behaviours.personas.length], [true, 16, true, 16]);
eq('a race step is its alignment rank', [raceStep('race_undead'), raceStep('race_high_elves'), raceStep('race_orcs')], [1, 16, 9]);   // orcs 55 % = the 9th anchor
eq('candidates: k±2, 3 at the ends', [personaCandidates('race_undead').map(p => p.step), personaCandidates('race_high_elves').map(p => p.step), personaCandidates('race_orcs').map(p => p.step)], [[1, 2, 3], [14, 15, 16], [7, 8, 9, 10, 11]]);
const v = { id: 'vil:3,4', race: 'race_orcs', team: 'Gutrot Camp', q: 0, r: 0 }, v2 = { ...v, id: 'vil:9,9' };
eq('the team pattern: one of its race, the same every time', [teamPattern('s', v)?.race, teamPattern('s', v)?.name === teamPattern('s', v)?.name], ['race_orcs', true]);
const pats = new Set(Array.from({ length: 40 }, (_, i) => teamPattern(`s${i}`, v).name));
eq('the 4 patterns all used over seeds', pats.size, 4);
const pers = new Set(Array.from({ length: 60 }, (_, i) => npcPersona('s', v, `vil_3_4_r${i}`).step));
eq('NPC personas: all 5 candidates over a village, a reborn one keeps its own', [pers.size, npcPersona('s', v, 'vil_3_4_r2').step === npcPersona('s', v, 'vil_3_4_r2_g3').step], [5, true]);
const B = npcBehaviour('s', v, 'vil_3_4_r1');
eq('npcBehaviour bundles race, pattern, persona', [!!B.race?.summary, !!B.pattern?.name, Number.isInteger(B.persona?.step)], [true, true, true]);
eq('a line from the race phrases', behaviourLine(B, 2).length > 3, true);

// ---- facts and tales
const K = { dens: [{ id: 'den:5,5', name: 'Goblin lair', dir: 'north', hexes: 12, broken: false }], monsters: [{ name: 'Harpy', dir: 'east', hexes: 8 }],
  raids: [{ id: 'vil:9,9:1', team: 'Frostshade Village', target: 'Lair (Goblin)' }], villages: [{ id: 'vil:9,9', team: 'Frostshade Village', race_name: 'High Elves', dir: 'west', hexes: 90 }, { id: v.id, team: v.team }], quests: [{ id: 'q1', name: 'Rat hunt', giver: 'Gutrot Camp' }] };
const F = heroFacts(K, v, { b: B });
eq('facts: none about the village I talk to, at most facts_max', [F.some(f => f.subject === `vil:${v.id}`), F.length <= MIND.facts_max, F.length], [false, true, 5]);
eq('the orcs want loot first (dens / monsters before quests)', ['den', 'monster'].includes(interestKinds(B)[0]), true);
eq('told already → left out', heroFacts(K, v, { b: B, already: new Set(['den:den:5,5']) }).some(f => f.subject === 'den:den:5,5'), false);
const den = F.find(f => f.kind === 'den');
eq('a den: verifiable, its lie the opposite claim', [den.ver, den.truth.claim, den.lie.claim], [1, 'standing', 'broken']);
eq('a raid on someone else: the lie says it comes for YOU', F.find(f => f.kind === 'raid').lie.text.includes('YOU'), true);
eq('the truth is always believed; interest pays more', [informOutcome({ b: B, fact: den, lie: false, rnd: 0.99 }).d, informOutcome({ b: B, fact: F.find(f => f.kind === 'quest'), lie: false, rnd: 0 }).d], [MIND.inform_interest, MIND.inform_gain]);
const g = gullibilityOf(B);
eq('a lie: believed under its gullibility, else −2', [informOutcome({ b: B, fact: den, lie: true, rnd: g - 0.01 }).believed, informOutcome({ b: B, fact: den, lie: true, rnd: g + 0.01 }).d], [true, MIND.inform_doubt]);
// ---- contradictions → villageRep
const tA = informEdit({ vid: v.id, fact: den, lie: false, d: 3, turn: 5 }), tB = informEdit({ vid: v.id, fact: den, lie: true, d: 3, turn: 6 });
const L1 = [led('peer:a', [tA]), led('peer:b', [tB])];
eq('verifiable contradiction: the liar loses its gain + 5, the truthful keeps', [informAdjust(L1, v.id).get('peer:a') || 0, informAdjust(L1, v.id).get('peer:b')], [0, -(3 + INFORM_CONTRA)]);
const mon = F.find(f => f.kind === 'monster');
const L2 = [led('peer:a', [informEdit({ vid: v.id, fact: mon, lie: false, d: 3, turn: 5 })]), led('peer:b', [informEdit({ vid: v.id, fact: mon, lie: true, d: 1, turn: 6 })])];
eq('unverifiable contradiction: both lose their gains', [informAdjust(L2, v.id).get('peer:a'), informAdjust(L2, v.id).get('peer:b')], [-3, -1]);
eq('no contradiction for one hero or the same claim', [informAdjust([led('peer:a', [tA, tB])], v.id).size, informAdjust([led('peer:a', [tA]), led('peer:c', [{ ...tA }])], v.id).size], [0, 0]);
const vv = { ...v, reputation: cat.villages.vil_orcs.reputation };
const r0 = villageRep('s', vv, 'peer:b', [led('peer:b', [])]);
eq('villageRep: a believed tale +3, then caught lying −5 more', [villageRep('s', vv, 'peer:b', [led('peer:b', [tB])]) - r0, villageRep('s', vv, 'peer:b', L1) - r0], [3, -INFORM_CONTRA]);
// ---- the GateKeeper's intel
const fr = { id: 'vil:9,9', team: 'Frostshade Village', race: 'race_high_elves' };
const rel = villageRelation(vv, fr);
const io = intelOptions(vv, fr, rel);
eq('intel: attack under 50 is the truth, attack −10 / trade +5', [io.map(o => o.claim), io.find(o => !o.lie).claim, io.map(o => o.d)], [['attack', 'trade'], rel < 50 ? 'attack' : 'trade', [-10, 5]]);
const ie = { id: intelEditId(pairKey(vv.id, fr.id), vv.id, 120), v: vv.id, v2: fr.id, d: -10 };
eq('an intel edit moves the two villages (diplomacyLedger)', villageRelation(vv, fr, diplomacyLedger([led('peer:a', [ie])])) - rel, rel >= 10 ? -10 : -rel);
eq('once per pair per 50 turns', [intelEditId('a|b', 'a', 120), intelEditId('a|b', 'a', 149), intelEditId('a|b', 'a', 150)], ['vintel:a|b:a:2', 'vintel:a|b:a:2', 'vintel:a|b:a:3']);
// ---- quizzes
const others = Object.entries(cat.behaviours.races).filter(([r]) => r !== 'race_orcs').map(([, m]) => m);
const ways = Object.entries(cat.behaviours.patterns).filter(([r]) => r !== 'race_orcs').flatMap(([, l]) => l);
const Q = quizFallback(B, others, 's:quiz', ways);
eq("Q2: the pattern's first priority, the wrong ones other villages' (no \"I do it for …\")", [Q.questions[1].answers[Q.questions[1].correct - 1], Q.questions[1].answers.every(a => !/^I do it for/.test(a))], [`${B.pattern.priorities[0].charAt(0).toUpperCase()}${B.pattern.priorities[0].slice(1)}.`, true]);
eq('fallback quiz: 2 questions × 3 answers (2026-12-23), one right, emoji marked', [Q.questions.length, Q.questions.every(q => q.answers.length === 3 && new Set(q.answers).size === 3 && q.correct >= 1 && q.correct <= 3), /🧩/.test(Q.questions[0].q), /🎭/.test(Q.questions[1].q)], [2, true, true, true]);
eq('Q1 right answer is from the race model', [...B.race.values, ...B.race.fears].map(x => x.toLowerCase()).includes(Q.questions[0].answers[Q.questions[0].correct - 1].toLowerCase()), true);
eq('the same seed, the same quiz', JSON.stringify(quizFallback(B, others, 's:quiz', ways)) === JSON.stringify(Q), true);
const c1 = Q.questions[0].correct, c2 = Q.questions[1].correct, w = (c) => (c % 4) + 1;
eq('all-or-nothing: +5 / 0 / 0 (2026-12-23: no penalty)', [quizScore(Q, [c1, c2]), quizScore(Q, [c1, w(c2)]), quizScore(Q, [w(c1), c2]), quizScore(Q, [w(c1), w(c2)])], [5, 0, 0, 0]);
eq('an 8B quiz parses only when whole', [!!parseQuiz({ questions: Q.questions }), parseQuiz({ questions: [Q.questions[0]] }), parseQuiz({ questions: [Q.questions[0], { ...Q.questions[1], correct: 7 }] })], [true, null, null]);
eq('the quiz schema: 2 × 3', [quizSchema().properties.questions.minItems, quizSchema().properties.questions.items.properties.answers.minItems], [2, 3]);
// ---- profiles
const P = profileFallback(B, 1);
eq('a profile without the 8B: greeting, 3 interests, 3 goods, a question', [!!P.greeting, P.interests.length, P.goods.length, /\?/.test(P.ask)], [true, 3, 3, true]);
eq('an 8B profile parses only when whole', [!!parseProfile({ greeting: 'Oi! 💰', ask: 'Where loot?', interests: ['a', 'b', 'c'], goods: ['x', 'y', 'z'] }), parseProfile({ greeting: 'Oi', ask: '', interests: [], goods: [] })], [true, null]);
eq('lines: the defaults without the 8B, missing ones filled', [Object.keys(P.lines).sort(), parseProfile({ greeting: 'Oi! 💰', ask: 'Where loot?', interests: ['a', 'b', 'c'], goods: ['x', 'y', 'z'], lines: { eager: 'WAAAGH! 🪓' } }).lines.eager, parseProfile({ greeting: 'Oi! 💰', ask: 'Where loot?', interests: ['a', 'b', 'c'], goods: ['x', 'y', 'z'] }).lines.doubt], [[...MIND_LINES].sort(), 'WAAAGH! 🪓', DEFAULT_LINES.doubt]);
eq('the profile schema asks for every line', profileSchema().properties.lines.required, MIND_LINES);
const mind = { v: 1, profile: { ...parseProfile({ greeting: 'Oi! 💰', ask: 'Where loot?', interests: ['a', 'b', 'c'], goods: ['x', 'y', 'z'] }) }, quizzes: [Q, { questions: [Q.questions[0]] }, Q] };
eq('parseMind: whole profile, good quizzes only, at most MIND_QUIZZES', [parseMind(mind)?.quizzes.length, parseMind(JSON.parse(JSON.stringify(mind)))?.profile.by, parseMind({ profile: { greeting: '' }, quizzes: [Q] })], [MIND_QUIZZES, '8B', null]);
eq('a quiz prompt names its theme', /The legend: the first forge\./.test(quizPrompt(B, { theme: 'the first forge' })), true);
// ---- lazy minds (2026-12-07): info, answers to news, quiz ids, the 8B's free check
eq('info: 1–3 items, cleaned', [parseInfo({ items: ['a 🪓', ' b ', '', 'c', 'd'] }), parseInfo({ items: [] })], [['a 🪓', 'b', 'c'], null]);
eq('an info prompt marks hearsay and forbids inventing', [/maybe untrue/.test(infoPrompt(B, { facts: [{ text: 'x', hearsay: true }] })), /invent no places/.test(INFO_SYSTEM)], [true, true]);
const RR = parseReactions({ reactions: [{ subject: 'den:1,2', truth: 't', believed: 'b', doubt: 'd' }, { subject: 'den:9,9', truth: 't', believed: 'b', doubt: 'd' }, { subject: 'mon:X', truth: 't', believed: '', doubt: 'd' }] }, ['den:1,2', 'mon:X']);
eq('answers to news: only the asked subjects, all three replies', RR, { 'den:1,2': { truth: 't', believed: 'b', doubt: 'd' } });
eq('the answers schema: up to the batch', [reactSchema(3).properties.reactions.maxItems, reactSchema().properties.reactions.maxItems], [3, MIND_FACTS_BATCH]);
eq('a quiz id: its words, stable, another quiz another id', [quizId(Q) === quizId(JSON.parse(JSON.stringify(Q))), quizId(Q) !== quizId(quizFallback(B, others, 's:quiz2', ways)), /^q[0-9a-z]+$/.test(quizId(Q))], [true, true, true]);
const full = parseMind({ ver: 7, profile: mind.profile, quizzes: [Q], info: ['x 🪓'], reactions: { 'den:1,2': { truth: 't', believed: 'b', doubt: 'd' }, bad: { truth: 't' } } });
eq('parseMind: version, quiz ids, info, whole answers only', [full.ver, full.quizzes[0].id, full.info, Object.keys(full.reactions)], [7, quizId(Q), ['x 🪓'], ['den:1,2']]);
eq('renewal after 200 turns, heroes share within 15', [MIND_REGEN_TURNS, MIND_NEAR], [200, 15]);
const fk = (status, body) => async () => ({ ok: status === 200, status, json: async () => body });
eq('the 8B is free: every slot idle; no /slots counts free; no answer busy', [await slotsFree({ url: 'http://x' }, { fetchImpl: fk(200, [{ is_processing: false }, { is_processing: false }]) }), await slotsFree({ url: 'http://x' }, { fetchImpl: fk(200, [{ is_processing: false }, { is_processing: true }]) }), await slotsFree({ url: 'http://x' }, { fetchImpl: fk(404, null) }), await slotsFree({ url: 'http://x' }, { fetchImpl: async () => { throw new Error('down'); } })], [true, false, true, false]);
eq('seeded: same string, same stream', [seeded('x')(), seeded('x')() === seeded('y')()], [seeded('x')(), false]);
// 2026-12-23: an older 4-answer quiz is read with 3 (its last wrong answer dropped, the right one kept)
{ const o = parseQuiz({ questions: [{ q: "a", answers: ["w1", "R", "w2", "w3"], correct: 2 }, { q: "b", answers: ["w1", "w2", "w3", "R"], correct: 4 }] }); eq("4-answer quiz read as 3", o?.questions.map(q => [q.answers.join("|"), q.answers[q.correct - 1]]), [["w1|R|w2", "R"], ["w1|w2|R", "R"]]); }
console.log(fails ? `${fails} npc mind check(s) FAILED` : 'all npc mind checks passed');
process.exit(fails ? 1 : 0);
