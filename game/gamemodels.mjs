// chaosD6-GameModels (2026-11-24): races, buildings by race, NPCs, monsters, village templates, quests and the agenda
// library as one-file-per-definition JSON (<kind>/<id>.json). The definitions live ONLY in the chaosD6-GameModels repo
// (user 2026-11-24), never in this Code repo. This module loads, checks and compiles them into the one catalog the map
// and the peers read (assets/gamemodels/catalog.json, tools/gamemodels-build.mjs) — that compiled catalog stays here,
// like the Resources catalogues (asset-root.mjs): every peer and the phone must read the same copy.
// GameModels repo, first match wins: env CHAOSD6_GAMEMODELS_DIR | env CHAOSD6_GAMEMODELS_REPO | the first existing of
// GAMEMODELS_REPO_CANDIDATES (null when none: the build tool says so; the game only needs the compiled catalog).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { compileAgenda, expandConds, varsOf, CONTEXT_ROOTS, GOALS, questMet, voiceShade } from './agenda.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Default checkout locations relative to the Code repo root: a true sibling, or /home/galt/repo_radicle_clone2/chaosD6
// + /home/galt/chaosd6-gamemodels-repo.
export const GAMEMODELS_REPO_CANDIDATES = [
  path.resolve(HERE, '..', '..', 'chaosd6-gamemodels-repo'),
  path.resolve(HERE, '..', '..', '..', 'chaosd6-gamemodels-repo'),
  path.resolve(HERE, 'gamemodels-repo'),   // the phone: stage-mobile-bundle's read-only copy in nodejs-project/ (b9, 2026-11-25)
];
const isModelsDir = (d) => { try { return fs.statSync(path.join(d, 'lib')).isDirectory(); } catch { return false; } };
export function resolveGameModelsDir(env = process.env) {
  if (env.CHAOSD6_GAMEMODELS_DIR) return path.resolve(env.CHAOSD6_GAMEMODELS_DIR);
  if (env.CHAOSD6_GAMEMODELS_REPO) return path.resolve(env.CHAOSD6_GAMEMODELS_REPO);
  return GAMEMODELS_REPO_CANDIDATES.find(isModelsDir) || null;
}
export const GAMEMODELS_DIR = resolveGameModelsDir();
export const CATALOG_REL = 'gamemodels/catalog.json';
// kind → [subdir, schema, id pattern]
export const KINDS = {
  race: ['races', 'chaosd6.race/1', /^race_[a-z0-9_]+$/],
  building: ['buildings', 'chaosd6.building/1', /^bld_[a-z0-9_]+$/],
  npc: ['npcs', 'chaosd6.npc/1', /^npc_[a-z0-9_]+$/],
  // monster/2 (2026-11-25): the definition carries its creature card (stats, life, deck — once data/creatures.json);
  // monster/1 (an agenda only) still loads, its `creature` naming a /2 monster or a built-in creature
  monster: ['monsters', ['chaosd6.monster/2', 'chaosd6.monster/1'], /^mon_[a-z0-9_]+$/],
  village: ['villages', 'chaosd6.village/1', /^vil_[a-z0-9_]+$/],
  quest: ['quests', 'chaosd6.quest/1', /^quest_[a-z0-9_]+$/],
  lib: ['lib', 'chaosd6.agenda-lib/1', /^agenda_[a-z0-9_]+$/],
  // Smith charges (user 2026-11-29): an item a Smith charges a hero with (game/charges.mjs runs it in the resolver)
  charge: ['charges', 'chaosd6.charge/1', /^chg_[a-z0-9_]+$/],
  // NPC behaviour (user 2026-12-06): a model per race, 4 patterns per race (one per village team), 16 personalities (one
  // per alignment step) — the direction the 8B combines into each NPC's behaviour, interests, goods and quizzes
  behaviour: ['behaviours', 'chaosd6.behaviour/1', /^beh_[a-z0-9_]+$/],
  // NPC storylines (user 2026-12-19): an NPC's story = its race + one storyline of each tier (20 per tier), each storyline
  // 5 agendas (60 × 5 = 300) — what the NPC wants done; the comics' agenda pages and the 8B's talk follow them
  storyline: ['storylines', 'chaosd6.storyline/1', /^st_[1-3]_[0-9]{2}$/],
};
// Agenda kinds a storyline may hold (each one engine-checkable) → the goal keys each needs and their allowed values.
// A list = one of these values; 'int:a..b' = an integer in range; 'str' = a string; 'id:<prefix>' = an id of that kind.
export const STORY_TIERS = { 1: 'personal', 2: 'craft', 3: 'purpose' };
export const AGENDA_KINDS = {
  visit_village: { which: ['unknown', 'other_race', 'same_race', 'at_war', 'ally'] },                       // stand inside that village's cleared disc
  visit_place: { place: ['lore', 'keep', 'temple', 'tower', 'shop', 'ministry', 'centre', 'relic', 'den', 'dungeon', 'ruin', 'shrine'], where: ['other_village', 'own_village', 'map'] },
  kill: { target: ['monster', 'den_guardian', 'npc', 'wanderer', 'rival_hero'], count: 'int:1..5' },         // + optional monster (mon_*) / role (an NPC role) / tag
  destroy: { target: ['den', 'tower', 'wall', 'building', 'trap', 'siege'], where: ['other_village', 'map', 'enemy_village'] },   // + optional role (a building role)
  find: { kind: ['effect', 'skill', 'charge', 'creature'] },                                                 // + optional id (effect_* / skill_* / chg_* / mon_*) or category (a charge category)
  escort: { who: ['wanderer', 'diplomat', 'trader', 'healer', 'mercenary'], to: ['home', 'other_village', 'den'] },
  raid: { target: ['den', 'village'] },                                                                     // join this village's raid and live to its success
  decide: { question: 'str' },                                                                              // + answers: exactly 2 × { text, leans: help|refuse|… }
  diplomacy: { act: ['ally', 'war', 'peace', 'envoy', 'sabotage', 'trade_pact', 'turn_ally'], with: ['found_village', 'rival_village', 'other_race', 'at_war'] },   // + optional min (relation %, ally / trade_pact)
};
// A charge item's category (the action card that spends it) and the engine kinds (game/charges.mjs CHARGE_KINDS —
// tools/charges-check.mjs keeps the two lists equal).
export const CHARGE_CATEGORIES = ['weapon', 'equipment', 'special', 'perk'];
export const CHARGE_KINDS = {
  bow: 'weapon', great_axe: 'weapon', spears: 'weapon', hammer: 'weapon', katana: 'weapon',
  shield: 'equipment', heavy_armour: 'equipment', parry: 'equipment', disarm: 'equipment', sunder: 'equipment',
  move_behind: 'special', sprint: 'special', squeeze: 'special', hide: 'special', charge: 'special',
  martial_arts: 'perk', steal: 'perk',
};
// dragon (user 2026-11-25): guards the centre building (post "centre"); engineer: builds a siege engine for a price
// (its consume quests reward one); siege: the engine itself — a follower that only plays EP / EM (npc.siege)
export const ROLES = ['quest_giver', 'storyteller', 'builder', 'healer', 'guard', 'villager', 'wanderer', 'smith', 'wizard', 'mercenary', 'trader', 'dragon', 'engineer', 'siege', 'diplomat', 'fighter', 'trap_seeker', 'ambusher'];   // + ambusher (2026-12-06: the 2nd wanderer walked home, a Rogue for hire — an Ambush from Invisibility; rescued_from)
// + trap_seeker (2026-11-29 phase D: a wanderer walked home, for hire; rescued_from) + diplomat (leads to other villages), fighter (fights the villages at war; back after 50 turns) — 2026-11-25
// A siege engine's class (npc.siege, user 2026-11-25), once per turn, ready at the start of each turn:
//   catapult — a stone onto a hex min..max away (2..4), flying `speed` hexes an action: 1 damage to an enemy there
//   ballista — a bolt along a line, hexes 1..max (3): 1 damage to each enemy on its path as it passes
//   ram      — next to a wall for `rounds` actions in a row (3): the wall hex breaks
// Merged roles (user 2026-11-29, the 11-unit village): an NPC keeps its primary `role` and may absorb others in
// `roles: [secondary…]` (a subset of ROLES, never its own role, nor siege / wanderer) — it keeps the abilities of both
// (talk topics, heal, repair, barter, the diplomat's escort / spy, hire …).
export const npcHasRole = (n, role) => !!n && (n.role === role || (Array.isArray(n.roles) && n.roles.includes(role)));
export const SIEGE_KINDS = { catapult: { min: 2, max: 4 }, ballista: { min: 1, max: 3 }, ram: { min: 1, max: 1 } };
// unit.tags the engine reads: flying (passes over walls and scenery, lands on open ground)
export const UNIT_TAGS = ['flying'];
export const BUILDING_ROLES = ['centre', 'keep', 'producer', 'temple', 'shop', 'lore', 'house', 'tower', 'ministry', 'city_heart_relic'];   // city_heart_relic (2026-12-07): one per full village, next to the centre   // ministry: the Ministry of Foreign Affairs (2026-11-25)
// City-Heart Relics (user 2026-12-07): a full village's relic stands next to its centre ("near_city_center", within
// RELIC_NEAR of [0,0]); its `relic` block holds a charge pool (max_capacity, current, cost_per_use, cooldown_turns,
// regen_delay_turns, regen_amount), a zone (radius, activation_skill, min_reputation) and JsonLogic:
//   logic.can_activate — may a hero fire it now?         over { relic, zone, hero, turn }
//   logic.auto         — does the village fire it itself? over { relic, zone, village, turn }
//   logic.regen        — does the pool get regen_amount back now? over { relic, turn }
//   logic.ally / logic.foe — is this unit hit as an ally / a foe? over { unit, zone } (per unit in the zone)
// and ops[] (what one activation does, in order). Every stat change is a PERMANENT token (user 2026-12-07: "+6 as permanent
// token bonus … −6 as permanent token penalty to enemies"): allies +RELIC_TOKEN, foes −RELIC_TOKEN, never more on a stat
// (the cap). Locks (limit / vision / night) last RELIC_LOCK_TURNS. The engine (later) runs these; `{"cond": name}` reads
// the agenda library's conditions. `bank` stays the stat-buy break threshold: the element's stat (RELIC_ELEM_STAT).
export const RELIC_NEAR = 3, RELIC_TOKEN = 6, RELIC_LOCK_TURNS = 3;
export const RELIC_ROOTS = ['relic', 'zone', 'hero', 'village', 'unit', 'target', 'turn'];
export const RELIC_ELEM_STAT = { elem_vitality: 'vitality', elem_souls: 'world', elem_time: 'world', elem_space: 'world', elem_air: 'matter', elem_water: 'matter', elem_earth: 'matter', elem_fire: 'matter', elem_concentration: 'will', elem_harmony: 'will' };   // = data/elements.json (tools/relic-check.mjs keeps them equal)
export const RELIC_CHARGE_KEYS = { max_capacity: [1, 100], current: [0, 100], cost_per_use: [1, 100], cooldown_turns: [0, 200], regen_delay_turns: [1, 500], regen_amount: [1, 100] };
export const RELIC_OPS = {
  token: ['to', 'stat', 'value'],       // a permanent stat token: stat one of STATS or "random" (seeded per unit); until: destroyed (default) | next_attack; vs: JsonLogic over { target } (only against those)
  rider: ['to', 'kind'],                // a permanent rule token: kind on_kill_heal (value HP) | reflect (value: share 0..1, never reflected again) | attack_wins_ties
  summon: ['count', 'turns'],           // npc (a GameModels npc id) or unit { name, wbc3, stats, life }, near relic | zone, for `turns`
  heal: ['to', 'value'],                // HP back
  cleanse: ['to'],                      // every penalty token, lock and burn of the unit goes
  cast: ['to', 'effect'],               // an effect lands on each unit (every: ∀; permanent: kept until destroyed)
  bolt: ['to', 'effect'],               // the effect on ONE foe the activator chooses (to: chosen_foe); later ops with to "target" hit it
  banish: ['to', 'range'],              // thrown `range` hexes from the relic onto a free hex (seeded); a cast in progress is interrupted (Rule 19)
  walls: ['quadrants', 'radius'],       // `quadrants` quarter-circle walls, each at a seeded radius in [min, max], `gap` hexes open in each
  limit: ['to', 'card', 'max'],         // at most `max` cards of kind EM | EP per turn for RELIC_LOCK_TURNS
  vision: ['to', 'radius'],             // sight radius for RELIC_LOCK_TURNS
  night: [],                            // the zone is Night for RELIC_LOCK_TURNS
};
export const RELIC_TO = ['allies', 'foes', 'target', 'chosen_foe'];
export const RELIC_RIDERS = ['on_kill_heal', 'reflect', 'attack_wins_ties'];
// What a hired builder's building does (npc.builds[].power → js/building-bonus.js, for a hero standing on it).
export const BUILD_POWERS = ['stance', 'mend', 'draw', 'explore'];
export const STATS = ['vitality', 'world', 'matter', 'will'];
export const REWARDS = ['reputation', 'allies', 'effect', 'skill', 'enter', 'sabotage', 'epic'];   // epic (2026-12-06): an epic Smith item (charges.mjs giveEpic)   // sabotage (2026-11-25): the diplomat's price paid — led to a village it spies there (−5 % between the two)
// talk topic ids the engine gives by role (peer.mjs talkTopics) — an NPC's own `talk` may not reuse them
export const TALK_RESERVED = ['who', 'news', 'danger', 'villages', 'enter', 'standing', 'magic', 'arms', 'hire', 'wares', 'bye', 'raid_join', 'raid_how', 'raid_ally', 'seek', 'charges'];   // charges: the Smith's charge menu (2026-11-29)   // seek: the hired trap seeker's "Search for traps in front of us" (2026-11-29)   // raid_*: the GateKeeper's raid, the diplomat's allies (2026-11-29)
// A village's raid (2026-11-29, js village-raid.mjs RAID): integer knobs and the party's roles, the leader first.
// A wizard's traps (2026-11-29 phase D, js/village-traps.js): how many stand at once, how soon a sprung one is laid again,
// the kinds it lays ({ effect_id, mode: damage | lock (n actions lost) | banish (range hexes away) }).
export const TRAP_MODES = ['damage', 'lock', 'banish'];
export const RAID_KEYS = { den_radius: [10, 100], cooldown_turns: [0, 200], wait_turns: [0, 50], max_turns: [10, 500], respawn_turns: [1, 200], max_party: [1, 6], reward: [0, 50], ally_price: [0, 50], ally_units: [0, 3], ally_radius: [10, 400] };

const canon = (v) => Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object'
  ? `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k =>`${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v);
export const defHash = (def) => createHash('sha256').update(canon(def)).digest('hex');

// dir → { race: {id: def}, building: {...}, ..., files: n, errors: [] } (parse errors only; checkGameModels does the rest)
export function loadGameModels(dir = GAMEMODELS_DIR) {
  if (!dir) throw new Error('no chaosD6-GameModels checkout found (clone it next to chaosD6 or set CHAOSD6_GAMEMODELS_REPO)');
  const out = { errors: [], files: 0 };
  for (const [kind, [sub]] of Object.entries(KINDS)) {
    out[kind] = {};
    const d = path.join(dir, sub);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter(f => f.endsWith('.json')).sort()) {
      out.files++;
      try { const def = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); out[kind][def.id] = def; if (`${def.id}.json` !== f) out.errors.push(`${sub}/${f}: id "${def.id}" does not match the file name`); }
      catch (e) { out.errors.push(`${sub}/${f}: ${e.message}`); }
    }
  }
  return out;
}

// The effect / skill / creature ids this game tree knows (for checkGameModels `known`). The monster creatures are the
// GameModels' own monster/2 cards (checked there); `creatures` = the built-in ones (data/creatures_builtin.json).
export function knownIds(game = HERE) {
  const ids = (d) => new Set(fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, '')) : []);
  const bf = path.resolve(game, '..', 'data', 'creatures_builtin.json');
  const bi = fs.existsSync(bf) ? JSON.parse(fs.readFileSync(bf, 'utf8')) : { entries: [] };
  return { effects: ids(path.join(game, 'effects-data', 'effects')), skills: ids(path.join(game, 'skills-data', 'skills')), classes: ids(path.join(game, 'classes-data', 'classes')), creatures: new Set((bi.entries || []).map(e => e.id)) };
}

// Every problem as one line. `known` = { effects: Set, skills: Set, creatures: Set } (ids the game has) and
// `assetFile(rel) → path|null` (sprites must exist) — both optional (the repo's offline check passes neither).
export function checkGameModels(m, { known = null, assetFile = null } = {}) {
  const err = [...(m.errors || [])];
  const e = (id, msg) => err.push(`${id}: ${msg}`);
  const lib = Object.values(m.lib)[0];
  if (Object.keys(m.lib).length !== 1) err.push(`lib: exactly one agenda library expected, found ${Object.keys(m.lib).length}`);
  for (const [kind, [, schema, re]] of Object.entries(KINDS)) for (const [id, d] of Object.entries(m[kind])) {
    if (![schema].flat().includes(d.schema)) e(id, `schema "${d.schema}" ≠ ${[schema].flat().join(' | ')}`);
    if (!re.test(id)) e(id, `id must match ${re}`);
    if (kind !== 'lib' && kind !== 'village' && !(kind === 'behaviour' && d.kind === 'race') && typeof d.name !== 'string') e(id, 'missing name');
  }
  const sprite = (id, p) => { if (assetFile && p && !assetFile(String(p).replace(/^assets\//, ''))) e(id, `missing sprite ${p}`); };
  for (const [id, c] of Object.entries(m.charge || {})) {   // Smith charges (2026-11-29)
    if (!CHARGE_CATEGORIES.includes(c.category)) e(id, `category not in ${CHARGE_CATEGORIES.join('|')}`);
    if (CHARGE_KINDS[c.kind] === undefined) e(id, `kind not in ${Object.keys(CHARGE_KINDS).join('|')}`);
    else if (CHARGE_KINDS[c.kind] !== c.category) e(id, `kind ${c.kind} is a ${CHARGE_KINDS[c.kind]}, not a ${c.category}`);
    if (!(Number.isInteger(c.charges) && c.charges >= 1 && c.charges <= 20)) e(id, 'charges: an integer 1..20');
    if (typeof c.text?.effect !== 'string' || typeof c.text?.drawback !== 'string') e(id, 'text: { effect, drawback } strings');
    if (typeof c.version !== 'string') e(id, 'missing version');
    if (!c.card?.resources?.sprites?.info?.path) e(id, 'card.resources.sprites.info.path: the picture shown over the action card');
    sprite(id, c.card?.resources?.sprites?.info?.path);
  }
  const agendaCheck = (id, agenda) => {
    try {
      const c = compileAgenda(agenda, lib);
      for (const r of c.rules) {
        if (!GOALS.includes(r.goal?.do)) e(id, `rule ${r.id}: unknown goal "${r.goal?.do}"`);
        for (const v of varsOf(r.when)) if (!CONTEXT_ROOTS.includes(v.split('.')[0])) e(id, `rule ${r.id}: reads "${v}" — not in the agenda context (${CONTEXT_ROOTS.join(', ')})`);
      }
      if (c.rules[c.rules.length - 1].when !== true) e(id, 'the last agenda rule must be `when: true` (a fallback goal)');
    } catch (x) { e(id, `agenda: ${x.message}`); }
  };
  if (lib) for (const [name, a] of Object.entries(lib.agendas || {})) agendaCheck(`${lib.id}.${name}`, { uses: name });
  for (const [id, r] of Object.entries(m.race)) {
    if (!m.village[r.village]) e(id, `unknown village ${r.village}`);
    for (const b of r.buildings || []) if (m.building[b]?.race !== id) e(id, `building ${b} missing or of another race`);
    for (const n of r.npcs || []) if (m.npc[n]?.race !== id) e(id, `npc ${n} missing or of another race`);
    if (!(r.village_names?.prefix?.length && r.village_names?.suffix?.length)) e(id, 'village_names.prefix/suffix needed');
    if (r.wbc3_race !== undefined && typeof r.wbc3_race !== 'string') e(id, 'wbc3_race: the WBC3 race name of a hero character art (its race alignment starts the alignment of that hero)');
    if (!r.person_names?.length) e(id, 'person_names needed');
    // alignment in percent of good (user 2026-11-25: High Elves 100 … Undead 0): two villages start at 100 − 2·|gap|
    if (!(Number.isFinite(r.alignment_pct) && r.alignment_pct >= 0 && r.alignment_pct <= 100)) e(id, 'alignment_pct 0..100 (percent of good) needed');
    if (r.ruler_title !== undefined && !(typeof r.ruler_title === 'string' && r.ruler_title.length >= 2 && r.ruler_title.length <= 30)) e(id, 'ruler_title: 2..30 characters (2026-12-06: what a village of this race calls the hero it chose)');
  }
  for (const [id, b] of Object.entries(m.building)) {
    if (!m.race[b.race]) e(id, `unknown race ${b.race}`);
    if (!BUILDING_ROLES.includes(b.role)) e(id, `role "${b.role}" not in ${BUILDING_ROLES.join('|')}`);
    if (!STATS.includes(b.bank?.stat) || !Number.isInteger(b.bank?.value) || b.bank.value < 1) e(id, 'bank { stat, value ≥ 1 } needed (stat-buy threshold, like the Citadel)');
    if ((b.role === 'city_heart_relic') !== (b.relic !== undefined)) e(id, 'relic: exactly a city_heart_relic has one');
    if (b.relic) relicCheck(id, b, e, known, lib);
    // 2026-12-08 (user: buildings at WBC3 scale, blocking several hexes): 1 anchor | 3 triangle | 7 radius 1 | 19 radius 2; towers stand in the wall ring
    if (b.footprint !== undefined && ![1, 3, 7, 19].includes(b.footprint)) e(id, 'footprint must be 1, 3, 7 or 19 hexes');
    if (b.role === 'tower' && (b.footprint ?? 1) !== 1) e(id, 'a tower has footprint 1 (it stands in the wall ring)');
    if (b.sprite_px !== undefined && !(Array.isArray(b.sprite_px) && b.sprite_px.length === 2 && b.sprite_px.every(n => Number.isInteger(n) && n > 0 && n < 2000))) e(id, 'sprite_px: [width, height] of the base sprite frame in pixels');
    // the building without its shadow, [x0, y0, x1, y1] in frame pixels (user 2026-12-08: "don't count the shadow for the
    // building tile" — the footprint covers the body; a unit may stand on a hex where there is only shadow)
    if (b.sprite_body !== undefined && !(Array.isArray(b.sprite_body) && b.sprite_body.length === 4 && b.sprite_body.every(n => Number.isInteger(n) && n >= 0)
      && b.sprite_body[0] < b.sprite_body[2] && b.sprite_body[1] < b.sprite_body[3] && (!b.sprite_px || (b.sprite_body[2] <= b.sprite_px[0] + 1 && b.sprite_body[3] <= b.sprite_px[1] + 1)))) e(id, 'sprite_body: [x0, y0, x1, y1] inside the sprite frame');
    if (b.produces) {
      if (!m.npc[b.produces.npc]) e(id, `produces unknown npc ${b.produces.npc}`);
      if (!Number.isInteger(b.produces.every_turns) || b.produces.every_turns < 5) e(id, 'produces.every_turns must be an integer ≥ 5');
    }
    const s = b.card?.resources?.sprites;
    if (!s?.base) e(id, 'card.resources.sprites.base needed'); else for (const p of Object.values(s)) sprite(id, p);
  }
  for (const [id, n] of Object.entries(m.npc)) {
    if (!m.race[n.race]) e(id, `unknown race ${n.race}`);
    if (!ROLES.includes(n.role)) e(id, `role "${n.role}" not in ${ROLES.join('|')}`);
    if (n.roles !== undefined && !(Array.isArray(n.roles) && n.roles.length && n.roles.every(r => ROLES.includes(r) && r !== n.role && r !== 'siege' && r !== 'wanderer') && new Set(n.roles).size === n.roles.length))
      e(id, `roles: a non-empty list of other roles (${ROLES.filter(r => r !== 'siege' && r !== 'wanderer').join('|')}), none twice, not its own role`);
    if (n.home && !m.building[n.home]) e(id, `unknown home ${n.home}`);
    agendaCheck(id, n.agenda);
    const u = n.unit || {};
    if (!STATS.every(k => Number.isInteger(u.stats?.[k]) && u.stats[k] >= 0)) e(id, 'unit.stats needs integer vitality/world/matter/will');
    else if (u.life !== Math.round(STATS.reduce((a, k) => a + u.stats[k], 0) / 10)) e(id, `unit.life ${u.life} ≠ round(Σstats/10) (ruling 2026-10-28)`);
    if (!Number.isInteger(u.actions_per_round) || u.actions_per_round < 1 || u.actions_per_round > 4) e(id, 'unit.actions_per_round 1..4');
    for (const fx of u.deck_effects || []) if (known?.effects && !known.effects.has(fx)) e(id, `unknown deck effect ${fx}`);
    // classes (user 2026-11-28: guards / mercenaries / fighters fight with a class): the pool the unit's class is drawn from
    if (u.classes !== undefined && !(Array.isArray(u.classes) && u.classes.length && u.classes.every(c => typeof c === 'string' && /^class_[a-z0-9_]+$/.test(c)))) e(id, 'unit.classes: a non-empty list of class ids');
    else for (const c of u.classes || []) if (known?.classes && !known.classes.has(c)) e(id, `unknown class ${c}`);
    if (u.tags !== undefined && !(Array.isArray(u.tags) && u.tags.every(t => UNIT_TAGS.includes(t)))) e(id, `unit.tags: a list of ${UNIT_TAGS.join('|')}`);
    // breath (a dragon's Breath Attack): its Attack strikes every enemy within `range`
    if (u.breath !== undefined && !(Number.isInteger(u.breath?.range) && u.breath.range >= 1 && u.breath.range <= 3)) e(id, 'unit.breath: { range 1..3 }');
    if (n.role === 'dragon' && !u.breath) e(id, 'a dragon needs unit.breath');
    // siege (user 2026-11-25): the engine an engineer builds — { kind, class, min, max, speed?, rounds? }
    if ((n.role === 'siege') !== (n.siege !== undefined)) e(id, 'siege: exactly the siege role has one');
    if (n.siege !== undefined) {
      const s = n.siege, k = SIEGE_KINDS[s?.kind];
      if (!k) e(id, `siege.kind not in ${Object.keys(SIEGE_KINDS).join('|')}`);
      else {
        if (typeof s.class !== 'string' || !s.class) e(id, 'siege.class: its class name ("Catapult Siege Engine")');
        if (!(Number.isInteger(s.min) && Number.isInteger(s.max) && s.min >= k.min && s.max <= k.max && s.min <= s.max)) e(id, `siege ${s.kind}: min ${k.min}..max ${k.max}`);
        if (s.kind !== 'ram' && !(Number.isInteger(s.speed) && s.speed >= 1 && s.speed <= 4)) e(id, 'siege.speed: hexes the ammunition flies per action (1..4)');
        if (s.kind === 'ram' && !(Number.isInteger(s.rounds) && s.rounds >= 1 && s.rounds <= 6)) e(id, 'siege.rounds: actions in a row next to a wall (1..6)');
      }
      if (n.quests?.length || n.builds) e(id, 'a siege engine gives no quests and builds nothing');
    }
    // the village mason (2026-11-25): mends its village's broken buildings and wall — a builder that stays home
    if (n.repairs !== undefined) {
      if (n.role !== 'builder') e(id, 'repairs: only a builder mends');
      if (!(Number.isInteger(n.repairs?.rounds) && n.repairs.rounds >= 1 && n.repairs.rounds <= 6)) e(id, 'repairs: { rounds 1..6 } (actions of work in a row)');
      // 2026-11-29: the builder repairs the walls AND is for hire (builder + mason merged) — builds and repairs together
    }
    // the wizard's traps (2026-11-29 phase D): { max 1..20, rearm_turns 0..200, kinds: [{ effect_id, mode, n 1..6 (lock), range 5..30 (banish) }] }
    if (n.traps !== undefined) {
      const t = n.traps;
      if (n.role !== 'wizard') e(id, 'traps: only a wizard lays traps');
      if (!t || typeof t !== 'object' || Array.isArray(t)) e(id, 'traps must be an object');
      else {
        if (!(Number.isInteger(t.max) && t.max >= 1 && t.max <= 20)) e(id, 'traps.max 1..20');
        if (t.rearm_turns !== undefined && !(Number.isInteger(t.rearm_turns) && t.rearm_turns >= 0 && t.rearm_turns <= 200)) e(id, 'traps.rearm_turns 0..200');
        if (!Array.isArray(t.kinds) || !t.kinds.length) e(id, 'traps.kinds: a non-empty list of { effect_id, mode }');
        else for (const k of t.kinds) {
          if (typeof k?.effect_id !== 'string' || (known?.effects && !known.effects.has(k.effect_id))) e(id, `traps: unknown effect ${k?.effect_id}`);
          if (!TRAP_MODES.includes(k?.mode)) e(id, `traps ${k?.effect_id}: mode not in ${TRAP_MODES.join('|')}`);
          if (k?.mode === 'lock' && !(Number.isInteger(k.n) && k.n >= 1 && k.n <= 6)) e(id, `traps ${k.effect_id}: a lock needs n 1..6 (actions lost)`);
          if (k?.mode === 'banish' && !(Number.isInteger(k.range) && k.range >= 5 && k.range <= 30)) e(id, `traps ${k.effect_id}: a banish needs range 5..30 (hexes)`);
        }
      }
    }
    // the trap seeker (2026-11-29 phase D): the wanderer it was before a hero walked it home (same race, a wanderer)
    if ((n.role === 'trap_seeker' || n.role === 'ambusher') !== (n.rescued_from !== undefined)) e(id, 'rescued_from: exactly a trap_seeker / ambusher names the wanderer it was');
    if (n.rescued_from !== undefined && (m.npc[n.rescued_from]?.role !== 'wanderer' || m.npc[n.rescued_from].race !== n.race)) e(id, `rescued_from: ${n.rescued_from} is no wanderer of ${n.race}`);
    if (n.rescued_from !== undefined && Object.values(m.npc).some(o => o !== n && o.rescued_from === n.rescued_from)) e(id, `rescued_from: another trap seeker was ${n.rescued_from} too`);
    if (n.charges !== undefined) {   // a Smith's charge items (2026-11-29): ids of charge definitions it sells (none: all of them)
      if (!npcHasRole(n, 'smith')) e(id, 'charges: a smith only');
      else if (!(Array.isArray(n.charges) && n.charges.length && n.charges.every(c => m.charge?.[c]) && new Set(n.charges).size === n.charges.length)) e(id, 'charges: known charge ids, none twice');
    }
    if (npcHasRole(n, 'diplomat') && !n.home) e(id, 'a diplomat needs its home (the Ministry of Foreign Affairs that brings it back)');
    // an engineer's price: consume quests whose allies reward is one siege engine
    if (n.role === 'engineer' && !(n.quests || []).some(q => m.quest[q]?.consume && (m.quest[q].rewards || []).some(r => r.kind === 'allies' && (r.units || []).some(u => m.npc[u]?.role === 'siege'))))
      e(id, 'an engineer needs a consume quest whose allies reward is a siege engine');
    for (const q of n.quests || []) if (m.quest[q]?.giver !== id) e(id, `quest ${q} missing or given by someone else`);
    if (n.role === 'quest_giver' && !(n.quests || []).length) e(id, 'a quest_giver needs quests');
    if (n.role === 'trader' && !(n.quests || []).some(q => m.quest[q]?.consume)) e(id, 'a trader needs a barter (a quest with consume: true)');
    // builds (a hired builder's menu, user 2026-11-24): [{ id, ask, building + power | wall: true }], build_max standing
    if (n.builds !== undefined) {
      if (n.role !== 'builder') e(id, 'builds: only a builder builds');
      if (!Array.isArray(n.builds) || !n.builds.length) e(id, 'builds must be a non-empty list');
      else for (const b of n.builds) {
        if (!/^[a-z][a-z0-9_]*$/.test(b?.id || '')) e(id, `builds: id "${b?.id}" (lower-case)`);
        if (typeof b?.ask !== 'string' || !b.ask || b.ask.length > 60) e(id, `builds ${b?.id}: ask (≤ 60 chars) needed`);
        if (b?.wall) { if (b.building || b.power) e(id, `builds ${b.id}: a wall has no building / power`); continue; }
        if (!m.building[b?.building] || m.building[b.building].race !== n.race) e(id, `builds ${b?.id}: building ${b?.building} missing or of another race`);
        if (!BUILD_POWERS.includes(b?.power?.kind)) e(id, `builds ${b?.id}: power.kind not in ${BUILD_POWERS.join('|')}`);
        if (b?.power?.kind === 'stance' && !['P', 'B'].includes(b.power.code)) e(id, `builds ${b.id}: stance code P or B`);
      }
      if (new Set((n.builds || []).map(b => b?.id)).size !== (n.builds || []).length) e(id, 'builds: two with one id');
      if (!(Number.isInteger(n.build_max) && n.build_max >= 1 && n.build_max <= 10)) e(id, 'build_max 1..10 needed with builds');
      if (!(n.quests || []).some(q => m.quest[q]?.consume && (m.quest[q].rewards || []).some(r => r.kind === 'allies' && (r.units || []).includes(id)))) e(id, 'a builder with builds needs its price (a consume quest whose allies reward is itself)');
    }
    // talk: the NPC's own questions in its card ({ id, ask, say[] }), next to the ones its role gives (peer.mjs talkTopics)
    if (n.talk !== undefined) {
      if (!Array.isArray(n.talk)) e(id, 'talk must be a list of { id, ask, say[] }');
      else for (const t of n.talk) {
        if (!/^[a-z][a-z0-9_]*$/.test(t?.id || '') || TALK_RESERVED.includes(t.id)) e(id, `talk: id "${t?.id}" (lower-case, not ${TALK_RESERVED.join('/')})`);
        if (typeof t?.ask !== 'string' || !t.ask || t.ask.length > 60) e(id, `talk ${t?.id}: ask (≤ 60 chars) needed`);
        if (!Array.isArray(t?.say) || !t.say.length || t.say.some(s => typeof s !== 'string' || !s)) e(id, `talk ${t?.id}: say[] needed`);
      }
      if (new Set((n.talk || []).map(t => t?.id)).size !== (n.talk || []).length) e(id, 'talk: two questions with one id');
    }
    for (const p of Object.values(n.card?.resources?.sprites || {})) sprite(id, p?.path);
    if (!n.card?.resources?.sprites?.idle?.path) e(id, 'card.resources.sprites.idle.path needed');
  }
  for (const [id, mo] of Object.entries(m.monster)) {
    if (mo.schema === 'chaosd6.monster/1') {
      if (m.monster[mo.creature]?.schema !== 'chaosd6.monster/2' && !(known?.creatures?.has(mo.creature) ?? true)) e(id, `unknown creature ${mo.creature} (a monster/2 of this repo or a built-in creature)`);
    } else {
      // the creature card (chaosD6 VersionedEntry data, one canonical version): its stats, life by the ruling, its deck
      const c = mo.card, d = c?.data || {};
      if (mo.creature !== undefined) e(id, 'monster/2 has no creature: its card is the creature');
      if (typeof c?.name !== 'string' || !c.name) e(id, 'card.name needed');
      if (!/^\d+\.\d+\.\d+$/.test(c?.version || '')) e(id, 'card.version (semver of the creature card) needed');
      if (!Array.isArray(c?.tags)) e(id, 'card.tags must be a list');
      if (!STATS.every(k => Number.isInteger(d.stats?.[k]) && d.stats[k] >= 0)) e(id, 'card.data.stats needs integer vitality/world/matter/will');
      else if (d.life !== Math.round(STATS.reduce((a, k) => a + d.stats[k], 0) / 10)) e(id, `card.data.life ${d.life} ≠ round(Σstats/10) (ruling 2026-10-28)`);
      if (!Number.isInteger(d.actions_per_round) || d.actions_per_round < 1 || d.actions_per_round > 4) e(id, 'card.data.actions_per_round 1..4');
      for (const fx of [...(d.deck_effects || []), ...(d.innate_effect ? [d.innate_effect] : [])]) if (known?.effects && !known.effects.has(fx)) e(id, `unknown effect ${fx}`);
      for (const l of c?.rebalance_links || []) if (!m.monster[l] && !(known?.effects ? known.effects.has(l) : /^effect_/.test(l))) e(id, `rebalance_links: ${l} is neither a monster nor an effect`);
      for (const s of Object.values(c?.resources?.sprites || {})) sprite(id, s?.path);
    }
    agendaCheck(id, mo.agenda);
  }
  for (const [id, q] of Object.entries(m.quest)) {
    if (!m.npc[q.giver]) e(id, `unknown giver ${q.giver}`);
    if (!m.race[q.race]) e(id, `unknown race ${q.race}`);
    if (typeof q.need_text !== 'string' || !q.need_text) e(id, 'need_text needed');
    if (questMet(q, { archive: [] })) e(id, 'need already holds with an empty archive');
    for (const v of varsOf(q.need)) if (!['player.archive', 'player.deeds', 'kind', 'id', 'tags', ''].includes(v)) e(id, `need reads "${v}" — use player.archive items { kind, id, tags } or player.deeds { kind: slay | clean }`);
    for (const r of q.rewards || []) {
      if (!REWARDS.includes(r.kind)) e(id, `reward kind "${r.kind}" not in ${REWARDS.join('|')}`);
      if (r.kind === 'allies') for (const u of r.units || []) if (!m.npc[u]) e(id, `allies: unknown npc ${u}`);
      if (r.kind === 'effect' && known?.effects && !known.effects.has(r.id)) e(id, `reward: unknown effect ${r.id}`);
      if (r.kind === 'skill' && known?.skills && !known.skills.has(r.id)) e(id, `reward: unknown skill ${r.id}`);
      if (r.kind === 'sabotage' && (!npcHasRole(m.npc[q.giver], 'diplomat') || !q.consume)) e(id, 'reward sabotage: a consume quest of a diplomat');
    }
    if (!(q.rewards || []).length) e(id, 'rewards needed');
  }
  for (const [id, v] of Object.entries(m.village)) {
    if (!m.race[v.race]) e(id, `unknown race ${v.race}`);
    if (!/\{name\}/.test(v.team || '')) e(id, 'team must contain {name} ("{name} Village")');
    if (!(Number.isInteger(v.cap) && v.cap >= 1 && v.cap <= 20)) e(id, 'cap 1..20');
    if (!(Number.isInteger(v.radius) && v.radius >= 3 && v.radius <= 12)) e(id, 'radius 3..12');
    // "rename the hamlet to outpost" (user 2026-11-28)
    if (v.size !== undefined && v.size !== 'outpost') e(id, 'size: "outpost" or none (a full village)');
    if (v.size === 'outpost' && !Object.values(m.village).some(o => o.race === v.race && o.size === undefined)) e(id, 'an outpost needs a full village of its race');
    const hexes = new Set();
    const dist = ([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
    for (const l of v.layout || []) {
      if (!m.building[l.building] || m.building[l.building].race !== v.race) e(id, `layout: ${l.building} missing or of another race`);
      if (dist(l.at) > v.radius) e(id, `layout: ${l.building} at ${l.at} outside radius ${v.radius}`);
      if (hexes.has(String(l.at))) e(id, `layout: two buildings on ${l.at}`); hexes.add(String(l.at));
    }
    if ((v.layout || []).filter(l => m.building[l.building]?.role === 'centre').length !== 1) e(id, 'exactly one centre building (the relationship building)');
    if (!(v.layout || []).some(l => String(l.at) === '0,0' && m.building[l.building]?.role === 'centre')) e(id, 'the centre building stands at [0,0]');
    const relics = (v.layout || []).filter(l => m.building[l.building]?.role === 'city_heart_relic');   // 2026-12-07
    if (relics.length !== (v.size ? 0 : 1)) e(id, v.size ? 'an outpost has no City-Heart Relic' : 'a full village has exactly one City-Heart Relic');
    for (const l of relics) if (dist(l.at) > RELIC_NEAR) e(id, `layout: the relic ${l.building} at ${l.at} — within ${RELIC_NEAR} of the centre (near_city_center)`);
    // the wall ring: between the buildings and the cleared edge, its gate a corner hex (on an axis), sprites on disk
    const w = v.wall, cr = v.clear_radius ?? v.radius + 3;
    if (w) {
      if (!(Number.isInteger(w.radius) && w.radius > v.radius && w.radius < cr)) e(id, `wall.radius must lie in (${v.radius}, ${cr})`);
      const [gq, gr] = Array.isArray(w.gate) ? w.gate : [NaN, NaN];
      if (!(dist([gq, gr]) === w.radius && (gq === 0 || gr === 0 || gq + gr === 0))) e(id, 'wall.gate must be a corner hex of the ring ([0, R], [R, 0], [R, -R], … )');
      for (const k of ['joint', 'horizontal', 'vertical']) { if (!w.sprites?.[k]) e(id, `wall.sprites.${k} needed`); else sprite(id, w.sprites[k]); }
    }
    for (const rs of v.residents || []) {
      if (!m.npc[rs.npc] || m.npc[rs.npc].race !== v.race) e(id, `resident ${rs.npc} missing or of another race`);
      if (hexes.has(String(rs.at))) e(id, `resident ${rs.npc} stands on a building hex ${rs.at}`);
      if (rs.post === 'gate') {
        if (!w) e(id, `resident ${rs.npc}: post "gate" needs a wall`);
        else if (String(rs.at) !== String(w.gate.map(x => x / w.radius * (w.radius + 1)))) e(id, `resident ${rs.npc}: the gate post stands right outside the gate (${w.gate.map(x => x / w.radius * (w.radius + 1))})`);
      } else if (rs.post === 'outside') {
        // waits outside the wall for strangers (a quest giver, a storyteller): in the cleared band, never on a hex
        // next to the gate (the way in stays open)
        const nextToGate = w && Math.max(Math.abs(rs.at[0] - w.gate[0]), Math.abs(rs.at[1] - w.gate[1]), Math.abs(rs.at[0] + rs.at[1] - w.gate[0] - w.gate[1])) <= 1;
        if (!w) e(id, `resident ${rs.npc}: post "outside" needs a wall`);
        else if (!(dist(rs.at) > w.radius && dist(rs.at) <= cr)) e(id, `resident ${rs.npc}: post "outside" stands between the wall and the cleared edge (${w.radius} < d ≤ ${cr})`);
        else if (nextToGate) e(id, `resident ${rs.npc}: post "outside" must not stand next to the gate`);
      } else if (rs.post === 'centre') {
        // the village dragon (user 2026-11-25): next to the centre building, which it guards
        if (dist(rs.at) !== 1) e(id, `resident ${rs.npc}: post "centre" stands next to the centre building (distance 1)`);
        if (m.npc[rs.npc]?.role !== 'dragon') e(id, `resident ${rs.npc}: only a dragon holds post "centre"`);
      } else if (rs.post === 'wall') {
        // a wall guard (2026-11-25): walks the ring just inside the wall
        if (!w) e(id, `resident ${rs.npc}: post "wall" needs a wall`);
        else if (dist(rs.at) !== w.radius - 1) e(id, `resident ${rs.npc}: post "wall" starts on the ring inside the wall (distance ${w.radius - 1})`);
      } else if (dist(rs.at) > v.radius) e(id, `resident ${rs.npc} outside the radius`);
      else if (rs.post !== undefined) e(id, `resident ${rs.npc}: unknown post "${rs.post}"`);
    }
    if (w && (v.residents || []).filter(rs => rs.post === 'gate').length !== 1) e(id, 'a walled village has exactly one gate guard (post "gate")');
    if ((v.residents || []).length > v.cap) e(id, 'more residents than the cap');
    // only two builders (2026-11-25): the one for hire and the mason who stays — and a full village has its Ministry
    if ((v.residents || []).filter(rs => m.npc[rs.npc]?.role === 'builder').length > 2) e(id, 'at most two builders (one for hire, one mason)');
    if (!v.size && (v.residents || []).some(rs => npcHasRole(m.npc[rs.npc], 'diplomat')) && !(v.layout || []).some(l => m.building[l.building]?.role === 'ministry')) e(id, 'a diplomat needs the Ministry of Foreign Affairs in the layout');
    const [a, b] = v.wanderers?.ring || [];
    if (!(a >= 25 && b <= 100 && a < b)) e(id, 'wanderers.ring within [25, 100]');   // 2026-12-05: two wanderers 30–50 out (was ≥ 50)
    for (const w of v.wanderers?.npcs || []) if (m.npc[w]?.role !== 'wanderer') e(id, `wanderer ${w} missing or not a wanderer`);
    const rp = v.reputation || {};
    // relationship in percent (user 2026-11-24): 0 ≤ hostile < start < enter ≤ ally_all ≤ 100; a hero starts at
    // 65 − |hero goodness − village race goodness| / 2 (2026-11-29 #2 — neither start nor start_same_race is read for it)
    const pct = (x) => Number.isFinite(x) && x >= 0 && x <= 100;
    if (!(pct(rp.hostile) && pct(rp.start) && pct(rp.enter) && pct(rp.ally_all) && rp.hostile < rp.start && rp.start < rp.enter && rp.enter <= rp.ally_all)) e(id, 'reputation (percent): 0 ≤ hostile < start < enter ≤ ally_all ≤ 100');
    // 2026-12-06: at ruler (90) the village chooses a hero as its ruler (race ruler_title); optional, ≥ ally_all
    if (rp.ruler !== undefined && !(pct(rp.ruler) && rp.ruler >= rp.ally_all)) e(id, 'reputation.ruler (percent): ally_all..100');
    if (rp.start_same_race !== undefined && !(pct(rp.start_same_race) && rp.start_same_race >= rp.start)) e(id, 'reputation.start_same_race: start..100');
    for (const k of ['building_broken', 'villager_attacked', 'trespass']) if (!(Number.isFinite(rp[k]) && rp[k] <= 0)) e(id, `reputation.${k}: a drop (≤ 0)`);
    if (!(Number.isFinite(rp.threat_radius) && rp.threat_radius > 0)) e(id, 'reputation.threat_radius: hexes around the centre where a hostile village attacks');
    for (const q of v.quests || []) if (m.quest[q]?.race !== v.race) e(id, `quest ${q} missing or of another race`);
    // the GateKeeper's raid (2026-11-29); an outpost's, its fighter leading (2026-12-25, village-raid.mjs raidHead): integer
    // knobs in range, the party roles known (the leader first; a fighter only in an outpost's party — villages have none)
    if (v.raid !== undefined) {
      const rd = v.raid;
      if (v.size && !(v.residents || []).some(r => m.npc[r.npc]?.role === 'fighter')) e(id, 'raid: an outpost raids only with a fighter to lead it');
      if (!rd || typeof rd !== 'object' || Array.isArray(rd)) e(id, 'raid must be an object');
      else {
        for (const [k, x] of Object.entries(rd)) {
          if (k === 'party_roles') { if (!(Array.isArray(x) && x.length && x.every(r => ROLES.includes(r) && !['siege', 'dragon', ...(v.size ? [] : ['fighter'])].includes(r)) && new Set(x).size === x.length)) e(id, `raid.party_roles: roles (no siege / dragon${v.size ? '' : ' / fighter'}), none twice`); }
          else if (!RAID_KEYS[k]) e(id, `raid.${k}: unknown (${[...Object.keys(RAID_KEYS), 'party_roles'].join(', ')})`);
          else if (!(Number.isInteger(x) && x >= RAID_KEYS[k][0] && x <= RAID_KEYS[k][1])) e(id, `raid.${k}: an integer ${RAID_KEYS[k][0]}..${RAID_KEYS[k][1]}`);
        }
        if (Array.isArray(rd.party_roles) && Number.isInteger(rd.max_party) && rd.party_roles.length < rd.max_party) e(id, 'raid: fewer party_roles than max_party');
      }
    }
  }
  // NPC behaviour (2026-12-06): one race model per race, 4 patterns per race, 16 personalities — step k anchored at the
  // k-th race alignment (sorted), so a race's step is its rank and its NPCs draw from steps k−2..k+2 (behaviour.js)
  if (Object.keys(m.behaviour || {}).length) {
    const B = Object.values(m.behaviour), str = (x, n) => typeof x === 'string' && x.length > 0 && x.length <= n;
    const strs = (x, n) => Array.isArray(x) && x.length > 0 && x.every(y => str(y, n));
    const unit = (x) => Number.isFinite(x) && x >= 0 && x <= 1;
    for (const b of B) {
      const id = b.id;
      if (b.kind === 'race') {
        if (!m.race[b.race]) e(id, `race ${b.race} unknown`);
        if (!str(b.summary, 300)) e(id, 'summary: 1..300 chars');
        for (const k of ['values', 'fears', 'wants', 'asks', 'quiz_themes', 'interview']) if (!strs(b[k], 120)) e(id, `${k}: a list of short lines`);
        if (!str(b.speech?.tone, 200) || !strs(b.speech?.phrases, 90) || !strs(b.speech?.emoji, 8)) e(id, 'speech: tone, phrases, emoji');
        if (!strs(b.trade?.likes, 90) || !strs(b.trade?.offers, 90)) e(id, 'trade: likes, offers');
        if (!strs(b.intrigue?.trusts, 90) || !strs(b.intrigue?.distrusts, 90) || !str(b.intrigue?.on_lie, 200)) e(id, 'intrigue: trusts, distrusts, on_lie');
      } else if (b.kind === 'pattern') {
        if (!m.race[b.race]) e(id, `race ${b.race} unknown`);
        if (!str(b.summary, 300) || !str(b.quirk, 200)) e(id, 'summary, quirk');
        if (!(strs(b.priorities, 60) && b.priorities.length === 3)) e(id, 'priorities: 3 short lines');
        if (!['den', 'village', 'both', 'rarely'].includes(b.raid_bias)) e(id, 'raid_bias: den|village|both|rarely');
        if (!['open', 'wary', 'scheming', 'warlike'].includes(b.diplomacy)) e(id, 'diplomacy: open|wary|scheming|warlike');
        if (!(Number.isInteger(b.trust_start) && b.trust_start >= -5 && b.trust_start <= 5)) e(id, 'trust_start: an integer −5..5 (percent)');
        if (!unit(b.gullibility) || !unit(b.curiosity)) e(id, 'gullibility, curiosity: 0..1');
        if (!strs(b.dialogue_hooks, 60) || !strs(b.goods_bias, 60)) e(id, 'dialogue_hooks, goods_bias');
      } else if (b.kind === 'personality') {
        if (!(Number.isInteger(b.step) && b.step >= 1 && b.step <= 16)) e(id, 'step: 1..16');
        if (!str(b.summary, 300) || !strs(b.traits, 40) || !strs(b.asks, 60) || !strs(b.likes_in_others, 60) || !strs(b.hates_in_others, 60)) e(id, 'summary, traits, asks, likes / hates');
        if (!unit(b.honesty) || !unit(b.gullibility) || !unit(b.curiosity)) e(id, 'honesty, gullibility, curiosity: 0..1');
        if (!['calm', 'touchy', 'volatile'].includes(b.temper)) e(id, 'temper: calm|touchy|volatile');
        if (!str(b.speech?.style, 200) || !strs(b.speech?.emoji, 8)) e(id, 'speech: style, emoji');
      } else if (b.kind === 'voice') {   // 2026-12-08: how a unit sounds — the JsonLogic over its race model, personality and temper
        if (!str(b.summary, 600)) e(id, 'summary');
        for (const t of ['calm', 'touchy', 'volatile']) {
          const T = b.temper?.[t];
          if (!T || !Number.isFinite(T.pitch) || !Number.isFinite(T.rate) || !VOICE_STYLE_IDS.includes(T.style) || !(T.weight > 0)) e(id, `temper.${t}: pitch, rate, style (${VOICE_STYLE_IDS.join('|')}), weight > 0`);
        }
        if (!b.logic?.shade || !b.logic?.votes || !b.logic?.accents) e(id, 'logic: shade, votes, accents');
        // 2026-12-08: how a line moves (arc) and what it sounds through (fx), per style and per unit type (js/tts-voices.js voiceFxOf)
        if (b.styles !== undefined) {
          if (!b.styles || typeof b.styles !== 'object') e(id, 'styles: { <style>: { arc, fx } }');
          else for (const [st, x] of Object.entries(b.styles)) {
            if (!VOICE_STYLE_IDS.includes(st)) e(id, `styles.${st}: not a style (${VOICE_STYLE_IDS.join('|')})`);
            if (!vfxArcOk(x?.arc)) e(id, `styles.${st}.arc: 1–4 rows [share % > 0, rate %, pitch Hz, volume %] within ±40`);
            if (!vfxFxOk(x?.fx)) e(id, `styles.${st}.fx: of trem [Hz, depth], vib [Hz, cents], drive, muffle Hz, echo [s, feedback]`);
          }
        }
        if (b.units !== undefined) {
          if (!Array.isArray(b.units)) e(id, 'units: [{ match, fx }]');
          else b.units.forEach((u, i) => {
            let okRe = false; try { okRe = !!u?.match && !/\\[pP]\{/.test(u.match) && !!new RegExp(u.match, 'i'); } catch {}
            if (!okRe) e(id, `units[${i}].match: a regex (no \\p{} — the phone)`);
            if (!vfxFxOk(u?.fx) || (u?.arc !== undefined && !vfxArcOk(u.arc))) e(id, `units[${i}]: fx (and arc) as in styles`);
          });
        }
      } else e(id, 'kind: race|pattern|personality|voice');
      if (b.voice !== undefined) voiceBlockCheck(id, b, e);
    }
    for (const r of Object.keys(m.race)) {
      if (B.filter(b => b.kind === 'race' && b.race === r).length !== 1) err.push(`behaviours: ${r} needs exactly one race model`);
      if (B.filter(b => b.kind === 'pattern' && b.race === r).length !== 4) err.push(`behaviours: ${r} needs 4 patterns`);
    }
    const P = B.filter(b => b.kind === 'personality').sort((a, b) => a.step - b.step);
    // the voice rule must give a usable voice for every race × personality × temper (2026-12-08)
    const V = B.filter(b => b.kind === 'voice');
    if (V.length > 1) err.push(`behaviours: at most one voice behaviour, found ${V.length}`);
    if (V.length === 1) for (const r of B.filter(b => b.kind === 'race')) for (const p of P) for (const t of ['calm', 'touchy', 'volatile']) {
      const sh = voiceShade(V[0], { race: r, persona: p, temper: t });
      if (!sh || Math.abs(sh.pitch) > 40 || Math.abs(sh.rate) > 40 || !sh.votes.length || sh.votes.some(([st]) => !VOICE_STYLE_IDS.includes(st))) { err.push(`${V[0].id}: ${r.race} × ${p.id} × ${t} gives no usable voice (${JSON.stringify(sh)})`); break; }
    }
    const anchors = Object.values(m.race).map(r => r.alignment_pct).sort((a, b) => a - b);
    if (P.length !== 16 || P.some((b, i) => b.step !== i + 1)) err.push('behaviours: 16 personalities, steps 1..16 once each');
    else if (anchors.length === 16 && P.some((b, i) => b.alignment_pct !== anchors[i])) err.push(`behaviours: personality alignment_pct must be the race alignments in order (${anchors.join(',')})`);
  }
  if (Object.keys(m.storyline || {}).length) storylineCheck(m, err, known);
  return err;
}

// NPC storylines (2026-12-19): 20 per tier, 5 agendas each with ids ag_<tier>_<nn>_<a..e>, every goal of AGENDA_KINDS.
function storylineCheck(m, err, known) {
  const S = Object.values(m.storyline), seen = new Set();
  for (const t of Object.keys(STORY_TIERS)) { const n = S.filter(s => String(s.tier) === t).length; if (n !== 20) err.push(`storylines: tier ${t} needs 20 storylines, found ${n}`); }
  const okVal = (spec, v) => Array.isArray(spec) ? spec.includes(v) : spec === 'str' ? typeof v === 'string' && v.length > 0
    : /^int:/.test(spec) ? (() => { const [a, b] = spec.slice(4).split('..').map(Number); return Number.isInteger(v) && v >= a && v <= b; })() : false;
  for (const s of S) {
    const e = (msg) => err.push(`${s.id}: ${msg}`);
    if (!STORY_TIERS[s.tier] || s.id.slice(3, 4) !== String(s.tier)) e('tier 1..3, the id\'s first digit');
    for (const k of ['theme', 'text', 'version']) if (typeof s[k] !== 'string' || !s[k]) e(`missing ${k}`);
    if (!Array.isArray(s.agendas) || s.agendas.length !== 5) { e('agendas: exactly 5'); continue; }
    s.agendas.forEach((a, i) => {
      const at = `agendas[${i}] ${a?.id}`, want = `ag_${s.id.slice(3)}_${'abcde'[i]}`;
      if (a?.id !== want) e(`${at}: id must be ${want}`);
      if (seen.has(a?.id)) e(`${at}: id used twice`); seen.add(a?.id);
      const spec = AGENDA_KINDS[a?.kind];
      if (!spec) { e(`${at}: kind not in ${Object.keys(AGENDA_KINDS).join('|')}`); return; }
      const g = a.goal || {};
      for (const [k, v] of Object.entries(spec)) if (!okVal(v, g[k])) e(`${at}: goal.${k} ${Array.isArray(v) ? `one of ${v.join('|')}` : v}`);
      for (const k of ['ask', 'done', 'comic']) if (typeof a[k] !== 'string' || a[k].length < 8) e(`${at}: ${k} (a sentence)`);
      if (a.kind === 'decide') {
        if (!Array.isArray(a.answers) || a.answers.length !== 2 || a.answers.some(x => typeof x?.text !== 'string' || typeof x?.leans !== 'string')) e(`${at}: answers: exactly 2 × { text, leans }`);
      }
      if (a.kind === 'kill') {
        if (g.monster !== undefined && !(m.monster?.[g.monster] || known?.creatures?.has(g.monster))) e(`${at}: unknown monster ${g.monster}`);
        if (g.role !== undefined && !ROLES.includes(g.role)) e(`${at}: role not in ${ROLES.join('|')}`);
      }
      if (a.kind === 'destroy' && g.role !== undefined && !BUILDING_ROLES.includes(g.role)) e(`${at}: role not a building role`);
      if (a.kind === 'find') {
        if (g.category !== undefined && (g.kind !== 'charge' || !CHARGE_CATEGORIES.includes(g.category))) e(`${at}: category only for a charge, one of ${CHARGE_CATEGORIES.join('|')}`);
        if (g.id !== undefined) {
          const ok = g.kind === 'charge' ? !!m.charge?.[g.id] : g.kind === 'creature' ? !!m.monster?.[g.id] : !known ? /^(effect|skill)_[a-z0-9_]+$/.test(g.id) : (g.kind === 'effect' ? known.effects : known.skills).has(g.id);
          if (!ok) e(`${at}: unknown ${g.kind} ${g.id}`);
        }
      }
      if (a.kind === 'diplomacy' && g.min !== undefined && !(Number.isInteger(g.min) && g.min >= 50 && g.min <= 100)) e(`${at}: min 50..100`);
    });
  }
}

// a race model's / personality's `voice` block (2026-12-08): race { style, pitch, rate, volume, accents[] },
// personality { styles[], pitch, rate, volume } — the numbers are Hz / % added to the voice (beh_voice_std sums them)
const VOICE_STYLE_IDS = ['angry', 'coward', 'sneaky', 'wise', 'young', 'old', 'sexy', 'funny', 'noble', 'beast', 'dim', 'plain'];   // dim: 2026-12-08
const vfxArcOk = (a) => Array.isArray(a) && a.length >= 1 && a.length <= 4 && a.every(r => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) && r[0] > 0 && r.slice(1).every(x => Math.abs(x) <= 40));
const vfxFxOk = (f) => !!f && typeof f === 'object' && Object.entries(f).every(([k, v]) => (['trem', 'vib', 'echo'].includes(k) ? Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) : ['drive', 'muffle'].includes(k) && Number.isFinite(v) && v >= 0));
function voiceBlockCheck(id, b, e) {
  const v = b.voice, n = (x) => Number.isFinite(x) && Math.abs(x) <= 30;
  if (!v || typeof v !== 'object' || !n(v.pitch) || !n(v.rate) || !n(v.volume)) return e(id, 'voice: pitch, rate, volume (numbers within ±30)');
  if (b.kind === 'race' && (!VOICE_STYLE_IDS.includes(v.style) || !Array.isArray(v.accents) || v.accents.some(a => !/^[a-z]{2}-[A-Z]{2}$/.test(a)))) e(id, 'voice: style, accents [locale]');
  if (b.kind === 'personality' && (!Array.isArray(v.styles) || v.styles.some(st => !VOICE_STYLE_IDS.includes(st)))) e(id, `voice.styles: of ${VOICE_STYLE_IDS.join('|')}`);
}

// A City-Heart Relic's `relic` block (2026-12-07) — every problem through e(id, msg).
function relicCheck(id, b, e, known, lib) {
  const R = b.relic, conds = lib?.conditions || {};
  if (b.placement !== 'near_city_center') e(id, 'placement: "near_city_center"');
  if (!RELIC_ELEM_STAT[R.element]) e(id, `relic.element: one of ${Object.keys(RELIC_ELEM_STAT).join('|')}`);
  else if (b.bank?.stat !== RELIC_ELEM_STAT[R.element]) e(id, `bank.stat: ${RELIC_ELEM_STAT[R.element]} (the stat of ${R.element})`);
  const c = R.charge || {};
  for (const [k, [lo, hi]] of Object.entries(RELIC_CHARGE_KEYS)) if (!(Number.isInteger(c[k]) && c[k] >= lo && c[k] <= hi)) e(id, `relic.charge.${k}: an integer ${lo}..${hi}`);
  for (const k of Object.keys(c)) if (!RELIC_CHARGE_KEYS[k]) e(id, `relic.charge.${k}: unknown`);
  if (c.current > c.max_capacity || c.cost_per_use > c.max_capacity || c.regen_amount > c.max_capacity) e(id, 'relic.charge: current, cost_per_use, regen_amount ≤ max_capacity');
  const z = R.zone || {};
  if (!(Number.isInteger(z.radius) && z.radius >= 1 && z.radius <= 30)) e(id, 'relic.zone.radius: an integer 1..30');
  if (!(Number.isInteger(z.min_reputation) && z.min_reputation >= 0 && z.min_reputation <= 100)) e(id, 'relic.zone.min_reputation: 0..100');
  if (!/^skill_[a-z0-9_]+$/.test(z.activation_skill || '')) e(id, 'relic.zone.activation_skill: a skill id (skill_*)');
  for (const k of ['can_activate', 'auto', 'regen', 'ally', 'foe']) {
    if (R.logic?.[k] === undefined) { e(id, `relic.logic.${k}: JsonLogic needed`); continue; }
    try { for (const v of varsOf(expandConds(R.logic[k], conds))) if (!RELIC_ROOTS.includes(v.split('.')[0])) e(id, `relic.logic.${k} reads "${v}" — not in ${RELIC_ROOTS.join(', ')}`); }
    catch (x) { e(id, `relic.logic.${k}: ${x.message}`); }
  }
  const ops = R.ops;
  if (!Array.isArray(ops) || !ops.length) { e(id, 'relic.ops: a non-empty list'); return; }
  let bolt = false;
  ops.forEach((o, i) => {
    const at = `relic.ops[${i}] ${o?.op}`;
    const need = RELIC_OPS[o?.op];
    if (!need) { e(id, `relic.ops[${i}]: op not in ${Object.keys(RELIC_OPS).join('|')}`); return; }
    for (const k of need) if (o[k] === undefined) e(id, `${at}: ${k} needed`);
    if (o.to !== undefined && !RELIC_TO.includes(o.to)) e(id, `${at}: to not in ${RELIC_TO.join('|')}`);
    if (o.to === 'target' && !bolt) e(id, `${at}: to "target" only after a bolt`);
    if (o.to === 'chosen_foe' && o.op !== 'bolt') e(id, `${at}: to "chosen_foe" only on a bolt`);
    if (o.op === 'bolt') { bolt = true; if (o.to !== 'chosen_foe') e(id, `${at}: to "chosen_foe"`); }
    if ((o.op === 'cast' || o.op === 'bolt') && known?.effects && !known.effects.has(o.effect)) e(id, `${at}: unknown effect ${o.effect}`);
    if (o.op === 'token') {
      if (![...STATS, 'random'].includes(o.stat)) e(id, `${at}: stat one of ${STATS.join('|')}|random`);
      const want = o.to === 'allies' ? RELIC_TOKEN : -RELIC_TOKEN;
      if (o.value !== want) e(id, `${at}: value ${want} (allies +${RELIC_TOKEN}, foes and the target −${RELIC_TOKEN})`);
      if (o.until !== undefined && !['destroyed', 'next_attack'].includes(o.until)) e(id, `${at}: until destroyed | next_attack`);
      if (o.vs !== undefined) for (const v of varsOf(o.vs)) if (v.split('.')[0] !== 'target') e(id, `${at}: vs reads "${v}" — only target.*`);
    }
    if (o.op === 'rider') {
      if (!RELIC_RIDERS.includes(o.kind)) e(id, `${at}: kind not in ${RELIC_RIDERS.join('|')}`);
      if (o.kind === 'reflect' && !(o.value > 0 && o.value <= 1)) e(id, `${at}: reflect value 0..1 (the share)`);
      if (o.kind === 'on_kill_heal' && !(Number.isInteger(o.value) && o.value >= 1 && o.value <= 3)) e(id, `${at}: on_kill_heal value 1..3`);
    }
    if (o.op === 'summon') {
      if (!(Number.isInteger(o.count) && o.count >= 1 && o.count <= 6)) e(id, `${at}: count 1..6`);
      if (!(Number.isInteger(o.turns) && o.turns >= 1 && o.turns <= 100)) e(id, `${at}: turns 1..100`);
      if ((o.npc === undefined) === (o.unit === undefined)) e(id, `${at}: exactly one of npc | unit`);
      if (o.npc !== undefined && !/^npc_[a-z0-9_]+$/.test(o.npc)) e(id, `${at}: npc id`);
      if (o.unit !== undefined) {
        const u = o.unit, st = u.stats || {};
        if (typeof u.name !== 'string' || !/^wbc3:/.test(u.wbc3 || '')) e(id, `${at}: unit { name, wbc3: "wbc3:<Race>/<Unit>" }`);
        if (!STATS.every(k => Number.isInteger(st[k]) && st[k] >= 0)) e(id, `${at}: unit.stats { ${STATS.join(', ')} }`);
        else if (u.life !== Math.round(STATS.reduce((a, k) => a + st[k], 0) / 10)) e(id, `${at}: unit.life = round(Σstats / 10)`);
      }
      if (o.near !== undefined && !['relic', 'zone'].includes(o.near)) e(id, `${at}: near relic | zone`);
    }
    if (o.op === 'heal' && !(Number.isInteger(o.value) && o.value >= 1 && o.value <= 3)) e(id, `${at}: value 1..3`);
    if (o.op === 'banish' && !(Number.isInteger(o.range) && o.range >= 1 && o.range <= 30)) e(id, `${at}: range 1..30`);
    if (o.op === 'walls') {
      if (!(Number.isInteger(o.quadrants) && o.quadrants >= 1 && o.quadrants <= 4)) e(id, `${at}: quadrants 1..4`);
      const [lo, hi] = Array.isArray(o.radius) ? o.radius : [];
      if (!(Number.isInteger(lo) && Number.isInteger(hi) && lo >= 3 && lo <= hi && hi <= (R.zone?.radius || 15))) e(id, `${at}: radius [min, max], 3 ≤ min ≤ max ≤ zone.radius`);
      if (o.gap !== undefined && !(Number.isInteger(o.gap) && o.gap >= 0 && o.gap <= 3)) e(id, `${at}: gap 0..3`);
    }
    if (o.op === 'limit' && (!['EM', 'EP'].includes(o.card) || !(Number.isInteger(o.max) && o.max >= 0 && o.max <= 2))) e(id, `${at}: card EM | EP, max 0..2`);
    if (o.op === 'vision' && !(Number.isInteger(o.radius) && o.radius >= 0 && o.radius <= 5)) e(id, `${at}: radius 0..5`);
  });
}

// The compact catalog the map (js/villages.js), the renderer and the peers read. Agendas are compiled.
export function compileCatalog(m) {
  const lib = Object.values(m.lib)[0];
  const sha = createHash('sha256');
  for (const kind of Object.keys(KINDS)) for (const id of Object.keys(m[kind]).sort()) sha.update(`${id}:${defHash(m[kind][id])}\n`);
  const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
  return {
    format: 1, hash: sha.digest('hex'),
    races: Object.fromEntries(Object.entries(m.race).map(([id, r]) => [id, pick(r, ['name', 'temper', 'village', 'village_names', 'person_names', 'wbc3_race', 'alignment', 'alignment_pct', 'ruler_title'])])),
    // a relic's JsonLogic with the library's conditions expanded (2026-12-07)
    buildings: Object.fromEntries(Object.entries(m.building).map(([id, b]) => [id, { ...pick(b, ['name', 'race', 'role', 'bank', 'blocks', 'footprint', 'sprite_px', 'sprite_body', 'produces', 'text']), ...(b.relic ? { relic: { ...b.relic, logic: Object.fromEntries(Object.entries(b.relic.logic || {}).map(([k, l]) => [k, expandConds(l, lib?.conditions || {})])) } } : {}), sprites: b.card.resources.sprites }])),
    villages: Object.fromEntries(Object.entries(m.village).map(([id, v]) => [id, pick(v, ['race', 'size', 'team', 'radius', 'clear_radius', 'cap', 'layout', 'residents', 'wanderers', 'reputation', 'quests', 'wall', 'raid'])])),
    npcs: Object.fromEntries(Object.entries(m.npc).map(([id, n]) => [id, { ...pick(n, ['name', 'race', 'role', 'roles', 'home', 'persona', 'lines', 'quests', 'unit', 'talk', 'builds', 'build_max', 'siege', 'repairs', 'traps', 'rescued_from', 'charges']), agenda: compileAgenda(n.agenda, lib), resources: n.card.resources }])),
    monsters: Object.fromEntries(Object.entries(m.monster).map(([id, mo]) => [id, { creature: mo.creature ?? id, agenda: compileAgenda(mo.agenda, lib) }])),
    // the creatures collection (data/index.json creatures → catalog_key): the monster/2 cards as chaosD6 VersionedEntries
    creatures: creaturesCollection(m),
    quests: Object.fromEntries(Object.entries(m.quest).map(([id, q]) => [id, pick(q, ['name', 'race', 'giver', 'need_text', 'need', 'consume', 'rewards', 'repeatable'])])),
    charges: Object.fromEntries(Object.entries(m.charge || {}).map(([id, c]) => [id, { ...pick(c, ['name', 'category', 'kind', 'charges', 'text']), resources: c.card.resources }])),
    // NPC behaviour (2026-12-06, js/behaviour.js): race models by race, the 4 patterns of a race (id order), the 16
    // personalities (step order)
    behaviours: (() => {
      const B = Object.values(m.behaviour || {}).sort((a, b) => (a.id < b.id ? -1 : 1)), strip = ({ schema, version, kind, ...x }) => x;
      return { races: Object.fromEntries(B.filter(b => b.kind === 'race').map(b => [b.race, strip(b)])),
        patterns: Object.fromEntries(Object.keys(m.race).sort().map(r => [r, B.filter(b => b.kind === 'pattern' && b.race === r).map(strip)])),
        personas: B.filter(b => b.kind === 'personality').sort((a, b) => a.step - b.step).map(strip),
        // how a unit sounds (2026-12-08, agenda.mjs voiceShade): the one voice behaviour, its JsonLogic as written
        ...(B.some(b => b.kind === 'voice') ? { voice: strip(B.find(b => b.kind === 'voice')) } : {}) };
    })(),
    // NPC storylines (2026-12-19): tier → the 20 storylines in id order (an NPC picks one per tier, seeded)
    storylines: Object.fromEntries(Object.keys(STORY_TIERS).map(t => [t, Object.values(m.storyline || {}).filter(s => String(s.tier) === t)
      .sort((a, b) => (a.id < b.id ? -1 : 1)).map(s => pick(s, ['id', 'name', 'theme', 'text', 'agendas']))])),
  };
}

// monster/2 cards → { collection: 'creatures', entries } (one canonical version each, like defs-collection.mjs F9).
export function creaturesCollection(m) {
  const entries = Object.values(m.monster).filter(mo => mo.schema === 'chaosd6.monster/2' && mo.card).sort((a, b) => a.id.localeCompare(b.id))
    .map(mo => ({ id: mo.id, name: mo.card.name, tags: mo.card.tags || [], ...(mo.card.resources ? { resources: mo.card.resources } : {}),
      versions: [{ version: mo.card.version, status: 'canonical', weight: 1, data: mo.card.data, ...(mo.card.rebalance_links ? { rebalance_links: mo.card.rebalance_links } : {}), ...(mo.card.logic ? { logic: mo.card.logic } : {}) }] }));
  return { collection: 'creatures', source: 'chaosD6-GameModels monsters/', entries };
}

// The id → sha256 index the repo carries (like the effects/skills/classes repos).
export function buildIndex(m) {
  const out = { format: 1, hash: 'sha256(canonical-json)' };
  for (const [kind, [sub]] of Object.entries(KINDS)) out[sub] = Object.fromEntries(Object.keys(m[kind]).sort().map(id => [id, defHash(m[kind][id])]));
  return out;
}

// NPC units as creature entries (peer.mjs data.creatures: { id, name, tags, data }) — a villager is played like a
// monster/companion with its own stats, deck and life.
export function npcCreatureEntries(catalog) {
  return Object.fromEntries(Object.entries(catalog?.npcs || {}).map(([id, n]) => [id, {
    id, name: n.name, tags: ['npc', n.role, ...(n.unit.tags || [])],
    data: { stats: n.unit.stats, life: n.unit.life, actions_per_round: n.unit.actions_per_round, dice_pattern: null, innate_effect: n.unit.innate_effect || null, on_action_rider: null, deck_effects: n.unit.deck_effects || [] },
  }]));
}
