// Map buildings and big landmarks (user rulings 2026-11-12). A unit gets a
// building's bonus while it stands there — nothing is consumed, the building
// stays. PURE (seed, q, r) → bonus, shared by the resolver (peer.mjs) and the
// browser (object card, stat pills), so every peer reads the same bonus off the
// same hex. The catalogue text (assets/features/feature_table.json `label` /
// `desc`) picks the flavour where it says something ("Resting here restores 1
// life" does exactly that); the hex hash picks the rest.
//
// Every walkable building does something (ruling #2, 2026-11-12):
//   stat: { vitality|world|matter|will: 5..10 }  added to that stat while here — it
//             raises the life maximum by the usual round((Σstats+bonus)/10) rule
//   power: one of
//     { kind: 'skill', skill }      a skill rides free on every action played here
//                                    (when the action fits it — Dodge on anything,
//                                    Powerful Attack on an Attack, …)
//     { kind: 'stance', code }      an Empty Posture here fights as `code` (P / B)
//     { kind: 'teleport' }          stepping in sends a hero to `teleportTargets`
//     { kind: 'walls' }             standing here at the end of a turn's 3rd action raises the next arc of
//                                    its wall ring 5 hexes out; a wall lasts until destroyed; a complete ring:
//                                    the building does nothing until 50 turns later (js/building-walls.js)
//     { kind: 'mend' }              end of the 3rd action here: +1 life
//     { kind: 'explore' }           end of the 3rd action here: a distant place
//                                    (20–28 hexes away) is explored
//     { kind: 'draw' }              end of the 3rd action here: draw a card
//     { kind: 'learn' }             (University / School / Academy / Library) end of the 3rd
//                                    action here: a random effect card joins your discard pile
//   Temples always mend (+1 life at the end of the 3rd action).
//   A dungeon (Dungeon / Lair / Cave / Crypt …, bonus { dungeon: true }, nothing else) is a pure trap
//   building: while unexplored it holds one random trap effect; the hero who ends the turn's 3rd
//   action there springs it, its card goes to that hero's discard pile and the dungeon is explored
//   (world edit `dng:q,r` { explored: turn }) — it re-arms with a new effect 5 turns later.
//     { kind: 'hurt' }              (haunted / plague text) end of the 3rd action: −1 life
//   A fortress (power { kind: 'fortress', stat, value }, no stat bonus) blocks the
//   way. Rework (user ruling 2026-11-14, data/rules.json rule_building_fortress →
//   FORTRESS below): its value is 30..60; a unit within `near` hexes STAT-BUYS it —
//   once per action (`per`) an emission of that stat banks the unit's stat; once the
//   bank reaches the value the fortress breaks (world edit `bld:q,r` gone, consumed
//   for everybody) and the breaker point-buys round(value / 10) dice: the HIGHEST die is a
//   character stat bonus token on that stat, the same kind Artifice makes (one per element,
//   replaces an earlier one only if higher; destroyable under Rule 24 like any stat token).
// Text extras kept from the first pass (all optional):
//   rest: n | 'all', restNear, guard: n, cover: n, sword: n, sanctuary, sight: n
import { featureAt, onFeaturesChanged } from './features.js';
import { bigFeatureAt } from './bigfeature.js';
import { hash32 } from './map.js';
import { WALL_REBUILD_TURNS } from './building-walls.js';

const DIRS = [[+1, 0], [+1, -1], [0, -1], [-1, 0], [-1, +1], [0, +1]];
const STATS = ['vitality', 'world', 'matter', 'will'];
const STAT_NAME = { vitality: 'Vitality', world: 'World', matter: 'Matter', will: 'Will' };
// Skills a building can lend: the non-permanent ones the resolver implements. Skill isolation (2026-11-22): the
// list is no longer written here — it is the skill definitions' flags.buildingSkill order (skills.mjs
// BUILDING_SKILLS; today dodge, powerful_attack, intimidation, grapple, disruption_move, bluff, counter_spell). It is
// part of the (seed, q, r) contract (its length and order pick the skill), so the caller MUST supply it before a
// skill building is rolled: peer.mjs from skills.mjs, the browser (main.js) from the peer's hello. Unset → a skill
// building's `power.skill` throws when read (never a silently different roll). `names` (id → display name) feed
// bonusText; an id without a name shows the id.
export const BUILDING_SKILLS = [];
const SKILL_NAME = {};
let _buildingSkillsSet = false;
export function setBuildingSkills(ids, names = null) {
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id)) throw new Error(`setBuildingSkills: a non-empty list of skill ids is required (got ${JSON.stringify(ids)})`);
  BUILDING_SKILLS.length = 0; BUILDING_SKILLS.push(...ids);
  for (const k of Object.keys(SKILL_NAME)) delete SKILL_NAME[k];
  const nameOf = typeof names === 'function' ? names : (id) => names?.[id];
  for (const id of ids) { const n = nameOf(id); if (typeof n === 'string' && n) SKILL_NAME[id] = n; }
  _buildingSkillsSet = true;
  clearBuildingBonusMemo();
  return BUILDING_SKILLS;
}
export const buildingSkillsSet = () => _buildingSkillsSet;
// The skill a skill building on (q, r) lends. Unset list: an enumerable getter that throws on read, so the bonus
// object keeps its shape for callers that never look at the skill (fortressAt / dungeonAt in tools and join-plan).
function skillPower(kind, u) {
  if (_buildingSkillsSet) return { kind, skill: pickBy(u, BUILDING_SKILLS) };
  const p = { kind };
  Object.defineProperty(p, 'skill', { enumerable: true, configurable: true, get() { throw new Error('building-bonus.js: setBuildingSkills() was not called — the building skill list (skills.mjs BUILDING_SKILLS / hello.building_skills) is unknown, refusing to roll a skill building'); } });
  return p;
}
const STANCE_NAME = { P: 'Posture', B: 'Block' };

// FNV-1a alone barely moves its top bits when only the last characters differ (neighbour hexes rolled alike),
// so mix it (murmur3 finaliser) before scaling to [0, 1).
const mix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h >>> 0; };
const roll = (seed, q, r, salt) => mix(hash32(`${seed}:bld:${salt}:${q}:${r}`)) / 4294967296;
const pickBy = (u, list) => list[Math.min(list.length - 1, Math.floor(u * list.length))];

// First match wins; tested against `${label} ${desc}`. The extras ride on top of the stat + power.
const BUILDING_RULES = [
  [/restores all lost life/i,                                   { rest: 'all' }],
  [/healing orb|resting adjacent heal|ending its turn adjacent heals/i, { rest: 1, restNear: true }],
  [/rest\w*[^.]*restores? 2 life|restore 2 life/i,              { rest: 2 }],
  [/rest\w*[^.]*restores? 1 life|restores 1 life/i,             { rest: 1 }],
  [/sanctuary/i,                                                { sanctuary: true }],
  [/ignore the first hit|cannot be pushed|cannot be ambushed/i, { guard: 1 }],
  [/\+1 block|\+1 to the next block|ramparts|cover:/i,          { cover: 1 }],
  [/\+1 (to the next )?attack|winning a fight|fire resistance|first visitor fights/i, { sword: 1 }],
  [/watch tower|reveals? (8 hexes|the map)|sees the whole/i,    { sight: 8 }],
];
// Which stat the boon favours, from the text (else the hash picks one).
const STAT_HINTS = [
  [/mine|quarry|foundry|furnace|forge|smith|mason/i, 'matter'],
  [/library|guild|school|academy|skill|mage|wizard|arcane/i, 'will'],
  [/temple|portal|ring|henge|obelisk|shrine|altar|grove|pool|tower/i, 'world'],
  [/barn|depot|shop|trad|alchemist|hut|camp|farm|inn|tavern|tree of life|healing/i, 'vitality'],
];
// Which power the text suggests (else the hash picks one by weight).
const POWER_HINTS = [
  [/portal|gate|henge|stone circle|ring of|waystone|teleport/i, 'teleport'],
  [/castle|fort|keep|citadel|bastion|stronghold|garrison|fortress/i, 'fortress'],
  [/watch|lookout|observ|beacon|spire/i, 'explore'],
  [/universit|school|academ|college|library|archive|scriptor/i, 'learn'],
  [/temple|shrine|altar|chapel|church|tree of life|healing|sanct/i, 'mend'],
  [/arena|training|barracks|dojo|camp|war/i, 'stance'],
  [/mage|wizard|arcane|crystal|orb|obelisk|magic|totem/i, 'skill'],
  [/quarry|mine|mason|forge|foundry|lumber/i, 'walls'],
];
// These names always get their power (user ruling 2026-11-12): temples mend, schools teach.
const POWER_ALWAYS = [[/temple/i, 'mend'], [/universit|school|academ|college|library/i, 'learn']];
export const DUNGEON = /dungeon|lair|cave|crypt|catacomb|cavern|grotto|\bden\b|hive|\bnest\b|burrow|warren/i;   // + hive / nest / burrow / warren: the dens (js/dens.js, 2026-11-29)
export const DUNGEON_REARM_TURNS = 5;
export const LEARN_REARM_TURNS = 60;   // a school teaches once, then is explored for 60 turns
const POWER_WEIGHTS = [['skill', 18], ['stance', 12], ['mend', 14], ['teleport', 10], ['walls', 9], ['explore', 10], ['draw', 9], ['fortress', 10]];
const HARMFUL = /lose 1 life|costs 1 life|haunted|plague|pit\b/i;

// Big landmarks: ruins, mines, rock piles and wrecks span their anchor hex and
// the six around it (`wide`); a tree or log gives its cover on its own hex only
// (forests are everywhere — cover on every hex near one would be no bonus at all).
const BIG_RULES = [
  [/temple|colonnade|ruin/i,           { rest: 1, stat: { world: 3 }, wide: true }],
  [/mine/i,                            { stat: { matter: 4 }, wide: true }],
  [/boulder|rock/i,                    { guard: 1, wide: true }],
  [/shipwreck/i,                       { stat: { vitality: 4 }, wide: true }],
  [/log/i,                             { cover: 1, stat: { vitality: 1 } }],
  [/tree|palm|pine/i,                  { cover: 1 }],
];

function ruleFor(rules, text, fallback) {
  for (const [re, b] of rules) if (re.test(text)) return b;
  return fallback;
}

// The full bonus of the catalogue building on (q, r) — deterministic from seed + hex + text.
export function buildingBonus(seed, q, r, f) {
  // A building created during play (features.js overlay, 2026-11-14): a fixed bonus (Priest's Shrine), or an
  // exact copy of the one it was copied from (Animator) — rolled on the source hex.
  if (f.placed && f.bonus) return JSON.parse(JSON.stringify(f.bonus));
  // A village building (js/villages.js): its GameModels bank is a fortress threshold — stat-buy it like the Citadel.
  if (f.village && f.bank) return { power: { kind: 'fortress', stat: f.bank.stat, value: f.bank.value } };
  if (f.placed && f.copy_of && Number.isInteger(f.copy_of.q) && Number.isInteger(f.copy_of.r)) { q = f.copy_of.q; r = f.copy_of.r; }
  const text = `${f.label || ''} ${f.desc || ''}`;
  // A themed building (features.js) does what it looks like: its theme is its power.
  if (f.theme === 'dungeon' || (!f.theme && DUNGEON.test(f.label || ''))) return { dungeon: true };
  const extras = ruleFor(BUILDING_RULES, text, {});
  let kind = f.theme || ruleFor(POWER_HINTS, text, null);
  if (!f.theme) {
  // Text hints win half the time, so two Temples are not always the same building.
  if (!kind || roll(seed, q, r, 'hint') < 0.5) {
    const total = POWER_WEIGHTS.reduce((a, [, w]) => a + w, 0);
    let u = roll(seed, q, r, 'power') * total;
    for (const [k, w] of POWER_WEIGHTS) { u -= w; if (u < 0) { kind = k; break; } }
    kind ||= 'skill';
  }
  for (const [re, k] of POWER_ALWAYS) if (re.test(text)) { kind = k; break; }
  if (HARMFUL.test(text)) kind = 'hurt';
  // Every Shrine holds exactly one skill, rolled from its hex (user ruling 2026-11-12).
  if (/shrine/i.test(f.label || '')) kind = 'skill';
  }
  const stat = ruleFor(STAT_HINTS, text, null) && roll(seed, q, r, 'shint') < 0.6 ? ruleFor(STAT_HINTS, text, null) : pickBy(roll(seed, q, r, 'stat'), STATS);
  if (kind === 'fortress') return { power: { kind, stat, value: fortressValue(seed, q, r) } };
  const power = kind === 'skill' ? skillPower(kind, roll(seed, q, r, 'skill'))
    : kind === 'stance' ? { kind, code: roll(seed, q, r, 'stance') < 0.6 ? 'P' : 'B' }
    : { kind };
  return { ...extras, stat: { [stat]: 5 + Math.floor(roll(seed, q, r, 'sval') * 6) }, power };
}

// One line a player reads on the object card / log.
export function bonusText(b) {
  if (!b) return '';
  const out = [];
  for (const [k, v] of Object.entries(b.stat || {})) out.push(`+${v} ${STAT_NAME[k] || k} (your life maximum follows)`);
  const p = b.power;
  if (p?.kind === 'fortress') out.push(fortressText(p));
  if (p?.kind === 'skill') out.push(`${SKILL_NAME[p.skill] || p.skill} rides free on every action you play here (when the action fits it)`);
  if (p?.kind === 'stance') out.push(`an Empty Posture here fights as ${STANCE_NAME[p.code]}`);
  if (p?.kind === 'teleport') out.push('stepping in teleports a hero far away');
  if (p?.kind === 'walls') out.push(`stand here at the end of a turn: the next arc of a wall ring rises 5 hexes away — it stands until destroyed; once the ring is complete the building does nothing, and ${WALL_REBUILD_TURNS} turns later standing here rebuilds what fell`);
  if (p?.kind === 'mend') out.push('stand here at the end of a turn: +1 life');
  if (p?.kind === 'explore') out.push('stand here at the end of a turn: a place 20+ hexes away is explored');
  if (p?.kind === 'draw') out.push('stand here at the end of a turn: draw a card');
  if (p?.kind === 'learn') out.push(`unexplored, it teaches once: stand here at the end of a turn — a random effect card joins your discard pile; then it is explored, and teaches again ${LEARN_REARM_TURNS} turns later`);
  if (b.dungeon) out.push(`a dungeon — unexplored, it hides a trap: end a turn's 3rd action here to explore it (the trap springs on you, its card joins your discard pile); it is unexplored again ${DUNGEON_REARM_TURNS} turns later`);
  if (p?.kind === 'hurt') out.push('cursed — stand here at the end of a turn: −1 life');
  if (b.rest) out.push(`rest here (Empty Posture, unhurt): ${b.rest === 'all' ? 'all lost life' : `+${b.rest} life`} once per turn${b.restNear ? ' — also on the hexes around it' : ''}`);
  if (b.sanctuary) out.push('no combat damage lands on you here');
  if (b.guard) out.push(`ignore the first ${b.guard} combat damage each action`);
  if (b.cover) out.push(`Block here: ${b.cover} less damage`);
  if (b.sword) out.push(`Attack from here: +${b.sword} damage`);
  if (b.sight) out.push(`see ${b.sight} hexes around`);
  return out.join(' · ');
}

const _memo = new Map();   // `${seed}|q,r` → { source, bonus } | null
const _fzMemo = new Map();   // `${seed}|q,r` → the fortress on that hex | null (fortressAt), cleared with _memo
// Bonus for a unit standing on (q, r): the catalogue building there, else a big
// landmark whose footprint covers it, else a rest-near building next door.
export function buildingBonusAt(seed, q, r) {
  const key = `${seed}|${q},${r}`;
  if (_memo.has(key)) return _memo.get(key);
  let res = null;
  const f = featureAt(seed, q, r);
  if (f && f.kind !== 'wall' && f.kind !== 'bridge') res = { source: f.label || f.id, kind: 'building', bonus: buildingBonus(seed, q, r, f) };
  if (!res) {
    for (const [dq, dr] of [[0, 0], ...DIRS]) {
      const big = bigFeatureAt(seed, q + dq, r + dr);
      if (!big) continue;
      const b = ruleFor(BIG_RULES, big.label || '', null);
      if (b && (b.wide || (dq === 0 && dr === 0))) { res = { source: big.label || big.id, kind: 'big_feature', bonus: b }; break; }
    }
  }
  if (!res) {
    for (const [dq, dr] of DIRS) {
      const n = featureAt(seed, q + dq, r + dr);
      if (!n || n.kind === 'wall' || n.kind === 'bridge') continue;
      const b = ruleFor(BUILDING_RULES, `${n.label || ''} ${n.desc || ''}`, null);
      if (b?.restNear) { res = { source: n.label || n.id, kind: 'building', bonus: { rest: b.rest, restNear: true } }; break; }
    }
  }
  if (_memo.size > 20000) _memo.clear();
  _memo.set(key, res);
  return res;
}
// A standing fortress on (q, r) (not yet broken — `gone` is the set of broken `bld:q,r` ids).
export function fortressAt(seed, q, r, gone = null) {
  // memoised per hex like buildingBonusAt (a pure function of seed + catalogs; `gone` is applied after) — on ~v5 maps
  // the bots' and the resolver's blocking checks ask it for every step (2026-12-08: 96 µs → a map lookup)
  const key = `${seed}|${q},${r}`;
  let fz = _fzMemo.get(key);
  if (fz === undefined) {
    fz = fortressBase(seed, q, r);
    if (_fzMemo.size > 60000) _fzMemo.clear();
    _fzMemo.set(key, fz);
  }
  return fz && gone && gone.has(fz.id) ? null : fz;
}
function fortressBase(seed, q, r) {
  // a multi-hex village building (js/villages.js layout 4): each of its hexes is the one fortress of its anchor
  const f = featureAt(seed, q, r), part = f?.part;
  if (part) return fortressBase(seed, part.q, part.r);
  const b = buildingBonusAt(seed, q, r);
  if (b?.kind !== 'building' || b.bonus.power?.kind !== 'fortress') return null;
  const hexes = f?.hexes;
  return { id: `bld:${q},${r}`, q, r, source: b.source, ...b.bonus.power, ...(hexes ? { hexes } : {}) };
}
// How far (q, r) is from a fortress: from its nearest hex (a multi-hex building is next to you along its whole edge).
export function fortressDistance(fz, q, r) {
  const d = (a, b) => (Math.abs(a - q) + Math.abs(b - r) + Math.abs(a + b - q - r)) / 2;
  return fz?.hexes ? Math.min(...fz.hexes.map(([a, b]) => d(a, b))) : d(fz.q, fz.r);
}
// ---- Fortress stat buy (user ruling 2026-11-14) ----
// Defaults mirror data/rules.json rule_building_fortress `data.fortress` (tools/fortress-check.mjs keeps the
// two equal); peer.mjs calls configureFortress() with the data at boot, the browser keeps the defaults.
//   stat_min / stat_max  the fortress value range (deterministic per hex)
//   near                 how close (hexes) a unit must stand to stat-buy it
//   per                  'action' | 'turn' — how often one unit may bank against a fortress
//   bonus_divisor        dice of the break point-buy = round(value / bonus_divisor)
//   bonus                'sum' | 'max' — what of the dice becomes the stat bonus
export const FORTRESS = { stat_min: 30, stat_max: 60, near: 1, per: 'action', bonus_divisor: 10, bonus: 'max' };
export function configureFortress(cfg) {
  if (!cfg || typeof cfg !== 'object') return FORTRESS;
  const int = (v, lo) => Number.isInteger(v) && v >= lo ? v : null;
  const lo = int(cfg.stat_min, 1), hi = int(cfg.stat_max, 1);
  if (lo !== null && hi !== null && hi >= lo) { FORTRESS.stat_min = lo; FORTRESS.stat_max = hi; }
  if (int(cfg.near, 1) !== null) FORTRESS.near = cfg.near;
  if (cfg.per === 'action' || cfg.per === 'turn') FORTRESS.per = cfg.per;
  if (int(cfg.bonus_divisor, 1) !== null) FORTRESS.bonus_divisor = cfg.bonus_divisor;
  if (cfg.bonus === 'sum' || cfg.bonus === 'max') FORTRESS.bonus = cfg.bonus;
  clearBuildingBonusMemo();
  return FORTRESS;
}
// The value (stat) of the fortress on (q, r): stat_min..stat_max, from the hex hash.
export function fortressValue(seed, q, r) {
  return FORTRESS.stat_min + Math.min(FORTRESS.stat_max - FORTRESS.stat_min, Math.floor(roll(seed, q, r, 'fval') * (FORTRESS.stat_max - FORTRESS.stat_min + 1)));
}
export function fortressText(p) {
  const s = STAT_NAME[p.stat] || p.stat;
  return `blocks the way — stand within ${FORTRESS.near} hex${FORTRESS.near === 1 ? '' : 'es'} and stat-buy it: once per ${FORTRESS.per} a ${s} emission (Posture / Empty Posture) banks your ${s}; when the bank reaches ${p.value} the fortress breaks and is gone, and you point-buy ${fortressBonusDice(p.value)} dice — their ${FORTRESS.bonus === 'max' ? 'highest die' : 'sum'} becomes a ${s} bonus token on your character, like Artifice's (it replaces an earlier one of that element only if higher; an enemy emitting ${s} next to you can destroy it — after your permanents, before your tile tokens)`;
}
// Dice of the point-buy a broken fortress grants (round half up, at least one).
export const fortressBonusDice = (value) => Math.max(1, Math.round(value / FORTRESS.bonus_divisor));
// The bonus those dice give.
export const fortressBonusOf = (dice) => !dice?.length ? 0 : FORTRESS.bonus === 'max' ? Math.max(...dice) : dice.reduce((a, d) => a + d, 0);
// One stat-buy emission: `prev` = my bank record ({ id, bank, turn, action } | null), `add` = my stat now.
// → { ok: false, why } when not allowed this time, else { ok: true, bank, broken }.
export function fortressBankStep(prev, fz, add, turn, action) {
  const same = prev && prev.id === fz.id ? prev : null;
  if (same && (FORTRESS.per === 'turn' ? same.turn === turn : same.action === action)) return { ok: false, why: `already banked this ${FORTRESS.per}` };
  const bank = (same?.bank || 0) + Math.max(0, add | 0);
  return { ok: true, bank, broken: bank >= fz.value };
}
// The break bonus is a character stat bonus TOKEN like Artifice's (user ruling 2026-11-14 #2): effect id below,
// its element = the first element (sorted ids) behind the fortress stat, so a Rule 24 emission of that stat finds
// it (destroy order: permanents, then these tokens, then tile tokens). One positive token per element: it
// replaces an earlier one of that element only if higher (effects.mjs placeStatBonusToken).
export const FORTRESS_TOKEN_EFFECT = 'rule_building_fortress';
// Keeps / Fortresses come back (user 2026-12-09: "the Keeps/Fortresses and Den/Lair/Hives should be respawned near by
// their previous locations each 200 rounds in case they were destroyed"): a map fortress (a village building too —
// each of its hexes is its fortress) broken by a stat buy or a ram stands again on its own hexes FORTRESS_RESPAWN_TURNS
// turns (paper rounds) after the break — full value, to be banked anew. The break's turn: its `turn` (since
// 2026-12-10), else its action / 3. A player tower (no map fortress there) never comes back.
export let FORTRESS_RESPAWN_TURNS = 200;
export const setFortressRespawnTurns = (n) => { if (Number.isInteger(n) && n > 0) FORTRESS_RESPAWN_TURNS = n; };   // test knob (peer TEST_RESPAWN_TURNS)
export const goneTurnOf = (e) => Number.isInteger(e?.turn) ? e.turn : Math.floor((Number(e?.at) || 0) / 3);
export const fortressRespawned = (seed, q, r, e, turn) => Number.isInteger(turn) && !!e && !!fortressAt(seed, q, r) && turn - goneTurnOf(e) >= FORTRESS_RESPAWN_TURNS;
// Every other destroyed building comes back too (user 2026-12-29, item 10: "every destroyed building is recreated after
// 500 turns"; keeps / fortresses keep their 200): a building of the map or of a village (one featureAt places — a
// player's tower is not one) broken by a ram, a siege stone or a raid stands again BUILDING_RESPAWN_TURNS after the break.
export let BUILDING_RESPAWN_TURNS = 500;
export const setBuildingRespawnTurns = (n) => { if (Number.isInteger(n) && n > 0) BUILDING_RESPAWN_TURNS = n; };   // test knob
export const buildingRespawned = (seed, q, r, e, turn) => fortressRespawned(seed, q, r, e, turn)
  || (Number.isInteger(turn) && !!e && !fortressAt(seed, q, r) && !!featureAt(seed, q, r) && turn - goneTurnOf(e) >= BUILDING_RESPAWN_TURNS);
export const fortressTokenElem = (stat, elemToStat) => Object.keys(elemToStat || {}).sort().find(el => elemToStat[el] === stat) || null;
// A dungeon on (q, r): { id, q, r, source } (explored or not — the caller reads `dng:q,r` edits).
export function dungeonAt(seed, q, r) {
  const b = buildingBonusAt(seed, q, r);
  return b?.kind === 'building' && b.bonus.dungeon ? { id: `dng:${q},${r}`, q, r, source: b.source } : null;
}
// Is the dungeon explored on `turn`, given the `dng:q,r` edit ({ explored: turn }) if any?
export const dungeonExplored = (edit, turn, rearm = DUNGEON_REARM_TURNS) => !!edit && Number.isInteger(edit.explored) && turn - edit.explored < rearm;
// A school (learn power) on (q, r): { id: 'lrn:q,r', q, r, source } — explored state in `lrn:q,r` edits.
export function schoolAt(seed, q, r) {
  const b = buildingBonusAt(seed, q, r);
  return b?.kind === 'building' && b.bonus.power?.kind === 'learn' ? { id: `lrn:${q},${r}`, q, r, source: b.source } : null;
}
// Where a teleport building sends a hero: up to 12 candidate hexes 8–14 away, in a fixed order per building;
// the resolver takes the first one that is free (no unit, wall or fortress).
export function teleportTargets(seed, q, r) {
  const out = [];
  for (let i = 0; i < 12; i++) {
    const d = 8 + Math.floor(roll(seed, q, r, `tpd${i}`) * 7);
    const [dq, dr] = DIRS[Math.floor(roll(seed, q, r, `tpa${i}`) * 6)];
    const [sq, sr] = DIRS[(DIRS.findIndex(x => x[0] === dq && x[1] === dr) + 2) % 6];
    const k = Math.floor(roll(seed, q, r, `tpk${i}`) * d);
    out.push({ q: q + dq * d + sq * k, r: r + dr * d + sr * k });
  }
  return out;
}
// The wall arc a walls building raises on turn `turn`: 5 connected hexes on the radius-5 ring around it. Each turn's
// arc continues where the previous turn's ended (user 2026-11-28: "not built in a consistent way" — it used to land
// in a random direction every turn), so the arcs that stand at once (3 turns) make one unbroken wall going round;
// where on the ring it starts is fixed per building.
function ringOf(q, r, R = 5) {
  const ring = [];
  let cq = q + DIRS[4][0] * R, cr = r + DIRS[4][1] * R;
  for (let side = 0; side < 6; side++) for (let i = 0; i < R; i++) { ring.push({ q: cq, r: cr, slot: ring.length }); cq += DIRS[side][0]; cr += DIRS[side][1]; }
  return ring;
}
export function wallArc(seed, q, r, turn) {
  const ring = ringOf(q, r);
  const start = Math.floor(roll(seed, q, r, 'arc') * ring.length) + 5 * turn;
  return [-2, -1, 0, 1, 2].map(k => ring[(((start + k) % ring.length) + ring.length) % ring.length]);
}
// The whole ring of a walls building in build order (user ruling 2026-12-01, js/building-walls.js): its 30 hexes
// ({ q, r, slot } — slot = the hex's fixed index on the ring), starting where wallArc's turn-0 arc starts and going
// round, so the arcs raised one after the other make one unbroken wall.
export function wallRing(seed, q, r) {
  const ring = ringOf(q, r);
  const start = Math.floor(roll(seed, q, r, 'arc') * ring.length) - 2;
  return ring.map((_, k) => ring[(((start + k) % ring.length) + ring.length) % ring.length]);
}
// A place 20–28 hexes away an explore building shows on turn `turn`.
export function exploreTarget(seed, q, r, turn) {
  const d = 20 + Math.floor(roll(seed, q, r, `exd${turn}`) * 9);
  const a = Math.floor(roll(seed, q, r, `exa${turn}`) * 6);
  const [dq, dr] = DIRS[a], [sq, sr] = DIRS[(a + 2) % 6];
  const k = Math.floor(roll(seed, q, r, `exk${turn}`) * d);
  return { q: q + dq * d + sq * k, r: r + dr * d + sr * k };
}
// The catalogue arrived / changed (browser fetch, node injection): forget lookups made without it.
// other memos built on buildingBonusAt (dens.js chunk cache) clear with it: onBuildingBonusClear(fn)
const _clearHooks = [];
export const onBuildingBonusClear = (fn) => { _clearHooks.push(fn); };
export function clearBuildingBonusMemo() { _memo.clear(); _fzMemo.clear(); for (const fn of _clearHooks) fn(); }
// Catalogue loads and the placed-building overlay (features.js setPlacedBuildings) change what a hex holds.
onFeaturesChanged(clearBuildingBonusMemo);
