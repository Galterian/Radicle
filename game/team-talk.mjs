// Team dialogues (user 2026-12-07) — what a unit of my team says about itself, the role it is told to play, its own
// mission, its scouting report and its voice. Pure: no I/O, seeded picks through hash32 the caller's seed + key.
//   "How do you see yourself?"  roleMix: the unit's deck (basic actions, effects, skills), its classes, breath and
//                               stats → "Well, I am 50% fighter, 30% spiker and 20% tactical caster." Then the hero may
//                               order it to act as one of the five ROLES (formationSpot / spikerPrey drive its planning).
//   "Describe your personality" unitFacts: gender, age, temperament, courage (from the GameModels persona + race), and
//                               missionPick: its own mission (slay / visit / den). Done → +6 permanent token on its best
//                               stat and, a hire, MISSION_BONUS_TURNS more turns (user: "Loyalty + bonus").
//   "Scout around and report"   scoutDir / reportText: it walks alone into the unknown until it sees an enemy or a
//                               village / outpost / lair, comes back and says what it saw; asked again, it first repeats
//                               the last report.
// The 8B writes the words in the unit's voice (TT_SYSTEM / ttPrompt / ttSchema / parseTT, the hero's device, lazily);
// before that, the *Fallback texts here. voiceWho / voiceOf: its edge-tts voice (js/tts-voices.js, tts.mjs).
import { hash32 } from './js/map.js';
import { compass } from './js/villages.js';
import { voiceFor, genderOfName, DEFAULT_LANG } from './js/tts-voices.js';

export const ROLES = Object.freeze(['fighter', 'damage', 'tactical', 'range', 'spiker']);
export const ROLE_NAME = Object.freeze({ fighter: 'fighter', damage: 'damage caster', tactical: 'tactical caster', range: 'range attacker', spiker: 'spiker' });
export const ROLE_ASK = Object.freeze({ fighter: 'Act like the fighter!', damage: 'Act like a damage caster!', tactical: 'Act like a tactical caster!', range: 'Act like a range attacker!', spiker: 'Act like a spiker!' });
export const ROLE_DOES = Object.freeze({
  fighter: 'stays in front of the others, on the first line, and takes on what comes',
  damage: 'stays close to the fighter on the first line and casts its damage',
  tactical: 'keeps to the second line, next to you, and casts its control and defence',
  range: 'stays behind you and strikes from afar',
  spiker: 'dives at the most hurt enemy in reach, finishes it, then falls back to the second line',
});
export const SPIKER_REACH = 6;          // a spiker's prey: within this many hexes of it
export const FORMATION_NEAR = 8;        // the formation forms against an enemy this close to the hero; else it just follows
export const SCOUT_SIGHT = 6;           // what a scout sees around itself
export const SCOUT_MAX = 40;            // how far it goes before it turns back with nothing
export const SCOUT_SKIP_NEAR = 8;       // a village / lair this close to where it set out is no news
export const SCOUT_TURNS = 30;          // and how long it may be out before it turns back
export const MISSION_TOKEN = 6;         // "+6 on its best stat as a permanent token"
export const MISSION_BONUS_TURNS = 100; // a hire serves this much longer once its mission is done
export const MISSION_MAX = 3;           // missions a unit has in all (one at a time)
export const STATS = ['vitality', 'world', 'matter', 'will'];

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const pick = (arr, n) => (arr?.length ? arr[((n % arr.length) + arr.length) % arr.length] : undefined);
export const ttClean = (s, max = 200) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// ---- "How do you see yourself?" ---------------------------------------------------------------------------------
// Class → role weights (unknown classes by their name)
const CLASS_ROLES = {
  class_warrior: { fighter: 4 }, class_barbarian: { fighter: 4 }, class_guardian: { fighter: 4 }, class_paladin: { fighter: 3, tactical: 1 },
  class_weapon_master: { fighter: 4 }, class_reaver: { fighter: 3, spiker: 1 }, class_kensei: { fighter: 2, spiker: 2 },
  class_rogue: { spiker: 4 }, class_assassin: { spiker: 4 }, class_noble: { tactical: 2, fighter: 2 }, class_overlord: { tactical: 2, fighter: 2 },
  class_cleric: { tactical: 4 }, class_monk: { fighter: 2, spiker: 1, tactical: 1 }, class_necromancer: { damage: 2, tactical: 2 },
};
function classRoles(id) {
  if (CLASS_ROLES[id]) return CLASS_ROLES[id];
  const s = String(id);
  if (/archer|ranger|hunter|marksman|sniper/.test(s)) return { range: 4 };
  if (/mage|wizard|sorcer|warlock|battlemage|pyro/.test(s)) return { damage: 4 };
  if (/druid|shaman|priest|healer|bard|seer/.test(s)) return { tactical: 4 };
  if (/thief|ninja|stalker|duel/.test(s)) return { spiker: 4 };
  return { fighter: 2 };
}
// One effect → role weights. kind = monster-deck.mjs effectKind (damage / defence / control); bot = EFFECT_BOT[id];
// rule = EFFECT_RULES[id].
function effectRoles(id, kind, bot = {}, rule = {}) {
  if (rule.hides) return { spiker: 2.5 };
  if (/haste/.test(id)) return { spiker: 1, tactical: 1 };
  if (rule.healIfNoTarget || /turn_life|heal|potion/.test(id)) return { tactical: 2 };
  if (kind === 'damage') {
    if (bot.contact || /super_force|harm/.test(id)) return { spiker: 2, fighter: 0.5 };
    if (rule.throwTokens || /throw|arrow|shot|spear|javelin/.test(id)) return { range: 2.5 };
    return { damage: 2.5 };
  }
  if (kind === 'defence') return /shield|inner_fire|fossil/.test(id) ? { fighter: 1, tactical: 0.5 } : { tactical: 1.5 };
  return { tactical: 2 };
}
// u = { actions: { A, M, B, P, EM, EP } counts, effects: [{ id, kind, bot, rule }], skills: [{ id, requires }],
//       classes: [ids], breath: bool, stats: { vitality, world, matter, will } }
// → [{ role, pct }] — the three strongest roles, multiples of 10 summing to 100 (largest remainder).
export function roleMix(u) {
  const w = Object.fromEntries(ROLES.map(r => [r, 0]));
  const add = (o, f = 1) => { for (const [r, v] of Object.entries(o || {})) if (r in w) w[r] += v * f; };
  const A = u.actions || {};
  add({ fighter: 1 }, A.A || 0); add({ fighter: 0.5, tactical: 0.2 }, A.B || 0);
  add({ tactical: 0.3, damage: 0.3 }, (A.P || 0) + (A.EP || 0)); add({ spiker: 0.2, range: 0.1 }, A.M || 0);
  for (const e of u.effects || []) add(effectRoles(e.id, e.kind, e.bot || {}, e.rule || {}));
  for (const s of u.skills || []) add(s.requires === 'A' ? { fighter: 1, spiker: 0.5 } : { tactical: 0.5 });
  for (const c of u.classes || []) add(classRoles(c));
  if (u.breath) add({ range: 3 });
  const st = u.stats || {}, best = STATS.slice().sort((a, b) => (st[b] || 0) - (st[a] || 0))[0];
  if (Object.values(st).some(v => v > 0)) add(best === 'will' ? { damage: 1 } : best === 'world' ? { tactical: 1 } : { fighter: 1 });
  const top = ROLES.map(r => ({ role: r, w: w[r] })).filter(x => x.w > 0).sort((a, b) => b.w - a.w || ROLES.indexOf(a.role) - ROLES.indexOf(b.role)).slice(0, 3);
  if (!top.length) return [{ role: 'fighter', pct: 100 }];
  const sum = top.reduce((s, x) => s + x.w, 0);
  const raw = top.map(x => ({ role: x.role, t: (x.w / sum) * 10 }));
  const out = raw.map(x => ({ role: x.role, pct: Math.floor(x.t), rem: x.t - Math.floor(x.t) }));
  let left = 10 - out.reduce((s, x) => s + x.pct, 0);
  for (const x of [...out].sort((a, b) => b.rem - a.rem)) { if (left <= 0) break; x.pct++; left--; }
  return out.filter(x => x.pct > 0).map(x => ({ role: x.role, pct: x.pct * 10 })).sort((a, b) => b.pct - a.pct || ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
}
export const mixCsv = (mix) => mix.map(x => `${x.role}:${x.pct}`).join(',');
export const mixOf = (csv) => String(csv || '').split(',').map(s => s.split(':')).filter(([r, p]) => ROLES.includes(r) && Number(p) > 0).map(([role, p]) => ({ role, pct: Number(p) }));
// "Well, I am 50% fighter, 30% spiker and 20% tactical caster."
export function roleLine(mix) {
  const parts = mix.map(x => `${x.pct}% ${ROLE_NAME[x.role]}`);
  if (!parts.length) return 'Well, I am a fighter, through and through.';
  if (parts.length === 1) return `Well, I am ${parts[0]}.`;
  return `Well, I am ${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}.`;
}

// ---- "Describe your personality" ----------------------------------------------------------------------------------
// Lifespans by race (the age is drawn inside it; the band says young / grown / old)
const RACE_AGE = {
  race_high_elves: [60, 700], race_dark_elves: [50, 500], race_wood_elves: [50, 600], race_elves: [50, 600], race_dwarves: [30, 260], race_undead: [40, 900],
  race_daemons: [100, 3000], race_lizardmen: [10, 120], race_ssrathi: [15, 150], race_orcs: [12, 45], race_goblins: [8, 40], race_minotaurs: [18, 90], race_swarm: [2, 30],
};
const BRAVE_RE = /\b(brave|bold|fearless|proud|reckless|fierce|valiant|zealous|stubborn|wrathful|honou?rable|loyal|steadfast|vengeful)\b/i;
const TIMID_RE = /\b(cowardly|timid|cautious|wary|nervous|shy|meek|fearful|anxious|craven|sly|shrewd|scheming)\b/i;
// facts = { gender, age, age_band, temper, courage, feelings } — from the persona (16 personalities), the race and the seed;
// the gender: a stated one (the 8B profile / the NPC def), else the name's (Hilda is a woman), else seeded
export function unitFacts({ seed = '', key = '', race = '', persona = null, raceTemper = '', creature = false, gender = '', name = '' }) {
  const h = (tag) => hash32(`${seed}:tt:${tag}:${key}`);
  const byName = name ? genderOfName(name, { creature }) : null;
  const g = ['male', 'female'].includes(gender) ? gender : byName || (creature ? 'none' : h('g') % 2 ? 'female' : 'male');   // a monster: no man nor woman unless its name says so
  const [lo, hi] = RACE_AGE[race] || [17, 75];
  const age = lo + (h('age') % (hi - lo + 1));
  const band = age < lo + (hi - lo) * 0.25 ? 'young' : age > lo + (hi - lo) * 0.7 ? 'old' : 'grown';
  const temper = ['calm', 'touchy', 'volatile'].includes(persona?.temper) ? persona.temper : ['calm', 'touchy', 'volatile'].includes(raceTemper) ? raceTemper : pick(['calm', 'touchy', 'volatile'], h('t'));
  const traits = (persona?.traits || []).join(' ');
  let c = (h('c') % 41) / 100 + 0.3;   // 0.30..0.70
  if (BRAVE_RE.test(traits)) c += 0.25;
  if (TIMID_RE.test(traits)) c -= 0.25;
  if (temper === 'volatile') c += 0.05;
  c = clamp(c, 0, 1);
  const courage = c >= 0.72 ? 'brave' : c >= 0.5 ? 'steady' : c >= 0.3 ? 'cautious' : 'cowardly';
  const FEEL = { brave: ['eager for the next fight', 'proud to march with you', 'restless when nothing happens'], steady: ['content at your side', 'watchful, but at ease', 'quietly glad of the company'],
    cautious: ['uneasy so far from home', 'wary of every shadow', 'hopeful, if you keep your word'], cowardly: ['afraid, if I tell the truth', 'homesick and jumpy', 'brave only when you stand near'] };
  return { gender: g, age, age_band: band, temper, courage, feelings: pick(FEEL[courage], h('f')) };
}
export const factsLine = (f) => `${f.gender === 'none' ? 'ageless thing' : f.gender}, ${f.age} years (${f.age_band}), ${f.temper}, ${f.courage}`;

// ---- voices: js/tts-voices.js voiceFor (b1, 2026-12-07 — race, role, size, temper, traits, language) ----------------
// voiceWho = what a unit publishes (snapshot voice_who_json) so any device picks the same voice in any language: my
// facts ride as the hint, so the voice is the gender and the age the unit itself says it is.
// from8B: the gender came from the unit's 8B profile voice — then it beats the name in voiceFor
export function voiceWho({ seed = '', key = '', race = '', role = '', name = '', unit = '', persona = null, life = 0, facts, from8B = false, style = '', shade = null }) {   // shade: agenda.mjs voiceShade (GameModels voice behaviour)   // unit: the unit type (WBC3 look)
  const f = facts || unitFacts({ seed, key, race, persona, name, creature: role === 'creature' });
  return { key: `${seed}:${key}`, race, role, name: String(name || '').slice(0, 60), ...(unit ? { unit: String(unit).slice(0, 40) } : {}), persona: { temper: f.temper, traits: (persona?.traits || []).slice(0, 6) }, life: Number(life) || 0,
    hint: { ...(f.gender === 'male' || f.gender === 'female' ? { gender: f.gender, ...(from8B ? { from8B: true } : {}) } : { pitch: -10, rate: -6 }), age: f.age_band, courage: f.courage, ...(style ? { style } : {}) }, ...(shade ? { shade } : {}) };
}
// → { voice, rate (%), pitch (Hz), gender } for a language (default English)
export const voiceOf = (who, lang = DEFAULT_LANG) => voiceFor({ ...who, lang });
export const voiceCsv = (v) => `${v.voice}|${v.rate}|${v.pitch}`;
export function voiceParse(s) {
  const [voice, rate, pitch] = String(s || '').split('|');
  return /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]+Neural$/.test(voice || '') ? { voice, rate: clamp(Number(rate) || 0, -50, 50), pitch: clamp(Number(pitch) || 0, -50, 50) } : null;
}

// ---- its own mission --------------------------------------------------------------------------------------------
// ctx = { seed, key, n (its mission number: 0, 1 …), facts, persona, villages: [{ id, name, team, race, q, r, dist }]
//         (other peoples, from its home), dens: [{ q, r, source, dist }] } → { id, kind, need, name?, q?, r? }
//   slay — `need` enemies killed while it follows the hero · visit — come within 4 hexes of that village
//   den  — `need` enemies killed within 8 hexes of that lair
export function missionPick({ seed = '', key = '', n = 0, facts = {}, persona = null, villages = [], dens = [] }) {
  const h = (tag) => hash32(`${seed}:tt:mission:${n}:${tag}:${key}`);
  const curious = (persona?.curiosity ?? 0.5) >= 0.6;
  const bold = facts.courage === 'brave' || facts.courage === 'steady';
  const kinds = [...(bold ? ['slay', 'den', 'slay'] : ['visit', 'slay']), ...(curious ? ['visit'] : [])];
  let kind = pick(kinds, h('k'));
  const far = villages.filter(v => v.dist >= 30 && v.dist <= 260);
  const lairs = dens.filter(d => d.dist >= 10 && d.dist <= 80);
  if (kind === 'visit' && !far.length) kind = 'slay';
  if (kind === 'den' && !lairs.length) kind = 'slay';
  const id = `m${n}`;
  if (kind === 'visit') { const v = pick(far.slice(0, 4), h('v')); return { id, kind, need: 1, name: v.name || v.team, team: v.team || '', q: v.q, r: v.r }; }
  if (kind === 'den') { const d = pick(lairs.slice(0, 3), h('d')); return { id, kind, need: 2, name: d.source || 'the lair', q: d.q, r: d.r }; }
  return { id, kind: 'slay', need: 3 + (h('s') % 3) };
}
export const MISSION_NEAR = { visit: 4, den: 8 };
export const missionDone = (m, got) => !!m && (Number(got) || 0) >= (m.need || 1);
export function missionText(m, got = 0) {
  if (!m) return '';
  const left = `${Math.min(got, m.need)}/${m.need}`;
  return m.kind === 'visit' ? `see ${m.name} with my own eyes (${got >= 1 ? 'done' : 'not yet'})`
    : m.kind === 'den' ? `slay ${m.need} of the brood at ${m.name} (${left})` : `slay ${m.need} of our enemies at your side (${left})`;
}
export const bestStat = (stats) => STATS.slice().sort((a, b) => (stats?.[b] || 0) - (stats?.[a] || 0) || STATS.indexOf(a) - STATS.indexOf(b))[0];

// ---- the formation (planning only) --------------------------------------------------------------------------------
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
export const hexD = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
export const ring = (c, k) => {
  if (k === 0) return [{ q: c.q, r: c.r }];
  const out = []; let h = { q: c.q + DIRS[4][0] * k, r: c.r + DIRS[4][1] * k };
  for (let i = 0; i < 6; i++) for (let j = 0; j < k; j++) { out.push(h); h = { q: h.q + DIRS[i][0], r: h.r + DIRS[i][1] }; }
  return out;
};
// The hex a role wants: ctx = { role, me, hero, foe (the enemy nearest the hero), fighter (my team's fighter's hex or
// null), free(q, r) } → { q, r } | null (null: where I stand is right, or nothing fits)
export function formationSpot({ role, me, hero, foe, fighter = null, free = () => true }) {
  const dH = hexD(hero, foe);
  const ok = (h) => (h.q === me.q && h.r === me.r) || free(h.q, h.r);
  const best = (list) => list.filter(ok).sort((a, b) => hexD(a, me) - hexD(b, me) || a.q - b.q || a.r - b.r)[0] || null;
  if (role === 'fighter') return best(ring(hero, 1).filter(h => hexD(h, foe) < dH).sort((a, b) => hexD(a, foe) - hexD(b, foe)).slice(0, 2));
  if (role === 'damage') {
    const anchor = fighter || best(ring(hero, 1).filter(h => hexD(h, foe) < dH)) || hero;
    return best(ring(anchor, 1).filter(h => hexD(h, foe) <= hexD(anchor, foe) && hexD(h, hero) <= 2 && !(h.q === hero.q && h.r === hero.r)));
  }
  if (role === 'tactical' || role === 'spiker') return best(ring(hero, 1).filter(h => hexD(h, foe) >= dH));
  if (role === 'range') return best(ring(hero, 2).filter(h => hexD(h, foe) > dH)) || best(ring(hero, 1).filter(h => hexD(h, foe) > dH));
  return null;
}
// The spiker's prey: the most hurt enemy within reach (life share, then life, then id) — [{ id, life, life_max, dist }]
export function spikerPrey(enemies, reach = SPIKER_REACH) {
  return enemies.filter(e => e.dist <= reach && e.life > 0)
    .sort((a, b) => a.life / Math.max(1, a.life_max || a.life) - b.life / Math.max(1, b.life_max || b.life) || a.life - b.life || (a.id < b.id ? -1 : 1))[0] || null;
}

// ---- scouting -----------------------------------------------------------------------------------------------------
export { compass };   // js/villages.js: the direction as the map shows it (8 ways)
// where to go: the direction (0..5) whose ray I have seen the least of; ties by the seed. seen(q, r) → bool
export function scoutDir({ seed = '', key = '', n = 0, from, seen = () => false, walkable = () => true }) {
  const score = DIRS.map(([dq, dr], i) => {
    let s = 0;
    for (let k = 4; k <= 24; k += 4) { const h = { q: from.q + dq * k, r: from.r + dr * k }; if (!seen(h.q, h.r)) s += 2; if (!walkable(h.q, h.r)) s -= 1; }
    return { i, s, t: hash32(`${seed}:tt:scout:${n}:${i}:${key}`) };
  });
  return score.sort((a, b) => b.s - a.s || a.t - b.t)[0].i;
}
export const scoutGoal = (from, dir, k = SCOUT_MAX) => ({ q: from.q + DIRS[dir][0] * k, r: from.r + DIRS[dir][1] * k });
// what it saw → the report it brings back. sight = { kind: 'enemy' | 'village' | 'outpost' | 'lair' | 'nothing', name,
// count, q, r, life?, team?, race? } · hero = where it finds the hero
export function reportText(sight, hero) {
  if (!sight || sight.kind === 'nothing') return `Nothing out there — I went ${sight?.went ?? SCOUT_MAX} hexes to the ${sight?.dir || 'unknown'} and saw no one.`;
  const where = hero ? `${Math.round(hexD(hero, sight))} hexes ${compass(hero, sight)} of you` : 'out there';
  if (sight.kind === 'enemy') return `Enemies, ${where}: ${sight.count > 1 ? `${sight.count} of them — ${sight.name} and ${sight.count - 1} more` : sight.name}${Number.isFinite(sight.life) ? ` (life ${sight.life})` : ''}.`;
  if (sight.kind === 'lair') return `A lair, ${where}: ${sight.name}${sight.state ? ` — ${sight.state}` : ''}.`;
  return `${sight.kind === 'outpost' ? 'An outpost' : 'A village'}, ${where}: ${sight.name}${sight.team ? ` of ${sight.team}` : ''}${sight.race ? ` (${sight.race})` : ''}.`;
}

// ---- the words (8B on the hero's device, lazily; the fallbacks meanwhile) ----------------------------------------
export const TT_SYSTEM = 'You voice the units of a fantasy hex-map game who follow a hero. Answer with JSON only. Plain spoken words in the unit\'s own voice; at most one emoji per line.';
export function ttPrompt({ name, people = '', role = '', persona = null, pattern = null, facts, mix, mission }) {
  const S = persona || {}, P = pattern || {};
  return [`Unit: ${name}${role ? `, a ${role}` : ''}${people ? ` of the ${people}` : ''}. It now follows the hero.`,
    `Facts: ${factsLine(facts)}; feels ${facts.feelings}.`,
    S.name ? `Personality (${S.name}): ${S.summary || ''} Traits: ${(S.traits || []).join(', ')}. Speech: ${S.speech?.style || ''}` : '',
    P.name ? `Its village's way (${P.name}): ${P.summary || ''} Priorities: ${(P.priorities || []).join(', ')}.` : '',
    `How it fights: ${roleLine(mix)}`,
    `Its own mission: ${missionText(mission, 0)}.`,
    'Write: self = one or two sentences on how it sees itself in a fight, after it said its percentages (under 160 characters, do not repeat the numbers);',
    'personality = how it describes itself to the hero: brave or not, its feelings, its age and what it is, hints of its ways (under 300 characters);',
    'mission = it asks the hero for help with its own mission, naming it (under 170 characters); thanks = what it says when the mission is done (under 110 characters);',
    'scout = what it says when sent to scout (under 80 characters); report = how it opens a scouting report (under 50 characters);',
    `roles = how it answers when ordered to act as each role (each under 80 characters): ${ROLES.map(r => `${r} = ${ROLE_NAME[r]}`).join('; ')}.`,
    `JSON: {"self": "...", "personality": "...", "mission": "...", "thanks": "...", "scout": "...", "report": "...", "roles": {${ROLES.map(r => `"${r}": "..."`).join(', ')}}}`].filter(Boolean).join('\n');
}
const TT_MAX = { self: 180, personality: 340, mission: 190, thanks: 130, scout: 100, report: 70 };
export const ttSchema = () => ({ type: 'object', additionalProperties: false, required: [...Object.keys(TT_MAX), 'roles'], properties: {
  ...Object.fromEntries(Object.entries(TT_MAX).map(([k, n]) => [k, { type: 'string', maxLength: n }])),
  roles: { type: 'object', additionalProperties: false, required: ROLES, properties: Object.fromEntries(ROLES.map(r => [r, { type: 'string', maxLength: 100 }])) } } });
export function parseTT(o, by = '8B') {
  const w = Object.fromEntries(Object.entries(TT_MAX).map(([k, n]) => [k, ttClean(o?.[k], n)]));
  w.roles = Object.fromEntries(ROLES.map(r => [r, ttClean(o?.roles?.[r], 100)]).filter(([, s]) => s));
  w.by = by;
  return w.self && w.personality && w.mission ? w : null;
}
// the rules' words (before the 8B wrote them, or without it)
export function ttFallback({ facts, mix, mission, got = 0, persona = null }) {
  const f = facts, n = hash32(`${f.age}:${f.temper}`);
  const self = { fighter: 'Put me in front; I hold.', damage: 'Give me a clear line and I burn them down.', tactical: 'I win fights before the blades cross.', range: 'Far is where I strike best.', spiker: 'I find the weak one and end it.' }[mix[0]?.role || 'fighter'];
  const what = f.gender === 'none' ? 'I am no man nor woman' : `I am a ${f.gender === 'female' ? 'woman' : 'man'}`;
  const cour = { brave: 'I do not run.', steady: 'I keep my head.', cautious: 'I look before I leap.', cowardly: 'I will not lie: danger frightens me.' }[f.courage];
  const ways = persona?.traits?.length ? ` They call me ${persona.traits.slice(0, 2).join(' and ')}.` : '';
  return {
    self, by: 'rules',
    personality: `${what} of ${f.age} years, ${f.temper} by nature. ${cour} Right now I am ${f.feelings}.${ways}`,
    mission: mission ? `I have a mission of my own: ${missionText(mission, got).replace(/ \([^)]*\)$/, '')}. Help me with it and I will serve you longer.` : 'I have no mission of my own — yours is mine.',   // the progress follows (ttAnswer)
    thanks: 'It is done! I owe you more than steel.',
    scout: pick(['I will look around and come back.', 'Wait for me — I go ahead.', 'Eyes open, feet quiet. Back soon.'], n),
    report: pick(['Here is what I saw:', 'Listen —', 'I saw it myself:'], n),
    roles: Object.fromEntries(ROLES.map(r => [r, `As you say: I act as the ${ROLE_NAME[r]}.`])),
  };
}
