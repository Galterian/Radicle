// Named villages on the procedural map (chaosD6-GameModels, user request 2026-11-24). PURE function of
// (map seed, q, r) plus the GameModels catalog (assets/gamemodels/catalog.json — setVillageCatalog), so the
// resolver (node) and every browser agree hex for hex.
//
// Placement: the plane is cut into CELL×CELL axial cells; a cell holds at most one village whose centre lies in
// [INSET, CELL − INSET) of the cell on both axes, so two villages of different cells are ≥ CELL − 2·INSET = 100
// hexes apart (axial hex distance ≥ max(|dq|, |dr|)). The spawn cell is special: its village (always present)
// sits ORIGIN_MIN..ORIGIN_MAX hexes from (0, 0) so a new hero can find one; a neighbouring cell's village closer
// than MIN_APART to it is dropped. Each village: a race (hash pick among the village templates), a name from the
// race's prefix/suffix lists ("Silverleaf"), its team "<Name> Village", buildings at the template's offsets, and
// a cleared disc (no labyrinth walls / scenery) of `clear_radius` around the centre.
// Godot's Features.gd does not mirror this yet (the phone map is the WebView build of main.js).
import { hash32 } from './map.js';
import { hexToPixel, HEX_SIZE, H_SQUASH } from './hex.js';
import { politicsAdjust, politicsPairs, ledgerMasters, relationEpoch } from './politics.js';   // the political game (2026-12-29)
import { guildScores, masterOf, GUILDS } from './agendas.js';
import { vassalsNow, pactsNow, EMPIRE_MIN } from './vassals.js';   // vassals, pacts, the empire (2026-12-29)

export const VILLAGE_CELL = 200, VILLAGE_INSET = 50, MIN_APART = 100;
export const ORIGIN_MIN = 35, ORIGIN_MAX = 55, VILLAGE_RATE = 0.75, OUTPOST_RATE = 0.4;
// Layout 2 (user 2026-11-28: "make the villages twice smaller, and the distances between them cut by half"): NEW
// dimensions only — their map seed ends in LAYOUT_V2_MARK (js/map.js seedForNewDimension), so every peer and browser
// of a dimension, reading the same seed off its Door, agrees; an older dimension keeps its villages where they stood.
// Half the grid, half the villages (villageTemplate derives the half-size template from the catalog's), each
// village with 4 towers on its wall and 2 catapults + 1 ballista posted inside, each outpost with 1 tower + 1 ballista.
// The engines walk out only for a war party or while the village is attacked (village-life.mjs siegeWanted, user
// 2026-11-29) and they count inside the village cap of 20 (the lost units are recreated).
export const LAYOUT_V2_MARK = '~v2';
// Layout 3 (user 2026-12-05: "the villages should be twice closer to each other"): NEW dimensions (seed mark ~v3) — the
// same half-size villages as layout 2 (villageLayoutOf → 2: templates, towers, engines), on half its grid: neighbours
// at half the distance. The spawn village keeps its ring (18–28 from the spawn). An older dimension keeps its villages.
export const LAYOUT_V3_MARK = '~v3';
// Layout 4 (user 2026-12-07: "increase the city radius by 1"): NEW dimensions (seed mark ~v4) — layout 3's grid, the
// walled villages one hex bigger (wall ring 5, building disc 4, cleared 6, threat 6: villageLayoutOf → 3). Outposts
// (no wall) as in layout 2. An older dimension keeps its villages.
export const LAYOUT_V4_MARK = '~v4';
// Layout 5 (user 2026-12-08: "could them be around 40 not 50 … make some buildings bigger and occupy multiple tiles … the
// same game experience" as WBC3): NEW dimensions (seed mark ~v5) — every building at its native WBC3 size, covering its
// GameModels `footprint` (1 | 3 | 7 | 19 hexes, nativeTemplate packs them), villages on a 40-hex grid (≥ 26 apart, ~40 on
// average). villageLayoutOf → 4. An older dimension keeps its villages.
export const LAYOUT_V5_MARK = '~v5';
// Layout 6 (user 2026-12-09: "arrange the buildings in a manner that there is space and the dragon is not hidden"): NEW
// dimensions (seed mark ~v6) — layout 5's native-size villages and map (lakes, landmarks), with a free hex between any
// two building footprints, and no resident (the Dragon first of all) starting on a hex behind a building's picture.
// villageLayoutOf → 5. An older dimension keeps its villages.
export const LAYOUT_V6_MARK = '~v6';
// Layout 7 (user 2026-12-23: "Villages 2 hexes smaller in radius, with almost all kinds of NPC (from their guilds) so
// there are enough units for raids"): NEW dimensions (seed mark ~v7) — layout 6's native buildings packed tight (no
// spare hex between footprints; still no resident behind a picture), the wall one ring closer (R = farthest footprint
// + 1), and one resident more for every guild role the race has but its village lacks (villageTemplate 'tight').
// villageLayoutOf → 6. An older dimension keeps its villages.
export const LAYOUT_V7_MARK = '~v7';
const layoutMark = (seed) => { const s = String(seed ?? ''); return s.endsWith(LAYOUT_V7_MARK) ? 7 : s.endsWith(LAYOUT_V6_MARK) ? 6 : s.endsWith(LAYOUT_V5_MARK) ? 5 : s.endsWith(LAYOUT_V4_MARK) ? 4 : s.endsWith(LAYOUT_V3_MARK) ? 3 : s.endsWith(LAYOUT_V2_MARK) ? 2 : 1; };
// the template version: 1 the catalog's, 2 half size, 3 half size + 1 hex on a walled village, 4 native size (footprints),
// 5 native size spaced (layout 6), 6 native size tight + every guild (layout 7)
export const villageLayoutOf = (seed) => { const m = layoutMark(seed); return m >= 7 ? 6 : m >= 6 ? 5 : m >= 5 ? 4 : m >= 4 ? 3 : Math.min(2, m); };
// a map with the ~v5 world (more lakes, landmarks): ~v5 and every later mark
export const isNativeWorldSeed = (seed) => layoutMark(seed) >= 5;
const GEOM = {
  1: { cell: VILLAGE_CELL, inset: VILLAGE_INSET, apart: MIN_APART, oMin: ORIGIN_MIN, oMax: ORIGIN_MAX },
  2: { cell: 100, inset: 25, apart: 50, oMin: 18, oMax: 28 },
  3: { cell: 50, inset: 12, apart: 25, oMin: 18, oMax: 28 },
  4: { cell: 50, inset: 12, apart: 25, oMin: 18, oMax: 28 },
  // two villages of neighbouring cells ≥ 2·inset = 26 apart; the cleared disc (≤ 13, gamemodels-check) stays in its cell
  5: { cell: 40, inset: 13, apart: 26, oMin: 24, oMax: 32 },
  6: { cell: 40, inset: 13, apart: 26, oMin: 24, oMax: 32 },
  7: { cell: 40, inset: 13, apart: 26, oMin: 24, oMax: 32 },
};
export const villageGeometry = (seed) => GEOM[layoutMark(seed)];
export const TOWER_HP = 4, TOWER_RANGE = 4;   // a wall tower: 4 HP, shoots the nearest enemy of its village within 4 once a turn
// Towers are rebuilt (user 2026-12-10: "The towers can be respawned near by its previous location again, only after 50
// turns after being destroyed … the reverse counter will count the respawn period in the village hearth", then "on the
// same place with a build in progress for 3 turns, in case the same place is occupied put it on the nearby possible
// place"): TOWER_RESPAWN_TURNS after a tower falls (its `moved:q,r` vacated edit — its last HP or a ram) it is due; at
// the turn's last action the resolver picks the site — its own hex, or the nearest free one within 3 (towerSite) — and
// the peers record `twrb:<own q,r>` { v, q, r, start }; it is a construction site (blocks, the construction sprite) for
// TOWER_BUILD_TURNS turns, then it stands at full HP. The village builder may still mend it sooner (`made:`). The fall's
// turn: its `turn` (since 2026-12-10), else its action / 3. Pure in the edits + the clock (peer hg.turn, browser state.turn).
export let TOWER_RESPAWN_TURNS = 50;
export const TOWER_BUILD_TURNS = 3;
export const setTowerRespawnTurns = (n) => { if (Number.isInteger(n) && n > 0) TOWER_RESPAWN_TURNS = n; };   // test knob (peer TEST_RESPAWN_TURNS)
let towerClock = () => null;
export const setTowerClock = (fn) => { towerClock = typeof fn === 'function' ? fn : () => null; };
const fellTurnOf = (e) => Number.isInteger(e?.turn) ? e.turn : Math.floor((Number(e?.at) || 0) / 3);
export const towerBackTurn = (e) => fellTurnOf(e) + TOWER_RESPAWN_TURNS;
export const towerRespawned = (e, turn = towerClock()) => Number.isInteger(turn) && e?.vacated === true && turn >= towerBackTurn(e);
// Tower wear (R8, user 2026-11-29): each Attack on the tower hex (a tile Attack from next to it) and each siege stone /
// bolt that strikes it is one hit — `vtwr:q,r#<action>:<who>` { v, d: 1 } in the hitter's world edits; a mason's
// rebuild (`made:q,r`) starts it at TOWER_HP again. At 0 HP it falls (the hitter records `moved:q,r` vacated, the way a
// ram breaks it). Pure over any iterable of edits (duplicates by id count once).
export function towerHits(edits, q, r) {
  const key = `${q},${r}`, seen = new Set();
  let made = -Infinity, hits = 0;
  const list = [...(edits || [])];
  for (const e of list) if (e?.id === `made:${key}` && !e.gone) made = Math.max(made, e.at ?? 0);
  for (const e of list) if (typeof e?.id === 'string' && e.id.startsWith('twrb:') && e.q === q && e.r === r && Number.isInteger(e.start)) made = Math.max(made, (e.start + TOWER_BUILD_TURNS) * 3 - 1);   // rebuilt here: full HP
  for (const e of list) {
    const id = typeof e?.id === 'string' ? e.id : '';
    if (!id.startsWith(`vtwr:${key}#`) || seen.has(id) || !((e.at ?? 0) > made)) continue;
    seen.add(id); hits += Number(e.d) || 1;
  }
  return hits;
}
export const towerHp = (edits, q, r) => Math.max(0, TOWER_HP - towerHits(edits, q, r));
// The unit a tower shoots: the nearest of `cands` ([{ id, q, r, life }], its village's enemies) within TOWER_RANGE —
// ties: the weaker, then the smaller id. null when none.
export function towerTarget(tower, cands) {
  const d = (c) => dist(tower, c);
  return [...(cands || [])].filter(c => Number.isInteger(c?.q) && (c.life ?? 1) > 0 && d(c) <= TOWER_RANGE)
    .sort((a, b) => d(a) - d(b) || (a.life ?? 0) - (b.life ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] || null;
}
export const isOutpostTemplate = (t) => t?.size === 'outpost' || t?.size === 'hamlet';   // 'hamlet': the catalogs before the rename (2026-11-28)

let cat = null, catHash = '';
const listeners = new Set();
export function setVillageCatalog(j) {
  cat = j && typeof j === 'object' && j.villages ? j : null;
  catHash = cat?.hash || '';
  _cells.clear(); _hexes.clear(); _tpl.clear();
  for (const fn of listeners) { try { fn(); } catch {} }
  return !!cat;
}
export const villageCatalog = () => cat;
// Test-game knobs on a catalog object (node: peer.mjs, ui-server.mjs, join-plan.mjs — each process reads its env; the
// launcher serves the browser the same overridden catalog): GAMEMODELS_TEST_VILLAGE=<template id> → the spawn cell's
// village. The test NPC (GAMEMODELS_TEST_NPC) is spawned by the hero's peer (peer.mjs testNpcTick).
export function testCatalogOverrides(j, env = {}) {
  if (!j || typeof j !== 'object' || !env.GAMEMODELS_TEST_VILLAGE) return j;
  if (!j.villages?.[env.GAMEMODELS_TEST_VILLAGE]) { console.warn(`[gamemodels] GAMEMODELS_TEST_VILLAGE: no village template "${env.GAMEMODELS_TEST_VILLAGE}" in the catalog`); return j; }
  return { ...j, test_spawn_village: env.GAMEMODELS_TEST_VILLAGE };
}
// The catalog file a node process reads: GAMEMODELS_CATALOG_FILE (a test game's own compiled catalog, e.g. with
// draft definitions) before the usual places.
export function gameModelsCatalogTries(defaults, env = {}) { return [...(env.GAMEMODELS_CATALOG_FILE ? [env.GAMEMODELS_CATALOG_FILE] : []), ...defaults]; }
export const villageCatalogReady = () => !!cat;
export const onVillagesChanged = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
// Browser: fetch the catalog once (node calls setVillageCatalog with the file).
export function loadVillageCatalog(url = '/assets/gamemodels/catalog.json') {
  if (cat || typeof fetch !== 'function') return Promise.resolve(cat);
  return fetch(url).then(r => r.ok ? r.json() : null).then(j => { setVillageCatalog(j); return cat; }).catch(() => null);
}

const mix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0; h ^= h >>> 16; return h >>> 0; };
const roll = (seed, salt) => mix(hash32(`${seed}:vil:${salt}`)) / 4294967296;
const dist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const floorDiv = (a, b) => Math.floor(a / b);
// A hex exactly `d` from (0, 0): side u1 ∈ [0,1) of the six, position u2 ∈ [0,1) along it.
const RING_CORNER = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]], RING_STEP = [[0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1], [1, 0]];
function ringPoint(d, u1, u2) {
  const side = Math.floor(u1 * 6) % 6, t = Math.floor(u2 * d);
  return { q: RING_CORNER[side][0] * d + RING_STEP[side][0] * t, r: RING_CORNER[side][1] * d + RING_STEP[side][1] * t };
}

const _cells = new Map();   // `${seed}|cx,cy` → village | null
const _hexes = new Map();   // `${seed}|vid` → Map("q,r" → { building, def })
const _tpl = new Map();     // `${layout}|template id` → its layout-2/3 (half-size) template

// ---- the layout-2 template (2026-11-28) ----
const hexLen = ([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
// The offset (q, r) moved along its own direction to exactly `d` hexes from the centre (cube rounding of the scaled
// vector: its largest component is ±d exactly, so the rounded hex is exactly d out).
function toDist([q, r], d) {
  const n = hexLen([q, r]);
  if (!n || d <= 0) return [0, 0];
  const x = q * d / n, z = r * d / n, y = -x - z;
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz; else if (dy > dz) ry = -rx - rz; else rz = -rx - ry;
  return [rx + 0, rz + 0];
}
const AXIAL_DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
// The first free offset at `want`, else around it (rings 1, 2) no farther than `maxD` from the centre — so no two
// buildings of a halved layout share a hex.
function freeOffset(want, taken, maxD) {
  const key = (a) => `${a[0]},${a[1]}`;
  if (!taken.has(key(want)) && hexLen(want) <= maxD) return want;
  for (let k = 1; k <= 2; k++) for (const [dq, dr] of AXIAL_DIRS) { const c = [want[0] + dq * k, want[1] + dr * k]; if (!taken.has(key(c)) && hexLen(c) <= maxD) return c; }
  return want;
}
// Compass points of a ring of radius R as js/hex.js draws it (north = up): N (R/2, −R), E (R, 0), S (−R/2, R), W (−R, 0).
const COMPASS = [['north', [1, -2]], ['east', [1, 0]], ['south', [-1, 2]], ['west', [-1, 0]]];
const siegeNpcOf = (race, kind) => Object.keys(cat?.npcs || {}).sort().find(k => cat.npcs[k].race === race && cat.npcs[k].role === 'siege' && cat.npcs[k].siege?.kind === kind) || null;
const towerBuildingOf = (race) => Object.keys(cat?.buildings || {}).sort().find(k => cat.buildings[k].race === race && cat.buildings[k].role === 'tower') || null;
// The half-size template: the wall at half its radius (8 → 4), the buildings inside at half their distance, every
// resident at its post (gate guard right outside the gate, wall guards on the ring inside, the people outside just past
// the wall, the others at half distance), wanderers at half the ring; then the defences:
//   village — a tower on each of the north, east, south and west walls (ON the wall ring, the gate's hex excepted —
//             the tower moves one hex along), and behind three of them (never the wall with the gate) a siege engine
//             inside: 2 catapults and a ballista, real villagers (counted in the cap of 20 — 2026-11-29: it no longer
//             grows by 3; the 11-unit roster leaves room), out only at war / under attack (village-life.mjs)
//   outpost — no wall: one tower on its north edge and a ballista next to it inside
// grow: layout 3 (2026-12-07) adds 1 hex to a walled village — the wall ring, the disc, the cleared area, the threat.
function halfTemplate(id, t, grow = 0) {
  const out = { ...t, layout_version: 2 + grow };
  const outpost = isOutpostTemplate(t);
  if (!t.wall?.radius) grow = 0;
  const R1 = t.wall?.radius || 0, R2 = R1 ? Math.round(R1 / 2) + grow : 0;
  const disc = Math.max(1, Math.round((t.radius || 2) / 2)) + grow;
  out.radius = disc;
  out.clear_radius = R2 ? R2 + 1 : Math.round((t.clear_radius ?? t.radius + 3) / 2);
  const inMax = R2 ? R2 - 2 : disc;   // buildings: inside the wall's inner ring (kept for the guards and engines)
  const taken = new Set();
  out.layout = (t.layout || []).map(l => {
    const at = freeOffset(toDist(l.at, Math.ceil(hexLen(l.at) / 2)), taken, inMax);
    taken.add(`${at[0]},${at[1]}`);
    return { ...l, at };
  });
  if (t.wall && R2) out.wall = { ...t.wall, radius: R2, gate: toDist(t.wall.gate, R2) };
  out.residents = (t.residents || []).map(rs => {
    const n = hexLen(rs.at);
    const d = !R2 ? Math.min(disc, Math.ceil(n / 2))
      : rs.post === 'gate' ? R2 + 1 : rs.post === 'wall' ? R2 - 1 : rs.post === 'outside' ? Math.max(R2 + 1, n - R1 + R2) : Math.min(R2 - 1, Math.ceil(n / 2));
    return { ...rs, at: toDist(rs.at, d) };
  });
  // (the wanderers' ring is no longer halved, 2026-12-05: the template's 30–50 hexes hold in every layout)
  if (t.reputation?.threat_radius) out.reputation = { ...t.reputation, threat_radius: Math.round(t.reputation.threat_radius / 2) + grow };
  const towerB = towerBuildingOf(t.race);
  const towers = [], engines = [];
  if (!outpost && out.wall) {
    const gate = out.wall.gate, ring = ringOffsets(R2);
    const gi = ring.findIndex(h => h[0] === gate[0] && h[1] === gate[1]);
    const near = COMPASS.map(([dir, v]) => ({ dir, at: toDist(v, R2) }))
      .map(x => ({ ...x, gd: hexLen([x.at[0] - gate[0], x.at[1] - gate[1]]) }));
    const gateWall = [...near].sort((a, b) => a.gd - b.gd)[0].dir;
    for (const x of near) {
      let at = x.at;
      if (at[0] === gate[0] && at[1] === gate[1]) at = ring[(gi + 1) % ring.length];   // the gate's own hex: one along
      towers.push({ dir: x.dir, at, building: towerB });
      if (x.dir !== gateWall) engines.push({ dir: x.dir, at: toDist(at, R2 - 1) });
    }
    const kinds = ['catapult', 'catapult', 'ballista'];
    engines.slice(0, 3).forEach((e, i) => { const npc = siegeNpcOf(t.race, kinds[i]); if (npc) out.residents.push({ npc, at: e.at, post: 'siege', dir: e.dir }); });
  } else if (outpost) {
    const at = toDist(COMPASS[0][1], disc);
    // 4 towers in every village (user 2026-12-10): the north one as before, then east / south / west on the edge
    const held = new Set([...taken, ...out.residents.map(rs => `${rs.at[0]},${rs.at[1]}`)]);   // never on a building or a resident
    for (const [dir, v] of COMPASS) { let a = dir === 'north' ? at : toDist(v, disc); for (let d = disc + 1; dir !== 'north' && held.has(`${a[0]},${a[1]}`) && d <= disc + 3; d++) a = toDist(v, d); towers.push({ dir, at: a, building: towerB }); }
    const npc = siegeNpcOf(t.race, 'ballista');
    if (npc) out.residents.push({ npc, at: toDist(at, Math.max(1, disc - 1)), post: 'siege', dir: 'north' });
  }
  out.towers = towers.filter(x => x.building);
  out.cap = t.cap || 0;   // 2026-11-29: "the cap of 20, because the lost units are recreated" — engines inside it
  return out;
}
// ---- the layout-4 (native size) template (2026-12-08) ----
// The hexes a building covers, as offsets from its anchor hex (the hex its `at` names): 1 the anchor, 3 the anchor and
// the two hexes above it (a triangle), 7 the anchor and its ring, 19 radius 2. The sprite stands on the footprint.
const DISC = (R) => { const o = []; for (let q = -R; q <= R; q++) for (let r = Math.max(-R, -q - R); r <= Math.min(R, -q + R); r++) o.push([q, r]); return o.sort((a, b) => hexLen(a) - hexLen(b) || a[0] - b[0] || a[1] - b[1]); };
const FOOT = { 1: [[0, 0]], 3: [[0, 0], [0, -1], [1, -1]], 7: DISC(1), 19: DISC(2) };
export const footprintOffsets = (fp) => FOOT[fp] || FOOT[1];
export const footprintOf = (def) => (def?.role === 'tower' ? 1 : FOOT[def?.footprint] ? def.footprint : 1);
const NATIVE_SPREAD = 2, NATIVE_SEARCH = DISC(16);
// Packs the catalog template at native size: the centre building stays on (0, 0), the city-heart relic next to it, then
// the others largest first, each on the free anchor that keeps it closest to the centre (ties: nearest its `at`'s
// direction, then the search order) — never on another
// footprint nor the gate's street (the axis from the centre to the gate), never where its picture's lower part (walls,
// door, base — the lower 55 % of its native sprite_px, standing on the footprint as the renderer draws it) would cover
// another's (2026-12-08: "some buildings are overlapping"; roofs may reach behind one another), and only where every
// building placed so far keeps a free hex next to it that the gate reaches (a flood fill), so each can be walked to. The wall ring R = the farthest footprint hex + 2 (ring R − 1 stays free for
// the wall guards, the patrol and the siege engines), the gate on the same axis at R, towers and engines as in the
// half-size template; residents keep their posts, the others take the free hex nearest their spread-out spot.
// spaced (layout 5 = seed ~v6): a free hex between any two footprints, and residents never start behind a picture
// the guild roles a layout-7 village fills with one more resident each (siege engines, the dragon, the wanderers and
// the ambusher — the 2nd wanderer walked home — keep their own rules)
const GUILD_FILL_ROLES = ['healer', 'diplomat', 'fighter', 'trap_seeker', 'villager', 'quest_giver', 'storyteller', 'smith', 'wizard', 'trader', 'mercenary', 'builder', 'engineer', 'guard'];
function nativeTemplate(id, t, mode = false) {
  const spaced = mode === true || mode === 'spaced', tight = mode === 'tight';
  const out = { ...t, layout_version: tight ? 6 : spaced ? 5 : 4 };
  const outpost = isOutpostTemplate(t), walled = !outpost && !!t.wall?.radius && Array.isArray(t.wall.gate);
  const key = (a) => `${a[0]},${a[1]}`, add = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const gateDir = walled ? t.wall.gate.map(Math.sign) : null;
  const onStreet = (h) => !!gateDir && h[0] * gateDir[1] === h[1] * gateDir[0] && h[0] * gateDir[0] + h[1] * gateDir[1] > 0;
  const occ = new Set();   // footprint hexes
  const fits = (anchor, offs) => offs.every(o => {
    const h = add(anchor, o);
    return !occ.has(key(h)) && !onStreet(h) && (!spaced || AXIAL_DIRS.every(d => { const n = add(h, d); return !occ.has(key(n)) || offs.some(p => key(add(anchor, p)) === key(n)); }));
  });
  const HH = 2 * HEX_SIZE * H_SQUASH, rects = [];
  // the lower part of the picture on screen, a little narrower than the sprite (its edges are shadow and air)
  // With a body box (sprite_body, 2026-12-08: the shadow does not count) the body stands centred on the footprint and
  // its lower 55 % is the rect; the shadow may fall over free hexes and other buildings' shadows.
  const rectOf = (anchor, offs, px, body) => {
    if (!px && !body) return null;
    const P = offs.map(o => hexToPixel(anchor[0] + o[0], anchor[1] + o[1]));
    const cx = (Math.min(...P.map(p => p.x)) + Math.max(...P.map(p => p.x))) / 2, bottom = Math.max(...P.map(p => p.y)) + HH * 0.3;
    if (body) { const w = body[2] - body[0], h = body[3] - body[1]; return { x0: cx - w * 0.46, x1: cx + w * 0.46, y0: bottom - h * 0.55, y1: bottom }; }
    return { x0: cx - px[0] * 0.42, x1: cx + px[0] * 0.42, y0: bottom - px[1] * 0.55, y1: bottom };
  };
  const clearOf = (r) => !r || rects.every(o => r.x1 <= o.x0 || o.x1 <= r.x0 || r.y1 <= o.y0 || o.y1 <= r.y0);
  // the whole picture body on screen (spaced layout): a hex whose unit foot falls inside it, above its base line, is
  // behind the building — the renderer draws the building over a unit there (renderer.js nativeDrawn)
  const pictures = [];
  const pictureOf = (anchor, offs, px, body) => {
    const r = rectOf(anchor, offs, px, body);
    if (!r) return null;
    const h = body ? body[3] - body[1] : px[1];
    return { x0: r.x0, x1: r.x1, y0: r.y1 - h, y1: r.y1 };
  };
  const hiddenAt = (h) => { const p = hexToPixel(h[0], h[1]); return pictures.some(o => p.x > o.x0 && p.x < o.x1 && p.y > o.y0 && p.y < o.y1); };
  const put = (anchor, offs) => { for (const o of offs) occ.add(key(add(anchor, o))); };
  const done = [];   // [anchor, offs] placed
  // every placed building next to a free hex the street reaches, within `lim` of the centre (the wall's inner ring)
  const reachable = (lim) => {
    const start = gateDir ? [gateDir[0] * lim, gateDir[1] * lim] : null;
    const seen = new Set(), st = [];
    if (start) { seen.add(key(start)); st.push(start); }
    else for (const h of ringOffsets(lim)) if (!occ.has(key(h))) { seen.add(key(h)); st.push(h); }
    while (st.length) { const h = st.pop(); for (const d of AXIAL_DIRS) { const n = add(h, d), k = key(n); if (seen.has(k) || occ.has(k) || hexLen(n) > lim) continue; seen.add(k); st.push(n); } }
    return done.every(([a, offs]) => offs.some(o => AXIAL_DIRS.some(d => seen.has(key(add(add(a, o), d))))));
  };
  const entries = (t.layout || []).map((l, i) => ({ l, i, fp: footprintOf(cat?.buildings?.[l.building]), role: cat?.buildings?.[l.building]?.role, px: cat?.buildings?.[l.building]?.sprite_px || null, body: cat?.buildings?.[l.building]?.sprite_body || null }));
  const first = (e) => (hexLen(e.l.at) === 0 ? 0 : e.role === 'city_heart_relic' ? 1 : 2);
  const order = [...entries].sort((a, b) => first(a) - first(b) || b.fp - a.fp || a.i - b.i);
  const placed = new Array(entries.length);
  let reach = 0;
  for (const e of order) {
    const offs = footprintOffsets(e.fp), n = hexLen(e.l.at);
    const far = (c) => Math.max(...offs.map(o => hexLen(add(c, o))));
    const want = n ? toDist(e.l.at, n * NATIVE_SPREAD) : [0, 0];
    let at = [0, 0];   // the centre keeps (0, 0) — the gate's street starts at its edge
    if (n) {
      const cands = NATIVE_SEARCH.filter(c => fits(c, offs) && clearOf(rectOf(c, offs, e.px, e.body))).map((c, i) => ({ c, i, sc: far(c) * 4 + hexLen([c[0] - want[0], c[1] - want[1]]) }))
        .sort((a, b) => a.sc - b.sc || a.i - b.i);
      at = want;
      for (const { c } of cands) {
        put(c, offs); done.push([c, offs]);
        if (reachable(Math.max(reach, far(c)) + 1)) { at = c; break; }
        done.pop(); for (const o of offs) occ.delete(key(add(c, o)));
      }
      if (at === want) { put(at, offs); done.push([at, offs]); }
    } else { put(at, offs); done.push([at, offs]); }
    const rc = rectOf(at, offs, e.px, e.body);
    if (rc) rects.push(rc);
    const pc = spaced || tight ? pictureOf(at, offs, e.px, e.body) : null;
    if (pc) pictures.push(pc);
    for (const o of offs) reach = Math.max(reach, hexLen(add(at, o)));
    placed[e.i] = { ...e.l, at, footprint: e.fp };
  }
  out.layout = placed;
  const R = walled ? (tight ? Math.max(4, reach + 1) : Math.max(5, reach + 2)) : 0, disc = Math.max(2, reach);
  out.radius = disc;
  out.clear_radius = R ? R + 1 : disc + 2;
  if (walled) out.wall = { ...t.wall, radius: R, gate: [gateDir[0] * R, gateDir[1] * R] };
  // residents: the posts at their rings, the others on the free hex nearest their spread-out spot inside the wall
  const taken = new Set(occ), inMax = R ? R - 2 : disc + 1;
  const freeNear = (want) => NATIVE_SEARCH.map(o => add(want, o)).find(h => !taken.has(key(h)) && !(onStreet(h) && !occ.has(key(h))) && hexLen(h) <= inMax && !((spaced || tight) && hiddenAt(h)))
    || ((spaced || tight) && NATIVE_SEARCH.map(o => add(want, o)).find(h => !taken.has(key(h)) && !(onStreet(h) && !occ.has(key(h))) && hexLen(h) <= inMax)) || want;
  const R1 = t.wall?.radius || 0;
  out.residents = (t.residents || []).map(rs => {
    const n = hexLen(rs.at);
    let at;
    if (R && rs.post === 'gate') at = toDist(rs.at, R + 1);
    else if (R && rs.post === 'wall') at = toDist(rs.at, R - 1);
    else if (R && rs.post === 'outside') at = toDist(rs.at, Math.max(R + 1, n - R1 + R));
    else at = freeNear(n ? toDist(rs.at, Math.min(inMax, n * NATIVE_SPREAD)) : [0, 0]);
    taken.add(key(at));
    return { ...rs, at };
  });
  if (tight && !outpost) {   // layout 7: every guild of the race lives here (one resident per missing role, after the catalog's)
    const has = new Set(out.residents.map(rs => cat?.npcs?.[rs.npc]?.role).filter(Boolean));   // by main role: a storyteller who also heals is no Healer
    const skip = new Set([...(t.wanderers?.npcs || []), ...out.residents.map(rs => rs.npc)]);
    const ids = Object.keys(cat?.npcs || {}).sort().filter(k => cat.npcs[k].race === t.race && !skip.has(k));
    let k = 0;
    for (const role of GUILD_FILL_ROLES) {
      if (has.has(role)) continue;
      const npc = ids.find(x => cat.npcs[x].role === role);
      if (!npc) continue;
      const at = freeNear(toDist(AXIAL_DIRS[k++ % 6], Math.max(2, inMax - 1)));
      taken.add(key(at)); has.add(role);
      out.residents.push({ npc, at, guild_fill: 1 });
    }
  }
  if (t.reputation?.threat_radius) out.reputation = { ...t.reputation, threat_radius: (R || disc) + 1 };
  const towerB = towerBuildingOf(t.race);
  const towers = [];
  if (walled) {
    const gate = out.wall.gate, ring = ringOffsets(R);
    const gi = ring.findIndex(h => h[0] === gate[0] && h[1] === gate[1]);
    const cmp = COMPASS.map(([dir, v]) => ({ dir, at: toDist(v, R) })).map(x => ({ ...x, gd: hexLen([x.at[0] - gate[0], x.at[1] - gate[1]]) }));
    const gateWall = [...cmp].sort((a, b) => a.gd - b.gd)[0].dir;
    const engines = [];
    for (const x of cmp) {
      let at = x.at;
      if (at[0] === gate[0] && at[1] === gate[1]) at = ring[(gi + 1) % ring.length];
      towers.push({ dir: x.dir, at, building: towerB });
      if (x.dir !== gateWall) engines.push({ dir: x.dir, at: toDist(at, R - 1) });
    }
    const kinds = ['catapult', 'catapult', 'ballista'];
    engines.slice(0, 3).forEach((e, i) => { const npc = siegeNpcOf(t.race, kinds[i]); if (npc) out.residents.push({ npc, at: e.at, post: 'siege', dir: e.dir }); });
  } else if (outpost) {
    const at = toDist(COMPASS[0][1], disc + 1);
    // 4 towers in every village (user 2026-12-10): north (as before), east, south, west just past the disc
    const held = new Set(out.residents.map(rs => key(rs.at)));   // never on a resident (nor a building: taken)
    for (const [dir, v] of COMPASS) { let a = dir === 'north' ? at : toDist(v, disc + 1); for (let d = disc + 2; dir !== 'north' && (taken.has(key(a)) || held.has(key(a))) && d <= disc + 4; d++) a = toDist(v, d); towers.push({ dir, at: a, building: towerB }); taken.add(key(a)); }
    const npc = siegeNpcOf(t.race, 'ballista');
    if (npc) out.residents.push({ npc, at: freeNear(toDist(at, disc)), post: 'siege', dir: 'north' });
  }
  out.towers = towers.filter(x => x.building);
  out.cap = t.cap || 0;
  return out;
}
// The hexes of the ring of radius R around (0, 0) in walking order (offsets), starting at the south-west corner —
// the order villageWallRing walks.
function ringOffsets(R) {
  const out = [];
  let q = RING_DIRS[4][0] * R, r = RING_DIRS[4][1] * R;
  for (let i = 0; i < 6; i++) for (let j = 0; j < R; j++) { out.push([q, r]); q += RING_DIRS[i][0]; r += RING_DIRS[i][1]; }
  return out;
}
// The template a village of a dimension uses: the catalog's (layout 1), its half-size form (layout 2; 3 = + 1 hex) or
// its native-size form (layout 4).
export function templateOf(templateId, layout = 1) {
  const t = cat?.villages?.[templateId];
  if (!t || !(layout === 2 || layout === 3 || layout === 4 || layout === 5 || layout === 6)) return t || null;
  let h = _tpl.get(`${layout}|${templateId}`);
  if (!h) { h = layout >= 4 ? nativeTemplate(templateId, t, layout === 6 ? 'tight' : layout === 5) : halfTemplate(templateId, t, layout - 2); _tpl.set(`${layout}|${templateId}`, h); }
  return h;
}
export const villageTemplate = (v) => templateOf(v?.template, v?.layout || 1);
// The candidate centre of a cell before the spawn-cell spacing rule.
function rawVillage(seed, cx, cy) {
  if (!cat) return null;
  // full villages only (the pick stays what it was before outposts existed); an outpost replaces one of its race below
  const templates = Object.keys(cat.villages).filter(t => !cat.villages[t].size).sort();
  if (!templates.length) return null;
  const G = villageGeometry(seed), layout = villageLayoutOf(seed);
  let q, r;
  if (cx === 0 && cy === 0) {
    const d = G.oMin + Math.floor(roll(seed, 'od') * (G.oMax - G.oMin + 1));
    ({ q, r } = ringPoint(d, roll(seed, 'oa'), roll(seed, 'ot')));
  } else {
    if (roll(seed, `p:${cx},${cy}`) >= VILLAGE_RATE) return null;
    const span = G.cell - 2 * G.inset;
    q = cx * G.cell + G.inset + Math.floor(roll(seed, `q:${cx},${cy}`) * span);
    r = cy * G.cell + G.inset + Math.floor(roll(seed, `r:${cx},${cy}`) * span);
  }
  let template = templates[Math.floor(roll(seed, `t:${cx},${cy}`) * templates.length)];
  // Smaller villages (user 2026-11-24; "rename the hamlet to outpost" 2026-11-28): OUTPOST_RATE of the cells away
  // from the spawn hold an outpost of the same race — no wall, three buildings, a handful of people (a quest giver, a
  // storyteller, a builder for hire, a trader).
  if ((cx || cy) && roll(seed, `h:${cx},${cy}`) < OUTPOST_RATE) {
    const race0 = cat.villages[template].race;
    const h = Object.keys(cat.villages).sort().find(t => isOutpostTemplate(cat.villages[t]) && cat.villages[t].race === race0);
    if (h) template = h;
  }
  // Test games (GAMEMODELS_TEST_VILLAGE, set into the catalog by testCatalogOverrides): the spawn cell's village is
  // that template — in the catalog, so the browser and every peer pick the same one.
  if (cx === 0 && cy === 0 && cat.test_spawn_village && cat.villages[cat.test_spawn_village]) template = cat.test_spawn_village;
  const v = templateOf(template, layout), race = cat.races[v.race];
  const np = race?.village_names || { prefix: ['New'], suffix: ['town'] };
  const name = np.prefix[Math.floor(roll(seed, `n1:${cx},${cy}`) * np.prefix.length)] + np.suffix[Math.floor(roll(seed, `n2:${cx},${cy}`) * np.suffix.length)];
  return {
    id: `vil:${cx},${cy}`, cell: [cx, cy], q, r, template, race: v.race, race_name: race?.name || v.race, name,
    team: String(v.team || '{name} Village').replace('{name}', name).replace(/ Hamlet$/, ' Outpost'),
    alliance: `village_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${cx}_${cy}`.replace(/-/g, 'm'),
    radius: v.radius, clear_radius: v.clear_radius ?? v.radius + 3, cap: v.cap, reputation: v.reputation,
    wall: wallOf(v.wall, q, r),
    ...(layout >= 2 ? { layout, towers: (v.towers || []).map(tw => ({ q: q + tw.at[0], r: r + tw.at[1], dir: tw.dir, building: tw.building })) } : {}),
  };
}
// The wall ring (user 2026-11-24: "an unpassable wall around the village with one guard in front of its gate"):
// every hex at `radius` from the centre but the gate, a corner hex of that ring (on one of the six axes), so its
// one inner neighbour (`inner`) and the hex straight out (`outer`, the gate guard's post) are axis hexes too.
function wallOf(w, q, r) {
  if (!w || !(w.radius > 0) || !Array.isArray(w.gate)) return null;
  const R = w.radius, dq = w.gate[0] / R, dr = w.gate[1] / R;
  return { radius: R, gate: { q: q + w.gate[0], r: r + w.gate[1] }, inner: { q: q + dq * (R - 1), r: r + dr * (R - 1) }, outer: { q: q + dq * (R + 1), r: r + dr * (R + 1) } };
}
// The village of a cell (or null).
export function villageOfCell(seed, cx, cy) {
  const k = `${seed}|${cx},${cy}`;
  if (_cells.has(k)) return _cells.get(k);
  let v = rawVillage(seed, cx, cy);
  const sp = layoutMark(seed) >= 5 ? 2 : 1;   // layout 5: the spawn village (≤ 32 out) can sit in a neighbouring cell
  if (v && !(cx === 0 && cy === 0) && Math.abs(cx) <= sp && Math.abs(cy) <= sp) {
    const o = rawVillage(seed, 0, 0);
    if (o && dist(o, v) < villageGeometry(seed).apart) v = null;
  }
  if (_cells.size > 4096) _cells.clear();
  _cells.set(k, v);
  return v;
}
// Villages whose centre is within `radius` of (q, r), nearest first.
export function villagesNear(seed, q, r, radius = 150) {
  const out = [], G = villageGeometry(seed);
  const c0 = floorDiv(q - radius, G.cell), c1 = floorDiv(q + radius, G.cell);
  const d0 = floorDiv(r - radius, G.cell), d1 = floorDiv(r + radius, G.cell);
  const seen = new Set();
  const consider = (v) => { if (v && !seen.has(v.id)) { seen.add(v.id); const d = dist(v, { q, r }); if (d <= radius) out.push({ ...v, dist: d }); } };
  for (let cx = c0; cx <= c1; cx++) for (let cy = d0; cy <= d1; cy++) consider(villageOfCell(seed, cx, cy));
  if (dist({ q, r }, { q: 0, r: 0 }) <= radius + G.oMax) consider(villageOfCell(seed, 0, 0));
  return out.sort((a, b) => a.dist - b.dist || (a.id < b.id ? -1 : 1));
}
export const nearestVillage = (seed, q, r, radius = 400) => villagesNear(seed, q, r, radius)[0] || null;
// The village whose cleared disc holds (q, r), or null. Only the hex's own cell and the spawn village can.
export function villageAround(seed, q, r) {
  const G = villageGeometry(seed);
  const cands = [villageOfCell(seed, floorDiv(q, G.cell), floorDiv(r, G.cell))];
  if (Math.abs(q) <= G.oMax + 20 && Math.abs(r) <= G.oMax + 20) cands.push(villageOfCell(seed, 0, 0));
  for (const v of cands) if (v && dist(v, { q, r }) <= v.clear_radius) return v;
  return null;
}
function hexesOf(seed, v) {
  const k = `${seed}|${v.id}`;
  let m = _hexes.get(k);
  if (m) return m;
  m = new Map();
  const t = villageTemplate(v);
  for (const l of t.layout || []) {
    const def = cat.buildings[l.building];
    if (!def) continue;
    // layout 4: the footprint's other hexes are parts of the building (anchor = the hex its sprite and bonus belong to)
    if (l.footprint > 1) for (const o of footprintOffsets(l.footprint)) if (o[0] || o[1]) m.set(`${v.q + l.at[0] + o[0]},${v.r + l.at[1] + o[1]}`, { building: l.building, def, at: l.at, part: true, anchor: { q: v.q + l.at[0], r: v.r + l.at[1] } });
    m.set(`${v.q + l.at[0]},${v.r + l.at[1]}`, { building: l.building, def, at: l.at, ...(l.footprint > 1 ? { footprint: l.footprint } : {}) });
  }
  const w = t.wall;
  if (v.wall && w) {
    const R = v.wall.radius;
    for (let dq = -R; dq <= R; dq++) for (let dr = Math.max(-R, -dq - R); dr <= Math.min(R, -dq + R); dr++) {
      const a = [Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)];
      if (Math.max(...a) !== R || (dq === w.gate[0] && dr === w.gate[1])) continue;
      // sprite by the ring's shape on screen: corners → joint, the two flat sides (|dr| = R) → horizontal, else vertical
      const shape = a.filter(x => x === R).length > 1 ? 'joint' : Math.abs(dr) === R ? 'horizontal' : 'vertical';
      m.set(`${v.q + dq},${v.r + dr}`, { wall: true, path: w.sprites?.[shape] || w.sprites?.joint || '' });
    }
  }
  // Layout-2 towers (2026-11-28): on the wall ring (a wall hex that is a tower — impassable like the wall, broken
  // the same way), or on an outpost's edge (no wall: the tower alone blocks its hex).
  for (const tw of v.towers || []) {
    const def = cat.buildings[tw.building];
    m.set(`${tw.q},${tw.r}`, { wall: true, tower: true, building: tw.building, def, dir: tw.dir, path: def?.sprites?.base || w?.sprites?.joint || '' });
  }
  if (_hexes.size > 256) _hexes.clear();
  _hexes.set(k, m);
  return m;
}
// What the village puts on (q, r): { village, building, def } for a building hex, { village, clear: true } inside
// the cleared disc, null outside every village.
export function villageHexAt(seed, q, r) {
  if (!cat) return null;
  const v = villageAround(seed, q, r);
  if (!v) return null;
  const b = hexesOf(seed, v).get(`${q},${r}`);
  if (b?.tower) return { village: v, wall: true, tower: true, path: b.path, building: b.building, def: b.def, dir: b.dir };
  if (b?.wall) return { village: v, wall: true, path: b.path };
  if (b?.part) return { village: v, building: b.building, def: b.def, at: b.at, part: true, anchor: b.anchor };
  return b ? { village: v, building: b.building, def: b.def, at: b.at, ...(b.footprint ? { footprint: b.footprint } : {}) } : { village: v, clear: true };
}
export const isVillageWallAt = (seed, q, r) => !!villageHexAt(seed, q, r)?.wall;
// The wall ring of a village in walking order (6R hexes, the gate included, flagged), and its sprites — the renderer
// draws the wall as one continuous run along it instead of a sprite per hex.
const RING_DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
export function villageWallRing(v) {
  const w = v?.wall, t = villageTemplate(v)?.wall;
  if (!w || !t) return null;
  const R = w.radius, out = [];
  const towerAt = new Set((v.towers || []).map(tw => `${tw.q},${tw.r}`));   // layout 2: a tower stands in the run
  let q = v.q + RING_DIRS[4][0] * R, r = v.r + RING_DIRS[4][1] * R;
  for (let i = 0; i < 6; i++) for (let j = 0; j < R; j++) {
    out.push({ q, r, corner: j === 0, gate: q === w.gate.q && r === w.gate.r, ...(towerAt.has(`${q},${r}`) ? { tower: true } : {}) });
    q += RING_DIRS[i][0]; r += RING_DIRS[i][1];
  }
  return { hexes: out, sprites: t.sprites || {} };
}
// The wall sprites of a race (its full village's wall — an outpost has none of its own): { joint, horizontal, vertical }
// or null. The renderer dresses an NPC builder's Barricade ring in them (2026-11-27).
export function raceWallSprites(race) {
  if (!cat || !race) return null;
  const t = Object.keys(cat.villages).sort().find(k => cat.villages[k].race === race && cat.villages[k].wall?.sprites?.joint);
  return t ? cat.villages[t].wall.sprites : null;
}
// The team colour of a village id ("vil:cx,cy") — each village its own (user 2026-11-24): a hash-picked hue that is
// never green (your allies) nor red (the monsters), nor the players' light blue; saturated so it reads apart from the
// pastel alliance colours. The renderer tints the village's units, walls and buildings with it (WBC3 player ramp).
const HUE_BANDS = [[22, 68], [205, 330]];   // orange…yellow, blue…violet…magenta
export function villageColour(seed, vid) {
  if (!/^vil:-?\d+,-?\d+$/.test(String(vid || ''))) return null;
  const span = HUE_BANDS.reduce((a, [lo, hi]) => a + hi - lo, 0);
  let x = roll(seed, `col:${vid}`) * span, hue = HUE_BANDS[0][0];
  for (const [lo, hi] of HUE_BANDS) { if (x < hi - lo) { hue = lo + x; break; } x -= hi - lo; }
  return hslHex(hue, 0.72, 0.5);
}
function hslHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return '#' + [f(0), f(8), f(4)].map(v => v.toString(16).padStart(2, '0')).join('');
}
export const ALLY_GREEN = '#6ad99f';   // = renderer ALLIANCE_COLOR.npc_a: a village that counts you an ally wears it
// The impassable wall feature of a wall hex (features.js labyrinthWallAt answers it, so every blocking rule holds).
export function villageWallFeature(seed, q, r, h = villageHexAt(seed, q, r)) {
  if (!h?.wall) return null;
  const w = villageTemplate(h.village)?.wall || {};
  const vil = { id: h.village.id, name: h.village.name, team: h.village.team, race: h.village.race, race_name: h.village.race_name, wall: true };
  // a tower (layout 2): blocks like the wall, shoots at the village's enemies, falls to TOWER_HP hits or a ram
  if (h.tower) return { path: h.path, label: `${h.village.name} ${h.def?.name || 'Tower'}`, kind: 'wall', biome: '', blocking: true, id: `village_wall/${h.village.id}:${q},${r}`,
    desc: `${h.def?.text || 'A tower of the village.'} It shoots a stone at the nearest enemy of ${h.village.team} within ${TOWER_RANGE} hexes once a turn. ${TOWER_HP} HP — Attacks and siege shots wear it down; a ram next to it for 3 actions breaks it.`,
    tower: { hp: TOWER_HP, range: TOWER_RANGE, dir: h.dir }, village: { ...vil, tower: true } };
  return { path: h.path, label: `${h.village.name} ${w.name || 'Wall'}`, kind: 'wall', biome: '', blocking: true, id: `village_wall/${h.village.id}:${q},${r}`,
    desc: w.text || 'The village wall: no way in but the gate.', village: vil };
}
// The feature object features.js featureAt() answers for a village building hex.
export function villageFeatureAt(seed, q, r) {
  const h = villageHexAt(seed, q, r);
  if (!h) return null;
  if (h.clear) return { clear: true, village: h.village };
  if (h.wall) return villageWallFeature(seed, q, r, h);
  const d = h.def, aq = h.part ? h.anchor.q : q, ar = h.part ? h.anchor.r : r;
  // layout 4: a multi-hex building — the anchor carries the sprite and `hexes` (its whole footprint); every other hex
  // of it answers the same building with `part` = the anchor and no sprite (building-bonus.js fortressAt → the anchor's)
  const fp = h.part ? 0 : h.footprint || 1;
  return {
    path: h.part ? '' : d.sprites?.base || '', label: `${h.village.name} ${d.name}`, kind: 'building', biome: '', id: `vbld:${aq},${ar}`,
    desc: d.text || '', theme: 'fortress', bank: { ...d.bank }, blocking: false, ...(!h.part && h.footprint && d.sprite_body ? { body: d.sprite_body } : {}),
    ...(h.part ? { part: { q: aq, r: ar } } : fp > 1 ? { footprint: fp, hexes: footprintOffsets(fp).map(([dq, dr]) => [q + dq, r + dr]) } : {}),
    village: { id: h.village.id, name: h.village.name, team: h.village.team, race: h.village.race, race_name: h.village.race_name, building: h.building, role: d.role, produces: d.produces || null },
  };
}
// The village's residents ({ npc, q, r, name }) and wanderer spots (50–100 hexes out) — deterministic; the
// spawner (peer.mjs) still looks for the nearest walkable free hex.
export function villageResidents(seed, v) {
  const t = villageTemplate(v);
  if (!t) return [];
  return (t.residents || []).map((rs, i) => ({ npc: rs.npc, q: v.q + rs.at[0], r: v.r + rs.at[1], ...(rs.post ? { post: rs.post } : {}), label: `${v.id.replace(/[^a-z0-9]+/gi, '_')}_r${i}`, name: personName(seed, v, `r${i}`, rs.npc, i) }));
}
export function villageWanderers(seed, v) {
  const t = villageTemplate(v);
  if (!t?.wanderers) return [];
  const [lo, hi] = t.wanderers.ring;
  return (t.wanderers.npcs || []).map((npc, i) => {
    const d = lo + Math.floor(roll(seed, `wd:${v.id}:${i}`) * (hi - lo + 1));
    const { q, r } = ringPoint(d, roll(seed, `wa:${v.id}:${i}`), roll(seed, `wt:${v.id}:${i}`));
    return { npc, q: v.q + q, r: v.r + r, label: `${v.id.replace(/[^a-z0-9]+/gi, '_')}_w${i}`, name: personName(seed, v, `w${i}`, npc, (t.residents || []).length + i) };
  });
}
// "Aelindra, Elder of Silverleaf"
// With `idx` the names are dealt from a seeded shuffle of the race's list, so no two villagers share one until the
// list runs out (residents 0.., then the wanderers after them).
export function personName(seed, v, salt, npc, idx) {
  const names = cat?.races?.[v.race]?.person_names || ['Someone'];
  let who;
  if (Number.isInteger(idx)) {
    const deck = names.map((n, i) => [roll(seed, `pn:${v.id}:deck:${i}`), n]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    who = deck[idx % deck.length];
  } else who = names[Math.floor(roll(seed, `pn:${v.id}:${salt}`) * names.length)];
  return `${who}, ${cat?.npcs?.[npc]?.name || 'Villager'} of ${v.name}`;
}
// Compass word for the direction from a to b (flat-top axial → screen), for storytellers.
// As the map shows it (js/hex.js hexToPixel: x = √3·(q + r/2), y = 1.5·r·H_SQUASH, north = up).
export function compass(a, b) {
  const dq = b.q - a.q, dr = b.r - a.r;
  const x = Math.sqrt(3) * (dq + dr / 2), y = 1.5 * 0.72 * dr;
  if (!x && !y) return 'here';
  const deg = (Math.atan2(-y, x) * 180 / Math.PI + 360) % 360;
  return ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'][Math.round(deg / 45) % 8];
}
export const villageCatalogHash = () => catHash;
// 'vil:cx,cy' → that village (or null).
export function villageById(seed, id) {
  const m = /^vil:(-?\d+),(-?\d+)$/.exec(String(id || ''));
  return m ? villageOfCell(seed, Number(m[1]), Number(m[2])) : null;
}
// A hero's reputation with a village, from the world-edit ledger (world-ledger.js ledgerUnits shape:
// [{ peer_id: author, world_edits_json }]): start + every quest the hero completed there (its own `vq:<quest>` edit
// { v, d }) + `building_broken` per building of the village the hero broke (its `bld:q,r` gone edit)
// + `villager_killed` per villager it killed (its `vkill:<label>` edit { v }). Pure: every peer and browser agree.
// A hero's relationship with a village, in percent (user 2026-11-24), from the world-edit ledger:
//   start 65 − |hero goodness − village race goodness| / 2 (2026-11-29 #2, startRelation; heroRace = its WBC3 race)
//   + each raid of the village the hero joined and survived to its success (`vraid:` d, +10, R6)
//   + each quest done (`vq:` d, +5)   − each villager the hero hurt (`vhit:<label>`, once per unit, −5)
//   − each building of the village it broke (`bld:q,r` gone, −5), each wall hex its siege ram broke (`vwall:q,r`, −5)
//   − each time it walked inside the wall below `enter`
//   (`ventry:`, −5); clamped to 0..100. Under `hostile` (40) the village attacks it in its threat area; at `enter`
//   (70) the gate opens; at `ally_all` (90) every villager fights at its side.
export const sameRace = (v, heroRace) => {
  const r = cat?.races?.[v?.race];
  return !!heroRace && !!r && String(heroRace).toLowerCase() === String(r.wbc3_race || r.name || '').toLowerCase();
};
// The starting relationship (user 2026-11-29 #2, replaces 50 + (village − hero) / 2, which replaced start 50 /
// start_same_race 70): 65 − |gap| / 2, gap = the hero's goodness (LIVE: heroAlignment, its race + its deeds) − the
// village race's goodness (raceAlignment), rounded half up, clamped 0..100 — the same goodness 65, a gap of 50 → 40
// (hostile), 100 → 15. The template's reputation.start is no longer read.
export const START_RELATION_TOP = 65;
export const relationGap = (v, heroAlign) => Math.abs((Number.isFinite(heroAlign) ? heroAlign : 50) - raceAlignment(v?.race));
export const startRelation = (v, heroAlign, top = START_RELATION_TOP) =>
  Math.max(0, Math.min(100, Math.round(top - relationGap(v, heroAlign) / 2)));
// An NPC definition holds a role: its own (`role`) or one it absorbed (`roles`, the merged village roster 2026-11-29 —
// e.g. the quest giver that also guards the wall, the trader that is also the diplomat).
export const npcHasRole = (n, role) => !!n && (n.role === role || (Array.isArray(n.roles) && n.roles.includes(role)));
export const npcRolesOf = (n) => n ? [n.role, ...(Array.isArray(n.roles) ? n.roles : [])].filter(Boolean) : [];
// ---- what heroes told a village (user 2026-12-06, npc-mind.mjs) ----
// `vinf:<vid>:<subject>` { v, d, claim, lie, ver } in a hero's edits: what it told village vid (villageRep adds d).
// Two heroes told it opposite claims on one subject → a verifiable one costs the liar its gain + INFORM_CONTRA, an
// unverifiable one costs both their gains. → Map heroId → Δ (≤ 0)
export const INFORM_CONTRA = 5;
export function informAdjust(ledger, vid) {
  const by = new Map();
  for (const u of ledger || []) {
    let edits = []; try { edits = JSON.parse(u?.world_edits_json || '[]'); } catch {}
    for (const e of Array.isArray(edits) ? edits : []) {
      if (typeof e?.id !== 'string' || e.v !== vid || !e.id.startsWith(`vinf:${vid}:`)) continue;
      const subject = e.id.slice(`vinf:${vid}:`.length);
      (by.get(subject) || by.set(subject, []).get(subject)).push({ hero: u.peer_id, e });
    }
  }
  const out = new Map(), add = (h, d) => out.set(h, (out.get(h) || 0) + d);
  for (const list of by.values()) {
    if (new Set(list.map(x => x.hero)).size < 2 || new Set(list.map(x => String(x.e.claim))).size < 2) continue;
    for (const { hero, e } of list) {
      const gain = Math.max(0, Number(e.d) || 0);
      if (e.ver) { if (e.lie) add(hero, -(gain + INFORM_CONTRA)); }
      else add(hero, -gain);
    }
  }
  return out;
}
// The political game (js/politics.js, 2026-12-29) per ledger: the guild Masters and each village's Hearth epoch, kept
// for the ledger array they were made from (villageRep runs per hero per village).
const _polCache = new WeakMap();
function polOf(ledger) {
  if (!ledger || typeof ledger !== 'object') return { masters: new Set(), epoch: new Map() };
  let c = _polCache.get(ledger);
  if (!c) {
    // cheap string tests first: most ledgers hold no word spread (vpol) and no broken building at all
    const raw = (ledger || []).map(u => String(u?.world_edits_json || ''));
    const anyPol = raw.some(s => s.includes('"vpol:')), anyGone = raw.some(s => s.includes('"gone":true'));
    c = { anyPol, anyGone, masters: anyPol ? ledgerMasters(ledger, guildScores, masterOf, Object.keys(GUILDS)) : new Set(), epoch: new Map(), adj: new Map() };
    _polCache.set(ledger, c);
  }
  return c;
}
// A destroyed Hearth (the village centre) restarts the village's relation records (item 10): edits about it older than
// the fall (`at`, else turn × 3) no longer count. → action | -Infinity
export function hearthEpoch(seed, v, ledger) {
  const c = polOf(ledger);
  if (!c.epoch.has(v.id)) c.epoch.set(v.id, !c.anyGone ? -Infinity : relationEpoch(ledger, (q, r) => { const h = villageHexAt(seed, q, r); return h?.village?.id === v.id && h.def?.role === 'centre'; }));
  return c.epoch.get(v.id);
}
const ledgerSince = (ledger, epoch) => ledger.map(u => { let e = []; try { e = JSON.parse(u?.world_edits_json || '[]'); } catch {} return { peer_id: u.peer_id, world_edits_json: JSON.stringify((Array.isArray(e) ? e : []).filter(x => editAt(x) >= epoch)) }; });
const editAt = (e) => Number.isInteger(e?.at) ? e.at : Number.isInteger(e?.turn) ? e.turn * 3 : 0;
export function villageRep(seed, v, heroId, ledger, heroRace = '') {
  const rp = v?.reputation || {};
  let rep = startRelation(v, heroAlignment(ledger, heroId, heroRace));
  const mine = (ledger || []).find(u => u.peer_id === heroId);
  let edits = []; try { edits = JSON.parse(mine?.world_edits_json || '[]'); } catch {}
  const epoch = hearthEpoch(seed, v, ledger);
  for (const e of Array.isArray(edits) ? edits : []) {
    if (!e || typeof e.id !== 'string') continue;
    if (editAt(e) < epoch && (e.v === v.id || e.v2 === v.id || e.gone)) continue;   // before its Hearth fell (item 10)
    if (e.id.startsWith('vq:') && e.v === v.id) rep += Number(e.d) || 0;
    else if (e.id.startsWith('vconvx:') && e.v === v.id) rep += Number(e.d) || -10;   // I demanded they bow, they took it as an attack (2026-12-29)
    else if (e.id.startsWith('vqab:') && e.v === v.id) rep += Number(e.d) || -10;   // I abandoned one of its quests (2026-12-22)
    else if (e.id.startsWith('vgc:') && e.v === v.id) rep += Number(e.d) || 0;   // as its ruler I called its raids on a place (2026-12-23: −20 % a village, −5 % an outpost / den)
    else if (e.id.startsWith('vhit:') && e.v === v.id) rep += rp.villager_attacked ?? -5;
    else if (e.id.startsWith('ventry:') && e.v === v.id) rep += rp.trespass ?? -5;
    else if (e.id.startsWith('vwall:') && e.v === v.id) rep += rp.building_broken ?? -5;   // my siege ram broke a wall hex (2026-11-25)
    else if (e.id.startsWith('vdip:') && (e.v === v.id || e.v2 === v.id)) rep += Number(e.d) || 0;   // I led its diplomat there / theirs here
    else if (e.id.startsWith('vspy:') && e.v === v.id) rep += DIPLOMACY_STEP;   // I led its diplomat to spy (2026-11-25): the client thanks me, the target never knows
    else if (e.id.startsWith('vhome:') && e.v === v.id) rep += Number(e.d) || 0;   // I walked one of its wanderers home
    else if (e.id.startsWith('vraid:') && e.v === v.id) rep += Number(e.d) || 0;
    else if ((e.id.startsWith('vinf:') || e.id.startsWith('vquiz:')) && e.v === v.id) rep += Number(e.d) || 0;   // I told it news / took its quiz (2026-12-06)   // I joined its raid and survived the success (+10, 2026-11-29)
    else if (e.id.startsWith('vtwr:') && e.v === v.id && e.first) rep += rp.building_broken ?? -5;   // I attacked one of its towers (once per tower)
    else if (e.gone) { const m = /^bld:(-?\d+),(-?\d+)$/.exec(e.id); if (m && villageHexAt(seed, Number(m[1]), Number(m[2]))?.village?.id === v.id) rep += rp.building_broken ?? -5; }
  }
  rep += informAdjust(ledger, v.id).get(heroId) || 0;   // caught in a contradiction (2026-12-06)
  { const c = polOf(ledger); if (c.anyPol && !c.adj.has(v.id)) c.adj.set(v.id, politicsAdjust(Number.isFinite(epoch) ? ledgerSince(ledger, epoch) : ledger, v.id, c.masters)); rep += c.adj.get(v.id)?.get(heroId) || 0; }   // lies, promises, slander (2026-12-29)
  return Math.max(0, Math.min(100, rep));
}
// The quests a hero has done in a village (ids), from its own `vq:` edits.
export function questsDone(ledger, heroId) {
  const mine = (ledger || []).find(u => u.peer_id === heroId);
  let edits = []; try { edits = JSON.parse(mine?.world_edits_json || '[]'); } catch {}
  return new Map((Array.isArray(edits) ? edits : []).filter(e => typeof e?.id === 'string' && e.id.startsWith('vq:')).map(e => [e.id.slice(3), e]));
}
// ---- between villages (user 2026-11-25) ----
// Each race has an alignment, in percent of good (race.alignment_pct: High Elves 100 … Undead 0). Two villages start
// at 100 − 2·|difference| (the closer the alignment, the better they get on; same race 100) and each diplomat a hero
// led from one to the other adds +5 (`vdip:<vid a>|<vid b>` in that hero's world edits, the pair sorted — once per
// hero and pair); clamped 0..100. Under WAR_BELOW (40) the two are at war: their people fight when they meet.
export const WAR_BELOW = 40, DIPLOMACY_STEP = 5;
export const raceAlignment = (race) => { const a = Number(cat?.races?.[race]?.alignment_pct); return Number.isFinite(a) ? a : 50; };
export const pairKey = (a, b) => [String(a), String(b)].sort().join('|');
// pair key → Σd of every hero's escort (+5, `vdip:`) and spy mission (−5, `vspy:<pair>#<n>`, the diplomat's sabotage
// paid for — user 2026-11-25) and every raid ally called in by a trader + diplomat (−10, `vally:<vid>:<n>` { v, v2 },
// R7 2026-11-29: the price is the relationship of the two villages), from the ledger shape villageRep reads
export function diplomacyLedger(ledger, seed = null) {
  const out = new Map(), lied = new Set();
  for (const u of ledger || []) {
    let edits = []; try { edits = JSON.parse(u?.world_edits_json || '[]'); } catch {}
    for (const e of Array.isArray(edits) ? edits : []) {
      if (typeof e?.id !== 'string') continue;
      if (/^v(dip|spy|ally|rdip|intel):/.test(e.id) && e.v && e.v2) { const k = pairKey(e.v, e.v2); out.set(k, (out.get(k) || 0) + (Number(e.d) || 0)); }
      else if (e.kind === 'vlie' && e.v && e.v2 && e.id.startsWith('vpol:')) lied.add(e.v);
    }
  }
  if (lied.size) for (const [k, d] of politicsPairs(ledger, [...lied].sort(), pairKey)) out.set(k, (out.get(k) || 0) + d);   // a lie about another village (2026-12-29, item 7)
  if (seed !== null) { const R = realmOf(seed, ledger); if (R.any) out.floor = R.floor; }   // the empire / pacts / vassal outposts (2026-12-29)
  return out;
}
// ---- a hero's alignment (user 2026-11-25: "Each Character should have alignment … attacking a not hostile creature
// will drop your alignment with 5%. Helping NPC may rise your alignment with 5%. NPCs has its village alignment.
// Monsters have no alignment") in percent of good: its race's alignment_pct (the race whose wbc3_race / name is the
// character art's race; 50 for none) + Σ its `valign:<why>:<key>` { d } edits (±ALIGN_STEP), clamped 0..100.
// A wanderer whose village's alignment lies more than ALIGN_HOSTILE_GAP away from a hero's is hostile to that hero.
export const ALIGN_STEP = 5, ALIGN_HOSTILE_GAP = 30;
export const raceOfHero = (heroRace) => Object.keys(cat?.races || {}).find(id => !!heroRace && String(heroRace).toLowerCase() === String(cat.races[id].wbc3_race || cat.races[id].name || '').toLowerCase()) || null;
export function heroAlignment(ledger, heroId, heroRace = '') {
  const race = raceOfHero(heroRace);
  let a = race ? raceAlignment(race) : 50;
  const mine = (ledger || []).find(u => u.peer_id === heroId);
  let edits = []; try { edits = JSON.parse(mine?.world_edits_json || '[]'); } catch {}
  for (const e of Array.isArray(edits) ? edits : []) if (typeof e?.id === 'string' && e.id.startsWith('valign:')) a += Number(e.d) || 0;
  return Math.max(0, Math.min(100, a));
}
export const alignmentWords = (pct) => pct >= 80 ? 'good' : pct >= 60 ? 'decent' : pct >= 40 ? 'neutral' : pct >= 20 ? 'wicked' : 'evil';
export function villageRelation(a, b, dip = new Map()) {
  if (!a || !b) return 100;
  if (a.id === b.id) return 100;
  const base = 100 - 2 * Math.abs(raceAlignment(a.race) - raceAlignment(b.race));
  const floor = typeof dip?.floor === 'function' ? dip.floor(a.id, b.id) : 0;   // the empire, a pact, a vassal outpost (2026-12-29)
  return Math.max(floor, Math.max(0, Math.min(100, Math.round(base + (dip.get(pairKey(a.id, b.id)) || 0)))));
}
export const atWar = (a, b, dip) => !!a && !!b && a.id !== b.id && villageRelation(a, b, dip) < WAR_BELOW;
// The other villages a village knows (found by some hero: `vfound:` edits), nearest first, with the relation.
export function villageRelations(seed, v, ledger) {
  const dip = diplomacyLedger(ledger, seed), seen = new Set();
  for (const u of ledger || []) { let edits = []; try { edits = JSON.parse(u?.world_edits_json || '[]'); } catch {} for (const e of Array.isArray(edits) ? edits : []) if (typeof e?.id === 'string' && e.id.startsWith('vfound:')) seen.add(e.id.slice(7)); }
  const out = [];
  for (const id of seen) { const o = villageById(seed, id); if (o && o.id !== v.id) { const rel = villageRelation(v, o, dip); out.push({ village: o, relation: rel, war: rel < WAR_BELOW, dist: dist(v, o) }); } }
  return out.sort((x, y) => x.dist - y.dist || (x.village.id < y.village.id ? -1 : 1));
}
// Repairs (the village mason, 2026-11-25): `vfix:q,r` { q, r, at } puts a broken village building back — a `bld:q,r`
// gone edit counts only when no repair of that hex is as late. → the Set of 'q,r' still broken.
// `back(k, edit)` (optional): the break `edit` of hex k is undone by time — a fortress respawned (building-bonus.js).
export function brokenHexes(edits, back = null) {
  const gone = new Map(), fixed = new Map();
  for (const e of edits || []) {
    if (typeof e?.id !== 'string') continue;
    let m = /^bld:(-?\d+),(-?\d+)$/.exec(e.id);
    if (m && e.gone) { const k = `${m[1]},${m[2]}`, cur = gone.get(k); if (!cur || (e.at ?? 0) > (cur.at ?? 0)) gone.set(k, e); continue; }
    m = /^vfix:(-?\d+),(-?\d+)/.exec(e.id);
    if (m) { const k = `${m[1]},${m[2]}`; fixed.set(k, Math.max(fixed.get(k) ?? -Infinity, e.at ?? 0)); }
  }
  return new Set([...gone].filter(([k, e]) => !(fixed.get(k) >= (e.at ?? 0)) && !(back && back(k, e))).map(([k]) => k));
}
export const standingOf = (rep, rp) => rep < rp.hostile ? 'hostile' : rep >= rp.ally_all ? 'ally' : rep >= rp.enter ? 'welcome' : 'stranger';
// The village's ruler (user 2026-12-06: "at 90 % the village chooses you as its Major/King/Governor/Ruler …"): a hero
// whose relationship reached `reputation.ruler` writes `vrule:<vid>` { v, race, turn } in its own world edits (once);
// the ruler is the earliest claim (turn, then peer id) whose author still stands at ≥ ruler — one who fell below is
// deposed and the next claimant rules. `race` = the claimant's WBC3 race (its relationship needs it). Pure.
// → { peer_id, turn, race, title } | null
export const rulerTitle = (v) => cat?.races?.[v?.race]?.ruler_title || 'Ruler';
export function rulerClaims(v, ledger) {
  const out = [];
  for (const u of ledger || []) {
    let edits = []; try { edits = JSON.parse(u?.world_edits_json || '[]'); } catch {}
    const e = (Array.isArray(edits) ? edits : []).find(x => x?.id === `vrule:${v.id}`);
    if (e) out.push({ peer_id: u.peer_id, turn: Number.isInteger(e.turn) ? e.turn : 0, race: typeof e.race === 'string' ? e.race : '', ...(e.test ? { test: true } : {}) });
  }
  return out.sort((a, b) => a.turn - b.turn || (a.peer_id < b.peer_id ? -1 : 1));
}
export function villageRuler(seed, v, ledger) {
  const need = v?.reputation?.ruler;
  if (!Number.isFinite(need)) return null;
  for (const c of rulerClaims(v, ledger)) if (c.test || villageRep(seed, v, c.peer_id, ledger, c.race) >= need) return { ...c, title: rulerTitle(v) };   // test: a swarm's TEST_RULER claim
  return null;
}
// ---- the realm (user 2026-12-29, item 9; js/vassals.js): per ledger — the rulers, the vassals (lairs / dens / hives and
// outposts converted by a stat buy), the pacts between rulers, and the relation floor of the empire: villages with the
// same ruler, a pact (alliance / empire / vassalage) or a vassal outpost and its lord village stand at EMPIRE_MIN at
// least (no war, no raids on each other). Nothing to do when no hero ever claimed a throne (no `vrule:` edit).
const _realm = new WeakMap();
const h32s = (s) => hash32(String(s));
export function realmOf(seed, ledger) {
  if (!ledger || typeof ledger !== 'object') return { any: false };
  let R = _realm.get(ledger);
  if (R) return R;
  const any = (ledger || []).some(u => String(u?.world_edits_json || '').includes('"vrule:'));
  if (!any) { R = { any: false, rulerOf: () => null, vassals: [], pacts: [], floor: () => 0, rules: () => [] }; _realm.set(ledger, R); return R; }
  const rulers = new Map();
  const rulerOf = (vid) => { if (!rulers.has(vid)) { const v = villageById(seed, vid); rulers.set(vid, v ? villageRuler(seed, v, ledger)?.peer_id || null : null); } return rulers.get(vid); };
  const relOf = (vid, peer) => { const v = villageById(seed, vid); return v ? villageRep(seed, v, peer, ledger) : 0; };
  R = { any: true, rulerOf };
  _realm.set(ledger, R);   // (before the vassals: villageRep → villageRuler never recurses into the realm, but be safe)
  R.vassals = vassalsNow(ledger, { rulerOf, relOf, hash: h32s });
  R.pacts = pactsNow(ledger, rulerOf);
  R.npcPacts = npcPactsNow(ledger, rulerOf);
  R.floor = (a, b) => {
    if (!a || !b || a === b) return 0;
    const ra = rulerOf(a);
    if (ra && ra === rulerOf(b)) return EMPIRE_MIN;
    if ([...R.pacts, ...R.npcPacts].some(p => (p.a === a && p.b === b) || (p.a === b && p.b === a))) return EMPIRE_MIN;
    if (R.vassals.some(x => x.kind === 'outpost' && x.status === 'vassal' && ((x.v === a && x.target === b) || (x.v === b && x.target === a)))) return EMPIRE_MIN;
    return 0;
  };
  R.rules = (peer) => { const out = []; for (const u of ledger) if (u.peer_id === peer) for (const e of (() => { try { return JSON.parse(u.world_edits_json || '[]'); } catch { return []; } })()) { const m = /^vrule:(vil:-?\d+,-?\d+)$/.exec(String(e?.id || '')); if (m && rulerOf(m[1]) === peer) out.push(m[1]); } return out.sort(); };
  R.vassalOf = (target) => R.vassals.find(x => x.target === target && x.status !== 'free') || null;
  return R;
}
// A pact a ruler signed with a village that has no ruler: its leader (the GateKeeper, an outpost's fighter) signs for it
// — `vpact:<pair>` { v, v2, kind, npc: <leader label> } in the ruler's own edits. It holds while the signer rules v and
// v2 still has no ruler. → [{ a, b, kind, over? }]
function npcPactsNow(ledger, rulerOf) {
  const latest = new Map();
  for (const u of ledger || []) for (const e of (() => { try { return JSON.parse(u?.world_edits_json || '[]'); } catch { return []; } })()) {
    if (typeof e?.id !== 'string' || !e.id.startsWith('vpact:') || !e.v || !e.v2) continue;
    const k = `${u.peer_id}|${e.id}`, cur = latest.get(k);
    if (!cur || (e.at ?? 0) > (cur.e.at ?? 0)) latest.set(k, { by: u.peer_id, e });
  }
  const out = [];
  for (const { by, e } of [...latest.values()].sort((x, y) => (x.e.id < y.e.id ? -1 : 1))) {
    if (!e.npc || !['empire', 'vassalage', 'alliance'].includes(e.kind) || rulerOf(e.v) !== by || rulerOf(e.v2)) continue;
    out.push(e.kind === 'alliance' ? { a: e.v, b: e.v2, kind: 'alliance', npc: e.npc } : { a: e.v, b: e.v2, kind: 'empire', over: e.kind === 'empire' ? e.v : e.v2, npc: e.npc });
  }
  return out;
}

// The life of one tower (tw: a v.towers entry) from the edits on `turn`: { stage, q, r, … } — 'up' (standing at q, r;
// `moved` when rebuilt off its own hex), 'down' (fallen, `back` = the turn it is due), 'due' (fallen, rebuilding may
// start), 'building' (a construction site at q, r until `done`). A mason's `made:` on its own hex after the fall stands it up.
const latestOf = (list, id, ok) => { let b = null; for (const e of list) if (e?.id === id && ok(e) && (!b || (e.at ?? 0) > (b.at ?? 0))) b = e; return b; };
export function towerState(tw, edits, turn = towerClock()) {
  const list = Array.isArray(edits) ? edits : [...(edits || [])];
  const o = `${tw.q},${tw.r}`, T = Number.isInteger(turn) ? turn : null;
  const fallO = latestOf(list, `moved:${o}`, e => e.vacated === true);
  const madeO = latestOf(list, `made:${o}`, e => !e.gone && !!e.made);
  const build = latestOf(list, `twrb:${o}`, e => Number.isInteger(e.q) && Number.isInteger(e.r) && Number.isInteger(e.start));
  const fallen = (f) => { const back = towerBackTurn(f); return { stage: T !== null && T >= back ? 'due' : 'down', q: tw.q, r: tw.r, back, fell: f.at ?? 0 }; };
  if (build && (build.at ?? 0) > (fallO?.at ?? -Infinity) && (build.at ?? 0) > (madeO?.at ?? -Infinity)) {
    const s = `${build.q},${build.r}`, done = build.start + TOWER_BUILD_TURNS;
    const fallS = s === o ? null : latestOf(list, `moved:${s}`, e => e.vacated === true && (e.at ?? 0) > (build.at ?? 0));
    if (fallS) return fallen(fallS);
    return { stage: T !== null && T >= done ? 'up' : 'building', q: build.q, r: build.r, done, moved: s !== o };
  }
  if (fallO && !((madeO?.at ?? -Infinity) >= (fallO.at ?? 0))) return fallen(fallO);
  return { stage: 'up', q: tw.q, r: tw.r };
}
// Where a due tower is rebuilt: its own hex if `isFree(q, r)`, else the first free hex of the rings 1..maxRing around it.
export function towerSite(tw, isFree, maxRing = 3) {
  for (let d = 0; d <= maxRing; d++) for (const [dq, dr] of d ? ringOffsets(d) : [[0, 0]]) if (isFree(tw.q + dq, tw.r + dr)) return { q: tw.q + dq, r: tw.r + dr };
  return null;
}
// The placed-building overlay (features.js placedBuildingsFrom's list) with the rebuilt towers: a construction site
// (blocking, its construction sprite) while 'building', a tower where one was rebuilt off its own hex, and its own hex
// no longer vacated once it stands there again.
export function towerOverlay(seed, placed, edits, turn = towerClock()) {
  if (!cat) return placed;
  const list = Array.isArray(edits) ? edits : [...(edits || [])];
  const keys = [...new Set(list.filter(e => typeof e?.id === 'string' && e.id.startsWith('twrb:') && typeof e.v === 'string').map(e => `${e.v}|${e.id.slice(5)}`))].sort();
  if (!keys.length) return placed;
  const byHex = new Map((placed || []).map(b => [`${b.q},${b.r}`, b]));
  for (const k of keys) {
    const [vid, o] = k.split('|');
    const v = villageById(seed, vid), tw = v?.towers?.find(t => `${t.q},${t.r}` === o);
    if (!tw) continue;
    const st = towerState(tw, list, turn), at = `${st.q},${st.r}`;
    if (st.stage === 'up' && !st.moved) { if (byHex.get(at)?.vacated) byHex.delete(at); continue; }
    if (st.stage !== 'building' && st.stage !== 'up') continue;
    const def = cat.buildings[tw.building], building = st.stage === 'building';
    byHex.set(at, { q: st.q, r: st.r, kind: 'wall', by: 'village', label: `${v.name} ${def?.name || 'Tower'}${building ? ' (being built)' : ''}`,
      path: (building ? def?.sprites?.construction : null) || def?.sprites?.base || '',
      desc: building ? `${v.team} rebuild their ${tw.dir} tower here — it stands on turn ${st.done}.` : `${v.team}'s ${tw.dir} tower, rebuilt beside its old place.` });
  }
  return [...byHex.values()].sort((a, b) => a.q - b.q || a.r - b.r);
}
// The towers of a village now (the heart card's counter, 2026-12-10): [{ q, r, dir, stage, up, hp, back?, done? }].
export function villageTowerStatus(v, edits, turn = towerClock()) {
  const list = [...(edits || [])];
  return (v?.towers || []).map(tw => { const st = towerState(tw, list, turn); return { ...st, dir: tw.dir, up: st.stage === 'up', hp: st.stage === 'up' ? towerHp(list, st.q, st.r) : 0 }; });
}
