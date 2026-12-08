// node tools/tts-translate-check.mjs [--live]
// Offline: tts-translate.mjs (cache, peers first, publish, record validation, English passthrough), js/tts-voices.js
// (languages, stable voices, native voices for bg / ja), npc-mind.mjs parseProfile's optional voice hint.
// --live: also translates 3 lines with this device's 8B route (effect-gen genConfig → llm.json) and prints the timing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTranslator, trKey, parseTrRecord, needsTranslation } from '../tts-translate.mjs';
import { voiceFor, voicesFor, ttsLanguages, normLang, raceKeyOf } from '../js/tts-voices.js';
import { parseProfile } from '../npc-mind.mjs';
import { voiceShade } from '../agenda.mjs';

let fails = 0;
const ok = (label, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? ` ${extra}` : ''}`); if (!cond) fails++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-tr-'));

// ---- voices
ok('142 languages, English (United States) first', ttsLanguages().length === 142 && ttsLanguages()[0].code === 'en-US');
ok('normLang: bg → bg-BG, ja → ja-JP, es → es-ES, xx → en-US', ['bg', 'ja', 'es', 'xx'].map(normLang).join() === 'bg-BG,ja-JP,es-ES,en-US');
const who = { key: 'seed:vil_3_4_r2', race: 'race_dwarves', role: 'smith', name: 'Smith', persona: { temper: 'volatile', traits: ['boastful'] } };
ok('the same unit → the same voice', JSON.stringify(voiceFor({ ...who, lang: 'bg' })) === JSON.stringify(voiceFor({ ...who, lang: 'bg-BG' })));
ok('Bulgarian → a native bg-BG voice', /^bg-BG-/.test(voiceFor({ ...who, lang: 'bg-BG' }).voice));
ok('Japanese → a native ja-JP voice', /^ja-JP-/.test(voiceFor({ ...who, lang: 'ja-JP' }).voice));
ok('Spanish (Spain) → an es-ES voice', /^es-ES-/.test(voiceFor({ ...who, lang: 'es-ES' }).voice));
ok('the 8B hint decides the gender', voiceFor({ ...who, lang: 'en-US', hint: { gender: 'female', from8B: true } }).gender === 'female' && voiceFor({ ...who, lang: 'en-US', hint: { gender: 'male', from8B: true } }).gender === 'male');
// 2026-12-07 on the phone: Hilda spoke as a man (a seeded hint beat her name)
ok('the name beats a seeded hint: Hilda is a woman, Khazdun a man', voiceFor({ key: 'h', lang: 'en-US', race: 'race_dwarves', role: 'guard', name: 'Hilda, Wall Crossbow of Deepbarrow', hint: { gender: 'male' } }).gender === 'female'
  && voiceFor({ key: 'k', lang: 'en-US', race: 'race_dwarves', role: 'guard', name: 'Khazdun, Gate Warden of Deepbarrow', hint: { gender: 'female' } }).gender === 'male');
// 2026-12-07 (user: "a beauty female voice from a Dragon"): a monster / dragon is male and deep unless its name's title says otherwise
ok('a nameless creature is male whatever the seed; a titled one keeps its title', voiceFor({ key: 'c', lang: 'en-US', role: 'creature', name: 'Rakewalk Gargantuan', hint: { gender: 'female' } }).gender === 'male'
  && voiceFor({ key: 'c', lang: 'en-US', role: 'creature', name: 'Harpy Matron', hint: { gender: 'male' } }).gender === 'female' && voiceFor({ key: 'd', lang: 'en-US', role: 'dragon', name: 'Fire Dragon', hint: { gender: 'female' } }).style === 'beast');
ok('styles: a tyrant barks, a schemer trails off, a coward stammers', voiceFor({ key: 'x', lang: 'en-US', name: 'Borin', persona: { traits: ['ruthless', 'cold'] } }).style === 'angry'
  && voiceFor({ key: 'x', lang: 'en-US', name: 'Borin', persona: { traits: ['cunning', 'secretive'] } }).style === 'sneaky' && voiceFor({ key: 'x', lang: 'en-US', name: 'Borin', hint: { courage: 'cowardly' } }).style === 'coward'
  && voiceFor({ key: 'x', lang: 'en-US', name: 'Mirela', persona: { traits: ['charming', 'manipulative'] } }).style === 'sexy' && voiceFor({ key: 'x', lang: 'en-US', name: 'Mirela', hint: { style: 'funny' } }).style === 'funny');
const dwarfGuard = voiceFor({ key: 'g', lang: 'en-US', race: 'race_dwarves', role: 'guard', name: 'Khazdun', persona: { temper: 'calm' } });
ok('a dwarf guard is clearly lower and slower (heard, not subtle)', dwarfGuard.pitch <= -15 && dwarfGuard.rate <= -5,   // −5: everyone +10 % quicker since 2026-12-07
   `(${dwarfGuard.pitch}Hz ${dwarfGuard.rate}%)`);
const dragon = voiceFor({ key: 'd', lang: 'en-US', race: 'race_daemons', role: 'dragon', name: 'Fire Dragon' }), sprite = voiceFor({ key: 'd', lang: 'en-US', race: 'race_fey', role: 'villager', name: 'Faerie Sprite' });
ok('a dragon is deeper and slower than a sprite', dragon.pitch < sprite.pitch && dragon.rate < sprite.rate, `(${dragon.pitch}Hz ${dragon.rate}% vs ${sprite.pitch}Hz ${sprite.rate}%)`);
ok('rate and pitch stay within ±35', [dragon, sprite].every(v => Math.abs(v.rate) <= 35 && Math.abs(v.pitch) <= 35));
// the unit type (a WBC3 look) counts like the name (user 2026-12-07: "my Troll unit sounds with a beautiful voice")
const troll = (h) => voiceFor({ key: 'kerstel', lang: 'en-US', race: 'race_orcs', name: 'Kerstel', unit: 'Troll', hint: h });
ok('a Troll named Kerstel: male beast, even with a female seed or an 8B style', troll({ gender: 'female' }).gender === 'male' && troll({ gender: 'female' }).style === 'beast'
  && troll({ style: 'sexy' }).style === 'beast' && troll({}).pitch <= -22, JSON.stringify(troll({ gender: 'female' })));
ok('unit titles: an Ice Maiden is a woman, a Dwarf Lord a man, a Catapult a beast, a Pixie small and high',
  voiceFor({ key: 'm', lang: 'en-US', name: 'Torvald', unit: 'Ice Maiden' }).gender === 'female' && voiceFor({ key: 'l', lang: 'en-US', name: 'Asa', unit: 'Dwarf Lord' }).gender === 'male'
  && voiceFor({ key: 'c', lang: 'en-US', name: 'Old Bess', unit: 'Catapult' }).style === 'beast' && voiceFor({ key: 'p', lang: 'en-US', name: 'Lin', unit: 'Pixie' }).pitch > 0);
ok('a Spider Priestess stays a woman', voiceFor({ key: 's', lang: 'en-US', name: 'Vel', unit: 'Spider Priestess', hint: { gender: 'male' } }).gender === 'female');
// no personality (a hero, an ally, a default character): the unit type, then the race, picks the style — for every unit
const bare = (unit, race) => voiceFor({ key: 'b', lang: 'en-US', name: 'Kerstel', unit, race }).style;
ok('no persona: Barbarian angry, Red Mage wise, Goblin funny, Assassin sneaky, Knight noble, Succubus sexy, Peasant coward',
  bare('Barbarian') === 'angry' && bare('Red Mage') === 'wise' && bare('Goblin') === 'funny' && bare('Assassin') === 'sneaky' && bare('Knight') === 'noble' && bare('Succubus') === 'sexy' && bare('Peasant') === 'coward');
ok('no persona, no unit type: the race decides (orc angry, dark elf sneaky)', bare('', 'race_orcs') === 'angry' && bare('', 'race_dark_elves') === 'sneaky');
const bw = voiceFor({ key: 'b', lang: 'en-US', name: 'Kerstel', unit: 'Barbarian', persona: { traits: ['wise'] } });
ok('the unit type leads, a persona still shows (Barbarian + wise → angry, then wise)', bw.style === 'angry' && bw.also === 'wise', bw.mix);
const brs = voiceFor({ key: 'z', lang: 'en-US', name: 'Berserker (P-Agent2\'s)', unit: 'Dwarf Berserker', race: 'race_dwarves', role: 'mercenary' });
ok('a summoned Dwarf Berserker: angry, male, a dwarven (British / Irish) voice', brs.style === 'angry' && brs.gender === 'male' && /^en-(GB|IE)-/.test(brs.voice), `${brs.mix} ${brs.voice}`);
// the mix (user 2026-12-07: unit type + 8B personality + race + temper, all of them): every source shows in the blend
const mixed = voiceFor({ key: 'k', lang: 'en-US', name: 'Kerstel', unit: 'Troll', race: 'race_orcs', persona: { temper: 'volatile', traits: ['cunning'] }, hint: { style: 'sneaky' } });
ok('Troll + Orc + volatile + 8B sneaky → a blend of sneaky, beast and angry, still deep and male', /sneaky/.test(mixed.mix) && /beast/.test(mixed.mix) && /angry/.test(mixed.mix)
  && mixed.gender === 'male' && mixed.pitch <= -20 && mixed.also === 'beast', mixed.mix);   // deep, not on the floor (2026-12-07 spread)
const lone = voiceFor({ key: 'k', lang: 'en-US', name: 'Kerstel', unit: 'Troll' });
ok('the 8B sneaky makes the Troll quieter than a plain Troll', mixed.volume < lone.volume, `${mixed.volume} vs ${lone.volume}`);
// 2026-12-07 on the phone (an undead village + monsters): "everyone is using the default voice" — the deep end was a floor
const deep = Array.from({ length: 60 }, (_, i) => voiceFor({ key: `s:m${i}`, lang: 'en-US', role: 'creature', name: 'Ruinous Minotaur', unit: 'Minotaur', race: 'race_minotaurs' }));
const vn = new Set(deep.map(v => v.voice)), floor = deep.filter(v => v.pitch <= -33).length;
ok('60 Minotaurs: ≥ 8 voices, at most 1 in 5 on the −33..−35 Hz floor, pitch spread ≥ 10 Hz', vn.size >= 8 && floor <= 12 && Math.max(...deep.map(v => v.pitch)) - Math.min(...deep.map(v => v.pitch)) >= 10, `${vn.size} voices, ${floor} on the floor`);
// 2026-12-08 "confirm the voices differ by unit type, personality, race and temper": one daemon, one factor changed at a
// time — each change is heard (another voice, or pitch / rate moved by ≥ 5)
const valac = { key: 'vil_0_0_r2', lang: 'en-US', name: 'Valac, Archfiend of Brimstonehold', unit: 'Daemon Hero', race: 'race_daemons', role: 'quest_giver',
  persona: { temper: 'calm', traits: ['ruthless', 'patient', 'domineering', 'cold'] }, hint: { gender: 'male', age: 'grown', courage: 'steady' } };
const heard = (a, b) => a.voice !== b.voice || Math.abs(a.pitch - b.pitch) >= 5 || Math.abs(a.rate - b.rate) >= 5;
const v0 = voiceFor(valac), alt = {
  unit: ['Troll', 'Goblin', 'Ice Maiden'].map(unit => voiceFor({ ...valac, unit })),
  race: ['race_wood_elves', 'race_dwarves', 'race_fey'].map(race => voiceFor({ ...valac, race })),
  temper: ['volatile', 'touchy'].map(temper => voiceFor({ ...valac, persona: { ...valac.persona, temper } })),
  personality: [['cowardly', 'nervous'], ['cheerful', 'playful'], ['charming']].map(traits => voiceFor({ ...valac, persona: { ...valac.persona, traits } })),
};
for (const [k, vs] of Object.entries(alt)) ok(`another ${k} is heard (Valac the daemon)`, vs.every(v => heard(v0, v)), vs.map(v => `${v.voice} ${v.pitch}/${v.rate}`).join(' · '));
// 2026-12-08 (user: "use the JsonLogic from the GameModels behaviour"): the voice shading comes from the GameModels voice
// behaviour (assets/gamemodels/catalog.json behaviours.voice, agenda.mjs voiceShade) — the same voice as the old tables,
// and a change in the data is heard
{
  const catFile = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'assets', 'gamemodels', 'catalog.json');
  const cat = fs.existsSync(catFile) ? JSON.parse(fs.readFileSync(catFile, 'utf8')) : null, VB = cat?.behaviours;
  if (!VB?.voice) ok('the GameModels catalog has the voice behaviour', false, catFile);
  else {
    let same = 0, all = 0, bad = '';
    for (const [race, rm] of Object.entries(VB.races)) for (const p of VB.personas) for (const temper of ['calm', 'touchy', 'volatile']) {
      const w = { key: `k:${race}:${p.id}`, lang: 'en-US', name: 'Brannoc', unit: 'Swordsman', race, role: 'guard', persona: { temper, traits: p.traits } };
      const a = voiceFor(w), b = voiceFor({ ...w, shade: voiceShade(VB.voice, { race: rm, persona: p, temper }) });
      all++; if (JSON.stringify(a) === JSON.stringify(b)) same++; else if (!bad) bad = `${race} × ${p.id} × ${temper}: ${a.voice} ${a.pitch}/${a.rate} vs ${b.voice} ${b.pitch}/${b.rate}`;
    }
    ok(`GameModels voice behaviour = the built-in tables (${same}/${all} race × personality × temper)`, same === all, bad);
    const dm = VB.races.race_daemons, w = { key: 'k:d', lang: 'en-US', name: 'Valac', unit: 'Daemon', race: 'race_daemons', persona: { temper: 'calm', traits: [] } };
    const base = voiceFor({ ...w, shade: voiceShade(VB.voice, { race: dm, temper: 'calm' }) });
    const moved = voiceFor({ ...w, shade: voiceShade(VB.voice, { race: { ...dm, voice: { ...dm.voice, pitch: dm.voice.pitch + 12, accents: ['en-IE'] } }, temper: 'calm' }) });
    ok('a change in the GameModels data is heard (daemon race +12 Hz, Irish)', moved.pitch > base.pitch && /^en-IE-/.test(moved.voice), `${base.voice} ${base.pitch} → ${moved.voice} ${moved.pitch}`);
    const hot = voiceFor({ ...w, shade: voiceShade(VB.voice, { race: dm, temper: 'volatile' }) });
    ok('the temper comes from the voice behaviour\'s JsonLogic (calm → volatile: faster, higher)', hot.rate > base.rate && hot.pitch > base.pitch, `${base.pitch}/${base.rate} → ${hot.pitch}/${hot.rate}`);
  }
}
ok('WBC3 race folder → race id', raceKeyOf('Dark Elves') === 'race_dark_elves' && raceKeyOf('none') === '' && raceKeyOf('') === '');
ok('bg voices: own voices first, then the multilingual ones', voicesFor('bg')[0].name.startsWith('bg-BG-') && voicesFor('bg').some(v => v.multilingual));

// ---- npc-mind voice hint
const base = { greeting: 'Well met 🪓', ask: 'Seen the orcs?', interests: ['a', 'b', 'c'], goods: ['x', 'y', 'z'], lines: {} };
ok('a profile with a voice keeps it', JSON.stringify(parseProfile({ ...base, voice: { gender: 'female', age: 'old' } })?.voice) === '{"gender":"female","age":"old"}');
ok('a profile without a voice is still valid (old minds)', !!parseProfile(base) && !('voice' in parseProfile(base)));
ok('a bad voice value is dropped, not the profile', JSON.stringify(parseProfile({ ...base, voice: { gender: 'robot', age: 'old' } })?.voice) === '{"age":"old"}');

// ---- translator
let calls = 0, published = [];
const fakeAsk = async (cfg, o) => { calls++; return { json: { text: `[${/into ([^.]+)\./.exec(o.user)?.[1]}] ${/Line: (.*)/.exec(o.user)?.[1]}` } }; };
const T = createTranslator({ dir, configs: () => [{ tag: '8B', url: 'http://127.0.0.1:1' }], askJson: fakeAsk, publish: (r) => published.push(r) });
ok('English needs no translation', !needsTranslation('en-GB') && needsTranslation('bg'));
ok('English passes through, no 8B call', (await T.translate('Hello', 'en-US')) === 'Hello' && calls === 0);
const a = await T.translate('Well met, traveller.', 'bg');
ok('bg: one 8B call, published once', /^\[Bulgarian \(Bulgaria\)\] Well met/.test(a) && calls === 1 && published.length === 1, a);
await T.translate('Well met, traveller.', 'bg-BG');
ok('the same line again: cache, no new call', calls === 1);
const [p1, p2] = await Promise.all([T.translate('Two at once', 'ja'), T.translate('Two at once', 'ja')]);
ok('two requests at once → one call', p1 === p2 && calls === 2);
await new Promise(r => setTimeout(r, 2300));
ok('saved per language on disk', fs.existsSync(path.join(dir, 'tr-bg-BG.json')) && fs.existsSync(path.join(dir, 'tr-ja-JP.json')));
const T2 = createTranslator({ dir, configs: () => [], askJson: fakeAsk });
ok('a restart reads the disk cache', (await T2.translate('Well met, traveller.', 'bg')) === a && calls === 2);
// peers first
const rec = { key: trKey('From a friend', 'es-ES'), lang: 'es-ES', src: 'From a friend', text: 'De un amigo' };
const T3 = createTranslator({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'tts-tr3-')), configs: () => [{ tag: '8B' }], askJson: fakeAsk, askPeers: async (q) => (q.key === rec.key ? rec : null) });
ok('a peer\'s translation is used before the 8B', (await T3.translate('From a friend', 'es')) === 'De un amigo' && calls === 2);
ok('a record whose key does not match its line is refused', !parseTrRecord({ ...rec, src: 'something else' }) && !T3.receive({ ...rec, key: 'f'.repeat(24) }));
ok('an English record is refused', !parseTrRecord({ key: trKey('x', 'en-US'), lang: 'en-US', src: 'x', text: 'x' }));
const T4 = createTranslator({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'tts-tr4-')), configs: () => [], askJson: fakeAsk });
ok('received → looked up, no call', T4.receive(rec) && T4.lookup(rec.key, 'es') && (await T4.translate('From a friend', 'es-ES')) === 'De un amigo' && calls === 2);
ok('no 8B and nobody has it → null (the caller stays silent)', (await T4.translate('Nobody knows this', 'bg')) === null);
const busy = createTranslator({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'tts-tr5-')), configs: () => [{ tag: '8B', url: 'l' }, { tag: '8B (remote)', url: 'r' }],
  slotsFree: async () => false, askJson: async (cfg) => ({ json: { text: `via ${cfg.url}` } }) });
ok('a busy local 8B → the remote route', (await busy.translate('Busy?', 'bg')) === 'via r');

if (process.argv.includes('--live')) {
  const { genConfig } = await import('../effect-gen.mjs');
  const { askJson } = await import('../npc-mind.mjs');
  const big = genConfig(process.env, { file: path.join(os.homedir(), '.chaosd6', 'llm.json') });
  const cfgs = [big.url && { url: big.url, key: big.key, signer: big.signer, model: big.model, tag: '8B' }].filter(Boolean);
  console.log(`live: ${cfgs.length ? `8B at ${new URL(cfgs[0].url).host}` : 'no 8B config'}`);
  const L = createTranslator({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'tts-live-')), configs: () => cfgs, askJson, log: console.log });
  for (const [lang, line] of [['bg-BG', 'Ha! You call that a scar? 💪'], ['ja-JP', 'The clan remembers who stood beside us.'], ['es-ES', 'Speak plain, little one, or speak to my axe. 🪓']]) {
    const t0 = Date.now(), out = await L.translate(line, lang);
    console.log(`live ${lang}: ${Date.now() - t0} ms → ${out}`);
  }
}
console.log(fails ? `${fails} check(s) FAILED` : 'all tts-translate checks passed');
process.exit(fails ? 1 : 0);
