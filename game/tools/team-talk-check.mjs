#!/usr/bin/env node
// Oracles for the team dialogues (team-talk.mjs, user 2026-12-07) and the edge-tts client's pure part (tts.mjs). Pure.
//   node tools/team-talk-check.mjs → "all team-talk checks passed"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setVillageCatalog } from '../js/villages.js';
import { EFFECT_RULES, EFFECT_BOT } from '../effects.mjs';
import { effectKind } from '../monster-deck.mjs';
import { ROLES, roleMix, roleLine, mixCsv, mixOf, unitFacts, voiceWho, voiceOf, voiceCsv, voiceParse, missionPick, missionDone, missionText, bestStat, formationSpot, spikerPrey, hexD, ring,
  scoutDir, scoutGoal, reportText, ttPrompt, ttSchema, parseTT, ttFallback, compass } from '../team-talk.mjs';
import { secMsGec, speakable, ssml, ttsKey } from '../tts.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let fails = 0, n = 0;
const eq = (label, got, want) => { n++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { fails++; console.log(`FAIL ${label}: got ${a}, want ${b}`); } else console.log(`ok   ${label}`); };
const cat = JSON.parse(fs.readFileSync(path.resolve(HERE, '../../assets/gamemodels/catalog.json'), 'utf8'));
setVillageCatalog(cat);
const fx = (ids) => ids.map(id => ({ id, kind: effectKind(id, EFFECT_RULES), bot: EFFECT_BOT[id] || {}, rule: EFFECT_RULES[id] || {} }));
const unitOf = (npc, actions = { A: 4, M: 4, B: 3, P: 3, EM: 1, EP: 1 }) => { const u = cat.npcs[npc].unit; return { actions, effects: fx(u.deck_effects || []), skills: [], classes: u.classes || [], breath: !!u.breath, stats: u.stats }; };

// ---- role mix
const dog = roleMix(unitOf('npc_barbarians_ambusher'));
eq('War Dog (Rogue, 3× Invisibility, Super Force): spiker first', dog[0].role, 'spiker');
eq('a mix: at most 3 roles, multiples of 10, summing to 100', [dog.length <= 3, dog.every(x => x.pct % 10 === 0), dog.reduce((s, x) => s + x.pct, 0)], [true, true, 100]);
const mage = roleMix({ actions: { A: 1, P: 6, EP: 2 }, effects: fx(['effect_fireball', 'effect_lightning', 'effect_meteor_shower', 'effect_ice_blast']), classes: [], stats: { will: 20, matter: 8, world: 10, vitality: 9 } });
eq('four ranged spells, Posture deck, Will best: damage caster first', mage[0].role, 'damage');
const tank = roleMix({ actions: { A: 6, B: 5, M: 3 }, effects: fx(['effect_shield', 'effect_inner_fire']), classes: ['class_guardian'], stats: { vitality: 20, matter: 18, world: 6, will: 6 } });
eq('a Guardian with Shield / Inner Fire and a heavy A/B deck: fighter first', tank[0].role, 'fighter');
const support = roleMix({ actions: { A: 1, P: 5 }, effects: fx(['effect_haste', 'effect_sleep', 'effect_vision', 'effect_turn_life']), classes: ['class_cleric'], stats: { world: 18, will: 10 } });
eq('a Cleric with Haste / Sleep / Vision / Turn Life: tactical caster first', support[0].role, 'tactical');
const archer = roleMix({ actions: { A: 2, M: 4 }, effects: fx(['effect_throw', 'effect_throw']), classes: ['class_ranger'], breath: true, stats: { matter: 14 } });
eq('a ranger who throws (and breathes): range attacker first', archer[0].role, 'range');
eq('nothing at all → 100% fighter', roleMix({}), [{ role: 'fighter', pct: 100 }]);
eq('the line', [roleLine([{ role: 'fighter', pct: 50 }, { role: 'spiker', pct: 30 }, { role: 'tactical', pct: 20 }]), roleLine([{ role: 'range', pct: 100 }])], ['Well, I am 50% fighter, 30% spiker and 20% tactical caster.', 'Well, I am 100% range attacker.']);
eq('mix CSV round-trip (junk dropped)', mixOf(`${mixCsv(dog)},bogus:40,fighter:0`), dog);
eq('every catalog unit gets a mix that sums to 100', Object.keys(cat.npcs).filter(k => cat.npcs[k].unit).every(k => roleMix(unitOf(k)).reduce((s, x) => s + x.pct, 0) === 100), true);

// ---- facts and voice
const P = cat.behaviours.personas;
const f1 = unitFacts({ seed: 's1', key: 'vil_0_0_w3', race: 'race_dwarves', persona: P[3] });
eq('facts: seeded, the same every time', JSON.stringify(f1) === JSON.stringify(unitFacts({ seed: 's1', key: 'vil_0_0_w3', race: 'race_dwarves', persona: P[3] })), true);
eq('a dwarf\'s age is 30..260; the persona\'s temper', [f1.age >= 30 && f1.age <= 260, f1.temper], [true, P[3].temper]);
const brave = P.find(p => /brave|bold|fearless|proud|reckless|fierce|valiant/i.test(p.traits.join(' '))), timid = P.find(p => /cowardly|timid|cautious|wary|nervous|shy|sly|shrewd/i.test(p.traits.join(' ')) && !/brave|bold|fearless|proud|reckless|fierce|valiant/i.test(p.traits.join(' ')));
const cour = (p) => Array.from({ length: 30 }, (_, i) => unitFacts({ seed: 's', key: `k${i}`, persona: p }).courage);
eq('bold traits are never cowardly; timid traits never brave', [cour(brave).includes('cowardly'), cour(timid).includes('brave')], [false, false]);
eq('both genders over keys; a creature may be neither', [new Set(Array.from({ length: 30 }, (_, i) => unitFacts({ seed: 's', key: `k${i}` }).gender)).size, Array.from({ length: 30 }, (_, i) => unitFacts({ seed: 's', key: `k${i}`, creature: true }).gender).includes('none')], [2, true]);
eq('a stated gender wins', unitFacts({ seed: 's', key: 'k', gender: 'female' }).gender, 'female');
eq('the name beats the seed (Hilda, Khazdun); a stated one beats the name', [unitFacts({ seed: 's', key: 'k1', name: 'Hilda, Brewer of Deepbarrow' }).gender, unitFacts({ seed: 's', key: 'k2', name: 'Khazdun, Guard of Deepbarrow' }).gender, unitFacts({ seed: 's', key: 'k1', name: 'Hilda', gender: 'male' }).gender], ['female', 'male', 'male']);
eq('from8B rides on the hint only when asked', [!!voiceWho({ seed: 's', key: 'k', name: 'Hilda', from8B: true }).hint.from8B, !!voiceWho({ seed: 's', key: 'k', name: 'Hilda' }).hint.from8B], [true, false]);
const who = (key, race, f) => voiceWho({ seed: 's', key, race, facts: f || unitFacts({ seed: 's', key, race }) });
const vs = Array.from({ length: 60 }, (_, i) => voiceOf(who(`k${i}`, ['race_dwarves', 'race_orcs', 'race_high_elves', ''][i % 4])));
eq('every voice is a neural voice and parses back', vs.every(v => voiceParse(voiceCsv(v)) && voiceParse(voiceCsv(v)).voice === v.voice), true);
const ff = { gender: 'female', age_band: 'grown', temper: 'calm', courage: 'steady' };
eq('the voice is the gender the unit says it is', [voiceOf(who('x', '', ff)).gender, voiceOf(who('y', '', { ...ff, gender: 'male' })).gender], ['female', 'male']);
eq('the same unit → the same voice; another language → that language\'s voice', [JSON.stringify(voiceOf(who('z', 'race_dwarves'))) === JSON.stringify(voiceOf(who('z', 'race_dwarves'))), /^bg-/.test(voiceOf(who('z', 'race_dwarves'), 'bg-BG').voice)], [true, true]);
eq('the published who is small and keyed by the seed', [who('vil_0_0_w3', 'race_orcs').key, JSON.stringify(who('vil_0_0_w3', 'race_orcs')).length < 300], ['s:vil_0_0_w3', true]);
eq('a broken voice string → null', [voiceParse('x|1|2'), voiceParse('')], [null, null]);

// ---- mission
const vil = [{ id: 'vil:9,9', name: 'Karak', team: 'Iron Hall', q: 90, r: 9, dist: 120 }, { id: 'vil:1,1', name: 'Near', team: 'N', q: 3, r: 3, dist: 10 }];
const dens = [{ q: 20, r: 0, source: 'the Cave of Fangs', dist: 22 }];
const ms = Array.from({ length: 40 }, (_, i) => missionPick({ seed: 's', key: `k${i}`, facts: { courage: i % 2 ? 'brave' : 'cowardly' }, persona: { curiosity: 0.8 }, villages: vil, dens }));
eq('missions: all three kinds over keys', [...new Set(ms.map(m => m.kind))].sort(), ['den', 'slay', 'visit']);
eq('a visit is never the village next door (30..260 hexes)', ms.filter(m => m.kind === 'visit').every(m => m.name === 'Karak'), true);
eq('slay needs 3..5; a den 2', [ms.filter(m => m.kind === 'slay').every(m => m.need >= 3 && m.need <= 5), ms.filter(m => m.kind === 'den').every(m => m.need === 2 && m.name === 'the Cave of Fangs')], [true, true]);
eq('no villages and no dens → slay', missionPick({ seed: 's', key: 'q', facts: { courage: 'cowardly' }, persona: { curiosity: 1 } }).kind, 'slay');
eq('a mission number gives another pick, the same one again for the same number', [JSON.stringify(missionPick({ seed: 's', key: 'k1', n: 0, facts: { courage: 'brave' }, villages: vil, dens })) === JSON.stringify(missionPick({ seed: 's', key: 'k1', n: 0, facts: { courage: 'brave' }, villages: vil, dens })), missionPick({ seed: 's', key: 'k1', n: 1, facts: {}, villages: vil, dens }).id], [true, 'm1']);
eq('done at need; the text counts', [missionDone({ need: 3 }, 2), missionDone({ need: 3 }, 3), missionText({ kind: 'slay', need: 3 }, 1), missionText({ kind: 'visit', need: 1, name: 'Karak' }, 1)], [false, true, 'slay 3 of our enemies at your side (1/3)', 'see Karak with my own eyes (done)']);
eq('the best stat: highest, ties in Pillar order', [bestStat({ vitality: 9, world: 12, matter: 12, will: 3 }), bestStat({})], ['world', 'vitality']);

// ---- formation
const hero = { q: 0, r: 0 }, foe = { q: 6, r: 0 }, me = { q: -2, r: 1 };
const sF = formationSpot({ role: 'fighter', me, hero, foe });
eq('fighter: next to the hero, nearer the foe than the hero', [hexD(sF, hero), hexD(sF, foe) < hexD(hero, foe)], [1, true]);
const sD = formationSpot({ role: 'damage', me, hero, foe, fighter: { q: 1, r: 0 } });
eq('damage caster: next to the fighter, no farther from the foe, within 2 of the hero', [hexD(sD, { q: 1, r: 0 }), hexD(sD, foe) <= 5, hexD(sD, hero) <= 2], [1, true, true]);
const sT = formationSpot({ role: 'tactical', me, hero, foe });
eq('tactical: second line — next to the hero, not nearer the foe', [hexD(sT, hero), hexD(sT, foe) >= 6], [1, true]);
const sR = formationSpot({ role: 'range', me, hero, foe });
eq('range: 2 behind the hero, farther from the foe', [hexD(sR, hero), hexD(sR, foe) > 6], [2, true]);
eq('a blocked spot is skipped', formationSpot({ role: 'fighter', me, hero, foe, free: (q, r) => !(q === 1 && r === 0) && !(q === 1 && r === -1) }), null);
eq('ring sizes', [ring(hero, 1).length, ring(hero, 2).length, ring(hero, 2).every(h => hexD(h, hero) === 2)], [6, 12, true]);
eq('the spiker\'s prey: the most hurt in reach', spikerPrey([{ id: 'a', life: 5, life_max: 5, dist: 2 }, { id: 'b', life: 2, life_max: 6, dist: 4 }, { id: 'c', life: 1, life_max: 9, dist: 9 }])?.id, 'b');
eq('no prey in reach → null', spikerPrey([{ id: 'c', life: 1, life_max: 9, dist: 9 }]), null);

// ---- scouting
eq('scout: the direction least seen', scoutDir({ seed: 's', key: 'k', from: hero, seen: (q, r) => !(q > 0 && r === 0) }), 0);
eq('scout goal 40 out', scoutGoal(hero, 3), { q: -40, r: 0 });
eq('reports', [reportText({ kind: 'enemy', name: 'Cave Troll', count: 3, q: 10, r: 0, life: 6 }, hero), reportText({ kind: 'village', name: 'Karak', team: 'Iron Hall', q: 0, r: -12 }, hero), reportText({ kind: 'nothing', went: 40, dir: 'west' }, hero)],
  [`Enemies, 10 hexes ${compass(hero, { q: 10, r: 0 })} of you: 3 of them — Cave Troll and 2 more (life 6).`, `A village, 12 hexes ${compass(hero, { q: 0, r: -12 })} of you: Karak of Iron Hall.`, 'Nothing out there — I went 40 hexes to the west and saw no one.']);

// ---- words
const facts = unitFacts({ seed: 's', key: 'k', persona: P[5] }), mix = dog, mission = ms[1];
const pr = ttPrompt({ name: 'War Dog', people: 'Barbarians', role: 'ambusher', persona: P[5], pattern: cat.behaviours.patterns.race_barbarians[0], facts, mix, mission });
eq('the prompt names the facts, the mix and the mission', [pr.includes(String(facts.age)), pr.includes(roleLine(mix)), pr.includes(missionText(mission, 0))], [true, true, true]);
eq('the schema asks for every role', ttSchema().properties.roles.required, ROLES);
const good = { self: 'I strike first.', personality: 'Brave.', mission: 'Help me.', thanks: 'Ta.', scout: 'Off I go.', report: 'Listen:', roles: { fighter: 'Front!', spiker: 'Blood!', nope: 'x' } };
eq('parse: keeps the roles it knows', Object.keys(parseTT(good).roles), ['fighter', 'spiker']);
eq('parse: no personality → null', parseTT({ ...good, personality: '' }), null);
const fb = ttFallback({ facts, mix, mission });
eq('fallback words: every key, every role', [['self', 'personality', 'mission', 'thanks', 'scout', 'report'].every(k => fb[k]), Object.keys(fb.roles)], [true, ROLES]);
eq('fallback personality says age and temper', [fb.personality.includes(`${facts.age} years`), fb.personality.includes(facts.temper)], [true, true]);

// ---- tts (pure part)
eq('Sec-MS-GEC v2 = edge-tts 7.4.2 drm.py at 3 times', [secMsGec(1700000000), secMsGec(1765100000.5), secMsGec(1800000123)], [
  '2CD23A2CA0B2595A-F3C846C370E05F9CC83ACC5F995C5F5D87A4D0F14CE8936A0F902E64099E38A2',
  '91501D01ED8343E8-1BF33849882D85B5DF781A7C5A06BC35191E2AD4B2D309415413810C52C855E4',
  '99E54519B490BE5C-E162DB0977FBDCB9B86DD8148BF1BCDC3C0303176CE39852A42B415935C20654']);
eq('speakable: no emoji, no stage marks', speakable('Off I go! 🗡️ (grins) *quietly*'), 'Off I go! quietly');
eq('ssml escapes and signs', ssml('a < b & "c"', { voice: 'en-GB-RyanNeural', rate: -8, pitch: 4 }).includes("xml:lang='en-GB'><voice name='en-GB-RyanNeural'><prosody pitch='+4Hz' rate='-8%' volume='+0%'>a &lt; b &amp; &quot;c&quot;</prosody>"), true);
eq('the cache key: same words same voice → same; another voice → another', [ttsKey('Hi! 😀', { voice: 'a' }) === ttsKey('Hi!', { voice: 'a' }), ttsKey('Hi!', { voice: 'a' }) === ttsKey('Hi!', { voice: 'b' })], [true, false]);
eq('no \\p{…} in the phone\'s modules', ['team-talk.mjs', 'tts.mjs'].some(f => /\\p\{[A-Za-z]/.test(fs.readFileSync(path.resolve(HERE, '..', f), 'utf8'))), false);

console.log(fails ? `${fails} team-talk check(s) FAILED` : `all team-talk checks passed (${n})`);
process.exit(fails ? 1 : 0);
