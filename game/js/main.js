// Thin browser client — connects to peer:player-1 over WebSocket and renders
// the state the peer gossips. All simulation (libp2p mesh, Gun graph,
// hashgraph envelopes, resolver, radicle lottery) runs in the peer processes.

import { isWaterAt } from './biome.js';   // lakes are impassable (user 2026-12-31)
import { createRenderer, setSkillUi as setRendererSkillUi, tokenSpritePath } from './renderer.js';
import { hexDistance as hexDistanceQR, stepToward, findPath } from './hex.js';
import { hexLine } from './siege.js';   // tower stones hop hex by hex (2026-12-09)
import { createKnownMap, initialBlock, HERO_SIGHT_RADIUS, ALLY_SIGHT_RADIUS, DEFAULT_REVEAL_RADIUS, featureAt as worldItemAt } from './map.js';   // worldItemAt: the seed's bonus items (Shrine, Crystal …), NOT features.js featureAt (buildings / walls)
import { createSoundBank, resourcesFor, loadResources, assetUrl, onAssetsChanged, lookUsable } from './sprites.js';
import { loadComicPortraits, portraitPath } from './portrait-picker.js';   // the heroes' comic portraits (2026-12-18)
import { heroSlotFile } from './comics.js';
import { wbc3RefRace } from './wbc3.js';
import { featureAt, isLabyrinthWallAt, onFeaturesChanged, placedBuildingsFrom, setPlacedBuildings } from './features.js';
import { loadVillageCatalog, villageCatalog, villageTemplate, villageOfCell, villageRep, questsDone, sameRace, villagesNear, brokenHexes, villageRelations, villageById, compass, alignmentWords, ALIGN_HOSTILE_GAP, heroAlignment, startRelation, START_RELATION_TOP, raceAlignment, npcRolesOf, towerHp, TOWER_HP, TOWER_RANGE, setTowerClock, villageTowerStatus, towerOverlay, TOWER_RESPAWN_TURNS, villageRuler, realmOf } from './villages.js';
import { pretenders, PRETENDERS_SHOWN, polAgainst } from './politics.js';   // the political game (2026-12-29)
import { denAt, denCardText, setDenClock, denFortress, denState, densNear } from './dens.js';   // R5 dens / lairs / hives (2026-11-29)
import { ledgerUnits } from './world-ledger.js';
import { buildingWalls, wallEditsFromUnits } from './building-walls.js';   // building walls: dimension state (2026-12-01)
// Buildings created during play (Animator copy / Priest Shrine, 2026-11-14): everyone's world_edits_json
// `made:q,r` → the features.js overlay (renderer + object cards repaint through onFeaturesChanged).
// World edits are dimension state (js/world-ledger.js, 2026-11-18): an author who left still counts via the others' ledgers.
const syncPlacedBuildings = () => { try { setPlacedBuildings(towerOverlay(state.map?.seed, placedBuildingsFrom(ledgerUnits(state.entities || [])), allWorldEdits(), state.turn)); } catch (e) { console.warn('[placed buildings]', e); } };
import { wallTargetAt } from './wall-rules.js';   // 2026-12-14: any wall, 60 Matter stat buy
import { FORTRESS, fortressBonusDice, setBuildingSkills, buildingRespawned } from './building-bonus.js';
import { fieldsAt, fieldCode, LIBRARY_STAT, FIELD_NAME } from './building-fields.js';   // building fields (user 2026-12-29)
import { buildingBonusAt, bonusText, clearBuildingBonusMemo, fortressAt, dungeonAt, dungeonExplored, DUNGEON_REARM_TURNS, schoolAt, LEARN_REARM_TURNS } from './building-bonus.js';
import { onBigFeaturesChanged } from './bigfeature.js';
// Bonus lookups made before a catalogue landed are stale.
onFeaturesChanged(clearBuildingBonusMemo); onBigFeaturesChanged(clearBuildingBonusMemo);
import { scatterAt } from './scatter.js';
import { ACTION_HELP, KIND_DESC, abbreviate } from './rules_text.js';
import { makeSkillIcon, fillSkillCardStack, permStats, elemGlyphsOf, skillInfo, setSkillUi as setCardSkillUi } from './skill_card.js';
import { effectSourceBadge, sourceEpoch, setEffectSource, refText, refId, sourceMark, customMark, DEV_FIXTURE, votedLow } from './effect_source.js';
import { pvInit, pvSeen, pvOnMessage } from './proposal_vote_ui.js';   // PV: proposal votes on foreign (player-branch) cards

// Large multi-hex landmarks live in bigfeature.js, which another workstream is
// still landing. Pull it in defensively: when the module (or its export) is
// missing the object lookup simply skips that layer.
let bigFeatureAt = null;
import('./bigfeature.js').then(m => { if (typeof m?.bigFeatureAt === 'function') bigFeatureAt = m.bigFeatureAt; }).catch(() => { /* not landed yet */ });

// Per-entry purpose text from the feature catalog (`desc` is being added to
// assets/features/feature_table.json). featureAt() does not pass it through,
// so read the table once more here and key it by entry id; until the catalog
// carries descriptions KIND_DESC supplies a generic line per kind.
loadVillageCatalog();   // named villages (chaosD6-GameModels): js/villages.js — features.js repaints when it lands
const featureDescById = new Map();
for (const url of ['/assets/features/feature_table.json', '/assets/terrain_bigfeatures/bigfeature_table.json', '/assets/terrain_scatter/scatter_table.json']) {
  fetch(url).then(r => r.ok ? r.json() : null).then(j => {
    const lists = [...Object.values(j?.by_biome || {}), j?.items].filter(Array.isArray);
    for (const list of lists) for (const c of list) {
      if (c && typeof c.desc === 'string' && c.desc.trim()) featureDescById.set(c.id || c.label, c.desc.trim());
    }
  }).catch(() => { /* table missing — generic kind text only */ });
}

// Skill rule text by skill id, straight from data/skills.json
// (entries[].versions[0].data.text). Hand cards normally carry `text` already;
// this is the fallback for peers that predate that field.
const skillTextById = new Map();
fetch('/data/skills.json').then(r => r.ok ? r.json() : null).then(j => {
  for (const e of j?.entries || []) {
    const t = e?.versions?.[0]?.data?.text;
    if (e?.id && typeof t === 'string') skillTextById.set(e.id, t);
  }
}).catch(() => { /* no skills catalog */ });

// Extra per-entry fields the hover card surfaces beyond the stat/portrait data
// that sprites.js tracks: combo (action letters), adept_element, actions_per_round,
// innate_effect (+text), tags, logic.description. Pulled from the merged
// characters.json / creatures.json schemas — code defensively, any field may
// be missing on an older entry. Keyed by source_id (char_* / mon_*).
const entityExtraById = new Map();
// B2: class catalog, keyed by class id (e.g. "class_weapon_master"). Used by
// the hover card to paint a portrait + description block when the entity owns
// a class permanent. Resource lookup prefers an explicit icon → portrait →
// info-sheet path; description is the long-form logic text from the active
// version (abbreviated at render time).
const classById = new Map();
// Element catalog, keyed by element id (e.g. "elem_fire"). Used by the
// vanishing emit-badge overlay above each unit the moment it emits an element,
// and by hover-card chip tints. Short description is clipped from the active
// version's logic.description before ", powered by …" — the opening clause is
// the human sentence; the rest is rule machinery.
const elementById = new Map();
let _entityExtraReady = false;
const _entityListeners = new Set();
function _notifyEntityExtra() { for (const fn of _entityListeners) { try { fn(); } catch { /* ignore */ } } }
function onEntityExtraReady(fn) { _entityListeners.add(fn); if (_entityExtraReady) fn(); return () => _entityListeners.delete(fn); }
function activeVersionLocal(entry) {
  const vs = Array.isArray(entry?.versions) ? entry.versions : [];
  let best = null;
  for (const v of vs) {
    if (v && v.status === 'rejected') continue;
    if (!best || (v.weight ?? 0) > (best.weight ?? 0)) best = v;
  }
  return best;
}
Promise.all([
  fetch('/data/characters.json').then(r => r.ok ? r.json() : null).catch(() => null),
  fetch('/data/creatures.json').then(r => r.ok ? r.json() : null).catch(() => null),
  fetch('/data/classes.json').then(r => r.ok ? r.json() : null).catch(() => null),
  fetch('/data/elements.json').then(r => r.ok ? r.json() : null).catch(() => null),
]).then(([chars, mons, classes, elements]) => {
  for (const doc of [chars, mons]) {
    for (const e of doc?.entries || []) {
      if (!e || !e.id) continue;
      const ver = activeVersionLocal(e) || {};
      const data = ver.data || {};
      const logic = ver.logic || {};
      // Just the first sentence of logic.description to keep the hover card tight.
      const desc = typeof logic.description === 'string' ? logic.description : '';
      const firstSentence = desc ? desc.split(/\.(?=\s|$)/)[0].trim() : '';
      entityExtraById.set(e.id, {
        tags: Array.isArray(e.tags) ? e.tags.slice() : [],
        combo: Array.isArray(data.combo) ? data.combo.slice() : null,
        adept_element: data.adept_element || null,
        actions_per_round: Number.isFinite(data.actions_per_round) ? data.actions_per_round : null,
        innate_effect: data.innate_effect || null,
        innate_effect_text: typeof data.innate_effect_text === 'string' ? data.innate_effect_text : '',
        dice_pattern: data.dice_pattern || null,
        on_action_rider: data.on_action_rider || null,
        logicDesc: firstSentence,
      });
    }
  }
  for (const e of classes?.entries || []) {
    if (!e || !e.id) continue;
    const ver = activeVersionLocal(e) || {};
    const data = ver.data || {};
    const logic = ver.logic || {};
    const res = e.resources || data.resources || {};
    const sprites = res.sprites || {};
    // The card text says what the class does; logic.description is the create / destroy rule (not for players).
    const description = (typeof data.text === 'string' && data.text)
      || (typeof logic.description === 'string' && logic.description)
      || '';
    classById.set(e.id, {
      id: e.id,
      name: e.name || e.id.replace(/^class_/, '').replace(/_/g, ' '),
      description,
      // Resource paths in priority order — icon is the single-frame card art,
      // portrait is the painted bust, info is the UI panel strip (fallback).
      iconPath: res.icon?.path || null,
      portraitPath: res.portrait?.path || null,
      infoPath: sprites.info?.path || null,
    });
  }
  for (const e of elements?.entries || []) {
    if (!e || !e.id) continue;
    const ver = activeVersionLocal(e) || {};
    const data = ver.data || {};
    const logic = ver.logic || {};
    const res = e.resources || {};
    const sprites = res.sprites || {};
    const descRaw = typeof logic.description === 'string' ? logic.description : '';
    // The sentence reads "X element (hint), powered by stat_Y: emitted …" —
    // clip at the first ", powered by" (or first full stop) for a one-line
    // overlay sub-caption. Falls back to the element name.
    let short = descRaw.split(/, powered by/)[0];
    short = short.split(/\.(?=\s|$)/)[0].trim();
    if (!short) short = e.name || e.id.replace(/^elem_/, '');
    elementById.set(e.id, {
      id: e.id,
      name: e.name || e.id.replace(/^elem_/, ''),
      colorHint: data.color_hint || '',
      stat: data.stat || null,
      tags: Array.isArray(e.tags) ? e.tags.slice() : [],
      shortDesc: short,
      // Prefer a UI info sprite (clean single frame) over the full idle sheet.
      iconPath: res.icon?.path || sprites.info?.path || sprites.effect?.path || null,
    });
  }
  _entityExtraReady = true;
  _notifyEntityExtra();
}).catch(() => { /* best-effort */ });

// Color per element color_hint. Falls back to parsing the first word of the
// hint. Used both by the vanishing emit badge border and by hover chips so a
// unit's live element reads at a glance.
function elementTint(colorHint) {
  const m = {
    'red-flesh': '#d6565a', 'orange-red': '#ff8847', 'cyan-ice': '#6bd4e3',
    'yellow-gold': '#f0c861', 'blue-sea': '#5a9cd6', 'green-earth': '#78b56a',
    'violet-mind': '#a08eff', 'gray-mist': '#aab2bd', 'black-void': '#2c2e38',
    'white-light': '#eef4ff', 'brown-earth': '#8a6a3a', 'silver-time': '#c7d1dc',
    'gold-harmony': '#f6d774', 'purple-souls': '#a08eff',
  };
  if (m[colorHint]) return m[colorHint];
  const lower = (colorHint || '').toLowerCase();
  if (/red|flesh/.test(lower)) return '#d6565a';
  if (/orange/.test(lower)) return '#ff8847';
  if (/yellow|gold/.test(lower)) return '#f0c861';
  if (/green|earth/.test(lower)) return '#78b56a';
  if (/blue|sea|water/.test(lower)) return '#5a9cd6';
  if (/cyan|ice/.test(lower)) return '#6bd4e3';
  if (/violet|purple|mind|soul/.test(lower)) return '#a08eff';
  if (/white|silver|light/.test(lower)) return '#eef4ff';
  if (/brown/.test(lower)) return '#8a6a3a';
  if (/gray|grey|mist/.test(lower)) return '#aab2bd';
  return '#9bb3d6';
}

const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Unit voice lines / fx from the curated WBC3 collection. `M` toggles mute.
const sounds = createSoundBank();
try { sounds.set(localStorage.getItem('chaosd6.muted') === '1'); } catch { /* no storage */ }
let rendererRef = null;   // set in wireInput(); the ws handler needs it for attack triggers
// A profile character (user ruling 2026-11-13) shows the unit it picked: resources_id names that unit.
// A WBC3 look pick (resources_id 'wbc3:<Race>/<Unit>', user 2026-12-01) counts once the catalog knows it and its sheet
// loads; unknown / offline → the default look (the base character's unit).
const sourceIdOf = (p) => (lookUsable(p?.resources_id) ? p.resources_id : null) || p?.source_id || p?.sourceId || p?.character_id || p?.creature_id || null;
// A hero's comic portrait (user 2026-12-18: "your hero will look like the portrait on the comic and in the unit list and
// will look like the unit you have chosen"): its snapshot's comic_portrait is the face of the roster row and the hero
// card; the map keeps the unit's sprite. js/comic_portraits.json (tools/comic-index.mjs) says which file it is.
let comicPortraitCat = null;
loadComicPortraits().then((c) => { comicPortraitCat = c; heroCardKey = null; });
const facedRes = new Map();   // res → Map(portrait id → res with that portrait)
function withComicFace(res, p) {
  const id = p?.comic_portrait, file = id && portraitPath(comicPortraitCat, id);
  if (!res || !file) return res;
  let m = facedRes.get(res);
  if (!m) facedRes.set(res, (m = new Map()));
  if (!m.has(id)) m.set(id, { ...res, portrait: { ...(res.portrait || {}), path: file } });
  return m.get(id);
}
const resOf = (p) => withComicFace(resourcesFor(sourceIdOf(p)), p);

// Direct DOM poke rather than importing from launcher.js — launcher.js is the
// one that imports *us*, so pulling a symbol back creates a cycle that in a
// top-level-await module graph can leave the function binding unresolved and
// the overlay stuck up. One line of DOM manipulation is cheaper than that.
function hideEntering() {
  const ov = document.getElementById('entering-overlay');
  if (ov) ov.hidden = true;
}

// Click within this many world pixels of an entity's drawn centre counts as a
// hit on that entity. The body circle is r=16; 24 gives a little slack without
// swallowing clicks meant for the neighbouring tile (hex centres are ~80px apart).
const ENTITY_HIT_PX = 24;
const HEX_SIZE_SQ_HIT = ENTITY_HIT_PX * ENTITY_HIT_PX;

const PEER_URL = `ws://127.0.0.1:${new URL(location.href).searchParams.get('peer') || '7401'}/`;
// Android WebView (MobileHudWebView.gd appends &mobile=1): phone layout
// (html.mobile in style.css) + touch input. Desktop never sets it.
const IS_MOBILE_UI = new URL(location.href).searchParams.get('mobile') === '1';
// hex.js measures {q, r}; units here carry tile_q / tile_r. Passing a unit to the bare one gave NaN, so
// "adjacent to the enemy" never held (journeys circled the target, the sight / range checks never matched).
const hexDistance = (a, b) => hexDistanceQR({ q: a.q ?? a.tile_q, r: a.r ?? a.tile_r }, { q: b.q ?? b.tile_q, r: b.r ?? b.tile_r });
if (IS_MOBILE_UI) document.documentElement.classList.add('mobile');

const state = {
  dimension: 'Ashfall-Micro',
  phase: 'connecting…',
  seconds: 0,
  heartbeat: false,
  turn: 0,
  round: 0,
  roundsPerTurn: 3,
  myPeerId: null,
  entities: [],
  hand: [],
  deckCount: 0,       // cards still in the draw pile — rendered as the stacked pile on the right
  discardCount: 0,    // cards in the discard pile
  archive: [],        // my archive (side deck) as the peer reports it
  willArchive: new Set(),  // card_ids marked to go to the archive at this resolution
  archiveMode: false, // the archive pile was clicked: the next hand card picked is marked for it
  deckMin: 15,        // the circulating deck never drops below this
  circulating: 0,     // draw pile + discard + hand
  queued: [],         // [] | [slotIndex] | ['EMPTY']
  queuedSkills: [],   // hand indices of skill cards riding on the queued action
  queuedExtra: null,  // Battle Trance: hand index of the second action card (null → Empty Posture)
  queuedEffect: null, // hand index of the effect card cast on this action (Posture / Empty; instants on any action)
  queuedEffect2: null, // a second copy of that effect, cast together with it (Rule 23 ∀ double cast)
  queuedChain: [],    // further effects chained onto it (Rule 22: first element = previous last; shared one emitted once)
  withAura: false,    // cast the plan through my Aura ∀ — everyone within 10 hexes, Aura consumed
  bonusMode: false,   // picking bonus rounds (Haste: one; Balefire: nine) before the normal action
  queuedAttach: null, // hand index of the effect card riding on the queued cast (Traps Mastery / Space Bending trap, Blessing)
  queuedLink: null,   // { peer_id, stat } — Spirit Link: the ally stat clicked in the roster
  queuedElem: null,   // element id — the token element clicked for Artifice
  queuedPhylactery: null, // { peer_id, perm } — the enemy permanent the Phylactery shatters this action
  channels: [],       // the peer's channels (Harm…, and what Blessing holds)
  sensedTraps: [],    // Super Sense: traps on the tiles around me
  charges: {},        // phase E: my Smith charges per category { id, kind, name, n, max, broken, pic, text, drawback }
  villageTraps: [],   // phase D (2026-11-29): village traps I may see (peer villageTrapsForUI: kind village | found | laying)
  blessMode: false,   // Blessing clicked: the next effect card replaces what it holds
  retrapMode: false,  // Traps Mastery clicked (2026-12-07): the next effect card becomes its trap
  phylacteryMode: false, // Possess clicked: the next enemy perm pill is the one to shatter
  bonusPlans: [],     // plans committed so far this action, as sent: { slots, skills, effect, target }
  bonus: { max: 0, balefire: 0, plans: [] },   // the peer's echo: allowance and plans with card_ids
  queuedIsAuto: true, // false once the player has deliberately picked a slot this planning phase
  casting: null,      // { effect_id, name, step, of } — a multi-Posture cast in progress (Rule 19)
  destroy: null,      // { stat } — Rule 24: emitting that stat against an enemy token this action
  lostActions: 0,     // actions I must sit out (Lightning, Oblivion, …)
  willDiscard: new Set(),  // card_ids flagged to drop at turn end — survives the hand shrinking within a turn
  target: null,       // peer_id | {q,r} | null
  locked: false,
  // destinationTile is the hex the player right-clicked; pathPlan is the full
  // list of hexes (step 1 … destination) the auto-walker will follow across
  // rounds. Both survive planning→reveal→resolution so the next round can
  // pick up where this one left off.
  ui: { hoverTile: null, selectedTarget: null, destinationTile: null, pathPlan: null, logFilterPeerId: null, floatingDmgs: [], floatingIcons: [], coldSyncUntil: 0, showCoords: false, hoverPeerId: null, objectCard: null },
  // The dimension as this peer knows it: initial block + every revealed disc.
  // Replaced wholesale from the peer's `hello` / `map` messages; `mapVersion`
  // bumps so the renderer can rebuild its tile/frontier caches lazily.
  map: createKnownMap('0x0', [initialBlock()]),
  mapVersion: 0,
};

const knownHex = (q, r) => state.map.has(q, r);

function applyMap(m) {
  if (!m || !Array.isArray(m.blocks)) return;
  const reseeded = m.seed !== state.map.seed;
  if (reseeded) state.map = createKnownMap(m.seed, [initialBlock()]);
  const added = state.map.addBlocks(m.blocks);
  if (added || reseeded) {
    state.mapVersion++;
    const b = state.map.bounds();
    logUI(`map: ${state.map.size()} hexes known (q ${b.min_q}…${b.max_q}, r ${b.min_r}…${b.max_r})`, 'phase');
  }
}

// Build the blocked-tile predicate the pathfinder uses: every alive entity
// other than me stands on an impassable tile, and every labyrinth-wall hex is
// static scenery nobody can step onto. Labyrinth walls are a pure function of
// (seed, q, r), so the predicate stays deterministic.
function blockedTilesExcluding(myPeerId) {
  const occ = new Set();
  for (const p of state.entities) {
    if (!p || p.life <= 0 || p.peer_id === myPeerId) continue;
    if (!Number.isInteger(p.tile_q) || !Number.isInteger(p.tile_r)) continue;
    occ.add(`${p.tile_q},${p.tile_r}`);
  }
  const seed = state.map.seed;
  const broken = brokenBuildings();
  for (const o of allObstacles()) if (o.wall) occ.add(`${o.q},${o.r}`);
  // a hex the resolver refused my step into (2026-12-25): something I cannot see holds it — route around it for a while
  for (const [k, until] of state.ui.stepRefused || []) { if (until > Date.now()) occ.add(k); else state.ui.stepRefused.delete(k); }
  // an energy field (a library's, user 2026-12-29) I may not enter: no stat of 20+ — the walk goes around it
  const me = state.entities.find(p => p.peer_id === myPeerId);
  // (user 2026-12-30: 20+ in THAT library's stat; the nearest field alone rules a hex)
  const statNow = (k) => me ? (Number(me[`stat_${k}`] ?? me.stats?.[k]) || 0) + (statTokenSumOf(me, k) || 0) : LIBRARY_STAT;
  const libBars = (f) => f?.kind === 'library' && Math.max(0, ...(f.stat ? [f.stat] : ['vitality', 'world', 'matter', 'will']).map(statNow)) < LIBRARY_STAT;
  return (q, r) => occ.has(`${q},${r}`) || isLabyrinthWallAt(seed, q, r) || isWaterAt(seed, q, r) || !!fortressAt(seed, q, r, broken)
    || libBars(fieldsAt(seed, q, r, { gone: broken })[0]);
}
// Fortress buildings broken by someone (every peer's world_edits_json `bld:q,r` gone) — a Set of ids.
setDenClock(() => (Number.isInteger(state.turn) ? state.turn : null));
setTowerClock(() => (Number.isInteger(state.turn) ? state.turn : null));   // a fallen village tower rises again (js/villages.js)   // a broken den lairs again 200 turns later (js/dens.js)
let _brokenKey = null, _broken = new Set();
function brokenBuildings() {
  const key = `${state.turn ?? ''}#` + state.entities.map(p => p.world_edits_json || '').join('|');   // (a fortress stands again 200 turns after its break)
  if (key === _brokenKey) return _broken;
  _brokenKey = key;
  const all = [];
  for (const p of state.entities) { try { all.push(...JSON.parse(p.world_edits_json || '[]')); } catch {} }
  const back = (k, e) => { const [q, r] = k.split(',').map(Number); return buildingRespawned(state.map?.seed, q, r, e, state.turn); };   // + every other building after 500 (2026-12-29)
  _broken = new Set([...brokenHexes(all, back)].map(k => `bld:${k}`));   // a village building the mason mended stands again (2026-11-25)
  return _broken;
}
// How damaged the buildings are (user 2026-12-08: "damaged buildings should burn depending on the damage"): a Map
// `bld:q,r` → the largest share of its value any unit has banked against it (fortress_bank_json), `twr:q,r` → a village
// tower's lost HP / TOWER_HP. The renderer sets it on fire by that share.
let _dmgKey = null, _dmg = new Map();
function buildingDamage() {
  const key = `${state.turn ?? ''}#` + state.entities.map(p => `${p.fortress_bank_json || ''}|${p.world_edits_json || ''}`).join('#');   // (a tower rises again with the turn)
  if (key === _dmgKey) return _dmg;
  _dmgKey = key;
  const m = new Map(), all = allWorldEdits();
  for (const p of state.entities) {
    let bk = null; try { bk = JSON.parse(p.fortress_bank_json || 'null'); } catch {}
    if (bk?.id && bk.value > 0) m.set(bk.id, Math.max(m.get(bk.id) || 0, Math.min(1, (bk.bank || 0) / bk.value)));
  }
  const towers = new Set();
  for (const e of all) { const t = /^vtwr:(-?\d+),(-?\d+)#/.exec(e?.id || ''); if (t) towers.add(`${t[1]},${t[2]}`); }
  for (const k of towers) { const [q, r] = k.split(',').map(Number), lost = TOWER_HP - towerHp(all, q, r); if (lost > 0) m.set(`twr:${k}`, Math.min(1, lost / TOWER_HP)); }
  for (const [k, d] of _dmgTest || []) m.set(k, d);
  _dmg = m;
  return m;
}
// test hook: window.__chaosDamageTest({ 'bld:q,r': 0.6, 'twr:q,r': 1 }) shows those shares on top (null clears)
let _dmgTest = null;
if (typeof window !== 'undefined') window.__chaosDamageTest = (o) => { _dmgTest = o ? Object.entries(o) : null; _dmgKey = null; return _dmgTest?.length || 0; };
// Every peer's world edits, one per id (the latest `at`) — the den / tower cards (R5 / R8) read them.
let _allEdKey = null, _allEd = [];
function allWorldEdits() {
  const key = state.entities.map(p => p.world_edits_json || '').join('|');
  if (key === _allEdKey) return _allEd;
  _allEdKey = key;
  const m = new Map();
  for (const p of state.entities) { let list = []; try { list = JSON.parse(p.world_edits_json || '[]'); } catch {} for (const e of list) if (e && typeof e.id === 'string' && !(m.has(e.id) && (m.get(e.id).at ?? 0) > (e.at ?? 0))) m.set(e.id, e); }
  _allEd = [...m.values()];
  return _allEd;
}
// Dungeon edits (`dng:q,r` { explored: turn }) from everyone's world edits — latest per dungeon.)
function dungeonEdits() {
  const out = new Map();
  for (const p of state.entities) { let list = []; try { list = JSON.parse(p.world_edits_json || '[]'); } catch {} for (const e of list) if (/^(dng|lrn):/.test(String(e.id)) && Number.isInteger(e.explored) && !(out.get(e.id)?.explored >= e.explored)) out.set(e.id, e); }
  return out;
}
const dungeonIsExplored = (id) => dungeonExplored(dungeonEdits().get(id), state.turn ?? 0, id.startsWith('lrn:') ? LEARN_REARM_TURNS : undefined);
// Obstacles (Creation walls) from everyone's snapshot, and the building walls (2026-12-01: world edits — the
// dimension's ledger, so they stand after their raiser left; js/building-walls.js).
let _bwallsMemo = { key: null, list: [] };
function dimWalls() {
  const ents = state.entities || [];
  const key = ents.map(p => `${p.peer_id}:${(p.world_edits_json || '').length}:${(p.world_ledger_json || '').length}`).join('|');
  if (key !== _bwallsMemo.key) {
    let list = [];
    try { list = buildingWalls(wallEditsFromUnits(ledgerUnits(ents))).map(o => ({ ...o, alliance: ents.find(e => e.peer_id === o.owner)?.alliance || o.side })); } catch (e) { console.warn('[building walls]', e); }
    _bwallsMemo = { key, list };
  }
  return _bwallsMemo.list;
}
function allObstacles() {
  const out = [];
  for (const p of state.entities) { try { for (const o of JSON.parse(p.obstacles_json || '[]')) out.push({ ...o, owner: p.peer_id, alliance: p.alliance }); } catch {} }
  out.push(...dimWalls());
  return out;
}
// The stat a building adds to a unit standing on it (0 elsewhere).
// Rule 12 stat tokens on a unit's stat (Artifice, Mutate, a broken Fortress — user ruling 2026-11-14: the fortress
// bonus is such a token), from its snapshot stat_tokens_json.
function statTokenSumOf(e, key) {
  try { return JSON.parse(e?.stat_tokens_json || '[]').filter(t => t.stat === key).reduce((a, t) => a + (Number(t.value) || 0), 0); } catch { return 0; }
}
function buildingStatOf(e, key) {
  if (!Number.isInteger(e?.tile_q) || !state.map?.seed) return 0;
  return buildingBonusAt(state.map.seed, e.tile_q, e.tile_r)?.bonus?.stat?.[key] || 0;
}
// Effect result toasts (user request 2026-11-17): the peer's resolver lists, per action, every enemy penalty
// that landed ('<effect> success') or missed ('<effect> failed' — roll failed / nobody in reach / Disable /
// Blessing ∀ / resisted). Each floats over its unit as the effect's icon + text and fades (renderer
// effectToasts); de-duplicated by key. Desktop and phone (same canvas); the phone also gets a toast line for me.
function onEffectResults(m) {
  state._fxResultKeys ||= new Set();
  state.ui.effectToasts ||= [];
  const start = performance.now() + (m.bonus_rounds || 0) * 1400 + 900;
  let k = 0;
  for (const it of m.items || []) {
    if (!it?.key || state._fxResultKeys.has(it.key)) continue;
    state._fxResultKeys.add(it.key);
    const e = state.entities.find(x => x.peer_id === it.on);
    if (e && hiddenFromMe(e)) continue;
    const q = Number.isInteger(it.q) ? it.q : e?.tile_q, r = Number.isInteger(it.r) ? it.r : e?.tile_r;
    const text = `${it.name} ${it.ok ? 'success' : 'failed'}`;
    logUI(`  ${it.ok ? '✔' : '✖'} ${text} on ${e?.name || peerShort(it.on)}${it.why ? ` (${it.why})` : ''}`, it.ok ? 'phase' : 'damage', { peerId: it.on });
    if (IS_MOBILE_UI && (it.on === state.myPeerId || it.by === state.myPeerId)) mobileToast(`${it.ok ? '✔' : '✖'} ${text}${it.why ? ` — ${it.why}` : ''}`, it.ok ? 'heal' : 'hurt');
    if (!Number.isInteger(q) || !Number.isInteger(r)) continue;
    state.ui.effectToasts.push({ effect_id: it.effect_id, text, why: it.why || '', ok: !!it.ok, q, r, dy: (k++ % 3) * 16, startAt: start, duration: 3200 });
  }
  if (state._fxResultKeys.size > 500) state._fxResultKeys = new Set([...state._fxResultKeys].slice(-150));
  rendererRef?.render?.();
}
// A short line that rises over my hero and fades (renderer effectToasts; `glyph` instead of ✔ / ✖); the full text
// goes to the log, and the phone also shows it as a toast.
// A building field barred my step (user 2026-12-30): a short vanishing text over me — "No Attack to reach the Keep",
// "No Move to reach the Shrine", "No Will of 20+ to reach the Library" (the long reason is in the log already).
function fieldNoteOverMe(text) {
  if (!text || (state.ui.fieldNoteAt && state.ui.fieldNoteText === text && performance.now() - state.ui.fieldNoteAt < 2500)) return;
  state.ui.fieldNoteAt = performance.now(); state.ui.fieldNoteText = text;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  if (IS_MOBILE_UI) mobileToast(`🚧 ${text}`, 'hurt');
  if (!me || !Number.isInteger(me.tile_q)) return;
  (state.ui.effectToasts ||= []).push({ effect_id: null, text, glyph: '🚧', ok: false, q: me.tile_q, r: me.tile_r, dy: 0, startAt: performance.now(), duration: 3600 });
  rendererRef?.render?.();
}
function floatOverMe(text, ok, glyph = '', full = '') {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  logUI(`${glyph ? `${glyph} ` : ''}${full || text}`, 'phase');
  if (IS_MOBILE_UI) mobileToast(`${glyph ? `${glyph} ` : ''}${text}`, ok ? 'heal' : 'hurt');
  if (!me || !Number.isInteger(me.tile_q)) return;
  (state.ui.effectToasts ||= []).push({ effect_id: null, text, glyph, ok, q: me.tile_q, r: me.tile_r, dy: 0, startAt: performance.now(), duration: 3600 });
  rendererRef?.render?.();
}
// Bonus TILE tokens under a unit (Fossilization's Earth / Vitality token, Ice Blast, Artifice on a tile, world
// features …): the resolver's statOf adds them to the stat of their element while the unit stands there.
function tileBonusTokensAt(q, r) {
  const out = [];
  for (const p of state.entities) { try { for (const t of JSON.parse(p.tile_tokens_json || '[]')) if (t.q === q && t.r === r) out.push(t); } catch {} }
  try { for (const t of worldFeatures()) if (t.q === q && t.r === r) out.push(t); } catch {}
  return out.filter(t => t.kind === 'bonus' || (!t.kind && t.world));
}
function tileStatOf(e, key) {
  if (!Number.isInteger(e?.tile_q)) return 0;
  return tileBonusTokensAt(e.tile_q, e.tile_r).filter(t => ELEM_STAT[t.elem] === key).reduce((a, t) => a + (Number(t.value) || 0), 0);
}

// Cancel an in-progress multi-round journey. Called from any manual action the
// user takes that doesn't fit the "keep walking to the destination" story
// (slot pick, Space commit of something else, left-click a different tile).
const JOURNEY_MAX_BLOCKS = 4;   // lost steps in a row before a journey gives up (each planning re-routes around the blocker)
function cancelPathJourney(reason) {
  state.ui.chasePeerId = null;
  state.ui.journeyGoal = null;
  state.ui.journeyBlocks = 0;
  if (!state.ui.destinationTile && !state.ui.pathPlan) return;
  state.ui.destinationTile = null;
  state.ui.pathPlan = null;
  if (reason) logUI(`journey cancelled (${reason})`, 'phase');
}

// Called at the start of each planning phase. If a journey is in progress and
// still reachable, (re)compute the path from the player's current tile and
// auto-stage an Empty Move toward the next step. Returns true when a journey
// is being resumed, false when the caller should fall back to the normal
// first-hand-card autoselect.
// Chase (mobile double tap on an enemy): every planning phase re-aims at the enemy's CURRENT tile.
// Adjacent → Attack it (no Attack card: Move, else Empty Move, into it); farther → one EM step along the
// route (a Move the player picked is kept). Ends when the enemy dies / vanishes or another gesture is made.
// Possess (user ruling 2026-11-17): while I play a possessed creature, moves / chases / journeys start from IT
// (my action and target drive it; my hero holds) — the unit the map gestures steer.
function driverId() {
  const p = state.possessing && state.entities.find(e => e.peer_id === state.possessing && (e.life ?? 0) > 0);
  return p ? p.peer_id : state.myPeerId;
}
function chaseStep(foe, auto) {
  const me = state.entities.find(p => p.peer_id === driverId());
  if (!me || !Number.isInteger(me.tile_q) || !foe || !Number.isInteger(foe.tile_q)) return false;
  const foeTile = { q: foe.tile_q, r: foe.tile_r };
  const usable = code => state.hand.findIndex(c => c && c.code === code && !state.willDiscard.has(c.card_id));
  const q0 = state.queued[0];
  const moveExplicit = !auto && typeof q0 === 'number' && state.hand[q0]?.code === 'M' && !state.queuedIsAuto;
  let label;
  state.ui.chasePeerId = foe.peer_id;
  state.ui.destinationTile = foeTile;
  // SKR-12 Ranged Weapon (+1 range, ruling 2026-11-16): from 2 hexes the holder Attacks instead of stepping in.
  const rangedReach = hexDistance(me, foe) === 2 && usable('A') >= 0 && String(me.permanents_csv || '').split(',').some(p => (skUi(p).attack_reach || 0) >= hexDistance(me, foe));
  if (auto && inSanctuary() && (hexDistance(me, foe) <= 1 || rangedReach)) {
    // Sanctuary (user 2026-12-05): the auto chase never trades my empty action for an Attack / Move in contact — I
    // rest in Empty Posture; leaving the refuge is my own pick.
    state.ui.pathPlan = null;
    state.queued = ['EMPTY']; state.target = null;
    label = `Sanctuary: resting next to ${foe.name} — pick Attack yourself to leave it`;
  } else if (hexDistance(me, foe) <= 1 || rangedReach) {
    const a = usable('A'), m = usable('M');
    state.ui.pathPlan = null;
    if (a >= 0) { state.queued = [a]; state.target = foe.peer_id; label = `Attack → ${foe.name}`; }
    else if (m >= 0) { state.queued = [m]; state.target = foeTile; label = `Move → into ${foe.name} (no Attack in hand)`; }
    else { state.queued = ['EMPTY']; state.target = foeTile; label = `EM → into ${foe.name} (no Attack in hand)`; }
    state.ui.selectedTarget = foeTile;
  } else {
    const path = findPath({ q: me.tile_q, r: me.tile_r }, foeTile, blockedTilesExcluding(me.peer_id), knownHex);
    const step = path.length ? path[0] : stepToward({ q: me.tile_q, r: me.tile_r }, foeTile, knownHex);
    if (!moveExplicit) state.queued = ['EMPTY'];
    state.ui.pathPlan = path.length ? path : [step];
    state.target = { q: step.q, r: step.r };
    state.ui.selectedTarget = step;
    label = `${moveExplicit ? 'Move' : 'EM'} → (${step.q},${step.r}) chasing ${foe.name} (${hexDistance(me, foe)} hexes away)`;
  }
  state.queuedIsAuto = !!auto;
  sendQueue();
  send({ kind: 'target', target: state.target });
  logUI(`${auto ? 'chase' : 'staged'}: ${label}`, 'phase', { peerId: foe.peer_id });
  renderDeck();
  return true;
}
function chaseEnemy(foe) {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  if (!me) return;
  sounds.play(resOf(me), 'order');
  if (state.phase !== 'planning' || state.locked) {
    // This action is already decided: the chase starts at the next planning phase.
    state.ui.chasePeerId = foe.peer_id;
    state.ui.destinationTile = { q: foe.tile_q, r: foe.tile_r };
    state.ui.pathPlan = [{ q: foe.tile_q, r: foe.tile_r }];
    logUI(`chase ${foe.name} — starts next action`, 'phase', { peerId: foe.peer_id });
    renderDeck();
    return;
  }
  chaseStep(foe, false);
}

function resumeJourney() {
  if (state.ui.chasePeerId) {
    const foe = state.entities.find(p => p.peer_id === state.ui.chasePeerId && (p.life ?? 0) > 0 && !hiddenFromMe(p));
    if (foe && chaseStep(foe, true)) return true;
    state.ui.chasePeerId = null;
    state.ui.pathPlan = null;
    state.ui.destinationTile = null;
    logUI('chase over — the enemy is gone', 'phase');
    return false;
  }
  // A journey only exists when a right-click computed a full A* path and
  // stored it in `pathPlan`. A plain destinationTile from an Attack-step or
  // a blocked single-step fallback is just a visual cue — don't auto-walk.
  if (!state.ui.pathPlan) return false;
  const dest = state.ui.destinationTile;
  if (!dest) return false;
  const me = state.entities.find(p => p.peer_id === driverId());
  if (!me || !Number.isInteger(me.tile_q)) return false;
  if (me.tile_q === dest.q && me.tile_r === dest.r) {
    // Arrived — tear down the journey rather than looping on a zero-length
    // path.
    state.ui.pathPlan = null;
    state.ui.destinationTile = null;
    const g = state.ui.journeyGoal;
    if (g && !state.ui.regoal && hexDistanceQR({ q: me.tile_q, r: me.tile_r }, g) > 2) {   // a pin's walk goes on (2026-12-25)
      state.ui.regoal = true;
      try { walkTowardsVillage({ ...g }); if (state.ui.pathPlan) return resumeJourney(); } finally { state.ui.regoal = false; }
    }
    state.ui.journeyGoal = null;
    logUI(`journey complete at (${dest.q},${dest.r})`, 'phase');
    return false;
  }
  // If the clicked destination is occupied by another living entity, the
  // pathfinder's "closest free neighbour" fallback can only ever stop us one
  // hex short — `me.tile === dest.tile` never becomes true, so the journey
  // loops forever. If the occupant moves, resumeJourney recomputes and the
  // hero appears to walk *around* them, aimed at tiles the player never
  // clicked. Treat "adjacent to the blocked destination" as arrival and
  // hand control back to the next planning phase (Attack can engage from
  // the step we're standing on).
  const occupant = state.entities.find(p =>
    p.peer_id !== me.peer_id && (p.life ?? 0) > 0
    && p.tile_q === dest.q && p.tile_r === dest.r);
  if (occupant && hexDistance({ tile_q: me.tile_q, tile_r: me.tile_r }, occupant) <= 1) {
    state.ui.pathPlan = null;
    state.ui.destinationTile = null;
    logUI(`journey ended — adjacent to ${occupant.name} at (${dest.q},${dest.r})`, 'phase');
    return false;
  }
  const blocked = blockedTilesExcluding(me.peer_id);
  // The same for a destination nobody can stand on (a fortress / village building, a wall, an obstacle): next to it is
  // there — the building's stat buy needs exactly that hex, and the walk would otherwise circle it (2026-11-27).
  if (blocked(dest.q, dest.r) && hexDistance({ tile_q: me.tile_q, tile_r: me.tile_r }, { tile_q: dest.q, tile_r: dest.r }) <= 1) {
    state.ui.pathPlan = null;
    state.ui.destinationTile = null;
    logUI(`journey ended — next to (${dest.q},${dest.r}), which nobody can stand on`, 'phase');
    return false;
  }
  // a step into the unknown (a pin's walk past the known map): straight onto that neighbour
  const path = !knownHex(dest.q, dest.r) && hexDistanceQR({ q: me.tile_q, r: me.tile_r }, dest) === 1 && !blocked(dest.q, dest.r)
    ? [{ q: dest.q, r: dest.r }] : findPath({ q: me.tile_q, r: me.tile_r }, dest, blocked, knownHex);
  if (!path.length) {
    cancelPathJourney('blocked');
    return false;
  }
  state.ui.pathPlan = path;
  const step = path[0];
  state.queued = ['EMPTY'];
  state.target = { q: step.q, r: step.r };
  // In a foe's threat area (user 2026-12-23: "will auto pick Attack if it is possible, and Move action as a second
  // option and the EM/EP as third"): a foe next to me → Attack it; else the step as an Attack-step (an Attack aimed
  // at the empty hex walks there), a Move, else the Empty Move. Never out of a Sanctuary.
  let armed = '';
  if (threatNear() && !inSanctuary()) {
    const usable = code => state.hand.findIndex(c => c && c.code === code && !state.willDiscard.has(c.card_id));
    const adj = state.entities.find(e => e.peer_id !== me.peer_id && (e.life ?? 0) > 0 && Number.isInteger(e.tile_q) && !hiddenFromMe(e)
      && (e.npc_id ? String(e.hostile_to_csv || '').split(',').includes(state.myPeerId) : !sameSide(e)) && hexDistance(me, e) <= 1);
    const a = usable('A'), m = usable('M');
    if (adj && a >= 0) { state.queued = [a]; state.target = adj.peer_id; armed = `Attack → ${adj.name} (in its threat area)`; }
    else if (a >= 0) { state.queued = [a]; armed = 'Attack-step (a foe near)'; }
    else if (m >= 0) { state.queued = [m]; armed = 'Move (a foe near, no Attack in hand)'; }
  }
  // a building field on the step (user 2026-12-29): a shrine field takes a Move, a keep field an Attack aimed at the hex
  if (!armed) {
    const want = fieldCode(state.map.seed, step.q, step.r, 'EM', { gone: brokenBuildings() });
    if (want !== 'EM') {
      const i = state.hand.findIndex(c => c && c.code === want && !state.willDiscard.has(c.card_id));
      const f = fieldsAt(state.map.seed, step.q, step.r, { gone: brokenBuildings() })[0];
      if (i >= 0) { state.queued = [i]; armed = `${want === 'M' ? 'Move' : 'Attack-step'} (the ${FIELD_NAME[f?.kind] || 'field'} of the ${f?.source || 'building'})`; }
      else if (!state.ui.fieldWarned || state.ui.fieldWarned !== `${step.q},${step.r}`) { state.ui.fieldWarned = `${step.q},${step.r}`; fieldNoteOverMe(`No ${want === 'M' ? 'Move' : 'Attack'} to reach the ${f?.source || 'building'}`); logUI(`⛔ the ${FIELD_NAME[f?.kind] || 'field'} of the ${f?.source || 'building'} at (${step.q},${step.r}): only ${want === 'M' ? 'a Move' : 'an Attack aimed at the hex'} enters it — none in your hand`, 'phase'); }
    }
  }
  state.queuedIsAuto = true;
  sendQueue();
  state.ui.selectedTarget = step;
  send({ kind: 'target', target: state.target });
  // S7 standing order, played as an Empty Move if a reveal of mine misses the deadline: from this step, the farthest
  // path hex still in a straight line (like journeyLeap), so the half-way walk stays on the path.
  let far = 0;
  for (let i = 1; i < path.length; i++) if (hexDistance({ tile_q: step.q, tile_r: step.r }, { tile_q: path[i].q, tile_r: path[i].r }) === i) far = i; else break;
  send({ kind: 'standing', target: far ? { q: path[far].q, r: path[far].r } : null });
  logUI(`journey → (${step.q},${step.r}) toward (${dest.q},${dest.r}) [${armed || 'EM'}, auto]`, 'phase');
  return true;
}

// After a clock catch-up the staged journey step becomes one EM aimed down the path: the farthest path hex still in a
// straight line from me (hex distance = its index + 1), so the resolver's half-way walk (round(d/2) steps) stays on
// the path and makes up some of the skipped actions.
function journeyLeap() {
  const me = state.entities.find(p => p.peer_id === driverId());
  const path = state.ui.pathPlan;
  if (!me || !Array.isArray(path) || path.length < 2) return;
  let far = 0;
  for (let i = 1; i < path.length; i++) if (hexDistance({ tile_q: me.tile_q, tile_r: me.tile_r }, { tile_q: path[i].q, tile_r: path[i].r }) === i + 1) far = i; else break;
  if (!far) return;
  state.target = { q: path[far].q, r: path[far].r };
  state.ui.selectedTarget = path[Math.round((far + 1) / 2) - 1];
  send({ kind: 'target', target: state.target });
  logUI(`clock catch-up — journey goes on: EM toward (${path[far].q},${path[far].r}), ${Math.round((far + 1) / 2)} hex(es) this action`, 'phase');
}

// --- event-log filter: click an entity to narrow the log to its events ---
function applyLogFilterRow(li) {
  const f = state.ui.logFilterPeerId;
  if (!f) { li.hidden = false; return; }
  // Keep rows that are either scoped to the filtered peer, or truly global
  // (phase / connection notices without a peer id).
  li.hidden = li.dataset.peerId ? li.dataset.peerId !== f : true;
}
function applyLogFilter() {
  const log = document.getElementById('log');
  for (const li of log.children) applyLogFilterRow(li);
  const chip = document.getElementById('log-filter-chip');
  if (chip) {
    if (state.ui.logFilterPeerId) {
      chip.hidden = false;
      chip.querySelector('.name').textContent = peerShort(state.ui.logFilterPeerId);
    } else chip.hidden = true;
  }
}
function setLogFilter(peerId) {
  state.ui.logFilterPeerId = peerId || null;
  applyLogFilter();
}

// Globally suppress the browser context menu — the UI uses right-click as a
// game input (discard toggle). Without this, right-clicking the hex map pops
// "Save image…" because the stage is a canvas.
document.addEventListener('contextmenu', (e) => e.preventDefault());

// AI skirmish speech balloons: how long a line stays up, and the receiver-side clean-up (same rule as
// llm-brain.mjs cleanSay — one printable line; never trust a peer's string). The caps sit above what the senders put
// out (60 / 90), and an over-long line is cut at a word, never with '…' (user 2026-12-05: the full text shows).
const SPEECH_MS = 4500;
// Conversation pacing (user 2026-12-06 "make the balloons wait the others before popup — more like a conversation
// than simultaneous talking"): every balloon (reveal shouts, banter scenes) goes through ONE queue; the next pops up
// SPEECH_GAP_MS after the one before it is gone. A line that waited longer than SPEECH_STALE_MS is dropped (an old
// shout means nothing three actions later); the queue holds SPEECH_QUEUE_MAX lines, shouts give way to banter.
// `onShow` runs when the line pops up (log line, 💬 strip); a speaker that fell or left meanwhile is skipped.
const SPEECH_GAP_MS = 350, SPEECH_STALE_MS = 20000, SPEECH_QUEUE_MAX = 8;
const speechQ = { busyUntil: 0, items: [], timer: 0 };
// Text to speech (user 2026-12-07 "integrate edge-tts, based on the NPC personality"): every balloon but my own hero's
// is spoken in its speaker's voice (my own hero's too since 2026-12-07: its race and unit type give it one, a little louder) — the peer's /tts picks it (team-talk.mjs voiceOf: gender, age, temper, people) and
// caches the mp3 (tts.mjs). Fetched when the line is queued, played when it pops up; a failure stays silent.
// localStorage chaosd6.tts '1' | '0' (default on; the start screen and the 🔊 on the 💬 strip), chaosd6.ttsLang (en-US).
const ttsOn = () => localStorage.getItem('chaosd6.tts') !== '0';
// vr= (2026-12-08): the WebView kept the old voices' mp3s for a day under the plain URL (max-age=86400, now no-cache) —
// a new URL so a phone updated from such a build never replays them
const ttsUrl = (id, text, pre = false) => `${PEER_URL.replace(/^ws/, 'http').replace(/\/+$/, '')}/tts?vr=2&id=${encodeURIComponent(id)}&text=${encodeURIComponent(text)}&lang=${encodeURIComponent(localStorage.getItem('chaosd6.ttsLang') || 'en-US')}${pre ? '&prefetch=1' : ''}`;
let ttsAudio = null;
const ttsWanted = (id, text) => ttsOn() && !!id && /[A-Za-z0-9]/.test(String(text || ''));
// another language: the peer answers the translated line in X-Tts-Text — the balloon shows it if it has not popped up yet
function ttsPrefetch(id, text, item = null) {
  if (!ttsWanted(id, text)) return;
  fetch(ttsUrl(id, text, true)).then(r => { const t = r.headers.get('X-Tts-Text'); if (t && item && speechQ.items.includes(item)) item.text = decodeURIComponent(t); }).catch(() => {});
}
// A unit's sound effects (user 2026-12-08: "make some voices flickering …"): the peer sends them in X-Tts-Fx (js/
// tts-voices.js voiceFxOf: trem [Hz, depth] a flicker, vib [Hz, cents] a quaver, drive a growl, muffle Hz a low-pass,
// echo [s, feedback]) and they play through Web Audio here. Until the audio context runs (it needs a first tap) a line
// plays plain, never silent.
let ttsCtx = null, ttsStop = null, ttsSeq = 0;
const ttsCtxGet = () => { try { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; ttsCtx ||= new AC(); if (ttsCtx.state !== 'running') ttsCtx.resume?.().catch(() => {}); return ttsCtx; } catch { return null; } };
addEventListener('pointerdown', () => { if (ttsOn()) ttsCtxGet(); }, { once: true, capture: true });
function ttsFxChain(audio, fx) {
  const c = ttsCtxGet();
  if (!c || c.state !== 'running') return null;
  const src = c.createMediaElementSource(audio), oscs = [], out = c.createGain();
  let node = src;
  const lfo = (hz, amount, param) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = hz; g.gain.value = amount; o.connect(g); g.connect(param); o.start(); oscs.push(o); };
  if (fx.vib) {   // a quaver: a delay line swung by a slow oscillator bends the pitch up and down
    const d = c.createDelay(0.1); d.delayTime.value = 0.015;
    lfo(fx.vib[0], Math.min(0.012, (Math.pow(2, fx.vib[1] / 1200) - 1) / (2 * Math.PI * fx.vib[0])), d.delayTime);
    node.connect(d); node = d;
  }
  if (fx.drive) {   // a growl: soft clipping
    const ws = c.createWaveShaper(), k = fx.drive * 60, n = 1024, cv = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i * 2) / n - 1; cv[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); }
    ws.curve = cv; ws.oversample = '2x';
    const g = c.createGain(); g.gain.value = 0.5 / (((1 + k) * 0.5) / (1 + k * 0.5));   // a voice peak (0.5) stays where it was: the colour changes, not the loudness
    node.connect(ws); ws.connect(g); node = g;
  }
  if (fx.muffle) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = fx.muffle; node.connect(f); node = f; }
  if (fx.trem) { const g = c.createGain(); g.gain.value = 1 - fx.trem[1] / 2; lfo(fx.trem[0], fx.trem[1] / 2, g.gain); node.connect(g); node = g; }   // a flicker
  node.connect(out);
  if (fx.echo) { const d = c.createDelay(1), fb = c.createGain(); d.delayTime.value = fx.echo[0]; fb.gain.value = fx.echo[1]; node.connect(d); d.connect(fb); fb.connect(d); d.connect(out); out.gain.value = 1 - fx.echo[1] * 0.6; }   // the repeats add up: a little quieter
  out.connect(c.destination);
  return () => { for (const o of oscs) { try { o.stop(); } catch {} } try { src.disconnect(); out.disconnect(); } catch {} };
}
function ttsSpeak(id, text) {
  if (!ttsWanted(id, text) || comicV) return;   // a comic is speaking (comicOpen)
  const my = ++ttsSeq;
  try { ttsAudio?.pause(); ttsStop?.(); ttsStop = null; } catch {}
  fetch(ttsUrl(id, text)).then(async (r) => {
    if (my !== ttsSeq || r.status !== 200) return;
    let fx = {};
    try { fx = JSON.parse(decodeURIComponent(r.headers.get('X-Tts-Fx') || '') || '{}') || {}; } catch {}
    const url = URL.createObjectURL(await r.blob());
    if (my !== ttsSeq) { URL.revokeObjectURL(url); return; }
    const a = new Audio(url);
    ttsAudio = a;
    let stop = null;
    if (Object.keys(fx).length) { try { stop = ttsFxChain(a, fx); } catch { stop = null; } }
    ttsStop = stop;
    a.onended = () => setTimeout(() => { URL.revokeObjectURL(url); stop?.(); if (ttsStop === stop) ttsStop = null; }, fx.echo ? 900 : 0);   // let the echo ring out
    a.play().catch(() => {});
  }).catch(() => {});
}
// Comic meetings (user 2026-12-17: "get on demand the right 6 pages comic page by page on the left side of the screen …
// When the user clicks over the first page the other is shown until you see the 6 pages"; "the page is changed after
// the involved characters speech is done"). The peer picks the comic when I talk to a villager (talk msg .comic, peer.mjs
// comicMeeting) — once per comic per session here. At once every page's lines (/comic-tts, from its TTS json) and every
// line's mp3 are fetched (user: "get all the comic jsons of the pages … so when starting to show the comic pages to have
// the sound ready to be spoken for each page"); the comic shows when page 1's voices are in (COMIC_WAIT_MS at most), the
// rest arrive while it is read. A page's lines are said one after another in their speakers' voices, then the page turns;
// a click turns it at once; × or the last page closes it. Speech off (🔊): no voices fetched, pages turn on click only.
// Other balloons stay silent while a comic is open.
const COMIC_LINE_GAP_MS = 250, COMIC_TURN_MS = 900, COMIC_LAST_MS = 2500, COMIC_WAIT_MS = 15000;
const comicSeen = new Set();
let comicV = null;   // { f, pages, base, page, el, img, seq, timer, audio, end, pre: [Promise({ lines, sounds }) per page], urls }
const comicPng = (V, p) => assetUrl(`assets/${V.base}/${V.f}/page_${String(p).padStart(2, '0')}.png`);
const comicTts = (V, p, l = null) => `${PEER_URL.replace(/^ws/, 'http').replace(/\/+$/, '')}/comic-tts?f=${encodeURIComponent(V.f)}&p=${p}&n=${V.pages}&lang=${encodeURIComponent(localStorage.getItem('chaosd6.ttsLang') || 'en-US')}${l != null ? `&l=${encodeURIComponent(l)}` : ''}`;
// every page: its lines, and each spoken line's mp3 as a blob URL (null: no voice for it). The mp3s are asked
// COMIC_TTS_PAR at a time, in page order (2026-12-17 phone: 15 at once held every connection the WebView has for one
// host while the phone made the voices — the page picture queued behind them and the frame stayed black ~2 minutes)
const COMIC_TTS_PAR = 2;
function comicPreload(V) {
  const voices = ttsOn(), queue = [];
  let running = 0;
  const pump = () => {
    while (running < COMIC_TTS_PAR && queue.length) {
      const [url, res] = queue.shift();
      running++;
      fetch(url).then(r => (r.status === 200 ? r.blob() : null))
        .then(b => { if (!b) return null; const u = URL.createObjectURL(b); V.urls.push(u); return u; })
        .catch(() => null).then((u) => { running--; res(u); pump(); });
    }
  };
  const ask = (url) => new Promise((res) => { if (comicV !== V) return res(null); queue.push([url, res]); pump(); });
  const metas = Array.from({ length: V.pages }, (_, i) => fetch(comicTts(V, i + 1)).then(r => (r.ok ? r.json() : null)).catch(() => null));
  // the queue is filled page after page: page 2's voices wait behind page 1's, whichever page's lines came in first
  let prev = Promise.resolve();
  return metas.map((mp, i) => {
    const pg = prev.then(() => mp).then((j) => {
      const lines = Array.isArray(j?.lines) ? j.lines : [];
      return { lines, hero: j?.hero || null, sounds: new Map(lines.filter(l => voices && l.audio).map(l => [l.order, ask(comicTts(V, i + 1, l.order))])) };
    });
    prev = pg.catch(() => null);
    return pg.catch(() => ({ lines: [], hero: null, sounds: new Map() }));
  });
}
// as big as the screen lets it (user 2026-12-17 phone: "make it bigger. The bottom to be touching my archives … even if it
// overlaps my action cards a little"): from under the top bar down to the archive pile's top edge; the width follows the
// page (800 × 1080)
// 2026-12-23 (user: "Make the Comic rendered just below the 'dimension …' name. Also at the bottom it should be touching
// your deck cards"): top = under the dimension pill, bottom = the top of my hand's cards (else the archive pile)
function comicFit(V) {
  const dim = document.getElementById('dim-name')?.getBoundingClientRect();
  const top = dim && dim.height > 0 ? Math.round(dim.bottom + 2) : (V.el.getBoundingClientRect().top || 40);
  V.el.style.top = `${top}px`;
  const hand = document.getElementById('slots')?.getBoundingClientRect(), pile = document.getElementById('archive-pile')?.getBoundingClientRect();
  const edge = [hand, pile].find(r => r && r.height > 0 && r.top > top + 150);
  const bottom = edge ? edge.top : innerHeight - 86;
  V.el.style.height = `${Math.max(200, Math.round(bottom - top))}px`;
}
function comicOpen(c) {
  if (!c?.f || comicSeen.has(c.f)) return;
  comicSeen.add(c.f);
  comicClose();
  const el = document.createElement('div'), img = document.createElement('img'), x = document.createElement('button');
  const cv = document.createElement('canvas');   // my hero's portrait over the comic's own (comicHero)
  el.id = 'comic-view'; img.alt = 'comic page'; img.draggable = false;
  cv.className = 'comic-hero'; cv.width = 800; cv.height = 1080;
  x.className = 'comic-close'; x.textContent = '×'; x.title = 'Close the comic';
  el.append(img, cv, x);
  el.style.display = 'none';   // shown when page 1 can be said (its picture is already set, so it is there at once)
  document.body.appendChild(el);
  const V = comicV = { f: c.f, pages: Number(c.pages) || 6, base: c.base || 'Images/Comic', page: 0, el, img, cv, hp: String(c.hp || ''), seq: 0, timer: 0, audio: null, end: null, urls: [] };
  img.src = comicPng(V, 1);   // the pictures first, then the voices (comicPreload)
  for (let p = 2; p <= V.pages; p++) new Image().src = comicPng(V, p);
  V.pre = comicPreload(V);
  if (V.hp) loadComicPortraits().then(cat => V.pre.forEach(pg => pg.then(x => comicHeroArt(V, cat, x.hero)).catch(() => {})));   // my face for every page, before it is shown
  x.addEventListener('click', (e) => { e.stopPropagation(); comicClose(); });
  el.addEventListener('click', (e) => { e.stopPropagation(); if (comicV === V) comicShow(V.page + 1); });
  img.onerror = () => { if (comicV === V && V.page === 1) { console.warn('[comic] page failed to load:', img.src); comicClose(); } };
  const first = V.pre[0].then(pg => Promise.all([...pg.sounds.values()]));
  Promise.race([first, new Promise(r => setTimeout(r, COMIC_WAIT_MS))]).then(() => { if (comicV === V) { el.style.display = ''; comicFit(V); comicShow(1); } });
  V.onResize = () => { if (comicV === V && el.style.display !== 'none') comicFit(V); };
  addEventListener('resize', V.onResize);
}
function comicHush(V) {
  clearTimeout(V.timer); V.timer = 0;
  try { V.audio?.pause(); } catch {}
  V.end?.();
}
function comicClose() {
  const V = comicV;
  if (!V) return;
  comicV = null; V.seq++;
  comicHush(V);
  V.el.remove();
  if (V.onResize) removeEventListener('resize', V.onResize);
  setTimeout(() => { for (const u of V.urls) URL.revokeObjectURL(u); }, 1500);   // (a late download adds its own; it goes too)
  Promise.allSettled((V.pre || []).map(x => x.then(pg => Promise.allSettled([...pg.sounds.values()])))).then(() => { for (const u of V.urls) URL.revokeObjectURL(u); });
}
function comicShow(p) {
  const V = comicV;
  if (!V) return;
  if (p > V.pages) { comicClose(); return; }
  comicHush(V);
  V.page = p;
  const my = ++V.seq, live = () => comicV === V && V.seq === my;
  V.img.src = comicPng(V, p);
  comicHero(V, my, p);
  if (!ttsOn()) return;
  const turn = () => { if (live()) V.timer = setTimeout(() => { if (live()) comicShow(p + 1); }, p < V.pages ? COMIC_TURN_MS : COMIC_LAST_MS); };
  V.pre[p - 1].then(async ({ lines, sounds }) => {
    if (!live() || !sounds.size) return;   // nothing to say (the peer has no voice): turn on click
    for (const l of lines) {
      if (!live()) return;
      const url = sounds.has(l.order) ? await sounds.get(l.order) : null;
      const how = url && live() ? await comicSay(V, my, url, l.fx) : 'failed';
      // the browser refused to play (no tap yet): no turning on its own — a page flipping by in silence is unread
      if (how === 'blocked') return;
      // its voice failed: the line's reading time instead, so the page does not flip away unread
      if (how === 'failed' && live()) await new Promise(r => setTimeout(r, Math.max(1500, String(l.text || '').length * 55)));
      await new Promise(r => setTimeout(r, COMIC_LINE_GAP_MS));
    }
    turn();
  }).catch(() => {});
}
// My hero in the comic (user 2026-12-18: "propose the comic by replacing the comic portrait with his (like an overlay
// replace)"): a page that shows the player's portrait says where (its /comic-tts meta .hero = page_NN.json "hero": slot,
// box, mask — the comic MCP's hero_masks); my portrait inked for that slot (Images/Comic/_hero/<id>/<slot>.webp) is drawn
// on the canvas over the page through the page's mask, so the balloons, tags and ink lines stay on top. No catalog, no
// slot file, no mask: the comic keeps its own portrait.
const comicArt = new Map();   // url → Promise(Image | null)
const comicImage = (url) => {
  if (!comicArt.has(url)) {
    comicArt.set(url, new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = url; }));
    if (comicArt.size > 80) comicArt.delete(comicArt.keys().next().value);
  }
  return comicArt.get(url);
};
function comicHeroArt(V, cat, hero) {
  const file = hero?.mask && heroSlotFile(cat, V.hp, hero);
  if (!file) return null;
  return Promise.all([comicImage(assetUrl(`assets/${file}`)), comicImage(assetUrl(`assets/${V.base}/${V.f}/${hero.mask}`))]);
}
function comicHero(V, my, p) {
  const ctx = V.cv.getContext('2d');
  ctx.clearRect(0, 0, V.cv.width, V.cv.height);
  if (!V.hp) return;
  Promise.all([loadComicPortraits(), V.pre[p - 1]]).then(async ([cat, pg]) => {
    const art = comicHeroArt(V, cat, pg.hero);
    const [face, mask] = art ? await art : [];
    if (!face || !mask || comicV !== V || V.seq !== my) return;
    const h = pg.hero;
    ctx.clearRect(0, 0, V.cv.width, V.cv.height);
    ctx.drawImage(face, h.x, h.y, h.w, h.h);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, h.x, h.y, h.w, h.h);
    ctx.globalCompositeOperation = 'source-over';
  }).catch(() => {});
}
// → 'said' | 'blocked' (autoplay refused) | 'failed' (a broken mp3) — or 'gone' (the page was turned / closed)
function comicSay(V, my, url, fx0) {
  return new Promise((done) => {
    const live = () => comicV === V && V.seq === my;
    const a = new Audio(url), fx = fx0 && typeof fx0 === 'object' ? fx0 : {};
    let stop = null, ended = false;
    if (Object.keys(fx).length) { try { stop = ttsFxChain(a, fx); } catch { stop = null; } }
    const end = (how) => {
      if (ended) return; ended = true;
      setTimeout(() => stop?.(), fx.echo ? 900 : 0);   // let the echo ring out
      if (V.audio === a) { V.audio = null; V.end = null; }
      done(live() ? how : 'gone');
    };
    V.audio = a; V.end = () => end('gone');
    a.onended = () => end('said'); a.onerror = () => end('failed');
    a.play().catch((e) => end(e?.name === 'NotAllowedError' ? 'blocked' : 'failed'));
  });
}
// test knob: ?comic=<folder>[&hp=<portrait id>] opens that comic once the page is up (a layout check without walking to a
// villager; hp: with that hero portrait over the comic's own)
{ const u = new URL(location.href).searchParams, q = u.get('comic'), hp = u.get('hp') || ''; if (q && /^[a-z_]+_meets_[a-z0-9_]+$/.test(q)) setTimeout(() => comicOpen({ f: q, pages: 6, ...(/^\d{2,3}$/.test(hp) ? { hp } : {}) }), 2500); }
let ttsClickAt = 0;
function ttsClick(e) {
  if (!e?.peer_id || !ttsOn() || !(e.life > 0) || Date.now() - ttsClickAt < 1500) return;
  ttsClickAt = Date.now();
  fetch(`${ttsUrl(e.peer_id, '', true)}&click=1`).then(r => { const t = r.headers.get('X-Tts-Text'); if (t) sayBalloon(e.peer_id, decodeURIComponent(t), SPEECH_MS, { kind: 'banter' }); }).catch(() => {});
}
function sayBalloon(id, text, duration = SPEECH_MS, { onShow = null, kind = 'shout' } = {}) {
  if (!id || !text) return;
  if (speechQ.items.length >= SPEECH_QUEUE_MAX) {
    const i = speechQ.items.findIndex(x => x.kind === 'shout');
    if (i < 0 && kind === 'shout') return;
    speechQ.items.splice(i < 0 ? 0 : i, 1);
  }
  const item = { id, text, src: text, duration, onShow, kind, queuedAt: Date.now() };
  speechQ.items.push(item);
  ttsPrefetch(id, text, item);
  pumpSpeech();
}
function pumpSpeech() {
  clearTimeout(speechQ.timer); speechQ.timer = 0;
  const now = Date.now();
  if (now < speechQ.busyUntil) { speechQ.timer = setTimeout(pumpSpeech, speechQ.busyUntil - now); return; }
  while (speechQ.items.length) {
    const it = speechQ.items.shift();
    if (now - it.queuedAt > SPEECH_STALE_MS) continue;
    const e = state.entities?.find(p => p.peer_id === it.id);
    if (!e || !(e.life > 0) || isGone(e)) continue;   // fell or left meanwhile: its line is skipped
    (state.ui.speech ||= {})[it.id] = { text: it.text, startAt: performance.now(), duration: it.duration };
    try { it.onShow?.(e); } catch {}
    ttsSpeak(it.id, it.src || it.text);   // the original line: the peer translates and caches it
    rendererRef?.render?.();
    speechQ.busyUntil = now + it.duration + SPEECH_GAP_MS;
    if (speechQ.items.length) speechQ.timer = setTimeout(pumpSpeech, it.duration + SPEECH_GAP_MS);
    return;
  }
}
function cleanSayUI(s, max = 160) {
  if (typeof s !== 'string') return '';
  const t = s.replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max), sp = cut.lastIndexOf(' ');
  return (sp > max / 2 ? cut.slice(0, sp) : cut).replace(/[\s,;:–—-]+$/, '');
}
function logUI(text, kind = 'evt', opts = null) {
  const li = document.createElement('li');
  li.className = kind;
  if (opts?.peerId) li.dataset.peerId = opts.peerId;
  if (opts?.link) {
    // Build the row from a prefix + a clickable <a>. textContent-based
    // construction keeps the user-supplied strings out of innerHTML and avoids
    // injection even though both inputs here are server-generated.
    li.appendChild(document.createTextNode(opts.prefix || ''));
    const a = document.createElement('a');
    a.href = opts.link;
    a.textContent = opts.linkText || opts.link;
    a.target = '_blank';
    a.rel = 'noopener';
    li.appendChild(a);
    if (opts.suffix) li.appendChild(document.createTextNode(opts.suffix));
  } else {
    li.textContent = text;
  }
  const log = document.getElementById('log');
  log.prepend(li);
  // Keep enough history that the user can scroll back to turn 1 of the match.
  // ~2000 lines is still cheap DOM-wise; the roster + log live in a scrolling
  // panel so the browser only paints the visible slice anyway.
  while (log.children.length > 2000) log.lastChild.remove();
  applyLogFilterRow(li);
}

// Fold the per-round envelopes into one row keyed by (actor, turn, round). As
// commit → reveal → state_hash → push arrive, each badge lights up in place.
// This keeps the log at ~1 line per actor-round instead of 4-5.
const EVT_ROWS = new Map();  // key: "<peer>:T<turn>R<round>" → <li>
const EVT_KEY_ORDER = [];     // insertion order; capped so the map doesn't grow

function peerShort(peerId) {
  const e = state.entities.find(p => p.peer_id === peerId);
  if (!e) return peerId ? peerId.slice(0, 10) : '—';
  const hp = Number.isFinite(e.life) ? ` - ${e.life}❤️` : '';
  return `${e.name}${hp}`;
}

function evtRow(env) {
  const key = `${env.actor_peer_id}:T${env.turn}R${env.round}`;
  let li = EVT_ROWS.get(key);
  if (li) return li;
  li = document.createElement('li');
  li.className = 'evt handshake';
  li.dataset.peerId = env.actor_peer_id;
  li.dataset.turn = String(env.turn);
  li.dataset.round = String(env.round);
  li.innerHTML = `
    <span class="hs-prefix">T${env.turn}.${env.round + 1}</span>
    <span class="hs-actor">${peerShort(env.actor_peer_id)}</span>
    <span class="hs-badge commit"  title="committed (hidden)">⚑</span>
    <span class="hs-badge reveal"  title="reveal pending">⚐<span class="hs-action"></span></span>
    <span class="hs-badge state"   title="state hash">✓</span>
    <span class="hs-badge push"    title="radicle push">⇡<span class="hs-push"></span></span>
  `;
  const log = document.getElementById('log');
  log.prepend(li);
  EVT_ROWS.set(key, li);
  EVT_KEY_ORDER.push(key);
  // Cap total handshake rows + total log rows.
  while (EVT_KEY_ORDER.length > 60) {
    const drop = EVT_KEY_ORDER.shift();
    const el = EVT_ROWS.get(drop);
    EVT_ROWS.delete(drop);
    if (el && el.parentNode === log) el.remove();
  }
  while (log.children.length > 120) log.lastChild.remove();
  applyLogFilterRow(li);
  return li;
}

function fmtTarget(t) {
  if (!t) return '—';
  if (t.kind === 'tile') return `(${t.ref.q},${t.ref.r})`;
  return peerShort(t.ref);
}

function onEnvelopeFold(env, viaMesh) {
  const li = evtRow(env);
  if (viaMesh) li.classList.add('from-mesh');
  if (env.type === 'evt_action_commit') {
    li.querySelector('.hs-badge.commit').classList.add('done');
  }
  if (env.type === 'evt_action_reveal') {
    const b = li.querySelector('.hs-badge.reveal');
    b.classList.add('done');
    const act = `${actionLabel(env.payload)}${skillNames(env.payload)}`;
    b.title = `revealed: ${act} → ${fmtTarget(env.payload.target)}`;
    li.querySelector('.hs-action').textContent = ` ${act}→${fmtTarget(env.payload.target)}`;
  }
  if (env.type === 'evt_state_hash') {
    li.querySelector('.hs-badge.state').classList.add('done');
  }
  if (env.type === 'evt_radicle_push') {
    const b = li.querySelector('.hs-badge.push');
    b.classList.add('done');
    const sha = (env.payload.commit || '').slice(0, 10);
    const url = env.payload.explorer_url || (sha ? `/commit/${sha}` : null);
    const span = li.querySelector('.hs-push');
    span.textContent = '';
    if (url && sha) {
      const a = document.createElement('a');
      a.href = url; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = ' ' + sha;
      span.appendChild(a);
    }
    b.title = sha ? `radicle push ${sha}` : 'radicle push';
  }
}

// A die as a small inline SVG (fonts lack ⚀–⚅): a pale face, the pips in a muted colour per value — as the floating
// damage breakdown draws them (renderer.js; user 2026-12-25).
const PIP_COLOURS = ['#b23a3a', '#4a6fa8', '#3f8457', '#a88a2c', '#b8692e', '#8e2f3a'];
function dieSvg(v) {
  const n = Math.max(1, Math.min(6, v | 0)), pip = { 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }[n];
  const dots = pip.map(i => `<circle cx="${3 + (i % 3) * 3.5}" cy="${3 + Math.floor(i / 3) * 3.5}" r="${n === 1 ? 2.2 : 1.4}" fill="${PIP_COLOURS[n - 1]}"/>`).join('');
  return `<svg class="die" width="13" height="13" viewBox="0 0 13 13" aria-label="${n}"><rect x="0.5" y="0.5" width="12" height="12" rx="1.5" fill="#e9e6e1" stroke="#0009"/>${dots}</svg>`;
}

// What the action emitted, on the actor's own row of the log: the element
// icon, ✓ / ✖ (failed point-buy, blocked cast), step/of, the dice thrown
// (🎲4,2 — a failed buy shows the stat it missed: 🎲6>3) and combo progress.
function foldCastIntoLog(env, a) {
  const cs = a.cast;
  if (!cs && !a.emitted_element && !a.combo_step && !a.combo && !(a.channel_broken || []).length) return;
  const li = evtRow({ actor_peer_id: a.actor, turn: env.turn, round: env.round });
  let span = li.querySelector('.hs-cast');
  if (!span) { span = document.createElement('span'); li.appendChild(span); }
  const el = a.emitted_element ? elementById.get(a.emitted_element) : null;
  const src = el?.iconPath ? assetUrl(el.iconPath) : '';
  const icon = el ? (src ? `<img class="hs-elem" src="${escHtml(src)}" alt="" title="${escHtml(el.name)}">` : `<b class="hs-elem-g">${escHtml(ELEM_GLYPH[a.emitted_element] || '◉')}</b>`) : '';
  const fail = !!cs && (cs.status === 'retry' || cs.status === 'blocked') || (a.channel_broken || []).length > 0;
  const mark = cs || el || (a.channel_broken || []).length ? (fail ? '✖' : '✓') : '';
  const dice = (cs?.rolls || []).map(r => `🎲${(r.dice || []).join(',')}${r.ok ? '' : `>${r.stat}`}`).join(' ');
  const combo = a.combo ? ` ✦${escHtml(a.combo)}✓` : a.combo_step ? ` ✦${a.combo_step.k}/${a.combo_step.of}` : '';
  span.className = `hs-cast ${fail ? 'fail' : 'ok'}`;
  span.innerHTML = ` ${icon}${mark ? `<b class="hs-mark">${mark}</b>` : ''}${cs ? ` ${cs.step}/${cs.of}` : ''}${dice ? ` <span class="hs-dice">${escHtml(dice)}</span>` : ''}${combo}`;
  span.title = [cs ? `${cs.name || cs.effect_id}: element ${cs.step}/${cs.of} — ${cs.status === 'retry' ? 'point-buy failed, re-emits next action (count kept)' : cs.status}` : '', el ? `emitted ${el.name}` : '', dice ? `dice ${dice}` : '', (a.channel_broken || []).length ? `channel lost: ${a.channel_broken.join(', ')}` : ''].filter(Boolean).join('\n');
}

// Translate the queued pick into the action code the server will commit as.
// Rule 6: the single "Empty" slot plays as EM when the player has pre-declared
// a tile target (declared-first requirement), otherwise EP.
// Exception (2026-11-17 Awake bug, peer.mjs doPlanningEnd has the same rule): with a tile-taking cast queued
// (Awake, Teleport, Creation, Vision …) the clicked tile is the cast's target and the Empty slot stays EP —
// before, the click turned it into an Empty Move, which emits nothing, and the cast silently dropped out.
function emptySlotCode() {
  const hasTileTarget = state.target && typeof state.target === 'object' && 'q' in state.target;
  const qe = state.queuedEffect !== null ? state.hand[state.queuedEffect] : null;
  const tileCast = !!qe && isEffect(qe) && !qe.is_instant && !!qe.tile_target;
  return hasTileTarget && !tileCast ? 'EM' : 'EP';
}
function effectiveQueuedCode() {
  const q = state.queued[0];
  if (tranceActive()) return 'BT';
  if (q === 'EMPTY') return emptySlotCode();
  if (typeof q === 'number' && state.hand[q]) return state.hand[q].code;
  return null;
}

// Short, UI-only action names so narrow cards still read. Codes are canonical.
const CHARGE_CAT = { A: 'weapon', B: 'equipment', M: 'special', P: 'perk' };   // phase E: the card that spends each Smith charge
const ACTION_SHORT = { A: 'Attack', B: 'Block', M: 'Move', P: 'Posture' };

const isSkill = (c) => !!c && c.kind === 'skill';
const isEffect = (c) => !!c && c.kind === 'effect';
const isAction = (c) => !!c && c.kind !== 'skill' && c.kind !== 'effect';
// Rule 19: an effect is cast on a Posture (or Empty Posture); instants ride on
// any action. Never on a Battle Trance in this pass. A Reaver also emits on
// the Attack (and on an Empty Move, which fights as an Attack for them).
// F8: per-effect UI hints from the peer (hello.effect_ui: every_instant, hides, link, perm_action, target_hint, perm_help).
const fxUi = (id) => state.effectUi?.[id] || {};
// Skill isolation (2026-11-22): per-skill UI facts from the peer (hello.skill_ui, merged on skill_catalog): tag, glyph,
// color, rest_hint?, trance, keeps_target, attack_reach, rest_keeps — skills.mjs skillUiOf. No skill id is written here.
const skUi = (id) => state.skillUi?.[id] || {};
const tranceSkillId = () => Object.keys(state.skillUi || {}).find(id => state.skillUi[id]?.trance) || null;
// hello replaces the map, skill_catalog merges into it; the renderer / skill cards / building rolls get it before they draw.
// building_skills (hello) is the (seed, q, r) building-skill list; names default to the id title-cased ("Counter Spell").
function applySkillUi(m, merge) {
  if (m.skill_ui) {
    state.skillUi = merge ? { ...(state.skillUi || {}), ...m.skill_ui } : { ...m.skill_ui };
    setRendererSkillUi(state.skillUi); setCardSkillUi(state.skillUi);
  }
  if (Array.isArray(m.building_skills) && m.building_skills.length) {
    const names = m.building_skill_names || (id => String(id).replace(/^skill_/, '').split('_').map(w => w.replace(/^./, c => c.toUpperCase())).join(' '));
    try { setBuildingSkills(m.building_skills, names); } catch (e) { console.warn('[building skills]', e); }
  }
}
const castInstant = (card, every) => every ? !!fxUi(card.effect_id).every_instant : !!card.is_instant;
// Stat buy (Summoning, Golems, Elementals, Resurrect): emissions bank my stat for the
// card's elements in turn until the bank covers the need.
const ELEM_STAT = { elem_vitality: 'vitality', elem_souls: 'world', elem_time: 'world', elem_space: 'world', elem_air: 'matter', elem_water: 'matter', elem_earth: 'matter', elem_fire: 'matter', elem_concentration: 'will', elem_harmony: 'will' };
const myStatFor = (el) => { const me = state.entities.find(p => p.peer_id === state.myPeerId); const k = ELEM_STAT[el] || 'world'; return Math.max(1, Number(me?.[`stat_${k}`] ?? me?.stats?.[k]) || 10); };
const summonLength = (card) => { const need = card.summon?.need ?? 30; if (need <= 0 || !card.element_cost.length) return 1; let bank = 0, n = 0; while (bank < need && n < 40) { bank += myStatFor(card.element_cost[n % card.element_cost.length]); n++; } return Math.max(1, n); };
const castLength = (card, every) => castInstant(card, every) ? 1 : (card.summon ? summonLength(card) : Math.max(1, card.element_cost.length)) + (every ? 1 : 0);
const summonLabel = (sm) => !sm ? '' : sm.pending ? ' · ✝ nothing to raise — stand by a fallen unit or an ally' : sm.ward ? ` · ✝ ward ${sm.name}` : sm.revive ? ` · ✝ raise ${sm.name} Σ${sm.need}` : ` · 🐾 ${sm.bind ? 'bind ' : ''}${sm.name} Σ${sm.need}`;
const effectDoubled = () => state.queuedEffect !== null && state.queuedEffect2 !== null;
// Rule 22: effect B chains onto A when B's first element is A's last one.
const chainsOnto = (prev, next) => !!prev && !!next && prev.effect_id !== next.effect_id && next.element_cost[0] === prev.element_cost[prev.element_cost.length - 1];
const chainTail = () => { const i = state.queuedChain.length ? state.queuedChain[state.queuedChain.length - 1] : state.queuedEffect; return i === null ? null : state.hand[i]; };
// A card chains when its first element is the one going out at the tail's last emission —
// of the queued plan, or of the cast in progress (join_elem from the peer).
const chainable = (card) => {
  if (!isEffect(card)) return false;
  if (state.casting?.card_ids && !state.queuedChain.length) {
    if (state.casting.card_ids.includes(card.card_id)) return false;
    return !!state.casting.join_elem && card.element_cost[0] === state.casting.join_elem;
  }
  return state.queuedEffect !== null && chainsOnto(chainTail(), card);
};
// The whole plan is one long cast unless it is a single, un-doubled instant.
const planIsLong = () => effectDoubled() || state.queuedChain.length > 0;
function effectMatchesQueue(card, every = false, long = false) {
  if (!isEffect(card) || tranceActive()) return false;
  if (!long && castInstant(card, every)) return state.queued.length > 0;
  const code = effectiveQueuedCode();
  return code === 'P' || code === 'EP' || clsEmits(code);
}
// C1 ruling 2026-11-16: the action codes my class makes emit (peer classStateForUI.emits — Reaver A, Barbarian B,
// Monk M / EM; a foreign class's own). Class isolation phase 5: no class-id fallback any more (every peer sends it).
const clsEmits = (code) => (state.classState?.emits || []).includes(code);
// A unit's class state (snapshot class_state_json, game/class-state.mjs): one class's namespace, {} if none / bad JSON.
const classStateNs = (json, cls) => { try { const s = json ? JSON.parse(json) : null; const ns = s && typeof s === 'object' ? s[cls] : null; return ns && typeof ns === 'object' && !Array.isArray(ns) ? ns : {}; } catch { return {}; } };
// Rule 20 pc override: once a non-instant effect is picked, only the actions
// that can carry it (Posture, Empty; Attack for a Reaver) stay selectable.
function castLocksOut(card) {
  if (!isAction(card)) return false;
  if (state.lostActions > 0) return true;
  if (state.castBroken) return false;   // the player double-clicked another action: the cast is let go
  const eff = state.queuedEffect !== null ? state.hand[state.queuedEffect] : null;
  if (!(eff && (planIsLong() || !castInstant(eff, false))) && !state.casting) return false;
  return !(card.code === 'P' || clsEmits(card.code));
}
// Always castable: the Empty slot is a Posture, and instants ride on anything.
const effectUsable = (card) => isEffect(card);
// Rule 20/22: once an effect is picked (or a cast is running) the other effect
// cards stay live only if they can join it — a twin (∀) or a chain link.
function effectLockedOut(card, i) {
  if (state.queuedChain.includes(i)) return false;
  if (state.casting?.card_ids) return !state.casting.card_ids.includes(card.card_id) && !chainable(card);
  if (state.queuedEffect === null) return false;
  if (state.queuedEffect === i || state.queuedEffect2 === i) return false;
  const first = state.hand[state.queuedEffect];
  const twinOK = first && card.effect_id === first.effect_id && state.queuedEffect2 === null && state.queuedChain.length === 0;
  // One element per emission: an instant rides a Posture that is already casting only by joining it.
  return !twinOK && !chainable(card);
}
const ELEM_GLYPH = {
  elem_vitality: '♥', elem_souls: '☽', elem_time: '⌛', elem_space: '✧',
  elem_air: '≋', elem_water: '~', elem_earth: '▲', elem_fire: '🔥',
  elem_concentration: '◎', elem_harmony: '♪',
};
const elemGlyphs = (els) => (els || []).map(e => ELEM_GLYPH[e] || '?').join('');

const isTrance = (c) => isSkill(c) && (c.is_trance || c.requires === '*');

// '*' (Battle Trance) matches any action card.
function firstActionIdx(code) {
  return state.hand.findIndex(c => isAction(c) && (code === '*' || c.code === code) && !state.willDiscard.has(c.card_id));
}
function tranceActive() {
  return state.queuedSkills.some(i => isTrance(state.hand[i]));
}
function queuedActionCode() {
  const q = state.queued[0];
  return typeof q === 'number' && isAction(state.hand[q]) ? state.hand[q].code : null;
}
function extraActionCode() {
  const e = state.queuedExtra;
  return typeof e === 'number' && isAction(state.hand[e]) ? state.hand[e].code : null;
}
// Move and Posture skills may also ride on the Empty slot (Empty Move / Empty Posture).
const ridesOnEmpty = (card) => card.requires === 'M' || card.requires === 'P';
// A non-trance skill rides on the primary, or on the trance's second action.
function skillMatchesQueue(card) {
  if (state.queued[0] === 'EMPTY' && ridesOnEmpty(card)) return true;
  if (card.requires === queuedActionCode()) return true;
  if (!tranceActive()) return false;
  // Trance's second option: the extra card, or the implicit EP (Move / Posture skills ride on it).
  return state.queuedExtra === null ? ridesOnEmpty(card) : card.requires === extraActionCode();
}
function skillUsable(card) {
  return isSkill(card) && (ridesOnEmpty(card) || firstActionIdx(card.requires) >= 0);
}
// Drop attached skills that no longer ride on a queued action.
function pruneQueuedSkills() {
  const trance = tranceActive();
  if (!trance || typeof state.queued[0] !== 'number' || !isAction(state.hand[state.queued[0]])) state.queuedExtra = null;
  if (typeof state.queuedExtra === 'number' && (!isAction(state.hand[state.queuedExtra]) || state.queuedExtra === state.queued[0])) state.queuedExtra = null;
  state.queuedSkills = state.queuedSkills.filter(i => isSkill(state.hand[i]) && (isTrance(state.hand[i]) ? trance && queuedActionCode() : skillMatchesQueue(state.hand[i])));
  if (state.queuedEffect2 !== null && (state.queuedEffect === null || !effectMatchesQueue(state.hand[state.queuedEffect], true))) state.queuedEffect2 = null;
  if (state.queuedChain.length && (state.queuedEffect === null || !effectMatchesQueue(state.hand[state.queuedEffect], false, true))) state.queuedChain = [];
  if (state.queuedEffect !== null && !effectMatchesQueue(state.hand[state.queuedEffect])) { state.queuedEffect = null; state.queuedEffect2 = null; state.queuedChain = []; }
  if (state.queuedEffect === null) state.withAura = false;
}
function sendQueue() {
  pruneQueuedSkills();
  send({ kind: 'queue', slots: state.queued, skills: state.queuedSkills, extra: state.queuedExtra, effect: state.queuedEffect, effect2: state.queuedEffect2, chain: state.queuedChain, aura: state.withAura });
}
function skillNames(payload) {
  const names = Array.isArray(payload.skill_names) && payload.skill_names.length
    ? payload.skill_names
    : (payload.skills || []).map(id => String(id).replace(/^skill_/, ''));
  return names.length ? '+' + names.join('+') : '';
}
function actionLabel(payload) {
  if (payload.action === 'BT' && Array.isArray(payload.trance)) return `BT[${payload.trance.join('|')}]`;
  return payload.action;
}

// Two-letter tags for the over-unit chip: `[EM + A + ✦BT + ✦Po]` reads as
// "Battle Trance over Empty Move and Attack, Powerful attack on the Attack".
// ✦ is the same mark the hand uses for skill cards. Unknown skills fall back
// to the first two letters of their id. The tag is the definition's ui.tag (skUi).
const skillTag = id => skUi(id).tag || String(id).replace(/^skill_/, '').slice(0, 2).replace(/^./, c => c.toUpperCase());
// Compose the chip text from an action summary / queue: trance options first
// (an option the resolver did not play is parenthesised), then ✦BT, then the
// other skills in hand order.
function composeLabel({ action, declared, trance, played, skills, effects }) {
  const parts = [];
  if (Array.isArray(trance) && trance.length) trance.forEach((c, i) => parts.push(!Array.isArray(played) || played.includes(i) ? c : `(${c})`));
  // A class stance (Reaver / Barbarian / Monk) judges an Empty Posture as
  // A / B / M — show both so the reader knows the EP was the play.
  // Prefixes (user 2026-11-23): ✦ skill · ✧ effect · ◈ class · ✪ custom (player-made, before the kind symbol).
  else if (action && declared && declared !== action) parts.push(`${declared}◈${action}`);
  else if (action) parts.push(action);
  const ids = (skills || []).map(String);
  const rest = ids.filter(id => !skUi(id).trance);
  // A player-branch skill (chaosD6-Skills) carries ⎇ after its tag: `✦Po⎇`. The trance skill's tag (ui.tag), else
  // the BT action code.
  const tid = tranceSkillId();
  if (Array.isArray(trance) && trance.length) parts.push(`${tid ? customMark(tid) : ''}✦${tid ? skillTag(tid) : 'BT'}${tid ? sourceMark(tid) : ''}`);
  for (const id of rest) parts.push(`${customMark(id)}✦${skillTag(id)}${sourceMark(id)}`);
  for (const e of effects || []) parts.push(`${customMark(e)}✧${elemGlyphs(e.elements || e.element_cost)}`);
  return parts.join(' + ');
}
// The chip over my own head while planning: what the commit will carry.
function queuedLabel() {
  const code = effectiveQueuedCode();
  if (code === null) return null;
  const skills = state.queuedSkills.map(i => state.hand[i]).filter(isSkill).map(c => c.skill_id);
  const trance = tranceActive() ? [queuedActionCode() || 'EP', extraActionCode() || 'EP'] : null;
  const effects = state.queuedEffect !== null && isEffect(state.hand[state.queuedEffect]) ? [state.hand[state.queuedEffect]] : [];
  return composeLabel({ action: code, trance, played: null, skills, effects });
}

// An instant that did its job (user ruling 2026-11-12): its text vanishes, the card glows green, tilts, turns
// red and drops into the discard pile. A countered one does the same; a negated action card bounces back.
function playSkillFx(m) {
  for (const n of m.notices || []) logUI(n, 'phase');
  for (const ev of m.events || []) {
    const i = state.hand.findIndex(c => c?.card_id === ev.card_id);
    const slot = i >= 0 ? document.querySelector(`#slots .slot[data-slot="${i}"]`) : null;
    if (ev.outcome === 'returned') {
      if (slot) { slot.classList.remove('card-returned'); void slot.offsetWidth; slot.classList.add('card-returned'); setTimeout(() => slot.classList.remove('card-returned'), 1400); }
      continue;
    }
    const r = slot?.getBoundingClientRect();
    const ghost = slot ? slot.cloneNode(true) : document.createElement('div');
    if (!slot) { ghost.className = 'slot skill'; ghost.innerHTML = `<div class="card" data-code="✦"><div class="nm">${escHtml(ev.name || 'skill')}</div><div class="ds">&nbsp;</div></div>`; }
    ghost.classList.remove('queued', 'locked', 'queued-extra');
    ghost.classList.add('skill-burn');
    ghost.removeAttribute('id');
    Object.assign(ghost.style, { position: 'fixed', left: `${r ? r.left : innerWidth / 2 - 50}px`, top: `${r ? r.top : innerHeight - 230}px`, width: `${r ? r.width : 100}px`, height: `${r ? r.height : 140}px`, margin: '0', zIndex: '9999', pointerEvents: 'none' });
    document.body.appendChild(ghost);
    setTimeout(() => ghost.remove(), 2000);
  }
}

// renderDeck runs every animation frame: rewrite a slot's card body only when its markup
// (or, for a skill, the skill) changed. Returns true when it rewrote it.
function setCardHtml(div, html, key = '') {
  const sig = key + '\u0000' + html;
  if (div._cardSig === sig) return false;
  div._cardSig = sig;
  div.innerHTML = html;
  return true;
}

function renderDeck() {
  renderComboMarker();   // lit / armed state follows phase, commit and casts
  document.getElementById('slots')?.classList.toggle('haste-mode', state.bonusMode);
  document.getElementById('slots')?.classList.toggle('archive-mode', state.archiveMode);
  const slots = document.querySelectorAll('#slots .slot');
  const trance = tranceActive();
  slots.forEach(slot => {
    const key = slot.dataset.slot;
    const cardDiv = slot.querySelector('.card');
    if (key === 'EMPTY') {
      // The Empty slot always labels itself EP/EM — never inherit the hand's
      // code (that bled a `B` into the slot whenever Block was queued).
      // EM when a tile target is set (Rule 6 declared-first), else EP.
      const code = emptySlotCode();
      const emptyIsSecond = trance && state.queuedExtra === null;
      slot.dataset.code = code;
      cardDiv.dataset.code = code;
      const n = state.queued[0] === 'EMPTY' ? state.queuedSkills.length : 0;
      const sanct = code === 'EP' && !emptyIsSecond ? sanctuaryPerm() : null;   // the permanent that keeps me safe at rest
      const help = ACTION_HELP[emptyIsSecond ? 'EP' : code];
      setCardHtml(cardDiv, `<div class="nm">Empty${code === 'EM' ? ' Move' : ' Posture'}</div><div class="ds">${escHtml(help?.card || '')}</div><div class="cd">${emptyIsSecond ? '2nd · EP' : code === 'EM' ? 'move' : sanct ? `${skUi(sanct).glyph ? `${skUi(sanct).glyph} ` : ''}${sanct.replace(/^(skill|effect)_/, '').replace(/_/g, ' ')}` : 'posture'}${n ? ` +${n}✦` : ''}</div>`);
      slot.title = (sanct && skUi(sanct).rest_hint ? `${skUi(sanct).rest_hint}\n\n` : '') + (help?.full || '');
      slot.classList.toggle('queued', state.queued[0] === 'EMPTY');
      slot.classList.toggle('queued-extra', emptyIsSecond);
      slot.classList.toggle('locked', state.locked && (state.queued[0] === 'EMPTY' || emptyIsSecond));
      return;
    }
    const i = Number(key);
    const card = state.hand[i];
    const skill = isSkill(card);
    const effect = isEffect(card);
    const skillQueued = skill && state.queuedSkills.includes(i);
    const effectQueued = effect && (state.queuedEffect === i || state.queuedEffect2 === i || state.queuedChain.includes(i));
    // Hand slots beyond the dealt five only show up when a card sits there (Haste ∀, Balefire's five).
    if (i >= 5) slot.hidden = !card;
    const isExtra = trance && state.queuedExtra === i;
    if (effect) {
      slot.dataset.code = 'P';
      cardDiv.dataset.code = 'P';
      const kindTag = card.is_permanent ? 'perm' : card.is_damage ? 'dmg' : card.is_point_buy ? 'buy' : 'effect';
      const inCast = !!state.casting?.card_ids?.includes(card.card_id);
      const prog = inCast ? ` · ${state.casting.step}/${state.casting.of} cast` : '';
      const dbl = effectQueued && effectDoubled() && (state.queuedEffect === i || state.queuedEffect2 === i);
      const link = state.queuedChain.indexOf(i);
      const len = castLength(card, dbl);
      const twin = !effectQueued && state.hand.some((c, j) => j !== i && isEffect(c) && c.effect_id === card.effect_id);
      const canChain = !effectQueued && chainable(card);
      const attached = state.queuedAttach === i;
      const tag = attached ? '📎 rides along' : link >= 0 ? `⛓ ${link + 2}nd` : dbl ? 'double' : kindTag;
      const sm = summonLabel(card.summon);
      // The 2026-10-29 picks that ride on the queued cast, shown on the card that takes them.
      const picks = effectQueued && state.queuedEffect === i ? [
        card.takes_attach ? (state.queuedAttach !== null ? ` · 📎 ${state.hand[state.queuedAttach]?.name || ''}` : ' · 📎 click an effect') : '',
        card.takes_link ? (state.queuedLink ? ` · 🔗 ${state.entities.find(p => p.peer_id === state.queuedLink.peer_id)?.name || ''} ${state.queuedLink.stat}` : ' · 🔗 click an ally stat') : '',
        card.takes_elem ? (state.queuedElem ? ` · ${elemGlyphs([state.queuedElem])} token` : card.elem_choice ? ` · ◇ ${elemGlyphs(card.elem_choice)} best stat` : ' · ◇ random element') : '',
        card.tile_target ? (state.target && typeof state.target === 'object' ? ` · ⌖ (${state.target.q},${state.target.r})` : ' · ⌖ click a tile') : '',
        card.takes_possess ? possessPickLine() : '',
      ].join('') : '';
      // Important static flags surfaced as mini-chips so the card tells the
      // player at a glance what the cast does (permanent? damage? needs a
      // target tile? takes an attached card?). The dynamic `tag` keeps the
      // queued-state note (chain index, double, attached rider).
      const flagParts = [];
      if (card.is_permanent) flagParts.push('perm');
      if (card.is_damage) flagParts.push('dmg');
      if (card.is_point_buy) flagParts.push('buy');
      if (card.effect_types?.includes('channel')) flagParts.push('channel');
      if (card.is_instant && !flagParts.includes('perm')) flagParts.push('instant');
      if (card.takes_attach) flagParts.push('📎');
      if (card.takes_link) flagParts.push('🔗');
      if (card.takes_elem) flagParts.push('◇');
      if (card.tile_target) flagParts.push('⌖');
      // The element cost as icon tags at the head of the flag row (user 2026-12-05, desktop + phone): one chip per
      // element in cast order — emitted ones dimmed + ✓, the next one ringed, step/of while casting (per-chip marks
      // only when the cast is just this card: no ∀ / chain).
      const cost = card.element_cost || [];
      const own = inCast && state.casting.of === cost.length;
      const elemChips = cost.map((e, k) => {
        const el = elementById.get(e);
        const src = el?.iconPath ? assetUrl(el.iconPath) : '';
        const cls = own && k < state.casting.step ? ' done' : own && k === state.casting.step ? ' next' : '';
        return `<span class="mc${cls}" title="${escHtml(el?.name || e)}" style="--mc-tint:${el ? elementTint(el.colorHint) : '#9bb3d6'}">${src ? `<img src="${escHtml(src)}" alt="">` : escHtml(ELEM_GLYPH[e] || '?')}</span>`;
      }).join('') + (inCast ? `<b class="mc-step">${state.casting.step}/${state.casting.of}</b>` : '');
      const flags = cost.length || flagParts.length ? `<div class="fx-flags">${elemChips}${flagParts.map(t => `<span class="fx-flag">${escHtml(t)}</span>`).join('')}</div>` : '';
      const desc = card.text || '';
      setCardHtml(cardDiv, `<div class="nm">${dbl ? '∀ ' : ''}${state.withAura && effectQueued ? '◎ ' : ''}${attached ? '📎 ' : ''}✺ ${card.name}</div>${effectSourceBadge(card, { compact: true })}${flags}${desc ? `<div class="ds">${escHtml(abbreviate(desc, 110))}</div>` : ''}<div class="cd">${castInstant(card, dbl) ? 'instant' : len > 1 ? `${len} postures` : 'posture'} · ${tag}${prog}${sm}${picks}</div>`);
      const hints = [
        fxUi(card.effect_id).target_hint ? fxUi(card.effect_id).target_hint
          : card.tile_target ? 'Left-click a tile for its target (general_ux_range_cast_target).' : '',
        card.takes_attach ? 'Click a second effect card in hand — it rides on this cast (Traps Mastery: that card becomes the trap under the permanent; none clicked: the effect with the most elements; no other effect in hand: the cast fizzles).' : '',
        card.takes_link ? 'Click an ally stat in the unit list to link it.' : '',
        card.takes_elem ? (card.elem_choice ? 'Bonus tile token: click your Vitality pill (Vitality) or Matter pill (Earth)… or the engine takes the higher of the two stats.' : 'Pick the token element by clicking one of your stat pills… or let the engine choose.') : '',
        card.takes_possess ? 'Possess: open the archive (double-click the pile) and press 👁 on a creature you killed to play it — none picked: your strongest one. No creature in your archive: you get the Phylactery permanent.' : '',
      ].filter(Boolean).join('\n');
      if (twin) slot.title = `${card.text || card.name}\n\nYou hold two: pick both to cast them together (Rule 23 ∀)`;
      else if (canChain) slot.title = `${card.text || card.name}\n\nChains onto ${chainTail().name}: its ${elemGlyphs(card.element_cost.slice(0, 1))} is emitted once for both (Rule 22)`;
      else slot.title = (card.text || card.name) + (hints ? `\n\n${hints}` : '');
    } else if (skill) {
      const band = isTrance(card) ? 'P' : card.requires;
      slot.dataset.code = band;
      cardDiv.dataset.code = band;
      const needs = isTrance(card) ? 'any action' : ridesOnEmpty(card) ? `${ACTION_SHORT[card.requires]} / Empty` : (ACTION_SHORT[card.requires] || card.requires);
      // Rule text on the card itself (data/skills.json text, ≤70 chars); the
      // full sentence stays in the tooltip.
      const text = card.text || skillTextById.get(card.skill_id) || (isTrance(card) ? ACTION_HELP.BT.full : '');
      // Build the card as DOM so the icon canvas can live inside it — the
      // skill-card icon shows the real effect sprite (frame 0) when a skill's
      // resources.sprites.icon or .effect is mapped, otherwise the unicode
      // glyph. slot .ds carries the short rule; the full line stays in title.
      // Only remount (new icon canvas) when the card actually changed — this runs every frame.
      if (setCardHtml(cardDiv, `
        <div class="nm" title="${escHtml(card.name)}">✦ ${escHtml(card.name)}</div>${effectSourceBadge(card, { compact: true })}
        <div class="skill-slot-icon"></div>
        <div class="ds">${escHtml(abbreviate(text, 70))}</div>
        <div class="cd">needs ${escHtml(needs)}${card.is_permanent ? ' · perm' : ''}${isTrance(card) && skillQueued ? ' · ×2' : ''}</div>`, card.skill_id)) {
        const iconMount = cardDiv.querySelector('.skill-slot-icon');
        if (iconMount) iconMount.appendChild(makeSkillIcon(card.skill_id, { size: 28, title: card.name, srcMark: false }));   // the slot has the full badge
      }
      slot.title = text || card.name;
    } else if (card && (card.kind === 'creature' || card.kind === 'class')) {
      delete slot.dataset.code; delete cardDiv.dataset.code;
      const cre = card.kind === 'creature';
      setCardHtml(cardDiv, `<div class="nm">${cre ? '🐾' : '⚜'} ${escHtml(card.name || card.creature_id || card.class_id || 'card')}</div><div class="ds">${cre ? `creature · Σ${card.stat_sum ?? '?'}` : 'class card'} — no action: archive it again (archive pile, then this card)</div><div class="cd">${card.card_id.slice(-5)}</div>`);
      slot.title = `${card.name}: a ${cre ? 'creature' : 'class'} card plays no action from the hand. Click the archive pile, then this card — it goes back to the archive at this resolution${cre ? ', where Possess and Summoning can use it' : ''}.`;
    } else if (card) {
      const code = card.code;
      slot.dataset.code = code;
      cardDiv.dataset.code = code;
      const short = ACTION_SHORT[code] || card.action_name || code;
      const n = state.queued[0] === i ? state.queuedSkills.length : 0;
      const help = ACTION_HELP[code];
      // phase E: the charged item of this card's category — its picture and charges left (nothing when uncharged)
      const chg = state.charges?.[CHARGE_CAT[code]];
      const chgHtml = chg && (chg.n > 0 || chg.broken) ? `<div class="chg${chg.broken ? ' broken' : ''}" title="${escHtml(`${chg.name}: ${chg.text} — ${chg.drawback}`)}">${chg.pic ? `<img src="${assetUrl(chg.pic)}" alt="">` : ''}<span>${chg.broken ? '✕' : chg.n}</span></div><div class="chg-nm${chg.broken ? ' broken' : ''}">⚒ ${escHtml(chg.name || '')}</div>` : '';
      const ban = state.banned?.[code];   // 2026-11-30: forbidden by a charged item this action (peer chargesBannedNow)
      setCardHtml(cardDiv, `${chgHtml}<div class="nm">${escHtml(short)}</div>${ban ? `<div class="ban">⛔ ${escHtml(ban)}</div>` : `<div class="ds">${escHtml(help?.card || '')}</div>`}<div class="cd">${isExtra ? '2nd · ' : ''}${card.card_id.slice(-5)}${n ? ` +${n}✦` : ''}</div>`);
      slot.title = (ban ? `⛔ Not this action — ${ban}

` : '') + (help?.full || '') + (chg && (chg.n > 0 || chg.broken) ? `

⚒ ${chg.name} (${chg.broken ? 'broken' : `${chg.n}/${chg.max} charges`}): ${chg.text}
Drawback: ${chg.drawback}` : '');
    } else {
      delete slot.dataset.code;
      delete cardDiv.dataset.code;
      setCardHtml(cardDiv, `<div class="nm" style="opacity:.4">—</div>`);
      slot.title = '';
    }
    slot.classList.toggle('skill', skill);
    slot.classList.toggle('effect', effect);
    slot.classList.toggle('disabled', (skill && !skillUsable(card)) || castLocksOut(card) || (effect && effectLockedOut(card, i)) || inBonusPlan(card));
    slot.classList.toggle('haste-held', inBonusPlan(card));
    slot.classList.toggle('banned', !!card && card.kind === 'action' && !!state.banned?.[card.code]);
    slot.classList.toggle('queued', !skill && !effect && state.queued[0] === i);
    slot.classList.toggle('queued-extra', isExtra);
    slot.classList.toggle('queued-skill', skillQueued || effectQueued);
    // The effect being cast glows (and keeps glowing on the next action, when it is re-picked).
    slot.classList.toggle('casting', effect && (effectQueued || (!state.castBroken && !!state.casting?.card_ids?.includes(card.card_id))));
    slot.classList.toggle('break-armed', !!card && state.ui.castBreak?.key === i && performance.now() - state.ui.castBreak.at < 1500);
    slot.classList.toggle('discard', !!card && state.willDiscard.has(card.card_id));
    slot.classList.toggle('archive', !!card && state.willArchive.has(card.card_id));
    slot.classList.toggle('locked', state.locked && (state.queued[0] === i || skillQueued || effectQueued || isExtra));
  });
  moveTitlesToData(document.getElementById('slots'));

  // Deck + discard pile counts, straight from the peer's latest hand broadcast.
  const dc = document.getElementById('deck-count');
  const xc = document.getElementById('discard-count');
  if (dc) {
    const n = state.deckCount ?? 0;
    dc.textContent = String(n);
    dc.parentElement.classList.toggle('empty', n === 0);
  }
  if (xc) {
    const n = state.discardCount ?? 0;
    xc.textContent = String(n);
    xc.parentElement.classList.toggle('empty', n === 0);
  }
  const ac = document.getElementById('archive-count');
  if (ac) {
    const n = state.archive.length;
    ac.textContent = String(n);
    ac.parentElement.classList.toggle('empty', n === 0);
    ac.parentElement.classList.toggle('armed', state.archiveMode);
    // Deck floor marker: the sim refuses to archive more hand cards once the
    // circulating deck equals state.deckMin, so flag the pile visually.
    const atFloor = state.circulating <= state.deckMin;
    ac.parentElement.classList.toggle('at-min', atFloor);
    const limitNote = atFloor ? ` · ⚠ deck ${state.deckMin}-card floor reached, cannot archive more` : '';
    ac.parentElement.title = `Archive: ${n} card${n === 1 ? '' : 's'} · deck ${state.circulating}/${state.deckMin} min${limitNote} — click, then a hand card: it is archived at this resolution instead of discarded · double-click opens the archive`;
  }
  if (!document.getElementById('archive-popup')?.hidden) renderArchivePopup();
}

// Possess (user ruling 2026-11-17): which archived creature the queued Possess plays (peer: possessArchivePick).
function possessPickLine() {
  const cs = state.archive.filter(c => c.kind === 'creature');
  if (!cs.length) return ' · 💀 no creature archived → Phylactery';
  const pick = cs.find(c => c.card_id === state.possessPick) || [...cs].sort((a, b) => (b.stat_sum || 0) - (a.stat_sum || 0) || String(a.name).localeCompare(String(b.name)) || String(a.card_id).localeCompare(String(b.card_id)))[0];
  return ` · 👁 ${pick.name}${state.possessPick ? '' : ' (strongest — pick in the archive)'}`;
}
// The archive popup: every archived card; a click puts it back onto the discard pile.
function renderArchivePopup() {
  renderStashSection();   // the read-only Dragon stash list under the archive (2026-12-21)
  const list = document.getElementById('ap-list');
  const sub = document.getElementById('ap-sub');
  if (!list) return;
  if (sub) sub.textContent = `${state.archive.length} archived · ${state.circulating} circulating (min ${state.deckMin})`;
  // Rebuilt only when what it shows changed (2026-11-28): every pile update used to rewrite it — several times a
  // second — so the cards flickered and a click whose mouse-down and mouse-up straddled a rewrite was lost.
  const sig = JSON.stringify([state.archive.map(c => [c.card_id, c.killed, c.stat_sum]), state.possessPick]);
  if (list.dataset.sig === sig && list.childElementCount) return;
  list.dataset.sig = sig;
  if (!state.archive.length) { list.innerHTML = '<div class="empty">nothing archived yet — click the pile, then a hand card</div>'; return; }
  list.innerHTML = state.archive.map(c => {
    const creature = c.kind === 'creature', klass = c.kind === 'class';
    const nm = creature ? `🐾 ${c.name}` : klass ? `⚜ ${c.name}` : isEffect(c) ? `✺ ${c.name}` : isSkill(c) ? `✦ ${c.name}` : (ACTION_SHORT[c.code] || c.action_name || c.name || c.code);
    const cd = creature ? `creature · Σ${c.stat_sum ?? ''}${c.killed ? ' · killed by you' : ''} · <button class="possess-pick${state.possessPick === c.card_id ? ' active' : ''}" data-pick="${c.card_id}" title="Possess plays this creature (click again to clear)">👁 ${state.possessPick === c.card_id ? 'picked' : 'possess'}</button>` : klass ? `class · ${c.text || ''} · stats: ${classStatsLine(c.class_id)}` : isEffect(c) ? elemGlyphs(c.element_cost) : isSkill(c) ? `needs ${isTrance(c) ? 'any' : ACTION_SHORT[c.requires] || c.requires}` : c.card_id.slice(-5);
    return `<div class="ac${creature ? ' creature' : ''}${klass ? ' creature klass' : ''}" data-id="${c.card_id}" title="${(c.text || c.name || '').replace(/"/g, '&quot;')}"><div class="nm">${nm}</div>${isEffect(c) || isSkill(c) || klass ? effectSourceBadge(klass ? (c.source ? c : c.class_id) : c) : ''}<div class="cd">${cd}</div></div>`;   // CH: a class card's badge
  }).join('');
  // Any archived card may go back to the discard pile — including creatures
  // and class cards (user override of the "creatures stay for Summoning"
  // default). The peer accepts the id regardless of kind now.
  list.querySelectorAll('.possess-pick').forEach(b => b.addEventListener('click', (ev) => { ev.stopPropagation(); send({ kind: 'possess_pick', card_id: b.dataset.pick }); uilog('possess_pick', { detail: b.dataset.pick }); }));
  // A creature asks for a second click (2026-11-28: one stray click sent the creature Possess was to play to the
  // discard pile, and Possess landed as the Phylactery).
  list.querySelectorAll('.ac').forEach(d => d.addEventListener('click', () => {
    const c = state.archive.find(x => x.card_id === d.dataset.id);
    if (c?.kind === 'creature' && renderArchivePopup.armed !== c.card_id) {
      renderArchivePopup.armed = c.card_id; setTimeout(() => { if (renderArchivePopup.armed === c.card_id) renderArchivePopup.armed = null; }, 4000);
      logUI(`${c.name}: click again to put it onto your discard pile — it leaves the archive, so Possess / Summoning cannot use it then`, 'phase');
      return;
    }
    renderArchivePopup.armed = null;
    send({ kind: 'unarchive', card_id: d.dataset.id }); uilog('unarchive', { detail: d.dataset.id });
  }));
}
// Combo marker (user ruling 2026-11-05): renders the 3 slot pips in the
// deck-bar aside#combo-marker. Shows my character's `combo` sequence and
// highlights slots done (combo_slot) when `combo_active`. Hidden when the
// character has no combo published. Called from hand/peers WS handlers and
// after a C-key arm/disarm.
// Combo helpers (user ruling 2026-11-10). While armed, the current slot's
// action is the only action that can be queued: A/B are strict, an M/P slot
// also takes the Empty card (EM/EP). Skills, instants and effects stay free as
// long as they ride on that action. Anything else tilts the marker; the way
// out is to toggle the combo off.
function comboSeq() {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  return { me, seq: String(me?.combo_seq_csv || '').split(',').filter(Boolean) };
}
function comboNeed() {
  const { me, seq } = comboSeq();
  if (!me?.combo_active || !seq.length) return null;
  const need = String(seq[me.combo_slot | 0] || '').toUpperCase();
  if (!need) return null;
  const soft = need === 'M' || need === 'P';
  return { need, codes: need === 'M' ? ['M', 'EM', 'EP'] : need === 'P' ? ['P', 'EM', 'EP'] : [need], soft };
}
// Would queuing `key` (hand index or 'EMPTY') satisfy the armed combo's slot?
function comboAccepts(key) {
  const c = comboNeed();
  if (!c) return true;
  if (key === 'EMPTY') return c.soft;
  const card = typeof key === 'number' ? state.hand[key] : null;
  return !!card && isAction(card) && c.codes.includes(card.code);
}
function comboTilt(why) {
  const el = document.getElementById('combo-marker');
  if (el) { el.classList.remove('tilt'); void el.offsetWidth; el.classList.add('tilt'); setTimeout(() => el.classList.remove('tilt'), 500); }
  if (why) logUI(why, 'phase');
}
// True (and tilts) when the armed combo forbids queuing `key` as the action.
function comboBlocks(key) {
  if (state.phase !== 'planning' || comboAccepts(key)) return false;
  comboTilt(`combo ${comboSeq().seq.join('')}: this action must be ${comboNeed().need} — tap the combo to turn it off first`);
  return true;
}
// Can the combo be started right now? Every strict slot (A/B) needs its card
// in hand (user ruling 2026-11-05: PAB with only B in hand is a non-starter),
// and it starts on a fresh action: planning, not committed, no cast running.
function comboStartBlocker() {
  const { me, seq } = comboSeq();
  if (!seq.length) return 'no combo';
  if (me?.combo_active) return null;
  if (state.phase !== 'planning' || state.locked) return 'a combo starts in the planning phase, before you commit';
  if (state.casting) return `finish casting ${state.casting.name || 'the effect'} first`;
  if (state.lostActions > 0) return 'you are sitting this action out';
  const missing = [...new Set(seq.filter(code => (code === 'A' || code === 'B') && !state.hand.some(c => c?.code === code && c.kind === 'action')))];
  return missing.length ? `hand lacks ${missing.join(', ')} for ${seq.join(' → ')}` : null;
}
function toggleCombo() {
  const { me, seq } = comboSeq();
  if (!seq.length) return false;
  const want = !me?.combo_active;
  if (want) {
    const why = comboStartBlocker();
    if (why) { comboTilt(`combo blocked: ${why}`); return true; }
  }
  send({ kind: 'combo', active: want });
  if (me) me.combo_active = want ? 1 : 0;   // optimistic — the next snapshot confirms
  if (me) me.combo_slot = 0;
  logUI(want ? `combo armed: ${seq.join(' → ')}` : 'combo disarmed', 'phase');
  if (want) {
    // The combo's first action replaces whatever was picked; skills / effects
    // that don't ride on it drop out (sendQueue prunes). No auto-walk while armed.
    state.queued = []; state.queuedExtra = null;
    state.queuedSkills = state.queuedSkills.filter(i => !isTrance(state.hand[i]));
    state.ui.pathPlan = null; state.ui.destinationTile = null;
    comboAutoSelect();
  }
  renderComboMarker();
  renderDeck();
  return true;
}

function renderComboMarker() {
  const el = document.getElementById('combo-marker');
  if (!el) return;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const seq = String(me?.combo_seq_csv || '').split(',').filter(Boolean);
  if (!seq.length) { el.hidden = true; return; }
  el.hidden = false;
  const active = !!me?.combo_active;
  const slot = Math.max(0, Math.min(seq.length, me?.combo_slot | 0));
  el.classList.toggle('armed', active);
  // Lit and clickable when it could start right now.
  el.classList.toggle('possible', !active && !comboStartBlocker());
  const label = el.querySelector('#cm-label');
  if (label) label.textContent = seq.join('');
  el.querySelectorAll('.cm-slot').forEach((pip, i) => {
    pip.classList.toggle('done', active && i < slot);
    pip.classList.toggle('pending', active && i === slot);
    const span = pip.querySelector('.cm-code');
    if (span) span.textContent = seq[i] || '';
  });
}

// Auto-select the hand card for the current combo slot. Returns true if it
// queued a card. Soft slots (user ruling 2026-11-05): EM/EP are the two faces
// of Empty and substitute for M or P; M and P never substitute for each
// other; A and B are strict. Idempotent: a queued action that already fits
// the slot stays (with its skills). Anything else is replaced — the planning
// auto-pick, or last action's combo card when the snapshot advancing
// combo_slot lands after planning began. A manual misfit can't exist
// (comboBlocks refuses it).
function comboAutoSelect() {
  if (state.phase !== 'planning' || state.locked) return false;
  const c = comboNeed();
  if (!c) return false;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const slot = me.combo_slot | 0, need = c.need;
  if (state.queued.length && comboAccepts(state.queued[0])) return false;
  const pick = (key) => {
    state.queued = [key]; state.queuedExtra = null;
    state.queuedIsAuto = false;   // a real pick: an M slot's tap-to-walk routes through it
    sendQueue(); renderDeck();
    return true;
  };
  let castHeld = false;
  for (const code of c.codes) {
    const i = state.hand.findIndex(x => x?.code === code && x.kind === 'action' && !state.willDiscard.has(x.card_id));
    if (i < 0) continue;
    if (castLocksOut(state.hand[i])) { castHeld = true; continue; }   // a running cast holds me on Posture
    return pick(i);
  }
  // Soft slot: fall through to the Empty slot (plays as EP; the resolver
  // reads it as EP, which both the M- and P-slot matcher accept).
  if (c.soft) return pick('EMPTY');
  // Strict slot (A/B) with no card in hand — combo fails and disarms, so the
  // marker goes dark instead of wasting the player's next action chasing a
  // reset. User ruling 2026-11-05: A/B must be in hand when they come up.
  send({ kind: 'combo', active: false });
  me.combo_active = 0; me.combo_slot = 0;
  logUI(castHeld ? `combo failed: the cast in progress allows only Posture, not ${need} (slot ${slot + 1})` : `combo failed: no ${need} in hand for slot ${slot + 1}`, 'phase');
  renderComboMarker();
  return false;
}

function openArchive(open) {
  const el = document.getElementById('archive-popup');
  if (!el) return;
  el.hidden = !open;
  if (open) { state.archiveMode = false; renderArchivePopup(); }
  renderDeck();
}
// Peek popup (Vision, Super Sense): what was seen, in the archive popup's clothes. Click anywhere / Esc closes.
function showPeek(text, cards = null) {
  let el = document.getElementById('peek-popup');
  if (!el) {
    el = document.createElement('div');
    el.id = 'peek-popup';
    el.style.cssText = 'position:fixed;inset:0;z-index:60;background:#0008;display:flex;align-items:center;justify-content:center;';
    el.addEventListener('click', () => { el.hidden = true; });
    document.body.appendChild(el);
  }
  const cardsHtml = cards ? `<div style="display:flex;flex-wrap:wrap;gap:8px;padding:0 14px 12px">${cards.map(c => `<div style="width:96px;min-height:50px;padding:8px 6px;border-radius:6px;border:1px solid #26303f;background:linear-gradient(180deg,#1a2230,#10151e);color:#d2dae7;font-size:11px;text-align:center">${escHtml(c.name)}<div style="margin-top:4px;font-size:9px;color:#8aa0bf">${c.kind === 'effect' ? '✺ ' : c.kind === 'skill' ? '✦ ' : ''}${escHtml(c.kind || '')}${c.code ? ` · ${escHtml(c.code)}` : ''}</div>${c.kind === 'effect' || c.kind === 'skill' ? effectSourceBadge(c, { compact: true }) : ''}${Array.isArray(c.element_cost) && c.element_cost.length ? `<div style="margin-top:3px;font-size:11px">${elemGlyphs(c.element_cost)}</div>` : ''}</div>`).join('')}</div>` : '';
  el.innerHTML = `<div style="background:#0f131b;border:1px solid #2f3f55;border-radius:8px;width:min(560px,92vw);max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 50px -10px #000c;color:#e8ecf1">
    <header style="display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #1a2130;font-weight:600"><span>👁 Peek</span><span style="flex:1"></span><button style="background:transparent;border:1px solid #2f3f55;color:#c8d4e3;border-radius:4px;cursor:pointer;padding:2px 7px">✕</button></header>
    <div style="padding:12px 14px;font-size:12px;line-height:1.5">${text}</div>${cardsHtml}</div>`;
  el.hidden = false;
  logUI(`👁 ${text}`, 'phase');
}
let archiveClickTimer = null;
function wireArchive() {
  const pile = document.querySelector('#archive-pile .pile.archive');
  if (!pile) return;
  // A double-click also fires two clicks: hold the single-click for a beat.
  pile.addEventListener('click', () => {
    if (archiveClickTimer) { clearTimeout(archiveClickTimer); archiveClickTimer = null; return; }
    archiveClickTimer = setTimeout(() => {
      archiveClickTimer = null;
      if (state.locked) return;
      state.archiveMode = !state.archiveMode;
      uilog('archive', { detail: state.archiveMode ? 'arm' : 'disarm' });
      logUI(state.archiveMode ? 'archive: pick a hand card — it goes to the archive at this resolution (click a marked card to unmark it)' : 'archive pick cancelled', 'phase');
      renderDeck();
    }, 230);
  });
  pile.addEventListener('dblclick', () => { if (archiveClickTimer) { clearTimeout(archiveClickTimer); archiveClickTimer = null; } openArchive(true); });
  document.getElementById('ap-close')?.addEventListener('click', () => openArchive(false));
  document.getElementById('archive-popup')?.addEventListener('click', (e) => { if (e.target.id === 'archive-popup') openArchive(false); });
  // Bulk unarchive — click once, loop locally. Peer processes each one on its
  // own; no server-side batch needed.
  document.getElementById('ap-all')?.addEventListener('click', () => {
    if (!state.archive || !state.archive.length) return;
    for (const c of state.archive.slice()) send({ kind: 'unarchive', card_id: c.card_id });
    uilog('unarchive-all', { detail: `${state.archive.length} cards` });
    logUI(`archive: ${state.archive.length} card(s) → discard`, 'phase');
  });
}

// A finger scrolls a box itself (user 2026-12-21: "I should be able to scroll down the NPC description and building
// description" — in the phone's web view the drag reached the map instead): a vertical drag inside `el` moves its
// scrollTop; a short touch stays a tap.
function touchScroll(el) {
  if (!el || el._touchScroll) return;
  el._touchScroll = true;
  let t = null;
  el.addEventListener('touchstart', (ev) => { if (ev.touches.length === 1) t = { x: ev.touches[0].clientX, y: ev.touches[0].clientY, top: el.scrollTop, left: el.scrollLeft, moved: false }; }, { passive: true });
  el.addEventListener('touchmove', (ev) => {   // both ways: the compass table of the Quests / Agenda / Guide popup is wider than a phone
    if (!t || ev.touches.length !== 1 || (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)) return;
    const dx = ev.touches[0].clientX - t.x, dy = ev.touches[0].clientY - t.y;
    if (!t.moved && Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
    t.moved = true;
    el.scrollTop = t.top - dy; el.scrollLeft = t.left - dx;
    ev.preventDefault(); ev.stopPropagation();
  }, { passive: false });
  el.addEventListener('touchend', () => { t = null; }, { passive: true });
}
// Card text → structured, coloured HTML (user 2026-12-21: "beautify the building text — colourise it and make it better
// structured"). Blank-line blocks become sections (the first one the lead), a line's "Title: …" / "Title — …" its bold
// head, bullet lines a list, "a · b · c" lines chips; percentages, turns, hexes, HP and the words of standing get colours.
// (No \p{} regex: the phone's engine — explicit ranges only.)
function descHtml(text) {
  const tint = (s) => escHtml(s)
    .replace(/(^|[^\w#&])([+−-]?\d+(?:\.\d+)?%)/g, (m, a, n) => `${a}<b class="d-pct${/^[−-]/.test(n) ? ' neg' : /^\+/.test(n) ? ' pos' : ''}">${n}</b>`)
    .replace(/\b(\d+ (?:turns?|rounds?|actions?)|turn \d+)\b/g, '<b class="d-time">$1</b>')
    .replace(/\b(\d+ hex(?:es)?)\b/g, '<b class="d-dist">$1</b>')
    .replace(/\b(\d+(?:\/\d+)? (?:HP|hp))\b/g, '<b class="d-hp">$1</b>')
    .replace(/\b(WAR|hostile|Broken|broken|Ruins|stranger)\b/g, '<span class="d-bad">$1</span>')
    .replace(/\b(ally|welcome|Master|joins you|done)\b/g, '<span class="d-good">$1</span>');
  const EMOJI = /^(?:[←-⯿☀-➿]|[\ud83c-\ud83e][\udc00-\udfff])/;
  const line = (l, lead) => {
    const s = l.trim();
    if (lead) return s ? `<div class="d-line">${tint(s)}</div>` : '';
    if (!s) return '';
    if (/^[•✓⚔·-]\s/.test(s)) return `<li class="${s[0] === '✓' ? 'done' : s[0] === '⚔' ? 'war' : ''}">${tint(s.replace(/^[•·-]\s/, ''))}</li>`;
    if ((s.match(/ · /g) || []).length >= 2) return `<div class="d-chips">${s.split(' · ').map(c => `<span class="d-chip">${tint(c)}</span>`).join('')}</div>`;
    const m = /^([^.:—\n]{2,44}?)(:|\s—\s)\s*(.*)$/.exec(s);
    const em = EMOJI.test(s) ? ' em' : '';
    if (m && !/^\d/.test(m[1])) return `<div class="d-line${em}"><span class="d-head">${tint(m[1])}${m[2] === ':' ? ':' : ''}</span>${m[2] === ':' ? '' : ' —'} ${tint(m[3])}</div>`;
    return `<div class="d-line${em}">${tint(s)}</div>`;
  };
  const wrapLists = (html) => html.replace(/(<li[\s\S]*?<\/li>)(?!\s*<li)/g, '$1</ul>').replace(/(^|<\/div>|<\/ul>)(<li)/g, '$1<ul class="d-list">$2');
  return String(text || '').split(/\n{2,}/).map(b => b.trim()).filter(Boolean)
    .map((b, i) => `<section class="d-sec${i === 0 ? ' lead' : ''}">${wrapLists(b.split('\n').map(l => line(l, i === 0)).join(''))}</section>`).join('');
}

// Quests · Agenda · Guide (user 2026-12-21): three piles by the archive, each with its count and an archive-like popup
// of boxes — the quests I took (who gives it and the guild, how far), my promises (who, the guild, how far, when they
// expire), and the guide: villages, outposts and Lairs / Dens / Hives around me with what is known of them.
// The boxes lie like a map (user 2026-12-21): north up, south down, west left, east right, me in the middle, the
// farthest on the table's edges. 2026-12-22: Guide → "Map"; all three draw as a map (mapLayout: marks by direction and
// distance, styled by how near they are), a mark's box opens under it; 📌 pins are numbered — a route (pinOrder), the
// labels on top (the guide pills) follow it; a kind with nothing pinned shows its closest one there.
const LOG_GUIDE_VILLAGES = 150, LOG_GUIDE_DENS = 60;
let logPopupKind = null, logPopupSig = '', guideMemo = { at: 0, key: '', list: [] };
const meHere = () => { const me = state.entities.find(p => p.peer_id === state.myPeerId); return me && Number.isInteger(me.tile_q) ? { q: me.tile_q, r: me.tile_r } : null; };
const whereWords = (here, t) => { if (!here || !t || !Number.isInteger(t.q)) return ''; const d = Math.round(hexDistanceQR(here, t)); return d <= 2 ? 'here' : `${d} hexes ${compass(here, t)}`; };
// the same, short, for a map mark: "38 NE"
const whereShort = (here, t) => { if (!here || !t || !Number.isInteger(t.q)) return ''; const d = Math.round(hexDistanceQR(here, t)); return d <= 2 ? 'here' : `${d} ${compass(here, t).split('-').map(w => w[0].toUpperCase()).join('')}`; };
const logQuests = () => (state.questLog || []).filter(x => x.kind !== 'agenda');
const logAgendas = () => (state.questLog || []).filter(x => x.kind === 'agenda');
// tracked boxes, per map seed (localStorage): 'q:<quest log id>' (quests, promises, Vision) · 'g:<place id>' (guide)
const trackKey = () => `chaosd6.tracked.${state.map?.seed || ''}`;
let trackedMemo = { key: '', set: new Set() };
function trackedSet() {
  const k = trackKey();
  if (trackedMemo.key !== k) { let a = []; try { a = JSON.parse(localStorage.getItem(k) || '[]'); } catch {} trackedMemo = { key: k, set: new Set(Array.isArray(a) ? a : []) }; }
  return trackedMemo.set;
}
function toggleTracked(key) {
  const s = trackedSet();
  if (s.has(key)) s.delete(key); else s.add(key);
  try { localStorage.setItem(trackKey(), JSON.stringify([...s].slice(-60))); } catch {}
  guideSig = ''; logPopupSig = ''; pinMemo.at = 0;
  updateGuidePills();
  renderLogPopup();
}
// The Bard's places (user 2026-12-23: "if you pick one it is pinned on the Map — the map remembers to show this place if
// unpinned"): localStorage chaosd6.hints.<seed> [{ kind, id, name, where, q, r, by }], a Map mark each ('g:hint:…').
const hintKey = () => `chaosd6.hints.${state.map?.seed || ''}`;
function hintsList() { try { const a = JSON.parse(localStorage.getItem(hintKey()) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
function addHint(h) {
  const id = `hint:${h.kind}:${h.id}`, list = hintsList().filter(x => `hint:${x.kind}:${x.id}` !== id);
  list.push({ kind: h.kind, id: h.id, name: h.name, where: h.where, q: h.q, r: h.r, by: h.by || '' });
  try { localStorage.setItem(hintKey(), JSON.stringify(list.slice(-40))); } catch {}
  guideMemo.at = 0; guideMemo.key = '';
  guideList(true);
  if (!trackedSet().has(`g:${id}`)) toggleTracked(`g:${id}`);
  logUI(`📚 on your Map: ${h.name} — ${h.where}`, 'phase');
}
function guideList(force = false) {
  const here = meHere(), seed = state.map?.seed;
  if (!here || !seed || !villageCatalog()) return [];
  const key = `${seed}|${here.q},${here.r}`;
  if (!force && (guideMemo.key === key || Date.now() - guideMemo.at < 10_000) && guideMemo.list.length) return guideMemo.list;
  const edits = allWorldEdits(), out = [];
  for (const v of villagesNear(seed, here.q, here.r, LOG_GUIDE_VILLAGES).slice(0, 16)) {
    const outpost = /Outpost$/.test(v.team || '') || villageTemplate(v)?.size === 'outpost';
    out.push({ kind: outpost ? 'outpost' : 'village', id: v.id, name: v.team, race: v.race_name, q: v.q, r: v.r, dist: v.dist, rep: villageRepOf(v, state.myPeerId), rp: v.reputation || {}, v });
  }
  let dens = [];
  try { dens = densNear(seed, here.q, here.r, LOG_GUIDE_DENS, { budgetMs: 40 }); } catch {}
  for (const d of dens.slice(0, 16)) {
    let st = null; try { st = denState(seed, d, edits); } catch {}
    const kind = /hive/i.test(d.source || '') ? 'hive' : /\bden\b|burrow|warren/i.test(d.source || '') ? 'den' : 'lair';
    out.push({ kind, id: d.id || `den:${d.q},${d.r}`, name: d.source || 'a den', q: d.q, r: d.r, dist: d.dist, st });
  }
  for (const h of hintsList()) if (Number.isInteger(h.q)) out.push({ kind: 'hint', id: `hint:${h.kind}:${h.id}`, name: h.name, q: h.q, r: h.r, dist: hexDistanceQR(here, h), hint: h });
  guideMemo = { at: Date.now(), key, list: out };
  return out;
}
// The entries of one kind: { key, to (walk target) | null, at (place) | null, dist, cls, html (popup box), pill (top label) }
function logEntries(kind) {
  const here = meHere(), turn = state.turn ?? 0;
  const placeOf = (x) => (Number.isInteger(x.q) && Number.isInteger(x.r) ? { q: x.q, r: x.r } : Number.isInteger(x.vq) ? { q: x.vq, r: x.vr } : null);
  const distOf = (p) => (here && p ? hexDistanceQR(here, p) : Infinity);
  const short = (t) => String(t || '').replace(/ (Village|Outpost)$/, '');
  if (kind === 'quests') return logQuests().map(x => {
    const at = placeOf(x), home = Number.isInteger(x.vq) ? { q: x.vq, r: x.vr } : null, vision = x.kind === 'effect';
    const to = at && { ...at, team: x.goal || x.where || x.team || x.name, race_name: vision ? 'Vision' : x.race || '' };
    const pillText = vision ? `🔮 Vision: ${x.name}${here && at ? ` — ${whereWords(here, at)}` : ''}`
      : `📜 ${x.team ? `${short(x.team)}${x.race ? ` (${x.race})` : ''} ` : ''}quest: ${x.ready ? `done — walk into the giver's village: handed in by itself` : `Bring me ${x.need}`}${here && at ? ` — ${x.goal && !x.ready ? `${x.goal}: ` : ''}${whereWords(here, at)}` : ''}`;
    return { key: `q:${x.id}`, at, to, dist: distOf(at), cls: `quest${x.ready ? ' ready' : ''}${vision ? ' vision' : ''}`, abandon: vision ? null : x.id,
      mk: { icon: vision ? '🔮' : x.ready ? '✅' : '📜', label: short(x.goal && !x.ready ? x.goal : x.team || x.name), d: whereShort(here, at), title: `${x.name}${x.giver ? ` — ${x.giver}` : ''}` },
      pill: { cls: `quest${x.ready ? ' ready' : ''}`, text: pillText, title: `${x.name}${x.giver ? ` — asked by ${x.giver}` : ''}${x.guild ? ` (${x.guild})` : ''}${at ? ' — click: walk there' : ''}` },
      html: `<div class="lb-name">${vision ? '🔮' : x.ready ? '✅' : '📜'} ${escHtml(x.name)}</div>
        <div class="lb-need">${vision ? `lies in the ${escHtml(x.where || 'building')}` : x.ready ? `✅ done (${escHtml(x.need)}) — walk into ${escHtml(x.team || 'the giver\'s village')}: it is handed in by itself, no talk needed` : escHtml(x.need)}</div>
        <div class="lb-who">${escHtml(x.giver || 'someone')}${x.team ? ` · ${escHtml(x.team)}` : ''}${x.guild ? `<span class="lb-guild">🏛 ${escHtml(x.guild)}</span>` : ''}</div>
        ${x.reward ? `<div class="lb-need">🎁 your reward: ${escHtml(x.reward)}</div>` : ''}
        ${x.hint && !x.ready ? `<div class="lb-need dim">💡 ${escHtml(x.hint)}</div>` : ''}
        <div class="lb-meta">${at ? `<span class="lb-dist">🧭 ${escHtml(x.goal && !x.ready ? `${x.goal}: ` : '')}${escHtml(whereWords(here, at))}</span>` : '<span class="lb-dist">no place — find what it asks</span>'}${home && at && (home.q !== at.q || home.r !== at.r) ? `<span class="lb-dist dim">giver ${escHtml(whereWords(here, home))}</span>` : ''}</div>` };
  });
  if (kind === 'agenda') return logAgendas().map(x => {
    const at = placeOf(x), left = Number.isInteger(x.until) ? x.until - turn : null, home = Number.isInteger(x.vq) ? { q: x.vq, r: x.vr } : null;
    const to = at && { ...at, team: x.goal || x.team || x.name, race_name: x.race || '' };
    const ic = x.task === 'raid' ? '⚔' : x.task === 'find' ? '📚' : '🤝';   // 2026-12-25: task agendas (peer taskLogForUI)
    return { key: `q:${x.id}`, at, to, dist: distOf(at), cls: `agenda${left != null && left <= 30 ? ' urgent' : left != null && left <= 100 ? ' soon' : ''}`,
      mk: { icon: ic, label: String(x.giver || short(x.team) || x.name).split(',')[0], d: `${whereShort(here, at)}${left != null ? ` · ⏳${Math.max(0, left)}` : ''}`, title: `${x.name} — ${x.giver || 'a villager'}` },
      pill: { cls: 'quest', text: `${ic} ${x.giver || 'A villager'}${x.team ? ` (${short(x.team)})` : ''}: ${x.need}${here && at ? ` — ${x.goal ? `${x.goal}: ` : ''}${whereWords(here, at)}` : ''}${left != null ? ` · ⏳ ${Math.max(0, left)} rounds left` : ''}`, title: `${x.name} — the ${x.guild || 'guild'}${left != null ? ` — ${Math.max(0, left)} rounds left` : ''}${at ? ' — click: walk there' : ''}` },
      html: `<div class="lb-name">${ic} ${escHtml(x.name)}</div>
        <div class="lb-need">${escHtml(x.need)} <span class="dim">— ${x.task === 'raid' ? 'gone when the raid ends' : x.task === 'find' ? 'done the moment you hold it; no one thinks less of you if it runs out' : 'kept by itself the moment it is done, wherever you are'}</span></div>
        <div class="lb-who">${escHtml(x.giver || 'a villager')}${x.team ? ` · ${escHtml(x.team)}` : ''}${x.guild ? `<span class="lb-guild">🏛 ${escHtml(x.guild)}</span>` : ''}</div>
        <div class="lb-meta">${at ? `<span class="lb-dist">🧭 ${escHtml(x.goal ? `${x.goal}: ` : '')}${escHtml(whereWords(here, at))}</span>` : ''}${home && (!at || home.q !== at.q || home.r !== at.r) ? `<span class="lb-dist dim">giver ${escHtml(whereWords(here, home))}</span>` : ''}
        ${left != null ? `<span class="lb-exp">⏳ ${left > 0 ? `${left} round${left === 1 ? '' : 's'} left` : 'expires now'} · turn ${x.until}</span>` : ''}</div>` };
  });
  const icon = { village: '🏘', outpost: '🛖', lair: '🐉', den: '🐺', hive: '🐝', hint: '📚' };
  return guideList().map(x => {
    let info = '';
    if (x.hint) info = `<div class="lb-who">${escHtml(x.hint.where || '')}</div>${x.hint.by ? `<div class="lb-meta dim">told by ${escHtml(x.hint.by)}</div>` : ''}`;
    else if (x.v) {
      const rp = x.rp, standing = x.rep < (rp.hostile ?? 30) ? 'hostile' : x.rep >= (rp.ally_all ?? 90) ? 'ally' : x.rep >= (rp.enter ?? 60) ? 'welcome' : 'stranger';
      const gs = state.villageGuilds?.[x.id] || [];
      const stash = (state.dragonStash || []).find(s => s.v === x.id);
      info = `<div class="lb-who">${escHtml(x.race || '')}${x.dist <= (x.v.clear_radius ?? 9) ? ' · <b class="d-good">you are here</b>' : visitedVillages().has(x.id) ? ' · visited' : ''}</div>
        <div class="lb-meta"><span class="lb-rep ${standing}">${x.rep}% · ${standing}</span>${gs.length ? `<span class="lb-guild">🏛 ${gs.map(y => escHtml(y.name)).join(', ')}</span>` : ''}${stash ? `<span class="lb-stash">🐉 ${stash.cards.reduce((n, c) => n + c.n, 0)} in your stash</span>` : ''}</div>`;
    } else {
      const st = x.st, gn = st?.guardians?.length || 0, fallen = st?.fallen?.size || 0;
      info = `<div class="lb-who">${st?.broken ? `<span class="d-bad">broken</span>${Number.isInteger(st.broken.turn) ? ` on turn ${st.broken.turn}` : ''} — nothing lairs there now` : st?.cleared ? '<span class="d-good">guardians fallen</span> — stand on it with a raid to break it' : gn ? `${gn - fallen}/${gn} guardian${gn === 1 ? '' : 's'} stand` : 'guarded'}</div>`;
    }
    const at = { q: x.q, r: x.r };
    const call = x.hint ? null : x.v ? { v: x.id, q: x.q, r: x.r, kind: x.kind, name: x.name, pen: x.kind === 'outpost' ? 5 : 20 } : x.st?.broken ? null : { q: x.q, r: x.r, kind: x.kind, name: x.name, pen: 5 };
    return { key: `g:${x.id}`, at, dist: x.dist, call, cls: `guide ${x.kind}${x.v && visitedVillages().has(x.id) ? ' known' : ''}`, to: { ...at, team: x.name, race_name: x.race || x.kind, ...(x.v ? { wall: x.v.wall } : {}) },
      mk: { icon: icon[x.kind] || '📍', label: short(x.name), d: whereShort(here, at), title: `${x.name}${x.race ? ` (${x.race})` : ''}` },
      pill: { cls: x.v ? 'village far' : 'quest', text: `${icon[x.kind] || '📍'} ${short(x.name)}${x.race ? ` (${x.race})` : ''} — ${whereWords(here, at)}`, title: `${x.name} — click: walk there` },
      html: `<div class="lb-name">${icon[x.kind] || '📍'} ${escHtml(x.name)}</div><div class="lb-kind">${x.kind}</div>${info}<div class="lb-meta"><span class="lb-dist">🧭 ${escHtml(whereWords(here, at))}</span></div>` };
  });
}
// The boxes as a map (user 2026-12-22: "make the close known villages, outposts, dens/lair/hives to be marked in a
// stylish way depending on the distance to be put on a proper place on that map. Style the quests and agendas the same
// way"): me in the middle, each place a marker in its direction (east right, north up — the screen map's squash) at a
// radius from its distance (half its distance rank, half √distance: the farthest on the rim, the near ones apart); a
// marker that would cover another slides round / in / out until it is free, else shrinks to its icon (compact: the
// name in its card). k = the marks' scale (mobile CSS draws them smaller). → { W, H, cx, cy, marks [{ e, x, y, band, compact }], rest }
function mapLayout(entries, here, W, H, k = 1) {
  const placed = here ? entries.filter(e => e.at && Number.isFinite(e.dist)) : [];
  const rest = entries.filter(e => !placed.includes(e));
  const byDist = [...placed].sort((a, b) => a.dist - b.dist || (a.key < b.key ? -1 : 1));
  const far = Math.max(1, ...byDist.map(e => e.dist)), n = byDist.length;
  const cx = W / 2, cy = H / 2, rx = W / 2 - 40, ry = H / 2 - 22;
  const boxes = [{ x: cx, y: cy, w: 54, h: 34 }], marks = [];
  byDist.forEach((e, i) => {
    const dq = e.at.q - here.q, dr = e.at.r - here.r;
    const a0 = Math.atan2(1.5 * 0.72 * dr, Math.sqrt(3) * (dq + dr / 2));
    const t = 0.24 + 0.72 * (0.5 * (n > 1 ? i / (n - 1) : 1) + 0.5 * Math.sqrt(e.dist / far));
    const band = e.dist <= 15 ? 'near' : e.dist <= 50 ? 'mid' : 'far';
    const full = [k * Math.min(band === 'near' ? 150 : 120, (band === 'near' ? 34 : 26) + (band === 'far' ? 5 : 6) * String(e.mk?.label || '').length), k * (band === 'near' ? 34 : 28)];
    let pos = null, compact = false;
    for (const [w, h] of [full, [k * 26, k * 24]]) {
      for (const dt of [0, 0.08, -0.08, 0.16, -0.16, 0.24]) {
        for (let s = 0; s < 13 && !pos; s++) {
          const a = a0 + (s % 2 ? 1 : -1) * Math.ceil(s / 2) * 0.12, tt = Math.min(1, Math.max(0.2, t + dt));
          const b = { x: cx + Math.cos(a) * rx * tt, y: cy + Math.sin(a) * ry * tt, w, h };
          if (b.x - w / 2 < 2 || b.x + w / 2 > W - 2 || b.y - h / 2 < 2 || b.y + h / 2 > H - 2) continue;
          if (boxes.some(o => Math.abs(o.x - b.x) < (o.w + b.w) / 2 + 3 && Math.abs(o.y - b.y) < (o.h + b.h) / 2 + 3)) continue;
          pos = b;
        }
        if (pos) break;
      }
      if (pos) break;
      compact = true;
    }
    if (!pos) { const [w, h] = [k * 26, k * 24]; pos = { x: Math.min(W - w / 2 - 2, Math.max(w / 2 + 2, cx + Math.cos(a0) * rx * t)), y: Math.min(H - h / 2 - 2, Math.max(h / 2 + 2, cy + Math.sin(a0) * ry * t)), w, h }; }
    boxes.push(pos);
    marks.push({ e, x: Math.round(pos.x), y: Math.round(pos.y), band, compact });
  });
  return { W, H, cx, cy, marks, rest };
}
// Pins are a route (user 2026-12-22: "I want the pins to have a number. So I may write a route on pins"): the pin order
// (trackedSet keeps the order they were pinned in) numbers them 1, 2, 3 … across Quests, Agenda and Map — only the
// pins whose box still exists count; unpinning one renumbers the rest.
let pinMemo = { at: 0, order: [] };
function pinOrder() {
  if (Date.now() - pinMemo.at < 400) return pinMemo.order;
  const live = new Set([...logEntries('quests'), ...logEntries('agenda'), ...logEntries('guide')].map(e => e.key));
  pinMemo = { at: Date.now(), order: [...trackedSet()].filter(k => live.has(k)) };
  return pinMemo.order;
}
const pinNo = (key) => pinOrder().indexOf(key) + 1;
function updateLogPiles() {
  const set = (id, n) => { const el = document.getElementById(id); if (!el) return; el.textContent = String(n); el.closest('.pile')?.classList.toggle('empty', !n); };
  set('quests-count', logQuests().length);
  set('agenda-count', logAgendas().length);
  set('guide-count', guideList().length);
  const ag = logAgendas(), turn = state.turn ?? 0;
  document.getElementById('agenda-pile')?.classList.toggle('urgent', ag.some(x => Number.isInteger(x.until) && x.until - turn <= 30));
  if (logPopupKind) renderLogPopup();
}
setInterval(updateLogPiles, 1000);
function openLogPopup(kind) {
  let el = document.getElementById('log-popup');
  if (!el) {
    el = document.createElement('div');
    el.id = 'log-popup';
    el.innerHTML = `<div class="lp-card"><header><span class="lp-title"></span><span class="lp-sub"></span><button type="button" class="lp-close" title="close (Esc)">✕</button></header><div class="lp-list"></div><footer class="lp-foot"></footer></div>`;
    el.addEventListener('click', (e) => { if (e.target === el) openLogPopup(null); });
    el.querySelector('.lp-close').addEventListener('click', () => openLogPopup(null));
    document.body.appendChild(el);
    touchScroll(el.querySelector('.lp-list'));
  }
  logPopupKind = kind === logPopupKind ? null : kind;
  el.hidden = !logPopupKind;
  logPopupSig = '';
  if (logPopupKind) { if (kind === 'guide') guideList(true); renderLogPopup(); }
}
let logSel = null, logTap = { key: '', at: 0 };   // the marker whose box shows under the map (its key); the last tap
// A box's card under the map: its text and buttons — pin / unpin, walk there, abandon (a quest), and the raid call of a
// guild Master or a village ruler (user 2026-12-23: "the button sits next to 'walk there' on the pinned place": −20 % a
// village, −5 % an outpost / Lair / Den / Hive, with the guild I lead or the village I rule; tap twice).
function logCardEl(e, walk) {
  const order = pinOrder(), n = pinNo(e.key), c = document.createElement('div'), calls = state.guildCall || [];
  c.className = `lp-detail lb ${e.cls}${n ? ' tracked' : ''}`;
  const call = e.call && calls.length ? `<button type="button" class="lb-call" title="${escHtml(calls.map(a => a.name).join(' / '))} — for ${GUILD_CALL_TURNS_UI} turns">⚔ raid it (${escHtml(calls[0].name)}, −${e.call.pen}%)</button>` : '';
  c.innerHTML = `${e.html}<div class="lp-acts"><button type="button" class="pin">${n ? `📌 ${n} — unpin` : `📍 pin as ${order.length + 1}`}</button>${e.to ? '<button type="button" class="go">🚶 walk there</button>' : ''}${call}${e.abandon ? '<button type="button" class="lb-abandon">✖ abandon</button>' : ''}</div>`;
  c.querySelector('.pin').addEventListener('click', (ev) => { ev.stopPropagation(); toggleTracked(e.key); });
  c.querySelector('.go')?.addEventListener('click', (ev) => { ev.stopPropagation(); walk(e); });
  // abandon a quest (2026-12-22): tap ✖, then "abandon?" within 4 s — −10 % with its village, counted on the profile
  const b = c.querySelector('.lb-abandon');
  b?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = '✖ abandon? tap again'; setTimeout(() => { b.classList.remove('arm'); b.textContent = '✖ abandon'; }, 4000); return; }
    send({ kind: 'quest_abandon', id: e.abandon });
    b.disabled = true; logSel = null;
  });
  const cb = c.querySelector('.lb-call');
  cb?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (!cb.classList.contains('arm')) { const was = cb.textContent; cb.classList.add('arm'); cb.textContent = `⚔ raid it for ${GUILD_CALL_TURNS_UI} turns? tap again`; setTimeout(() => { cb.classList.remove('arm'); cb.textContent = was; }, 4000); return; }
    send({ kind: 'guild_call', target: e.call, by: calls[0].guild || calls[0].ruler });
    cb.disabled = true;
    logUI(`⚔ raid call: ${e.mk?.label || ''}`, 'phase');
  });
  return c;
}
const GUILD_CALL_TURNS_UI = 200;
function renderLogPopup() {
  const el = document.getElementById('log-popup');
  if (!el || !logPopupKind) return;
  const here = meHere(), es = logEntries(logPopupKind), tracked = trackedSet(), order = pinOrder();
  const title = { quests: '📜 Quests', agenda: '🤝 Agenda', guide: '🗺 Map' }[logPopupKind];
  const mine = order.filter(k => es.some(e => e.key === k));
  const g = logPopupKind === 'guide' ? guideList() : [];
  const sub = (logPopupKind === 'quests' ? `${es.filter(e => e.abandon).length}/10 taken` : logPopupKind === 'agenda' ? `${es.length} promise${es.length === 1 ? '' : 's'} / task${es.length === 1 ? '' : 's'}`
    : `${g.filter(x => x.kind === 'village').length} villages · ${g.filter(x => x.kind === 'outpost').length} outposts · ${g.filter(x => !x.v).length} lairs / dens / hives`) + ` · ${mine.length ? `route: ${mine.map(k => pinNo(k)).join(' → ')}` : 'no pin: the closest is on top'}`;
  const foot = `north ↑ · east → · the farthest on the rim · tap a mark: its card · double-tap: pin / unpin · 📌 pins it — the pins are numbered in the order you pin them: your route (the labels on top follow it)${logPopupKind === 'quests' ? ' · quests have no due date · ✖ abandons one: its village thinks 10% less of you, your profile counts it' : ''}${logPopupKind === 'agenda' ? ' · a promise 🤝 lasts 300 rounds — not kept, the villager leaves you and its guild trusts you 3% less · ⚔ a raid you are asked to join · 📚 a lead from a Bard (300 rounds, no cost)' : logPopupKind === 'guide' ? ` · villages / outposts within ${LOG_GUIDE_VILLAGES} hexes, lairs / dens / hives within ${LOG_GUIDE_DENS}` : ''}`;
  const list = el.querySelector('.lp-list');
  const W = Math.max(280, Math.min(900, (list.clientWidth || 640) - 24)), H = Math.round(Math.max(220, Math.min(W * 0.72, window.innerHeight * 0.58)));
  const lay = mapLayout(es, here, W, H, document.documentElement.classList.contains('mobile') ? 0.75 : 1);
  if (logSel && !es.some(e => e.key === logSel)) logSel = null;
  const sig = `${logPopupKind}|${sub}|${W}x${H}|${logSel}|${(state.ui.empires || []).map(x => `${x.ruler}:${x.members.length}`).join(",")}|${order.join(',')}|${lay.marks.map(m => `${m.e.key}@${m.x},${m.y}${m.compact ? 'c' : ''}:${m.e.cls}:${m.e.mk?.label}:${m.e.mk?.d}`).join('|')}|${lay.rest.map(e => e.key).join('|')}|${logSel ? es.find(e => e.key === logSel)?.html : ''}`;
  if (sig === logPopupSig) return;
  logPopupSig = sig;
  el.querySelector('.lp-card').className = `lp-card lp-${logPopupKind}`;
  el.querySelector('.lp-title').textContent = title;
  el.querySelector('.lp-sub').textContent = sub;
  el.querySelector('.lp-foot').textContent = foot;
  const top = list.scrollTop;
  list.innerHTML = '';
  list.className = 'lp-list';
  if (!es.length) {
    list.innerHTML = `<div class="empty">${logPopupKind === 'quests' ? 'No quest taken — ask the villagers (their quest giver) what they need.' : logPopupKind === 'agenda' ? 'No promise — talk to a villager and ask "Anything I can do for you?"' : 'Nothing known around you yet.'}</div>`;
    return;
  }
  const walk = (e) => { if (e.to) { walkTowardsVillage({ ...e.to }); openLogPopup(null); } };
  // a tap opens / closes the mark's card; a double tap (2026-12-23: "pins should be able to be added and removed by
  // double click") pins / unpins it — counted by hand: a phone's WebView sends no dblclick for a double tap
  const select = (key) => {
    const now = Date.now(), dbl = logTap.key === key && now - logTap.at < 400;
    logTap = dbl ? { key: '', at: 0 } : { key, at: now };
    if (dbl) { logSel = key; toggleTracked(key); return; }
    logSel = logSel === key ? null : key; logPopupSig = ''; renderLogPopup();
  };
  const map = document.createElement('div');
  map.className = `lp-map ${logPopupKind}`;
  // zooming in on the map (user 2026-12-23) opens the tiles at the selected mark (else where I stand): the wheel up,
  // or two fingers spreading
  const toTiles = () => {
    const at = es.find(e => e.key === logSel)?.at || null;
    openLogPopup(null);
    if (at && Number.isInteger(at.q)) rendererRef?.centreOn?.(at.q, at.r); else rendererRef?.recentre?.();
    rendererRef?.setZoom?.(rendererRef?.bandZoom?.('painted') ?? 0.6);   // 2026-12-25: the painted band first (renderer zoom bands)
  };
  map.addEventListener('wheel', (ev) => { if (ev.deltaY < 0) { ev.preventDefault(); toTiles(); } }, { passive: false });
  const pinchAt = { d: 0 };
  map.addEventListener('touchstart', (ev) => { if (ev.touches.length >= 2) pinchAt.d = Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY); }, { passive: true });
  map.addEventListener('touchmove', (ev) => {
    if (ev.touches.length < 2 || !pinchAt.d) return;
    const d = Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY);
    if (d > pinchAt.d * 1.3) { pinchAt.d = 0; toTiles(); }
  }, { passive: true });
  map.style.width = `${W}px`; map.style.height = `${H}px`;
  // the route: me → pin 1 → pin 2 … (the pins on this map, in their numbers' order)
  const pinned = lay.marks.filter(m => tracked.has(m.e.key)).sort((a, b) => pinNo(a.e.key) - pinNo(b.e.key));
  map.innerHTML = `<svg class="lp-route" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${[0.33, 0.66, 1].map(f => `<ellipse class="ring" cx="${lay.cx}" cy="${lay.cy}" rx="${((W / 2 - 40) * f).toFixed(0)}" ry="${((H / 2 - 22) * f).toFixed(0)}"/>`).join('')}${pinned.length ? `<polyline points="${[[lay.cx, lay.cy], ...pinned.map(m => [m.x, m.y])].map(p => p.join(',')).join(' ')}"/>` : ''}</svg>`
    + '<span class="lp-cardinal n">N</span><span class="lp-cardinal s">S</span><span class="lp-cardinal w">W</span><span class="lp-cardinal e">E</span>'
    + `<div class="lp-me" style="left:${lay.cx}px;top:${lay.cy}px" title="you${here ? ` (${here.q}, ${here.r})` : ''}">✦<small>you</small></div>`;
  // empire borders on the Map (user 2026-12-31): the Map places marks by bearing, not to scale — each empire's marks get a
  // soft halo in its ruler's colour, joined by a thin line, and the ruler's name by the first
  {
    let svg = '';
    const pins = [];
    for (const emp of state.ui.empires || []) {
      const ms = lay.marks.filter(m => m.e.at && emp.members.some(x => x.q === m.e.at.q && x.r === m.e.at.r));
      const herePt = here && emp.members.some(x => hexDistance(x, here) <= x.rad) ? [{ x: lay.cx, y: lay.cy }] : [];
      const pts = [...herePt, ...ms.map(m => ({ x: m.x, y: m.y }))];
      if (!pts.length) continue;
      const col = `hsl(${emp.hue},70%,55%)`;
      if (pts.length > 1) svg += `<polyline points="${pts.map(p => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${col}" stroke-opacity="0.45" stroke-width="3" stroke-dasharray="6 4"/>`;
      for (const p of pts) svg += `<ellipse cx="${p.x}" cy="${p.y}" rx="38" ry="26" fill="${col}" fill-opacity="0.16" stroke="${col}" stroke-opacity="0.6" stroke-width="1.5"/>`;
      pins.push({ x: pts[0].x, y: pts[0].y, emp });
    }
    if (svg) map.querySelector('svg.lp-route')?.insertAdjacentHTML('afterbegin', svg);
    for (const p of pins) {   // the ruler's portrait pin (a round face on a pointer) over its capital, as on a strategy map
      const el = document.createElement('div'), col = `hsl(${p.emp.hue},70%,60%)`;
      el.className = 'emp-pin'; el.style.left = `${p.x}px`; el.style.top = `${p.y - 24}px`; el.style.setProperty('--emp', col);
      el.title = `${p.emp.name}${p.emp.team ? ` (${p.emp.team} team)` : ''} rules ${p.emp.capital || 'this realm'}`;
      el.innerHTML = `${p.emp.portrait ? `<img src="${p.emp.portrait}" alt="">` : '<span>👑</span>'}<b>${escHtml(p.emp.capital || p.emp.name)}</b>`;
      map.appendChild(el);
    }
  }
  for (const m of lay.marks) {
    const e = m.e, n = pinNo(e.key), d = document.createElement('div');
    d.className = `mk ${m.band}${m.compact ? ' compact' : ''} ${e.cls}${n ? ' tracked' : ''}${logSel === e.key ? ' sel' : ''}`;
    d.style.left = `${m.x}px`; d.style.top = `${m.y}px`;
    d.title = `${e.mk?.title || e.mk?.label || ''} — tap: its card · double-tap: pin / unpin`;
    d.innerHTML = `<span class="mk-ic">${e.mk?.icon || '📍'}</span><span class="mk-tx"><span class="mk-lb">${escHtml(e.mk?.label || '')}</span><span class="mk-d">${escHtml(e.mk?.d || '')}</span></span>${n ? `<span class="pin-no">${n}</span>` : ''}`;
    d.addEventListener('click', (ev) => { ev.stopPropagation(); select(e.key); });
    map.appendChild(d);
  }
  list.appendChild(map);
  // the selected mark's card (the box it was before), with its buttons
  const sel = es.find(e => e.key === logSel);
  if (sel) list.appendChild(logCardEl(sel, walk));
  // every pin of the three boxes (user 2026-12-23: "list all pinned places, quests and agendas below the map with info —
  // not only the selected one"): in route order, each with its card and buttons
  const allEs = [...logEntries('quests'), ...logEntries('agenda'), ...logEntries('guide')];
  const pinsAll = order.map(k => allEs.find(e => e.key === k)).filter(e => e && e.key !== logSel);
  if (pinsAll.length) {
    const h = document.createElement('div');
    h.className = 'lp-rest-head lp-pins-head'; h.textContent = `📌 your pins — the route ${order.map(k => pinNo(k)).filter(Boolean).join(' → ')}`;
    list.appendChild(h);
    for (const e of pinsAll) list.appendChild(logCardEl(e, walk));
  }
  if (lay.rest.length) {
    const h = document.createElement('div');
    h.className = 'lp-rest-head'; h.textContent = here ? 'no place on the map' : 'where you are is not known yet';
    list.appendChild(h);
    const w = document.createElement('div');
    w.className = 'lp-rest';
    for (const e of lay.rest) {
      const n = pinNo(e.key), d = document.createElement('button');
      d.type = 'button'; d.className = `mk-chip ${e.cls}${n ? ' tracked' : ''}${logSel === e.key ? ' sel' : ''}`;
      d.innerHTML = `${e.mk?.icon || '📍'} ${escHtml(e.mk?.label || '')}${n ? ` <span class="pin-no">${n}</span>` : ''}`;
      d.addEventListener('click', (ev) => { ev.stopPropagation(); select(e.key); });
      w.appendChild(d);
    }
    list.appendChild(w);
  }
  list.scrollTop = top;
}
// The labels on top (guide pills): each kind's tracked boxes, else its closest one (the nearest village has its own
// pill: a guide entry that is that village is not repeated)
function topLabelItems() {
  const tracked = trackedSet(), items = [];
  const me = state.entities.find(p => p.peer_id === state.myPeerId), nearest = nearestVillageOf(me);
  for (const kind of ['quests', 'agenda', 'guide']) {
    const es = logEntries(kind), tr = es.filter(e => tracked.has(e.key));
    const show = tr.length ? tr : es.filter(e => e.to && Number.isFinite(e.dist)).sort((a, b) => a.dist - b.dist).slice(0, 1);
    for (const e of show) {
      if (!tr.length && kind === 'guide' && nearest && e.key === `g:${nearest.id}`) continue;
      const n = pinNo(e.key);
      items.push({ cls: `${e.pill.cls}${n ? ' tracked' : ''}`, key: e.key, n, text: `${n ? `📌${n} ` : ''}${e.pill.text}`, title: e.pill.title, to: e.to });
    }
  }
  // the route first, in its numbers' order (2026-12-22), then each kind's closest
  return items.sort((a, b) => (a.n || 1e9) - (b.n || 1e9));
}
function wireLogPiles() {
  for (const [id, kind] of [['quests-pile', 'quests'], ['agenda-pile', 'agenda'], ['guide-pile', 'guide']]) {
    document.getElementById(id)?.addEventListener('click', (e) => { e.stopPropagation(); openLogPopup(kind); });
  }
  touchScroll(document.querySelector('#object-card .oc-body'));
  touchScroll(document.getElementById('hover-card'));   // a tapped unit's card scrolls on the phone (2026-12-23)
  touchScroll(document.getElementById('ap-list'));
}
// The archive popup's read-only Dragon stash list (user 2026-12-21; peer stashAllForUI): what my profile keeps with each
// village's Dragon, by village — taken out only at that Dragon, in person; a card I no longer hold is marked.
function renderStashSection() {
  const card = document.querySelector('#archive-popup .ap-card');
  if (!card) return;
  let el = card.querySelector('#ap-stash');
  if (!el) { el = document.createElement('div'); el.id = 'ap-stash'; const f = card.querySelector('#ap-foot'); if (f) f.before(el); else card.appendChild(el); touchScroll(el); }
  const list = state.dragonStash || [], here = meHere();
  const sig = JSON.stringify([list, here && Math.round(here.q / 3), here && Math.round(here.r / 3)]);
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  if (!list.length) { el.innerHTML = '<div class="as-head">🐉 Dragon stash <small>· read only</small></div><div class="as-empty">nothing with any Dragon — a village Dragon keeps archive cards for every character of your profile (talk to it: "Depose to dragon stash")</div>'; return; }
  const n = list.reduce((a, s) => a + s.cards.reduce((b, c) => b + c.n, 0), 0);
  el.innerHTML = `<div class="as-head">🐉 Dragon stash <small>· read only · ${n} card${n === 1 ? '' : 's'} with ${list.length} Dragon${list.length === 1 ? '' : 's'} — take them out only at that village's Dragon, in person (each Dragon keeps at most 2 of a kind; at most 2 of an effect in your deck + archive)</small></div>`
    + list.map(s => `<div class="as-vil"><div class="as-vname">🏘 ${escHtml(s.team)}${s.race ? ` <small>(${escHtml(s.race)})</small>` : ''}${here && Number.isInteger(s.q) ? `<span class="lb-dist">🧭 ${escHtml(whereWords(here, s))}</span>` : ''}</div><div class="as-cards">${s.cards.map(c => {
      const full = c.kind === 'effect' && c.mine >= 2, st = full ? 'full' : c.mine === 0 ? 'missing' : '';
      return `<span class="as-card ${escHtml(c.kind)} ${st}" title="${escHtml(c.name)}: ${c.n} with this Dragon · you hold ${c.mine}${c.mine === 0 ? ' — you lost it: get it back here' : full ? ' — you hold 2 of this effect already: it cannot come out' : ''}">${c.kind === 'effect' ? '✺' : '✦'} ${escHtml(c.name)}${c.n > 1 ? ` <b>×${c.n}</b>` : ''}<small>${c.mine === 0 ? 'you have none' : `you hold ${c.mine}`}</small></span>`;
    }).join('')}</div></div>`).join('');
}

// World-generated features (user spec general_ux_token_generated, 2026-10-30): terrain regions, Shrines, Schools,
// Crystals … derived from the dimension seed for every known hex (map.js featureAt), corrected by what players
// did to them (every peer's world_edits_json: gone / moved). Cached per map version + edits.
// The merged edits are rebuilt only when some peer's world_edits_json changed (phone test 2026-12-03: parsing every
// peer's edits and concatenating them into the cache key on EVERY frame took 56 % of the phone web view's CPU — 415
// long tasks a minute — so a journey's next step went out seconds late, after the planning window had closed).
let worldCache = { key: '', list: [] };
let worldEditsMemo = { srcs: [], edits: new Map(), ver: 0 };
let tileTokensMemo = { world: null, srcs: [], ids: [], alls: [], out: [] };
function worldEdits() {
  const m = worldEditsMemo, ents = state.entities;
  if (ents.length === m.srcs.length && ents.every((p, i) => (p.world_edits_json || '') === m.srcs[i])) return m;
  const edits = new Map();
  for (const p of ents) {
    let list = []; try { list = JSON.parse(p.world_edits_json || '[]'); } catch {}
    for (const e of list) { const cur = edits.get(e.id); if (!cur || e.gone || (!cur.gone && (e.at ?? 0) >= (cur.at ?? 0))) edits.set(e.id, e); }
  }
  worldEditsMemo = { srcs: ents.map(p => p.world_edits_json || ''), edits, ver: m.ver + 1 };
  return worldEditsMemo;
}
function worldFeatures() {
  const { edits, ver } = worldEdits();
  const key = `${state.map.seed}|${state.mapVersion}|${ver}`;
  if (key === worldCache.key) return worldCache.list;
  const list = [];
  for (const t of state.map.tiles()) {
    // map.js item (2026-11-23: features.js featureAt here listed buildings and Barricades as tokens → "undefined" dice)
    const f = worldItemAt(state.map.seed, t.q, t.r);
    if (!f) continue;
    const ed = edits.get(f.id);
    if (ed?.gone) continue;
    list.push(ed && Number.isInteger(ed.q) ? { ...f, q: ed.q, r: ed.r, owner: 'world' } : { ...f, owner: 'world' });
  }
  worldCache = { key, list };
  return list;
}
// Hex distance from my unit to another roster entry (Infinity when either tile is unknown).
// Fog of war: a hex is "in sight this frame" when it sits within sight range
// of my hero or any teammate — allies share their disc into one combined
// visible region. The resulting Set<"q,r"> is read by the renderer to dim
// known-but-out-of-sight tiles and to hide enemies the team can't see.
// Monster sight is handled by resolver AI (not shown on the map). HERO +
// ALLY share the 10-hex ring; everything else contributes nothing.
// Join my team (user ruling 2026-11-13): a teammate's new gate is in sight until the end of the next
// turn — one REVEAL_RADIUS disc per `vision-grant` while state.turn <= until_turn.
const visionGrants = [];
function recomputeSightSet() {
  const set = new Set();
  const addDisc = (q, r, radius) => {
    const R = Math.max(0, radius | 0);
    for (let dq = -R; dq <= R; dq++) {
      const lo = Math.max(-R, -dq - R);
      const hi = Math.min(R, -dq + R);
      for (let dr = lo; dr <= hi; dr++) set.add(`${q + dq},${r + dr}`);
    }
  };
  for (let i = visionGrants.length - 1; i >= 0; i--) {
    const g = visionGrants[i];
    if (Number.isFinite(state.turn) && state.turn > g.until_turn) { visionGrants.splice(i, 1); continue; }
    addDisc(g.q, g.r, Number.isInteger(g.radius) ? g.radius : DEFAULT_REVEAL_RADIUS);   // Seeker: radius 5
  }
  if (!state.entities || !state.entities.length) { state.ui.sightSet = set; return; }
  // City-Heart Relics (2026-12-07): the Ossuary's Shroud of Blindness — my snapshot's relic_sight "radius:until"
  const blind = (() => { const s = String(state.entities.find(p => p.peer_id === state.myPeerId)?.relic_sight || ''); const n = Number(s.split(':')[0]); return s && Number.isInteger(n) ? n : null; })();
  for (const e of state.entities) {
    if (e.life <= 0) continue;
    if (!Number.isInteger(e.tile_q) || !Number.isInteger(e.tile_r)) continue;
    const mine = e.peer_id === state.myPeerId;
    if (blind !== null) { if (mine) addDisc(e.tile_q, e.tile_r, blind); continue; }
    const ownedByMe = e.owner_peer_id === state.myPeerId;
    const alliedChar = sameSide(e);
    if (!(mine || ownedByMe || alliedChar)) continue;   // enemies don't share sight
    const radius = mine ? HERO_SIGHT_RADIUS : ALLY_SIGHT_RADIUS;
    addDisc(e.tile_q, e.tile_r, radius);
  }
  state.ui.sightSet = set;
  checkEncounter(set);
  maybeBanter(set);
}

function hexDistanceTo(e) {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const q = e.tile_q ?? e.tile?.q, r = e.tile_r ?? e.tile?.r;
  if (!me || !Number.isInteger(me.tile_q) || !Number.isInteger(q)) return Infinity;
  return hexDistance({ tile_q: me.tile_q, tile_r: me.tile_r }, { tile_q: q, tile_r: r });
}
// Persists across re-renders so the user's open rows stay open when the
// snapshot ticks (which rebuilds the whole roster DOM). Default: ONLY my own
// row is expanded — the user sees their stats at a glance and expands others
// on demand.
const _expandedRosterIds = new Set();
// A living unit whose peer hasn't sent a snapshot for 90 s (peer.mjs
// PEER_STALE_MS) — its process is most likely gone. The peer keeps the last
// snapshot for an hour on purpose; here it only fades and is labelled.
const GONE_MS = 90_000;
function isGone(e) {
  if (!e || e.peer_id === state.myPeerId || (e.life ?? 0) <= 0) return false;
  const ls = Date.parse(e.last_seen || 0);
  return Number.isFinite(ls) && Date.now() - ls > GONE_MS;
}

// renderRoster runs every animation frame and rebuilds every row (skill-card canvases
// included) from scratch — so only when what it shows changed, and at least once a second
// for the clock-driven bits (⌛ gone, late portraits / class texts). Rebuilding 60×/s was the
// main DOM churn of the phone HUD (2026-11-14 memory probe).
// Dimension Out (rule_dimension_out, user 2026-11-16): the HUD button — "⇱ Dimension Out", while channelling
// "⇱ Out in N" (rounds left; click = cancel). My snapshot's dim_out_until_turn is the truth (it survives a reload).
function myDimOutLeft() {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const until = Number(me?.dim_out_until_turn);
  return Number.isFinite(until) && until >= 0 && typeof state.turn === 'number' ? Math.max(0, until - state.turn) : null;
}
function updateDimOutButton() {
  const b = document.getElementById('dimout-btn');
  if (!b) return;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const left = myDimOutLeft();
  b.hidden = !me || !!me.owner_peer_id || me.creature_id || !(me.life > 0);
  b.classList.toggle('active', left != null);
  // the phone's tool column (m-tools, user 2026-12-07 "in the most compact way"): the glyph, and the rounds left
  b.textContent = IS_MOBILE_UI ? (left != null ? `⇱${left}` : '⇱') : left != null ? `⇱ Out in ${left}` : '⇱ Dimension Out';
}
function dimOutDone(m) {
  logUI(`⇱ you left ${m.dimension || 'the dimension'} — back to the menu`, 'phase');
  const ov = document.createElement('div');
  ov.className = 'dimout-done';
  ov.textContent = `⇱ You left ${m.dimension || 'the dimension'}. Back to the menu…`;
  document.body.appendChild(ov);
  // Desktop: the launcher panel is this page without ?peer. Phone: mobile-entry.mjs stops the peer in-process and
  // serves the start menu on this same port again — wait until the menu (not the old peer) answers, then go.
  if (!IS_MOBILE_UI) { setTimeout(() => { location.search = ''; }, 3500); return; }
  const tryMenu = async (n = 0) => {
    const up = await fetch('/api/dimensions/local', { cache: 'no-store' }).then(r => r.ok && r.json()).then(j => !!j?.ok).catch(() => false);
    if (up || n > 60) location.href = '/'; else setTimeout(() => tryMenu(n + 1), 1000);
  };
  setTimeout(tryMenu, 2500);
}
setInterval(updateDimOutButton, 1000);
// The nearest village (user 2026-11-25: "I cannot find villages"): a HUD pill with its name, race, compass direction
// and distance — villages sit 35–55 hexes from the spawn, out of sight. A click walks towards it: the farthest hex I
// know on the straight line there (the journey goes on as the map opens up; click again further on).
function nearestVillageOf(me) {
  if (!villageCatalog() || !state.map?.seed || !me || !Number.isInteger(me.tile_q)) return null;
  return villagesNear(state.map.seed, me.tile_q, me.tile_r, 400)[0] || null;
}
function updateVillagePill() {
  const el = document.getElementById('village-pill');
  if (!el) return;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const v = nearestVillageOf(me);
  el.hidden = !v;
  if (!v) return;
  const d = Math.round(hexDistanceQR({ q: me.tile_q, r: me.tile_r }, v));
  el.textContent = d <= (v.clear_radius ?? 9) ? `🏘 ${v.team} (${v.race_name}) — here` : `🏘 ${v.team} (${v.race_name}) — ${compass({ q: me.tile_q, r: me.tile_r }, v)}, ${d} hexes`;
}
setInterval(updateVillagePill, 1000);
// Empire borders on the zoomed-out map (user 2026-12-30): each ruler's realm — the villages it rules, their vassal outposts
// and yards — for the renderer (state.ui.empires), in the ruler's own colour. Recomputed every 2 s from the ledger.
function updateEmpires() {
  if (!state.map?.seed) return;
  try {
    const units = ledgerUnits(state.entities || []), realm = realmOf(state.map.seed, units), out = [];
    const heroes = (state.entities || []).filter(e => e.character_id && !e.owner_peer_id && !e.npc_id && !e.shadow_of);
    for (const h of heroes) {
      const ids = realm.rules?.(h.peer_id) || [];
      if (!ids.length) continue;
      const members = [];
      for (const id of ids) { const v = villageById(state.map.seed, id); if (v) members.push({ q: v.q, r: v.r, rad: 9 }); }
      for (const x of realm.vassals || []) {
        if (x.status !== 'vassal' || !ids.includes(x.v)) continue;
        if (x.kind === 'outpost') { const v = villageById(state.map.seed, x.target); if (v) members.push({ q: v.q, r: v.r, rad: 7 }); }
        else { const m = /^den:(-?\d+),(-?\d+)$/.exec(x.target); if (m) members.push({ q: Number(m[1]), r: Number(m[2]), rad: 5 }); }
      }
      // the ruler's TEAM colour (user 2026-12-31: "use the color of the ruler team and put his portrait"): the hue of its
      // profile team's name (its own id without a team), its face (the roster portrait) and its capital (first village)
      let hsh = 0; for (const ch of String(h.team_name || h.peer_id)) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
      const face = resOf(h)?.portrait?.path || null, cap = villageById(state.map.seed, ids[0]);
      out.push({ ruler: h.peer_id, name: h.name || 'a ruler', team: h.team_name || '', hue: hsh % 360, members,
        portrait: face ? assetUrl(face) : null, capital: cap?.team || '' });
    }
    state.ui.empires = out;
  } catch (e) { state.ui.empires = []; }
}
setInterval(updateEmpires, 2000);
// Guidance (user 2026-12-05): up to 4 villages / outposts — the nearest always (the pill above), others within
// GUIDE_NEAR hexes, and a village I visited when it is the nearest one in its compass direction — and one 📜 pill per
// quest in my log (peer quest_log, ≤ 10): "📜 Goldbridge (Empire) quest: Bring me Turn Life — south-west, 38 hexes".
const GUIDE_NEAR = 30, GUIDE_VILLAGES = 4;
const DBL_TAP_PX = 36;   // a phone double tap: the second tap within this many CSS px of the first (see the map tap handler)
const visitedKey = () => `chaosd6.visitedVillages.${state.map?.seed || ''}`;
function visitedVillages() { try { return new Set(JSON.parse(localStorage.getItem(visitedKey()) || '[]')); } catch { return new Set(); } }
function markVisited(id) { const s = visitedVillages(); if (s.has(id)) return; s.add(id); try { localStorage.setItem(visitedKey(), JSON.stringify([...s].slice(-200))); } catch {} }
function guideVillages(me) {
  if (!villageCatalog() || !state.map?.seed || !me || !Number.isInteger(me.tile_q)) return [];
  const here = { q: me.tile_q, r: me.tile_r };
  const all = villagesNear(state.map.seed, here.q, here.r, 400);
  for (const v of all) if (v.dist <= (v.clear_radius ?? 9)) markVisited(v.id);
  const seen = visitedVillages(), firstInDir = new Map();
  for (const v of all) { const c = compass(here, v); if (!firstInDir.has(c)) firstInDir.set(c, v.id); }
  return all.filter((v, i) => i === 0 || v.dist <= GUIDE_NEAR || (seen.has(v.id) && firstInDir.get(compass(here, v)) === v.id)).slice(0, GUIDE_VILLAGES);
}
let guideSig = '';
function updateGuidePills() {
  const box = document.getElementById('guide-pills');
  if (!box) return;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const here = me && Number.isInteger(me.tile_q) ? { q: me.tile_q, r: me.tile_r } : null;
  const where = (t) => { const d = Math.round(hexDistanceQR(here, t)); return d <= 2 ? 'here' : `${compass(here, t)}, ${d} hexes`; };
  // 2026-12-21: the labels are the tracked boxes of the Quests / Agenda / Guide popups, else each kind's closest one
  // (topLabelItems); the old list below (other villages near, every quest) stays only as the fallback for an error there
  let items = [];
  if (here) guideVillages(me);   // (it marks the villages I stand in as visited)
  try { items = topLabelItems(); } catch (e) { console.warn('[guide] labels:', e.message); items = null; }
  if (items) {
    const sig = items.map(i => `${i.key}|${i.text}|${i.cls}`).join('\n');
    if (sig === guideSig) return;
    guideSig = sig;
    box.replaceChildren(...items.map(i => {
      const el = document.createElement('span');
      el.className = `pill ${i.cls}`; el.textContent = i.text; el.title = i.title; el.setAttribute('role', 'button'); el.tabIndex = 0;
      if (i.to) el.addEventListener('click', (e) => { e.stopPropagation(); walkTowardsVillage({ ...i.to }); });
      return el;
    }));
    return;
  }
  items = [];
  if (here) for (const v of guideVillages(me).slice(1)) items.push({ cls: 'village far', key: `v:${v.id}`, text: `🏘 ${v.team} (${v.race_name}) — ${v.dist <= (v.clear_radius ?? 9) ? 'here' : where(v)}`, title: `${v.team} — click: walk towards it`, to: v });
  for (const x of (state.questLog || []).slice(0, 6)) {
    const at = Number.isInteger(x.q) && Number.isInteger(x.r) ? { q: x.q, r: x.r } : null;
    if (x.kind === 'agenda') {   // an NPC's agenda I promised (2026-12-20, peer agendaLogForUI) / a task (⚔ raid, 📚 lead)
      items.push({ cls: 'quest', key: `q:${x.id}`, text: `${x.task === 'raid' ? '⚔' : x.task === 'find' ? '📚' : '🤝'} ${x.giver || 'A villager'}${x.team ? ` (${x.team.replace(/ (Village|Outpost)$/, '')})` : ''}: ${x.need}${here && at ? ` — ${x.goal ? `${x.goal}: ` : ''}${where(at)}` : ''}${Number.isInteger(x.until) ? ` · ⏳ ${Math.max(0, x.until - (state.turn || 0))} rounds left` : ''}`, title: `${x.name} — the ${x.guild || 'guild'}${at ? ' — click: walk there' : ''}`, to: at ? { q: at.q, r: at.r, team: x.goal || x.team || x.name, race_name: x.race || '' } : null });
      continue;
    }
    if (x.kind === 'effect') {   // Vision (2026-12-06): where an effect card lies
      items.push({ cls: 'quest', key: `q:${x.id}`, text: `🔮 Vision: ${x.name}${here && at ? ` — ${where(at)}` : ''}`, title: `${x.name} lies in the ${x.where || 'building'} at (${x.q},${x.r})${at ? ' — click: walk there' : ''}`, to: at ? { q: at.q, r: at.r, team: x.where || x.name, race_name: 'Vision' } : null });
      continue;
    }
    const head = `📜 ${x.team ? `${x.team.replace(/ (Village|Outpost)$/, '')}${x.race ? ` (${x.race})` : ''} ` : ''}quest: ${x.ready ? `done — walk into the giver's village: handed in by itself` : `Bring me ${x.need}`}`;
    items.push({ cls: `quest${x.ready ? ' ready' : ''}`, key: `q:${x.id}`, text: `${head}${here && at ? ` — ${x.goal && !x.ready ? `${x.goal}: ` : ''}${where(at)}` : ''}`, title: `${x.name}${x.giver ? ` — asked by ${x.giver}` : ''}${at ? (x.goal && !x.ready ? ` — the goal: ${x.goal} — click: walk there` : ' — click: walk towards the village') : ''}`, to: at });
  }
  const sig = items.map(i => `${i.key}|${i.text}|${i.cls}`).join('\n');
  if (sig === guideSig) return;
  guideSig = sig;
  box.replaceChildren(...items.map(i => {
    const el = document.createElement('span');
    el.className = `pill ${i.cls}`; el.textContent = i.text; el.title = i.title; el.setAttribute('role', 'button'); el.tabIndex = 0;
    if (i.to) el.addEventListener('click', (e) => { e.stopPropagation(); walkTowardsVillage(i.to); });
    return el;
  }));
}
setInterval(updateGuidePills, 1000);
function walkTowardsVillage(to = null) {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const v = to || nearestVillageOf(me);
  if (!v || !me) return;
  v.team ||= 'the quest village'; v.race_name ||= '?';
  const a = { q: me.tile_q, r: me.tile_r }, gate = v.wall?.outer || { q: v.q, r: v.r };   // the gate guard's post, else the centre
  const n = hexDistanceQR(a, gate), blocked = blockedTilesExcluding(me.peer_id);
  // 2026-12-25 (user: "my hero stops accepting the journey direction and does not move"): the walk went only as far as
  // the known map — at its edge the journey ended and every new "walk there" found nothing farther. The goal is kept
  // now (resumeJourney re-plans at each arrival) and past the known map the hero steps into the unknown towards it.
  state.ui.journeyGoal = n > 2 ? { q: gate.q, r: gate.r, team: v.team, race_name: v.race_name } : null;
  let tries = 0;
  for (let k = n; k >= 1; k--) {   // cube lerp a → gate, the farthest known, reachable hex first
    const t = k / n, x = a.q + (gate.q - a.q) * t, z = a.r + (gate.r - a.r) * t, y = -x - z;
    let rx = Math.round(x), rz = Math.round(z); const ry = Math.round(y);
    const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
    if (dx > dy && dx > dz) rx = -ry - rz; else if (!(dy > dz)) rz = -rx - ry;
    if (!knownHex(rx, rz)) continue;
    const path = findPath(a, { q: rx, r: rz }, blocked, knownHex);
    if (!path.length) { if (++tries >= 6) break; continue; }   // (each a full A*: on the phone a pin 50 hexes off cost seconds)
    state.ui.chasePeerId = null; state.ui.destinationTile = { q: rx, r: rz }; state.ui.pathPlan = path; state.ui.selectedTarget = path[0];
    logUI(`🏘 walking towards ${v.team} (${v.race_name}) — ${compass(a, v)}, ${n} hexes${k < n ? `; the map ends ${n - k} hexes short, click again further on` : ''}`, 'phase');
    return;
  }
  const step = n > 0 ? stepToward(a, gate, (q, r) => !blocked(q, r)) : a;
  if (step.q !== a.q || step.r !== a.r) {
    state.ui.chasePeerId = null; state.ui.destinationTile = { q: step.q, r: step.r }; state.ui.pathPlan = [step]; state.ui.selectedTarget = step;
    logUI(`🏘 walking towards ${v.team} (${v.race_name}) — ${compass(a, v)}, ${n} hexes, into the unknown`, 'phase');
    return;
  }
  state.ui.chasePeerId = null; state.ui.pathPlan = null; state.ui.destinationTile = null; state.ui.journeyGoal = null;   // the newest wish replaces the old journey (2026-12-24)
  logUI(`🏘 ${v.team} lies ${compass(a, v)}, ${n} hexes — no way there from here (the old journey is off)`, 'phase');
}
// Unattended characters (rule_unattended_character, user 2026-11-16): "make some visual leader flag and the
// unattended characters that those player is leading a status of 'follow <this leader character>'".
// Roster tags: ⚑ leader N on a master, "follow <leader>" on its followers, "unattended" on a leaderless one.
function followLeaderName(e) {
  if (!e?.led_by) return '';
  return state.entities.find(p => p.peer_id === e.led_by)?.name || peerShort(e.led_by);
}
function unattendedTagsHtml(e) {
  const out = [];
  if (e?.ai_role === 'builder') out.push('<span class="ros-builder" title="NPC builder (AI skirmish): raises Barricades next to itself, avoids fights">🔨 builder</span>');
  // GameModels villagers (2026-11-24): their village team and role; neutral unless their village is hostile to you.
  if (e?.npc_id) {
    const n = villageCatalog()?.npcs?.[e.npc_id];
    const hostile = String(e.hostile_to_csv || '').split(',').includes(state.myPeerId);
    out.push(`<span class="ros-village${hostile ? ' hostile' : ''}" title="${escHtml(`${e.team_name || 'village'} — ${npcRoleWords(n)}${e.follower ? ', follows its hero' : hostile ? ', hostile to you' : ', neutral'}`)}">🏘 ${escHtml(e.follower ? 'follower' : n?.role === 'quest_giver' ? 'quests' : n?.role?.replace('_', ' ') || 'villager')}</span>`);
    if (e.siege_class) { const k = n?.siege || {}; out.push(`<span class="ros-builder" title="${escHtml(`${e.siege_class}: ${k.kind === 'ram' ? `next to a wall for ${k.rounds || 3} actions in a row breaks it` : `shoots ${k.min}–${k.max} hexes once a turn${k.kind === 'ballista' ? ', hurting every foe on the first ' + k.max + ' hexes of the line' : ''}`}; only Empty Posture / Empty Move`)}">⚙ ${escHtml(e.siege_class)}</span>`); }
    if (n?.unit?.breath) out.push(`<span class="ros-village hostile" title="Breath Attack: each Attack hits every enemy within ${n.unit.breath.range}${(n.unit.tags || []).includes('flying') ? '; flies over walls' : ''}">🔥 breath ${n.unit.breath.range}</span>`);
    if (e.diplomat_spy) out.push('<span class="ros-follow" title="a spy mission: led into the other village it sows mistrust (−5 % between the two)">🗡 spy</span>');
    else if (e.diplomat_to) out.push('<span class="ros-follow" title="an envoy on its way: led into the other village both think better of each other (+5 %)">🕊 envoy</span>');
    if (e.homeward_to) out.push('<span class="ros-follow" title="walked home to its village: +5 % with it">🏠 homeward</span>');
  }
  if (Number(e?.leader) > 0) out.push(`<span class="ros-leader" title="leads ${e.leader} unattended character${e.leader === 1 ? '' : 's'}">⚑ leader ${e.leader}</span>`);
  if (e?.shadow_of) out.push(e.led_by ? `<span class="ros-follow" title="unattended — its player closed the game; it follows its master">follow ${escHtml(followLeaderName(e))}</span>`
    : '<span class="ros-follow" title="unattended — its player closed the game; the computer holds its ground">unattended</span>');
  return out.join('');
}
// The roster's tag line under the unit name (user 2026-12-04: a long name hid them): alignment, combo, team name, side
// badge, then the role tags. Monsters carry no alignment, so theirs is the combo + the "Monster" badge.
function alignmentTagHtml(e) {
  // alignment (2026-11-25): heroes and NPCs carry one (percent of good); monsters none
  if (!Number.isFinite(e?.alignment_pct)) return '';
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const gap = e.peer_id !== state.myPeerId && Number.isFinite(me?.alignment_pct) ? Math.abs(me.alignment_pct - e.alignment_pct) : null;
  return `<span class="ros-builder" title="${escHtml(`alignment ${e.alignment_pct}% good (${alignmentWords(e.alignment_pct)})${gap != null ? ` — ${gap}% from yours${gap > ALIGN_HOSTILE_GAP && villageCatalog()?.npcs?.[e.npc_id]?.role === 'wanderer' ? ': this wanderer is hostile to you' : ''}` : ''}`)}">☯ ${e.alignment_pct}%</span>`;
}
function comboTagHtml(e) {
  const seq = String(e?.combo_seq_csv || '').split(',').filter(Boolean).map(s => s.toUpperCase());
  if (!seq.length) return '';
  const slot = e.combo_active ? (e.combo_slot | 0) : -1;
  return `<span class="ros-combo${slot >= 0 ? ' armed' : ''}" title="${escHtml(`combo ${seq.join(' → ')}${slot >= 0 ? ` — armed, slot ${slot + 1} of ${seq.length}` : ''}`)}">✦ ${seq.map((s, i) => i === slot ? `<b>${escHtml(s)}</b>` : escHtml(s)).join('·')}</span>`;
}
let _rosterSig = '';
function renderRoster() {
  const el = document.getElementById('roster');
  let sig;
  try {
    sig = JSON.stringify([Math.floor(Date.now() / 1000), state.entities, state.myPeerId, state.ui.logFilterPeerId, [..._expandedRosterIds],
      state.classStrike, state.destroy, state.locked, state.phylacteryMode, state.queuedPhylactery, state.queuedEffect, state.queuedLink,
      state.queuedEffect != null ? state.hand?.[state.queuedEffect]?.card_id : null, state.mapVersion, sourceEpoch()]);
  } catch { sig = String(Math.random()); }
  if (sig === _rosterSig && el.childElementCount) return;
  _rosterSig = sig;
  el.innerHTML = '';
  const activeFilter = state.ui.logFilterPeerId;
  const head = document.createElement('div');
  head.className = 'ros-head';
  head.innerHTML = '<span>Unit</span><span class="team">Ally</span>';
  el.appendChild(head);
  // On first roster render after connect, auto-expand my own row.
  if (state.myPeerId && !_expandedRosterIds.size && !IS_MOBILE_UI) _expandedRosterIds.add(state.myPeerId);
  // Phone: me first, then the living, the dead last.
  const isMe = e => e.peer_id === state.myPeerId, isDead = e => (e.life ?? 0) <= 0 || isGone(e);
  const rosterList = IS_MOBILE_UI ? [...state.entities].sort((a, b) => (isMe(b) - isMe(a)) || (isDead(a) - isDead(b))) : state.entities;
  for (const e of rosterList) {
    if (hiddenFromMe(e)) continue;   // Invisibility: an invisible enemy is not listed
    const row = document.createElement('div');
    const expanded = _expandedRosterIds.has(e.peer_id);
    row.className = `ros ${sameSide(e) ? 'ally' : 'enemy'} ${sideOfAlliance(e.alliance) === 'C' ? 'team-c' : sideOfAlliance(e.alliance) === 'D' ? 'team-d' : ''} ${e.life > 0 ? '' : 'dead'} ${isGone(e) ? 'gone' : ''} ${activeFilter === e.peer_id ? 'filter-active' : ''} ${expanded ? 'expanded' : ''}`;
    row.dataset.peerId = e.peer_id;
    const srcTag = (e.source_id || e.sourceId || '').split('_').slice(1, 3).join(' ');
    const tier = e.tier && e.tier !== 'self' ? ` · ${e.tier === 'strong' ? 'in contact' : e.tier}` : '';
    const res = resOf(e);
    const thumb = res?.portrait?.path ? `<img class="thumb" src="${assetUrl(res.portrait.path)}" alt="">`
      : res?.sprites?.info?.path ? `<img class="thumb info" src="${assetUrl(res.sprites.info.path)}" alt="">` : '';
    let statTokens = [];
    try { statTokens = JSON.parse(e.stat_tokens_json || '[]'); } catch {}
    // Rule 12 dice over / under a stat show as the modifier next to the base value.
    const stat = (flat, key) => {
      const v = e[flat] ?? e.stats?.[key];
      if (!Number.isFinite(v)) return '—';
      const mod = statTokens.filter(t => t.stat === key).reduce((a, t) => a + t.value, 0);
      const bld = buildingStatOf(e, key);
      const tile = tileStatOf(e, key);
      // ∀ Awake (2026-12-11: "its ability does not work" — the lend counted in the resolver but showed nowhere)
      let lend = 0; try { lend = Number(JSON.parse(e.awake_lend_json || 'null')?.stats?.[key]) || 0; } catch {}
      return `${mod ? `${v}${mod > 0 ? '+' : '−'}${Math.abs(mod)}` : v}${bld ? `+${bld}⌂` : ''}${tile ? `+${tile}◆` : ''}${lend ? `+${lend}☀` : ''}`;
    };
    const lost = e.lost_actions > 0 ? `<span class="pill perm" title="lost actions">⏳ ${e.lost_actions}</span>` : '';
    let pens = [];
    try { pens = JSON.parse(e.elem_pen_json || '[]'); } catch {}
    const countered = pens.map(t => `${t.elem.replace(/^elem_/, '')} −${t.amount}`);
    const allPerms = (e.permanents_csv || '').split(',').filter(Boolean);
    const cls = allPerms.find(s => s.startsWith('class_'));
    let permPower = {};
    try { permPower = JSON.parse(e.perm_power_json || '{}') || {}; } catch {}
    // Every permanent shows the die it was placed with — what an enemy's emission has to beat (Rule 24).
    const mine = e.peer_id === state.myPeerId;
    const isAllyRow = !mine && sameSide(e) && e.life > 0;
    const isEnemyRow = !mine && !sameSide(e) && e.life > 0;
    // Phylactery pick: an enemy's permanents become clickable (class cards excepted).
    const permPills = isEnemyRow && state.phylacteryMode;
    // Monster natural permanents stand in copies (perm_copies_json, rule_monster_natural_permanents): "earthquake ×2 ⚄6".
    let permCopies = {};
    try { permCopies = JSON.parse(e.perm_copies_json || '{}') || {}; } catch {}
    const permLabel = s => `${s.replace(/^(skill|effect)_/, '').replace(/_/g, ' ')}${permCopies[s] > 1 ? ` ×${permCopies[s]}` : ''}${permPower[s] ? ` ⚄${permPower[s]}` : ''}`;
    const perms = allPerms.filter(s => !s.startsWith('class_')).map(s => permPills
      ? `<span class="pill perm clickable${state.queuedPhylactery?.peer_id === e.peer_id && state.queuedPhylactery?.perm === s ? ' active' : ''}" data-perm="${s}" title="Phylactery — shatter ${permLabel(s)} at the end of this action">💀 ${permLabel(s)}</span>`
      : permLabel(s));
    // Spirit Link: the queued Spirit Link takes the ally stat clicked here.
    const linkPick = isAllyRow && state.queuedEffect !== null && !!state.hand[state.queuedEffect]?.takes_link;
    const pill = (cls, key, label, flat) => {
      const on = (mine && state.destroy?.stat === key) || (linkPick && state.queuedLink?.peer_id === e.peer_id && state.queuedLink?.stat === key);
      const title = mine ? `${label} — click to emit ${label} against the closest enemy's ${label} tokens (Rule 24)` : linkPick ? `${label} — click to link this stat to yours (Spirit Link)` : label;
      return `<span class="pill ${cls}${mine || linkPick ? ' clickable' : ''}${on ? ' active' : ''}" data-stat="${key}" title="${title}">${on ? (mine ? '⚒ ' : '🔗 ') : ''}${label[0] === 'W' && label.length > 5 ? 'Wi' : label[0]} ${stat(flat, key)}</span>`;
    };
    const permIds = (e.permanents_csv || '').split(',').filter(Boolean);
    // Temporary permanents (2026-12-05): a broken Fortress' bonus — stacks on the stat, power = its value; an enemy's is
    // tapped to aim my emission of that stat at it (Rule 24); destroyed it is simply gone.
    const tempPills = statTokens.filter(t => t.temp && t.value > 0).map(t => {
      const aimed = state.destroy?.perm === t.id && state.destroy?.owner === e.peer_id;
      const sn = t.stat ? t.stat[0].toUpperCase() + t.stat.slice(1) : '?';
      return `<span class="pill perm temp-perm${isEnemyRow ? ' clickable' : ''}${aimed ? ' active' : ''}" data-temp="${escHtml(t.id)}" data-temp-stat="${escHtml(t.stat || '')}" title="${escHtml(t.label || 'Fortress')} — temporary permanent: ${sn} +${t.value} (power ${t.value})${isEnemyRow ? '. Tap to emit your ' + sn + ' at it (Rule 24)' : ''}">${aimed ? '⚒ ' : '🏰 '}${escHtml(sn)} +${t.value}</span>`;
    }).join('');
    const headQR = `(${e.tile_q ?? e.tile?.q},${e.tile_r ?? e.tile?.r})`;
    // Spirit links held, afflictions suffered (Sleep / Confusion), traps laid (count only — face down).
    let links = [], afflictions = [], traps = [];
    try { links = JSON.parse(e.links_json || '[]'); } catch {}
    try { afflictions = JSON.parse(e.afflictions_json || '[]'); } catch {}
    try { traps = JSON.parse(e.traps_json || '[]'); } catch {}
    const nameOf = id => state.entities.find(p => p.peer_id === id)?.name || peerShort(id);
    const extraPills = [
      links.length && allPerms.some(id => fxUi(id).link) ? `<span class="pill perm" title="Spirit Link">🔗 ${links.map(l => `${nameOf(l.from)} ${l.stat}`).join(', ')}</span>` : '',
      // one pill per affliction (2026-12-23, user: "when I have an Ember Weaver fear I cannot click it in order to try to
      // point by removing it"): a tap aims my Rule 24 emission at the permanent its holder keeps it with
      ...afflictions.map(a => `<span class="pill perm aff clickable" data-aff="${escHtml(a.effect_id)}" data-aff-by="${escHtml(a.by || '')}" title="afflicted by ${escHtml(nameOf(a.by))} — tap: emit at its ${escHtml(a.effect_id.replace(/^effect_/, '').replace(/_/g, ' '))} (Rule 24, next to it)">😵 ${escHtml(a.effect_id.replace(/^effect_/, ''))} by ${escHtml(nameOf(a.by))}</span>`),
      traps.length ? `<span class="pill perm" title="${mine ? traps.map(t => `${t.effect_id.replace(/^effect_/, '')} at (${t.q},${t.r})`).join(', ') : 'traps laid (face down)'}">🪤 ${traps.length}</span>` : '',
    ].join('');
    // Class card (user ruling 2026-10-30): every unit shows its class with one chip per colour (the stat group of
    // its elements); a colour an enemy struck down is en-gray; an archived class is all gray. An adjacent enemy's
    // chip is clicked twice to aim this action's emission at that colour (needs a die of 6).
    const classId = e.class_id || cls || null;
    const classPill = (() => {
      if (!classId) return '';
      const colours = state.classColours?.[classId] || {};
      const down = new Set(String(e.class_down_csv || '').split(',').filter(Boolean));
      const archived = !!Number(e.class_archived);
      const tapped = !!Number(e.class_tapped);
      const canStrike = isEnemyRow && !archived && hexDistanceTo(e) <= 1;
      const chips = Object.keys(colours).map(st => {
        const isDown = archived || down.has(st);
        const armed = state.classStrike?.peer_id === e.peer_id && state.classStrike?.stat === st;
        const queued = state.destroy?.class === e.peer_id && state.destroy?.stat === st;
        const label = st === 'will' ? 'Wi' : st[0].toUpperCase();
        const title = isDown ? `${st} colour struck down` : canStrike ? `${st} colour (${colours[st].map(x => x.replace('elem_', '')).join('/')}) — click twice to emit against it (needs a 6)` : `${st} colour: ${colours[st].map(x => x.replace('elem_', '')).join('/')}`;
        return `<span class="chip ${st}${isDown ? ' down' : ''}${canStrike && !isDown ? ' clickable' : ''}${armed ? ' armed' : ''}${queued ? ' active' : ''}" data-class-stat="${st}" title="${title}">${queued ? '⚒' : ''}${label}</span>`;
      }).join('');
      const nm = classId.replace(/^class_/, '').replace(/_/g, ' ');
      const state_ = archived ? ' · archived' : tapped ? ' · tapped' : '';
      const pillTitle = `${nm[0].toUpperCase()}${nm.slice(1)}${state_} — ${state.classTexts?.[classId] || 'class'}\nStats: ${classStatsLine(classId, colours)}`.replace(/"/g, '&quot;');
      return `<span class="pill cls${archived ? ' archived' : ''}" data-class="${classId}" title="${pillTitle}">⚜ ${nm}${effectSourceBadge(classId, { compact: true })}${tapped && !archived ? ' ⟳' : ''} ${chips}</span>`;   // CH: a foreign class shows its branch
    })();
    // C1 ruling 2026-11-16 (Necromancer "destroy reanimated"): a unit a class raised shows its Harmony / Concentration;
    // an adjacent enemy's chip (one click) aims this action's Will emission at it — a 6 strikes it, both struck → destroyed.
    const reanimPill = (() => {
      if (!e.raised_by) return '';
      // Phase 5: the struck elements = <raised_by>.down of the unit's class state; which elements / die = the raiser's
      // data.destroy_reanimated (class_ui reanim).
      const down = new Set(classStateNs(e.class_state_json, e.raised_by).down || []);
      const rc = state.classUi?.[e.raised_by]?.reanim || { elements: ['elem_harmony', 'elem_concentration'], die: 6 };
      const elName = (el) => el.replace('elem_', '');
      const can = isEnemyRow && hexDistanceTo(e) <= 1 && (e.life ?? 0) > 0;
      const chips = rc.elements.map(el => {
        const isDown = down.has(el), queued = state.destroy?.reanimated === e.peer_id && state.destroy?.elem === el;
        const title = isDown ? `${elName(el)} struck` : can ? `${elName(el)} — click to emit Will against it (needs a ${rc.die})` : elName(el);
        return `<span class="chip will${isDown ? ' down' : ''}${can && !isDown ? ' clickable' : ''}${queued ? ' active' : ''}" data-reanim-elem="${el}" title="${title}">${queued ? '⚒' : ''}${elName(el)[0].toUpperCase()}</span>`;
      }).join('');
      const names = rc.elements.map(el => elName(el)[0].toUpperCase() + elName(el).slice(1));
      return `<span class="pill cls" title="reanimated by ${escHtml(String(e.raised_by).replace(/^class_/, ''))} — strike ${names.join(' and ')} with a ${rc.die} (any order, separate actions) to destroy it">☠ ${chips}</span>`;
    })();
    const team = teamLabel(e);
    const teamClass = /Team|You/.test(team) ? 'team-own' : team === 'Monster' || team === 'Enemy' ? 'team-foe' : 'team-ally';
    row.innerHTML = `<button type="button" class="ros-filter" title="filter the event log on this peer${activeFilter === e.peer_id ? ' (currently active)' : ''}" data-filter="1">⛬</button>${thumb}<span class="txt"><span class="nm">${escHtml(e.name)}</span><span class="ros-tags">${e.ruler_of ? `<span class="ros-builder" title="${escHtml(e.ruler_of)} (chosen at 90 % relationship)">👑 ${escHtml(String(e.ruler_of).split('; ')[0].split(' of ')[0])}</span>` : ''}${alignmentTagHtml(e)}${comboTagHtml(e)}${e.team_name ? `<span class="team-name" title="profile team">${escHtml(e.team_name)} team</span>` : ''}<span class="team" title="ally"></span>${unattendedTagsHtml(e)}</span>
      <span class="st">${escHtml(srcTag)} · hp ${e.life}/${e.life_max || e.lifeMax} · ${headQR}${escHtml(tier)}</span>
      <span class="stats">
        ${pill('v', 'vitality', 'Vitality', 'stat_vitality')}
        ${pill('w', 'world', 'World', 'stat_world')}
        ${pill('m', 'matter', 'Matter', 'stat_matter')}
        ${pill('wi', 'will', 'Will', 'stat_will')}
        ${classPill}${reanimPill}
        ${lost}${countered.length ? `<span class="pill perm" title="countered this turn">✨ ${countered.join(', ')}</span>` : ''}${tempPills}${extraPills}
      </span>
      ${permIds.length ? '<div class="perm-cards" data-count="' + permIds.length + '"></div>' : ''}
      </span>`;
    const teamBadge = row.querySelector('.team');
    teamBadge.classList.add(teamClass);
    teamBadge.textContent = team;
    if (IS_MOBILE_UI) {
      const max = Math.max(1, e.life_max || e.lifeMax || 1), life = Math.max(0, e.life ?? 0);
      const bar = document.createElement('span');
      bar.className = `hpbar${life <= 0 ? ' dead' : life / max <= 0.34 ? ' low' : ''}`;
      bar.innerHTML = `<i style="width:${Math.round(100 * Math.min(1, life / max))}%"></i><b>${life <= 0 ? '☠ dead' : isGone(e) ? '⌛ gone' : `${life}/${max}`}</b>`;
      row.querySelector('.txt').appendChild(bar);
    } else if (isGone(e)) {
      const pill = document.createElement('span');
      pill.className = 'pill gone';
      pill.title = 'no word from this peer for over 90 s — its process has most likely stopped';
      pill.textContent = '⌛ gone';
      row.querySelector('.txt').appendChild(pill);
    }
    // Build the permanents stack as real SkillCard DOM, not innerHTML strings
    // — the icon canvas has to be a live node so the sprite paints into it.
    if (permIds.length) {
      const stack = row.querySelector('.perm-cards');
      // Over six permanents (user 2026-11-27, was three): default-collapse into a chevron that expands
      // in place. Keeps the roster scannable while still a click away from
      // the full stack.
      const collapsed = permIds.length > 6;
      if (collapsed) stack.classList.add('collapsed');
      // Pass the point-buy die per card so a corner badge shows next to the
      // icon (Rule 12/24). Class cards keep their chip-based colour UI.
      const stackItems = permIds.map(pid => ({
        id: pid,
        powerBadge: pid.startsWith('class_') ? null : (permPower[pid] || null),
      }));
      fillSkillCardStack(stack, stackItems, { variant: 'strip', badge: 'perm' });
      // Every permanent card (mine or anyone's): a tap shows what it is (user 2026-12-01). On an enemy's, a second tap
      // within 450 ms (a double tap / double-click — tracked here, not by 'dblclick', since the roster re-renders
      // between the two taps) emits my best stat of that permanent's elements at it (Rule 24 point-buy); the peer
      // aims it at the closest adjacent enemy, so the enemy must stand next to my hero.
      for (const node of stack.querySelectorAll('.skill-card')) {
        const pid = node.dataset.id;
        if (!pid) continue;
        const enemyPerm = isEnemyRow && !pid.startsWith('class_');
        const stats = enemyPerm ? permStats(pid) : [];
        if (enemyPerm) {
          node.classList.add('enemy-perm');
          if (state.destroy?.perm ? state.destroy.perm === pid && state.destroy.owner === e.peer_id : stats.length && state.destroy?.stat && stats.includes(state.destroy.stat)) node.classList.add('destroy-queued');
        }
        node.addEventListener('click', (ev) => {
          ev.stopPropagation();
          // One tap (user 2026-12-05): on an enemy's permanent it aims my Rule 24 emission at it (again: withdrawn);
          // the info card shows either way. A double tap / double-click reports once (the phone's tap is also a click).
          const key = `${e.peer_id}|${pid}`, now = performance.now();
          const repeat = rosterPermTap.key === key && now - rosterPermTap.at < 350;
          rosterPermTap = { key, at: now };
          if (repeat) return;
          if (enemyPerm) destroyRosterPerm(e, pid, stats);
          showPermInfo(e, pid, enemyPerm ? stats : null, ev.clientX, ev.clientY);
        });
      }
      if (collapsed) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'perm-toggle';
        toggle.textContent = `+${permIds.length - 6} more…`;
        toggle.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const isOpen = stack.classList.toggle('open');
          toggle.textContent = isOpen ? 'collapse' : `+${permIds.length - 6} more…`;
        });
        stack.appendChild(toggle);
      }
    }
    // Clicking a roster row toggles the log filter on that peer; clicking one
    // of MY stat pills queues a Rule 24 emission with that stat instead; an
    // ally stat pill links it (Spirit Link); an enemy perm pill names it (Phylactery).
    row.addEventListener('click', (ev) => {
      // Skill cards inside this row shouldn't toggle the log filter when the
      // user is reading one — only the empty region / name counts.
      if (ev.target.closest('.skill-card') || ev.target.closest('.perm-toggle')) return;
      const affEl = ev.target.closest('[data-aff]');
      if (affEl) {
        ev.stopPropagation();
        const h = state.entities.find(p => p.peer_id === affEl.dataset.affBy), pid = affEl.dataset.aff;
        if (!h) { logUI(`⚒ ${pid.replace(/^effect_/, '')}: its holder is not in view`, 'phase'); return; }
        destroyRosterPerm(h, pid, permStats(pid)); showPermInfo(h, pid, permStats(pid), ev.clientX, ev.clientY);
        return;
      }
      const tempEl = ev.target.closest('[data-temp]');
      if (tempEl) { ev.stopPropagation(); if (isEnemyRow) destroyRosterPerm(e, tempEl.dataset.temp, [tempEl.dataset.tempStat].filter(Boolean), `${tempEl.dataset.tempStat} Fortress bonus`); return; }
      // The portrait: centre the map on that unit (my own = follow my hero again) — user 2026-12-01.
      if (ev.target.closest('.thumb')) {
        if (mine) rendererRef?.recentre();
        else if (Number.isInteger(e.tile_q) && Number.isInteger(e.tile_r)) rendererRef?.centreOn(e.tile_q, e.tile_r);
      }
      // An enemy class colour chip: first click arms it, the second sends the strike (destroy with class + elem).
      const chipEl = ev.target.closest('.chip.clickable');
      if (chipEl && isEnemyRow && chipEl.dataset.reanimElem) {   // C1 ruling 2026-11-16: a reanimated unit's element
        ev.stopPropagation();
        if (state.locked) return;
        const elem = chipEl.dataset.reanimElem;
        uilog('reanim-strike', { detail: `${e.peer_id} ${elem}` });
        send({ kind: 'destroy', stat: 'will', reanimated: e.peer_id, elem });
        cancelPathJourney('manual pick');
        logUI(`⚒ emit Will against ${e.name}'s ${elem.replace('elem_', '')} — a die of 6 strikes it; both struck destroy the reanimated unit`, 'phase');
        return;
      }
      if (chipEl && isEnemyRow && chipEl.dataset.classStat) {
        ev.stopPropagation();
        if (state.locked) return;
        const st = chipEl.dataset.classStat;
        if (state.classStrike?.peer_id === e.peer_id && state.classStrike?.stat === st) {
          const elem = (state.classColours?.[classId]?.[st] || [])[0] || null;
          state.classStrike = null;
          uilog('class-strike', { detail: `${e.peer_id} ${st}` });
          send({ kind: 'destroy', stat: st, class: e.peer_id, elem });
          cancelPathJourney('manual pick');
          logUI(`⚒ emit ${st} against ${e.name}'s class colour — a die of 6 strikes it down`, 'phase');
        } else {
          state.classStrike = { peer_id: e.peer_id, stat: st };
          logUI(`click ${e.name}'s ${st} chip once more to aim this action's emission at it`, 'phase');
          renderRoster();
        }
        return;
      }
      const pillEl = ev.target.closest('.pill.clickable');
      if (pillEl && mine && pillEl.dataset.stat && state.queuedEffect !== null && state.hand[state.queuedEffect]?.takes_elem) {
        // general_ux_tokens: the token element for the queued cast (Artifice) — cycle the clicked stat's elements.
        ev.stopPropagation();
        if (state.locked) return;
        // Fossilization (elem_choice): only its Earth / Vitality alternatives — the Matter pill gives Earth.
        const only = state.hand[state.queuedEffect]?.elem_choice;
        const elems = Object.keys(ELEM_STAT).filter(el => ELEM_STAT[el] === pillEl.dataset.stat && (!only || only.includes(el)));
        if (!elems.length) return;
        const cur = elems.indexOf(state.queuedElem);
        const next = cur >= 0 && cur < elems.length - 1 ? elems[cur + 1] : cur === elems.length - 1 ? state.queuedElem : elems[0];   // last one again → cleared (peer toggles)
        uilog('elem', { detail: next });
        send({ kind: 'elem', elem: next });
        return;
      }
      if (pillEl && mine) {
        ev.stopPropagation();
        if (state.locked) return;
        uilog('destroy', { detail: pillEl.dataset.stat });
        send({ kind: 'destroy', stat: pillEl.dataset.stat });
        cancelPathJourney('manual pick');
        return;
      }
      if (pillEl && pillEl.dataset.stat && linkPick) {
        ev.stopPropagation();
        if (state.locked) return;
        uilog('link', { detail: `${e.peer_id} ${pillEl.dataset.stat}` });
        send({ kind: 'link', peer_id: e.peer_id, stat: pillEl.dataset.stat });
        logUI(`Spirit Link → ${e.name}'s ${pillEl.dataset.stat}`, 'phase');
        return;
      }
      if (pillEl && pillEl.dataset.perm && permPills) {
        ev.stopPropagation();
        if (state.locked) return;
        uilog('phylactery', { detail: `${e.peer_id} ${pillEl.dataset.perm}` });
        send({ kind: 'phylactery', peer_id: e.peer_id, perm: pillEl.dataset.perm });
        state.phylacteryMode = false;
        logUI(`💀 Phylactery → ${e.name}'s ${pillEl.dataset.perm.replace(/^(skill|effect)_/, '')} shatters at the end of this action`, 'phase');
        return;
      }
      // The funnel chip in the row corner is the dedicated filter action; a
      // bare click on the row toggles the detail view (collapsed → expanded).
      if (ev.target.closest('.ros-filter')) {
        ev.stopPropagation();
        setLogFilter(activeFilter === e.peer_id ? null : e.peer_id);
        return;
      }
      if (_expandedRosterIds.has(e.peer_id)) _expandedRosterIds.delete(e.peer_id);
      else _expandedRosterIds.add(e.peer_id);
      row.classList.toggle('expanded');
    });
    el.appendChild(row);
  }
}

// HUD hero card (own portrait) + hover card for whichever unit the cursor is
// over. Both read the entity's `resources` block; nothing is shown when the
// mapping has no art for it.
let heroCardKey = null;
// Shortest honest label for the elements my next action will put out this
// round, so the status line answers "what am I emitting?" at a glance.
// Picks are summed across:
//  - queued effect / effect2 / chain: their element_cost (glyphs);
//  - a declared Posture / Empty Posture (both emit one element);
//  - class riders that turn an Attack / Move into an emission (Reaver A, Monk M);
//  - a queued Rule 24 destroy intent: the stat whose element is pointed at an enemy.
// Returns '' when nothing emits this action, so the row stays hidden.
function myEmissionPreview() {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  if (!me) return '';
  const parts = [];
  const idxs = [state.queuedEffect, state.queuedEffect2, ...state.queuedChain].filter(i => i != null);
  for (const i of idxs) {
    const c = state.hand[i];
    const g = elemGlyphsOf(c?.element_cost);
    if (g) parts.push(g);
  }
  const q0 = state.queued[0];
  const classId = (me.permanents_csv || '').split(',').find(s => s.startsWith('class_')) || me.class_id || '';
  const pickCode = q0 === 'EMPTY'
    ? emptySlotCode()
    : (typeof q0 === 'number' ? state.hand[q0]?.code : null);
  const pickEmits = pickCode === 'P' || pickCode === 'EP'
    || (!!classId && clsEmits(pickCode));   // C1 ruling 2026-11-16 (Reaver A, Barbarian B, Monk M / EM)
  if (pickEmits && !idxs.length) parts.push('✺');
  if (state.destroy?.stat) parts.push(`⚒ ${state.destroy.stat}`);
  return parts.join(' · ');
}
function renderHeroCard() {
  const card = document.getElementById('hero-card');
  if (!card) return;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  const res = me ? resOf(me) : null;
  const emit = myEmissionPreview();
  const key = me ? `${me.peer_id}|${res ? 1 : 0}|${res?.portrait?.path || ''}|${me.life}|${sounds.muted ? 1 : 0}|${emit}` : null;
  if (key === heroCardKey) return;
  heroCardKey = key;
  if (!me || !res) { card.hidden = true; return; }
  card.hidden = false;
  const img = card.querySelector('img');
  const src = res.portrait?.path ? assetUrl(res.portrait.path) : res.sprites?.info?.path ? assetUrl(res.sprites.info.path) : '';
  if (img.getAttribute('src') !== src) img.src = src;
  img.classList.toggle('info', !res.portrait?.path);
  card.querySelector('.hero-name').textContent = me.name;
  card.querySelector('.hero-sub').textContent = `${res._entryName || ''} · as ${res.wbc3_name || '?'}${res.wbc3_race ? ` (${res.wbc3_race})` : ''}`;
  card.querySelector('.hero-hp').textContent = `hp ${me.life}/${me.life_max}`;
  const emitEl = card.querySelector('.hero-emit');
  if (emitEl) { emitEl.textContent = emit ? `emitting ${emit}` : ''; emitEl.hidden = !emit; }
  card.querySelector('.hero-mute').textContent = sounds.muted ? '🔇 muted (M)' : '🔊 sound on (M)';
}
// Shared stat line builder — same shape as the roster row so the two surfaces
// render identical pills.
function statPillsHtml(e) {
  const stat = (flat, key) => {
    const v = e[flat] ?? e.stats?.[key];
    if (!Number.isFinite(v)) return '—';
    const b = buildingStatOf(e, key);
    // Stat tokens (Artifice, a broken Fortress …) as the roster shows them: base±tokens.
    const mod = statTokenSumOf(e, key);
    const base = mod ? `${v}${mod > 0 ? '+' : '−'}${Math.abs(mod)}` : v;
    const tile = tileStatOf(e, key);
    const tileHtml = tile ? `<b class="tile-plus" title="bonus tile token(s) under it (Fossilization, Ice Blast, Artifice, a world feature …)">+${tile}◆</b>` : '';
    return b ? `${base}<b class="bld-plus" title="the building under it">+${b}⌂</b>${tileHtml}` : `${base}${tileHtml}`;
  };
  return `
    <span class="pill v"  title="Vitality">V ${stat('stat_vitality', 'vitality')}</span>
    <span class="pill w"  title="World">W ${stat('stat_world', 'world')}</span>
    <span class="pill m"  title="Matter">M ${stat('stat_matter', 'matter')}</span>
    <span class="pill wi" title="Will">Wi ${stat('stat_will', 'will')}</span>`;
}

// Floating skill-card overlay above revealing units. Mirrors the canvas-side
// floating-icon strip but as full DOM cards — same clock, same actors. Pure
// view: it reads state.ui.revealBadges / state.entities and renders into a
// fixed overlay layer; it never mutates game state.
let _revealEls = new Map();   // peerId -> HTMLElement
function renderRevealOverlay() {
  const layer = document.getElementById('skill-reveal-layer');
  const canvas = document.getElementById('stage');
  if (!layer || !canvas || !rendererRef) return;
  const now = performance.now();
  const badges = state.ui.revealBadges || {};
  const rect = canvas.getBoundingClientRect();
  const z = rendererRef.zoom();
  const origin = rendererRef.toWorld(0, 0);

  const liveIds = new Set();
  for (const [pid, badge] of Object.entries(badges)) {
    if (!badge) continue;
    const t = (now - badge.startAt) / badge.duration;
    if (t >= 1) continue;
    const e = state.entities.find(x => x.peer_id === pid);
    if (!e || !Number.isInteger(e.tile_q) || !Number.isInteger(e.tile_r)) continue;
    liveIds.add(pid);

    // Build only once per reveal; animate opacity + rise via CSS variable.
    let el = _revealEls.get(pid);
    if (!el || el.dataset.startAt !== String(badge.startAt)) {
      if (el) el.remove();
      el = document.createElement('div');
      el.className = 'reveal-overlay';
      el.dataset.peerId = pid;
      el.dataset.startAt = String(badge.startAt);
      // Chip row at the top: "[EM + A + ✦BT + ✦Po]" — matches the canvas text.
      const chip = document.createElement('div');
      chip.className = 'reveal-chip';
      chip.classList.toggle('self', pid === state.myPeerId);
      chip.classList.toggle('enemy', !sameSide(e));
      chip.textContent = `[${badge.text}]`;
      el.appendChild(chip);
      if (Array.isArray(badge.skills) && badge.skills.length) {
        const stack = document.createElement('div');
        stack.className = 'reveal-skill-stack';
        fillSkillCardStack(stack, badge.skills, { variant: 'reveal' });
        el.appendChild(stack);
      }
      layer.appendChild(el);
      _revealEls.set(pid, el);
    }

    // Fade + rise on the badge's own clock. Only drive opacity + translate —
    // the DOM contents don't change frame to frame.
    const alpha = t < 0.75 ? 1 : Math.max(0, 1 - (t - 0.75) / 0.25);
    const rise = 10 * t;
    const w = rendererRef.tilePx(e.tile_q, e.tile_r);
    const cx = (w.x - origin.x) * z + rect.left;
    const cy = (w.y - origin.y) * z + rect.top;
    el.style.opacity = String(alpha);
    el.style.transform = `translate(-50%, calc(-100% - ${rise}px))`;
    el.style.left = `${cx}px`;
    el.style.top = `${cy - 72}px`;
  }
  // Drop overlays whose badge has expired or whose entity vanished.
  for (const [pid, el] of _revealEls) {
    if (!liveIds.has(pid)) { el.remove(); _revealEls.delete(pid); }
  }
}

// Element emission overlay — a small chip with the element's icon, name and a
// one-line description that rises above the unit and fades out. Reads
// state.ui.emitBadges set by the reveal handler; shares its clock pattern
// with renderRevealOverlay() so motion is consistent.
const _emitEls = new Map();
function renderElementEmitOverlay() {
  const layer = document.getElementById('element-emit-layer');
  const canvas = document.getElementById('stage');
  if (!layer || !canvas || !rendererRef) return;
  const now = performance.now();
  const badges = state.ui.emitBadges || {};
  const rect = canvas.getBoundingClientRect();
  const z = rendererRef.zoom();
  const origin = rendererRef.toWorld(0, 0);
  const liveIds = new Set();
  for (const [pid, badge] of Object.entries(badges)) {
    if (!badge) continue;
    const t = (now - badge.startAt) / badge.duration;
    if (t <= 0 || t >= 1) continue;
    const el = badge.element ? elementById.get(badge.element) : null;
    if (!el && !badge.pills?.length) continue;
    const e = state.entities.find(x => x.peer_id === pid);
    if (!e || !Number.isInteger(e.tile_q) || !Number.isInteger(e.tile_r)) continue;
    liveIds.add(pid);
    let node = _emitEls.get(pid);
    if (!node || node.dataset.key !== `${badge.element}|${badge.startAt}`) {
      if (node) node.remove();
      node = document.createElement('div');
      node.className = 'element-emit-overlay';
      node.dataset.peerId = pid;
      node.dataset.key = `${badge.element}|${badge.startAt}`;
      const src = el?.iconPath ? assetUrl(el.iconPath) : '';
      const pills = (badge.pills || []).map(p => `<span class="ee-pill ${p.cls}">${escHtml(p.text)}${p.html || ''}</span>`).join('');
      node.innerHTML = `
        ${pills ? `<div class="ee-pills">${pills}</div>` : ''}
        ${el ? `${src ? `<img class="ee-icon" src="${escHtml(src)}" alt="">` : '<span class="ee-glyph">◉</span>'}
        <div class="ee-body">
          <div class="ee-name">${escHtml(el.name)}</div>
          <div class="ee-sub">${escHtml(el.shortDesc)}</div>
        </div>` : ''}`;
      node.classList.toggle('pills-only', !el);
      node.classList.toggle('failed', (badge.pills || []).some(p => p.cls === 'fail'));
      node.style.setProperty('--ee-tint', el ? elementTint(el.colorHint) : '#ffe66e');
      layer.appendChild(node);
      _emitEls.set(pid, node);
    }
    // Rise + fade on the badge's own clock (steeper fade in the last third).
    const alpha = t < 0.65 ? 1 : Math.max(0, 1 - (t - 0.65) / 0.35);
    const rise = 16 * t;
    const w = rendererRef.tilePx(e.tile_q, e.tile_r);
    const cx = (w.x - origin.x) * z + rect.left;
    const cy = (w.y - origin.y) * z + rect.top;
    node.style.opacity = String(alpha);
    node.style.transform = `translate(-50%, calc(-100% - ${rise}px))`;
    node.style.left = `${cx}px`;
    node.style.top = `${cy - 44}px`;
  }
  for (const [pid, node] of _emitEls) {
    if (!liveIds.has(pid)) { node.remove(); _emitEls.delete(pid); }
  }
}

// Rebuilding the hover card innerHTML every mousemove would thrash the DOM;
// instead, re-render on identity + state changes only, and let the mouse move
// just reposition. The key is `pid|objKey|life|perms|hand`.
let _hoverCardKey = null;
// First-paint: when the entity-extras catalog lands after the user has already
// hovered a unit, the card is still rendered without the extra chips/info.
// Invalidate the cached key so the next mousemove rebuilds with the new data.
onEntityExtraReady(() => { _hoverCardKey = null; });
// A unit's info (portrait, hp, stats, class, permanents, my held skills): the hover card's body, also shown inside the
// talk card of a unit I lead / a friendly hero (user 2026-12-01: the commands dialogue had hidden its stats and class).
function fillUnitCard(card, p) {
  const keepScroll = card.scrollTop;   // (a rebuild while I read a long card on the phone keeps my place — 2026-12-23)
  const res = resOf(p);
    const sub = res ? `${res._entryName || ''}${res.wbc3_name ? ' · ' + res.wbc3_name : ''}${res.wbc3_race ? ' (' + res.wbc3_race + ')' : ''}` : (p.source_id || '');
    const srcPath = res?.sprites?.info?.path || res?.portrait?.path || '';
    const src = srcPath ? assetUrl(srcPath) : '';
    const tier = p.tier && p.tier !== 'self' ? (p.tier === 'strong' ? 'in contact' : p.tier) : '';
    const permIds = String(p.permanents_csv || '').split(',').filter(Boolean);
    // Only our own hand is public; show held skills for the self card only.
    const isSelf = p.peer_id === state.myPeerId;
    const heldSkillIds = isSelf ? state.hand.filter(c => isSkill(c)).map(c => c.skill_id) : [];
    // Richer post-merge detail: tags, combo, adept element, actions/round,
    // innate effect (creatures), one-sentence logic summary. Each piece is
    // optional so an older entry still produces a sensible card.
    const extra = entityExtraById.get(sourceIdOf(p)) || null;
    const chips = [];
    const classId = (p.permanents_csv || '').split(',').find(s => s.startsWith('class_'));
    if (classId) chips.push({ cls: 'cls', text: '⚜ ' + classId.replace(/^class_/, '').replace(/_/g, ' ') });
    for (const t of extra?.tags || []) chips.push({ cls: 'tag', text: t });
    const info = [];
    if (extra?.combo) info.push('combo ' + extra.combo.join(' · '));
    if (extra?.adept_element) info.push(extra.adept_element.replace(/^elem_/, '') + ' adept');
    if (Number.isFinite(extra?.actions_per_round)) info.push(extra.actions_per_round + '/round');
    if (extra?.innate_effect_text) info.push(extra.innate_effect_text);
    const logic = extra?.logicDesc || '';
    // B2: full class block (portrait + name + description). Rendered under
    // the chips when the entity owns a class_* permanent and the catalog
    // has resolved. The chip row above still shows the ⚜ slug summary.
    const classEntry = classId ? classById.get(classId) : null;
    const classIconPath = classEntry && (classEntry.iconPath || classEntry.portraitPath || classEntry.infoPath);
    const classIconSrc = classIconPath ? assetUrl(classIconPath) : '';
    const classText = (classId && state.classTexts?.[classId]) || classEntry?.description || '';
    const classStats = classId ? classStatsLine(classId) : '';
    const classDescAbbrev = classText ? abbreviate(classText, 220) + (classStats ? ` — stats: ${classStats}` : '') : '';
    const classBlockHtml = classEntry ? `
      <div class="hc-class">
        ${classIconSrc ? `<img class="hc-class-icon" src="${escHtml(classIconSrc)}" alt="">` : ''}
        <div class="hc-class-body">
          <div class="hc-class-name">⚜ ${escHtml(classEntry.name)}</div>
          ${classDescAbbrev ? `<div class="hc-class-desc">${escHtml(classDescAbbrev)}</div>` : ''}
        </div>
      </div>` : '';
    card.innerHTML = `
      <div class="hc-head">
        ${src ? `<img class="hc-thumb" src="${escHtml(src)}" alt="">` : ''}
        <div class="hc-meta">
          <div class="hc-name">${escHtml(p.name)}${p.team_name ? ` <span class="team-name">${escHtml(p.team_name)} team</span>` : ''}</div>
          <div class="hc-sub">${escHtml(sub)}</div>
          <div class="hc-hp">hp ${p.life}/${p.life_max} · ${escHtml(p.alliance || '')}${p.life <= 0 ? ' · dead' : ''}${tier ? ' · ' + escHtml(tier) : ''}</div>
          <div class="hc-coords">(${p.tile_q ?? '—'}, ${p.tile_r ?? '—'})</div>
        </div>
      </div>
      <div class="hc-stats">${statPillsHtml(p)}</div>
      ${chips.length ? `<div class="hc-chips">${chips.map(c => `<span class="hc-chip ${c.cls}">${escHtml(c.text)}</span>`).join('')}</div>` : ''}
      ${classBlockHtml}
      ${info.length ? `<div class="hc-info">${info.map(escHtml).join(' · ')}</div>` : ''}
      ${logic ? `<div class="hc-logic">${escHtml(abbreviate(logic, 200))}</div>` : ''}
      ${permIds.length ? `<div class="hc-section-head">permanents</div><div class="hc-perms"></div>` : ''}
      ${heldSkillIds.length ? `<div class="hc-section-head">skills in hand</div><div class="hc-skills"></div>` : ''}
    `;
    const permWrap = card.querySelector('.hc-perms');
    if (permWrap) {
      // B1: paint the strip's shortcut (9 / 0 / - / =) in each perm card's
      // corner, so the hover-card perms show the same binding as the strip.
      // Power badge (Rule 12/24) rides on the same card: the die an enemy's
      // emission has to beat to destroy the perm.
      let hovPower = {};
      try { hovPower = JSON.parse(p.perm_power_json || '{}') || {}; } catch {}
      const items = permShortcutsForIds(permIds, p).map(it => ({
        ...it,
        powerBadge: it.id?.startsWith('class_') ? null : (hovPower[it.id] || null),
      }));
      fillSkillCardStack(permWrap, items, { variant: 'tooltip', badge: 'perm' });
      // an enemy's permanents on its tapped card (2026-12-23, user: "I should be able to point buy against every permanent
      // from the monster holder"): each one aims my Rule 24 emission at it, as its roster row does (next to it)
      if (!isSelf && !sameSide(p) && p.life > 0) [...permWrap.children].forEach((n, i) => {
        const id = items[i]?.id;
        if (!id || id.startsWith('class_')) return;
        n.classList.add('clickable');
        n.addEventListener('click', (ev) => { ev.stopPropagation(); destroyRosterPerm(p, id, permStats(id)); showPermInfo(p, id, permStats(id), ev.clientX, ev.clientY); });
      });
    }
    const skillWrap = card.querySelector('.hc-skills');
    if (skillWrap) fillSkillCardStack(skillWrap, heldSkillIds, { variant: 'tooltip' });
    card.scrollTop = keepScroll;
}
function renderHoverCard(clientX, clientY) {
  const card = document.getElementById('hover-card');
  if (!card) return;
  const pid = state.ui.hoverPeerId;
  const p = pid ? state.entities.find(e => e.peer_id === pid) : null;
  const res = p ? resOf(p) : null;
  // No unit under the cursor: fall back to a one-line card for whatever map
  // object sits on the hovered hex (building / landmark / scatter).
  const obj = !p && state.ui.hoverTile ? objectAt(state.ui.hoverTile.q, state.ui.hoverTile.r) : null;
  // The detail card already shows this object — no one-liner on top of it.
  const detailOpen = obj && state.ui.objectCard && state.ui.objectCard.q === obj.q && state.ui.objectCard.r === obj.r;
  if ((!p && !obj) || detailOpen) { card.hidden = true; _hoverCardKey = null; return; }
  card.hidden = false;
  card.classList.toggle('object', !!obj);
  card.classList.toggle('unit', !!p);
  // Rebuild innerHTML on identity change so the detail section fits whatever
  // caller is active (unit vs. object). The hover card re-mounts on every
  // mousemove; keeping it DOM-light avoids layout churn — plus the key below
  // skips the rebuild when nothing material has changed.
  const key = p
    ? `U:${p.peer_id}|${p.life}/${p.life_max}|${p.permanents_csv || ''}|${sourceEpoch()}|${p.peer_id === state.myPeerId ? state.hand.filter(c=>isSkill(c)).map(c=>c.card_id).join(',') : ''}`
    : `O:${obj.q},${obj.r}|${obj.id || obj.label || obj.kind}`;
  const dirty = key !== _hoverCardKey;
  _hoverCardKey = key;
  if (dirty && p) fillUnitCard(card, p);
  else if (dirty && obj) {
    const src = obj ? assetUrl(obj.path) : '';
    card.innerHTML = `
      <div class="hc-head">
        ${src ? `<img class="hc-thumb hc-thumb-obj" src="${escHtml(src)}" alt="">` : ''}
        <div class="hc-meta">
          <div class="hc-name">${escHtml(obj.label || obj.kind)}</div>
          <div class="hc-sub">${escHtml(obj.kind)}${obj.biome ? ' · ' + escHtml(obj.biome) : ''} · (${obj.q},${obj.r})</div>
          <div class="hc-hp">${escHtml(abbreviate(obj.desc, 160))}</div>
          <div class="hc-coords">click for details</div>
        </div>
      </div>`;
  }
  if (Number.isFinite(clientX)) {
    // Fit the card alongside the cursor, flipping to the other side if the
    // natural placement would clip the viewport.
    const w = card.offsetWidth || 240, h = card.offsetHeight || 140;
    const preferRight = clientX + 24 + w <= window.innerWidth - 8;
    const left = preferRight ? clientX + 16 : clientX - 16 - w;
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, clientY - h / 2));
    card.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, left))}px`;
    card.style.top = `${top}px`;
  }
}

// --- map objects: what is on a hex and what it is for ---------------------
// Layers in priority order: big landmark → building/permanent → scatter. Each
// placer is a pure function of (dim seed, q, r); the catalogs load lazily, so
// a hex can briefly report "nothing" right after connect. Returns
// {label, kind, path, id, biome, desc, q, r} or null.
// The hex card also lists the tile tokens standing there (2026-11-23: the map shows them as small buildings, not
// numbered dice): a world item "Grove — Vitality +3 while you stand here", an effect token "Earth bonus +4 (by Ana)".
function tokenLines(q, r) {
  const out = [];
  const nm = (el) => elementById.get(el)?.name || String(el || '').replace(/^elem_/, '');
  for (const p of state.entities) { try { for (const t of JSON.parse(p.tile_tokens_json || '[]')) if (t.q === q && t.r === r) out.push({ t, by: p }); } catch {} }
  try { for (const t of worldFeatures()) if (t.q === q && t.r === r) out.push({ t, by: null }); } catch {}
  return out.map(({ t, by }) => ({ t, text: t.world ? `${t.item || 'World item'} — ${nm(t.elem)} +${t.value} while you stand here`
    : t.kind === 'defence' ? `Defence token +${t.value / 10} HP (cumulative; a hit on this hex is cut by it, then it is used up)${by?.name ? ` — by ${by.name}` : ''}`
    : `${nm(t.elem)} ${t.kind === 'shield' ? 'shield' : 'bonus'} ${t.kind === 'shield' ? '' : '+'}${t.value}${t.druid ? ' (Druid stone)' : ''}${by?.name ? ` — by ${by.name}` : ''}` }));
}
function objectAt(q, r) {
  const o = objectAtBase(q, r);
  if (!Number.isInteger(q) || !Number.isInteger(r) || !state.map.has(q, r)) return o;
  const toks = tokenLines(q, r);
  if (!toks.length) return o;
  const list = `Tokens here:\n${toks.map(x => `• ${x.text}`).join('\n')}`;
  if (o) return { ...o, desc: `${o.desc}\n\n${list}` };
  const t0 = toks[0].t;
  return { id: `tokens:${q},${r}`, label: t0.world ? (t0.item || 'World item') : `${elementById.get(t0.elem)?.name || 'Element'} token`, kind: t0.world ? 'world item' : 'tile token',
    path: tokenSpritePath(t0), q, r, desc: list };
}
function objectAtBase(q, r) {
  if (!Number.isInteger(q) || !Number.isInteger(r) || !state.map.has(q, r)) return null;
  // Player-created obstacles (Creation walls) take priority over map scenery:
  // if a wall is standing on this hex, that's what you're asking about. Return
  // a synthetic object with the Earth element and remaining hp so the detail
  // card can surface "how much Earth is left to destroy it".
  for (const ob of allObstacles()) {
    if (ob.q === q && ob.r === r) {
      const owner = state.entities.find(e => e.peer_id === ob.owner);
      const mine = ob.owner === state.myPeerId;
      const elem = ob.elem || 'elem_earth';
      const el = elementById.get(elem) || null;
      const threshold = Math.max(1, Math.ceil((Number(ob.hp) || 0) / 2));
      return {
        id: ob.id || 'creation_wall', label: ob.label || 'Brick Wall',
        kind: 'wall', path: null, q, r,
        obstacle: true, mine,
        owner_name: owner ? owner.name : '',
        owner_short: owner ? peerShort(owner.peer_id) : '',
        hp: Number(ob.hp) || 0,
        element: elem, element_name: el?.name || elem.replace(/^elem_/, ''),
        element_tint: el ? elementTint(el.colorHint) : '#78b56a',
        threshold,
        desc: ob.wall ? `A wall raised by ${ob.label ? `the ${ob.label.replace(/ wall$/, '')}` : 'a building'}${owner ? ` (${owner.name} stood there)` : ''}${ob.dim && Number.isInteger(ob.turn) ? ` on turn ${ob.turn}` : ''}. Nobody passes it, its raiser included. ${ob.dim ? `It stands until destroyed: an enemy of its raiser moving or aiming into it wears it down by round(Matter/10) — ${ob.hp}/${ob.hp_max} hp left.` : `It falls${ob.until_turn ? ` at the end of turn ${ob.until_turn}` : ''} or when Matter wears it down.`}` : `${el ? el.name : 'Earth'} wall token placed by Creation. Impassable for low-Matter creatures; destroyed when an enemy emits ${el ? el.name : 'Earth'} and clears every point of its remaining hp (either outright above half, or whittled by Matter-chip damage each action). Allies walk through.`,
      };
    }
  }
  const seed = state.map.seed;
  let o = null;
  if (bigFeatureAt) { try { o = bigFeatureAt(seed, q, r); } catch { o = null; } if (o && !o.kind) o = { ...o, kind: 'bigfeature' }; }
  if (!o) o = featureAt(seed, q, r);
  if (!o) o = scatterAt(seed, q, r);
  if (!o) return null;
  const kind = o.kind || 'building';
  const desc0 = (typeof o.desc === 'string' && o.desc.trim()) || featureDescById.get(o.id) || featureDescById.get(o.label)
    || KIND_DESC[kind] || KIND_DESC.building;
  // Standing bonus (user ruling 2026-11-12) — what the resolver actually gives on this hex.
  const bb = buildingBonusAt(seed, q, r);
  const fz = fortressAt(seed, q, r);
  const broken = fz && brokenBuildings().has(fz.id);
  const dg = dungeonAt(seed, q, r);
  const sc = schoolAt(seed, q, r);
  const scEd = sc && dungeonEdits().get(sc.id);
  const scNote = sc && dungeonExplored(scEd, state.turn ?? 0, LEARN_REARM_TURNS) ? `\n\nExplored on turn ${scEd.explored} — it teaches again on turn ${scEd.explored + LEARN_REARM_TURNS}.` : '';
  const dgEd = dg && dungeonEdits().get(dg.id);
  const desc = dg ? (dungeonExplored(dgEd, state.turn ?? 0)
      ? `${desc0}\n\nDungeon — explored on turn ${dgEd.explored}; it is empty until turn ${dgEd.explored + DUNGEON_REARM_TURNS}, then a new trap waits inside.`
      : `${desc0}\n\nDungeon — unexplored. One hidden trap waits inside: end a turn's 3rd action here to explore it — the trap springs on you and its card joins your discard pile (your deck grows). It is unexplored again ${DUNGEON_REARM_TURNS} turns later.`)
    : broken ? `${desc0}\n\nRuins — someone broke this fortress; the way is open.`
    : fz ? `${desc0}\n\nFortress: ${bonusText(bb.bonus)}.`
    : bb ? `${desc0}\n\nWhile you stand here${bb.source !== o.label ? ` (${bb.source})` : ''}: ${bonusText(bb.bonus)}.${scNote}` : desc0;
  // R5: a den's guardians / broken; R8: a village tower's HP (its `vtwr:` hits since its last rebuild)
  const den = dg && denAt(seed, q, r);
  const dfz = den && !fz && !denState(seed, den, allWorldEdits()).broken ? denFortress(seed, q, r) : null;   // stat-buy a den (2026-12-10)
  const denNote = den ? `\n\n${denCardText(seed, den, allWorldEdits(), (g) => state.entities.find(p => p.peer_id === `peer:${g.label}`)?.name || '')}` : '';
  const towerNote = o.tower && o.village ? `\n\nTower now: ${towerHp(allWorldEdits(), q, r)}/${TOWER_HP} HP (each stone 1 damage, range ${TOWER_RANGE}; at 0 HP it falls — ${TOWER_RESPAWN_TURNS} turns later it is rebuilt — 3 turns of building, on its hex or the nearest free one — or the builder mends it sooner, at full HP).` : '';
  // a hired Builder's tower (2026-11-30, peer.mjs ptowersForUI): whose, its element, its HP, my slots
  const pt = o.bonus?.tower ? (state.ptowers || []).find(t => t.q === q && t.r === r) : null;
  const ptNote = pt ? `\n\nTower of ${pt.elem_name} · ${pt.mine ? 'yours' : pt.owner_name || 'a hero\'s'} · ${pt.hp}/${pt.hp_max} HP · shoots range ${pt.range}${pt.mine ? ` · your towers ${pt.my_count}/${pt.max}` : ''}.` : '';
  const wt = !fz && !dfz ? wallTargetAt(seed, q, r) : null;   // user 2026-12-14: anyone may stat-buy any wall (60 Matter, no bonus)
  const wallNote = wt ? `\n\nWall — ${wt.value} Matter: stand next to it and emit Matter (Posture / Empty Posture) to stat-buy it down, whoever built it. A wall gives no bonus.${wt.village ? ' Breaking a village wall counts as attacking the village.' : ''}` : '';
  return { ...o, kind, desc: `${o.village ? `${desc}${villageCardText(o, broken)}` : desc}${towerNote}${ptNote}${denNote}${wallNote}`, q, r, fortress: fz && !broken ? fz : dfz || wt, ...(pt ? { ptower: pt } : {}) };
}
// A village building's card (chaosD6-GameModels): whose village it is, what it makes, and — on the centre (the
// relationship building) — my standing, the thresholds and the open quests with who gives them.
function villageCardText(o, broken) {
  const v = o.village, cat = villageCatalog();
  if (!v || !cat) return '';
  const full = villageOfCell(state.map.seed, ...v.id.slice(4).split(',').map(Number));
  const lines = [`\n\n${v.team} — ${v.race_name}.`];
  if (broken) lines.push('Broken — the village will not forget who did it.');
  const p = v.produces && cat.npcs[v.produces.npc];
  if (p && !broken) lines.push(`Makes a ${p.name} every ${v.produces.every_turns} turns while the village has fewer than ${full?.cap ?? 20} units.`);
  // whom it brings back when they fall (2026-11-25, village-life.mjs rebirthSite: the npc's home; the builders: the centre)
  const t = villageTemplate(full);
  const homeOf = (n) => n?.role === 'builder' ? (t?.layout || []).find(l => cat.buildings[l.building]?.role === 'centre')?.building : n?.home;
  const reborn = [...new Set((t?.residents || []).map(rs => cat.npcs[rs.npc]).filter(n => n && homeOf(n) === v.building).map(n => n.role === 'fighter' ? `${n.name} (50 turns)` : `${n.name} (20 turns)`))];
  if (reborn.length) lines.push(`${broken ? 'Once mended it brings back' : 'Brings back'} who falls: ${reborn.join(', ')}.`);
  // the guilds of the village (2026-12-20: one per NPC type living here — my score, rank, the Master among the heroes I know)
  // the guild halls (2026-12-20): a building that makes or brings back an NPC type is that type's guild hall
  const hallOf = (state.villageGuilds?.[v.id] || []).filter(g => (g.halls || []).includes(v.building));
  for (const g of hallOf) lines.push(`🏛 ${g.name} hall — your contributions: ${g.n}${g.rank ? ` (${g.rank})` : ' (not a member yet)'}${g.master ? ` · Master: ${g.master}` : ''}. Help its people with their agendas to rise.`);
  const gs = (v.role === 'centre' || v.role === 'keep' || v.role === 'lore') && state.villageGuilds?.[v.id];
  if (gs?.length) lines.push(`🏛 Guilds of ${v.team}:\n${gs.map(g => `• ${g.name} — you ${g.n}${g.rank ? ` (${g.rank})` : ''}${g.master ? ` · Master: ${g.master}` : ''}`).join('\n')}`);
  // the Ministry of Foreign Affairs: a live count of this village's relations with every village found so far
  if (v.role === 'ministry' && full) {
    const rel = villageRelations(state.map.seed, full, ledgerUnits(state.entities || []));
    lines.push(rel.length ? `Relations of ${full.team} (100 − 2 × the alignment gap, +5 per diplomat led between them, −5 per spy mission; under 40% WAR):\n${rel.map(x => `${x.war ? '⚔' : '•'} ${x.village.team} (${x.village.race_name}, ${Math.round(x.dist)} hexes ${compass(full, x.village)}) — ${x.relation}%${x.war ? ' — WAR' : ''}`).join('\n')}`
      : 'No other village found yet — its diplomats know only rumours.');
  }
  if (v.role === 'centre' && full?.towers?.length) {   // the heart's tower counter (2026-12-10): fallen towers rise again 50 turns later
    const ts = villageTowerStatus(full, allWorldEdits(), state.turn);
    const now = state.turn ?? 0, inT = (t) => { const n = Math.max(0, t - now); return `${n} turn${n === 1 ? '' : 's'} (turn ${t})`; };
    const down = ts.filter(t => !t.up).sort((a, b) => (a.back ?? a.done) - (b.back ?? b.done));
    lines.push(`🗼 Towers ${ts.length - down.length}/${ts.length} standing${down.length ? ` — ${down.map(t => t.stage === 'building' ? `the ${t.dir} tower is being built${t.moved ? ` at (${t.q},${t.r})` : ''}: it stands in ${inT(t.done)}` : t.stage === 'due' ? `the ${t.dir} tower's rebuilding starts this turn` : `the ${t.dir} tower is rebuilt in ${inT(t.back)}`).join('; ')}` : ''}.`);
  }
  if (v.role === 'centre') {
    const rp = full?.reputation || {};
    const rep = villageRepOf(full, state.myPeerId);
    const standing = rep < rp.hostile ? 'hostile — its people attack you near the village' : rep >= rp.ally_all ? 'ally — every villager fights at your side' : rep >= rp.enter ? 'welcome — the gate is open to you' : 'stranger — the gate stays shut';
    // the start (user 2026-11-29 #2): 65 − |my goodness − the village race's goodness| / 2, my alignment live
    const myGood = heroAlignment(ledgerUnits(state.entities || []), state.myPeerId, myHeroRace()), raceGood = raceAlignment(full?.race);
    const kin = ` You start at ${startRelation(full, myGood)}% = ${START_RELATION_TOP} − |you ${myGood}% − ${v.race_name} ${raceGood}% good| / 2 (the same goodness 65, a gap of 50 → 40); your deeds move it from there.${sameRace(full, myHeroRace()) ? ` You are of the ${v.race_name}.` : ''}`;
    const myA = state.entities.find(p => p.peer_id === state.myPeerId)?.alignment_pct, raceA = cat.races[full?.race]?.alignment_pct;
    if (Number.isFinite(myA) && Number.isFinite(raceA)) lines.push(`Alignment: you ${myA}% good (${alignmentWords(myA)}), the ${v.race_name} ${raceA}% — its wanderers turn hostile beyond ${ALIGN_HOSTILE_GAP}% apart. Helping +5%, attacking someone who meant no harm −5%.`);
    lines.push(`Your relationship with ${v.team}: ${rep}% (${standing}).${kin}\nUnder ${rp.hostile}% hostile · ${rp.enter}% opens the gate · ${rp.ally_all}% the whole village joins you.\nQuest +5% · a wanderer walked home +5% · its diplomat led to another village +5% · attacking a villager ${rp.villager_attacked}% (once per villager) · breaking a building ${rp.building_broken}% · walking in below ${rp.enter}% ${rp.trespass}% (each time).`);
    // the Hearth (user 2026-12-29, item 3): the top pretenders to the throne — heroes ranked by their relationship
    if (full) {
      const units = ledgerUnits(state.entities || []), ruler = villageRuler(state.map.seed, full, units);
      const heroes = new Map((state.entities || []).filter(e => e.character_id && !e.owner_peer_id && !e.npc_id && !e.shadow_of).map(e => [e.peer_id, e]));
      const top = pretenders(units, (pid) => villageRepOf(full, pid), PRETENDERS_SHOWN, (u) => heroes.has(u.peer_id));
      if (top.length) lines.push(`👑 Pretenders to the throne of ${full.team} (needs ${rp.ruler ?? '—'}%):\n${top.map((x, i) => `${i + 1}. ${x.peer_id === ruler?.peer_id ? '👑 ' : ''}${heroes.get(x.peer_id)?.name || 'a hero'}${x.peer_id === state.myPeerId ? ' (you)' : ''} — ${x.rep}%`).join('\n')}`);
      // its realm (2026-12-29, item 9): vassals, the yards loyal to an old ruler, pacts, the empire
      const realm = realmOf(state.map.seed, units);
      if (realm.any) {
        const nm = (pid) => heroes.get(pid)?.name || 'a hero', vn = (id) => villageById(state.map.seed, id)?.team || id;
        const tgt = (x) => x.kind === 'outpost' ? vn(x.target) : `the yard at (${x.target.slice(4)})`;
        const vas = realm.vassals.filter(x => x.v === full.id && x.status === 'vassal'), loyal = realm.vassals.filter(x => x.v === full.id && x.status === 'loyal');
        if (vas.length) lines.push(`🏰 Vassals of ${full.team}: ${vas.map(tgt).join(', ')} — they spare its people and allies; each 200 turns a third march with its raids and one pays the ruler a tribute.`);
        if (loyal.length) lines.push(`🐺 Loyal to its old ruler: ${loyal.map(x => `${tgt(x)} (${nm(x.lord)})`).join(', ')} — they fall upon ${full.team} when called to duty.`);
        const pacts = [...(realm.pacts || []), ...(realm.npcPacts || [])].filter(p => p.a === full.id || p.b === full.id);
        if (pacts.length) lines.push(`📜 Pacts: ${pacts.map(p => p.kind === 'alliance' ? `🤝 alliance with ${vn(p.a === full.id ? p.b : p.a)}` : p.over === full.id ? `👑 ${vn(p.a === full.id ? p.b : p.a)} beneath us` : `🙇 beneath ${vn(p.over)}`).join(' · ')}`);
        const r0 = realm.rulerOf(full.id), empire = r0 ? realm.rules(r0).filter(id => id !== full.id) : [];
        if (empire.length) lines.push(`👑 The empire of ${nm(r0)}: ${[full.id, ...empire].map(vn).join(', ')} — allied (${90}%+), no war, no raids on each other.`);
      }
      const against = polAgainst(units, [full.id], state.myPeerId, state.turn ?? 0);
      if (against.length) lines.push(`🗣 Said of you here — counter it in time (refute it to one of its people, or send a Trap Seeker to check):\n${against.map(a => `• ${a.kind === 'promise' ? '🤝 a promise in your name — keep it (a quest or a raid for them)' : a.kind === 'slander' ? '🗡 you were a villain' : '🤥 a lie about you'}${a.text ? ` “${a.text}”` : ''} — by ${heroes.get(a.teller)?.name || 'a hero'}, until turn ${a.until}`).join('\n')}`);
    }
    const qs = (cat.villages[full?.template]?.quests || []).map(id => cat.quests[id] && { ...cat.quests[id], id }).filter(Boolean);
    const done = questsDone(ledgerUnits(state.entities || []), state.myPeerId);
    if (qs.length) lines.push(`Quests:\n${qs.map(q => done.has(q.id) ? `✓ ${q.name} — done` : `• ${q.name} — ${cat.npcs[q.giver]?.name || 'someone'} asks for ${q.need_text} (${q.rewards.map(rewardText).join(', ')})`).join('\n')}`);
  }
  return lines.join('\n');
}
const rewardText = (r) => r.kind === 'epic' ? '🌟 an epic Smith item' : r.kind === 'reputation' ? `+${r.value}% relationship` : r.kind === 'allies' ? `${r.count} villager${r.count === 1 ? '' : 's'} join${r.count === 1 ? 's' : ''} you`
  : r.kind === 'effect' ? `the ${elementlessName(r.id)} effect` : r.kind === 'skill' ? `the ${elementlessName(r.id)} skill` : r.kind === 'enter' ? 'the gates open' : r.kind;
const elementlessName = (id) => String(id || '').replace(/^(effect|skill)_/, '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
// My relationship with a village in percent (js/villages.js villageRep over the world-edit ledger: quests, hurt
// villagers, broken buildings, uninvited entries; from a start of 65 − |its race's goodness − mine| / 2, 2026-11-29 #2).
// a WBC3 look pick gives its race (= peer.mjs heroRaceOf)
const heroRaceOfPeer = (peerId) => { const e = (state.entities || []).find(x => x.peer_id === peerId); return wbc3RefRace(e?.resources_id) || resourcesFor(e?.character_id || e?.source_id)?.wbc3_race || ''; };
const myHeroRace = () => heroRaceOfPeer(state.myPeerId);
const villageRepOf = (v, peerId) => v ? villageRep(state.map.seed, v, peerId, ledgerUnits(state.entities || []), heroRaceOfPeer(peerId)) : 0;
// "quest giver + guard" — an NPC's role and the roles it absorbed (the 11-unit village, 2026-11-29)
const npcRoleWords = (n) => npcRolesOf(n).map(r => r.replace('_', ' ')).join(' + ') || 'villager';
// Villages that count me an ally (≥ ally_all): the renderer draws their people in the ally green. Refreshed every 2 s.
setInterval(() => {
  const s = new Set();
  for (const e of state.entities || []) if (e.village_id && !s.has(e.village_id)) { const m = /^vil:(-?\d+),(-?\d+)$/.exec(e.village_id); const v = m && villageOfCell(state.map.seed, Number(m[1]), Number(m[2])); if (v && villageRepOf(v, state.myPeerId) >= (v.reputation?.ally_all ?? 90)) s.add(v.id); }
  state.ui.villageAllies = s;
}, 2000);

// Talking with a villager (peer.mjs talkTo): clicking a unit of a village opens its card; my peer sends its questions
// ({ kind: 'talk', npc, topics, rep, … }) and, after a click, the answer. Refreshed every 2 s while open (live).
function talkableUnit(e) {
  const me = state.myPeerId;
  if (!e || !me || e.peer_id === me || !(e.life > 0)) return false;
  if (e.npc_id) return true;
  if (e.rival_party && !e.owner_peer_id) return true;   // a rival band (2026-12-06): talk them into a raid, ride with them, or challenge them
  if (e.owner_peer_id === me || e.companion_of === me || e.bound_to === me || (e.shadow_of && e.led_by === me)) return true;   // a unit I lead: commands
  return !!e.character_id && !e.owner_peer_id && !e.shadow_of && sameSide(e);   // another player's hero, not hostile: parley
}
function openTalk(e, clientX, clientY) {
  const prev = state.ui.talk?.npc === e.peer_id ? state.ui.talk : null;
  state.ui.talk = prev || { npc: e.peer_id, name: e.name, topics: [], dist: null, rep: null };
  send({ kind: 'talk', npc: e.peer_id });
  showObjectCard(talkCardOf(state.ui.talk), clientX, clientY);
  gmProposalMet(e);   // a proposed NPC: talking to it asks for a vote
}
// Test Random with other teams' GameModels proposals (2026-11-25): my hero's snapshot lists their vote refs
// (gm_proposals_json); the first-time vote popup of a foreign card (js/proposal_vote_ui.js, −6…+6, a comment on a
// minus vote) opens for a proposed NPC once I talk to it, a monster at its first fight (within 2 of me), a building
// once it is in sight. pvSeen asks once per proposal version.
function gmProposalRefs() {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  try { const a = JSON.parse(me?.gm_proposals_json || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
}
const gmVoteRef = (r) => ({ ...r, kind: 'gamemodels', repo: r.repo || 'chaosD6-GameModels' });
// Seeing a proposal entry keeps it in my profile (user 2026-11-28): one gm_met per proposal version per session.
const gmMetSent = new Set();
function gmMet(r, name) {
  if (!r?.id) return;
  const key = `${r.id}:${r.branch || r.commit || r.sha256 || ''}`;
  if (gmMetSent.has(key)) return;
  gmMetSent.add(key);
  send({ kind: 'gm_met', id: r.id, name: String(name || r.id), ref: { repo: r.repo, branch: r.branch, commit: r.commit, sha256: r.sha256, ns: r.ns, author: r.author, bundle: r.bundle } });
}
function gmProposalMet(e) {
  let own = null; try { own = e?.proposal_ref_json ? JSON.parse(e.proposal_ref_json) : null; } catch { own = null; }
  const r = own || gmProposalRefs().find(x => x.id === e?.npc_id);
  if (r) { gmMet(r, e.name); pvSeen(gmVoteRef(r), e.name); }
}
function gmProposalTick() {
  const refs = gmProposalRefs();
  if (!refs.length) return;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  if (!me || !Number.isInteger(me.tile_q)) return;
  const at = { q: me.tile_q, r: me.tile_r };
  for (const e of state.entities) {   // in sight = met (the vote still waits for a talk / a fight)
    let own = null; try { own = e.proposal_ref_json ? JSON.parse(e.proposal_ref_json) : null; } catch { own = null; }
    const r = own || refs.find(x => x.id === (e.npc_id || e.creature_id));
    if (r && Number.isInteger(e.tile_q) && hexDistanceQR(at, { q: e.tile_q, r: e.tile_r }) <= HERO_SIGHT_RADIUS) gmMet(r, e.name);
  }
  for (const e of state.entities) {
    const r = !e.npc_id && refs.find(x => x.id === e.creature_id);
    if (r && (e.life ?? 0) > 0 && Number.isInteger(e.tile_q) && hexDistanceQR(at, { q: e.tile_q, r: e.tile_r }) <= 2) pvSeen(gmVoteRef(r), e.name);
  }
  const bld = refs.filter(x => /^bld_/.test(x.id)), cat = villageCatalog();
  if (!bld.length || !cat || !state.map?.seed) return;
  for (const v of villagesNear(state.map.seed, at.q, at.r, 40)) for (const l of villageTemplate(v)?.layout || []) {
    const r = bld.find(x => x.id === l.building);
    if (r && hexDistanceQR(at, { q: v.q + l.at[0], r: v.r + l.at[1] }) <= HERO_SIGHT_RADIUS) { const n = `${v.name} ${cat.buildings[l.building]?.name || l.building}`; gmMet(r, n); pvSeen(gmVoteRef(r), n); }
  }
}
setInterval(() => { try { gmProposalTick(); } catch { /* not in a game yet */ } }, 2000);
// The options as a grouped table (user 2026-12-29, item 8: "a grouped table of options instead of one long vertical
// dialog list"): each group a cell with its header, the cells side by side (two or three columns as the card allows);
// a topic's group is the one the peer named (`group`) or the first whose pattern its id matches. Farewell closes it.
// The order is the display order (2026-12-30: Politics under Quests & agendas, the CSS columns pack them).
const TALK_GROUPS = [
  ['realm', '👑 Realm', /^(r(cmd|raid|dip|trib|conv)(?![a-z])|npact:|p_pact:|y_)/],
  ['quests', '📜 Quests & agendas', /^(quest:|agenda|ag[dp]?:|guild|raid_|p_raid)/],
  ['politics', '🎭 Politics', /^(pol$|pol_|pol:|det:)/],
  ['trade', '⚖ Hire & trade', /^(hire|build:|chg:|charges|stash_|escort:|spy:|mission|seek|amb|wares|fav|p_trade|homeward)/],
  ['news', '📢 News & legends', /^(inform|inf:|intel:|quiz|qz:|rumours|p_search|news$)/],
  ['orders', '🫡 Orders', /^(cmd:|tt:|role:)/],
  ['talk', '💬 Talk', /^/],
];
function talkTableHtml(topics, asked) {
  const btn = (q) => `<button type="button" class="oc-break oc-talk${asked === q.id ? ' armed' : ''}${q.ready ? ' ready' : ''}" data-topic="${escHtml(q.id)}" ${q.disabled ? `disabled title="${escHtml(q.disabled)}"` : ''}>${asked === q.id ? '✓ ' : q.ready ? '📜 ' : ''}${escHtml(q.ask)}</button>`;
  const by = new Map(TALK_GROUPS.map(([k]) => [k, []]));
  let bye = null;
  for (const q of topics) {
    if (q.id === 'bye') { bye = q; continue; }
    const g = (q.group && by.has(q.group) ? q.group : null) || TALK_GROUPS.find(([, , re]) => re.test(q.id))[0];
    by.get(g).push(q);
  }
  const cells = TALK_GROUPS.filter(([k]) => by.get(k).length).map(([k, title]) => `<div class="oc-talk-group g-${k}"><div class="oc-talk-head">${title}</div>${by.get(k).map(btn).join('')}</div>`);
  return `<div class="oc-talk-table">${cells.join('')}</div>${bye ? `<div class="oc-talk-bye">${btn(bye)}</div>` : ''}`;
}
function talkCardOf(t) {
  const e = state.entities.find(p => p.peer_id === t.npc);
  if (t.who === 'rival') {   // a rival band's hero (2026-12-06, peer.mjs rivalTopics)
    const lines = ['🏴 A rival band of heroes. They leave you be unless your standing with the rival bands falls under 40 % — talk them into your raid, ride with them (+10 % when they win), or challenge them.'];
    if (t.answer?.text) lines.push(`You: “${t.answer.ask}”\n${t.name || 'They'}: “${t.answer.text}”`);
    return { label: t.name || e?.name || 'Rival', kind: t.title || 'rival band', path: '', q: e?.tile_q, r: e?.tile_r, id: '', desc: lines.join('\n\n'), talk: t };
  }
  if (t.who === 'follower' || t.who === 'hero') {   // Phase C: my follower's commands / a friendly hero's parley (peer.mjs unitTalkMenu)
    const lines = [t.who === 'follower'
      ? `One command for every unit you lead (${t.followers ?? '?'} now) — it holds until you change it. Hold the line: they stay put. Full back: when enemies come near they get behind you. Follow my lead: they attack the enemy near them, else follow you.`
      : 'A friendly hero. Ask what they know, invite them to your raid, or offer a trade of archive cards — they answer on their own screen.'];
    // 2026-12-22: what I know of them — abandoned quests, the guilds they stand over 30 % with (peer heroRecordOf)
    if (t.who === 'hero' && t.record) lines.push(`Their record:\n📜 Quests abandoned: ${t.record.qab || 'none'}\n🏛 Guilds over 30%: ${t.record.guilds?.length ? t.record.guilds.map(g => `${g.name} +${g.pct}%`).join(', ') : 'none'}`);
    if (t.answer?.text) lines.push(`You: “${t.answer.ask}”\n${t.name || 'They'}: “${t.answer.text}”`);
    return { label: t.name || e?.name || 'Unit', kind: t.title || t.who, path: '', q: e?.tile_q, r: e?.tile_r, id: '', desc: lines.join('\n\n'), talk: t };
  }
  const n = villageCatalog()?.npcs?.[e?.npc_id];
  const v = t.village;
  const lines = [n?.persona || ''];
  if (v) lines.push(`${v.team}: your relationship ${t.rep}% (${t.standing}).`);
  const qs = (t.quests || []).filter(q => !q.barter);   // a trader's barters are its questions, not quests
  if (qs.length) lines.push(`Quests:\n${qs.map(q => `${q.done ? '✓' : q.ready ? '📜' : '•'} ${q.name} — ${q.done ? 'done' : q.ready ? `you carry ${q.need}: hand it over` : `asks for ${q.need}`}`).join('\n')}`);
  if (t.answer?.text) lines.push(`You: “${t.answer.ask}”\n${t.name || 'They'}: “${t.answer.text}”`);
  return { label: t.name || e?.name || 'Villager', kind: `${npcRoleWords(n)}${v ? ` · ${v.team}` : ''}`, path: n?.resources?.sprites?.info?.path || n?.resources?.sprites?.idle?.path || '',
    q: e?.tile_q, r: e?.tile_r, id: e?.npc_id || '', desc: lines.filter(Boolean).join('\n\n'), talk: t };
}
// Phase C popups (peer.mjs parleyPrompt): "Come with us on our Raid" → "Yes, I'll help" / "No, not interested";
// "Trade me X for Y" → "That is a deal" / "No". One box per question, stacked top-centre; no answer in 60 s = no.
function parleyAsk(m) {
  if (!m?.id) return;
  let wrap = document.getElementById('parley-asks');
  if (!wrap) { wrap = document.createElement('div'); wrap.id = 'parley-asks'; document.body.appendChild(wrap); }
  if (document.querySelector(`.parley-ask[data-id="${CSS.escape(m.id)}"]`)) return;
  const box = document.createElement('div');
  box.className = 'parley-ask'; box.dataset.id = m.id;
  const t = document.createElement('div'); t.className = 'parley-text'; t.textContent = `${m.ask === 'trade' ? '🤝' : '⚔'} ${m.text || ''}`;
  const row = document.createElement('div'); row.className = 'parley-row';
  for (const [label, yes] of [[m.yes || 'Yes', true], [m.no || 'No', false]]) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = yes ? 'parley-yes' : 'parley-no';
    b.onclick = (ev) => { ev.stopPropagation(); send({ kind: 'parley_reply', id: m.id, yes }); box.remove(); logUI(`${m.ask === 'trade' ? '🤝' : '⚔'} you answered ${m.name || 'them'}: ${label}`, 'phase'); };
    row.appendChild(b);
  }
  box.append(t, row);
  wrap.appendChild(box);
  logUI(`${m.ask === 'trade' ? '🤝' : '⚔'} ${m.text || ''}`, 'phase');
  setTimeout(() => box.remove(), Math.max(5, Number(m.timeout_s) || 60) * 1000);
}
// Trade marks (user 2026-11-29): "⇄ pending: X for Y" / "⇄ done" / "⇄ card returned" over each trading hero, fading
// after a few seconds; a pending trade shows again on its reconcile tick (peer.mjs setTradeMark, throttled there).
// Phase D (2026-11-29): the village traps my peer says I may see — the wards of villages not hostile to me, what my
// trap seeker found, a wizard laying one (✨). A new one in sight gets a log line once.
const vtLogged = new Set();
function villageTrapsIn(list) {
  state.villageTraps = Array.isArray(list) ? list.filter(t => Number.isInteger(t?.q) && Number.isInteger(t?.r)) : [];
  for (const t of state.villageTraps) {
    const k = `${t.kind}:${t.q},${t.r}:${t.effect_id}`;
    if (vtLogged.has(k)) continue;
    vtLogged.add(k);
    if (t.kind === 'laying') logUI(`✨ ${t.by || 'The wizard'} lays a ${t.name} trap at (${t.q},${t.r})`, 'phase');
    else if (t.kind === 'found') logUI(`🔎 ${t.by || 'Your trap seeker'} senses a ${t.name} trap at (${t.q},${t.r})`, 'phase');
  }
}
// From the hero's snapshot (trade_mark_json), so everyone who sees the unit sees it. Drawn by renderer.js drawTradeMarks.
const TRADE_MARK_MS = 5200;
function tradeMarkShow(peerId, mark) {
  if (!peerId || !mark || typeof mark.t !== 'string') return;
  const seen = (state.ui.tradeMarkSeen ||= {});
  if (seen[peerId] === mark.at) return;
  seen[peerId] = mark.at;
  if (Math.abs(Date.now() - Number(mark.at || 0)) > 60_000) return;   // an old mark in a snapshot is no news
  const kind = ['pending', 'done', 'returned', 'cancelled'].includes(mark.s) ? mark.s : 'pending';
  (state.ui.tradeMarks ||= {})[peerId] = { text: cleanSayUI(mark.t, 120), kind, startAt: performance.now(), duration: TRADE_MARK_MS };
  rendererRef?.render?.();
}
function tradeMarksFrom(list) {
  for (const p of list || []) if (p?.trade_mark_json) { try { tradeMarkShow(p.peer_id, JSON.parse(p.trade_mark_json)); } catch { /* not a mark */ } }
}
function parleyDone(id) { document.querySelector(`.parley-ask[data-id="${CSS.escape(String(id || ''))}"]`)?.remove(); }
// The village Dragon's stash (user 2026-11-30, peer.mjs stashMove): "Depose to dragon stash:" lists my free archive
// cards, "Withdraw from dragon stash:" what my profile keeps with this Dragon. Click a card = move it; my peer answers
// with the talk card and the list again (the popup refreshes). ✕ closes it.
const rewardShown = new Set();   // quest ids whose reward popup I closed by picking
function stashPopup(m) {
  const s = m.stash;
  let box = document.getElementById('stash-popup');
  if (!box) { box = document.createElement('div'); box.id = 'stash-popup'; box.className = 'parley-ask stash-popup'; document.body.appendChild(box); }
  box.dataset.npc = m.npc; box.dataset.mode = s.mode;
  box.innerHTML = '';
  const head = document.createElement('div'); head.className = 'parley-text';
  const FAV_HEAD = { forge: `⚒ ${s.dragon || 'The Smith'} of ${s.village || 'the village'} — choose the ${s.tier === 'legendary' ? 'Legendary' : 'Epic'} item to forge (once per 200 turns)`,
    where: `📚 ${s.dragon || 'The Bard'} — where to find ${s.kind === 'skill' ? 'a skill' : 'an effect'} (pick one: it goes on your Map; once per 200 turns)`,
    thief: `🗝 ${s.dragon || 'Your thief'} — who carries what (pick a card: it steals for it, ${'30'}% a steal; once per 200 turns)`,
    reward: `🎁 ${s.dragon || 'The quest giver'} — ${s.village || 'your quest'}: choose your ${s.tier === 'legendary' ? 'Legendary' : 'Epic'} reward` };
  head.textContent = FAV_HEAD[s.mode] ? `${FAV_HEAD[s.mode]}${s.wait ? ` · again in ${s.wait} turns` : ''}:` : s.mode === 'trade' ? `🤝 ${s.dragon || 'The trader'} of ${s.village || 'the village'} — pick a card (you pay a skill card)${s.wait ? ` · next pick in ${s.wait} turns` : ''}:` : `🐉 ${s.dragon || 'The Dragon'} of ${s.village || 'the village'} — ${s.mode === 'withdraw' ? 'Withdraw from dragon stash:' : 'Depose to dragon stash:'}`;
  const close = document.createElement('button'); close.type = 'button'; close.className = 'parley-no stash-close'; close.textContent = '✕'; close.title = 'close';
  close.onclick = (ev) => { ev.stopPropagation(); box.remove(); };
  head.prepend(close);
  box.appendChild(head);
  if (m.answer?.text && (m.answer.topic === 'stash_in' || m.answer.topic === 'stash_out' || m.answer.topic === 'wares_pick' || /^fav_(forge|where_|thief_task)/.test(m.answer.topic))) { const a = document.createElement('div'); a.className = 'stash-answer'; a.textContent = m.answer.text; box.appendChild(a); }
  const list = document.createElement('div'); list.className = 'stash-list';
  if (!s.cards?.length) { const e = document.createElement('div'); e.className = 'stash-empty'; e.textContent = s.mode === 'trade' ? 'Nothing on the table today.' : s.mode === 'withdraw' ? 'Nothing of yours is kept here.' : 'No free card in your archive.'; list.appendChild(e); }
  for (const c of s.cards || []) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'parley-yes stash-card';
    b.textContent = `${c.kind === 'charge' ? '🌟' : c.kind === 'skill' ? '✦' : '◆'} ${c.name || c.id}${c.where ? ` — ${c.where}` : ''}`; b.title = `${c.kind} ${c.id}${c.cat ? ` (${c.cat})` : ''}${c.card?.ref ? ' (proposal card)' : ''}`;
    if (c.where) b.classList.add('stash-where');
    b.onclick = (ev) => {
      ev.stopPropagation();
      for (const x of list.querySelectorAll('button')) x.disabled = true;   // one move per click; the answer re-draws the list
      if (s.mode === 'trade') { send({ kind: 'trade_pick', npc: m.npc, card: c.card }); logUI(`🤝 trade: ${c.name || c.id}`, 'phase'); return; }   // 2026-12-23: the trader at 70 %
      if (FAV_HEAD[s.mode]) {   // 2026-12-23: the 200-turn favours + the quest reward — one pick, the popup closes
        send({ kind: 'favour_pick', mode: s.mode, npc: m.npc || '', id: c.id, card: c.card || null, qid: s.qid || '' });
        if (s.mode === 'reward') rewardShown.add(s.qid);
        logUI(`${s.mode === 'reward' ? '🎁' : s.mode === 'forge' ? '⚒' : s.mode === 'thief' ? '🗝' : '📚'} ${c.name || c.id}`, 'phase');
        box.remove();
        return;
      }
      send(s.mode === 'withdraw' ? { kind: 'stash_move', npc: m.npc, op: 'withdraw', dep: c.dep } : { kind: 'stash_move', npc: m.npc, op: 'deposit', card: c.card });
      logUI(`🐉 ${s.mode === 'withdraw' ? 'withdraw' : 'deposit'}: ${c.name || c.id}`, 'phase');
    };
    list.appendChild(b);
  }
  box.appendChild(list);
}
// Live cards (user 2026-11-24: "my Ivoryglade Tree of Gold relationship should be tracked once I click on the
// building. Live data."): an open card re-reads its object (relationship, quests, bank) or its villager every 2 s.
setInterval(() => {
  const oc = state.ui.objectCard, card = document.getElementById('object-card');
  if (!oc || !card || card.hidden) return;
  if (oc.talk) { send({ kind: 'talk', npc: oc.talk }); return; }
  const obj = Number.isInteger(oc.q) ? objectAt(oc.q, oc.r) : null;
  if (obj && (obj.desc !== card.querySelector('.oc-desc')?._text || obj.fortress)) showObjectCard(obj, NaN, NaN, true);
}, 2000);

function showObjectCard(obj, clientX, clientY, keepPos = false) {
  const card = document.getElementById('object-card');
  if (!card || !obj) return;
  const img = card.querySelector('img');
  // Walls don't have an atlas path — paint the element icon instead so the
  // card is never empty on the left.
  const src = obj.obstacle && !obj.path
    ? (elementById.get(obj.element)?.iconPath ? assetUrl(elementById.get(obj.element).iconPath) : '')
    : (assetUrl(obj.path) || '');
  if (img.getAttribute('src') !== src) img.src = src;
  img.hidden = !src;
  img.classList.toggle('info', !!obj.talk);
  img.alt = obj.label || obj.kind;
  card.querySelector('.oc-name').textContent = obj.label || obj.kind;
  card.querySelector('.oc-kind').textContent = obj.obstacle
    ? `${obj.kind}${obj.owner_short ? ` · ${obj.mine ? 'yours' : obj.owner_name || obj.owner_short}` : ''}`
    : `${obj.tower || obj.ptower ? 'tower' : obj.kind}${obj.ptower ? ` · ${obj.ptower.elem_name} · ${obj.ptower.mine ? 'yours' : obj.ptower.owner_name}` : ''}${obj.family ? ` · ${obj.family}` : ''}${obj.biome ? ` · ${obj.biome}` : ''}`;   // a village tower stays kind 'wall' for the rules
  // Stat pills: for an obstacle, show the element it answers to and the hp
  // threshold needed to destroy it outright. For anything else, hide the row.
  // The unit behind a talk card (my follower / summon, a friendly hero): its info block above the commands.
  let unitEl = card.querySelector('.oc-unit');
  if (!unitEl) { unitEl = document.createElement('div'); unitEl.className = 'oc-unit'; card.querySelector('.oc-stats')?.before(unitEl); }
  const talkUnit = (obj.talk?.who === 'follower' || obj.talk?.who === 'hero') ? state.entities.find(e => e.peer_id === obj.talk.npc) : null;
  unitEl.hidden = !talkUnit;
  if (talkUnit) fillUnitCard(unitEl, talkUnit); else unitEl.innerHTML = '';
  const statsEl = card.querySelector('.oc-stats');
  if (statsEl) {
    if (obj.obstacle) {
      statsEl.hidden = false;
      statsEl.innerHTML = `
        <span class="oc-pill elem" style="--pill-tint: ${obj.element_tint}">${escHtml(obj.element_name)}</span>
        <span class="oc-pill hp" title="remaining hit points — at 0 the wall crumbles">${obj.hp} hp</span>
        <span class="oc-pill thresh" title="an enemy emitting ${escHtml(obj.element_name)} this high destroys it outright; otherwise Matter chips it">destroy &gt; ${obj.threshold}</span>`;
    } else if (obj.fortress) {
      // A fortress near me: stat-buy it with this action's emission (user ruling 2026-11-14) — my stat banks once
      // per action; at bank ≥ its value it breaks and I point-buy value/10 dice — the highest is a stat bonus token.
      const fz = obj.fortress;
      const me = state.entities.find(p => p.peer_id === state.myPeerId);
      const near = me && hexDistance(me, { q: fz.q, r: fz.r }) <= FORTRESS.near;
      const mine = me ? (me[`stat_${fz.stat}`] ?? 0) + buildingStatOf(me, fz.stat) + statTokenSumOf(me, fz.stat) : 0;
      let bk = null; try { bk = JSON.parse(me?.fortress_bank_json || 'null'); } catch {}
      const bank = bk?.id === fz.id ? bk.bank : 0;
      // Aimed = what my peer has queued (hand msg `destroy`): the peer drops it after every action, so a local
      // flag would keep showing "aimed" while nothing is banked (2026-11-15 fix).
      const aimed = state.destroy?.building === `${fz.q},${fz.r}`;
      statsEl.hidden = false;
      statsEl.innerHTML = `${obj.ptower ? `<span class="oc-pill elem" title="this tower's element (picked when it was built): emit it to stat-buy the tower down">${escHtml(obj.ptower.elem_name)}</span><span class="oc-pill hp" title="tower hit points">${obj.ptower.hp}/${obj.ptower.hp_max} hp</span>` : ''}<span class="oc-pill thresh" title="stat-buy it: each ${fz.stat} emission within ${FORTRESS.near} hex banks your ${fz.stat}; the bank must reach this">${fz.stat} ${fz.value}</span>
        <span class="oc-pill hp" title="what you have banked against it so far">bank ${bank}/${fz.value}</span>
        <button type="button" class="oc-break${aimed ? ' armed' : ''}" ${near && state.phase === 'planning' && !state.locked ? '' : 'disabled'} title="${near && fz.wall ? `your matter is ${mine}; ${fz.value} Matter breaks it — a wall gives no bonus${fz.village ? ' (a village wall: an attack on the village)' : ''}` : near ? `your ${fz.stat} is ${mine}; breaking it point-buys ${fortressBonusDice(fz.value)} dice — the highest becomes a ${fz.stat} bonus token (like Artifice's)` : `stand within ${FORTRESS.near} hex of it first`}">${aimed ? '✓ aimed — click to cancel' : `💥 stat buy (+${mine} → ${Math.min(fz.value, bank + mine)}/${fz.value})`}</button>`;
      // City-Heart Relic (2026-12-07): its charge, why it cannot fire now, and the Activate button (peer.mjs relicsForUI)
      const rl = (state.relics || []).find(x => x.q === fz.q && x.r === fz.r);
      if (rl) {
        const armed = state.relic?.q === rl.q && state.relic?.r === rl.r;
        const ok = rl.ready && state.phase === 'planning' && !state.locked;
        statsEl.insertAdjacentHTML('beforeend', `<div class="oc-relic">
          <span class="oc-pill elem" title="the relic's charge: each activation spends ${rl.cost}; +10 comes back 50 turns after the last change">✨ charge ${rl.charge}/${rl.max}</span>
          <button type="button" class="oc-break oc-relic-go${armed ? ' armed' : ''}" ${ok || armed ? '' : 'disabled'} title="${escHtml(rl.text || '')}${rl.why ? ` — ${escHtml(rl.why)}` : ''}">${armed ? '✓ staged — click to cancel' : rl.ready ? `✨ Activate ${escHtml(rl.name)}${rl.bolt ? ' (on your target)' : ''}` : `✨ ${escHtml(rl.why || 'not ready')}`}</button></div>`);
        statsEl.querySelector('.oc-relic-go')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const off = state.relic?.q === rl.q && state.relic?.r === rl.r;
          state.relic = off ? null : { q: rl.q, r: rl.r };   // optimistic; the next hand msg is the truth
          const tgt = rl.bolt && state.target && typeof state.target === 'string' ? state.target : null;
          send({ kind: 'relic', q: rl.q, r: rl.r, ...(tgt ? { target: tgt } : {}) });
          if (!off) cancelPathJourney('relic');
          logUI(off ? `${rl.name}: cancelled` : `staged: fire ${rl.name} with this action's Posture`, 'phase');
          showObjectCard(obj, NaN, NaN);
        });
      }
      statsEl.querySelector('.oc-break')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const off = state.destroy?.building === `${fz.q},${fz.r}`;
        state.destroy = off ? null : { stat: fz.stat, building: `${fz.q},${fz.r}` };   // optimistic; the next hand msg is the truth
        send({ kind: 'destroy', stat: fz.stat, building: `${fz.q},${fz.r}` });
        if (!off) cancelPathJourney('stat buy');   // a walk onto the building would re-queue an Empty Move every action
        logUI(off ? `break ${obj.label}: cancelled` : `staged: emit ${fz.stat} against the ${obj.label} at (${fz.q},${fz.r}) — Posture / Empty Posture`, 'phase');
        showObjectCard(obj, NaN, NaN);
      });
    } else if (obj.talk) {
      // A villager's questions (peer.mjs talkTopics): click one and it lights up green like an aimed stat-buy, the
      // villager answers (two speech balloons) and the answer stays under the questions.
      const t = obj.talk, asked = t.answer?.topic;
      statsEl.hidden = false;
      statsEl.innerHTML = `${t.rep != null ? `<span class="oc-pill thresh" title="your relationship with ${escHtml(t.village?.team || '')}: under ${t.village?.hostile}% hostile · ${t.village?.enter}% opens the gate · ${t.village?.ally_all}% the whole village joins you">${t.rep}% · ${escHtml(t.standing || '')}</span>` : ''}
        <span class="oc-pill hp" title="talking range">${Number.isFinite(t.dist) ? `${t.dist} hex${t.dist === 1 ? '' : 'es'} away` : 'out of sight'}</span>
        ${talkTableHtml(t.topics || [], asked)}`;
      for (const b of statsEl.querySelectorAll('.oc-talk')) b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const topic = b.dataset.topic;
        if (topic === 'bye') { state.ui.talk = { ...t, answer: { topic } }; send({ kind: 'talk', npc: t.npc, topic }); setTimeout(hideObjectCard, 1200); return; }
        state.ui.talk = { ...t, answer: { topic, ask: b.textContent.replace(/^\S+\s/, ''), text: '…' } };   // optimistic; the peer's answer is the truth
        send({ kind: 'talk', npc: t.npc, topic });
        showObjectCard(talkCardOf(state.ui.talk), NaN, NaN, true);
      });
    } else {
      statsEl.hidden = true;
      statsEl.innerHTML = '';
    }
  }
  const descEl = card.querySelector('.oc-desc');
  if (descEl._text !== obj.desc) { descEl._text = obj.desc; descEl.innerHTML = descHtml(obj.desc); }   // structured + coloured (2026-12-21)
  card.querySelector('.oc-coords').textContent = `hex (${obj.q}, ${obj.r})${obj.id && obj.id !== obj.label ? ` · ${obj.id}` : ''}`;
  const wasOpen = !card.hidden;
  card.hidden = false;
  state.ui.objectCard = { q: obj.q, r: obj.r, talk: obj.talk?.npc || null };
  if (keepPos && wasOpen) return;   // a live refresh: the card stays where it is
  // Place beside the click, clamped to the viewport.
  const w = card.offsetWidth || 300, h = card.offsetHeight || 140;
  const x = Number.isFinite(clientX) ? clientX + 18 : window.innerWidth / 2 - w / 2;
  const y = Number.isFinite(clientY) ? clientY - 24 : window.innerHeight / 2 - h / 2;
  card.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x))}px`;
  card.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, y))}px`;
  // The hover one-liner would sit on top of the detail card — drop it.
  const hc = document.getElementById('hover-card');
  if (hc) hc.hidden = true;
}
function hideObjectCard() {
  const card = document.getElementById('object-card');
  if (card && !card.hidden) card.hidden = true;
  state.ui.objectCard = null;
}

// My permanents (Sanctuary, Barricade, …) as the peer broadcasts them.
function myPermanents() {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  return String(me?.permanents_csv || '').split(',').filter(Boolean);
}
// The permanents strip right of the deck: every non-class permanent as a small
// card with its die; the first two answer to keys 9 and 0. An Aura ∀ is a
// button — it routes the queued cast to everyone within 10 hexes and is spent.
function myPermCards() {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  let power = {}; try { power = JSON.parse(me?.perm_power_json || '{}') || {}; } catch {}
  const every = new Set(String(me?.every_csv || '').split(',').filter(Boolean));
  return myPermanents().filter(id => !id.startsWith('class_')).map(id => ({
    id, name: id.replace(/^(skill|effect)_/, '').replace(/_/g, ' '), die: power[id] || 0, every: every.has(id),
    action: fxUi(id).perm_action === 'aura' && every.has(id) ? 'aura' : fxUi(id).perm_action === 'bonus' ? 'bonus'
      : fxUi(id).perm_action === 'bless' ? 'bless' : fxUi(id).perm_action === 'retrap' ? 'retrap' : fxUi(id).perm_action === 'cast' && every.has(id) ? 'cast' : fxUi(id).perm_action === 'consume' ? 'consume' : fxUi(id).possess && state.possessMode === 'phylactery' ? 'phylactery' : null,
  })).map(p => !fxUi(p.id).possess ? p : { ...p, name: state.possessMode === 'phylactery' ? 'phylactery' : 'possess' });
}
// Possess (user ruling 2026-11-17): what the Possess permanent holds — the creature I play, or the Phylactery's aim.
function possessPermLine() {
  if (state.possessMode === 'phylactery') {
    const t = state.phylacteryTarget;
    return state.queuedPhylactery ? `💀 ${t ? `${t.name}: ${String(t.perm).replace(/^(skill|effect)_/, '').replace(/_/g, ' ')}` : 'this action'}` : t ? '💀 ready' : '💀 inactive';
  }
  const who = state.possessing && state.entities.find(p => p.peer_id === state.possessing);
  return who ? `👁 ${who.name}` : '👁 entering…';
}
// Which permanents actually bind to a strip shortcut (key 9 / 0 / - / =).
// `every_csv` from the owner's snapshot is what flips Aura on; a non-owner
// view (hover card over an ally) still produces the key only for perms whose
// trigger is unconditional. Keep this in lockstep with myPermCards() / the
// renderPerms() KEYS loop so the hover card and the strip never disagree.
const PERM_SHORTCUT_KEYS = ['9', '0', '-', '='];
function permShortcutsForIds(permIds, entity) {
  const every = new Set(String(entity?.every_csv || '').split(',').filter(Boolean));
  const out = [];
  let ki = 0;
  for (const id of permIds || []) {
    if (!id || id.startsWith('class_')) { out.push({ id, key: null }); continue; }
    const action = fxUi(id).perm_action === 'aura' && every.has(id) ? 'aura'
      : fxUi(id).perm_action === 'bonus' ? 'bonus'
      : fxUi(id).perm_action === 'bless' ? 'bless'
      : fxUi(id).perm_action === 'retrap' ? 'retrap'
      : fxUi(id).perm_action === 'cast' && every.has(id) ? 'cast' : fxUi(id).perm_action === 'consume' ? 'consume'
      : fxUi(id).possess && (entity?.possess_mode || (entity?.peer_id === state.myPeerId ? state.possessMode : null)) === 'phylactery' ? 'phylactery'
      : null;
    const key = action && ki < PERM_SHORTCUT_KEYS.length ? PERM_SHORTCUT_KEYS[ki++] : null;
    out.push({ id, key });
  }
  return out;
}

// The roster's permanent cards (user 2026-12-01): a tap = its info card; a double tap on an enemy's = Rule 24.
let rosterPermTap = { key: '', at: 0 };
function showPermInfo(e, pid, enemyStats, clientX, clientY) {
  const info = skillInfo(pid), cls = pid.startsWith('class_') ? classById.get(pid) : null;
  let power = null; try { power = JSON.parse(e.perm_power_json || '{}')?.[pid] ?? null; } catch { /* none */ }
  const name = cls?.name || info?.name || pid.replace(/^(skill|effect|class)_/, '').replace(/_/g, ' ');
  const text = cls ? (state.classTexts?.[pid] || cls.description || '') : (info?.text || fxUi(pid).perm_help || '');
  const lines = [text];
  if (power) lines.push(`Power ${power}: an enemy's emission must roll at least ${power} to destroy it (Rule 24).`);
  if (enemyStats?.length) {
    const me = state.entities.find(p => p.peer_id === state.myPeerId);
    const best = bestStatOf(me, enemyStats);
    const aimed = state.destroy?.perm === pid && state.destroy?.owner === e.peer_id;
    lines.push(aimed ? `⚒ Aimed: your ${best} (${myStatOf(me, best)}) is emitted at it this action — a roll of ${power ?? '?'} or more destroys it. Tap it again to withdraw.`
      : `Tap it to emit your ${best} (${myStatOf(me, best)}, your best of ${enemyStats.join(' / ')}) at it — ${e.name} must stand next to your hero.`);
  }
  const elems = info?.elementCost?.length ? ` · ${elemGlyphsOf(info.elementCost)}` : '';
  showObjectCard({ label: name, kind: `${cls ? 'class' : 'permanent'} of ${e.peer_id === state.myPeerId ? 'you' : e.name}${elems}`, path: info?.iconPath || cls?.iconPath || '',
    q: e.tile_q, r: e.tile_r, id: pid, desc: lines.filter(Boolean).join('\n\n') }, clientX, clientY);
}
const myStatOf = (me, k) => Number(me?.[`stat_${k}`] ?? me?.stats?.[k]) || 0;
const bestStatOf = (me, stats) => stats.slice().sort((a, b) => myStatOf(me, b) - myStatOf(me, a))[0];
function destroyRosterPerm(e, pid, stats, name = null) {
  const nm = name || pid.replace(/^(skill|effect)_/, '').replace(/_/g, ' ');
  if (state.locked || !stats.length) { if (!stats.length) logUI(`⚒ ${e.name}'s ${nm} has no element a stat can answer (Rule 24)`, 'phase'); return; }
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  if (!me || !Number.isInteger(me.tile_q) || !Number.isInteger(e.tile_q) || hexDistanceQR({ q: me.tile_q, r: me.tile_r }, { q: e.tile_q, r: e.tile_r }) > 1) {
    logUI(`⚒ get next to ${e.name} first — Rule 24 emits at an adjacent enemy's permanent`, 'phase');
    return;
  }
  const best = bestStatOf(me, stats);
  const off = state.destroy?.perm === pid && state.destroy?.owner === e.peer_id && state.destroy?.stat === best;
  uilog('destroy-perm', { detail: `${e.peer_id} ${pid} via ${best}${off ? ' (withdrawn)' : ''}` });
  send({ kind: 'destroy', stat: best, perm: pid, owner: e.peer_id });
  state.destroy = off ? null : { stat: best, perm: pid, owner: e.peer_id };   // optimistic; the next hand msg is the truth
  if (!off) cancelPathJourney('manual pick');
  logUI(off ? `⚒ emission at ${e.name}'s ${nm} withdrawn` : `⚒ emit ${best} at ${e.name}'s ${nm} (Rule 24 point-buy against its power)`, 'phase');
}

// The permanents' strip tooltips: the definitions' ui.perm_help (F8, via fxUi).
// Each card also prints its description, clamped to three lines (user 2026-11-27); the full text stays on hover / tap.
function permDesc(id) {
  const t = skillInfo(id)?.text || fxUi(id).perm_help || '';
  return t ? `<div class="ds">${escHtml(t)}</div>` : '';
}
let lastPermsHtml = '';
function renderPerms() {
  const el = document.getElementById('perms');
  if (!el) return;
  const perms = myPermCards();
  const KEYS = ['9', '0', '-', '='];
  let ki = 0;   // keys go to permanents with an ability only (a Summoning has none)
  // My class card first (user ruling 2026-10-30): click it to use the ability this action (key 8); a tapped or
  // archived class shows its colours — click one to emit it (any successful roll) toward the untap / recast.
  const cs = state.classState;
  const classHtml = cs?.class_id ? (() => {
    const cols = Object.keys(cs.colours || {});
    const mode = cs.archived ? 'recast' : cs.tapped ? 'untap' : null;
    const done = new Set(cs.progress?.mode === mode ? cs.progress.done || [] : []);
    const chips = cols.map(st => {
      const isDone = done.has(st);
      const queued = state.destroy?.[mode] && state.destroy?.stat === st;
      const label = st === 'will' ? 'Wi' : st[0].toUpperCase();
      return `<span class="chip ${st}${mode ? (isDone ? ' done' : ' clickable') : (cs.down || []).includes(st) ? ' down' : ''}${queued ? ' active' : ''}" data-class-stat="${st}" title="${mode ? (isDone ? `${st} already emitted` : `emit ${st} to ${mode} (any successful roll)`) : `${st} colour: ${(cs.colours[st] || []).map(x => x.replace('elem_', '')).join('/')}`}">${queued ? '⚒' : ''}${label}</span>`;
    }).join('');
    // Passive classes (Elementalist, Rogue) fire by themselves once per turn; a Necromancer with no corpse
    // around and no archived creature is tilted (user ruling 2026-11-12).
    const passive = cs.kind === 'passive';
    // Rogue (user ruling 2026-11-14): two passive charges per turn — trap and threat — shown as uses left.
    const ch = cs.charges || null;
    const usedNow = ch ? !ch.trap_left && !ch.threat_left : cs.kind !== 'tap' && cs.used_turn === state.turn;
    const ready = !mode && !cs.blocked && (cs.kind === 'tap' ? !cs.tapped : !usedNow);
    // Phase 5: the definition's ui block (chaosd6.class/2) — needs_hint replaces the generic text per needs.
    const ui = state.classUi?.[cs.class_id] || {};
    const need = ui.needs_hint ? ui.needs_hint
      : cs.needs === 'enemy' ?'an adjacent enemy (right-click it)' : cs.needs === 'enemy_near' ? 'an enemy within 3 hexes (right-click it first, else the nearest)' : cs.needs === 'monster_near' ? 'nothing — every wild monster within 10 hexes starts chasing you' : cs.needs === 'ally_or_self' ? 'an adjacent ally (right-click it) or nobody for yourself' : cs.needs === 'tile' ? 'a tile within one hex (click it)' : cs.needs === 'attach_effect' ? 'an effect card in hand (click it as the attached card)' : cs.needs === 'attach_nonaction' ? 'a non-action card in hand (click it as the attached card)' : null;
    const title = `${cs.name} (${cs.kind === 'tap' ? 'tap' : passive ? `passive — fires by itself, once per turn` : 'once per turn'}) — ${cs.text}\nStats: ${classStatsLine(cs.class_id, cs.colours)}.${need ? ` Needs ${need}.` : ''}${cs.blocked && !mode ? ` NOT NOW: ${cs.blocked}.` : ''}${mode === 'recast' ? ' ARCHIVED: emit every colour (any successful roll) to recast it.' : mode === 'untap' ? ' TAPPED: emit every colour (any successful roll) to untap it.' : ''} (key Q)`;
    const cd = mode ? `${mode} ${done.size}/${cols.length}` : passive && ch ? `trap ${ch.trap_left}/${ch.trap_per_turn} · threat ${ch.threat_left}/${ch.threat_per_turn}` : passive ? (usedNow ? '✓ used this turn' : '◈ passive') : cs.blocked ? '⤵ no corpse' : state.queuedClassAbility ? '⚜ this action' : ready ? escHtml(ui.ability_label || 'ready') : 'used this turn';
    return `<div class="perm class-card${ready && !mode && !passive ? ' clickable' : ''}${cs.blocked && !mode ? ' blocked' : ''}${passive ? ' passive' : ''}${usedNow && !mode ? ' spent' : ''}${state.queuedClassAbility ? ' active' : ''}${mode ? ' ' + mode : ''}" data-class="${cs.class_id}" title="${title.replace(/"/g, '&quot;')}"><div class="k">Q</div><div class="nm">${escHtml(ui.icon || "⚜")} ${cs.name}</div>${effectSourceBadge(cs.source ? { class_id: cs.class_id, source: cs.source } : cs.class_id, { compact: true })}<div class="cd">${cd}</div><div class="chips">${chips}</div></div>`;
  })() : '';
  const html = classHtml + perms.map((p, k) => {
    const plans = state.bonus?.plans || [];
    const key = p.action ? KEYS[ki++] : null;
    const blessed = (state.channels || []).find(ch => ch.holder === p.id && fxUi(ch.holder).perm_action === 'bless');
    const permCasting = !!p.action && state.permCast === p.id;   // 2026-12-05: its held card is being cast
    // Haste (user ruling 2026-11-12): once per turn — grey from the moment its bonus round is committed until the next turn.
    const hasteSpent = p.action === 'bonus' && !state.bonus?.balefire && (!!state.bonus?.haste_spent || (plans.length > 0 && !state.bonusMode));
    const active = (p.action === 'aura' && state.withAura) || (p.action === 'bonus' && !hasteSpent && (state.bonusMode || plans.length > 0)) || (p.action === 'bless' && state.blessMode) || (p.action === 'retrap' && state.retrapMode) || permCasting || (p.action === 'phylactery' && !!state.queuedPhylactery);
    // Phylactery with nothing to shatter in reach: greyed, the click does nothing (user ruling 2026-11-17).
    const phylInactive = p.action === 'phylactery' && !state.queuedPhylactery && !state.phylacteryTarget;
    const hint = p.action === 'aura' ? `Aura ∀ — cast the queued effect on everyone within 10 hexes; the Aura is spent (key ${key || '·'})`
      : p.action === 'bonus' ? `Bonus rounds (${state.bonus?.max || 0}) — pick an action, skills and an effect, Space commits each; they resolve first, alone, against everyone's Empty Posture; then pick your normal action (key ${key || '·'})`
      : fxUi(p.id).summon ? `${p.name} (6) — holds ${mySummoned().map(x => x.name).join(', ') || 'your creature / ward'}; an enemy needs a 6 to destroy it, then the creature vanishes and its card goes to your archive`
      : p.action === 'bless' ? `${fxUi(p.id).perm_help || p.name} — holds ${blessed?.name || 'nothing'}${blessed ? ': click to cast it from here (its card stays); click again to cancel and pick another card' : ': click, then an effect card in hand'} (key ${key || '·'})`
      : p.action === 'cast' ? `${fxUi(p.id).perm_help || p.name} — click to cast ${p.name} from it (the permanent stays) (key ${key || '·'})`
      : p.action === 'consume' ? `${fxUi(p.id).perm_help || p.name} (key ${key || '·'})`
      : p.action === 'retrap' ? `${p.name} — click, then an effect card in hand: it becomes the trap under it (the old card is discarded) (key ${key || '·'})`
      : fxUi(p.id).perm_help ? `${fxUi(p.id).perm_help}${key ? ` (key ${key})` : ''}` : '';
    // Every permanent's hover / tap shows its card's full rule first, then what the holder does with it (2026-11-28:
    // Barricade / Force Shield showed only their name, Aura only its key hint).
    const rule = skillInfo(p.id)?.text || '';
    // Phylactery: why it is one, and the way back to Possess (2026-11-28)
    const phylWhy = fxUi(p.id).possess && state.possessMode === 'phylactery' ? 'Possess found no creature in your archive when it landed, so it is the Phylactery: click it while an enemy with a permanent is within reach — the best permanent of that enemy shatters. To play a creature instead: put the creature card back into your archive (archive pile, then the card) and cast a Possess card again.' : '';
    // Traps Mastery: the trap lying under it (my traps_json, holder = this permanent)
    const meE = state.entities.find(e => e.peer_id === state.myPeerId);
    const trapUnder = fxUi(p.id).trap_attach || /trap/i.test(p.id) ? (() => { try { const l = JSON.parse(meE?.traps_json || '[]'); return l.find(t => t.holder === p.id && t.card_id) || l.find(t => t.holder === p.id); } catch { return null; } })() : null;
    const trapLine = trapUnder ? `🪤 ${skillInfo(trapUnder.effect_id)?.name || trapUnder.effect_id}` : '';
    const trapHow = trapUnder ? `Under it: ${skillInfo(trapUnder.effect_id)?.name || trapUnder.effect_id} (power ${trapUnder.power} per element) — it springs on the first enemy that targets you while you stand on (${trapUnder.q},${trapUnder.r}).`
      : /trap/i.test(p.id) ? 'No trap under it. To lay one: queue the Traps Mastery card, then click a second effect card in your hand — it rides on the cast and becomes the trap.' : '';
    const title = [`${p.name}${rule ? ` — ${rule}` : ''}`, hint && hint !== rule ? `▸ ${hint}` : '', phylWhy ? `▸ ${phylWhy}` : '', trapHow ? `▸ ${trapHow}` : ''].filter(Boolean).join('\n');
    const cd = hasteSpent ? (plans.length ? `⚡ ${plans.map(b => b.action).join('▸')} ✓` : '⚡ next turn') : p.action === 'bonus' && plans.length ? `⚡ ${plans.map(b => b.action).join('▸')}` : p.action === 'bonus' && state.bonusMode ? `⚡ pick ${plans.length + 1}/${state.bonus?.max || 1}`
      : p.action === 'bless' ? (permCasting ? `✨ ${blessed?.name || 'cast'}` : state.blessMode ? '📎 pick a card' : blessed ? `📎 ${blessed.name}` : 'empty')
      : p.action === 'cast' ? (permCasting ? '✨ casting' : '✨ cast')
      : p.action === 'consume' ? (permCasting ? '✨ ∀ casting' : '✨ spend ∀')
      : fxUi(p.id).possess ? possessPermLine()
      : p.action === 'retrap' && state.retrapMode ? '🪤 pick a card'
      : trapLine ? `${trapLine}${p.die ? ` ⚄${p.die}` : ''}`
      : p.die ? `⚄${p.die}` : 'perm';
    const powerBadge = p.die ? `<span class="perm-power" title="power ${p.die} — an enemy's emission must beat it to destroy this perm (Rule 24)">${p.die}</span>` : '';
    return `<div class="perm${p.action && !hasteSpent && !phylInactive ? ' clickable' : ''}${active ? ' active' : ''}${hasteSpent || phylInactive ? ' spent' : ''}${votedLow(p.id) ? ' voted-low' : ''}" data-k="${k}" title="${hasteSpent ? `Haste — used this turn; it comes back next turn. ${title}` : title}">${powerBadge}${key ? `<div class="k">${key}</div>` : ''}<div class="pi" data-icon="${escHtml(p.id)}"></div><div class="nm">${p.every ? '∀ ' : ''}${fxUi(p.id).summon ? '🐾 ' : ''}${p.name}</div>${effectSourceBadge(p.id, { compact: true })}<div class="cd">${cd}</div>${permDesc(p.id)}</div>`;
  }).join('');
  if (html === lastPermsHtml) return;
  lastPermsHtml = html;
  el.innerHTML = html;
  // the card's icon (2026-11-28: the holder showed none, the roster did) — a live node, as the roster's stack
  for (const m of el.querySelectorAll('.pi[data-icon]')) m.appendChild(makeSkillIcon(m.dataset.icon, { size: IS_MOBILE_UI ? 18 : 22, srcMark: false }));
  el.classList.toggle('many', perms.length + (classHtml ? 1 : 0) > 3);   // two rows: six fit where three did
  el.hidden = perms.length === 0 && !classHtml;
  moveTitlesToData(el);
  el.querySelectorAll('.perm.clickable:not(.class-card)').forEach(d => d.addEventListener('click', () => { clickPermanent(Number(d.dataset.k)); if (tapCount(`perm:${d.dataset.k}`) >= 3) commitNow('triple-click'); }));
  const cc = el.querySelector('.perm.class-card');
  if (cc) cc.addEventListener('click', (ev) => {
    const chip = ev.target.closest('.chip');
    if (chip?.dataset.classStat && (cs.archived || cs.tapped)) { clickClassColour(chip.dataset.classStat); return; }
    if (cc.classList.contains('clickable')) clickClassCard();
    else if (cs.blocked || cs.kind === 'passive') clickClassCard();   // explains why nothing happens
  });
}
// The stats a class needs = its colours (stat → elements), e.g. "Vitality (vitality/souls) · Matter (earth)".
function classStatsLine(classId, colours = null) {
  const cols = colours || state.classColours?.[classId] || {};
  return Object.entries(cols).map(([st, els]) => `${st[0].toUpperCase()}${st.slice(1)} (${els.map(x => x.replace('elem_', '')).join('/')})`).join(' · ');
}
// My class card clicked: the ability goes out with this action (toggle). Card-attach classes need the hand card first.
// Clicking / tapping any unit plays its mapped sounds — the next voice line on every tap (select → ready → order, else
// spawn / fx), per unit (sprites.js voice; media only, user 2026-11-25).
// A skill's / cast's sound is heard only within HEAR_RADIUS hexes of my unit (user 2026-12-05). No unit of mine on the
// map (spectating, dead) → heard as before.
const HEAR_RADIUS = 5;
function inEarshot(q, r) {
  const me = state.entities.find(e => e.peer_id === driverId());
  const t = me && Number.isInteger(me.tile_q) && Number.isInteger(me.tile_r) && (me.life ?? 1) > 0 ? { q: me.tile_q, r: me.tile_r } : null;
  if (!t || !Number.isInteger(q) || !Number.isInteger(r)) return true;
  return hexDistance({ q, r }, t) <= HEAR_RADIUS;
}
function playUnitSound(p) {
  return sounds.voice(resOf(p), { key: p.peer_id || '' });
}
function clickClassCard() {
  const cs = state.classState;
  if (!cs?.class_id || state.locked) return;
  if (cs.kind === 'passive') { logUI(`${cs.name} is passive — it fires by itself, once per turn${cs.used_turn === state.turn ? ' (already used this turn)' : ''}`, 'phase'); return; }
  if (cs.blocked && !cs.archived && !cs.tapped) { logUI(`${cs.name}: ${cs.blocked} — nothing to raise`, 'phase'); return; }
  if ((cs.needs === 'attach_effect' || cs.needs === 'attach_nonaction') && state.queuedAttach === null && !state.queuedClassAbility) {
    logUI(`${cs.name}: click the card in hand it works on first (it becomes the attached card), then the class card`, 'phase');
    return;
  }
  uilog('class-ability', { detail: cs.class_id });
  send({ kind: 'class_ability' });
  logUI(state.queuedClassAbility ? `${cs.name}: ability withdrawn` : `⚜ ${cs.name}: ${cs.text}`, 'phase');
}
// A colour of my tapped / archived class: emit it this action toward the untap / recast (any successful roll).
function clickClassColour(stat) {
  const cs = state.classState;
  if (!cs?.class_id || state.locked) return;
  const mode = cs.archived ? 'recast' : cs.tapped ? 'untap' : null;
  if (!mode) return;
  uilog('class-' + mode, { detail: stat });
  send({ kind: 'destroy', stat, [mode]: true });
  cancelPathJourney('manual pick');
  logUI(`⚒ emit ${stat} to ${mode} ${cs.name}`, 'phase');
}
// The creatures my permanents hold, as the roster knows them.
function mySummoned() {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  return String(me?.summoned_csv || '').split(',').filter(Boolean).map(id => state.entities.find(p => p.peer_id === id) || { name: id });
}
// Teams, as peer.mjs sideOf(): A = player + npc_a (and their summons), B = npc_b,
// C = the third team (player_c + npc_c). Ally / enemy is always relative to me.
// D = the fourth team (player_d + npc_d, user ruling 2026-11-15).
function sideOfAlliance(a) { return (a === 'player' || a === 'npc_a') ? 'A' : a === 'npc_b' ? 'B' : (a === 'player_c' || a === 'npc_c') ? 'C' : (a === 'player_d' || a === 'npc_d') ? 'D' : a; }
function sameSide(e) {
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  return sideOfAlliance(e?.alliance) === sideOfAlliance(me?.alliance || 'player');
}
// Invisibility (user ruling 2026-11-14): an ENEMY holding the permanent is off my map, roster, hover and
// click targets unless I am invisible too; allies still see it (drawn faded). Per-viewer filter only — the
// resolver decides hits from the same permanents_csv on every peer.
const hasInvis = (e) => String(e?.permanents_csv || '').split(',').some(id => fxUi(id).hides);
function hiddenFromMe(e) {
  if (!e || e.peer_id === state.myPeerId || !hasInvis(e) || sameSide(e)) return false;
  return !hasInvis(state.entities.find(p => p.peer_id === state.myPeerId));
}
// Team label (user spec): a creature belongs to "<Owner> Team" when summoned, bound or
// raised, else it is a "Monster"; characters read You / <name> Team / Ally / Enemy.
function teamLabel(e) {
  const isFoe = !sameSide(e);
  const owner = e.owner_peer_id ? state.entities.find(p => p.peer_id === e.owner_peer_id) : null;
  if (e.owner_peer_id) return `${owner?.peer_id === state.myPeerId ? 'Your' : (owner?.name || peerShort(e.owner_peer_id))} Team`;
  if (e.creature_id || e.source_id?.startsWith('mon_')) return isFoe ? (sideOfAlliance(e.alliance) === 'C' ? 'Team C' : sideOfAlliance(e.alliance) === 'D' ? 'Team D' : 'Monster') : 'Ally';
  if (e.peer_id === state.myPeerId) return 'You';
  if (e.alliance === 'player' || e.alliance === 'player_c' || e.alliance === 'player_d') return `${e.name} Team`;
  return isFoe ? 'Enemy' : 'Ally';
}
// Keys 9 0 - = address the n-th permanent WITH an ability.
function clickPermanentKey(n) {
  const all = myPermCards();
  const k = all.findIndex((p, i) => p.action && all.slice(0, i).filter(x => x.action).length === n);
  if (k >= 0) clickPermanent(k);
}
function clickPermanent(k) {
  const p = myPermCards()[k];
  if (!p || state.locked) return;
  uilog('permanent', { detail: p.id });
  if (p.action === 'aura') {
    if (state.queuedEffect === null) { logUI('pick an effect first — the Aura ∀ carries it to everyone within 10 hexes', 'phase'); return; }
    state.withAura = !state.withAura;
    sendQueue(); renderDeck();
  }
  if (p.action === 'bonus') {
    if (!state.bonus?.balefire && state.bonus?.haste_spent) { logUI('⚡ Haste is used this turn — it comes back next turn', 'phase'); return; }
    if (state.bonus?.plans?.length) { state.bonusPlans = []; send({ kind: 'bonus', plans: [] }); logUI('bonus rounds cleared', 'phase'); clearQueuePick(); return; }
    state.bonusMode = !state.bonusMode;
    // Entering the pick starts from a clean queue; leaving it without committing drops the pick.
    clearQueuePick();
    logUI(state.bonusMode ? `⚡ bonus round 1/${state.bonus?.max || 1}: pick an action (or a skill — it brings its action) and it is committed at once` : 'bonus pick cancelled', 'phase');
    renderDeck();
  }
  if (p.action === 'bless') {
    // 2026-12-05 (user): a Blessing holding an effect casts it on a click (its card stays under it); a second click
    // cancels that and picks another card (the next effect card clicked in hand replaces it); empty → the pick.
    const blessed = (state.channels || []).find(ch => ch.holder === p.id);
    if (state.permCast === p.id) {
      send({ kind: 'perm_cast', holder: p.id }); state.blessMode = true;
      logUI('📎 Blessing: click an effect card in hand — it goes under the Blessing (the old card is discarded); click the Blessing again to cancel', 'phase');
    } else if (state.blessMode || !blessed) {
      state.blessMode = !state.blessMode;
      logUI(state.blessMode ? '📎 Blessing: click an effect card in hand — it goes under the Blessing (the old card is discarded)' : 'blessing pick cancelled', 'phase');
    } else {
      send({ kind: 'perm_cast', holder: p.id }); clearQueuePick();
      logUI(`✨ casting ${blessed.name} from the Blessing — Posture / Empty Posture emits it`, 'phase');
    }
    renderDeck(); renderPerms();
  }
  if (p.action === 'retrap') {
    // Traps Mastery (user 2026-12-07): click, then an effect card in hand — it becomes the trap under the permanent.
    state.retrapMode = !state.retrapMode;
    logUI(state.retrapMode ? '🪤 Traps Mastery: click an effect card in hand — it becomes the trap (the old card is discarded)' : 'trap swap cancelled', 'phase');
    renderDeck(); renderPerms();
  }
  if (p.action === 'consume') {
    // Awake (user 2026-12-19): spend the permanent — its card is cast as the ∀ (toggle; the permanent goes when it lands).
    send({ kind: 'perm_cast', holder: p.id });
    if (state.permCast !== p.id) clearQueuePick();
    logUI(state.permCast === p.id ? 'cast from the permanent cancelled' : `✨ ${p.name} ∀ from the permanent — Posture / Empty Posture emits it; the permanent is spent when it lands`, 'phase');
    renderDeck(); renderPerms();
  }
  if (p.action === 'cast') {
    // Confusion ∀ (user 2026-12-05): cast its effect from the permanent without losing it (toggle).
    send({ kind: 'perm_cast', holder: p.id });
    if (state.permCast !== p.id) clearQueuePick();
    logUI(state.permCast === p.id ? 'cast from the permanent cancelled' : `✨ casting ${p.name} from its permanent — Posture / Empty Posture emits it`, 'phase');
    renderDeck(); renderPerms();
  }
  if (p.action === 'phylactery') {
    // User ruling 2026-11-17: one click — the peer's resolver shatters the nearest enemy's best permanent (toggle).
    state.phylacteryMode = false;
    if (!state.queuedPhylactery && !state.phylacteryTarget) { logUI('💀 Phylactery inactive — no enemy with a permanent near you', 'phase'); return; }
    const t = state.phylacteryTarget;
    send({ kind: 'phylactery' });
    uilog('phylactery', { detail: t ? `${t.peer_id} ${t.perm}` : 'clear' });
    logUI(state.queuedPhylactery ? 'phylactery cancelled' : `💀 Phylactery → ${t.name}'s ${String(t.perm).replace(/^(skill|effect)_/, '').replace(/_/g, ' ')} shatters at the end of this action (spends the Phylactery)`, 'phase');
    renderPerms();
  }
}
function clearQueuePick() {
  state.queued = []; state.queuedSkills = []; state.queuedExtra = null; state.queuedEffect = null; state.queuedEffect2 = null; state.queuedChain = []; state.withAura = false; state.queuedIsAuto = false;
  sendQueue();
}
// Space in bonus mode commits one bonus plan; after the last one (or when the
// allowance is used up) the queue goes back to the normal action.
function commitBonus() {
  if (!state.queued.length) { logUI('bonus round: pick an action first', 'phase'); return; }
  const plan = { slots: state.queued, skills: state.queuedSkills, extra: state.queuedExtra, effect: state.queuedEffect, destroy: state.destroy?.stat || null, target: state.target && typeof state.target === 'object' ? { q: state.target.q, r: state.target.r } : state.target };
  state.bonusPlans = [...state.bonusPlans, plan];
  send({ kind: 'bonus', plans: state.bonusPlans });
  const max = state.bonus?.max || 1;
  // A cast still emitting elements rides on into the next bonus plan.
  const eff = state.queuedEffect !== null ? state.hand[state.queuedEffect] : null;
  const carried = eff && !eff.is_instant ? state.queuedEffect : null;
  const stepsSoFar = carried !== null ? state.bonusPlans.filter(b => b.effect === carried).length : 0;
  const carryOn = carried !== null && stepsSoFar < castLength(eff, false) && state.bonusPlans.length < max;
  clearQueuePick();
  if (state.bonusPlans.length >= max) {
    state.bonusMode = false;
    logUI(`⚡ ${state.bonusPlans.length} bonus round(s) committed — Haste is spent until next turn; now pick your normal action (it commits when planning ends)`, 'phase');
  } else {
    if (carryOn) { const pi = firstActionIdx('P'); state.queued = [pi >= 0 ? pi : 'EMPTY']; state.queuedEffect = carried; sendQueue(); }
    logUI(`⚡ bonus round ${state.bonusPlans.length + 1}/${max}: pick the next (Space commits; click the ⚡ card to stop)`, 'phase');
  }
  renderDeck();
}
// Cards already committed to a bonus plan are spent — except an effect still being cast there.
const inBonusPlan = (card) => {
  if (!card) return false;
  const plans = state.bonus?.plans || [];
  if (!plans.some(b => b.card_ids?.includes(card.card_id))) return false;
  if (isEffect(card) && !card.is_instant) {
    const steps = plans.filter(b => b.card_ids?.includes(card.card_id)).length;
    if (steps < castLength(card, false) && state.bonusMode) return false;
  }
  return true;
};
// A permanent whose holder is safe while resting (ui.rest_keeps ∋ EP: Sanctuary today).
const sanctuaryPerm = () => myPermanents().find(p => skUi(p).rest_keeps?.includes('EP')) || null;
const inSanctuary = () => !!sanctuaryPerm();

// Smith charges (user 2026-12-05): no charge is spent by a default pick while nothing threatens me — THREAT_AREA as
// peer.mjs (a hostile unit within 2 hexes: another side, or a villager hostile to me; never a neutral villager).
const THREAT_AREA_UI = 2;
function chargesHeld() { return Object.values(state.charges || {}).some(c => c && c.n > 0 && !c.broken); }
function threatNear() {
  const me = state.entities.find(p => p.peer_id === driverId());
  if (!me || !Number.isInteger(me.tile_q)) return true;   // unknown: keep the old default
  return state.entities.some(e => e.peer_id !== me.peer_id && (e.life ?? 0) > 0 && Number.isInteger(e.tile_q) && !hiddenFromMe(e)
    && (e.npc_id ? String(e.hostile_to_csv || '').split(',').includes(state.myPeerId) : !sameSide(e))
    && hexDistance(me, e) <= THREAT_AREA_UI);
}
function autoselectFirstHandCard() {
  // Rule-of-thumb UX: default the queue to the first hand card so the auto-
  // commit at timer-0 picks something sensible when the player doesn't act.
  // Falls back to the EMPTY slot if the hand is empty for some reason.
  // In Sanctuary the default is the Empty Posture instead: the hero cannot be
  // hurt while resting there, and any other action or skill ends the refuge —
  // so leaving it has to be the player's deliberate pick.
  const firstIdx = state.hand.findIndex(c => isAction(c));
  if (inSanctuary()) {
    state.queued = ['EMPTY']; state.target = null;
    logUI('Sanctuary: resting in Empty Posture — nothing can hurt you; picking any action or skill leaves it', 'phase');
  }
  else if (firstIdx >= 0 && chargesHeld() && !threatNear()) {
    // charged and nothing near: Empty Posture, so standing / waiting never burns a charge
    state.queued = ['EMPTY']; state.target = null;
    if (!state.ui._chgIdleSaid) logUI('⚒ charged gear: resting in Empty Posture until an enemy comes within 2 hexes — pick a card yourself to spend a charge', 'phase');
    state.ui._chgIdleSaid = true;
  }
  else if (firstIdx >= 0) { state.queued = [firstIdx]; state.ui._chgIdleSaid = false; }
  else state.queued = ['EMPTY'];
  state.queuedSkills = [];
  state.queuedExtra = null;
  state.queuedEffect = null;
  state.queuedEffect2 = null;
  state.queuedChain = [];
  state.withAura = false;
  state.queuedIsAuto = true;
  sendQueue();
}

// A cast still emitting (or re-emitting a failed point-buy — the count stands):
// pick its card(s) again on a Posture so the next action carries on with it.
function castContinue() {
  const ids = state.casting?.card_ids || [];
  if (!ids.length || state.lostActions > 0) return false;
  const k = state.hand.findIndex(c => c && c.card_id === ids[0]);
  // A cast from my class / a permanent (the Summoner's Summoning, 2026-12-09): its card is not in hand — the peer keeps
  // it going on its own (permCast re-queued at the end of the action); I only queue the Posture / Empty Posture.
  const fromPerm = k < 0 && !!state.casting.from_perm;
  if (k < 0 && !fromPerm) return false;
  const pi = firstActionIdx('P');
  const keepCarrier = typeof state.queued[0] === 'number' && !castLocksOut(state.hand[state.queued[0]]) && isAction(state.hand[state.queued[0]]);
  state.queued = [keepCarrier ? state.queued[0] : pi >= 0 ? pi : 'EMPTY'];
  state.queuedSkills = []; state.queuedExtra = null;
  state.queuedEffect = fromPerm ? null : k;
  state.ui.castGoesOnAt = fromPerm ? `${state.turn}.${state.round}` : null;   // (no hand card to mark it: once per action)
  const k2 = state.casting.every && !fromPerm ? state.hand.findIndex((c, j) => j !== k && c && ids.includes(c.card_id)) : -1;
  state.queuedEffect2 = k2 >= 0 ? k2 : null;
  state.queuedChain = [];
  state.withAura = !!state.casting.aura;
  state.queuedIsAuto = true;
  sendQueue();
  renderDeck();
  logUI(`✺ ${state.casting.name} goes on — element ${state.casting.step + 1}/${state.casting.of} (click another action twice to break it off)`, 'phase');
  return true;
}

// ---- HUD telemetry pill: RAM · hexes held · map share (peer `telemetry` message, every ~5 s) ----
// One short segment in the top bar; the per-node detail lives in the tooltip (desktop) and in a
// tap popover (phone). Text is only written when it changed, so this never touches the DOM per frame.
const TELEM_ALL_KEY = 'chaosd6.telemShareAll';   // '1' → companions & monsters count too (default: players only)
let telemLast = null, telemBarText = '', telemTitle = '', telemPopHtml = '';
const fmtMB = b => `${Math.round(b / 1048576)}`;
const fmtInt = n => Number(n || 0).toLocaleString('en-US');
function telemShareAll() { try { return localStorage.getItem(TELEM_ALL_KEY) === '1'; } catch { return false; } }
// Network table (peer net-stats.mjs, rolling last minute): per layer msgs + KB out/in, Gun wire + graph size.
function telemNetLines(n) {
  if (!n?.layers) return [];
  const kb = b => { const k = (b || 0) / 1024; return k < 10 ? k.toFixed(1) : String(Math.round(k)); };
  const row = (name, om, ob, im, ib) => `${name.padEnd(9)}${String(om).padStart(6)}${kb(ob).padStart(7)}${String(im).padStart(6)}${kb(ib).padStart(7)}`;
  const out = ['Network, last minute:', `${'layer'.padEnd(9)}${'↑msg'.padStart(6)}${'↑KB'.padStart(7)}${'↓msg'.padStart(6)}${'↓KB'.padStart(7)}`];
  for (const [name, l] of Object.entries(n.layers)) {
    if (!l.out.msgs && !l.in.msgs && name !== 'gun') continue;
    out.push(row(name, l.out.min_msgs, l.out.min_bytes, l.in.min_msgs, l.in.min_bytes));
  }
  const w = n.gun_wire;
  if (w) out.push(row('gun wire', w.out_msgs, w.out_bytes, w.in_msgs, w.in_bytes));
  const g = n.graph || {};
  const wr = Object.entries(n.gun_writes || {}).map(([k, v]) => `${k} ${v.min}`).join(', ');
  out.push(`Gun graph: ${fmtInt(g.nodes)} nodes ~${((g.approx_bytes || 0) / 1048576).toFixed(1)} MB${wr ? `; field writes/min ${wr}` : ''}`);
  return out;
}
// Memory per unit (peer telemetry `units`, peer.mjs pollUnitMem, each unit's report ≤ 10 s old): me first, then every
// other unit this game runs sorted by memory, a total, and on the phone the part of the app process that is not Node.
// Desktop: every unit is its own Node process (rss its own). Phone: one app process, every unit a worker thread — heap /
// external are that isolate's, rss is the app's, so the units are sorted and summed by heap_total + external there.
const NODE_RUNTIME_MB = { base: 30, worker: 8 };   // phone estimate of Node's native memory outside the heaps (binary, libuv; per worker: thread stack + isolate + env)
function telemUnitLines(m) {
  const units = Array.isArray(m.units) ? m.units : null;
  if (!units) return [];   // an older peer
  const MB = 1048576, heapOf = u => (u.heap_total || 0) + (u.external || 0);
  // villager / siege: the role says it (smith, catapult); otherwise kind · role
  const kindTxt = u => [u.kind && !['other', 'villager'].includes(u.kind) && !(u.kind === 'siege' && u.role) ? u.kind : '', u.role || (u.kind === 'villager' ? 'villager' : ''), u.follower ? 'follows' : ''].filter(Boolean).join(' · ') || 'unit';
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const me = { name: m.self?.name || 'me', kind: 'hero', role: m.self?.kind && m.self.kind !== 'hero' ? m.self.kind : '', heap_used: m.mem?.heap_used || 0, heap_total: m.mem?.heap_total || 0, external: m.mem?.external || 0, rss: m.mem?.rss || 0, at: m.at };
  const key = u => (m.mobile ? heapOf(u) : (u.rss || heapOf(u)));
  // Team hosts (T2, 2026-12-02; team-hosts.mjs): the units of one host share its isolate — every one of them reports
  // the same heap (and on the desktop the same process rss). One row per host with its numbers, its units below it
  // without numbers; the totals count each host once.
  const hosts = new Map(), solo = [];
  for (const u of units) {
    if (!u.host) { solo.push(u); continue; }
    let g = hosts.get(u.host);
    if (!g) hosts.set(u.host, g = { name: u.host_name || 'team', members: [], rep: u });
    g.members.push(u);
    if ((u.at || 0) > (g.rep.at || 0)) g.rep = u;
  }
  const items = [...solo.map(u => ({ u })), ...[...hosts.values()].map(g => ({ g, u: { ...g.rep, name: `${g.name} host`, kind: 'host', role: `${g.members.length} unit${g.members.length > 1 ? 's' : ''}`, follower: false } }))];
  const sorted = items.sort((a, b) => key(b.u) - key(a.u) || String(a.u.name).localeCompare(String(b.u.name)));
  const row = (u) => {
    const stale = m.at && u.at && m.at - u.at > 30_000 ? '~' : '';
    const heap = `${fmtMB(u.heap_used || 0)}/${fmtMB(u.heap_total || 0)}`;
    const last = m.mobile ? fmtMB(u.external || 0) : fmtMB(u.rss || 0);
    const k = cut(kindTxt(u), 17);
    return `${`${cut(`${stale}${u.name || u.label}`, 32 - k.length - 3)} (${k})`.padEnd(32)}${heap.padStart(9)}${last.padStart(6)}`;
  };
  const member = (u) => { const k = cut(kindTxt(u), 14); return `  · ${cut(u.name || u.label, 32 - 4 - k.length - 3)} (${k})`; };
  const isolates = 1 + solo.length + hosts.size;
  const out = [`Memory by unit, MB (${units.length + 1} unit${units.length ? 's' : ''}${hosts.size ? ` in ${isolates} heaps, ${hosts.size} team host${hosts.size > 1 ? 's' : ''}` : ''}${m.mobile ? ', one app process' : ', one process each'}):`,
    `${'unit'.padEnd(32)}${'heap'.padStart(9)}${(m.mobile ? 'ext' : 'rss').padStart(6)}`, row(me),
    ...sorted.flatMap(({ u, g }) => (g ? [row(u), ...g.members.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).map(member)] : [row(u)]))];
  const all = [me, ...sorted.map(x => x.u)];
  const sumUsed = all.reduce((a, u) => a + (u.heap_used || 0), 0), sumTot = all.reduce((a, u) => a + (u.heap_total || 0), 0);
  if (!m.mobile) {
    out.push(`Total: rss ${fmtMB(all.reduce((a, u) => a + (u.rss || 0), 0))} MB · heaps ${fmtMB(sumUsed)}/${fmtMB(sumTot)} MB`);
  } else {
    const heaps = all.reduce((a, u) => a + heapOf(u), 0), runtime = (NODE_RUNTIME_MB.base + NODE_RUNTIME_MB.worker * (isolates - 1)) * MB;
    const app = m.mem?.rss || 0, rest = Math.max(0, app - heaps - runtime);
    out.push(`Total Node heaps + external: ${fmtMB(heaps)} MB (used ${fmtMB(sumUsed)}/${fmtMB(sumTot)})`,
      `Node runtime ≈ ${fmtMB(runtime)} MB (estimate: ${NODE_RUNTIME_MB.base} + ${NODE_RUNTIME_MB.worker} per worker)`,
      `Godot + WebView + graphics ≈ ${fmtMB(rest)} MB (estimate: app rss ${fmtMB(app)} − heaps − runtime)`);
  }
  if (sorted.some(({ u }) => m.at && u.at && m.at - u.at > 30_000)) out.push('~ = no fresh report for 30 s (booting or busy)');
  return out;
}
function renderTelemetry() {
  const m = telemLast; if (!m) return;
  const el = document.getElementById('telem'); if (!el) return;
  const ui = performance?.memory?.usedJSHeapSize;   // Chrome / Android WebView only
  const all = telemShareAll();
  const shares = (m.shares || []).filter(s => all || s.role === 'player');
  const known = shares.filter(s => typeof s.pct === 'number');
  const top = known.length ? Math.max(...known.map(s => s.pct)) : null;
  const avg = known.length ? known.reduce((a, s) => a + s.pct, 0) / known.length : null;
  const rss = m.mem?.rss || 0, heap = m.mem?.heap_used || 0;
  const bar = `RAM ${fmtMB(rss)} MB${ui ? ` (UI ${fmtMB(ui)})` : ''} · ⬡ ${fmtInt(m.map?.tiles)}${top != null ? ` · ⇄ ${Math.round(top)}%` : ''}`;
  const pctTxt = s => (typeof s.pct === 'number' ? `${s.exact ? '' : '~'}${Math.round(s.pct)}%` : '?');
  const rssLabel = m.mobile ? 'app process (Godot + Node + WebView host)' : 'peer process (Node)';
  const lines = [
    `RAM: ${fmtMB(rss)} MB rss — ${rssLabel}; Node heap ${fmtMB(heap)} / ${fmtMB(m.mem?.heap_total || 0)} MB`,
    ui ? `UI (this page) JS heap: ${fmtMB(ui)} MB` : 'UI JS heap: n/a in this browser',
    ...telemUnitLines(m),
    `Hexes held locally: ${fmtInt(m.map?.tiles)} in ${fmtInt(m.map?.blocks)} blocks`,
    shares.length ? `Share of my hexes they also hold (${all ? 'all nodes' : 'players'}${avg != null ? `, avg ${Math.round(avg)}%` : ''}):` : `No other ${all ? 'node' : 'player'} known in this dimension`,
    ...shares.slice().sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1)).map(s => `  ${s.name}${s.role !== 'player' ? ` (${s.role})` : ''} ${pctTxt(s)}${s.tiles != null ? ` of ⬡ ${fmtInt(s.tiles)}` : ''}${s.source === 'door' ? ' · via Door' : s.fresh ? '' : ' · stale'}`),
    ...telemNetLines(m.net),
  ];
  const title = lines.join('\n');
  if (bar !== telemBarText) { el.textContent = bar; telemBarText = bar; }
  if (title !== telemTitle) { el.title = title; telemTitle = title; }
  const pop = document.getElementById('telem-pop');
  if (pop && !pop.hidden) {
    const html = `${lines.map(l => `<div>${escHtml(l)}</div>`).join('')}<label class="tp-opt"><input type="checkbox" id="telem-all"${all ? ' checked' : ''}> include companions &amp; monsters</label>`;
    if (html !== telemPopHtml) { pop.innerHTML = html; telemPopHtml = html; }
  }
}
function onTelemetry(m) { telemLast = m; renderTelemetry(); }
function toggleTelemPop(ev) {
  ev?.stopPropagation?.();
  let pop = document.getElementById('telem-pop');
  if (!pop) {
    pop = document.createElement('div'); pop.id = 'telem-pop'; pop.hidden = true;
    pop.addEventListener('click', e => e.stopPropagation());
    pop.addEventListener('change', e => {
      if (e.target?.id !== 'telem-all') return;
      try { localStorage.setItem(TELEM_ALL_KEY, e.target.checked ? '1' : '0'); } catch {}
      telemPopHtml = ''; renderTelemetry();
    });
    document.body.appendChild(pop);
    document.addEventListener('click', () => { pop.hidden = true; });
  }
  pop.hidden = !pop.hidden;
  if (!pop.hidden) {
    const r = document.getElementById('telem').getBoundingClientRect();
    pop.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - 364))}px`; pop.style.top = `${r.bottom + 4}px`;
    telemPopHtml = ''; renderTelemetry();
  }
}
document.getElementById('telem')?.addEventListener('click', toggleTelemPop);

function setPhase(name, seconds, heartbeat, m = {}) {
  state.phase = name; state.seconds = seconds; state.heartbeat = heartbeat;
  // My hero's tile as my peer has it right now (phone test 2026-12-03, 10 units on the phone: the roster's entry for my
  // hero still had the tile before the last step — the peer publishes its own state after entering planning — so the
  // journey aimed its next Empty Move at the hex I already stood on and the hero walked only every third action).
  if (m.me_tile && Number.isInteger(m.me_tile.q)) {
    const me = state.entities.find(p => p.peer_id === state.myPeerId);
    if (me) { me.tile_q = m.me_tile.q; me.tile_r = m.me_tile.r; }
  }
  renderComboMarker();   // only lit during planning
  if (typeof m.turn === 'number') state.turn = m.turn;
  if (typeof m.round === 'number') state.round = m.round;
  if (typeof m.rounds_per_turn === 'number') state.roundsPerTurn = m.rounds_per_turn;
  document.getElementById('phase').textContent = name;
  document.getElementById('heartbeat').textContent = `tier: ${heartbeat ? 'strong (contact)' : 'reachable'}`;
  // Only the declaration window is worth a log line; the handshake phases
  // flash by in well under a second when the mesh is healthy.
  if (name === 'planning') logUI(`→ turn ${state.turn} · round ${state.round + 1}/${state.roundsPerTurn} (${seconds}s)`, 'phase');
  else if (name === 'game over') logUI(`→ game over${m.winner ? ` — ${m.winner}` : ''}`, 'phase');
  // Clock catch-up (2026-11-27): my peer was behind and jumped ahead; the skipped actions are gone but my staged pick
  // is kept for this one — a journey goes on as one EM at the farthest straight hex of its path (EM walks half the
  // way), anything else is re-sent as it was.
  if (name === 'planning' && m.catchup && (state.ui.pathPlan || state.queued.length)) {
    state.locked = false;
    if (state.ui.pathPlan && !state.ui.chasePeerId && resumeJourney()) { journeyLeap(); return; }
    if (!state.ui.pathPlan && state.queued.length) {
      sendQueue();
      if (state.target) send({ kind: 'target', target: state.target });
      logUI('clock catch-up — skipped actions forfeited, your pick is kept', 'phase');
      return;
    }
  }
  if (name === 'planning') {
    // New action — unlock, drop the stale target, auto-select a card. Discard
    // marks persist across the turn's rounds; the peer clears them at turn end.
    state.locked = false;
    state.target = null;
    state.queuedSkills = [];
    state.queuedExtra = null;
    state.queuedEffect = null;
    state.queuedEffect2 = null;
    state.queuedChain = [];
    state.withAura = false;
    state.bonusMode = false;
    state.bonusPlans = [];
    state.ui.selectedTarget = null;
    // Keep destinationTile across rounds — a right-click sets up a multi-round
    // journey, so each new planning phase should pick up along the path rather
    // than forget it. The auto-stage below replaces the usual first-card pick.
    // Armed combo: its slot's action is the pick — no first-card autoselect
    // and no auto-walk (comboAutoSelect re-runs when the snapshot advancing
    // combo_slot arrives, and again when the hand lands).
    state.castBroken = false;
    state.ui.castBreak = null;
    if (comboNeed()) {
      state.ui.destinationTile = null;
      state.ui.pathPlan = null;
      state.queued = [];
      comboAutoSelect();
    } else if (castContinue()) {
      state.ui.destinationTile = null;
      state.ui.pathPlan = null;
    } else if (!resumeJourney()) {
      state.ui.destinationTile = null;
      state.ui.pathPlan = null;
      autoselectFirstHandCard();
    }
  }
}

let ws;
function connect() {
  ws = new WebSocket(PEER_URL);
  ws.onopen = () => { document.getElementById('phase').textContent = 'linked to peer'; logUI(`WebSocket link to ${PEER_URL}`, 'phase'); };
  ws.onclose = () => { document.getElementById('phase').textContent = 'disconnected'; setTimeout(connect, 1000); };
  ws.onerror = () => { document.getElementById('phase').textContent = 'ws error'; };
  ws.onmessage = (ev) => {
    try {
      const m = JSON.parse(ev.data);
      if (m.kind === 'hello') {
        // Tell the renderer to snap any entity updates for the next 1.5 s
        // instead of sliding — this is a (re)connect, so initial positions
        // should land where they are, not animate from wherever the renderer
        // last had them.
        state.ui.coldSyncUntil = performance.now() + 1500;
        state.myPeerId = m.peer_id;
        state.hand = m.hand || [];
        if (typeof m.deck_count    === 'number') state.deckCount    = m.deck_count;
        if (typeof m.discard_count === 'number') state.discardCount = m.discard_count;
        if (Array.isArray(m.archive)) state.archive = m.archive;
        if (Array.isArray(m.will_archive)) state.willArchive = new Set(m.will_archive);
        if (typeof m.deck_min === 'number') state.deckMin = m.deck_min;
        if (typeof m.circulating === 'number') state.circulating = m.circulating;
        if (typeof m.turn === 'number') state.turn = m.turn;
        if (typeof m.round === 'number') state.round = m.round;
        if (typeof m.rounds_per_turn === 'number') state.roundsPerTurn = m.rounds_per_turn;
        // Merge rather than overwrite — the peer's initial hello may lag Gun's
        // own peer catalog.
        mergeEntities(m.peers || []);
        if (m.entity?.stats) mergeEntities([{ peer_id: m.peer_id, stats: m.entity.stats }]);
        if (m.class_colours) state.classColours = m.class_colours;
        if (m.class_texts) state.classTexts = m.class_texts;
        if (m.class_ui) state.classUi = m.class_ui;   // phase 5: per class {needs_hint, ability_label, icon, notice, reanim}
        if (m.effect_ui) state.effectUi = m.effect_ui;   // F8: per effect {every_instant, hides, link, perm_action, target_hint, perm_help}
        applySkillUi(m, false);   // skill isolation: hello.skill_ui + hello.building_skills, before applyMap / any render
        if (m.class_state) state.classState = m.class_state;
        state.dimension = m.dimension || state.dimension;
        applyMap(m.map);
        document.title = `ChaosD6 — ${state.dimension}`;
        document.getElementById('dim-name').textContent = `dimension: ${state.dimension}`;
        document.getElementById('door').textContent = `${m.door ? `door: ${m.door} · ` : ''}peer: ${m.peer_id}`;
        logUI(`peer hello — alliance ${m.alliance}, hand ${state.hand.length}`, 'phase');
        hideEntering();
        // Hello arrives after our first setPhase() has already attempted to
        // auto-select from an empty hand. Re-run now that we have cards.
        if (state.phase === 'planning' || state.phase === 'connecting…' || state.phase === 'linked to peer') {
          autoselectFirstHandCard();
        }
        renderComboMarker();
      }
      if (m.kind === 'map') applyMap(m.map);
      if (m.kind === 'telemetry') onTelemetry(m);
      if (m.kind === 'phase') setPhase(m.name, m.seconds || 0, !!m.heartbeat, m);
      if (m.kind === 'skill-fx') playSkillFx(m);
      if (m.kind === 'hand')  {
        state.hand = m.hand || state.hand;
        if (typeof m.raid_status === 'string') { const rp = document.getElementById('raid-pill'); if (rp) { rp.hidden = !m.raid_status; rp.textContent = m.raid_status; rp.title = m.raid_status; } }   // R6: the raid I joined / am asked to
        if (typeof m.deck_count    === 'number') state.deckCount    = m.deck_count;
        if (typeof m.discard_count === 'number') state.discardCount = m.discard_count;
        if (Array.isArray(m.archive)) state.archive = m.archive;
        if (Array.isArray(m.will_archive)) state.willArchive = new Set(m.will_archive);
        if (typeof m.deck_min === 'number') state.deckMin = m.deck_min;
        if (typeof m.circulating === 'number') state.circulating = m.circulating;
        if (m.notice) logUI(m.notice, 'phase');
        if (typeof m.field_note === 'string') fieldNoteOverMe(m.field_note);
        if (typeof m.loot_notice === 'string') floatOverMe(cleanSayUI(m.loot_short || m.loot_notice, 120), m.loot_ok !== false, '', cleanSayUI(m.loot_notice, 160));   // 2026-12-05 loot
        // Profile moments (card won / lost on a kill, a teammate's gate) also get a banner over the map.
        // Hidden building / dungeon traps too: they hurt without a killer, so the banner is the only clue.
        const trapNotice = /^⚠ (A hidden trap|You explore the dungeon)/u.test(m.notice || '');
        // A won player-branch skill / effect (🏆 You took <name> from …) carries its source badge on the banner.
        const won = m.notice?.startsWith('🏆') ? [...state.archive].reverse().find(c => (isSkill(c) || isEffect(c)) && m.notice.includes(`took ${c.name} from`)) : null;
        if (m.notice && (/^(🏆|☠|⚑|🐉)/u.test(m.notice) || trapNotice)) profileBanner(m.notice, m.notice.startsWith('☠') || trapNotice ? 'loss' : m.notice.startsWith('🏆') ? 'gain' : 'gate', { badge: won ? effectSourceBadge(won) : '' });
        if (Array.isArray(m.queued)) state.queued = m.queued;
        if (Array.isArray(m.queued_skills)) state.queuedSkills = m.queued_skills;
        if (m.queued_extra !== undefined) state.queuedExtra = typeof m.queued_extra === 'number' ? m.queued_extra : null;
        if (m.queued_effect !== undefined) state.queuedEffect = typeof m.queued_effect === 'number' ? m.queued_effect : null;
        if (m.queued_effect2 !== undefined) state.queuedEffect2 = typeof m.queued_effect2 === 'number' ? m.queued_effect2 : null;
        if (Array.isArray(m.queued_chain)) state.queuedChain = m.queued_chain.filter(i => typeof i === 'number');
        if (m.aura !== undefined) state.withAura = !!m.aura;
        if (m.bonus !== undefined) state.bonus = m.bonus || { max: 0, balefire: 0, plans: [] };
        if (typeof m.turn === 'number') state.turn = m.turn;
        if (typeof m.round === 'number') state.round = m.round;
        if (m.casting !== undefined) state.casting = m.casting || null;
        if (m.destroy !== undefined) state.destroy = m.destroy || null;
        if (Array.isArray(m.relics)) state.relics = m.relics;   // City-Heart Relics near me (2026-12-07)
        if (m.relic !== undefined) state.relic = m.relic || null;
        if (typeof m.lost_actions === 'number') { if (m.lost_actions > state.lostActions) logUI(`you lose ${m.lost_actions} action${m.lost_actions > 1 ? 's' : ''} — Empty Posture until it passes`, 'phase'); state.lostActions = m.lost_actions; }
        if (m.turn_end) { state.willDiscard.clear(); logUI(`turn end — hand refilled to ${state.hand.length}`, 'phase'); }
        // 2026-10-29 batch: what rides on the queued cast and what my permanents hold.
        if (m.queued_attach !== undefined) state.queuedAttach = typeof m.queued_attach === 'number' ? m.queued_attach : null;
        if (m.queued_link !== undefined) state.queuedLink = m.queued_link || null;
        if (m.queued_elem !== undefined) state.queuedElem = m.queued_elem || null;
        if (m.queued_phylactery !== undefined) state.queuedPhylactery = m.queued_phylactery || null;
        // Classes (user ruling 2026-10-30): my class card's state and whether its ability is queued this action.
        if (m.class_state !== undefined) state.classState = m.class_state || null;
        if (m.queued_class_ability !== undefined) state.queuedClassAbility = !!m.queued_class_ability;
        // Possess (user ruling 2026-10-30): while it stands I play the possessed unit — my picks drive it, my hero holds.
        if (m.possessing !== undefined && (m.possessing || null) !== (state.possessing || null)) {
          state.possessing = m.possessing || null;
          const who = state.entities.find(p => p.peer_id === state.possessing);
          logUI(state.possessing ? `👁 you play ${who?.name || peerShort(state.possessing)} now — your action and target drive it, your hero holds, until your Possess permanent is destroyed or it dies` : 'possession over — you play your own hero again', 'phase');
        }
        // Possess 2026-11-17: the archive creature picked for my next Possess, my permanent's mode, the Phylactery's aim.
        if (m.possess_pick !== undefined) state.possessPick = m.possess_pick || null;
        if (m.possess_mode !== undefined) state.possessMode = m.possess_mode || null;
        if (m.phylactery_target !== undefined) state.phylacteryTarget = m.phylactery_target || null;
        if (Array.isArray(m.channels)) state.channels = m.channels;
        if (m.charges && typeof m.charges === 'object') state.charges = m.charges;   // phase E: Smith charges
        if (Array.isArray(m.dragon_stash)) { state.dragonStash = m.dragon_stash.slice(0, 40); if (!document.getElementById('archive-popup')?.hidden) renderStashSection(); }   // 2026-12-21
        if (Array.isArray(m.quest_log)) state.questLog = m.quest_log.slice(0, 16).map(x => ({ ...x, name: cleanSayUI(x.name, 80), need: cleanSayUI(x.need, 80), giver: cleanSayUI(x.giver, 60), team: cleanSayUI(x.team, 60), race: cleanSayUI(x.race, 40) }));   // 2026-12-05 quest log
        if (Array.isArray(m.guild_call)) state.guildCall = m.guild_call;
        if (m.hint && Number.isInteger(m.hint.q)) addHint(m.hint);   // 2026-12-23: the Bard's answer → a remembered Map mark, pinned
        if (Array.isArray(m.reward_offers)) {   // 2026-12-23: a quest giver at 70 % / 90 % — choose the reward
          state.rewardOffers = m.reward_offers;
          const o = m.reward_offers.find(x => !rewardShown.has(x.qid));
          if (o && document.getElementById('stash-popup')?.dataset.mode !== 'reward') stashPopup({ npc: '', stash: { mode: 'reward', qid: o.qid, tier: o.tier, dragon: o.giver, village: o.name, cards: o.cards } });
        }   // 2026-12-23: I am a guild Master / a ruler → raid calls on the map
        if (m.village_guilds && typeof m.village_guilds === 'object') state.villageGuilds = m.village_guilds;   // 2026-12-20: the guilds of the villages near me (peer villageGuildsNear)
        if (Array.isArray(m.ptowers)) state.ptowers = m.ptowers;
        if (m.banned && typeof m.banned === 'object') state.banned = m.banned;   // 2026-11-30: codes my charged items forbid this action   // 2026-11-30: player towers near me (peer.mjs ptowersForUI)
        if (Array.isArray(m.sensed_traps)) {
          const seen = new Set(state.sensedTraps.map(t => `${t.by}:${t.q},${t.r}:${t.effect_id}`));
          for (const t of m.sensed_traps) if (!seen.has(`${t.by}:${t.q},${t.r}:${t.effect_id}`)) showPeek(`Super Sense: a ${t.name} trap (${t.elements.map(e => e.replace('elem_', '')).join('+')}) lies at (${t.q},${t.r}), laid by ${t.by_name} — it ${t.trigger === 'enter' ? 'springs on whoever steps in' : 'springs when its owner is targeted'}.`);
          state.sensedTraps = m.sensed_traps;
        }
        if (m.perm_cast !== undefined) state.permCast = m.perm_cast || null;   // 2026-12-05: the permanent whose held card I cast
        renderPerms(); renderRoster();
        // Combo marker + auto-pick (user ruling 2026-11-05): after the hand
        // settles, redraw the slot pips and, if the combo is armed with no
        // card queued, auto-queue a matching card for the current slot.
        renderComboMarker();
        comboAutoSelect();
        // The cast state can land after the planning phase message: re-pick it then.
        if (state.phase === 'planning' && !state.locked && !state.castBroken && state.queuedIsAuto && state.queuedEffect === null && state.casting?.card_ids?.length && !comboNeed() && state.ui.castGoesOnAt !== `${state.turn}.${state.round}`) castContinue();
      }
      // Vision / Super Sense: a popup with what was seen (a tile, an enemy's hand).
      // Effect provenance (chaosD6-Effects, E4 → E6): learned / shared / missing — see effectSourceNotice().
      if (m.kind === 'class_catalog') { state.classColours = { ...(state.classColours || {}), ...(m.class_colours || {}) }; state.classTexts = { ...(state.classTexts || {}), ...(m.class_texts || {}) }; state.classUi = { ...(state.classUi || {}), ...(m.class_ui || {}) }; renderRoster(); }   // CH: a foreign class became runnable here
      if (m.kind === 'skill_catalog') { applySkillUi(m, true); renderRoster(); }   // skill isolation: a foreign skill became runnable here
      if (m.kind === 'effect_source' || m.kind === 'skill_source' || m.kind === 'class_source') effectSourceNotice(m);   // skills: chaosD6-Skills (S4 → S6); CH: classes (chaosD6-Classes)
      if ((m.kind === 'effect_source' || m.kind === 'skill_source' || m.kind === 'class_source') && m.event !== 'missing') pvSeen(m.ref);   // PV: received for testing → vote control
      if (m.kind === 'proposal_votes' || m.kind === 'proposal_vote_saved') pvOnMessage(m);   // PV: my votes / save result
      if (m.kind === 'effect_result') onEffectResults(m);
      // A Manipulator swap (user 2026-12-04: "diminishing text, not a window"): a line rising and fading over my hero.
      // A tower's stone (2026-12-09): hop it there hex by hex (js/renderer.js) — the path once, here.
      if (m.kind === 'tower_shot' && m.from && m.to) {
        const a = (state.ui.towerShots ||= []);
        const path = [m.from, ...hexLine(m.from, m.to)];
        // 2026-12-22: the stone itself flies in the snapshots (siegeShots / incomingShots); from = to = a burst where it met
        if (!a.some(x => x.id === m.id) && path.length >= 1) a.push({ id: m.id, from: m.from, to: m.to, hit: !!m.hit, path, n: path.length - 1, startAt: performance.now() });
        if (a.length > 40) a.splice(0, a.length - 40);
      }
      if (m.kind === 'peek' && m.what === 'forced') floatOverMe(m.short || m.text, !!m.ok, '🎭', m.text);
      else if (m.kind === 'peek') showPeek(m.text || (m.what === 'hand' ? `${m.of_name}: ${(m.cards || []).map(c => c.name).join(', ')}` : `tile (${m.q},${m.r})`), m.cards || null);
      // Merge peer updates so a transient broadcast missing an entity doesn't
      // flicker it off the map / roster. The server never *removes* a peer
      // from its view, so we don't need an opposing delete path here.
      if (m.kind === 'peers') {
        mergeEntities(m.peers || []);
        // The peer prunes stale members and flags the broadcast; mirror the
        // removal so ghosts from dead processes leave the roster and map.
        if (m.dropped) { const keep = new Set((m.peers || []).map(p => p.peer_id)); state.entities = state.entities.filter(e => keep.has(e.peer_id)); syncPlacedBuildings(); }
        renderComboMarker();
        comboAutoSelect();   // combo_slot may have just advanced: pick that slot's action
      }
      if (m.kind === 'evt') {
        const env = m.env;
        // AI skirmish (game/llm-brain.mjs): a unit's line rides on its reveal → a speech balloon over it (renderer.js
        // drawSpeech) and a log line. Once per (turn, action, unit): my own reveal and the mesh echo carry the same line.
        if (env.type === 'evt_action_reveal' && typeof env.payload?.say === 'string') {
          const text = cleanSayUI(env.payload.say, 160);
          const key = `${env.turn}:${env.round}:${env.actor_peer_id}`;
          state._saidKeys ||= new Set();
          if (text && !state._saidKeys.has(key)) {
            state._saidKeys.add(key); if (state._saidKeys.size > 500) state._saidKeys = new Set([...state._saidKeys].slice(-100));
            const who = env.actor_peer_id;
            sayBalloon(who, text, SPEECH_MS, { onShow: () => logUI(`💬 ${peerShort(who)}: “${text}”`, 'evt', { peerId: who }) });   // queued: one balloon at a time
          }
        }
        // Fold commit/reveal/state_hash/push into one row per (actor, turn, round).
        if (env.type === 'evt_action_commit' || env.type === 'evt_action_reveal' || env.type === 'evt_state_hash' || env.type === 'evt_radicle_push') {
          onEnvelopeFold(env, !!m.from_peer);
        } else {
          // Anything we don't fold still shows up as its own line (debug clarity).
          logUI(`${env.type} by ${peerShort(env.actor_peer_id)}${m.from_peer ? ' (mesh)' : ''}`, 'evt', { peerId: env.actor_peer_id });
        }
        if (env.type === 'evt_state_hash' && IS_MOBILE_UI) applyResolvedRegion(env);
        if (env.type === 'evt_state_hash') {
          // Every peer independently emits an evt_state_hash for the turn, so
          // we'd log the same DMG line N× without a dedupe. Key by (turn,
          // target, amount, source).
          state._loggedDmg ||= new Set();
          const dmg = env.payload.damage_applied || [];
          const seqDelay = (env.payload.bonus_rounds || 0) * 1400;   // bonus rounds play first, in order; the normal action after
          for (const d of dmg) {
            const key = `${env.turn}:${env.round}:${d.target}:${d.amount}:${d.attacker || d.source || ''}:${d.bonus ? 'h' : ''}`;
            const dmgDelay = d.bonus ? 0 : seqDelay;
            if (state._loggedDmg.has(key)) continue;
            state._loggedDmg.add(key);
            // the two actions behind an action hit, "(A > EM)" (user 2026-12-07: on any non-zero damage)
            const vs = typeof d.vs === 'string' && /^[A-Z]{1,2} > [A-Z]{1,2}$/.test(d.vs) ? d.vs : '';
            logUI(`  DMG ${d.amount} → ${peerShort(d.target)}${vs ? ` (${vs})` : ''}`, 'damage', { peerId: d.target });
            // Floating "-N❤️" over the map, lerping dealer→victim.
            const atk = d.attacker ? state.entities.find(e => e.peer_id === d.attacker) : null;
            const tgt = state.entities.find(e => e.peer_id === d.target);
            // Voice: the attacker gloats when the hit is lethal. Victims'
            // life may already be updated by the `peers` broadcast, so treat
            // "≤0 now" or "this hit covers what was left" as a kill.
            if (atk && tgt && ((tgt.life ?? 1) <= 0 || (d.lethal === true) || (Number.isFinite(d.life_after) && d.life_after <= 0))) {
              sounds.play(resOf(atk), 'deathblow', { volume: 0.7 });
            }
            if (tgt && Number.isInteger(tgt.tile_q) && Number.isInteger(tgt.tile_r)) {
              state.ui.floatingDmgs.push({
                fromQ: atk?.tile_q ?? tgt.tile_q,
                fromR: atk?.tile_r ?? tgt.tile_r,
                toQ: tgt.tile_q,
                toR: tgt.tile_r,
                amount: d.amount,
                vs,
                how: typeof d.how === 'string' ? d.how.slice(0, 80) : '',   // effect damage: how it was summed (2026-12-25, informative)
                startAt: performance.now() + dmgDelay,
                duration: 2200,
              });
            }
          }
          if (state._loggedDmg.size > 500) state._loggedDmg = new Set([...state._loggedDmg].slice(-100));
          // A Summoning fell: its creature vanishes (💨 where it stood).
          state._loggedVanish ||= new Set();
          for (const v of env.payload.vanished || []) {
            const vk = `${env.turn}:${env.round}:${v.peer_id}`;
            if (state._loggedVanish.has(vk)) continue;
            state._loggedVanish.add(vk);
            logUI(`  💨 ${v.name || peerShort(v.peer_id)} ${v.bound ? 'is released from' : 'vanishes with'} ${peerShort(env.actor_peer_id)}'s Summoning`, 'damage', { peerId: v.peer_id });
            const at = Number.isInteger(v.q) ? v : state.entities.find(e => e.peer_id === v.peer_id);
            if (at && Number.isInteger(at.q ?? at.tile_q)) state.ui.floatingIcons.push({ effect: 'vanish', glyph: '💨', fromQ: at.q ?? at.tile_q, fromR: at.r ?? at.tile_r, toQ: at.q ?? at.tile_q, toR: at.r ?? at.tile_r, upOnly: true, startAt: performance.now() + seqDelay, duration: 2600 });
          }
          // Rule 8 journey outcomes. One line per actor per round; de-dup by
          // (turn, round, actor) since every peer's state_hash echoes them.
          state._loggedJourney ||= new Set();
          for (const j of env.payload.journey_results || []) {
            const jk = `${env.turn}:${env.round}:${j.actor}`;
            if (state._loggedJourney.has(jk)) continue;
            state._loggedJourney.add(jk);
            const who = peerShort(j.actor);
            if (j.outcome === 'complete') logUI(`  ${who} journey complete at (${j.q},${j.r}) [${j.action}]`, 'phase', { peerId: j.actor });
            else                           logUI(`  ${who} journey cancelled (blocked) → (${j.q},${j.r}) [${j.action}]`, 'phase', { peerId: j.actor });
            // If MY journey was blocked, tear down the local multi-round path
            // plan — otherwise next planning phase would auto-stage EM toward
            // the same contested tile and lose again.
            // (A chase re-routes to the enemy's new tile every action, so a lost step does not end it.)
            // (2026-12-13: only after JOURNEY_MAX_BLOCKS in a row — with 20+ units about, one tie with a villager ended every journey)
            if (j.actor === state.myPeerId && j.outcome === 'complete') state.ui.journeyBlocks = 0;
            if (j.actor === state.myPeerId && j.outcome === 'blocked' && Number.isInteger(j.q)) (state.ui.stepRefused ||= new Map()).set(`${j.q},${j.r}`, Date.now() + 30_000);   // the next path goes around it
            if (j.actor === state.myPeerId && j.outcome === 'blocked' && !state.ui.chasePeerId && state.ui.pathPlan) {
              state.ui.journeyBlocks = (state.ui.journeyBlocks || 0) + 1;
              if (state.ui.journeyBlocks >= JOURNEY_MAX_BLOCKS) cancelPathJourney(`blocked ${state.ui.journeyBlocks}× in a row`);
              else logUI(`journey: step blocked (${state.ui.journeyBlocks}/${JOURNEY_MAX_BLOCKS}) — I go around`, 'phase');
            }
          }
          if (state._loggedJourney.size > 500) state._loggedJourney = new Set([...state._loggedJourney].slice(-100));
          // Per-actor action icons for every revealer — heroes, allies and
          // monsters alike (the user wants to read the monsters' plays on the
          // map too). The ➙ "nobody scored" arrow between adjacent enemies is
          // handled below in the `contact` branch, not here. De-dup by
          // (turn, round, actor) since every peer's echoed state_hash carries
          // the same payload.
          state._loggedAction ||= new Set();
          state._animAction ||= new Set();
          state.ui.revealBadges ||= {};
          for (const a of env.payload.actions || []) {
            // Sprite swing for every revealed Attack (all peers, de-duped per
            // turn/round/actor) — the attack sheet plays once then returns to idle.
            const animKey = `${env.turn}:${env.round}:${a.actor}`;
            if (!state._animAction.has(animKey)) {
              state._animAction.add(animKey);
              if (a.action === 'A') rendererRef?.trigger(a.actor, 'attack');
              if (state._animAction.size > 500) state._animAction = new Set([...state._animAction].slice(-100));
            }
            const ak = `${env.turn}:${env.round}:${a.actor}${a.bonus ? `:bonus${a.bonus_k || 0}` : ''}`;
            if (state._loggedAction.has(ak)) continue;
            state._loggedAction.add(ak);
            const at0 = performance.now() + (a.bonus ? (a.bonus_k || 0) * 1400 : seqDelay);
            // Every revealer (heroes and monsters) gets the composed chip over
            // its head — `[EM + A + ✦BT + ✦Po]` — fading on the icon's clock.
            // A bonus round shows as `⚡ A ▸ P` once the normal action follows it.
            // The payload also carries the raw skill ids so the DOM reveal
            // overlay can pop a SkillCard per skill (icon + full description).
            const prevBadge = state.ui.revealBadges[a.actor];
            const chained = !a.bonus && prevBadge?.bonusKey === `${env.turn}:${env.round}`;
            const chainedBonus = a.bonus && prevBadge?.bonusKey === `${env.turn}:${env.round}`;
            state.ui.revealBadges[a.actor] = {
              text: chained || chainedBonus ? `${prevBadge.text} ▸ ${composeLabel(a)}` : `${a.bonus ? '⚡ ' : ''}${composeLabel(a)}`,
              skills: (a.skills || []).filter(id => id && !skUi(id).trance),
              trance: Array.isArray(a.trance) ? a.trance.slice() : null,
              action: a.action,
              startAt: performance.now(),
              duration: 2200 + (a.bonus ? (a.bonus_k || 0) * 1400 : seqDelay),
              bonusKey: a.bonus ? `${env.turn}:${env.round}` : null,
            };
            // Element emission vanishing icon: resolver stamped `emitted_element`
            // on the action if a Posture / Reaver Attack / Monk Move / Rule-24
            // destroy pushed an element this tick. Separate overlay from the
            // skill-reveal chip so a cast with no net emission (e.g. an
            // interrupted channel) still gets its action chip.
            // Cast status pills on the same chip (everyone sees them): a failed
            // point-buy → ✖ (the element re-emits next action, the count stands),
            // an element out with more to come → step/of ⌛, the last one → ✓;
            // a channel whose stat gave out → ✖ channel; a finished combo → ✦.
            const pills = [];
            const cs = a.cast;
            if (cs?.status === 'retry') pills.push({ cls: 'fail', text: `✖ failed ${cs.step}/${cs.of}` });
            else if (cs?.status === 'blocked') pills.push({ cls: 'fail', text: '✖ blocked' });
            else if (cs && cs.step < cs.of) pills.push({ cls: 'step', text: `${cs.step}/${cs.of} ⌛` });
            else if (cs) pills.push({ cls: 'done', text: '✓ cast' });
            for (const id of a.channel_broken || []) pills.push({ cls: 'fail', text: `✖ ${String(id).replace(/^effect_/, '').replace(/_/g, ' ')} channel` });
            // A permanent / token / class colour this emission destroyed (user ruling 2026-11-12).
            const prettyId = id => String(id || '').replace(/^(effect|skill|class)_/, '').replace(/_/g, ' ');
            // + what broke it, small and grey (user 2026-12-25): "max(⚃,⚄) ≥ 5" — the highest die against the power
            const whyBroke = (b) => (Array.isArray(b.dice) && b.dice.length && Number.isFinite(b.power) ? ` <span class="pb-why">max(${b.dice.map(dieSvg).join(',')}) ≥ ${b.power}</span>` : '');
            for (const b of a.broke || []) pills.push({ cls: 'break', html: whyBroke(b), text: `💥 ${b.result === 'taken' ? 'took' : 'broke'} ${b.kind === 'class' ? (b.result === 'class_destroyed' ? `the ${prettyId(b.id)} class` : `${prettyId(b.id)}'s ${b.stat} colour`) : b.kind === 'perm' ? prettyId(b.id) : b.kind === 'counter' ? 'the counter spell' : b.kind === 'building' ? `the ${b.label || 'building'}` : `${b.kind} token`}` });
            if (a.combo) pills.push({ cls: 'combo', text: `✦ combo ${a.combo} ✓` });
            else if (a.combo_step) pills.push({ cls: 'combo-step', text: `✦ ${a.combo_step.k}/${a.combo_step.of} combo` });
            if (!a.bonus) foldCastIntoLog(env, a);
            if (a.emitted_element || pills.length) {
              state.ui.emitBadges ||= {};
              state.ui.emitBadges[a.actor] = {
                element: a.emitted_element || null,
                pills,
                startAt: performance.now() + (a.bonus ? (a.bonus_k || 0) * 1400 : seqDelay),
                duration: pills.some(p => p.cls === 'fail') ? 3200 : 2600,
              };
            }
            // Persistent trail of what this unit has emitted in its current
            // cast (dots under its name): grows while the same effect keeps
            // emitting, restarts on a new effect, clears on a non-emitting action.
            state.ui.emitTrails ||= {};
            const trailEff = a.effects?.[0]?.effect_id || null;
            const trail = state.ui.emitTrails[a.actor];
            if (!a.emitted_element) delete state.ui.emitTrails[a.actor];
            else if (trail && trailEff && trail.effect === trailEff) trail.elems = [...trail.elems, a.emitted_element].slice(-6);
            else state.ui.emitTrails[a.actor] = { effect: trailEff, elems: [a.emitted_element] };
            if (a.bonus) logUI(`  ⚡ ${peerShort(a.actor)} ${a.pre ? 'balefire first' : `bonus round ${(a.bonus_k || 0) + 1}`}: ${composeLabel(a)}`, 'phase', { peerId: a.actor });
            const fromQ = Number.isInteger(a.from_q) ? a.from_q : null;
            const fromR = Number.isInteger(a.from_r) ? a.from_r : null;
            if (fromQ === null) continue;
            const hasAim = Number.isInteger(a.target_q) && Number.isInteger(a.target_r);
            // One row of icons: the action (for a trance: each played option,
            // then 🌀), followed by a glyph per skill that rode on it. They
            // travel and fade together — the skill vanishes with its action.
            const icons = [];
            if (Array.isArray(a.trance) && a.trance.length) {
              a.trance.forEach((c, i) => { if (!Array.isArray(a.played) || a.played.includes(i)) icons.push({ action: c }); });
              icons.push({ action: 'BT' });
            } else icons.push({ action: a.action });
            for (const id of a.skills || []) if (!skUi(id).trance) icons.push({ skill: id });
            // Each revealed skill plays its mapped WBC3 fx sound (data/skills.json
            // resources.sounds.fx) — one shot per skill, the bank throttles repeats.
            // Only within HEAR_RADIUS of my unit (user 2026-12-05): a skill farther off is seen, not heard.
            const heard = inEarshot(fromQ, fromR);
            if (heard) for (const id of a.skills || []) sounds.play(resourcesFor(id), 'fx', { volume: 0.55 });
            for (const e of a.effects || []) icons.push({ effect: e.effect_id, glyph: `✺${elemGlyphs(e.elements)}` });
            const startAt = at0;
            // A cast that completed (the "✓ cast" pill, user 2026-11-28): its WBC3 strip (resources.sprites.effect) plays
            // big over the target hex — the caster's own hex for a self / area effect — with the spell sound as it starts
            // and the impact (fx) sound a beat later. Desktop and phone share this canvas.
            if (cs && cs.status !== 'retry' && cs.status !== 'blocked' && !(cs.step < cs.of) && !a.bonus) {
              const res = resourcesFor(cs.effect_id);
              const bq = hasAim ? a.target_q : fromQ, br = hasAim ? a.target_r : fromR;
              const burstAt = startAt + 450;
              (state.ui.castBursts ||= []).push({ effect_id: cs.effect_id, q: bq, r: br, startAt: burstAt, duration: 1600 });
              // …and over every unit / hex it affected (user 2026-12-05): the hexes the peer listed, plus for an area
              // effect every hex within its radius of the caster (Blizzard: the adjacent ring; Meteor Shower: 10).
              const extra = new Map((a.fx_hexes || []).filter(h => Array.isArray(h) && Number.isInteger(h[0]) && Number.isInteger(h[1])).map(h => [`${h[0]},${h[1]}`, h]));
              const R = Math.min(12, Number(a.fx_area?.radius) || 0);
              for (let dq = -R; dq <= R; dq++) for (let dr = Math.max(-R, -dq - R); dr <= Math.min(R, -dq + R); dr++) if (dq || dr) extra.set(`${fromQ + dq},${fromR + dr}`, [fromQ + dq, fromR + dr]);
              extra.delete(`${bq},${br}`);
              if (R) extra.delete(`${fromQ},${fromR}`);
              for (const [q, r] of extra.values()) state.ui.castBursts.push({ effect_id: cs.effect_id, q, r, startAt: burstAt + ((q * 7 + r * 13) & 7) * 40, duration: 1400, small: true });
              if (res && heard) {
                const lag = Math.max(0, burstAt - performance.now());
                const spell = !!res.sounds?.spell?.length;
                setTimeout(() => sounds.play(res, spell ? 'spell' : 'fx', { volume: 0.6 }), lag);
                if (spell && res.sounds?.fx?.length) setTimeout(() => sounds.play(res, 'fx', { volume: 0.55 }), lag + 380);
              }
            }
            icons.forEach((ic, i) => state.ui.floatingIcons.push({
              ...ic,
              dx: (i - (icons.length - 1) / 2) * 22,
              fromQ, fromR,
              toQ: hasAim ? a.target_q : fromQ,
              toR: hasAim ? a.target_r : fromR,
              upOnly: !hasAim,
              startAt,
              duration: 2200,
            }));
          }
          if (state._loggedAction.size > 500) state._loggedAction = new Set([...state._loggedAction].slice(-100));
        }
      }
      if (m.kind === 'contact') {
        // "A×B" pairs for every adjacent cross-side revealer. Shows what
        // actually opposed what after both sides have revealed — the user
        // asked for this specifically so they can read the resolution.
        state._loggedStandoff ||= new Set();
        for (const c of m.contacts) {
          const veto = c.a.vetoed || c.b.vetoed
            ? `  (vetoed: ${c.a.vetoed ? c.a.name + ' ' + c.a.vetoed : ''}${c.a.vetoed && c.b.vetoed ? '; ' : ''}${c.b.vetoed ? c.b.name + ' ' + c.b.vetoed : ''})`
            : '';
          logUI(`contact d=${c.distance}: ${c.a.name}[${c.a.action}] × ${c.b.name}[${c.b.action}]${veto}`, 'phase');
          // No-damage clinch between adjacent enemies: float a ➙ from each
          // of them toward the other so the stalemate is visible on the map.
          // Every peer rebroadcasts the same contact set, so de-dup by
          // (turn, round, sorted-pair).
          if (c.damage_exchanged) continue;
          const [p1, p2] = [c.a.peer_id, c.b.peer_id].sort();
          const key = `${m.turn}:${m.round}:${p1}:${p2}`;
          if (state._loggedStandoff.has(key)) continue;
          state._loggedStandoff.add(key);
          const aT = Number.isInteger(c.a.tile_q) && Number.isInteger(c.a.tile_r);
          const bT = Number.isInteger(c.b.tile_q) && Number.isInteger(c.b.tile_r);
          if (!aT || !bT) continue;
          const now = performance.now();
          state.ui.floatingIcons.push({
            action: 'STANDOFF', fromQ: c.a.tile_q, fromR: c.a.tile_r,
            toQ: c.b.tile_q, toR: c.b.tile_r, upOnly: false,
            startAt: now, duration: 2200,
          });
          state.ui.floatingIcons.push({
            action: 'STANDOFF', fromQ: c.b.tile_q, fromR: c.b.tile_r,
            toQ: c.a.tile_q, toR: c.a.tile_r, upOnly: false,
            startAt: now, duration: 2200,
          });
        }
        if (state._loggedStandoff.size > 500) state._loggedStandoff = new Set([...state._loggedStandoff].slice(-100));
      }
      if (m.kind === 'vision-grant' && Number.isInteger(m.q) && Number.isInteger(m.r)) {
        const until = Number.isFinite(Number(m.until_turn)) ? Number(m.until_turn) : (state.turn ?? 0) + 1;
        if (!visionGrants.some(g => g.q === m.q && g.r === m.r && g.until_turn === until)) {
          visionGrants.push({ q: m.q, r: m.r, until_turn: until, from_name: m.from_name || '', ...(Number.isInteger(m.radius) ? { radius: m.radius } : {}) });
          logUI(m.from_name === 'Seeker'
            ? `👁 Seeker: ${m.reason || 'your trap'} lies at (${m.q},${m.r}) — it and ${m.radius ?? DEFAULT_REVEAL_RADIUS} hexes around are in sight until the end of turn ${until}`
            : `👁 ${m.from_name || 'a teammate'} opened a gate at (${m.q},${m.r})${m.reason ? ` — ${m.reason}` : ''}: in sight until the end of turn ${until}`, 'phase');
          recomputeSightSet();
        }
      }
      // Dimension Out (rule_dimension_out): started / interrupted — and done: back to the menu.
      if (m.kind === 'dim_out') {
        if (m.refused) { logUI(`⇱ can't leave at once: ${m.why || 'the encounter is not over'}`, 'phase'); profileBanner(`⇱ Can't leave at once — ${m.why || 'the encounter is not over'}`, 'loss'); }
        else logUI(m.active ? `⇱ Dimension Out — you leave at turn ${m.until_turn}; moving, attacking or casting interrupts it` : `⇱ Dimension Out interrupted${m.why ? ` (${m.why})` : ''}`, 'phase');
        updateDimOutButton();
      }
      if (m.kind === 'dim_out_done') dimOutDone(m);
      if (m.kind === 'banter') playBanter(m.lines);   // AI skirmish banter scene (maybeBanter)
      if (m.kind === 'parley_ask') parleyAsk(m);     // Phase C: another hero invites me to its raid / offers a trade
      if (m.kind === 'parley_done') parleyDone(m.id);
      if (m.kind === 'trade_mark') tradeMarkShow(m.peer_id, m.mark);   // my own hero's trade mark, at once
      if (m.kind === 'village_traps') villageTrapsIn(m.traps);   // phase D: the village traps my map shows
      if (m.kind === 'talk' && state.ui.talk?.npc === m.npc) {   // a villager's questions / its answer (openTalk)
        const keep = state.ui.talk.answer;
        if (m.answer?.text && m.answer.text !== '…' && m.answer.text !== keep?.text) ttsSpeak(m.npc, m.answer.text);   // its answer, in its voice
        state.ui.talk = { ...m, answer: m.answer || (keep?.text && keep.text !== '…' ? keep : null) };
        if (m.comic) comicOpen(m.comic);   // the comic of this meeting (2026-12-17)
        if (state.ui.objectCard?.talk === m.npc) showObjectCard(talkCardOf(state.ui.talk), NaN, NaN, true);
      }
      if (m.kind === 'comic' && m.comic) comicOpen(m.comic);   // the comic of an agenda I completed (2026-12-20)
      if (m.kind === 'pb_float' && Array.isArray(m.items)) {   // my point-buys over my hero: "≈max(⚃,⚄)" (2026-12-25, informative)
        const me = state.entities.find(e => e.peer_id === state.myPeerId);
        if (me && Number.isInteger(me.tile_q)) m.items.slice(0, 4).forEach((x, i) => {
          const ds = (x.dice || []).filter(v => Number.isInteger(v) && v >= 1 && v <= 6).map(v => '⚀⚁⚂⚃⚄⚅'[v - 1]);
          if (!ds.length) return;
          const how = `max(${ds.join(',')})${x.ok === false ? ` ✖${Number.isFinite(x.over) ? ` Σ>${x.over}` : ''}` : ''}${Number.isFinite(x.vs) ? ` vs ${x.vs}` : ''}`;
          state.ui.floatingDmgs.push({ fromQ: me.tile_q, fromR: me.tile_r, toQ: me.tile_q, toR: me.tile_r, amount: null, how, lift: 18 + 16 * i, startAt: performance.now() + 300 * i, duration: 2600 });
        });
      }
      if (m.kind === 'talk' && m.stash) stashPopup(m);
      if (m.kind === 'talk' && m.pick?.npc) {   // 2026-12-23: my ambusher / thief waits for the unit (or building) I tap next
        state.ui.pickArm = { ...m.pick, at: Date.now() };
        hideObjectCard();
        logUI(`${m.pick.mode === 'steal' ? '🗝' : '🗡️'} ${m.pick.name || 'your unit'}: tap ${m.pick.mode === 'steal' ? 'the unit to steal from' : 'a unit to strike or a building to sabotage'} (empty ground: cancel)`, 'phase');
      }   // the village Dragon's stash (2026-11-30): its card list
      if (m.kind === 'standoff') {
        logUI(m.winner ? `standoff — only ${m.winner} remains; rounds continue until a challenger joins` : 'a challenger has arrived — the fight resumes', 'damage');
      }
      if (m.kind === 'radicle') {
        // My own push. Fold into the current (turn, round) row for me so the
        // handshake summary carries the push link too; emit a small secondary
        // line only if we don't have an active row for this turn/round yet.
        const url = m.explorerUrl || m.localUrl || m.url || (m.commit ? `/commit/${m.commit}` : null);
        if (state.myPeerId && typeof state.turn === 'number' && typeof state.round === 'number') {
          onEnvelopeFold({
            type: 'evt_radicle_push',
            actor_peer_id: state.myPeerId,
            turn: state.turn, round: state.round,
            payload: { commit: m.commit, explorer_url: url },
          }, false);
        }
      }
    } catch (e) { console.error(e); }
  };
}

// Desktop + phone: banners for the moments a player must not miss (user ruling 2026-11-13) —
// a card won or lost to the profile, a teammate's gate, the encounter defeated. Sticky ones
// stay until closed; a card won / lost fades after 25 s, the rest after 12 s. At most three, newest on top.
// `action: { label, title, run }` adds a button; the banner text is clickable too (run(banner) → true removes it).
function profileBanner(text, kind = '', { sticky = false, badge = '', action = null } = {}) {
  let box = document.getElementById('pf-banners');
  if (!box) { box = document.createElement('div'); box.id = 'pf-banners'; document.body.appendChild(box); }
  const b = document.createElement('div');
  b.className = `pf-banner ${kind}`;
  const span = document.createElement('span');
  span.textContent = text;
  if (badge) span.insertAdjacentHTML('beforeend', ` ${badge}`);   // source badge (effect_source.js HTML, escaped there)
  const x = document.createElement('button');
  x.type = 'button'; x.className = 'pf-banner-x'; x.textContent = '✕'; x.title = 'dismiss';
  x.onclick = (e) => { e.stopPropagation(); b.remove(); };
  if (action) {
    const go = document.createElement('button');
    go.type = 'button'; go.className = 'pf-banner-go'; go.textContent = action.label; go.title = action.title || '';
    const run = (e) => { e.stopPropagation(); if (action.run(b)) b.remove(); };
    go.onclick = run;
    span.classList.add('pf-banner-click'); span.title = action.title || ''; span.onclick = run;
    b.append(span, go, x);
  } else b.append(span, x);
  box.prepend(b);
  while (box.children.length > 3) box.lastChild.remove();
  const ms = kind === 'gain' || kind === 'loss' ? 25000 : 12000;
  if (!sticky) { setTimeout(() => b.classList.add('out'), ms); setTimeout(() => b.remove(), ms + 600); }
}

// Effect provenance notices (program chaosD6-Effects, E6 — 2026-11-15). peer.mjs (E4) emits over the UI
// WebSocket:
//   { kind: 'effect_source', event: 'learned' | 'shared' | 'missing', ref, peer }
//   ref  = { repo: 'chaosD6-Effects', branch: 'players/ana/fire-whip', commit, sha256, id: 'effect_fire_whip',
//            author?, verdict?: 'ok'|'nerf'|'boost'|'reject', name?: 'Fire Whip' }   (the source contract,
//            js/effect_source.js)
//   peer = the other side: a peer_id string or { peer_id, name } — who we learned it from / shared it with /
//          whose cast needs it. Optional.
// learned → "📥 learned Fire Whip from players/ana/fire-whip (commit abc1234)" and the ref is registered, so every
//           card of that effect gets its source badge; shared → "📤 shared Fire Whip with P-Larkin";
//           missing → "⚠ couldn't load Fire Whip from players/ana/fire-whip — cast postponed".
// Each goes to the event log and to a banner over the map (desktop + phone); a repeat of the same line within
// 10 s only logs. Also callable as window.chaosHud.effectSourceNotice(msg) (dev / tests).
//
// SKILLS (chaosD6-Skills, S6 — 2026-11-16) — S4 may emit EITHER form, both give the same banners with the skill name:
//   { kind: 'skill_source',  event: 'learned' | 'shared' | 'missing', ref, peer }
//   { kind: 'effect_source', event: …, ref: { kind: 'skill', … }, peer }          (effects message + ref.kind)
//   ref = { repo: 'chaosD6-Skills', branch: 'players/ana/quick-dodge', commit, sha256, id: 'skill_dodge' (or 'dodge'
//           with kind 'skill'), author?, verdict?, name?: 'Dodge' }
// learned → "📥 learned Dodge from players/ana/quick-dodge (commit abc1234) (via Ana)"; every Dodge card (hand, perms,
// roster, hover, archive, peek, reveal chip `✦Do⎇`, profile editor) then shows its badge. shared / missing as above
// ("⚠ couldn't load Dodge from … — cast postponed"). A skill_source ref without kind / skill_ prefix is a skill.
const _fxNoticeSeen = new Map();   // text -> last banner time
function effectSourceNotice(m) {
  const isSkillMsg = m?.kind === 'skill_source', isClassMsg = m?.kind === 'class_source';   // CH: class_source (foreign classes)
  const ref0 = m?.ref || {};
  const ref = (isSkillMsg || isClassMsg) && !ref0.kind ? { ...ref0, kind: isClassMsg ? 'class' : 'skill' } : ref0;
  const ev = m?.event;
  if (!ev) return;
  const id = refId(ref);
  const skill = ref.kind === 'skill' || /^skill_/.test(id || '');
  const klass = ref.kind === 'class' || /^class_/.test(id || '');
  if (ev === 'learned' && id) setEffectSource(id, ref);
  const name = ref.name || (id && skillInfo(id)?.name) || (id ? String(id).replace(/^(effect|skill|class)_/, '').replace(/_/g, ' ') : klass ? 'a class' : skill ? 'a skill' : 'an effect');
  const pid = typeof m.peer === 'string' ? m.peer : m.peer?.peer_id;
  const who = (typeof m.peer === 'object' && m.peer?.name) || (pid ? peerShort(pid).replace(/ - \d+❤️$/u, '') : '');
  const text = ev === 'learned' ? `📥 learned ${name} from ${refText(ref)}${who ? ` (via ${who})` : ''}`
    : ev === 'shared' ? `📤 shared ${name}${who ? ` with ${who}` : ''}`
    : ev === 'missing' ? `⚠ couldn't load ${name} from ${refText(ref)} — ${klass ? 'the class sits out (dormant)' : 'cast postponed'}`
    // class isolation phase 6 (user ruling 3): a built-in class in another version — the hard version gate
    : ev === 'version' ? `⛔ ${who || 'a player'} plays ${name} in another version (${m.got || 'an older build'} vs ours ${m.want}) — this game publishes no state hash while it is in play; update the game`
    : `${ev}: ${name} (${refText(ref)})`;
  logUI(text, 'phase', pid ? { peerId: pid } : null);
  const now = Date.now();
  if (now - (_fxNoticeSeen.get(text) || 0) < 10000) return;
  _fxNoticeSeen.set(text, now);
  if (_fxNoticeSeen.size > 50) _fxNoticeSeen.delete(_fxNoticeSeen.keys().next().value);
  profileBanner(text, ev === 'missing' || ev === 'version' ? 'fx-missing' : ev === 'learned' ? 'fx-learned' : 'fx-shared');
  if (ev === 'learned' || ev === 'missing') { renderDeck(); renderPerms(); renderRoster(); }
}
window.chaosHud = Object.assign(window.chaosHud || {}, { effectSourceNotice, setEffectSource, showPeek,
  // test hook: open the talk card of the villager whose name contains `name` (puppeteer can't hit a walking sprite)
  talkWithUnit: (name) => { const e = state.entities.find(p => talkableUnit(p) && !p.npc_id && String(p.name || p.peer_id).includes(name)); if (e) openTalk(e, NaN, NaN); return e?.name || null; },
  parleyAnswer: (yes) => { const b = document.querySelector(`.parley-ask .${yes ? 'parley-yes' : 'parley-no'}`); b?.click(); return !!b; },
  talkWith: (name) => { const all = state.entities.filter(p => p.npc_id && String(p.name || '').includes(name)), e = all.find(p => (p.life ?? 0) > 0) || all[0]; if (e) openTalk(e, NaN, NaN); return e?.name || null; },
  me: () => { const e = state.entities.find(p => p.peer_id === driverId()); return e ? { q: e.tile_q, r: e.tile_r, life: e.life } : null; },
  // test hook: right-click the hex (q, r) on screen (a journey there), as a player would
  walkTo: (q, r) => {
    const canvas = document.getElementById('stage'), renderer = rendererRef;
    const p = renderer.tilePx(q, r), a = renderer.toWorld(0, 0), b = renderer.toWorld(1, 1), rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new MouseEvent('contextmenu', { clientX: rect.left + (p.x - a.x) / (b.x - a.x), clientY: rect.top + (p.y - a.y) / (b.y - a.y), bubbles: true, cancelable: true }));
    return true;
  },
  // test hook: a journey to (q, r) as a right-click outside planning sets it (no pixel picking — in a crowd the
  // units' sprites take the click); it walks from the next planning on → the path length (0: no path)
  journeyTo: (q, r) => {
    const me = state.entities.find(p => p.peer_id === driverId());
    if (!me || !Number.isInteger(me.tile_q)) return 0;
    const path = findPath({ q: me.tile_q, r: me.tile_r }, { q, r }, blockedTilesExcluding(me.peer_id), knownHex);
    state.ui.chasePeerId = null;
    state.ui.destinationTile = { q, r };
    state.ui.pathPlan = path.length ? path : null;
    state.ui.selectedTarget = path.length ? path[0] : { q, r };
    return path.length;
  } });
// Dev: ?fxsrc=demo|all&fxnotice=1 — fire one notice of each kind a few seconds after load (screenshots / tests).
if (DEV_FIXTURE && new URL(location.href).searchParams.get('fxnotice') === '1') {
  setTimeout(() => {
    const ref = { repo: 'chaosD6-Effects', branch: 'players/ana/fire-whip', commit: 'abc1234def567890', sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', id: 'effect_fire_whip', author: 'ana', verdict: 'nerf', name: 'Fire Whip' };
    effectSourceNotice({ kind: 'effect_source', event: 'learned', ref, peer: { peer_id: 'dev-ana', name: 'Ana' } });
    effectSourceNotice({ kind: 'effect_source', event: 'shared', ref, peer: { peer_id: 'dev-larkin', name: 'P-Larkin' } });
    effectSourceNotice({ kind: 'effect_source', event: 'missing', ref: { ...ref, branch: 'players/oran/frost-lance', id: 'effect_frost_lance', name: 'Frost Lance', commit: 'def9876' } });
  }, 3000);
}
// Dev (S6): …&fxnotice=skill — the same three for skills, in both wire forms S4 may emit (names come from the catalog).
if (DEV_FIXTURE && new URL(location.href).searchParams.get('fxnotice') === 'skill') {
  setTimeout(() => {
    const ref = { repo: 'chaosD6-Skills', branch: 'players/ana/quick-dodge', commit: 'abc1234def567890', id: 'dodge', author: 'ana', verdict: 'ok' };
    effectSourceNotice({ kind: 'skill_source', event: 'learned', ref, peer: { peer_id: 'dev-ana', name: 'Ana' } });
    effectSourceNotice({ kind: 'effect_source', event: 'shared', ref: { ...ref, kind: 'skill' }, peer: { peer_id: 'dev-larkin', name: 'P-Larkin' } });
    effectSourceNotice({ kind: 'skill_source', event: 'missing', ref: { repo: 'chaosD6-Skills', branch: 'players/oran/iron-grip', id: 'skill_grapple', commit: 'def9876' } });
  }, 3000);
}

// Banter (user 2026-11-23): "funny fantasy lines … conversation balloons between the units". In an AI skirmish
// dimension (some unit carries an ai_role) my peer asks the llama-server for ONE bulk scene between me and the units
// in my sight (peer.mjs banterFor → llm-brain.mjs askBanter) and this plays it, a line every BANTER_GAP_MS, as
// speech balloons + 💬 log lines. A unit new to my sight asks again (≥ 20 s apart); a quiet scene every 75 s.
// A line stays up long enough to read (≈ 2.4 s + 55 ms a character, 3.5–7 s) and the answer appears while it is
// still up, so two balloons read as an exchange. The 💬 strip over the map keeps the last lines (✕ mutes banter).
const banterMs = (text) => Math.max(3500, Math.min(7000, 2400 + 55 * text.length));
function maybeBanter(sight) {
  const b = (state.ui.banter ||= { heard: new Set(), askedAt: 0, playingUntil: 0 });
  if (!state.myPeerId || !state.entities?.some(e => e.ai_role) || localStorage.getItem('chaosd6.banter') === 'off') return;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  if (!me || !(me.life > 0)) return;
  const now = Date.now();
  if (now < b.playingUntil || now - b.askedAt < 20000) return;
  const seen = state.entities.filter(e => e.peer_id !== state.myPeerId && e.life > 0 && !isGone(e) && !hiddenFromMe(e)
    && Number.isInteger(e.tile_q) && sight.has(`${e.tile_q},${e.tile_r}`));
  if (!seen.length) return;
  if (!seen.some(e => !b.heard.has(e.peer_id)) && now - b.askedAt < 75000) return;
  b.askedAt = now;
  for (const e of seen) b.heard.add(e.peer_id);
  const d = (e) => (Math.abs(e.tile_q - me.tile_q) + Math.abs(e.tile_r - me.tile_r) + Math.abs(e.tile_q + e.tile_r - me.tile_q - me.tile_r)) / 2;
  send({ kind: 'banter', ids: seen.sort((a, b2) => d(a) - d(b2)).slice(0, 5).map(e => e.peer_id) });
}
function playBanter(lines) {
  const b = (state.ui.banter ||= { heard: new Set(), askedAt: 0, playingUntil: 0 });
  const ok = (Array.isArray(lines) ? lines : []).filter(l => typeof l?.peer_id === 'string')
    .map(l => ({ id: l.peer_id, text: cleanSayUI(l.text, 160) })).filter(l => l.text).slice(0, 8);
  if (!ok.length) return;
  // 2026-12-06: through the conversation queue — each line waits until the one before it is gone (was 70 % overlap)
  let at = Math.max(0, speechQ.busyUntil - Date.now());
  for (const l of ok) {
    const dur = banterMs(l.text);
    sayBalloon(l.id, l.text, dur, { kind: 'banter', onShow: (e) => { logUI(`💬 ${peerShort(l.id)}: “${l.text}”`, 'evt', { peerId: l.id }); banterStrip(e, l.text); } });
    at += dur + SPEECH_GAP_MS;
  }
  b.playingUntil = Date.now() + at + 3000;
}
// The 💬 strip: the scene's last six lines, small and translucent over the map's bottom-left corner, click-through
// except its ✕ (mutes banter); it fades 24 s after the last line (user 2026-11-27: 3× slower, twice the lines). textContent only (lines and names are untrusted).
function banterStrip(e, text) {
  let box = document.getElementById('banter-strip');
  if (!box) {
    box = document.createElement('div');
    box.id = 'banter-strip';
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'banter-x'; x.textContent = '✕'; x.title = 'mute the units’ banter (AI skirmish)';
    x.onclick = () => { localStorage.setItem('chaosd6.banter', 'off'); box.remove(); logUI('💬 banter muted (localStorage chaosd6.banter = off)', 'phase'); };
    const sp = document.createElement('button');   // 🔊 / 🔇 the spoken balloons (2026-12-07)
    sp.type = 'button'; sp.className = 'banter-x banter-tts'; sp.textContent = ttsOn() ? '🔊' : '🔇'; sp.title = 'speak the balloons (edge-tts)';
    sp.onclick = () => { const on = !ttsOn(); localStorage.setItem('chaosd6.tts', on ? '1' : '0'); sp.textContent = on ? '🔊' : '🔇'; if (!on) ttsAudio?.pause(); logUI(`🔊 spoken balloons ${on ? 'on' : 'off'}`, 'phase'); };
    box.append(x, sp, document.createElement('ol'));
    document.body.appendChild(box);
  }
  // Pinned to the map's bottom-left corner (fixed: the map sits in a grid / fills the phone screen).
  const r = document.getElementById('stage')?.getBoundingClientRect();
  // Phone (user 2026-11-25 "the discussion on the mobile as well"): the hand covers the map's bottom → just above the deck bar.
  const deckTop = IS_MOBILE_UI ? document.getElementById('deck-bar')?.getBoundingClientRect().top : null;
  if (r) { box.style.left = `${Math.round(r.left + 8)}px`; box.style.bottom = `${Math.round(Number.isFinite(deckTop) && deckTop > 40 ? window.innerHeight - deckTop + 6 : window.innerHeight - r.bottom + (IS_MOBILE_UI ? 150 : 8))}px`; }
  const li = document.createElement('li');
  const who = document.createElement('b');
  who.textContent = `${String(e.name || peerShort(e.peer_id)).replace(/^(Builder|Rival|Ally) — /, '')}: `;
  who.className = e.peer_id === state.myPeerId || sameSide(e) ? 'friend' : 'foe';
  li.append(who, document.createTextNode(text));
  const ol = box.querySelector('ol');
  ol.appendChild(li);
  while (ol.children.length > 6) ol.firstChild.remove();
  box.classList.remove('idle');
  clearTimeout(banterStrip.t);
  banterStrip.t = setTimeout(() => box.classList.add('idle'), 24000);
}

// Encounter defeated (user ruling 2026-11-13): once every enemy the team has seen is down and none
// is in sight, tell the player the encounter is won and they may quit safely (profile writes are
// immediate). A fresh enemy coming into sight starts a new encounter.
// (state lives on state.ui: recomputeSightSet can run before this line is evaluated)
function checkEncounter(sight) {
  const encounter = (state.ui.encounter ||= { seen: new Set(), done: false });
  if (!state.myPeerId || !state.entities?.length) return;
  const me = state.entities.find(p => p.peer_id === state.myPeerId);
  if (!me) return;
  const byId = new Map(state.entities.map(e => [e.peer_id, e]));
  for (const e of state.entities) {
    if (e.peer_id === state.myPeerId || e.owner_peer_id === state.myPeerId || sameSide(e) || !(e.life > 0) || isGone(e)) continue;
    if (!sight.has(`${e.tile_q},${e.tile_r}`)) continue;
    if (!encounter.seen.has(e.peer_id)) { encounter.seen.add(e.peer_id); encounter.done = false; }
  }
  if (encounter.done || !encounter.seen.size || !(me.life > 0)) return;
  const ids = [...encounter.seen];
  // Down = dead, left the mesh, or gone stale (same rule as the roster's isDead).
  if (!ids.every(id => { const e = byId.get(id); return !e || !(e.life > 0) || isGone(e); })) return;
  if (!ids.some(id => byId.has(id) && byId.get(id).life <= 0)) return;   // at least one actually killed
  encounter.done = true;
  const text = `🏁 Encounter defeated — every enemy you saw (${ids.length}) is down. You may quit safely: your profile is already saved.`;
  logUI(text, 'phase');
  // User 2026-11-23: clicking the banner (or its button) leaves the dimension at once — no 10-round channel.
  // The peer refuses if an enemy has come into sight since (dimOutNow in peer.mjs) and the HUD logs why.
  profileBanner(text, 'win', { sticky: true, action: {
    label: '⇱ Leave now', title: 'Leave this dimension now (the encounter is cleared — no Dimension Out channel needed)',
    run: () => { send({ kind: 'dim_out', now: true }); return true; } } });
}

// Phone: short-lived notices over the map (HP changes, deaths) — the event log
// is too small to follow there. At most four, newest on top.
function mobileToast(text, kind = '') {
  let box = document.getElementById('m-toasts');
  if (!box) { box = document.createElement('div'); box.id = 'm-toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = `m-toast ${kind}`;
  t.textContent = text;
  box.prepend(t);
  while (box.children.length > 4) box.lastChild.remove();
  setTimeout(() => t.classList.add('out'), kind === 'death' ? 4000 : 2200);
  setTimeout(() => t.remove(), kind === 'death' ? 4600 : 2800);
}

// Phone: another unit's HP / tile otherwise only moves when ITS next snapshot
// crosses the public relays — an idle desktop player's can lag for rounds, so
// a kill showed up all at once. Our own resolver's post-action view (`region`,
// the state that gets hashed) is authoritative: show it now, and don't let a
// snapshot from before that action undo it (guard in mergeEntities).
const turnKey = (turn, round) => (turn ?? 0) * 10 + (round ?? 0);
function applyResolvedRegion(env) {
  const at = turnKey(env.turn, env.round);
  const upd = [];
  for (const r of env.payload?.region || []) {
    if (!r?.id || r.id === state.myPeerId || !state.entities.some(e => e.peer_id === r.id)) continue;
    upd.push({ peer_id: r.id, life: r.life, ...(Array.isArray(r.tile) ? { tile_q: r.tile[0], tile_r: r.tile[1] } : {}), _resolvedAt: at });
  }
  if (upd.length) mergeEntities(upd);
}

function mergeEntities(incoming) {
  const byId = new Map(state.entities.map(e => [e.peer_id, e]));
  // Remember who was on which tile before the merge so we can detect every
  // unit that just stepped onto a new hex and consume any building there.
  // Also remember prior life so a spawn (first appearance) and a death
  // (life crossing to 0) can play their resource sounds.
  const prev = new Map();
  for (const e of state.entities) prev.set(e.peer_id, { q: e.tile_q, r: e.tile_r, life: e.life, present: true });
  for (const p of incoming) {
    if (!p || !p.peer_id) continue;
    const cur = byId.get(p.peer_id);
    let upd = p;
    // Phone: a snapshot taken at or before the action we already resolved
    // keeps everything but its (stale) life / tile — see applyResolvedRegion.
    if (IS_MOBILE_UI && cur?._resolvedAt != null && p._resolvedAt == null && turnKey(p.turn, p.round) <= cur._resolvedAt) {
      const { life, tile_q, tile_r, ...rest } = p;
      upd = rest;
    }
    byId.set(p.peer_id, { ...(cur || {}), ...upd });
  }
  state.entities = [...byId.values()];
  tradeMarksFrom(incoming);   // Phase C: a hero's new trade mark (snapshot trade_mark_json) → a vanishing text over it
  syncPlacedBuildings();
  // Suppress spawn sounds during the first cold-sync window of a (re)connect —
  // otherwise every pre-existing unit would ring on reload.
  const coldSync = (state.ui.coldSyncUntil || 0) > performance.now();
  for (const e of state.entities) {
    const was = prev.get(e.peer_id);
    if (!was && !coldSync) {
      const r = resOf(e);
      if (r?.sounds?.spawn) sounds.play(r, 'spawn', { volume: 0.5 });
    } else if (was && was.life > 0 && (e.life ?? 0) <= 0) {
      const r = resOf(e);
      if (r?.sounds?.death) sounds.play(r, 'death', { volume: 0.55 });
      if (IS_MOBILE_UI) mobileToast(`☠ ${e.name} died`, 'death');
    } else if (IS_MOBILE_UI && was && !coldSync && Number.isFinite(was.life) && Number.isFinite(e.life) && e.life !== was.life && e.life > 0) {
      const d = e.life - was.life;
      mobileToast(`${e.name} ${d > 0 ? '+' : '−'}${Math.abs(d)} hp (${e.life}/${e.life_max || e.lifeMax || '?'})`, d > 0 ? 'heal' : 'hurt');
    }
    if (!Number.isInteger(e.tile_q) || !Number.isInteger(e.tile_r)) continue;
    if (was && was.q === e.tile_q && was.r === e.tile_r) continue;
    maybeConsumeFeature(e);
  }
}

// A unit just stepped onto (tile_q, tile_r). If a feature sits here, trigger
// its effect: log the description to the event log, mark the hex consumed so
// the renderer stops drawing it, and schedule a vanishing overlay above the
// hex that shows the icon + description one last time. Big landmarks and
// player-created walls are left alone — only feature-table buildings and
// scatter decorations are "pick-ups".
const _featureVanish = new Map();  // "q,r" -> { startAt, duration, label, kind, src, desc }
function maybeConsumeFeature(entity) {
  if (!entity || !Number.isInteger(entity.tile_q) || !Number.isInteger(entity.tile_r)) return;
  const q = entity.tile_q, r = entity.tile_r;
  // objectAt priority order: obstacle (wall) first, then bigfeature, feature,
  // scatter. We only want to consume `feature` entries here — bigfeatures are
  // landmarks (keeps, forests, lakes) that stay put, and player walls are
  // their own thing. Call featureAt directly to skip the other layers.
  const seed = state.map?.seed;
  if (!seed) return;
  const f = featureAt(seed, q, r);
  if (!f) return;
  if (f.kind === 'wall') return;
  const src = f.path ? assetUrl(f.path) : '';
  const bonusLine = bonusText(buildingBonusAt(seed, q, r)?.bonus);
  const desc = (typeof f.desc === 'string' && f.desc.trim())
    || featureDescById.get(f.id) || featureDescById.get(f.label)
    || KIND_DESC[f.kind] || KIND_DESC.building || '';
  _featureVanish.set(`${q},${r}`, {
    q, r, startAt: performance.now(), duration: 2800,
    label: f.label || f.id || f.kind, kind: f.kind || 'building',
    src, desc,
  });
  // Log to the event panel so the record is scrollable with the rest of the
  // match. Prefix with 🏛 so a scan picks it out.
  const who = entity.peer_id === state.myPeerId ? 'you' : (entity.name || peerShort(entity.peer_id));
  logUI(`🏛 ${who} stepped onto ${f.label || f.kind} at (${q},${r}) — ${abbreviate(desc, 180)}${bonusLine ? ` · bonus while here: ${bonusLine}` : ''}`, 'phase');
  // Nudge the renderer so the sprite disappears at the same frame the badge
  // starts rising.
  try { rendererRef?.repaint?.(); } catch { /* best-effort */ }
}

function renderFeatureVanishOverlay() {
  const layer = document.getElementById('feature-vanish-layer');
  const canvas = document.getElementById('stage');
  if (!layer || !canvas || !rendererRef) return;
  const now = performance.now();
  const rect = canvas.getBoundingClientRect();
  const z = rendererRef.zoom();
  const origin = rendererRef.toWorld(0, 0);
  const live = new Set();
  for (const [key, v] of _featureVanish) {
    const t = (now - v.startAt) / v.duration;
    if (t >= 1) continue;
    live.add(key);
    let node = layer.querySelector(`[data-k="${CSS.escape(key)}"]`);
    if (!node) {
      node = document.createElement('div');
      node.className = 'feature-vanish-overlay';
      node.dataset.k = key;
      node.innerHTML = `
        ${v.src ? `<img class="fv-icon" src="${escHtml(v.src)}" alt="">` : '<span class="fv-glyph">🏛</span>'}
        <div class="fv-body">
          <div class="fv-name">${escHtml(v.label)} <span class="fv-kind">· ${escHtml(v.kind)}</span></div>
          <div class="fv-desc">${escHtml(abbreviate(v.desc, 200))}</div>
          <div class="fv-done">consumed</div>
        </div>`;
      layer.appendChild(node);
    }
    const alpha = t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.4);
    const rise = 28 * t;
    const scale = 1 - 0.08 * t;
    const w = rendererRef.tilePx(v.q, v.r);
    const cx = (w.x - origin.x) * z + rect.left;
    const cy = (w.y - origin.y) * z + rect.top;
    node.style.opacity = String(alpha);
    node.style.transform = `translate(-50%, calc(-100% - ${rise}px)) scale(${scale})`;
    node.style.left = `${cx}px`;
    node.style.top = `${cy - 40}px`;
  }
  // Drop expired overlays and their DOM.
  for (const key of [..._featureVanish.keys()]) {
    if (!live.has(key)) {
      _featureVanish.delete(key);
      const node = layer.querySelector(`[data-k="${CSS.escape(key)}"]`);
      if (node) node.remove();
    }
  }
}

connect();

function send(obj) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); }

pvInit({ send, cards: () => [...(state.hand || []), ...(state.archive || []), state.classState] });   // PV: 🗳 Test votes button + panel (js/proposal_vote_ui.js)
// Forward every meaningful user input to the peer process so it lands in the
// per-dimension log file alongside the server-side envelopes. This gives us a
// unified timeline when diagnosing "the hero moved on its own" or "my commit
// was ignored" — we can see whether a click actually arrived, what phase the
// client thought it was in, and whether locked/journey state matched.
function uilog(event, extra = {}) {
  send({
    kind: 'uilog',
    event,
    phase: state.phase,
    locked: state.locked,
    ...extra,
  });
}

function queueSlot(key) {
  uilog('queueSlot', { detail: `key=${key}` });
  if (state.locked) return;
  const card = typeof key === 'number' ? state.hand[key] : null;
  if (typeof key === 'number' && !card) return;
  // Archive pick: the card is marked (or unmarked) for the archive, nothing is queued.
  if (state.archiveMode) {
    state.archiveMode = false;
    if (card) { send({ kind: 'archive', slot: key }); uilog('archive-mark', { detail: card.card_id }); }
    renderDeck();
    return;
  }
  // A creature / class card back from the archive plays no action (2026-11-28: it showed as "undefined"): the way
  // back is the archive pile — Possess and Summoning take their creature from there.
  if (card?.kind === 'creature' || card?.kind === 'class') { logUI(`${card.name} does nothing in your hand — click the archive pile, then this card: it goes back to the archive at this resolution${card.kind === 'creature' ? ' (Possess / Summoning take creatures from there)' : ''}`, 'phase'); return; }
  if (inBonusPlan(card)) { logUI('that card is already committed to a bonus round', 'phase'); return; }
  // 2026-11-30: a card my charged items forbid this action is not queued (the peer refuses it too)
  if (card?.kind === 'action' && state.banned?.[card.code]) { logUI(`⛔ ${card.code} not this action — ${state.banned[card.code]}`, 'phase'); return; }
  if (key === 'EMPTY' && state.banned?.EP && state.banned?.EM && !state.banned?._pass) {   // a dead end (_pass): the Empty action is a pass
  logUI(`⛔ no Empty action this action — ${state.banned.EP}`, 'phase'); return; }
  if (isEffect(card)) {
    const first = state.queuedEffect !== null ? state.hand[state.queuedEffect] : null;
    // Blessing held and clicked: this card goes under it (replaces the old one).
    if (state.retrapMode) {
      state.retrapMode = false;
      if (card.takes_attach) { logUI('Traps Mastery cannot hold a Blessing / another trap layer', 'phase'); renderDeck(); renderPerms(); return; }
      send({ kind: 'retrap', slot: key }); uilog('retrap', { detail: card.card_id });
      logUI(`🪤 ${card.name} becomes the trap under Traps Mastery`, 'phase');
      renderDeck(); renderPerms(); return;
    }
    if (state.blessMode) {
      state.blessMode = false;
      if (card.takes_attach) { logUI('a Blessing cannot hold another Blessing / trap layer', 'phase'); renderDeck(); return; }
      send({ kind: 'rebless', slot: key }); uilog('rebless', { detail: card.card_id });
      logUI(`📎 ${card.name} goes under the Blessing`, 'phase');
      renderDeck(); return;
    }
    // The queued cast takes a second effect card (Traps Mastery / Space Bending lay it as the trap,
    // Blessing keeps it): a different effect clicked rides along instead of replacing the pick.
    if (first && first.takes_attach && key !== state.queuedEffect && first.effect_id !== card.effect_id && !chainable(card)) {
      send({ kind: 'attach', slot: key }); uilog('attach', { detail: card.card_id });
      logUI(state.queuedAttach === key ? `${card.name} detached` : `📎 ${card.name} rides on ${first.name}`, 'phase');
      renderDeck(); return;
    }
    // Rule 19: an effect is cast on a Posture. Toggle it; when it does not fit
    // the current pick, pull a Posture card (or the Empty slot) into the queue.
    if (state.casting?.card_ids && !state.casting.card_ids.includes(card.card_id) && !chainable(card) && !state.queuedChain.includes(key)) { logUI('finish the cast first — only an effect sharing the element going out can join it', 'phase'); return; }
    if (state.queuedEffect === key) { state.queuedEffect = state.queuedEffect2; state.queuedEffect2 = null; state.queuedChain = []; }
    else if (state.queuedEffect2 === key) state.queuedEffect2 = null;
    else if (state.queuedChain.includes(key)) state.queuedChain = state.queuedChain.slice(0, state.queuedChain.indexOf(key));   // drop this link and what follows
    else {
      // Rule 23 ∀: a second copy of the queued effect joins it as a double cast.
      // Rule 22: an effect whose first element is the tail's last one chains on.
      const doubling = !!first && first.effect_id === card.effect_id && state.queuedChain.length === 0 && !state.casting;
      const linking = !doubling && chainable(card);
      // Armed combo: the Posture the cast needs must also be the combo's action
      // (a P slot takes P or Empty, an M slot only Empty); else it can't ride.
      let carrier = null;
      if (!effectMatchesQueue(card, doubling, linking)) {
        const idx = firstActionIdx('P');
        carrier = idx >= 0 && comboAccepts(idx) ? idx : 'EMPTY';
        if (comboBlocks(carrier)) return;
      }
      if (tranceActive()) { state.queuedSkills = state.queuedSkills.filter(i => !isTrance(state.hand[i])); state.queuedExtra = null; }
      if (carrier !== null) {
        state.queued = [carrier];
        state.queuedSkills = [];
        state.queuedExtra = null;
      }
      if (doubling) state.queuedEffect2 = key;
      else if (linking) state.queuedChain.push(key);
      else { state.queuedEffect = key; state.queuedEffect2 = null; state.queuedChain = []; }
    }
    state.queuedIsAuto = false;
    cancelPathJourney('manual pick');
    sendQueue();
    renderDeck();
    return;
  }
  if (isSkill(card)) {
    // Rule 17: a skill rides on a matching action card. Toggle it on/off and
    // pull the first matching action into the queue when needed.
    if (!skillUsable(card)) {
      logUI(`${card.name} needs ${isTrance(card) ? 'an action' : ACTION_SHORT[card.requires] || card.requires} card in hand`, 'phase');
      return;
    }
    if (state.queuedSkills.includes(key)) {
      state.queuedSkills = state.queuedSkills.filter(i => i !== key);
      if (isTrance(card)) state.queuedExtra = null;
    } else if (isTrance(card)) {
      // Battle Trance plays two actions at once — not while a combo dictates one.
      if (comboNeed() && state.phase === 'planning') { comboTilt('Battle Trance can\'t ride an armed combo — tap the combo to turn it off first'); return; }
      if (queuedActionCode() === null) { state.queued = [firstActionIdx('*')]; state.queuedSkills = []; }
      state.queuedSkills.push(key);
    } else {
      if (!skillMatchesQueue(card)) {
        const idx = firstActionIdx(card.requires);
        if (comboBlocks(idx >= 0 ? idx : 'EMPTY')) return;   // the skill's action must be the combo's
        state.queued = [idx >= 0 ? idx : 'EMPTY'];
        state.queuedSkills = [];
        state.queuedExtra = null;
      }
      state.queuedSkills.push(key);
    }
    state.queuedIsAuto = false;
    cancelPathJourney('manual pick');
    sendQueue();
    renderDeck();
    if (state.bonusMode && state.phase === 'planning' && !isTrance(card) && state.queuedSkills.includes(key) && state.queued.length) commitBonus();
    return;
  }
  if (tranceActive()) {
    // Battle Trance: the primary stays put; other action cards toggle as the
    // second option, Empty means "second option is EP".
    if (key === 'EMPTY') state.queuedExtra = null;
    else if (state.queuedExtra === key) state.queuedExtra = null;
    else if (state.queued[0] === key) {
      if (state.queuedExtra !== null) { state.queued = [state.queuedExtra]; state.queuedExtra = null; }
      else { state.queued = []; state.queuedSkills = []; state.queuedExtra = null; }
    } else state.queuedExtra = key;
    state.queuedIsAuto = false;
    cancelPathJourney('manual pick');
    sendQueue();
    renderDeck();
    return;
  }
  if (castLocksOut(card)) {
    const eff = state.queuedEffect !== null ? state.hand[state.queuedEffect] : null;
    // Click the same action twice (within 1.5 s) to let the cast go and play it instead.
    if (!(state.lostActions > 0) && state.phase === 'planning' && !state.locked) {
      const arm = state.ui.castBreak;
      if (arm && arm.key === key && performance.now() - arm.at < 1500) {
        state.ui.castBreak = null;
        state.castBroken = true;
        state.queuedEffect = null; state.queuedEffect2 = null; state.queuedChain = []; state.withAura = false;
        state.queued = [key];
        state.queuedIsAuto = false;
        cancelPathJourney('manual pick');
        logUI(`${(eff || state.casting)?.name || 'the cast'} let go — ${ACTION_SHORT[card.code] || card.code} instead (the cast is discarded, Rule 19)`, 'phase');
        sendQueue(); renderDeck();
        return;
      }
      state.ui.castBreak = { key, at: performance.now() };
      logUI(`${(eff || state.casting)?.name || 'the effect'} is being cast — click ${ACTION_SHORT[card.code] || card.code} again to break it off`, 'phase');
      renderDeck();
      setTimeout(renderDeck, 1600);
      return;
    }
    logUI(state.lostActions > 0 ? `you sit this action out (${state.lostActions} left)` : `${(eff || state.casting)?.name || 'the effect'} is being cast — only Posture${clsEmits('A') ? ', Attack' : ''}${clsEmits('B') ? ', Block' : ''}${clsEmits('M') ? ', Move' : ''} or Empty Posture until it lands (moving interrupts it)`, 'phase');
    return;
  }
  // Armed combo: only the slot's action (unqueuing it would leave EP — also
  // refused on a strict A/B slot).
  if (comboBlocks(state.queued[0] === key ? 'EMPTY' : key)) return;
  // Single-action-per-turn (Rule 1 + Rule 7). Clicking the already-queued slot
  // unqueues it (so you can commit nothing → defaults to EP server-side);
  // clicking a different slot replaces the pick.
  if (state.queued[0] === key) {
    state.queued = [];
    state.queuedSkills = [];
  } else {
    // Switching to Empty keeps Move/Posture skills riding along (pruneQueuedSkills drops the rest).
    state.queued = [key];
  }
  state.queuedIsAuto = false;
  // Picking any slot by hand means the player is taking the wheel — stop the
  // auto-walker so a right-clicked destination doesn't fight the pick.
  cancelPathJourney('manual pick');
  sendQueue();
  renderDeck();
  if (state.bonusMode && state.phase === 'planning' && state.queued.length) commitBonus();
}

// Consecutive clicks / taps on the same control (≤ 450 ms apart) — our own count,
// so a phone's WebView behaves like a desktop mouse (UIEvent.detail is unreliable on taps).
function tapCount(id) {
  const now = performance.now();
  const t = state.ui.taps;
  state.ui.taps = t && t.id === id && now - t.at < 450 ? { id, n: t.n + 1, at: now } : { id, n: 1, at: now };
  return state.ui.taps.n;
}
function commitNow(how) {
  if (state.phase !== 'planning' || state.locked) return;
  if (state.bonusMode) { commitBonus(); return; }
  if (!state.queued.length) return;
  state.locked = true;
  send({ kind: 'lock' });
  logUI(`commit locked (${how})`, 'phase');
  renderDeck();
}
// The third click: make sure the card is the pick (the 2nd click toggled it off), then commit.
function tripleCommit(key) {
  const card = key === 'EMPTY' ? null : state.hand[key];
  const picked = key === 'EMPTY' ? state.queued[0] === 'EMPTY'
    : isEffect(card) ? (state.queuedEffect === key || state.queuedEffect2 === key || state.queuedChain.includes(key))
    : isSkill(card) ? state.queuedSkills.includes(key)
    : state.queued[0] === key;
  if (!picked) queueSlot(key);
  commitNow('triple-click');
}

// Cards row drag-scroll (user ruling 2026-11-12): with many permanents the row is wider than the screen
// and the archive pile slid out of reach. Press and drag sideways (mouse or finger) to scroll it; past a
// few pixels it is a drag, and the click that ends it is swallowed so no card gets picked by accident.
(function deckRowDrag() {
  const init = () => {
    const row = document.getElementById('deck-row');
    if (!row) return;
    let drag = null, swallowClick = false;
    row.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (row.scrollWidth <= row.clientWidth + 1) return;
      drag = { id: ev.pointerId, x: ev.clientX, left: row.scrollLeft, moved: false };
    });
    window.addEventListener('pointermove', (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      const dx = ev.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 6) return;
      drag.moved = true;
      row.classList.add('dragging');
      row.scrollLeft = drag.left - dx;
      ev.preventDefault();
    }, { passive: false });
    const end = (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      if (drag.moved) { swallowClick = true; setTimeout(() => { swallowClick = false; }, 0); }
      row.classList.remove('dragging');
      drag = null;
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    row.addEventListener('click', (ev) => { if (swallowClick) { ev.stopPropagation(); ev.preventDefault(); swallowClick = false; } }, true);
    row.addEventListener('wheel', (ev) => {
      if (row.scrollWidth <= row.clientWidth + 1 || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;
      row.scrollLeft += ev.deltaY; ev.preventDefault();
    }, { passive: false });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

// Unit list drag-scroll (user 2026-11-27 "make it dragable instead of scroller"): the roster hides its scrollbars;
// press and drag up / down with the mouse to scroll it (a finger scrolls natively). Same rules as the cards row:
// past a few pixels it is a drag, and the click that ends it is swallowed (no row toggles, no stat pill fires).
(function rosterDrag() {
  const init = () => {
    const box = document.getElementById('roster');
    if (!box) return;
    let drag = null, swallowClick = false;
    box.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
      if (box.scrollHeight <= box.clientHeight + 1) return;
      drag = { id: ev.pointerId, y: ev.clientY, top: box.scrollTop, moved: false };
    });
    window.addEventListener('pointermove', (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      const dy = ev.clientY - drag.y;
      if (!drag.moved && Math.abs(dy) < 6) return;
      drag.moved = true;
      box.classList.add('dragging');
      box.scrollTop = drag.top - dy;
      ev.preventDefault();
    }, { passive: false });
    const end = (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      if (drag.moved) { swallowClick = true; setTimeout(() => { swallowClick = false; }, 0); }
      box.classList.remove('dragging');
      drag = null;
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    box.addEventListener('click', (ev) => { if (swallowClick) { ev.stopPropagation(); ev.preventDefault(); swallowClick = false; } }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

// Full text of a card / permanent / ability: hover on desktop, tap or click
// anywhere. The text lives in data-full (the native title tooltip is moved
// there each frame so it doesn't pop up on top of this panel).
let _cardInfoEl = null, _cardInfoTimer = null, _cardInfoSticky = false;
function cardInfoText(el) { return el.dataset.full || el.getAttribute('title') || ''; }
function showCardInfo(el, sticky) {
  const text = cardInfoText(el);
  if (!text) return;
  if (!_cardInfoEl) { _cardInfoEl = document.createElement('div'); _cardInfoEl.id = 'card-info'; _cardInfoEl.addEventListener('click', hideCardInfo); document.body.appendChild(_cardInfoEl); }
  const name = (el.querySelector('.nm')?.textContent || el.dataset.name || '').trim();
  _cardInfoEl.innerHTML = `${name ? `<div class="ci-nm">${escHtml(name)}</div>` : ''}<div class="ci-tx">${escHtml(text).replace(/\n/g, '<br>')}</div>`;
  _cardInfoEl.hidden = false;
  const r = el.getBoundingClientRect();
  const w = Math.min(320, window.innerWidth - 16);
  _cardInfoEl.style.width = `${w}px`;
  _cardInfoEl.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  _cardInfoEl.style.bottom = `${Math.max(8, window.innerHeight - r.top + 10)}px`;
  clearTimeout(_cardInfoTimer);
  _cardInfoSticky = !!sticky;
  if (sticky) _cardInfoTimer = setTimeout(hideCardInfo, 6000);
}
function hideCardInfo() { clearTimeout(_cardInfoTimer); _cardInfoSticky = false; if (_cardInfoEl) _cardInfoEl.hidden = true; }
const CARD_INFO_SEL = '#slots .slot, #perms .perm, .skill-card, .pill.cls, #ap-list .ac';
function moveTitlesToData(root) {
  for (const el of root.querySelectorAll(CARD_INFO_SEL)) {
    const t = el.getAttribute('title');
    if (t !== null) { el.dataset.full = t; el.removeAttribute('title'); }
  }
}
document.addEventListener('mouseover', (ev) => {
  if (IS_MOBILE_UI || _cardInfoSticky) return;
  const el = ev.target.closest?.(CARD_INFO_SEL);
  if (el) showCardInfo(el, false);
});
document.addEventListener('mouseout', (ev) => {
  if (IS_MOBILE_UI || _cardInfoSticky) return;
  const el = ev.target.closest?.(CARD_INFO_SEL);
  if (el && !el.contains(ev.relatedTarget)) hideCardInfo();
});
document.addEventListener('click', (ev) => {
  const el = ev.target.closest?.(CARD_INFO_SEL);
  if (el) showCardInfo(el, true);
}, true);

function toggleDiscard(i) {
  const card = state.hand[i];
  if (!card) return;
  if (state.willDiscard.has(card.card_id)) state.willDiscard.delete(card.card_id);
  else state.willDiscard.add(card.card_id);
  send({ kind: 'discard', slots: state.hand.map((c, idx) => c && state.willDiscard.has(c.card_id) ? idx : -1).filter(idx => idx >= 0) });
  renderDeck();
}

function wireInput() {
  const chipBtn = document.querySelector('#log-filter-chip button');
  if (chipBtn) chipBtn.addEventListener('click', () => setLogFilter(null));
  // Combo marker: click / tap toggles the combo (lit when it can start).
  document.getElementById('combo-marker')?.addEventListener('click', (e) => { e.stopPropagation(); toggleCombo(); });
  document.getElementById('dimout-btn')?.addEventListener('click', (e) => { e.stopPropagation(); send({ kind: 'dim_out', active: myDimOutLeft() == null }); });
  document.getElementById('village-pill')?.addEventListener('click', (e) => { e.stopPropagation(); walkTowardsVillage(); });
  document.querySelectorAll('#slots .slot').forEach(slotEl => {
    const key = slotEl.dataset.slot;
    const slotKey = key === 'EMPTY' ? 'EMPTY' : Number(key);
    slotEl.addEventListener('click', () => { if (tapCount(`slot:${key}`) >= 3) tripleCommit(slotKey); else queueSlot(slotKey); });
    if (key !== 'EMPTY') {
      slotEl.addEventListener('contextmenu', (e) => { e.preventDefault(); toggleDiscard(slotKey); });
    }
  });
  // Object info card: ✕ button, Esc, or any click outside it (the canvas
  // click handler below decides for itself — it re-opens on another object).
  const objectCardEl = document.getElementById('object-card');
  objectCardEl?.querySelector('.oc-close')?.addEventListener('click', hideObjectCard);
  document.addEventListener('click', (ev) => {
    if (!objectCardEl || objectCardEl.hidden) return;
    if (objectCardEl.contains(ev.target) || ev.target === canvas) return;
    hideObjectCard();
  });
  wireArchive();
  wireLogPiles();
  window.addEventListener('keydown', (ev) => {
    uilog('keydown', { key: ev.key || ev.code });
    if (ev.key === 'Escape') {
      hideObjectCard();
      if (logPopupKind) { openLogPopup(null); return; }
      const peek = document.getElementById('peek-popup');
      if (peek && !peek.hidden) { peek.hidden = true; return; }
      if (state.blessMode || state.phylacteryMode || state.retrapMode) { state.blessMode = false; state.phylacteryMode = false; state.retrapMode = false; renderPerms(); renderRoster(); return; }
      if (!document.getElementById('archive-popup')?.hidden) openArchive(false);
      else if (state.archiveMode) { state.archiveMode = false; renderDeck(); }
      return;
    }
    if (ev.key >= '1' && ev.key <= '7') queueSlot(Number(ev.key) - 1);
    else if (ev.key === '8') queueSlot('EMPTY');
    else if (ev.key === '9' || ev.key === '0') clickPermanentKey(ev.key === '9' ? 0 : 1);
    else if (ev.code === 'Space' || ev.key === 'Enter') { ev.preventDefault(); if (state.bonusMode) commitBonus(); else if (state.queued.length) { state.locked = true; send({ kind: 'lock' }); logUI('commit locked (early)', 'phase'); renderDeck(); } }
    else if (ev.key === '-' || ev.key === '=') clickPermanentKey(ev.key === '-' ? 2 : 3);
    else if (ev.key === 'c' || ev.key === 'C') {
      // Combo hotkey (user ruling 2026-11-05): toggle my combo. Requires a
      // sequence published on my character entry (characters.json `combo`);
      // without one, falls through to recentre so the key stays useful.
      // Once armed, the combo stays active across rounds — each new hand
      // triggers comboAutoSelect() to pick the next slot's card. The marker
      // only disarms on explicit toggle, mismatch, completion, or a strict
      // slot (A/B) with no card in hand.
      // Same toggle as clicking / tapping the marker (toggleCombo: pre-flight,
      // first action replaces the pick, lock-in while armed).
      if (!toggleCombo()) renderer.recentre();
    }
    else if (ev.key === 'r' || ev.key === 'R') renderer.recentre();
    else if (ev.key === 'm' || ev.key === 'M') {
      const muted = sounds.toggle();
      try { localStorage.setItem('chaosd6.muted', muted ? '1' : '0'); } catch { /* no storage */ }
      logUI(muted ? 'sound muted' : 'sound on', 'phase');
    }
    else if (ev.key === 'g' || ev.key === 'G') state.ui.showCoords = !state.ui.showCoords;
    else if (ev.key === 'q' || ev.key === 'Q') clickClassCard();   // my class ability (user ruling 2026-10-30)
    else if (ev.key === 'm' || ev.key === 'M') {
      const muted = sounds.toggle();
      try { localStorage.setItem('chaosd6.muted', muted ? '1' : '0'); } catch { /* no storage */ }
      logUI(muted ? 'sound muted' : 'sound on', 'phase');
    }
  });

  const canvas = document.getElementById('stage');
  // Test hook (tools/ui-check.mjs): the canvas chip text is not in the DOM.
  window.__chaosDebug = () => ({ queuedLabel: queuedLabel(), badges: { ...(state.ui.revealBadges || {}) }, icons: state.ui.floatingIcons.map(f => f.skill || f.action), towerShots: (state.ui.towerShots || []).map(s => ({ id: s.id, from: s.from, to: s.to, hit: s.hit, ageMs: Math.round(performance.now() - s.startAt) })) });

  // ws handler needs this to trigger attack animations on reveal.
  // zooming the tiles out past the farthest (user 2026-12-23) opens the Map (renderer zoomPastMin)
  state.ui.onZoomPastMin = () => { if (logPopupKind !== 'guide') openLogPopup('guide'); };
  const renderer = rendererRef = createRenderer(canvas, {
    get entities() {
      return state.entities.filter(p => !hiddenFromMe(p)).map(p => {
        const isMe = p.peer_id === state.myPeerId;
        return {
          peerId: p.peer_id, alliance: p.alliance, name: p.name,
          tile: { q: p.tile_q, r: p.tile_r }, life: p.life, lifeMax: p.life_max,
          isSelf: isMe,
          sourceId: sourceIdOf(p),
          villageId: p.village_id || null, follower: !!p.follower, ownedByMe: !!p.owner_peer_id && p.owner_peer_id === state.myPeerId,
          queuedCode: isMe ? queuedLabel() : null,
          locked: isMe ? state.locked : false,
          revealBadge: state.ui.revealBadges?.[p.peer_id] || null,
          speech: state.ui.speech?.[p.peer_id] || null,   // AI skirmish speech balloon
          tradeMark: state.ui.tradeMarks?.[p.peer_id] || null,   // Phase C: "⇄ pending / done / card returned"
          lostActions: p.lost_actions || 0,
          emitTrail: state.ui.emitTrails?.[p.peer_id]?.elems || null,
          gone: isGone(p),
          armor: Number(p.armor) || 0, illusion: Number(p.illusion) || 0,
          invisible: hasInvis(p),
          shadow: !!p.shadow_of,   // unattended (rule_unattended_character): drawn dimmed, "follow <leader>" / "unattended" tag
          leader: Number(p.leader) || 0,   // ⚑ flag: a master of unattended characters
          aiRole: p.ai_role || '',   // AI skirmish: a builder gets a 🔨 before its name
          siegeShots: p.siege_shots_json ? (() => { try { return JSON.parse(p.siege_shots_json); } catch { return []; } })() : null, siegeAction: Number(p.action) || 0,
          incomingShots: p.incoming_json ? (() => { try { return JSON.parse(p.incoming_json); } catch { return []; } })() : null,   // tower stones flying at this unit (2026-12-22)   // a siege engine's ammunition in flight
          followName: p.shadow_of ? followLeaderName(p) : '',
          // Dimension Out countdown (rule_dimension_out): rounds left before it leaves, null = not channelling.
          dimOutLeft: Number(p.dim_out_until_turn) >= 0 && typeof state.turn === 'number' ? Math.max(0, Number(p.dim_out_until_turn) - state.turn) : null,
        };
      });
    },
    ui: state.ui,
    get brokenBuildings() { return brokenBuildings(); },
    get buildingDamage() { return buildingDamage(); },
    dungeonIsExplored,
    get tileTokens() {   // read several times a frame: rebuilt only when a peer's tokens or the world features changed
      const world = worldFeatures(), ents = state.entities, m = tileTokensMemo;
      if (m.world === world && ents.length === m.srcs.length && ents.every((p, i) => (p.tile_tokens_json || '') === m.srcs[i] && p.peer_id === m.ids[i] && p.alliance === m.alls[i])) return m.out;
      const out = [];
      for (const p of ents) { try { for (const t of JSON.parse(p.tile_tokens_json || '[]')) out.push({ ...t, owner: p.peer_id, alliance: p.alliance }); } catch {} }
      out.push(...world);
      tileTokensMemo = { world, srcs: ents.map(p => p.tile_tokens_json || ''), ids: ents.map(p => p.peer_id), alls: ents.map(p => p.alliance), out };
      return out;
    },
    // Obstacles (Creation walls) from everyone's snapshot; traps only as I may know them:
    // my own, and the ones Super Sense shows me around my tile.
    get obstacles() { return allObstacles(); },   // + building walls (world edits, 2026-12-01)
    get traps() {
      const me = state.entities.find(p => p.peer_id === state.myPeerId);
      const out = [];
      try { for (const t of JSON.parse(me?.traps_json || '[]')) out.push({ ...t, mine: true }); } catch {}
      for (const t of state.sensedTraps || []) out.push({ ...t, mine: false });
      for (const t of state.villageTraps || []) out.push({ ...t, mine: false, village: t.kind });   // phase D
      return out;
    },
    get map() { return state.map; },
    get mapVersion() { return state.mapVersion; },
    get myPeerId() { return state.myPeerId; },
  });
  rendererRef = renderer;
  // Phone: no keyboard, so the shortcuts that matter get buttons —
  // commit (Space), recentre (C/R), mute (M), and the event log on demand.
  if (IS_MOBILE_UI) {
    const bar = document.createElement('div');
    bar.id = 'm-tools';
    bar.innerHTML = `<button type="button" data-t="commit" title="commit">✔</button><button type="button" data-t="centre" title="recentre on my hero">⌖</button><button type="button" data-t="mute" title="sound"></button><button type="button" data-t="log" title="event log">☰</button>`;
    document.body.appendChild(bar);
    // Dimension Out joins the column, last (user 2026-12-07): the same button (its click handler and hide rules stay)
    const dob = document.getElementById('dimout-btn');
    if (dob) { bar.appendChild(dob); updateDimOutButton(); }
    const muteBtn = bar.querySelector('[data-t="mute"]');
    const paintMute = () => { muteBtn.textContent = sounds.muted ? '🔇' : '🔊'; };
    paintMute();
    bar.addEventListener('click', (ev) => {
      const t = ev.target.closest('button')?.dataset.t;
      if (t === 'commit') {
        if (state.bonusMode) commitBonus();
        else if (state.phase === 'planning' && !state.locked && state.queued.length) { state.locked = true; send({ kind: 'lock' }); logUI('commit locked (early)', 'phase'); renderDeck(); }
      } else if (t === 'centre') renderer.recentre();
      else if (t === 'mute') {
        const muted = sounds.toggle();
        try { localStorage.setItem('chaosd6.muted', muted ? '1' : '0'); } catch { /* no storage */ }
        paintMute();
      } else if (t === 'log') document.documentElement.classList.toggle('m-log-open');
    });
  }
  // Test hook (tools/ui-check.mjs): every known hex that carries a map object,
  // with its current canvas-pixel position so a script can click it.
  window.__chaosObjects = () => {
    const o0 = renderer.toWorld(0, 0), z = renderer.zoom();
    const out = [];
    for (const t of state.map.tiles()) {
      const obj = objectAt(t.q, t.r);
      if (!obj) continue;
      const w = renderer.tilePx(t.q, t.r);
      const unit = state.entities.some(p => p.tile_q === t.q && p.tile_r === t.r && (p.life ?? 0) > 0);
      out.push({ q: t.q, r: t.r, label: obj.label, kind: obj.kind, biome: obj.biome, unit, x: (w.x - o0.x) * z, y: (w.y - o0.y) * z });
    }
    return out;
  };
  // "Ready" line once, when our own hero first shows up with art.
  let readyPlayed = false;
  onAssetsChanged(() => { heroCardKey = null; });
  canvas.addEventListener('mousemove', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const px = ev.clientX - rect.left, py = ev.clientY - rect.top;
    state.ui.hoverTile = renderer.pickHex(px, py, knownHex);
    const over = entityAtPixel(px, py, true);
    state.ui.hoverPeerId = over ? over.peer_id : null;
    canvas.classList.toggle('over-unit', !!over);
    canvas.classList.toggle('over-object', !over && !!state.ui.hoverTile && !!objectAt(state.ui.hoverTile.q, state.ui.hoverTile.r));
    renderHoverCard(ev.clientX, ev.clientY);
  });
  canvas.addEventListener('mouseleave', () => { state.ui.hoverPeerId = null; state.ui.hoverTile = null; canvas.classList.remove('over-object'); renderHoverCard(); });
  // Pick the entity closest to the click if it's within one hex radius. The
  // comparison runs in world pixels (camera-independent). Using pixel distance
  // (not tile-equality) is more forgiving than requiring a bull's-eye on the
  // tile center, and handles the case where the entity sprite overlaps the edge.
  function entityAtPixel(px, py, includeDead = false) {
    const w = renderer.toWorld(px, py);
    let best = null, bestD2 = HEX_SIZE_SQ_HIT;
    for (const p of state.entities) {
      if (!p || (!includeDead && p.life <= 0) || hiddenFromMe(p)) continue;
      if (!Number.isInteger(p.tile_q) || !Number.isInteger(p.tile_r)) continue;
      const pos = renderer.tilePx(p.tile_q, p.tile_r);
      const dx = w.x - pos.x;
      // The sprite stands ~74 px tall above the tile centre; measure the
      // distance to the nearest point of that body column so a click on the
      // head counts as well as one on the feet.
      const dyBody = w.y < pos.y - 68 ? w.y - (pos.y - 68) : w.y > pos.y + 6 ? w.y - (pos.y + 6) : 0;
      const d2 = dx * dx + dyBody * dyBody;
      if (d2 < bestD2) { bestD2 = d2; best = p; }
    }
    return best;
  }

  canvas.addEventListener('click', (ev) => {
    if (renderer.wasDrag()) return;   // the button-up that ended a map pan is not a click
    // A pick (2026-12-23): the next tap names my ambusher's / thief's target — a unit, a building (ambush), else cancels
    const pa = state.ui.pickArm;
    if (pa && Date.now() - pa.at < 120_000) {
      state.ui.pickArm = null;
      const rc = canvas.getBoundingClientRect(), px0 = ev.clientX - rc.left, py0 = ev.clientY - rc.top;
      const t0 = renderer.pickHex(px0, py0, knownHex), u0 = t0 ? entityAtPixel(px0, py0) : null;
      if (u0 && u0.peer_id !== state.myPeerId) { send({ kind: 'pick', mode: pa.mode, npc: pa.npc, peer: u0.peer_id }); logUI(`${pa.mode === 'steal' ? '🗝' : '🗡️'} → ${u0.name}`, 'phase', { peerId: u0.peer_id }); return; }
      if (t0 && pa.mode === 'ambush' && objectAt(t0.q, t0.r)) { send({ kind: 'pick', mode: pa.mode, npc: pa.npc, q: t0.q, r: t0.r }); logUI(`🗡️ → the building at (${t0.q},${t0.r})`, 'phase'); return; }
      logUI('pick cancelled', 'phase');
      return;
    }
    if (pa) state.ui.pickArm = null;
    // Touch has no right button, so on the phone a tap IS the right-click
    // gesture (Move / EM along a route, Attack-step, attack a foe; a second
    // tap within 500ms commits). A tile-target effect waiting for its tile
    // keeps the left-click meaning.
    if (IS_MOBILE_UI) {
      const qeTap = state.queuedEffect !== null ? state.hand[state.queuedEffect] : null;
      if (!qeTap?.tile_target) {
        // User ruling 2026-11-12: a single tap only shows what is there (the unit's sound and card, or the
        // object card) until the next tap elsewhere; a double tap on a tile / enemy / ally moves or targets.
        const rect0 = canvas.getBoundingClientRect();
        const t0 = renderer.pickHex(ev.clientX - rect0.left, ev.clientY - rect0.top, knownHex);
        const unit0 = t0 ? entityAtPixel(ev.clientX - rect0.left, ev.clientY - rect0.top) : null;
        const now = Date.now(), prev = state.ui.lastTap;
        state.ui.lastTap = { at: now, q: t0?.q, r: t0?.r, unit: unit0?.peer_id || null, x: ev.clientX, y: ev.clientY };   // (an unexplored hex too: t0 null)
        // Same hex, or the same unit (a tall sprite's head and feet sit on different hexes).
        // 2026-12-24 (user: "on a journey towards a pin, going somewhere else should override it"): zoomed out, the
        // finger's second tap often fell on the next hex, so neither tap staged anything and the pin journey went on —
        // a second tap within DBL_TAP_PX of the first counts too (it stages on the second tap's hex).
        const near = prev && Number.isFinite(prev.x) && Math.hypot(ev.clientX - prev.x, ev.clientY - prev.y) <= DBL_TAP_PX;
        if (prev && now - prev.at < 450 && ((t0 && prev.q === t0.q && prev.r === t0.r) || (unit0 && prev.unit === unit0.peer_id) || (near && !unit0 && !prev.unit))) {
          state.ui.lastTap = null;
          // Double tap on an enemy: go for it — Attack when adjacent, else walk (EM, or the picked Move) along a
          // route that ends on it, re-aimed every action as it moves, then Attack (Move / EM into it without A).
          if (unit0 && unit0.peer_id !== state.myPeerId && !sameSide(unit0)) { chaseEnemy(unit0); return; }
          canvas.dispatchEvent(new MouseEvent('contextmenu', { clientX: ev.clientX, clientY: ev.clientY, bubbles: true, cancelable: true }));
          return;
        }
        tapInfo(ev, t0);
        return;
      }
    }
    const rect = canvas.getBoundingClientRect();
    const px = ev.clientX - rect.left, py = ev.clientY - rect.top;
    const t = renderer.pickHex(px, py, knownHex);
    uilog('click', { tile: t, detail: `button=${ev.button}` });
    if (!t) { hideObjectCard(); return; }
    const occupant = entityAtPixel(px, py);
    // A hex holding a map object and no unit opens the object info card
    // (units keep their hover/hero cards). Any other click closes it.
    const obj = occupant ? null : objectAt(t.q, t.r);
    if (talkableUnit(occupant)) openTalk(occupant, ev.clientX, ev.clientY);   // a villager / my follower / a friendly hero: talk
    else if (occupant) { ttsClick(occupant); hideObjectCard(); }   // a monster / an enemy: a word in its voice
    else if (obj) showObjectCard(obj, ev.clientX, ev.clientY); else hideObjectCard();
    // Left-click never stages a movement or journey — that's exclusively a
    // right-click gesture now. All left-click does is:
    //   - narrow the event log to the clicked entity (or clear the filter)
    //   - set the target to a clicked enemy so an Attack already queued (via
    //     1-5 keys) lands on them. Enemies are a target binding, not a move.
    // Clicks on empty ground only move the visual cursor cross-hair.
    if (state.locked) {
      setLogFilter(occupant ? occupant.peer_id : null);
      return;
    }
    state.ui.selectedTarget = t;
    if (occupant) playUnitSound(occupant);
    setLogFilter(occupant ? occupant.peer_id : null);
    // general_ux_range_cast_target: with a tile-taking effect queued (Teleport, Creation, Awake, Vision,
    // Artifice, Metaphysics, Disruption, Mind Blast) the left-clicked tile is the cast's target.
    const qe = state.queuedEffect !== null ? state.hand[state.queuedEffect] : null;
    const me = state.entities.find(p => p.peer_id === state.myPeerId);
    const enemyClicked = !!occupant && occupant.peer_id !== state.myPeerId && !!me && !sameSide(occupant);
    if (qe?.tile_target && !(enemyClicked && qe.scope === 'target')) {
      state.target = { q: t.q, r: t.r };
      logUI(`${qe.name} → tile (${t.q},${t.r})`, 'phase');
      send({ kind: 'target', target: state.target });
      renderDeck();
      return;
    }
    if (occupant && occupant.peer_id !== state.myPeerId) {
      state.target = occupant.peer_id;
      logUI(`target → ${occupant.name} (Attack binding — use right-click to move)`, 'phase', { peerId: occupant.peer_id });
      send({ kind: 'target', target: state.target });
    }
    renderDeck();
  });

  // Right-click any tile:
  //   • first click  — set the destination marker, stage EMPTY (unless a Move
  //                    was explicitly picked), target the first-step hex. The
  //                    deck UI changes immediately so you can see your pick.
  //   • second click within 500ms — commit (lock), just like a left-double-click.
  // Browsers don't fire `dblclick` for the right button, so we time it manually.
  // Right-click = the Attack counterpart of left-click:
  //   • on an enemy      → Attack him, hold position
  //   • on an empty hex  → Attack-step toward it (no damage; lets you back off
  //                        from a neighbour while still playing Attack)
  //   • on your own hex  → Attack with no target; the peer aims at the enemy
  //                        you last hit, else the nearest one
  //   • second right-click within 500ms → commit (lock)
  // Browsers don't fire `dblclick` for the right button, so we time it manually.
  let lastRightClickAt = 0;
  canvas.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const px = ev.clientX - rect.left, py = ev.clientY - rect.top;
    const t = renderer.pickHex(px, py, knownHex);
    uilog('rightclick', { tile: t });
    if (!t) {
      // 2026-12-24: a hex I have not seen yet — walk towards it as far as the map is known (as a pin does), so the
      // gesture still replaces the journey I was on
      const far = renderer.pickHex(px, py);
      if (far) { state.ui.chasePeerId = null; walkTowardsVillage({ q: far.q, r: far.r, team: `(${far.q},${far.r})`, race_name: 'unexplored' }); renderDeck(); }
      return;
    }
    state.ui.chasePeerId = null;   // any other move / target gesture ends a chase
    state.ui.journeyGoal = null;   // … and a pin journey's goal (2026-12-24: the newest wish wins)
    const me = state.entities.find(p => p.peer_id === driverId());   // Possess: the creature I play
    if (!me || typeof me.tile_q !== 'number') return;

    // If we're past the planning window (reveal / resolution) or already
    // committed this round, we can't change *this* round's action — but we
    // CAN still override the pending journey so the next round picks up
    // toward the new destination instead of the old one. This is what kills
    // "dangling" moves: a journey retargeted mid-handshake takes effect at
    // the very next planning phase.
    // Clicked a tile currently occupied by another living entity that we're
    // already adjacent to? Then there is no multi-round journey to start —
    // we're already in range. Setting pathPlan here would route the hero to
    // some *other* free neighbour of the clicked tile, which looks exactly
    // like "the hero circles around the target toward a tile I never
    // clicked". Suppress pathPlan in that case so the right-click is just a
    // target binding.
    const occAtT = state.entities.find(p =>
      p.peer_id !== me.peer_id && (p.life ?? 0) > 0
      && p.tile_q === t.q && p.tile_r === t.r);
    const alreadyAdjacentToOccupant = !!occAtT
      && hexDistance({ tile_q: me.tile_q, tile_r: me.tile_r }, occAtT) <= 1;

    if (state.phase !== 'planning' || state.locked) {
      if (me.tile_q === t.q && me.tile_r === t.r) {
        // Right-click on self = cancel the pending journey outright.
        state.ui.destinationTile = null;
        state.ui.pathPlan = null;
        state.ui.selectedTarget = null;
        logUI('journey override — next round will not auto-walk', 'phase');
      } else if (occAtT) {
        // Clicked tile is held by a living entity. A* can only route us to
        // a *free neighbour* of that tile and resumeJourney would then pace
        // the hero round after round. Just bind the target for the UI —
        // next round's autoselect / keyboard pick decides what action to
        // actually take against them.
        state.ui.destinationTile = { q: t.q, r: t.r };
        state.ui.pathPlan = null;
        state.ui.selectedTarget = { q: t.q, r: t.r };
        logUI(`journey override — target ${occAtT.name} bound, no walk queued`, 'phase');
      } else {
        const blocked = blockedTilesExcluding(me.peer_id);
        const path = findPath({ q: me.tile_q, r: me.tile_r }, t, blocked, knownHex);
        state.ui.destinationTile = { q: t.q, r: t.r };
        state.ui.pathPlan = path.length ? path : null;
        state.ui.selectedTarget = path.length ? path[0] : { q: t.q, r: t.r };
        logUI(`journey override → (${t.q},${t.r}) — takes effect next round`, 'phase');
      }
      renderDeck();
      return;
    }

    const occupant = entityAtPixel(px, py);
    const isEnemy = occupant && occupant.peer_id !== state.myPeerId
      && !sameSide(occupant);
    const atTile = me.tile_q === t.q && me.tile_r === t.r;
    // Armed combo (user ruling 2026-11-10): a walk/step gesture is a Move, so
    // it only goes through on the combo's M slot. On A an enemy (or yourself:
    // nearest enemy) can still be attacked; B/P keep their action and only
    // bind a target. To move anyway, toggle the combo off.
    const combo = comboNeed();
    const comboMove = !!combo && combo.need === 'M';
    if (combo && !isEnemy && !comboMove && !(combo.need === 'A' && atTile)) {
      comboTilt(`combo ${comboSeq().seq.join('')}: this action is ${combo.need}, not a move — tap the combo to turn it off first`);
      return;
    }

    // Pick the action for this gesture. User rule: a right-click on an enemy
    // only triggers an action against them when A or M is actually in the
    // queue; otherwise the gesture is just a target binding. This stops the
    // handler from (a) auto-swapping the queue to EM/EP every time, and (b)
    // starting a path-based journey the pathfinder can only route *around*
    // (the enemy's tile is blocked, so A* falls back to a free neighbour and
    // the hero paces).
    const q0 = state.queued[0];
    const queuedCode = typeof q0 === 'number' ? state.hand[q0]?.code : null;
    const moveExplicit = queuedCode === 'M' && !state.queuedIsAuto;
    const attackIdx = state.hand.findIndex(c => c && c.code === 'A' && !state.willDiscard.has(c.card_id));
    // Only auto-stage Attack when A is already queued OR the click is on an
    // empty hex (user is gesturing somewhere to walk/attack-step). Clicking
    // an enemy with a non-A, non-M queue respects the queued action.
    const useAttack = !comboMove && !moveExplicit && attackIdx >= 0 && (queuedCode === 'A' || !isEnemy);
    let label;
    // Enemy right-clicked AND the queue is something that isn't A or M:
    // bind the target for the next-round attack-pick but keep the current
    // action and don't start a journey.
    if (isEnemy && !useAttack && !moveExplicit) {
      state.target = occupant.peer_id;
      state.ui.selectedTarget = { q: occupant.tile_q, r: occupant.tile_r };
      state.ui.destinationTile = { q: occupant.tile_q, r: occupant.tile_r };
      state.ui.pathPlan = null;
      const eff = state.queuedEffect !== null ? state.hand[state.queuedEffect] : null;
      const counter = state.queuedSkills.map(i => state.hand[i]).find(c => c?.skill_id && skUi(c.skill_id).keeps_target) || null;   // a queued skill that aims (Counter spell)
      label = eff || counter
        ? `${eff ? eff.name : counter.name || skillTag(counter.skill_id)} → ${occupant.name} (on ${queuedCode || 'EP'})`
        : `target → ${occupant.name} (keeping ${queuedCode || 'EP'})`;
      send({ kind: 'target', target: state.target });
      sounds.play(resOf(me), 'order');
      const now = Date.now();
      const isDouble = now - lastRightClickAt < 500;
      lastRightClickAt = isDouble ? 0 : now;
      if (isDouble) {
        state.locked = true;
        send({ kind: 'lock' });
        logUI(`committed: ${label}`, 'phase', { peerId: occupant.peer_id });
      } else {
        logUI(`staged: ${label} — ${IS_MOBILE_UI ? 'it commits when planning ends (or double-tap twice fast)' : 'right-click again to commit'}`, 'phase', { peerId: occupant.peer_id });
      }
      renderDeck();
      return;
    }
    if (useAttack) {
      if (state.queued[0] !== attackIdx) {
        state.queued = [attackIdx];
        state.queuedIsAuto = false;
        sendQueue();
      }
      // Attack is single-round; any lingering pathPlan from an earlier
      // right-click would otherwise re-trigger resumeJourney next phase.
      state.ui.pathPlan = null;
      if (isEnemy) {
        state.target = occupant.peer_id;
        state.ui.selectedTarget = { q: occupant.tile_q, r: occupant.tile_r };
        state.ui.destinationTile = { q: occupant.tile_q, r: occupant.tile_r };
        label = `Attack → ${occupant.name}`;
      } else if (atTile) {
        state.target = null;
        state.ui.selectedTarget = t;
        state.ui.destinationTile = null;
        label = 'Attack → last/nearest enemy';
      } else {
        const step = stepToward({ q: me.tile_q, r: me.tile_r }, t, knownHex);
        state.target = { q: step.q, r: step.r };
        state.ui.selectedTarget = step;
        state.ui.destinationTile = { q: t.q, r: t.r };
        label = `Attack-step → (${step.q},${step.r})`;
      }
    } else {
      // Path-based move. When Move is explicitly selected we KEEP that slot
      // queued (just route through it); otherwise stage Empty.
      if (!moveExplicit && state.queued[0] !== 'EMPTY') {
        state.queued = ['EMPTY'];
        state.queuedIsAuto = false;
        sendQueue();
      }
      const codeTag = moveExplicit ? 'Move' : 'EM';
      if (atTile) {
        state.target = { q: me.tile_q, r: me.tile_r };
        state.ui.selectedTarget = { q: me.tile_q, r: me.tile_r };
        state.ui.destinationTile = null;
        state.ui.pathPlan = null;
        label = moveExplicit ? 'Move (stay)' : 'EP (stay)';
      } else if (alreadyAdjacentToOccupant) {
        // Same guard as the locked-override branch: don't start a multi-
        // round journey when the clicked target is a living entity we're
        // already touching. Stage a single-step aim at the clicked tile so
        // the committed EM/Move resolves as "step toward them" (which the
        // resolver treats as a blocked no-op) instead of pacing around.
        state.target = { q: t.q, r: t.r };
        state.ui.selectedTarget = { q: t.q, r: t.r };
        state.ui.destinationTile = { q: t.q, r: t.r };
        state.ui.pathPlan = null;
        label = `${codeTag} → (${t.q},${t.r}) (already in contact)`;
      } else {
        const blocked = blockedTilesExcluding(me.peer_id);
        const path = findPath({ q: me.tile_q, r: me.tile_r }, t, blocked, knownHex);
        if (path.length) {
          const step = path[0];
          state.ui.destinationTile = { q: t.q, r: t.r };
          state.ui.pathPlan = path;
          state.target = { q: step.q, r: step.r };
          state.ui.selectedTarget = step;
          label = path.length === 1
            ? `${codeTag} → (${step.q},${step.r})`
            : `${codeTag} → (${step.q},${step.r}) along ${path.length}-step route to (${t.q},${t.r})`;
        } else {
          // No reachable path (blocked). Fall back to the single-step heuristic
          // so the gesture still does something useful this round.
          const step = stepToward({ q: me.tile_q, r: me.tile_r }, t, knownHex);
          state.target = { q: step.q, r: step.r };
          state.ui.selectedTarget = step;
          state.ui.destinationTile = { q: t.q, r: t.r };
          state.ui.pathPlan = null;
          label = `${codeTag} → (${step.q},${step.r}) (no clear route)`;
        }
      }
    }
    send({ kind: 'target', target: state.target });
    sounds.play(resOf(me), 'order');

    const now = Date.now();
    const isDouble = now - lastRightClickAt < 500;
    lastRightClickAt = isDouble ? 0 : now;  // reset so a third click starts fresh
    if (isDouble) {
      state.locked = true;
      send({ kind: 'lock' });
      logUI(`committed: ${label}`, 'phase', isEnemy ? { peerId: occupant.peer_id } : null);
    } else {
      logUI(`staged: ${label} — ${IS_MOBILE_UI ? 'it commits when planning ends (or double-tap twice fast)' : 'right-click again to commit'}`, 'phase', isEnemy ? { peerId: occupant.peer_id } : null);
    }
    renderDeck();
  });

  // Left-double-click = commit shortcut. It no longer stages a new move;
  // that's a right-click gesture only. If something is already queued (a
  // card, EMPTY with a right-click destination, etc.) a double-click just
  // locks it in. On an empty queue it's a no-op.
  // Mobile: one tap shows info, a double tap on the same hex stages (handled in the click handler).
  function tapInfo(ev, t) {
    const hc = document.getElementById('hover-card');
    const rect = canvas.getBoundingClientRect();
    const occupant = t ? entityAtPixel(ev.clientX - rect.left, ev.clientY - rect.top) : null;
    uilog('tap', { tile: t, detail: occupant ? occupant.peer_id : 'ground' });
    if (talkableUnit(occupant)) {   // a villager / my follower / a friendly hero: talk (phone tap)
      playUnitSound(occupant);
      openTalk(occupant, ev.clientX, ev.clientY);
      setLogFilter(occupant.peer_id);
      return;
    }
    if (occupant) {
      hideObjectCard();
      playUnitSound(occupant);
      ttsClick(occupant);   // a monster / an enemy: a word in its voice (2026-12-07)
      state.ui.hoverPeerId = occupant.peer_id; state.ui.hoverTile = t;
      renderHoverCard(ev.clientX, ev.clientY);
      hc?.classList.add('tap');
      setLogFilter(occupant.peer_id);
      return;
    }
    hc?.classList.remove('tap');
    state.ui.hoverPeerId = null;
    const obj = t ? objectAt(t.q, t.r) : null;
    if (obj) showObjectCard(obj, ev.clientX, ev.clientY); else hideObjectCard();
    setLogFilter(null);
  }
  canvas.addEventListener('dblclick', (ev) => {
    uilog('dblclick');
    if (IS_MOBILE_UI) return;   // a double tap stages the move / target instead of committing
    if (state.phase !== 'planning' || state.locked) return;
    if (!state.queued.length) return;
    state.locked = true;
    send({ kind: 'lock' });
    logUI(`commit locked (double-click)`, 'phase');
    renderDeck();
  });

  // Phase timer tick (visual only — peers own real timing).
  setInterval(() => {
    state.seconds = Math.max(0, state.seconds - 0.25);
    document.getElementById('timer').textContent = `${state.seconds.toFixed(0)}s`;
    document.getElementById('turn').textContent = `turn ${state.turn} · round ${state.round + 1}/${state.roundsPerTurn}`;
  }, 250);
  // The frame loop (2026-11-27 "irresponsive on desktop and mobile"): it rebuilt the unit list, permanents, hand and
  // hero card (each serialising every unit to see whether anything changed), the sight set (every hex in sight, as
  // strings) and the whole map canvas 60 times a second. Now the map draws at FRAME_MS (30 fps; the phone 20), the
  // panels and the sight set at PANEL_MS (10 a second — every click and message still repaints them at once), and
  // nothing while the page is hidden.
  const FRAME_MS = IS_MOBILE_UI ? 50 : 33, PANEL_MS = 100;
  let lastFrame = 0, lastPanels = 0;
  function raf(now = performance.now()) {
    requestAnimationFrame(raf);
    if (document.hidden || now - lastFrame < FRAME_MS - 4) return;
    lastFrame = now;
    if (now - lastPanels >= PANEL_MS) {
      lastPanels = now;
      renderRoster();
      renderPerms();
      renderDeck();
      renderHeroCard();
      if (!readyPlayed && state.myPeerId) {
        const me = state.entities.find(p => p.peer_id === state.myPeerId);
        const res = me ? resOf(me) : null;
        if (res) { readyPlayed = true; sounds.play(res, 'ready', { volume: 0.7 }); }
      }
      recomputeSightSet();
    }
    renderer.render();
    // Floating SkillCard DOM over revealing units — pinned to the canvas each
    // frame so it tracks the camera / zoom (positions read renderer.toWorld
    // and renderer.tilePx, same bridge used by __chaosObjects).
    renderRevealOverlay();
    renderElementEmitOverlay();
    renderFeatureVanishOverlay();
  }
  raf();
}

wireInput();
