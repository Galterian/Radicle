// 2D isometric hex renderer. Flat-top hexes with vertical squash for the iso feel.
import { bodySpots } from './sprite-clean.js';
import { hexToPixel, hexCorners, pixelToHex, HEX_SIZE, H_SQUASH, stepToward, hexDistance } from './hex.js';
import { createUnitAnim, resourcesFor, dirIndexFromVector, loadFrames, loadResources, loadTerrain, terrainTile, terrainMeta, onAssetsChanged, effectStrip, drawEffectFrame, teamSource } from './sprites.js';
import { villageColour, ALLY_GREEN, villageAround, villageWallRing, raceWallSprites, villageLayoutOf } from './villages.js';
import { hash32 } from './map.js';
import { biomeFor, ROUGH, RIDGE_FOOTHILL } from './biome.js';
import { shotPosAt, hexLine } from './siege.js';
import { loadScatter, scatterAt, scatterImage, onScatterChanged } from './scatter.js';

// Speech balloons (AI skirmish): the speaker's name on top, the line word-wrapped to ~180 px (as many lines as it needs —
// never cut with '…', user 2026-12-05; the senders cap a line at a word), the tail
// pointing down at the unit. Friends get a blue rim, foes a red one. Drawn AFTER every unit (a conversation layer on
// top), a newer balloon lifted above an older one it would cover. Plain fillText — the text never reaches the DOM.
const DRAGON_RE = /(^|[:_/])(mon_)?[a-z_]*dragon$/;   // a unit source id that is a dragon (npc_knights_dragon, mon_dragon) — not a dragon knight / rider
const SPEECH_FONT = '12px system-ui, -apple-system, Segoe UI, sans-serif';
const SPEECH_NAME_FONT = 'bold 10px system-ui, -apple-system, Segoe UI, sans-serif';
function layoutSpeech(ctx, text, name) {
  ctx.font = SPEECH_FONT;
  const maxW = 180, lh = 14, pad = 6, nameH = name ? 12 : 0;
  const lines = [];
  let cur = '';
  for (const w of String(text).split(' ')) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width > maxW && cur) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  const textW = Math.max(...lines.map(l => ctx.measureText(l).width));
  ctx.font = SPEECH_NAME_FONT;
  const nameW = name ? ctx.measureText(name).width : 0;
  const w = Math.min(maxW, Math.max(nameW, textW)) + pad * 2;
  return { lines, w, h: nameH + lines.length * lh + pad * 2, lh, pad, nameH };
}
// Phase C trade marks: a small dark pill with a drawn ⇄ icon (two arrows, no font glyph needed) and the text, rising
// and fading over its last 30 %. Colour by outcome: pending gold, done green, card returned orange, cancelled grey.
const TRADE_MARK_COLOUR = { pending: '#ffd36e', done: '#7fe08a', returned: '#ffa66e', cancelled: '#b8b8b8' };
function drawTradeMarks(ctx, labels) {
  for (const l of labels) {
    const col = TRADE_MARK_COLOUR[l.kind] || TRADE_MARK_COLOUR.pending;
    const text = String(l.text || '').replace(/^⇄\s*/, '');
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, l.alpha));
    ctx.font = 'bold 11px ui-sans-serif, system-ui, sans-serif';
    const w = ctx.measureText(text).width, iw = 14, pad = 5, h = 17;
    const x0 = l.x - (w + iw + pad * 3) / 2, y0 = l.y - h / 2;
    ctx.fillStyle = 'rgba(11,13,18,0.82)';
    ctx.strokeStyle = col; ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x0, y0, w + iw + pad * 3, h, 8); else ctx.rect(x0, y0, w + iw + pad * 3, h);
    ctx.fill(); ctx.stroke();
    // the ⇄ icon: an arrow right on top, an arrow left below
    const ix = x0 + pad, iy = l.y;
    ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ix, iy - 3); ctx.lineTo(ix + iw, iy - 3); ctx.lineTo(ix + iw - 3.5, iy - 6);
    ctx.moveTo(ix + iw, iy + 3); ctx.lineTo(ix, iy + 3); ctx.lineTo(ix + 3.5, iy + 6);
    ctx.stroke();
    ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(text, ix + iw + pad, l.y + 0.5);
    ctx.restore();
  }
}
function drawSpeechBalloons(ctx, balloons) {
  const placed = [];
  for (const b of balloons.sort((a, c) => a.startAt - c.startAt)) {   // older first: the newest ends on top
    const L = layoutSpeech(ctx, b.text, b.name);
    const bx = b.x - L.w / 2;
    let by = b.yTip - 8 - L.h;
    for (let guard = 0; guard < 6; guard++) {
      const hit = placed.find(r => bx < r.x + r.w + 4 && bx + L.w + 4 > r.x && by < r.y + r.h + 4 && by + L.h + 4 > r.y);
      if (!hit) break;
      by = hit.y - L.h - 6;
    }
    placed.push({ x: bx, y: by, w: L.w, h: L.h });
    const rr = 7, tx = Math.max(bx + rr + 6, Math.min(bx + L.w - rr - 6, b.x));
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, b.alpha)) * 0.94;
    ctx.beginPath();
    ctx.moveTo(bx + rr, by);
    ctx.arcTo(bx + L.w, by, bx + L.w, by + L.h, rr);
    ctx.arcTo(bx + L.w, by + L.h, bx, by + L.h, rr);
    ctx.lineTo(tx + 5, by + L.h); ctx.lineTo(b.x, b.yTip); ctx.lineTo(tx - 5, by + L.h);
    ctx.arcTo(bx, by + L.h, bx, by, rr);
    ctx.arcTo(bx, by, bx + L.w, by, rr);
    ctx.closePath();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
    ctx.fillStyle = 'rgba(250,247,238,0.96)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = b.foe ? '#c94a4a' : '#4a86c9';
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    if (b.name) {
      ctx.font = SPEECH_NAME_FONT;
      ctx.fillStyle = b.foe ? '#a33434' : '#2f6aa8';
      ctx.fillText(b.name, bx + L.pad, by + L.pad - 1);
    }
    ctx.font = SPEECH_FONT;
    ctx.fillStyle = '#1b1d22';
    L.lines.forEach((l, i) => ctx.fillText(l, bx + L.pad, by + L.pad + L.nameH + i * L.lh));
    ctx.restore();
  }
}
import { loadFeatures, featureAt, featureImage, onFeaturesChanged, isVacantHex, LAB_WALL_PATHS } from './features.js';
import { buildingBonusAt } from './building-bonus.js';
import { loadBigFeatures, bigFeatureAt, bigFeatureImage, onBigFeaturesChanged } from './bigfeature.js';
import { denAt } from './dens.js';
import { fieldsAt, FIELD_RADIUS, LIBRARY_STAT, STAT_LABEL } from './building-fields.js';

const ALLIANCE_COLOR = {
  'player':   '#6ad9ff',
  'npc_a':    '#6ad99f',
  'npc_b':    '#e36666',
  'player_c': '#c79bff',
  'npc_c':    '#b07cff',
  'player_d': '#ffc266',
  'npc_d':    '#f0a040',
};
// Teams (same mapping as peer.mjs sideOf): A = the player, npc_a allies and
// their summons; B = npc_b; C = the third team (player_c / npc_c); D = the fourth (player_d / npc_d).
const sideOf = (a) => (a === 'player' || a === 'npc_a') ? 'A' : a === 'npc_b' ? 'B' : (a === 'player_c' || a === 'npc_c') ? 'C' : (a === 'player_d' || a === 'npc_d') ? 'D' : a;
// HP pip colour per team — filled / spent.
const TEAM_HP = { A: ['#5fe08a', '#16301f'], B: ['#ff6b6b', '#3a1616'], C: ['#b07cff', '#261a3a'], D: ['#ffa83a', '#3a2610'] };
// Shield life points sit on top of life (user ruling 2026-11-12): Overlord armor gold, Illusionist illusion cyan.
const HP_ARMOR = '#ffcc33', HP_ILLUSION = '#7fe8ff';
const DRUID_ORB = 'assets/Sprites/Buildings/Wood Elves/Healing Orb/Healing Orb - base [BPHO].png';
// A damaged building burns (user 2026-12-08): WBC3 flames and smoke puffs over it — strips, frame counts as in
// assets/frames.json. The pack's effect names do not match their pictures (its "Fire flames (torchburning)" is grey puffs,
// "Grey smoke wisps" the word HIC): EZ50 ("Pinkred sparkles") is the burning flame — it flares up, burns, dies down; the
// fire loops its burning frames 3..8 — and EMX0 ("Smokedust puff animation") a grey puff that grows; each puff rises and fades.
const FIRE_FX = { path: 'assets/Sprites/Effects/Effects1/Pinkred sparkles/Pinkred sparkles - idle [EZ50].png', cols: 10, loop: [3, 8], ms: 90 };
const SMOKE_FX = { path: 'assets/Sprites/Effects/Effects1/Smokedust puff animation/Smokedust puff animation - idle [EMX0].png', cols: 8, ms: 160, rise: 1 };
// flames by the damaged share: any damage smokes, 25 % one flame, 50 % two, 75 % three, 90 % four; a broken one smoulders
const flamesFor = (d) => (d >= 0.9 ? 4 : d >= 0.75 ? 3 : d >= 0.5 ? 2 : d >= 0.25 ? 1 : 0);
function drawFx(ctx, fx, i, x, y, scale, now, alpha = 1) {
  const tex = featureImage(fx.path);
  if (!tex) return;
  const fw = (tex.img.naturalWidth || 1) / fx.cols, fh = tex.img.naturalHeight || 1;
  const [a, b] = fx.loop || [0, fx.cols - 1], n = b - a + 1, t = Math.floor(now / fx.ms) + i * 3;
  const f = a + (t % n);
  if (fx.rise) {   // a puff: grows (its frames), drifts up and fades over its life
    const life = ((t % n) + (now % fx.ms) / fx.ms) / n;
    y -= life * fh * scale * 1.6; alpha *= 1 - life * 0.85;
  }
  ctx.globalAlpha = alpha;
  ctx.drawImage(tex.img, f * fw, 0, fw, fh, x - fw * scale / 2, y - fh * scale, fw * scale, fh * scale);
  ctx.globalAlpha = 1;
}
// Fire on a building drawn in the rect (x, y, w, h): `d` = its damaged share, `seedKey` keeps the spots still per building.
// `spots`: bodySpots of the picture (js/sprite-clean.js) — the flames burn on the building itself, never on its shadow.
// `body` [u0, v0, u1, v1] (0..1 of the frame): the building without its shadow (sprite_body) — the flames stand in its
// middle (user 2026-12-09: "the fire is still not over the center of the building"): the central half of its width,
// from a third to three quarters down (a tower's cone roof stays above), on its own opaque pixels there when it has some.
function drawBurning(ctx, seedKey, d, ruined, x, y, w, h, now, spots = null, body = null) {
  const n = ruined ? 0 : flamesFor(d), smokes = ruined ? 2 : d > 0 ? (d >= 0.5 ? 2 : 1) : 0;
  const B = body || [0, 0, 1, 1], bw = (B[2] - B[0]) * w;
  const sc = Math.max(0.9, Math.min(2.2, bw / 150));
  const win = [B[0] + (B[2] - B[0]) * 0.25, B[1] + (B[3] - B[1]) * 0.32, B[0] + (B[2] - B[0]) * 0.75, B[1] + (B[3] - B[1]) * 0.72];
  const inWin = spots?.filter(([u, v]) => u >= win[0] && u <= win[2] && v >= win[1] && v <= win[3]) || [];
  const at = (h32, fu, fv) => inWin.length >= 3 ? inWin[h32 % inWin.length]
    : [win[0] + (win[2] - win[0]) * fu * ((h32 & 0xFFFF) / 65536) + (win[2] - win[0]) * (1 - fu) / 2, win[1] + (win[3] - win[1]) * fv * ((h32 >>> 16) / 65536)];
  for (let i = 0; i < n; i++) {
    const [u, v] = at(hash32(`${seedKey}:fire:${i}`), 1, 1);
    drawFx(ctx, FIRE_FX, i, x + w * u, y + h * v + 12 * sc, sc, now);   // the flame's foot a little into the roof
  }
  for (let i = 0; i < smokes; i++) {
    const [su, sv] = at(hash32(`${seedKey}:smoke:${i}`), 0.6, 0.4);
    const sx = x + w * su, sy = y + h * sv;
    drawFx(ctx, SMOKE_FX, i, sx, sy, sc * 1.3, now, 0.7);
  }
}
const DRUID_OBELISK = 'assets/terrain_scatter/standing_stone_obelisk_on_round_base_fgm0.png';
// Effect-placed Earth / Vitality tile tokens (Fossilization's bonus + shield, user ruling 2026-11-18 "map the tile-token
// permanent to an appropriate building"): a stone guardian statue for Earth (petrified), a Healing Orb for Vitality,
// standing on the hex while the token(s) do. Druid stones keep their own sprites; world features keep theirs.
// Effect tile tokens (Fossilization, Ice Blast, Artifice on a tile …) — one building per element (user 2026-11-23: no
// numbered dice on the map; the values are in the hex card, main.js tokenLines). None shared with WORLD_ITEM_BUILDING.
const TOKEN_BUILDING = {
  elem_earth: 'assets/Sprites/Buildings/Shared/Stone Golem (guardian statue)/Stone Golem (guardian statue) - base [BWGS].png',
  elem_vitality: 'assets/Sprites/Buildings/Wood Elves/Healing Orb/Healing Orb - base [BPHO].png',
  elem_souls: 'assets/Sprites/Buildings/Dark Elves/Tomb/Tomb - base [BPTO].png',
  elem_time: 'assets/Sprites/Buildings/High Elves/Dragonstone/Dragonstone - base [BPDI].png',
  elem_space: 'assets/Sprites/Buildings/Daemons/Portal/Portal - base [BPPO].png',
  elem_air: 'assets/Sprites/Buildings/Minotaurs/Lookout/Lookout - base [BPLO].png',
  elem_water: 'assets/Sprites/Buildings/Ssrathi/Sacred Pool/Sacred Pool - base [BPCP].png',
  elem_fire: 'assets/Sprites/Buildings/Neutral/Infernal Temple/Infernal Temple - base [BTIN].png',
  elem_concentration: 'assets/Sprites/Buildings/Ssrathi/Scrying Pool/Scrying Pool - base [BPYP].png',
  elem_harmony: 'assets/Sprites/Buildings/Fey/Magic Pool/Magic Pool - base [BPMP].png',
};
// World bonus items (map.js featureAt: Grove, Graveyard, Ruins, Crystals, Wells …) as a small building of their element
// instead of a numbered die (user 2026-11-23: "a number over the tile … is ugly"). One sprite per element, none shared
// with the effect / Druid tokens above; the item, element and value stay in the hover / object card.
const WORLD_ITEM_BUILDING = {
  elem_vitality: 'assets/Sprites/Buildings/Wood Elves/White Tree/White Tree - base [BPWT].png',
  elem_souls: 'assets/Sprites/Buildings/Undead/Gravestone/Gravestone - base [BAGR].png',
  elem_time: 'assets/Sprites/Buildings/Minotaurs/Henge/Henge - base [BPHG].png',
  elem_space: 'assets/Sprites/Buildings/Neutral/Black Portal/Black Portal - base [BMBP].png',
  elem_air: 'assets/Sprites/Buildings/Orcs/Totem/Totem - base [BWTP].png',
  elem_water: 'assets/Sprites/Buildings/Wood Elves/Magic Well/Magic Well - base [BPMW].png',
  elem_earth: 'assets/Sprites/Buildings/Neutral/Stone Quarry (size 1)/Stone Quarry (size 1) - base [BRS0].png',
  elem_fire: 'assets/Sprites/Buildings/Plaguelords/Fire Cave/Fire Cave - base [BPFC].png',
  elem_concentration: 'assets/Sprites/Buildings/Neutral/Shrine/Shrine - base [BMSH].png',
  elem_harmony: 'assets/Sprites/Buildings/Fey/Faerie Ring/Faerie Ring - base [BPFR].png',
};
// Skill isolation (2026-11-22): per-skill UI facts { tag, glyph, color, card_glyph?, card_color?, rest_hint?, trance, … }
// keyed by skill id = skills.mjs SKILL_UI, sent by the peer as hello.skill_ui; main.js calls setSkillUi() with it.
let _skillUi = {};
// The sprite a tile token is drawn as (main.js shows it in the hex card): world item, Druid stone or effect token.
export function tokenSpritePath(t) {
  if (!t) return null;
  if (t.world) return WORLD_ITEM_BUILDING[t.elem] || null;
  if (t.druid) return t.elem === 'elem_vitality' ? DRUID_ORB : DRUID_OBELISK;
  return TOKEN_BUILDING[t.elem] || null;
}
export function setSkillUi(map) { _skillUi = map instanceof Map ? Object.fromEntries(map) : (map && typeof map === 'object' ? { ...map } : {}); }
// Threat area: an enemy goes for whoever steps within this many hexes of it.
const THREAT_RADIUS = 2;
// Enemies my planned journey (pathPlan, else the destination) walks into the
// threat area of, where no one else hostile to them stands closer — they would
// come for me. Ties count as a threat (the chaser may still pick me).
function threatenedBy(entities, me, mySide, plan) {
  const out = new Set();
  if (!me || me.life <= 0 || !plan.length) return out;
  const alive = entities.filter(e => e.life > 0 && !e.gone && e.tile && Number.isInteger(e.tile.q));
  for (const foe of alive) {
    if (foe.isSelf || sideOf(foe.alliance) === mySide) continue;
    const dPath = Math.min(...plan.map(h => hexDistance(h, foe.tile)));
    if (dPath > THREAT_RADIUS) continue;
    const rival = alive.some(o => !o.isSelf && o !== foe && sideOf(o.alliance) !== sideOf(foe.alliance) && hexDistance(o.tile, foe.tile) < dPath);
    if (!rival) out.add(foe.peerId);
  }
  return out;
}
// Rule 12 tile tokens: a small die in the element's colour on the hex. Shield
// tokens are drawn hollow (they absorb an effect hit), bonus tokens filled.
const ELEM_COLOR = {
  elem_vitality: '#ff6b6b', elem_souls: '#b48cff', elem_time: '#d9c36a', elem_space: '#8fa3ff',
  elem_air: '#dfe3e8', elem_water: '#6ad9ff', elem_earth: '#c49a6c', elem_fire: '#ff9a3c',
  elem_concentration: '#6ad99f', elem_harmony: '#ffb6e6',
};
const ELEM_LETTER = {
  elem_vitality: 'V', elem_souls: 'S', elem_time: 'T', elem_space: 'Sp', elem_air: 'A',
  elem_water: 'W', elem_earth: 'E', elem_fire: 'F', elem_concentration: 'C', elem_harmony: 'H',
};

// How long an entity's position change takes to animate, in ms. The move is
// committed at end-of-resolution, which is ~1.5-2.3 s after the planning
// window started on the clock belonging to the resolution we're inside; from
// *there* to the next end-of-resolution is one full round (ROUND_SEC) plus
// the handshake. 7500 ms gives us almost the whole round+handshake, so the
// marker glides continuously and only arrives shortly before the next move —
// instead of parking on its destination for 2-3 s during reveal / resolution.
// If a new move lands before the current animation finishes, interpAt blends
// from the current drawn position into the new target without a jump.
const MOVE_DURATION_MS = 7500;
// Any tile change for an entity that we've known about for less than this
// window counts as "cold sync" — just reconnected / just loaded — and the
// marker snaps to the new position instead of sliding. Without this the
// browser would stage a slow 7.5s slide from each entity's initially-reported
// tile to whatever the mesh converges on next, so opening the app mid-game
// looked like "everyone is drifting into position" instead of "here's the
// current state."
const COLD_SYNC_MS = 1500;
// Smooth-step easing — slow in, slow out.
const ease = t => t < 0 ? 0 : t > 1 ? 1 : (t * t * (3 - 2 * t));

// Camera easing per frame toward the player's marker. The marker itself
// slides over MOVE_DURATION_MS, so a light follow keeps the world scrolling
// smoothly instead of pinning the hero dead-centre with a hard lock.
const CAM_FOLLOW = 0.12;
// Zoom bands (user 2026-12-25: "two more levels of zooming in, like a drawn picture of the buildings and terrain type …
// then the tileset at most zoomed in"): below TILE_ZOOM_MIN the sprite tileset gives way to a SKETCH (shaded hexes,
// thin outlines, small building pictures), and farther out to a PAINTED map (flat biome colours, soft edges, building
// glyphs, unit dots). Each band crossfades into the next (BAND_FADE). ZOOM_MIN is the painted band's farthest — zooming
// out past it still opens the Map (zoomPastMin). BAND_ZOOM: a zoom inside each band (the Map's zoom-in lands on painted).
const ZOOM_MIN = 0.06, ZOOM_MAX = 1.6, TILE_ZOOM_MIN = 0.35, SKETCH_LO = 0.15;
const BAND_FADE = { tiles: 0.05, painted: 0.03 };
export const BAND_ZOOM = { painted: 0.09, sketch: 0.22, tiles: 0.6 };
// the painted band's palette: brighter, paint-like biome colours (biome.js BIOME_FILL is the dark tile fallback)
const PAINT_FILL = {
  grass: '#5f8f45', high_grass: '#4f7f3a', grass_coast: '#7a9a55', dirt: '#8a7448', high_dirt: '#76623c', desert: '#d8bd7a',
  desert_cliffs: '#a8834e', snow: '#eef4f6', snow_coast: '#d3dfe4', rock: '#8a8f96', rock_coast: '#9a9ea3', rock_cliffs: '#6a6f76',
  mountains: '#7c7f86', jungle: '#2f6a2a', marsh: '#5f7a48', water: '#3a78a8', lava: '#c2441c', caverns: '#2c2a36',
};
// '#rrggbb' lighter (k > 0) / darker (k < 0) by |k| (0..1)
function shadeHex(hex, k) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return hex || '#333';
  const n = parseInt(m[1], 16), ch = (v) => Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

// A village wall built the WBC3 way (user 2026-11-24: no holes): horizontal pieces along the two flat rows, vertical
// pieces stacked down the slanted sides as a screen staircase (the WBC3 tiles only run left-right or up-down), a joint
// tower at the six corners and either side of the gate. Each piece is cropped to its opaque body (the baked shadow
// left out) and stretched centre to centre, so neighbouring pieces always overlap. Geometry only here
// ({ kind, x | x0..x1, y | y0..y1, key }); images resolve at draw time.
const WALL_S = 0.64;   // sprite px → map px: a horizontal piece's body (≈62 px) spans about half a hex step
// ~v5 maps (village layout ≥ 4, user 2026-12-08 "the same game experience"): walls and watchtowers at native WBC3 size,
// like the buildings and the units — the 0.64 walls looked thin beside the native buildings
const wallScaleOf = (seed) => (villageLayoutOf(seed) >= 4 ? 1 : WALL_S);
const WALL_RANK = { vertical: 0, horizontal: 1, joint: 2, tower: 3 };
function buildVillageWalls(seed, features) {
  const shown = new Set(), firstOf = new Map(), pieces = [], towerPath = new Map();
  for (const it of features) if (it.f.village?.wall) {
    shown.add(`${it.q},${it.r}`);
    if (it.f.tower && it.f.path) towerPath.set(`${it.q},${it.r}`, it.f.path);   // layout 2: a watchtower stands in the run
    if (!firstOf.has(it.f.village.id)) firstOf.set(it.f.village.id, it);
  }
  for (const [vid, it] of firstOf) {
    const v = villageAround(seed, it.q, it.r), ring = villageWallRing(v);
    if (!ring) continue;
    // a wall hex broken by a siege ram (vacated) is a gap like the gate
    const H = ring.hexes.map(h => isVacantHex(h.q, h.r) ? { ...h, gate: true } : h), n = H.length, cy = hexToPixel(v.q, v.r).y;
    const add = (p, key) => pieces.push({ ...p, key, vid, cy, sprites: ring.sprites });
    const seen = (h) => shown.has(`${h.q},${h.r}`);
    for (let i = 0; i < n; i++) {
      const a = H[i], b = H[(i + 1) % n];
      if (a.gate || b.gate || !(seen(a) || seen(b))) continue;
      const A = hexToPixel(a.q, a.r), B = hexToPixel(b.q, b.r);
      if (Math.abs(A.y - B.y) < 1) { add({ kind: 'horizontal', x0: Math.min(A.x, B.x), x1: Math.max(A.x, B.x), y: A.y }, A.y); continue; }
      const [U, L] = A.y < B.y ? [A, B] : [B, A];   // down the upper hex's column, then across the lower hex's row
      add({ kind: 'vertical', x: U.x, y0: U.y, y1: L.y }, L.y);
      add({ kind: 'horizontal', x0: Math.min(U.x, L.x), x1: Math.max(U.x, L.x), y: L.y }, L.y);
    }
    for (let i = 0; i < n; i++) {
      const h = H[i];
      if (h.gate || !seen(h)) continue;
      const P = hexToPixel(h.q, h.r), tp = towerPath.get(`${h.q},${h.r}`);
      if (tp) { add({ kind: 'tower', x: P.x, y: P.y, path: tp }, P.y); continue; }   // a broken tower is vacant → a gap
      if (h.corner || H[(i + 1) % n].gate || H[(i + n - 1) % n].gate) add({ kind: 'joint', x: P.x, y: P.y }, P.y);
    }
  }
  return pieces.sort((a, b) => a.key - b.key || WALL_RANK[a.kind] - WALL_RANK[b.kind]);
}
// An NPC builder's Barricades (made_by npc_builder) and the Creation walls, drawn as a WBC3 wall too (2026-11-27 "a
// proper wall … a consistent wall, a circle around the hamlet"): in the race's wall (a hamlet's = its race's full
// village's) and the village's colour inside a village, the neutral wall outside. Neighbouring Barricades join like
// a village wall — a horizontal piece along a row, a vertical + horizontal staircase on the slants — with a joint
// tower where a run ends or turns.
const NEUTRAL_WALL = { joint: LAB_WALL_PATHS[0], horizontal: LAB_WALL_PATHS[1], vertical: LAB_WALL_PATHS[2] };
function wallLookAt(seed, q, r) {
  const v = villageAround(seed, q, r);
  return { vid: v?.id || null, sprites: (v && raceWallSprites(v.race)) || NEUTRAL_WALL };
}
const HEX_DIRS6 = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];   // d and d + 3 are opposite
function buildBarricadeWalls(seed, features) {
  const at = new Map();
  for (const it of features) if (it.f.made_by === 'npc_builder' && it.f.kind === 'wall') at.set(`${it.q},${it.r}`, it);
  return joinedWalls(seed, at);
}
// Wall pieces for a set of wall hexes ("q,r" → {q, r}): neighbours joined, a joint tower where a run ends or turns.
// Barricades and the obstacles (Creation, a building's wall arc — user 2026-11-28: "holes between the wall images").
function joinedWalls(seed, at) {
  const pieces = [];
  for (const it of at.values()) {
    const look = wallLookAt(seed, it.q, it.r), A = hexToPixel(it.q, it.r);
    const add = (p, key) => pieces.push({ ...p, key, ...look });
    const dirs = [];
    for (let d = 0; d < 6; d++) {
      const b = at.get(`${it.q + HEX_DIRS6[d][0]},${it.r + HEX_DIRS6[d][1]}`);
      if (!b) continue;
      dirs.push(d);
      if (d >= 3) continue;   // each pair once
      const B = hexToPixel(b.q, b.r);
      if (Math.abs(A.y - B.y) < 1) { add({ kind: 'horizontal', x0: Math.min(A.x, B.x), x1: Math.max(A.x, B.x), y: A.y }, A.y); continue; }
      const [U, L] = A.y < B.y ? [A, B] : [B, A];
      add({ kind: 'vertical', x: U.x, y0: U.y, y1: L.y }, L.y);
      add({ kind: 'horizontal', x0: Math.min(U.x, L.x), x1: Math.max(U.x, L.x), y: L.y }, L.y);
    }
    if (!(dirs.length === 2 && dirs[1] - dirs[0] === 3)) add({ kind: 'joint', x: A.x, y: A.y }, A.y);
  }
  return pieces.sort((a, b) => a.key - b.key || WALL_RANK[a.kind] - WALL_RANK[b.kind]);
}
// Some WBC3 building sprites are a row of animation frames (Black Portal 736×112, Shrine 1184×147: 8 frames each) —
// drawn whole they read as a row of 8 buildings (2026-11-24, the "purple domes" along the village wall). The frame
// width: the even split of a wide sheet whose frames come out closest to square.
const _frameW = new WeakMap();
function frameW(img) {
  let f = _frameW.get(img);
  if (f) return f;
  const w = img.naturalWidth || 1, h = img.naturalHeight || 1;
  f = w;
  if (w > 1.8 * h) {
    let best = Infinity;
    for (let n = 2; n <= 16; n++) if (w % n === 0 && Math.abs(Math.log(w / n / h)) < best) { best = Math.abs(Math.log(w / n / h)); f = w / n; }
  }
  _frameW.set(img, f);
  return f;
}
const _wallBody = new WeakMap();
function wallBody(img) {   // the opaque body of a wall sprite (the shadow is alpha ≈ 112)
  let b = _wallBody.get(img);
  if (b) return b;
  const w = img.naturalWidth || 1, h = img.naturalHeight || 1;
  b = { x: 0, y: 0, w, h };
  try {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, w, h).data;
    // the body = the widest run of mostly-opaque columns (the shadow's edge has stray opaque pixels: BWN1, BWG0 at x 0)
    const col = new Array(w).fill(0), row = new Array(h).fill(0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 200) col[x]++;
    const cMin = Math.max(...col) * 0.25;
    let x0 = -1, x1 = -2;
    for (let x = 0, s = -1; x <= w; x++) {
      if (x < w && col[x] >= cMin) { if (s < 0) s = x; continue; }
      if (s >= 0 && x - 1 - s > x1 - x0) { x0 = s; x1 = x - 1; }
      s = -1;
    }
    for (let y = 0; y < h; y++) for (let x = Math.max(0, x0); x <= x1; x++) if (d[(y * w + x) * 4 + 3] > 200) row[y]++;
    const rMin = Math.max(...row) * 0.1;
    const y0 = row.findIndex(n => n >= rMin), y1 = h - 1 - [...row].reverse().findIndex(n => n >= rMin);
    if (x0 >= 0 && x1 >= x0 && y0 >= 0 && y1 >= y0) b = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  } catch { /* tainted canvas: draw the whole sprite */ }
  _wallBody.set(img, b);
  return b;
}
function drawWallPiece(ctx, p, seed, hexH) {
  const S = wallScaleOf(seed);
  if (p.kind === 'tower') {   // the village's watchtower (its building sprite, first frame), a little taller than a building
    const tex = featureImage(p.path);
    if (!tex) return;
    const sx = frameW(tex.img), sy = tex.img.naturalHeight || 1, k = S === 1 ? 1 : Math.min(1.4, Math.max(0.25, hexH * 1.5 / sy));
    ctx.drawImage(teamSource(tex, villageColour(seed, p.vid)), 0, 0, sx, sy, p.x - sx * k / 2, p.y + hexH * 0.2 - sy * k, sx * k, sy * k);
    return;
  }
  const tex = featureImage(p.sprites[p.kind] || p.sprites.joint);
  if (!tex) return;
  const src = teamSource(tex, villageColour(seed, p.vid)), b = wallBody(tex.img);
  const base = hexH * 0.18, dw = b.w * S, dh = b.h * S;   // the wall's foot sits just below the hex centre
  if (p.kind === 'horizontal') {
    const len = p.x1 - p.x0, k = Math.max(1, Math.round(len / dw)), step = len / k;
    for (let i = 0; i < k; i++) ctx.drawImage(src, b.x, b.y, b.w, b.h, p.x0 + i * step - 1, p.y + base - dh, step + 2, dh);
  } else if (p.kind === 'vertical') {
    const len = p.y1 - p.y0, k = Math.max(1, Math.ceil(len / (32 * S * 0.75)));
    for (let i = 0; i <= k; i++) ctx.drawImage(src, b.x, b.y, b.w, b.h, p.x - dw / 2, p.y0 + i * len / k + base - dh, dw, dh);
  } else ctx.drawImage(src, b.x, b.y, b.w, b.h, p.x - dw / 2, p.y + base + 2 - dh, dw, dh);
}

const SHOT_MS = 900, shotSeen = new Map();   // siege shots: "peer@action" → when that action counter was first drawn
// 2026-12-29 (user: "the ammo of the tower is still not moving smoothly through the rounds"): the flight eased in over
// 0.9 s and then stood for the rest of the action — it hopped. Now it eases over the action itself: the time between two
// action counters of that unit, smoothed (shotPeriod), so the stone keeps moving and reaches the next hex as the next
// action comes.
const shotLast = new Map();   // peer → { action, at } — when its action counter last changed
let shotPeriod = 4500;        // ms per action, smoothed over every unit's counter changes
const shotPeriodMs = () => Math.max(SHOT_MS, Math.min(12000, shotPeriod));
// A tower's stone (2026-12-09, peer.mjs towerShotUI): hops from the tower hex by hex to its target, then a burst there.
const TOWER_HOP_MS = 170, TOWER_BURST_MS = 450;
export function createRenderer(canvas, state) {
  const ctx = canvas.getContext('2d');

  // The map is unbounded, so everything is drawn in *world* pixels
  // (hexToPixel) under a camera transform: `cam` is the world point at the
  // canvas centre, `zoom` the scale. tilePx() returns world pixels; toWorld()
  // maps a canvas pixel back. Nothing below needs to know where the camera is.
  const cam = { x: 0, y: 0, set: false, manual: false };
  let zoom = 1;
  let viewW = 0, viewH = 0, dpr = 1;

  // Per-entity motion book-keeping: { fromPx (world), toQ, toR, startAt }.
  // When we spot an entity's tile has changed since last render, we open a new
  // interpolation starting from where it was being drawn (not necessarily its
  // last whole-tile position — so interrupted moves blend smoothly).
  const moves = new Map();  // peerId -> { fromPx, toQ, toR, startAt }

  // Per-entity sprite animator (created lazily once the entity's resources
  // are known) + last drawn position, used to derive the facing direction.
  const anims = new Map();  // peerId -> { anim, sourceId, lastX, lastY, dir, wasDead }
  loadFrames(); loadResources(); loadTerrain(); loadScatter(); loadBigFeatures(); loadFeatures();
  onAssetsChanged(() => render());    // repaint when a sheet / tile / json lands
  // Scatter and feature catalogs arrive asynchronously after the first render.
  // The tile cache keys off (mapVersion, seed) so a plain repaint wouldn't
  // rebuild the scatter/feature draw lists — bump catalogEpoch so the cache
  // notices and rebuilds. PNG loads (not catalog loads) only need a repaint
  // because the lists already contain the item, just waiting on the image.
  let catalogEpoch = 0;
  onScatterChanged(() => { catalogEpoch++; render(); });
  onBigFeaturesChanged(() => { catalogEpoch++; render(); });
  onFeaturesChanged(() => { catalogEpoch++; render(); });

  // Kills the player wants to see land: main.js calls renderer.trigger(peerId,
  // 'attack' | 'cast') when an action resolves so the sprite swings.
  function trigger(peerId, name) { const a = anims.get(peerId); if (a?.anim) a.anim.trigger(name); }

  // Known tiles + fog frontier, rebuilt only when the map version changes.
  // Scatter and feature lists are derived from the same set of known tiles so
  // they stay in lock-step with the terrain pass; both are y-sorted (matching
  // Godot's ScatterLayer / FeatureLayer custom sort) so overlapping sprites
  // stack back-to-front correctly.
  // Building power → roof glyph (js/building-bonus.js).
  const BUILDING_GLYPH = { skill: '✦', stance: '⚔', teleport: '⟲', walls: '▦', mend: '✚', explore: '👁', draw: '📜', learn: '🎓', hurt: '☠', fortress: '🛡' };
  const tileCache = { version: -1, seed: null, epoch: -1, tiles: [], frontier: [], scatter: [], bigfeatures: [], features: [], peaks: [] };
  // Mountains and rocks that rise (user 2026-12-31: "sometimes much bigger Mountains and Rocks with a progression from
  // smaller to bigger, like a real mountain"): on some massifs (a 7-hex cell in ~45 % of them) every mountain / rock hex
  // stands up as a peak whose height follows the ridge noise — foothills small, the slopes growing toward a big summit.
  // Height h ∈ [0, 1]: the ridge above the foothill line, or the elevation above the rough band (Whittaker peaks).
  function peakAt(seed, q, r, type) {
    if (type !== 'mountains' && type !== 'rock' && type !== 'rock_cliffs') return null;
    if (hash32(`${seed}:massif:${Math.floor((q + 7000) / 7)}:${Math.floor((r + 7000) / 7)}`) % 100 >= 45) return null;
    const B = biomeFor(seed);
    const hOf = (qq, rr) => Math.min(1, Math.max(0, (B.sampleSub(qq, rr).ridge - RIDGE_FOOTHILL) / (1 - RIDGE_FOOTHILL), (B.sample(qq, rr).elev - ROUGH) / (1 - ROUGH)));
    const h = hOf(q, r), j = hash32(`${seed}:pk:${q}:${r}`), rock = type !== 'mountains';
    // a range, not a grid: the summit (a local top of h) always, about one hex in three on the slopes, every other rock hex
    const top = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].every(([dq, dr]) => hOf(q + dq, r + dr) <= h);
    if (!top && j % (rock ? 2 : 3) !== 0) return null;
    return { h: rock ? h * 0.7 : Math.max(0.25, h), rock, j };
  }
  function tilesFor(map, version) {
    if (tileCache.version !== version || tileCache.seed !== map.seed || tileCache.epoch !== catalogEpoch) {
      tileCache.version = version;
      tileCache.seed = map.seed;
      tileCache.epoch = catalogEpoch;
      tileCache.tiles = [...map.tiles()].map(t => {
        const terr = map.terrain(t.q, t.r);
        // Deterministic variant per hex so the tiling doesn't shimmer. Not
        // modded here — sprites.terrainTile wraps against the per-biome list
        // length (20 variants per biome today, previously 4).
        const variant = hash32(`${map.seed}:v:${t.q}:${t.r}`) & 0x7fffffff;
        return { q: t.q, r: t.r, ...hexToPixel(t.q, t.r), fill: terr.fill, type: terr.type, variant };
      });
      // Draw order: top rows first so tile edges overlap in iso fashion.
      tileCache.tiles.sort((a, b) => a.y - b.y || a.x - b.x);
      tileCache.frontier = map.frontier().map(t => ({ q: t.q, r: t.r, ...hexToPixel(t.q, t.r) }));
      // Build scatter/feature draw lists once per map version. Both are pure
      // functions of (seed, q, r) so the only time they can change is when
      // more hexes are revealed (which bumps mapVersion).
      tileCache.scatter = [];
      tileCache.bigfeatures = [];
      tileCache.features = [];
      tileCache.peaks = [];
      const anchors = new Set();   // multi-hex buildings already listed (by anchor)
      for (const t of tileCache.tiles) {
        const s = scatterAt(map.seed, t.q, t.r);
        if (s) tileCache.scatter.push({ q: t.q, r: t.r, x: t.x, y: t.y, s });
        const b = bigFeatureAt(map.seed, t.q, t.r);
        if (b) tileCache.bigfeatures.push({ q: t.q, r: t.r, x: t.x, y: t.y, b });
        const pk = peakAt(map.seed, t.q, t.r, t.type);
        if (pk) tileCache.peaks.push({ q: t.q, r: t.r, x: t.x, y: t.y, ...pk });
        const f = featureAt(map.seed, t.q, t.r);
        // a multi-hex building (js/villages.js layout 4) is listed once, at its anchor — as soon as any hex of it is known
        const a = f?.part || (f?.hexes ? { q: t.q, r: t.r } : null);
        if (a) {
          if (anchors.has(`${a.q},${a.r}`)) continue;
          anchors.add(`${a.q},${a.r}`);
          const af = f.part ? featureAt(map.seed, a.q, a.r) : f;
          if (af && !af.part) tileCache.features.push({ q: a.q, r: a.r, ...hexToPixel(a.q, a.r), f: af });
        } else if (f) tileCache.features.push({ q: t.q, r: t.r, x: t.x, y: t.y, f });
      }
      // Native-size villages (seed ~v5, user 2026-12-08 "the same game experience" as WBC3): a village building is drawn
      // at its native WBC3 size (units already are) standing on its footprint — `native` = the footprint's centre,
      // its ground extents and the base line the picture stands on; the list is ordered by that base line.
      if (villageLayoutOf(map.seed) >= 4) {
        const hh = 2 * HEX_SIZE * H_SQUASH;
        for (const it of tileCache.features) {
          if (!it.f.landmark && (!it.f.village || it.f.village.wall)) continue;   // village buildings and ~v5 landmarks (ruins, wrecks)
          const P = (it.f.hexes || [[it.q, it.r]]).map(([q, r]) => hexToPixel(q, r));
          const xs = P.map(p => p.x), ys = P.map(p => p.y);
          const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
          it.native = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: (x1 - x0) / 2 + HEX_SIZE * 0.8, ry: (y1 - y0) / 2 + hh * 0.38, bottom: y1 + hh * 0.3 };
        }
        tileCache.features.sort((a, b) => (a.native?.bottom ?? a.y) - (b.native?.bottom ?? b.y));
      }
      tileCache.walls = buildVillageWalls(map.seed, tileCache.features).concat(buildBarricadeWalls(map.seed, tileCache.features))
        .sort((a, b) => a.key - b.key || WALL_RANK[a.kind] - WALL_RANK[b.kind]);
      // Already y-sorted courtesy of iterating `tileCache.tiles` in draw order.
    }
    return tileCache;
  }

  function layout() {
    viewW = canvas.clientWidth; viewH = canvas.clientHeight;
    dpr = devicePixelRatio || 1;
    canvas.width = viewW * dpr; canvas.height = viewH * dpr;
  }

  function tilePx(q, r) { return hexToPixel(q, r); }
  function toWorld(px, py) { return { x: (px - viewW / 2) / zoom + cam.x, y: (py - viewH / 2) / zoom + cam.y }; }
  function pickHex(px, py, known) { const w = toWorld(px, py); return pixelToHex(w.x, w.y, { x: 0, y: 0 }, known); }
  function applyCamera() {
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * (viewW / 2 - cam.x * zoom), dpr * (viewH / 2 - cam.y * zoom));
  }
  function inView(x, y, margin = HEX_SIZE * 1.5) {
    const hw = viewW / (2 * zoom) + margin, hh = viewH / (2 * zoom) + margin;
    return x > cam.x - hw && x < cam.x + hw && y > cam.y - hh && y < cam.y + hh;
  }

  // Hold the left button and drag to pan. The first few pixels are ignored so
  // an ordinary click never nudges the camera; once a drag has started the
  // camera stops following the hero (`cam.manual`) until recentre() — key C —
  // so you can scout the far side of the map without being yanked back every
  // round. The click event that follows a drag is flagged via wasDrag() so
  // main.js can ignore it.
  const drag = { active: false, moved: false, lastX: 0, lastY: 0 };
  const DRAG_THRESHOLD_PX = 4;
  canvas.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    drag.active = true; drag.moved = false; drag.lastX = ev.clientX; drag.lastY = ev.clientY;
  });
  window.addEventListener('mousemove', (ev) => {
    if (!drag.active) return;
    const dx = ev.clientX - drag.lastX, dy = ev.clientY - drag.lastY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    drag.moved = true; drag.lastX = ev.clientX; drag.lastY = ev.clientY;
    cam.x -= dx / zoom; cam.y -= dy / zoom; cam.manual = true;
    canvas.classList.add('panning');
    render();
  });
  window.addEventListener('mouseup', (ev) => {
    if (ev.button !== 0) return;
    drag.active = false;
    canvas.classList.remove('panning');
  });
  window.addEventListener('blur', () => { drag.active = false; canvas.classList.remove('panning'); });
  function wasDrag() { return drag.moved; }
  // Zooming out past ZOOM_MIN (user 2026-12-23: "zooming the tileset out past its maximum opens the Map"): three wheel
  // notches at the limit within 1.2 s, or a pinch that closes past it by a fifth — state.ui.onZoomPastMin()
  let pastMin = { n: 0, at: 0 };
  function zoomPastMin(n) {
    const now = Date.now();
    pastMin = now - pastMin.at < 1200 ? { n: pastMin.n + n, at: now } : { n, at: now };
    if (pastMin.n >= 3) { pastMin = { n: 0, at: 0 }; try { state.ui?.onZoomPastMin?.(); } catch { /* the UI's */ } }
  }
  function setZoom(z) { zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)); render(); }
  const bandZoom = (name) => BAND_ZOOM[name] ?? BAND_ZOOM.painted;
  function recentre() { cam.manual = false; render(); }
  // Look at a hex (a roster portrait click): the camera stops following my hero until recentre() (key C / ⌖).
  function centreOn(q, r) { const p = hexToPixel(q, r); cam.x = p.x; cam.y = p.y; cam.set = true; cam.manual = true; render(); }

  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const before = toWorld(ev.offsetX, ev.offsetY);
    if (ev.deltaY > 0 && zoom <= ZOOM_MIN + 1e-6) zoomPastMin(1);   // 2026-12-23: past the farthest zoom → the Map
    zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom * (ev.deltaY > 0 ? 0.9 : 1.1)));
    // Keep the hex under the cursor where it is while zooming.
    const after = toWorld(ev.offsetX, ev.offsetY);
    cam.x += before.x - after.x; cam.y += before.y - after.y;
    render();
  }, { passive: false });

  // Phone (html.mobile): one finger drags the map, two fingers pinch-zoom
  // around their midpoint. A finger that moved past the slop marks the gesture
  // as a drag, so the tap that follows is ignored like a mouse pan's.
  const isMobileUI = document.documentElement.classList.contains('mobile');
  if (isMobileUI) {
    const pts = new Map();
    const pinch = { dist: 0, zoom: 1 };
    const TOUCH_SLOP_PX = 10;
    canvas.addEventListener('touchstart', (ev) => {
      for (const t of ev.changedTouches) pts.set(t.identifier, { x: t.clientX, y: t.clientY });
      const list = [...pts.values()];
      if (list.length === 1) { drag.active = true; drag.moved = false; drag.lastX = list[0].x; drag.lastY = list[0].y; }
      if (list.length >= 2) { pinch.dist = Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y) || 1; pinch.zoom = zoom; pinch.past = false; drag.moved = true; }
    }, { passive: true });
    canvas.addEventListener('touchmove', (ev) => {
      ev.preventDefault();
      for (const t of ev.changedTouches) if (pts.has(t.identifier)) pts.set(t.identifier, { x: t.clientX, y: t.clientY });
      const list = [...pts.values()];
      if (list.length >= 2) {
        const rect = canvas.getBoundingClientRect();
        const mx = (list[0].x + list[1].x) / 2 - rect.left, my = (list[0].y + list[1].y) / 2 - rect.top;
        const before = toWorld(mx, my);
        const d = Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y);
        if (pinch.zoom * d / pinch.dist < ZOOM_MIN * 0.8 && !pinch.past) { pinch.past = true; zoomPastMin(3); }
        zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pinch.zoom * d / pinch.dist));
        const after = toWorld(mx, my);
        cam.x += before.x - after.x; cam.y += before.y - after.y; cam.manual = true;
        render();
        return;
      }
      if (!list.length || !drag.active) return;
      const dx = list[0].x - drag.lastX, dy = list[0].y - drag.lastY;
      if (!drag.moved && Math.hypot(dx, dy) < TOUCH_SLOP_PX) return;
      drag.moved = true; drag.lastX = list[0].x; drag.lastY = list[0].y;
      cam.x -= dx / zoom; cam.y -= dy / zoom; cam.manual = true;
      render();
    }, { passive: false });
    const touchEnd = (ev) => {
      for (const t of ev.changedTouches) pts.delete(t.identifier);
      const list = [...pts.values()];
      if (!list.length) drag.active = false;
      else { drag.lastX = list[0].x; drag.lastY = list[0].y; }   // pinch → pan without a jump
    };
    canvas.addEventListener('touchend', touchEnd);
    canvas.addEventListener('touchcancel', touchEnd);
  }

  // ---- the zoom bands' chunk canvases (2026-12-25) ----
  // The known world cut into BAND_CH × BAND_CH world-pixel chunks; each band draws a chunk once into a small offscreen
  // canvas (BAND_RES of world scale) and reuses it while (seed, mapVersion, catalogEpoch) holds. A stale chunk is drawn
  // as it was until its rebuild — at most BAND_BUILDS chunks a frame, the rest on the next frames (never a long frame).
  const BAND_CH = 1024, BAND_M = HEX_SIZE * 3, BAND_RES = { painted: 0.12, sketch: 0.3 }, BAND_KEEP = { painted: 220, sketch: 90 }, BAND_BUILDS = 3;
  const bandCache = { painted: new Map(), sketch: new Map() };
  let bandIndex = { sig: '', chunks: new Map() }, bandRaf = 0;
  function bandChunks() {
    const sig = `${state.map.seed}|${state.mapVersion}|${catalogEpoch}`;
    if (bandIndex.sig === sig) return bandIndex;
    const tc = tilesFor(state.map, state.mapVersion), chunks = new Map();
    const at = (x, y) => {
      const cx = Math.floor(x / BAND_CH), cy = Math.floor(y / BAND_CH), k = `${cx},${cy}`;
      let c = chunks.get(k);
      if (!c) chunks.set(k, c = { cx, cy, tiles: [], feats: [], dens: [] });
      return c;
    };
    for (const t of tc.tiles) { const c = at(t.x, t.y); c.tiles.push(t); if (denAt(state.map.seed, t.q, t.r)) c.dens.push(t); }
    for (const it of tc.features) at(it.x, it.y).feats.push(it);
    bandIndex = { sig, chunks };
    return bandIndex;
  }
  function hexPathOn(g, x, y, k = 1) {
    const cs = hexCorners(x, y);
    g.beginPath();
    cs.forEach((c, i) => { const px = x + (c.x - x) * k, py = y + (c.y - y) * k; if (i === 0) g.moveTo(px, py); else g.lineTo(px, py); });
    g.closePath();
  }
  // a building as a painted glyph: walls a stone hex, a tower a round keep, a landmark a grey blot, the rest a house
  function bandGlyph(g, it, sketch) {
    const f = it.f, x = it.native?.cx ?? it.x, y = it.native?.cy ?? it.y, big = Math.sqrt((f.hexes || [0]).length);
    if (f.kind === 'wall' || f.village?.wall) {
      g.fillStyle = f.village ? '#5a4a36' : '#3c3a38';
      hexPathOn(g, it.x, it.y, f.village ? 0.62 : 0.8); g.fill();
      return;
    }
    if (f.landmark) { g.fillStyle = 'rgba(70,70,76,0.85)'; g.beginPath(); g.ellipse(x, y, HEX_SIZE * 0.7 * big, HEX_SIZE * 0.45 * big, 0, 0, Math.PI * 2); g.fill(); return; }
    const w = HEX_SIZE * 0.9 * big, h = HEX_SIZE * 0.55 * big;
    g.lineWidth = sketch ? 3 : 5; g.strokeStyle = 'rgba(20,16,12,0.75)';
    if (f.tower || f.kind === 'tower') {
      g.fillStyle = '#b9b3a6'; g.beginPath(); g.arc(x, y - h * 0.2, w * 0.38, 0, Math.PI * 2); g.fill(); g.stroke();
      return;
    }
    g.fillStyle = f.village ? '#d9c08a' : '#c8a36a';
    g.fillRect(x - w / 2, y - h * 0.5, w, h); g.strokeRect(x - w / 2, y - h * 0.5, w, h);
    g.fillStyle = f.village ? '#a8442e' : '#8a3b2a';
    g.beginPath(); g.moveTo(x - w * 0.62, y - h * 0.5); g.lineTo(x, y - h * 1.35); g.lineTo(x + w * 0.62, y - h * 0.5); g.closePath(); g.fill(); g.stroke();
  }
  function buildBandChunk(band, ch) {
    const res = BAND_RES[band], size = Math.ceil((BAND_CH + 2 * BAND_M) * res), sketch = band === 'sketch';
    const cv = document.createElement('canvas'); cv.width = size; cv.height = size;
    const g = cv.getContext('2d');
    g.setTransform(res, 0, 0, res, res * (BAND_M - ch.cx * BAND_CH), res * (BAND_M - ch.cy * BAND_CH));
    for (const t of ch.tiles) {
      if (sketch) {
        // light per-hex shading from the hex's deterministic variant (the tile cache's hash)
        g.fillStyle = shadeHex(PAINT_FILL[t.type] || t.fill, ((t.variant % 7) - 3) * 0.035 - 0.12);
        hexPathOn(g, t.x, t.y, 1.02); g.fill();
        g.lineWidth = 2; g.strokeStyle = 'rgba(0,0,0,0.22)'; hexPathOn(g, t.x, t.y, 1); g.stroke();
      } else {
        g.fillStyle = PAINT_FILL[t.type] || t.fill;
        hexPathOn(g, t.x, t.y, 1.14); g.fill();   // a little past the edge: neighbours blend, no outlines
      }
    }
    for (const t of ch.dens) {
      g.fillStyle = 'rgba(22,10,14,0.9)'; g.beginPath(); g.arc(t.x, t.y, HEX_SIZE * 0.55, 0, Math.PI * 2); g.fill();
      g.lineWidth = sketch ? 3 : 6; g.strokeStyle = '#7a2230'; g.stroke();
    }
    for (const it of ch.feats) {
      const wallish = it.f.kind === 'wall' || !!it.f.village?.wall;
      const tex = sketch && it.f.path && !wallish ? featureImage(it.f.path) : null;   // (only an image already loaded)
      if (tex?.img && tex.img.naturalWidth) {
        const big = Math.sqrt((it.f.hexes || [0]).length), w = HEX_SIZE * 1.5 * big, h = w * tex.img.naturalHeight / tex.img.naturalWidth;
        const x = it.native?.cx ?? it.x, y = it.native?.bottom ?? it.y + HEX_SIZE * 0.4;
        g.drawImage(tex.img, x - w / 2, y - h, w, h);
      } else bandGlyph(g, it, sketch);
    }
    return cv;
  }
  // Draw a band over the view (the world transform on) at `alpha`.
  function drawBand(band, alpha) {
    if (alpha <= 0.01) return;
    const { sig, chunks } = bandChunks(), cache = bandCache[band];
    const hw = viewW / (2 * zoom) + BAND_M, hh = viewH / (2 * zoom) + BAND_M;
    const x0 = Math.floor((cam.x - hw) / BAND_CH), x1 = Math.floor((cam.x + hw) / BAND_CH);
    const y0 = Math.floor((cam.y - hh) / BAND_CH), y1 = Math.floor((cam.y + hh) / BAND_CH);
    let built = 0, pending = false;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.imageSmoothingEnabled = true;
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const k = `${cx},${cy}`, ch = chunks.get(k);
      if (!ch) continue;
      let e = cache.get(k);
      if (!e || e.sig !== sig) {
        if (built < BAND_BUILDS) { e = { sig, cv: buildBandChunk(band, ch) }; cache.delete(k); cache.set(k, e); built++; }
        else pending = true;
      }
      if (e) ctx.drawImage(e.cv, cx * BAND_CH - BAND_M, cy * BAND_CH - BAND_M, BAND_CH + 2 * BAND_M, BAND_CH + 2 * BAND_M);
    }
    ctx.restore();
    while (cache.size > BAND_KEEP[band]) cache.delete(cache.keys().next().value);   // the oldest built first
    if (pending && !bandRaf) bandRaf = requestAnimationFrame(() => { bandRaf = 0; render(); });
  }
  // Units in a band: a dot each in its colour (my hero gold-rimmed), constant on screen; foes out of sight stay hidden.
  // Empire borders (user 2026-12-30, zoomed-out map): each ruler's realm (main.js updateEmpires) as one soft blob in its
  // colour — the union of discs round its villages / vassal outposts / yards — with a thin rim; under the units.
  let _empCanvas = null;
  function drawEmpires(fillA = 0.13, rimA = 0.55) {
    const emp = state.ui?.empires || [];
    if (!emp.length) return;
    const unit = hexToPixel(1, 0).x - hexToPixel(0, 0).x;   // one hex step in world px
    _empCanvas ||= document.createElement('canvas');
    if (_empCanvas.width !== canvas.width || _empCanvas.height !== canvas.height) { _empCanvas.width = canvas.width; _empCanvas.height = canvas.height; }
    const oc = _empCanvas.getContext('2d');
    for (const e of emp) {
      if (!e.members?.length) continue;
      const col = `hsl(${e.hue}, 70%, 55%)`;
      const discs = (k) => { oc.beginPath(); for (const m of e.members) { const P = hexToPixel(m.q, m.r), rx = m.rad * unit * k; oc.moveTo(P.x + rx, P.y); oc.ellipse(P.x, P.y, rx, rx * H_SQUASH, 0, 0, Math.PI * 2); } oc.fill(); };
      oc.setTransform(1, 0, 0, 1, 0, 0); oc.clearRect(0, 0, _empCanvas.width, _empCanvas.height); oc.setTransform(ctx.getTransform());
      oc.globalCompositeOperation = 'source-over'; oc.fillStyle = col; discs(1);   // the union drawn once: no stacked alpha
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = fillA; ctx.drawImage(_empCanvas, 0, 0); ctx.restore();
      oc.globalCompositeOperation = 'source-over'; oc.fillStyle = `hsl(${e.hue}, 75%, 78%)`; discs(1);   // the rim in a light tint of it
      oc.globalCompositeOperation = 'destination-out'; discs(Math.max(0.5, 1 - 2.5 / (unit * zoom * Math.min(...e.members.map(m => m.rad)))));   // the rim: minus a smaller union
      oc.globalCompositeOperation = 'source-over';
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = rimA; ctx.drawImage(_empCanvas, 0, 0); ctx.restore();
      drawEmpirePin(e, hexToPixel(e.members[0].q, e.members[0].r));
    }
  }
  // Bigger mountains and rocks from our own art (user 2026-12-31: "use the terrain we already have in our resources, just
  // make the objects bigger"): a mountain hex's own WBC3 mountain tile drawn again over it, 1× on the foothills up to
  // ~2.6× at the summit, its hex frame faded out (a soft round mask) so it melts into the hexes around; a rock hex gets a
  // WBC3 boulder cluster, a few stones on the low ground to a crag up high (snow-covered on snow-rock).
  const PEAK_ROCKS = ['assets/terrain_bigfeatures/grey_boulder_cluster_fgm6.png', 'assets/terrain_bigfeatures/boulder_cluster_large_frd5.png'];
  const _peakMasks = new Map();   // tile path → the tile with its frame faded out
  function maskedTile(img, key) {
    let m = _peakMasks.get(key);
    if (m) return m;
    const w = img.naturalWidth, h = img.naturalHeight, c = document.createElement('canvas'); c.width = w; c.height = h;
    const o = c.getContext('2d');
    o.drawImage(img, 0, 0);
    o.globalCompositeOperation = 'destination-in';
    o.translate(w / 2, h / 2); o.scale(1, h / w);
    const g = o.createRadialGradient(0, 0, w * 0.18, 0, 0, w * 0.46);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    o.fillStyle = g; o.fillRect(-w / 2, -w / 2, w, w);
    _peakMasks.set(key, c);
    return c;
  }
  function drawPeaks(list, hexW, hexH) {
    if (!list.length) return;
    const tm = terrainMeta(), tileScale = ((2 * HEX_SIZE) / (tm?.tile_w || tm?.size || 320)) * 1.10;
    for (const p of list) {
      if (!inView(p.x, p.y, HEX_SIZE * 4)) continue;
      const jx = ((p.j & 0xFF) / 255 - 0.5) * hexW * 0.12;
      if (p.rock) {
        const tex = bigFeatureImage(p.snow ? 'assets/terrain_bigfeatures/snow_covered_rock_pile_frp0.png' : PEAK_ROCKS[p.j % PEAK_ROCKS.length]);
        if (!tex) continue;
        const sx = tex.img.naturalWidth || 1, sy = tex.img.naturalHeight || 1, sc = (hexW * (1.0 + 1.8 * p.h)) / sx;
        ctx.drawImage(tex.img, p.x - sx * sc / 2 + jx, p.y - sy * sc + hexH * 0.35, sx * sc, sy * sc);
        continue;
      }
      const t = terrainTile('mountains', p.j);
      if (!t?.img?.complete || !t.img.naturalWidth) continue;
      const k = tileScale * (1.0 + 1.6 * p.h), dw = t.img.naturalWidth * k, dh = t.img.naturalHeight * k;
      // the bigger it is, the more it rises above its hex (its foot stays on the hex)
      ctx.drawImage(maskedTile(t.img, t.img.src), p.x - dw / 2 + jx, p.y - dh / 2 - (dh - hexH) * 0.3, dw, dh);
    }
  }
  // The ruler's pin (user 2026-12-31, strategy-map style): its portrait in a round frame of the team colour on a pointer
  // over the capital, the capital's name below — a fixed size on screen whatever the zoom.
  const _pinImgs = new Map();
  function pinImage(url) {
    if (!url) return null;
    let t = _pinImgs.get(url);
    if (!t) { t = { img: new Image(), ready: false }; _pinImgs.set(url, t); t.img.onload = () => { t.ready = true; render(); }; t.img.onerror = () => console.warn('[renderer] portrait pin failed to load:', url); t.img.src = url; }
    return t.ready ? t.img : null;
  }
  function drawEmpirePin(e, P) {
    const s = 1 / zoom, R = 17 * s, tip = P.y - 6 * s, cy = tip - 9 * s - R, col = `hsl(${e.hue}, 70%, 60%)`;
    ctx.save();
    ctx.shadowColor = col; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.moveTo(P.x, tip); ctx.lineTo(P.x - 6 * s, cy + R * 0.8); ctx.lineTo(P.x + 6 * s, cy + R * 0.8); ctx.closePath(); ctx.fillStyle = col; ctx.fill();
    ctx.beginPath(); ctx.arc(P.x, cy, R + 2 * s, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
    ctx.shadowBlur = 0;
    const img = pinImage(e.portrait);
    ctx.save(); ctx.beginPath(); ctx.arc(P.x, cy, R, 0, Math.PI * 2); ctx.clip();
    if (img) { const k = Math.max((2 * R) / img.naturalWidth, (2 * R) / img.naturalHeight); ctx.drawImage(img, P.x - img.naturalWidth * k / 2, cy - R, img.naturalWidth * k, img.naturalHeight * k); }
    else { ctx.fillStyle = '#1b2330'; ctx.fill(); ctx.font = `${16 * s}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('👑', P.x, cy); }
    ctx.restore();
    const label = String(e.capital || e.name).toUpperCase();
    ctx.font = `bold ${11 * s}px Georgia, serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.lineWidth = 3 * s; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.strokeText(label, P.x, P.y + 2 * s);
    ctx.fillStyle = '#f3ead8'; ctx.fillText(label, P.x, P.y + 2 * s);
    ctx.restore();
  }
  // Library domes (user 2026-12-30): a shining dome over each library's energy field in the colour of the stat it takes
  // 20+ of, labelled "<Stat> 20+" — over the hex tint, under the units.
  const DOME_RGB = { vitality: '106,217,159', world: '106,156,227', matter: '227,102,102', will: '208,138,224' };
  function drawLibraryDomes(tiles) {
    const seen = new Map();
    for (const t of tiles) {
      if (!inView(t.x, t.y)) continue;
      for (const f of fieldsAt(state.map.seed, t.q, t.r)) if (!seen.has(f.id)) seen.set(f.id, f);
    }
    if (!seen.size) return;
    const unit = hexToPixel(1, 0).x - hexToPixel(0, 0).x, R = (FIELD_RADIUS + 0.5) * unit;
    // Keep / Fortress and skill-building fields (user 2026-12-31): a ring on the ground over the field, "Attack mandatory" /
    // "Move mandatory" — a little less transparent than the hex tint alone
    for (const f of seen.values()) {
      if (f.kind !== 'fortress' && f.kind !== 'shrine') continue;
      const P = hexToPixel(f.q, f.r), rgb = f.kind === 'fortress' ? '255,90,70' : '255,215,90', ry = R * H_SQUASH;
      ctx.save();
      ctx.beginPath(); ctx.ellipse(P.x, P.y, R, ry, 0, 0, Math.PI * 2);
      const g = ctx.createRadialGradient(P.x, P.y, R * 0.2, P.x, P.y, R);
      g.addColorStop(0, `rgba(${rgb},0.12)`); g.addColorStop(1, `rgba(${rgb},0.3)`);
      ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = 2.5 / zoom; ctx.strokeStyle = `rgba(${rgb},0.85)`; ctx.setLineDash([10 / zoom, 6 / zoom]); ctx.stroke(); ctx.setLineDash([]);
      const label = f.kind === 'fortress' ? '⚔ Attack mandatory' : '👣 Move mandatory', ly = P.y - ry - 4 / zoom;
      ctx.font = `bold ${13 / Math.max(zoom, 0.6)}px system-ui, sans-serif`; ctx.textAlign = 'center';
      ctx.lineWidth = 3 / zoom; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.strokeText(label, P.x, ly);
      ctx.fillStyle = `rgb(${rgb})`; ctx.fillText(label, P.x, ly);
      ctx.restore();
    }
    for (const f of seen.values()) {
      if (f.kind !== 'library') continue;
      const P = hexToPixel(f.q, f.r), rgb = DOME_RGB[f.stat] || '150,110,255', ry = R * H_SQUASH, top = P.y - ry - R * 0.55;
      ctx.save();
      ctx.beginPath(); ctx.moveTo(P.x - R, P.y);   // the dome: a cap rising over the field's ellipse
      ctx.bezierCurveTo(P.x - R, top - R * 0.15, P.x + R, top - R * 0.15, P.x + R, P.y);
      ctx.ellipse(P.x, P.y, R, ry, 0, 0, Math.PI); ctx.closePath();
      let g = ctx.createLinearGradient(P.x, top, P.x, P.y + ry);
      g.addColorStop(0, `rgba(${rgb},0.34)`); g.addColorStop(0.55, `rgba(${rgb},0.12)`); g.addColorStop(1, `rgba(${rgb},0.24)`);
      ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = 1.5 / zoom; ctx.strokeStyle = `rgba(${rgb},0.8)`; ctx.stroke();
      g = ctx.createRadialGradient(P.x - R * 0.35, top + R * 0.25, 1, P.x - R * 0.35, top + R * 0.25, R * 0.5);   // the shine
      g.addColorStop(0, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fill();
      const label = `${STAT_LABEL[f.stat] || 'A stat'} ${LIBRARY_STAT}+`, apex = P.y + 0.75 * (top - R * 0.15 - P.y);   // its need, just over the dome
      ctx.font = `bold ${14 / Math.max(zoom, 0.6)}px system-ui, sans-serif`; ctx.textAlign = 'center';
      ctx.lineWidth = 3 / zoom; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.strokeText(label, P.x, apex - 4 / zoom);
      ctx.fillStyle = `rgb(${rgb})`; ctx.fillText(label, P.x, apex - 4 / zoom);
      ctx.restore();
    }
  }
  function drawBandUnits(positions, sightSet, alpha = 1) {
    if (alpha <= 0.01) return;
    const mySide = sideOf(state.entities.find(x => x.isSelf)?.alliance || 'player');
    const r0 = 4.5 / zoom;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    for (const e of state.entities) {
      const mine = e.isSelf, ownedByMe = e.owner_peer_id && state.myPeerId && e.owner_peer_id === state.myPeerId;
      if (sightSet && !mine && !ownedByMe && sideOf(e.alliance) !== mySide && Number.isInteger(e.tile_q) && !sightSet.has(`${e.tile_q},${e.tile_r}`)) continue;
      const p = positions.get(e.peerId);
      if (!p) continue;
      const color = e.life <= 0 ? '#777' : e.villageId ? ((e.follower && e.ownedByMe) || state.ui?.villageAllies?.has(e.villageId) ? ALLY_GREEN : villageColour(state.map.seed, e.villageId) || '#ccc') : ALLIANCE_COLOR[e.alliance] || '#ccc';
      ctx.beginPath(); ctx.arc(p.x, p.y, mine ? r0 * 1.5 : r0, 0, Math.PI * 2);
      ctx.fillStyle = color; ctx.fill();
      ctx.lineWidth = (mine ? 2.5 : 1.2) / zoom; ctx.strokeStyle = mine ? '#ffe66e' : 'rgba(0,0,0,0.8)'; ctx.stroke();
    }
    ctx.restore();
  }

  function interpAt(mv, now) {
    const t = Math.min(1, (now - mv.startAt) / MOVE_DURATION_MS);
    const k = ease(t);
    const to = tilePx(mv.toQ, mv.toR);
    return { x: mv.fromPx.x + (to.x - mv.fromPx.x) * k, y: mv.fromPx.y + (to.y - mv.fromPx.y) * k };
  }

  // Keep repainting while any entity is still sliding — otherwise animation
  // only ticks when `render()` is called externally and the piece would jump.
  let rafId = 0;
  function scheduleIfAnimating() {
    const now = performance.now();
    const stillMoving = [...moves.values()].some(m => now - m.startAt < MOVE_DURATION_MS);
    const stillFloating = (state.ui.floatingDmgs || []).some(f => now - f.startAt < f.duration);
    const stillIcons = (state.ui.floatingIcons || []).some(f => now - f.startAt < f.duration);
    const stillBadges = Object.values(state.ui.revealBadges || {}).some(b => now - b.startAt < b.duration);
    const stillToasts = (state.ui.effectToasts || []).some(f => now - f.startAt < f.duration);
    const stillSpeech = Object.values(state.ui.speech || {}).some(b => now - b.startAt < b.duration);
    const stillBursts = (state.ui.castBursts || []).some(f => now - f.startAt < f.duration);
    const stillTrade = Object.values(state.ui.tradeMarks || {}).some(b => now - b.startAt < b.duration);
    // ammunition in flight: a siege stone easing into its next action's stretch, a tower stone hopping (2026-12-09: the
    // siege stone only moved when something else repainted — it jumped, nobody saw it fly)
    const stillShots = [...shotSeen.values()].some(t0 => now - t0 < shotPeriodMs())
      || (state.ui.towerShots || []).some(s => now - s.startAt < s.n * TOWER_HOP_MS + TOWER_BURST_MS);
    if ((stillMoving || stillFloating || stillIcons || stillBadges || stillToasts || stillSpeech || stillBursts || stillTrade || stillShots) && !rafId) {
      rafId = requestAnimationFrame(() => { rafId = 0; render(); scheduleIfAnimating(); });
    }
  }

  // Per-action icon + color for the revealer's floating marker. The emoji
  // characters are drawn as text; the color only affects a stroked halo
  // behind it (emoji glyphs are rendered by the system font with their own
  // colors, so we can't recolor the ⚔️ itself, but a tinted outline reads
  // clearly against the dark map).
  const ACTION_ICON = {
    A:  { glyph: '⚔️', color: '#ff6b6b' },  // Attack (red)
    B:  { glyph: '🛡',  color: '#6ad99f' },  // Block (green)
    M:  { glyph: '🤺', color: '#6ad9ff' },  // Move (blue)
    P:  { glyph: '👁',  color: '#dfe3e8' },  // Posture (dark white)
    EP: { glyph: '🧘', color: '#ffe66e' },  // Empty Posture (yellow)
    EM: { glyph: '🏃', color: '#ffe66e' },  // Empty Move (yellow)
    BT: { glyph: '🌀', color: '#ffb66e' },  // Battle Trance (two actions)
    // Standoff arrow — not an action, but used by the no-damage-in-contact
    // path to float a ➙ between each pair of adjacent enemies who clinched
    // without scoring.
    STANDOFF: { glyph: '➙', color: '#ffe66e' },
  };
  // Skill glyphs float in a row next to the action icon they rode on and
  // vanish with it. One picture per skill, closest Unicode match to its text.
  // Skill isolation (2026-11-22): the per-skill glyph / colour is the definition's `ui` block
  // (skills-data/skills/*.json ui.glyph / ui.color), handed in at runtime by setSkillUi() (main.js, from the
  // peer's hello.skill_ui); an unknown skill (or before the hello) keeps the default spark.
  const SKILL_ICON_DEFAULT = { glyph: '✦', color: '#c9b8ff' };
  const skillIcon = (id) => { const u = _skillUi[id]; return u && u.glyph && u.color ? { glyph: u.glyph, color: u.color } : SKILL_ICON_DEFAULT; };

  function hexPath(x, y) {
    const corners = hexCorners(x, y);
    ctx.beginPath();
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      if (i === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    }
    ctx.closePath();
  }

  // Work out where every entity is drawn this frame (opening a new slide when
  // its tile changed) BEFORE anything is painted, so the camera can follow the
  // player's marker and the tile pass can be culled against the final view.
  function entityPositions(now) {
    const out = new Map();
    for (const e of state.entities) {
      const target = tilePx(e.tile.q, e.tile.r);
      let x = target.x, y = target.y;
      const key = e.peerId;
      const prev = moves.get(key);
      if (!prev || prev.toQ !== e.tile.q || prev.toR !== e.tile.r) {
        // Cold-sync snap: if this is the first time we've seen this entity,
        // we've only known about it for a moment (fresh reconnect / page
        // load), or the client just set `state.ui.coldSyncUntil` to a future
        // time (via a hello handshake), jump the marker to the new position
        // instead of sliding. Lets the browser render "the current state"
        // immediately rather than animating a 7.5 s drift from the first
        // snapshot into the mesh's actual positions.
        const coldWindow = state.ui.coldSyncUntil && now < state.ui.coldSyncUntil;
        const isColdSync = !prev || (now - prev.startAt < COLD_SYNC_MS) || coldWindow;
        const fromPx = isColdSync ? target : interpAt(prev, now);
        moves.set(key, { fromPx, toQ: e.tile.q, toR: e.tile.r, startAt: now });
      } else {
        const p = interpAt(moves.get(key), now);
        x = p.x; y = p.y;
      }
      out.set(key, { x, y });
    }
    return out;
  }

  function followCamera(positions, now) {
    const me = state.entities.find(e => e.isSelf);
    let target = me ? positions.get(me.peerId) : null;
    if (!target) {
      const b = state.map.bounds();
      target = hexToPixel((b.min_q + b.max_q) / 2, (b.min_r + b.max_r) / 2);
    }
    const coldWindow = state.ui.coldSyncUntil && now < state.ui.coldSyncUntil;
    if (!cam.set || coldWindow) { cam.x = target.x; cam.y = target.y; cam.set = true; cam.manual = false; return; }
    if (cam.manual) return;   // the player dragged the map; hold still until recentre()
    cam.x += (target.x - cam.x) * CAM_FOLLOW;
    cam.y += (target.y - cam.y) * CAM_FOLLOW;
  }

  function render() {
    const now = performance.now();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);
    const positions = entityPositions(now);
    followCamera(positions, now);
    applyCamera();
    if (zoom < TILE_ZOOM_MIN - BAND_FADE.tiles) {
      const sightSet0 = state.ui?.sightSet || null;
      ctx.fillStyle = '#0b0d12'; ctx.fillRect(cam.x - viewW / (2 * zoom), cam.y - viewH / (2 * zoom), viewW / zoom, viewH / zoom);
      const pa = zoom >= SKETCH_LO + BAND_FADE.painted ? 0 : zoom <= SKETCH_LO ? 1 : (SKETCH_LO + BAND_FADE.painted - zoom) / BAND_FADE.painted;
      if (pa < 1) drawBand('sketch', 1);
      drawBand('painted', pa);
      drawEmpires();
      drawBandUnits(positions, sightSet0);
      return;
    }

    // Known tiles, coloured by the seed-derived terrain; then the fog line —
    // the unknown hexes touching the known world, drawn as faint dashed
    // outlines so the edge of the revealed dimension is visible.
    const { tiles, frontier } = tilesFor(state.map, state.mapVersion);
    // Fog of war: a hex is "currently in sight" when state.ui.sightSet
    // (set by main.js#recomputeSightSet) contains "q,r". Known-but-out-of-
    // sight hexes get a dark overlay below; enemies drop out of the entity
    // draw loop. The set is absent before main.js's first raf — fall back to
    // "everything in sight" so the first few frames don't black-paint.
    const sightSet = state.ui?.sightSet || null;
    const inSight = sightSet ? (q, r) => sightSet.has(`${q},${r}`) : () => true;
    const showLabels = zoom >= 0.75 && state.ui.showCoords;
    ctx.lineWidth = 1;
    // Terrain PNGs are flat-top WBC3 hexes authored at `tile_w × tile_h`
    // (assets/terrain/terrain_tiles.json → "hex"). Our game hex is 2*HEX_SIZE
    // wide, so the scale that maps the PNG's long axis onto our hex is
    // (2*HEX_SIZE / tile_w); then the Godot client bumps that by 1.10 so
    // alpha-masked edges overlap neighbours instead of showing seams. Match
    // that exactly so both runtimes land the same pixel size.
    const tm = terrainMeta();
    const tileScale = tm && tm.tile_w
      ? ((2 * HEX_SIZE) / tm.tile_w) * 1.10
      : ((2 * HEX_SIZE) / (tm?.size || 320)) * 1.10;
    for (const t of tiles) {
      if (!inView(t.x, t.y)) continue;
      const img = terrainTile(t.type, t.variant);
      if (img) {
        const dw = img.img.naturalWidth * tileScale, dh = img.img.naturalHeight * tileScale;
        ctx.drawImage(img.img, t.x - dw / 2, t.y - dh / 2, dw, dh);
        if (zoom >= 1.1) { hexPath(t.x, t.y); ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.stroke(); }
      } else {
        hexPath(t.x, t.y);
        ctx.fillStyle = t.fill;
        ctx.fill();
        ctx.strokeStyle = '#232a38';
        ctx.stroke();
      }
      if (showLabels) {
        ctx.fillStyle = '#2f3a4a';
        ctx.font = '9px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${t.q},${t.r}`, t.x - 10, t.y - HEX_SIZE * H_SQUASH + 12);
      }
    }
    // Building fields (user 2026-12-29, js/building-fields.js): a faint tint on each hex of one — violet: a library's
    // energy field (20+ of its stat enters — tinted in that stat's colour), gold: a shrine's (only a Move), red: a keep's (only an Attack-step; dens / lairs / hives raise none, user 2026-12-31)
    if (zoom >= 0.6) {
      const FIELD_TINT = { library: 'rgba(150,110,255,0.14)', shrine: 'rgba(255,215,90,0.2)', fortress: 'rgba(255,90,70,0.2)' };   // a little less transparent (user 2026-12-31)
      // a library's field in the colour of the stat it takes 20+ of (user 2026-12-30; the stat chips' colours, style.css .chip.<stat>)
      const LIB_TINT = { vitality: 'rgba(106,217,159,0.2)', world: 'rgba(106,156,227,0.2)', matter: 'rgba(227,102,102,0.2)', will: 'rgba(208,138,224,0.2)' };
      for (const t of tiles) {
        if (!inView(t.x, t.y)) continue;
        const f = fieldsAt(state.map.seed, t.q, t.r)[0];
        if (!f) continue;
        hexPath(t.x, t.y); ctx.fillStyle = f.kind === 'library' && LIB_TINT[f.stat] ? LIB_TINT[f.stat] : FIELD_TINT[f.kind]; ctx.fill();
      }
    }
    drawLibraryDomes(tiles);   // at every tile zoom (the phone plays below 0.6, where the hex tint is off)
    drawEmpires(0.07, 0.4);   // empire borders on the tile map too (user 2026-12-31), fainter than on the zoomed-out bands
    ctx.save();
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = '#1c2230';
    for (const t of frontier) {
      if (!inView(t.x, t.y)) continue;
      hexPath(t.x, t.y);
      ctx.stroke();
    }
    ctx.restore();

    // Scatter overlays (z-order 3 in Godot — above terrain, below features).
    // 2D canvas has no z buffer, so order == paint order: terrain painted
    // above (z=0), scatter now, features below (z=5), entities last (z=10).
    // Match ScatterLayer.gd's sizing: target height ≈ 0.55 hex with a small
    // hash-based jitter so overlays don't align into visible rows.
    const hexH = HEX_SIZE * 2 * H_SQUASH;
    const hexW = Math.sqrt(3) * HEX_SIZE;
    const { scatter: scatterItems, bigfeatures: bigItems, features: featureItems } = tileCache;
    for (const it of scatterItems) {
      if (!inView(it.x, it.y)) continue;
      const tex = scatterImage(it.s.path);
      if (!tex) continue;
      const h32 = hash32(`${state.map.seed}:sj:${it.q}:${it.r}`);
      const jx = ((h32 & 0xFFFF) / 65536 - 0.5) * hexH * 0.55;
      const jy = (((h32 >> 16) & 0xFFFF) / 65536 - 0.5) * hexH * 0.42;
      const sizeJit = 0.85 + (((h32 >> 8) & 0xFF) / 255) * 0.35;
      const sy = tex.img.naturalHeight || 1;
      const sx = tex.img.naturalWidth || 1;
      const target = hexH * 0.55 * sizeJit;
      const scale = Math.min(0.9, Math.max(0.08, target / sy));
      const dw = sx * scale, dh = sy * scale;
      ctx.drawImage(tex.img, it.x - dw / 2 + jx, it.y - dh + hexH * 0.15 + jy, dw, dh);
    }

    // Big features (forest clumps, boulder piles, ruins) — z-order 4 in Godot,
    // between scatter and buildings so a tower never hides under a canopy.
    // Sizing mirrors BigFeatureLayer.gd: ~2 hex widths wide, uniform scale
    // clamped to [0.25, 1.4], base anchored just below the hex centre, with a
    // small "bj" jitter so neighbouring trees never share a baseline exactly.
    for (const it of bigItems) {
      if (!inView(it.x, it.y, HEX_SIZE * 3)) continue;
      const tex = bigFeatureImage(it.b.path);
      if (!tex) continue;
      const sx = tex.img.naturalWidth || 1;
      const sy = tex.img.naturalHeight || 1;
      const scale = Math.min(1.4, Math.max(0.25, (hexW * 2) / sx));
      const dw = sx * scale, dh = sy * scale;
      const h32 = hash32(`${state.map.seed}:bj:${it.q}:${it.r}`);
      const jx = ((h32 & 0xFFFF) / 65536 - 0.5) * hexH * 0.22;
      const jy = (((h32 >> 16) & 0xFFFF) / 65536 - 0.5) * hexH * 0.15;
      ctx.drawImage(tex.img, it.x - dw / 2 + jx, it.y - dh + hexH * 0.35 + jy, dw, dh);
    }

    drawPeaks(tileCache.peaks || [], hexW, hexH);
    // Village walls: the far half (above the village centre) behind the buildings, the near half in front.
    const wallPieces = tileCache.walls || [];
    const wallVisible = (p) => inView(p.x ?? (p.x0 + p.x1) / 2, p.y ?? p.y1, HEX_SIZE * 2.5);
    for (const p of wallPieces) if (p.key < p.cy && wallVisible(p)) drawWallPiece(ctx, p, state.map.seed, hexH);
    // Features (buildings / permanents) — z-order 5 in Godot. Larger target
    // size (≈1.1 hex) with a tiny jitter so adjacent features in a long biome
    // strip don't line up into visible rows.
    const nativeDrawn = [];   // native-size buildings drawn this frame (redrawn over the units behind them, below)
    const burning = [];   // damaged buildings drawn this frame: flames and smoke go on top of everything (below)
    const damage = state.buildingDamage || null;
    for (const it of featureItems) {
      const N = it.native;
      if (!inView(N ? N.cx : it.x, N ? N.cy : it.y, N ? N.rx + HEX_SIZE * 4 : undefined)) continue;
      if (it.f.village?.wall || (it.f.made_by === 'npc_builder' && it.f.kind === 'wall')) continue;   // drawn as one run (buildVillageWalls / buildBarricadeWalls)
      const tex = featureImage(it.f.path);
      if (!tex) continue;
      const sy = tex.img.naturalHeight || 1;
      const sx = frameW(tex.img);
      let dw, dh, bx, by;   // drawn size; the base point the picture stands on (centre of its bottom edge)
      // the body (sprite_body: the picture without its shadow) stands centred on the footprint, the shadow falls beside it
      // (user 2026-12-08: "don't count the shadow for the building tile")
      const B = N && it.f.body;
      if (N) { dw = sx; dh = sy; bx = B ? N.cx + sx / 2 - (B[0] + B[2]) / 2 : N.cx; by = B ? N.bottom + sy - B[3] : N.bottom; }
      else {
        const h32 = hash32(`${state.map.seed}:j:${it.q}:${it.r}`);
        const jx = ((h32 & 0xFFFF) / 65536 - 0.5) * hexH * 0.18;
        const jy = (((h32 >> 16) & 0xFFFF) / 65536 - 0.5) * hexH * 0.12;
        const target = hexH * 1.1;
        const scale = Math.min(1.2, Math.max(0.25, target / sy));
        dw = sx * scale; dh = sy * scale; bx = it.x + jx; by = it.y + hexH * 0.12 + jy;
      }
      // A broken fortress stays as a faded ruin (user ruling 2026-11-12).
      const ruined = state.brokenBuildings?.has(`bld:${it.q},${it.r}`);
      // the ground shadow of a native building: a soft dark oval over the hexes it covers
      if (N && !ruined) {
        ctx.fillStyle = 'rgba(0,0,0,0.24)';
        ctx.beginPath(); ctx.ellipse(N.cx + HEX_SIZE * 0.25, N.cy + hexH * 0.08, N.rx, N.ry, 0, 0, Math.PI * 2); ctx.fill();
      }
      if (ruined) ctx.globalAlpha = 0.3;
      // A village's walls and buildings wear its team colour (the WBC3 green ramp, recoloured like a unit's).
      const tint = it.f.village ? villageColour(state.map.seed, it.f.village.id) : null;
      const src = tint ? teamSource(tex, tint) : tex.img;
      ctx.drawImage(src, 0, 0, sx, sy, bx - dw / 2, by - dh, dw, dh);
      ctx.globalAlpha = 1;
      if (N) nativeDrawn.push({ src, sx, sy, x: bx - dw / 2, y: by - dh, dw, dh, base: by - hexH * 0.3, ruined });
      const dmg = damage?.get(`bld:${it.q},${it.r}`) || 0;
      if (dmg > 0 || (ruined && it.f.village)) burning.push({ key: `bld:${it.q},${it.r}`, d: dmg, ruined, x: bx - dw / 2, y: by - dh, w: dw, h: dh, spots: bodySpots(tex.img, sx), body: it.f.body ? [it.f.body[0] / sx, it.f.body[1] / sy, it.f.body[2] / sx, it.f.body[3] / sy] : null });
      // What the building does, as a small glyph on its roof — every building does something.
      const pw = !ruined && it.f.kind !== 'wall' && it.f.kind !== 'bridge' ? buildingBonusAt(state.map.seed, it.q, it.r)?.bonus?.power : null;
      // Dungeons: 🕳 while unexplored (a trap waits), a faded ✓ once explored.
      const dgBonus = !pw && !ruined && it.f.kind !== 'wall' && it.f.kind !== 'bridge' ? buildingBonusAt(state.map.seed, it.q, it.r)?.bonus : null;
      const dgDone = dgBonus?.dungeon && state.dungeonIsExplored?.(`dng:${it.q},${it.r}`);
      const glyph = pw?.kind === 'learn' && state.dungeonIsExplored?.(`lrn:${it.q},${it.r}`) ? '✓' : pw ? BUILDING_GLYPH[pw.kind] : dgBonus?.dungeon ? (dgDone ? '✓' : '🕳') : null;
      if (glyph && zoom > 0.45) {
        ctx.font = `${Math.round(hexH * 0.32)}px sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const gx = bx + dw * 0.32, gy = by - dh + hexH * 0.18;
        ctx.fillStyle = '#0b0d12cc'; ctx.beginPath(); ctx.arc(gx, gy, hexH * 0.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffe66e'; ctx.fillText(glyph, gx, gy + 1);
      }
    }
    for (const p of wallPieces) if (p.key >= p.cy && wallVisible(p)) drawWallPiece(ctx, p, state.map.seed, hexH);

    // Target highlight.
    if (state.ui.hoverTile) {
      const { x, y } = tilePx(state.ui.hoverTile.q, state.ui.hoverTile.r);
      const corners = hexCorners(x, y);
      ctx.beginPath();
      for (let i = 0; i < corners.length; i++) {
        const c = corners[i];
        if (i === 0) ctx.moveTo(c.x, c.y);
        else ctx.lineTo(c.x, c.y);
      }
      ctx.closePath();
      ctx.strokeStyle = '#ffe66e';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (state.ui.selectedTarget) {
      const t = state.ui.selectedTarget;
      const { x, y } = tilePx(t.q, t.r);
      ctx.beginPath();
      ctx.arc(x, y, HEX_SIZE * 0.6, 0, Math.PI * 2);
      ctx.strokeStyle = '#e36666';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Druid stones (user ruling 2026-11-12): a Druid's tile bonus stands on its hex as a mapped building — a
    // Healing Orb when it carries Vitality, a standing-stone obelisk otherwise. One sprite per hex.
    const druidHexes = new Map();
    for (const t of (state.tileTokens || [])) if (t.druid) { const k = `${t.q},${t.r}`; druidHexes.set(k, druidHexes.get(k) || t.elem === 'elem_vitality'); }
    for (const [k, orb] of druidHexes) {
      const [q, r] = k.split(',').map(Number);
      const { x, y } = tilePx(q, r);
      if (!inView(x, y)) continue;
      const tex = featureImage(orb ? DRUID_ORB : DRUID_OBELISK);
      if (!tex?.ready) continue;
      const sy = tex.img.naturalHeight || 1, sx = frameW(tex.img);
      const scale = Math.min(1.0, Math.max(0.2, (hexH * 0.75) / sy));
      const dw = sx * scale, dh = sy * scale;
      // Beside whoever stands on the hex (right side), so the unit's sprite doesn't hide it.
      ctx.drawImage(tex.img, 0, 0, sx, sy, x - dw / 2 + HEX_SIZE * 0.5, y - dh + hexH * 0.25, dw, dh);
    }
    // Effect tile tokens as a building (left side of the hex; Vitality wins the hex when both stand — the orb heals).
    const tokenHexes = new Map();
    const tokenDrawn = new Set();   // tokens shown as a building / Druid stone + pip: no die for them below
    const pipsAt = new Map();       // "q,r" -> [{ elem, shield }] — one small pip per token at the building's foot
    const addPip = (t) => { const k = `${t.q},${t.r}`; if (!pipsAt.has(k)) pipsAt.set(k, []); pipsAt.get(k).push({ elem: t.elem, shield: t.kind === 'shield' }); };
    for (const t of (state.tileTokens || [])) {
      if (t.world || t.item) continue;
      const k = `${t.q},${t.r}`;
      if (t.druid || druidHexes.has(k)) { if (featureImage(druidHexes.get(k) ? DRUID_ORB : DRUID_OBELISK)?.ready) { tokenDrawn.add(t); addPip(t); } continue; }
      if (!TOKEN_BUILDING[t.elem]) continue;
      if (!tokenHexes.has(k) || t.elem === 'elem_vitality') tokenHexes.set(k, t.elem);
    }
    for (const [k, elem] of tokenHexes) {
      const [q, r] = k.split(',').map(Number);
      const { x, y } = tilePx(q, r);
      const tex = featureImage(TOKEN_BUILDING[elem]);
      if (!tex?.ready) continue;
      for (const t of (state.tileTokens || [])) if (!t.world && !t.item && !t.druid && t.q === q && t.r === r && TOKEN_BUILDING[t.elem]) { tokenDrawn.add(t); addPip(t); }
      if (!inView(x, y)) continue;
      const sy = tex.img.naturalHeight || 1, sx = frameW(tex.img);
      const scale = Math.min(0.8, Math.max(0.15, (hexH * 0.55) / sy));
      const dw = sx * scale, dh = sy * scale;
      ctx.globalAlpha = 0.92;
      ctx.drawImage(tex.img, 0, 0, sx, sy, x - dw / 2 - HEX_SIZE * 0.45, y - dh + hexH * 0.3, dw, dh);
      ctx.globalAlpha = 1;
    }
    for (const [k, pips] of pipsAt) {
      const [q, r] = k.split(',').map(Number);
      const { x, y } = tilePx(q, r);
      if (!inView(x, y)) continue;
      const px0 = x - HEX_SIZE * 0.45 - (pips.length - 1) * 3.5, py = y + hexH * 0.3 + 2;
      pips.slice(0, 4).forEach((p, i) => {
        ctx.beginPath();
        ctx.arc(px0 + i * 7, py, 2.6, 0, Math.PI * 2);
        if (p.shield) { ctx.lineWidth = 1.4; ctx.strokeStyle = ELEM_COLOR[p.elem] || '#ccc'; ctx.stroke(); }
        else { ctx.fillStyle = ELEM_COLOR[p.elem] || '#ccc'; ctx.fill(); }
      });
    }
    // World bonus items: a small building of the element (WORLD_ITEM_BUILDING), back-right of the hex, with a tiny
    // element-coloured pip at its foot. Falls back to the die below while the sprite loads / if it is missing.
    const worldDrawn = new Set();
    for (const t of (state.tileTokens || [])) {
      if (!t.world || !WORLD_ITEM_BUILDING[t.elem]) continue;
      const { x, y } = tilePx(t.q, t.r);
      if (!inView(x, y)) continue;
      const tex = featureImage(WORLD_ITEM_BUILDING[t.elem]);
      if (!tex?.ready) continue;
      const sy = tex.img.naturalHeight || 1, sx = frameW(tex.img);
      const big = 0.7 + 0.15 * Math.max(1, Math.min(8, Number(t.value) || 1));   // user 2026-12-31: size follows the bonus (1 → 0.85×, 6 → 1.6×)
      const scale = Math.min(0.8 * big, Math.max(0.15, (hexH * 0.55 * big) / sy));
      const dw = sx * scale, dh = sy * scale;
      const bx = x + HEX_SIZE * 0.42, by = y + hexH * 0.3;
      ctx.globalAlpha = 0.92;
      ctx.drawImage(tex.img, 0, 0, sx, sy, bx - dw / 2, by - dh, dw, dh);
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(bx, by + 2, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = ELEM_COLOR[t.elem] || '#ccc';
      ctx.fill();
      worldDrawn.add(t);
    }
    // Tile tokens (dice left on hexes by effects), bottom-right of the hex.
    const tokensBefore = new Map();   // "q,r" → tokens of that hex earlier in the list (was a filter per token: O(n²) a frame)
    for (const t of (state.tileTokens || [])) {
      const hk = `${t.q},${t.r}`, i = tokensBefore.get(hk) || 0;
      tokensBefore.set(hk, i + 1);
      if (worldDrawn.has(t) || tokenDrawn.has(t)) continue;   // the die only while its building sprite is not loaded
      const { x, y } = tilePx(t.q, t.r);
      // 2026-11-17 (Fossilization request): a bigger die with the element's letter on top so an Earth / Vitality
      // bonus (filled) or shield (hollow, 🛡 corner) token reads at a glance next to the unit standing on it.
      const tx = x + HEX_SIZE * 0.45 - i * 15, ty = y + HEX_SIZE * H_SQUASH * 0.55;
      if (!inView(tx, ty)) continue;
      ctx.beginPath();
      ctx.rect(tx - 7, ty - 7, 14, 14);
      const hollow = t.kind === 'shield' || t.kind === 'defence';
      ctx.fillStyle = hollow ? '#0b0d12' : (ELEM_COLOR[t.elem] || '#ccc');
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = ELEM_COLOR[t.elem] || '#ccc';
      ctx.stroke();
      ctx.fillStyle = hollow ? (ELEM_COLOR[t.elem] || '#ccc') : '#0b0d12';
      ctx.font = 'bold 10px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(t.kind === 'defence' ? String(t.value / 10) : String(t.value), tx, ty + 4);   // defence: HP (2026-12-06)
      if (!t.world) {
        const letter = ELEM_LETTER[t.elem] || '?';
        ctx.font = 'bold 8px ui-sans-serif, system-ui, sans-serif';
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        const lbl = t.kind === 'shield' ? `${letter}🛡` : t.kind === 'defence' ? '🛡HP' : `${letter}+`;
        ctx.strokeText(lbl, tx, ty - 9);
        ctx.fillStyle = ELEM_COLOR[t.elem] || '#ccc';
        ctx.fillText(lbl, tx, ty - 9);
      }
      // World-generated features (Shrine, Grove, Crystal …) carry their name over the die so the land reads at a glance.
      if (t.world && t.item) {
        ctx.font = '7px ui-sans-serif, system-ui, sans-serif';
        ctx.fillStyle = ELEM_COLOR[t.elem] || '#ccc';
        ctx.globalAlpha = 0.85;
        ctx.fillText(t.item, tx - 4, ty - 8);
        ctx.globalAlpha = 1;
      }
    }

    // Obstacles (Creation, building walls): a WBC3 wall tower (the 🧱 glyph until its sprite is in) with its hit points.
    // Neighbouring obstacles join into one wall (horizontal / staircase pieces, joints where a run ends or turns).
    const obsList = (state.obstacles || []).filter(o => Number.isInteger(o.q) && Number.isInteger(o.r));
    const obsAt = new Map(obsList.map(o => [`${o.q},${o.r}`, o]));
    const obsSprites = obsList.length && featureImage(wallLookAt(state.map.seed, obsList[0].q, obsList[0].r).sprites.joint)?.ready;
    if (obsSprites) for (const p of joinedWalls(state.map.seed, obsAt)) {
      const px = p.kind === 'horizontal' ? (p.x0 + p.x1) / 2 : p.x, py = p.kind === 'vertical' ? (p.y0 + p.y1) / 2 : p.y;
      if (inView(px, py)) drawWallPiece(ctx, p, state.map.seed, HEX_SIZE * H_SQUASH * 2);
    }
    for (const o of obsList) {
      const { x, y } = tilePx(o.q, o.r);
      if (!inView(x, y)) continue;
      ctx.textAlign = 'center';
      if (!obsSprites) { ctx.font = `${Math.round(HEX_SIZE * 0.9)}px sans-serif`; ctx.fillStyle = '#c9a56a'; ctx.fillText('🧱', x, y + HEX_SIZE * 0.3); }
      ctx.font = 'bold 8px ui-monospace, Consolas, monospace';
      ctx.fillStyle = '#ffe6b0';
      ctx.fillText(`${o.hp}`, x + HEX_SIZE * 0.4, y - HEX_SIZE * 0.35);
    }
    // Traps I know of (mine; the ones Super Sense shows me), top-left of the hex.
    for (const t of (state.traps || [])) {
      const { x, y } = tilePx(t.q, t.r);
      const tx = x - HEX_SIZE * 0.45, ty = y - HEX_SIZE * H_SQUASH * 0.45;
      if (!inView(tx, ty)) continue;
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.globalAlpha = t.mine ? 0.95 : 0.8;
      ctx.fillStyle = t.mine ? '#9fd38a' : '#e3a04a';
      // phase D: a village's ward (blue ring), one my trap seeker found (orange ring), a wizard laying one (✨)
      if (t.village === 'laying') ctx.fillText('✨', tx, ty + 4);
      else {
        if (t.village === 'village' || t.village === 'found') { ctx.strokeStyle = t.village === 'village' ? '#7fb3ff' : '#ff9a3c'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(tx, ty, 7, 0, Math.PI * 2); ctx.stroke(); }
        ctx.fillText('🪤', tx, ty + 4);
      }
      ctx.globalAlpha = 1;
    }

    // Fog overlay: dark hex on every known tile that isn't in state.ui.sightSet
    // this frame. Painted AFTER terrain/features/scatter/walls so everything
    // in those hexes dims uniformly; painted BEFORE entities so my hero and
    // teammates still render at full brightness on top.
    if (sightSet) {
      ctx.save();
      ctx.fillStyle = 'rgba(6, 10, 18, 0.55)';
      for (const t of tiles) {
        if (!inView(t.x, t.y)) continue;
        if (inSight(t.q, t.r)) continue;
        hexPath(t.x, t.y);
        ctx.fill();
      }
      ctx.restore();
    }

    // Track self's actually-drawn pixel so the destination arrow starts from
    // the marker (not from the tile centre of a cell the marker is only
    // halfway into).
    let selfDrawnPx = null;
    // Entities. Dead entities render as a faded tombstone so a wiped ally still
    // leaves a marker on the map (otherwise it looks like the piece vanished).
    // Y-sort so a unit lower on the screen is painted over one behind it.
    const drawOrder = [...state.entities].sort((a, b) => positions.get(a.peerId).y - positions.get(b.peerId).y);
    const mySide = sideOf(state.entities.find(x => x.isSelf)?.alliance || 'player');
    const selfEnt = state.entities.find(x => x.isSelf);
    const journey = state.ui.destinationTile && selfEnt
      ? (Array.isArray(state.ui.pathPlan) && state.ui.pathPlan.length ? state.ui.pathPlan : [state.ui.destinationTile]) : [];
    const threats = threatenedBy(state.entities, selfEnt, mySide, journey);
    if (typeof window !== "undefined") window.__chaosThreats = { journey, threats: [...threats] };   // test hook
    const balloons = [];   // speech balloons, drawn after every unit (drawSpeechBalloons)
    const tradeLabels = [];   // Phase C trade marks, drawn after every unit (drawTradeMarks)
    for (const e of drawOrder) {
      const dead = e.life <= 0;
      // Fog of war: enemies the team can't currently see simply don't paint.
      // My own hero, teammates (alliance player / npc_a) and units I own
      // always paint — the sightSet check only culls opponents.
      const mine = e.isSelf;
      const ownedByMe = e.owner_peer_id && state.myPeerId && e.owner_peer_id === state.myPeerId;
      const alliedChar = sideOf(e.alliance) === mySide;
      if (sightSet && !mine && !ownedByMe && !alliedChar
          && Number.isInteger(e.tile_q) && Number.isInteger(e.tile_r)
          && !inSight(e.tile_q, e.tile_r)) continue;
      const { x, y } = positions.get(e.peerId);
      if (e.isSelf) selfDrawnPx = { x, y };
      // A village's people: its own colour — the ally green once it counts me an ally (≥ ally_all) or follows me.
      const color = e.villageId ? ((e.follower && e.ownedByMe) || state.ui?.villageAllies?.has(e.villageId) ? ALLY_GREEN : villageColour(state.map.seed, e.villageId) || '#ccc') : ALLIANCE_COLOR[e.alliance] || '#ccc';

      // Sprite book-keeping: create the animator once resources resolve,
      // derive facing from the drawn-position delta, flag walking while the
      // slide is still in flight.
      let a = anims.get(e.peerId);
      if (!a) { a = { anim: null, sourceId: null, lastX: x, lastY: y, dir: 4, wasDead: dead }; anims.set(e.peerId, a); }
      if (!a.anim || a.sourceId !== e.sourceId || a.team !== color) {
        const res = resourcesFor(e.sourceId);
        // dragons (a village's npc_<race>_dragon, the wild mon_dragon) twice as big as other units (user 2026-11-28)
        if (res) { a.anim = createUnitAnim(res, { team: color, size: DRAGON_RE.test(String(e.sourceId || '')) || /^wbc3:Dragons\//.test(String(e.sourceId || '')) ? 2 : 1 }); a.sourceId = e.sourceId; a.team = color; }   // + a picked WBC3 dragon look (2026-12-01)
      }
      const mv = moves.get(e.peerId);
      const moving = !!mv && (now - mv.startAt) < MOVE_DURATION_MS && (mv.fromPx.x !== tilePx(mv.toQ, mv.toR).x || mv.fromPx.y !== tilePx(mv.toQ, mv.toR).y);
      const ddx = x - a.lastX, ddy = y - a.lastY;
      if (moving && (Math.abs(ddx) > 0.05 || Math.abs(ddy) > 0.05)) a.dir = dirIndexFromVector(ddx, ddy);
      a.lastX = x; a.lastY = y;
      if (a.anim) a.anim.tick(now, { moving, dirIdx: a.dir, dead });

      ctx.save();

      // Ground ring: alliance colour, brighter for the player's own hero.
      ctx.beginPath();
      ctx.ellipse(x, y + 4, 22, 9, 0, 0, Math.PI * 2);
      ctx.fillStyle = dead ? 'rgba(0,0,0,0.25)' : 'rgba(0,0,0,0.35)';
      ctx.fill();
      ctx.lineWidth = e.isSelf ? 2.5 : 1.5;
      ctx.strokeStyle = e.isSelf ? '#ffe66e' : color;
      ctx.globalAlpha = dead ? 0.4 : 0.9;
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Invisibility: I and my allies still see the hidden unit, faded (enemies never get it — main.js hiddenFromMe).
      // A hero shadow (rule_hero_shadow) is drawn dimmed too.
      const drewSprite = a.anim ? a.anim.draw(ctx, x, y + 6, now, e.gone ? 0.35 : dead ? 0.75 : e.invisible ? 0.45 : e.shadow ? 0.5 : 1) : false;
      if (!drewSprite) {
        // Fallback disc marker while the sheet is loading / no resources.
        if (dead || e.gone) ctx.globalAlpha = 0.35;
        else if (e.invisible || e.shadow) ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.arc(x, y - 6, 16, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = e.isSelf ? 3 : 2;
        ctx.strokeStyle = e.isSelf ? '#ffe66e' : '#0b0d12';
        ctx.stroke();
        if (dead) {
          ctx.strokeStyle = '#e36666';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x - 12, y - 18); ctx.lineTo(x + 12, y + 6);
          ctx.moveTo(x + 12, y - 18); ctx.lineTo(x - 12, y + 6);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      const top = drewSprite ? y + 6 - a.anim.height() : y - 22;
      // Health: one tiny square per life point (desktop and phone), in the
      // unit's team colour — A green, B red, C purple; spent points dark.
      const lifeMax = Math.max(1, e.lifeMax || 1);
      const [hpOn, hpOff] = TEAM_HP[sideOf(e.alliance)] || ['#dddddd', '#2a2a2a'];
      const lifePx = x - (lifeMax * 4 - 2);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(lifePx - 1, y + 15, lifeMax * 8 - 1, 6);
      const shI = e.illusion ? 1 : 0, shA = e.armor ? 1 : 0;
      for (let i = 0; i < lifeMax; i++) {
        ctx.fillStyle = i >= e.life ? hpOff : i >= e.life - shI ? HP_ILLUSION : i >= e.life - shI - shA ? HP_ARMOR : hpOn;
        ctx.fillRect(lifePx + i * 8, y + 16, 6, 4);
      }

      // Elements this unit has emitted in its current cast, oldest → newest
      // (the newest is ringed). Cleared by the UI once it acts without emitting.
      const trail = !dead && !e.gone && Array.isArray(e.emitTrail) ? e.emitTrail : null;
      if (trail && trail.length) {
        const r = isMobileUI ? 4.5 : 4, step = r * 2 + 3;
        const tx = x - ((trail.length - 1) * step) / 2, ty = y + 28;
        trail.forEach((el, i) => {
          ctx.beginPath();
          ctx.arc(tx + i * step, ty, r, 0, Math.PI * 2);
          ctx.fillStyle = ELEM_COLOR[el] || '#ccc';
          ctx.fill();
          ctx.lineWidth = i === trail.length - 1 ? 2 : 1;
          ctx.strokeStyle = i === trail.length - 1 ? '#ffffff' : 'rgba(0,0,0,0.8)';
          ctx.stroke();
        });
      }

      // Label (outlined so it reads over textured tiles).
      // Unattended characters (rule_unattended_character): "follow <leader>" / "unattended"; a master gets a ⚑ flag.
      const label = isMobileUI && dead ? `☠ ${e.name}` : e.gone ? `⌛ ${e.name}` : e.shadow ? `${e.name} · ${e.followName ? `follow ${e.followName}` : 'unattended'}`
        : e.leader > 0 && !dead ? `⚑ ${e.name}` : e.aiRole === 'builder' && !dead ? `🔨 ${e.name}` : e.name;
      ctx.font = '11px ui-sans-serif, system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineJoin = 'round';
      ctx.strokeText(label, x, top - 6);
      ctx.fillStyle = dead || e.gone ? '#9aa0a8' : e.leader > 0 ? '#ffd166' : e.shadow ? '#c9a0ff' : '#e8ecf1';
      ctx.fillText(label, x, top - 6);
      // Dimension Out (rule_dimension_out): a violet "⇱ N" countdown chip under the name, for everyone.
      if (e.dimOutLeft != null && !dead && !e.gone) {
        const txt = `⇱ ${e.dimOutLeft}`;
        ctx.save();
        ctx.font = 'bold 11px ui-sans-serif, system-ui';
        const w = ctx.measureText(txt).width + 10, cy = top - 22;
        ctx.fillStyle = 'rgba(70, 30, 120, 0.85)'; ctx.strokeStyle = '#c9a0ff'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - w / 2, cy - 8, w, 15, 7) : ctx.rect(x - w / 2, cy - 8, w, 15); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#f1e6ff'; ctx.textAlign = 'center'; ctx.fillText(txt, x, cy + 3);
        ctx.restore();
      }
      // The leader flag: a small pennant over a master's head (gold), so the group's leader reads at a glance.
      if (e.leader > 0 && !dead && !e.gone) {
        const fx = x + 14, fy = top - 30;
        ctx.save();
        ctx.strokeStyle = '#2b2410'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx, fy + 14); ctx.stroke();
        ctx.fillStyle = '#ffd166';
        ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + 10, fy + 3.5); ctx.lineTo(fx, fy + 7); ctx.closePath(); ctx.fill();
        ctx.restore();
      }

      // Queued-action chip over the player's head during planning. Once
      // committed, keep the letter as-is until the next round — only the
      // colour shifts to orange so the user can still tell at a glance that
      // the action is locked in.
      // Revealed composition over every unit — `[EM + A + ✦BT + ✦Po]` — which
      // vanishes on the same clock and fade curve as the floating action icon.
      // While it is live it replaces the planning chip for my own hero.
      // Locked out of acting (lost actions): an hourglass over the marker.
      if (e.lostActions > 0 && !dead) {
        ctx.font = '12px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffe66e';
        ctx.fillText(`⏳${e.lostActions > 1 ? e.lostActions : ''}`, x + 18, y - 16);
      }
      const badge = e.revealBadge;
      const bt = badge ? (now - badge.startAt) / badge.duration : 1;
      if (badge && bt < 1) {
        const alpha = bt < 0.75 ? 1 : (1 - (bt - 0.75) / 0.25);
        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.font = 'bold 11px ui-monospace, Consolas, monospace';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(11,13,18,0.9)';
        ctx.fillStyle = e.isSelf ? '#ffe66e' : (sideOf(e.alliance) !== mySide ? '#ff9c9c' : '#9fd8ff');
        const text = `[${badge.text}]`;
        ctx.strokeText(text, x, y - 40 - 6 * bt);
        ctx.fillText(text, x, y - 40 - 6 * bt);
        ctx.restore();
      } else if (e.isSelf && e.queuedCode) {
        ctx.font = 'bold 11px ui-monospace, Consolas, monospace';
        ctx.strokeText(`[${e.queuedCode}]`, x, top - 18);
        ctx.fillStyle = e.locked ? '#ffb66e' : '#a08eff';
        ctx.fillText(`[${e.queuedCode}]`, x, top - 18);
      }
      // AI skirmish speech balloon (the `say` of the unit's reveal): above the head and the reveal chip, fading
      // out over its last fifth.
      const sp = e.speech;
      const st = sp ? (now - sp.startAt) / sp.duration : 1;
      if (sp && st >= 0 && st < 1 && !dead) balloons.push({ text: sp.text, name: String(e.name || '').replace(/^(Builder|Rival|Ally) — /, ''), startAt: sp.startAt,
        x, yTip: Math.min(top - 26, y - 54), alpha: st < 0.85 ? 1 : 1 - (st - 0.85) / 0.15, foe: sideOf(e.alliance) !== mySide });
      const tm = e.tradeMark, tt = tm ? (now - tm.startAt) / tm.duration : 1;
      if (tm && tt >= 0 && tt < 1 && !dead) tradeLabels.push({ text: tm.text, kind: tm.kind, x, y: Math.min(top - 30, y - 58) - 16 * tt, alpha: tt < 0.7 ? 1 : 1 - (tt - 0.7) / 0.3 });

      ctx.restore();
    }

    // Siege ammunition in flight (2026-11-25, js/siege.js): the engine's snapshot shots, `action` = the engine's next
    // action; the flight of the action after launch eases in over SHOT_MS from the moment that counter was seen.
    for (const e of state.entities) {
      // + the tower stones flying at the unit (incomingShots, 2026-12-22) — the same flight, 1 hex an action
      const flying = [...(e.siegeShots || []), ...(e.incomingShots || [])];
      if (!flying.length) continue;
      const seenKey = `${e.peerId}@${e.siegeAction}`;
      if (!shotSeen.has(seenKey)) {
        if (shotSeen.size > 200) shotSeen.clear();
        shotSeen.set(seenKey, now);
        const last = shotLast.get(e.peerId);
        if (last && e.siegeAction === last.action + 1 && now - last.at > 500) shotPeriod = 0.7 * shotPeriod + 0.3 * (now - last.at);
        shotLast.set(e.peerId, { action: e.siegeAction, at: now });
        if (shotLast.size > 400) shotLast.clear();
      }
      const ease = Math.min(1, (now - shotSeen.get(seenKey)) / shotPeriodMs());
      for (const s of flying) {
        const p = shotPosAt(s, Math.max(0, e.siegeAction - s.at - 1 + ease));
        if (!p) continue;
        const c = tilePx(p.q, p.r), lift = 26 * p.arc;
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.beginPath(); ctx.ellipse(c.x, c.y, 5, 2.5, 0, 0, Math.PI * 2); ctx.fill();
        if (s.kind === 'ballista') {
          const f = tilePx(s.from.q, s.from.r), a = Math.atan2(c.y - f.y, c.x - f.x);
          ctx.strokeStyle = '#5a3a1a'; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(c.x - 9 * Math.cos(a), c.y - 8 - 9 * Math.sin(a)); ctx.lineTo(c.x + 9 * Math.cos(a), c.y - 8 + 9 * Math.sin(a)); ctx.stroke();
        } else {
          ctx.fillStyle = '#8a8478'; ctx.strokeStyle = '#2b2924'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(c.x, c.y - 8 - lift, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }
    }
    // Tower stones (2026-12-09, user: "I never saw the tower … shooting ammo … that will move hex by hex"): the stone
    // the resolver lands this action, shown leaving the tower top and hopping hex by hex to its target; a burst on the
    // target hex (red: it hurt, grey: absorbed / no harm). UI only (peer.mjs towerShotUI).
    if (state.ui.towerShots?.length) {
      state.ui.towerShots = state.ui.towerShots.filter(s => now - s.startAt < s.n * TOWER_HOP_MS + TOWER_BURST_MS);
      for (const s of state.ui.towerShots) {
        const path = s.path, t = now - s.startAt, fly = s.n * TOWER_HOP_MS;
        if (t < 0) continue;
        ctx.save();
        if (t < fly) {
          const i = Math.min(s.n - 1, Math.floor(t / TOWER_HOP_MS)), f = (t - i * TOWER_HOP_MS) / TOWER_HOP_MS;
          const a = tilePx(path[i].q, path[i].r), b = tilePx(path[i + 1].q, path[i + 1].r);
          const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
          const lift = 34 * (1 - (i + f) / s.n) + 12 * Math.sin(Math.PI * f);   // from the tower top down, one hop per hex
          ctx.fillStyle = 'rgba(0,0,0,0.3)';
          ctx.beginPath(); ctx.ellipse(x, y, 6, 3, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#9a9286'; ctx.strokeStyle = '#2b2924'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(x, y - 8 - lift, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        } else {
          const k = (t - fly) / TOWER_BURST_MS, c = tilePx(s.to.q, s.to.r);
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = s.hit ? '#ff5a4a' : '#c8c2b6'; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.ellipse(c.x, c.y - 4, 6 + 16 * k, 3 + 8 * k, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = '#8a8478';
          for (let j = 0; j < 5; j++) { const an = j * 1.2566 + 0.3; ctx.beginPath(); ctx.arc(c.x + Math.cos(an) * 14 * k, c.y - 6 - Math.sin(an) * 10 * k + 10 * k * k, 2.2, 0, Math.PI * 2); ctx.fill(); }
        }
        ctx.restore();
      }
    }
    // Native-size buildings stand in front of the units behind them: a unit whose foot is above a building's base line
    // and inside its picture is drawn over again by the building, at 40 % so the unit shows through (nobody stands on
    // a footprint, so a unit overlapping the picture is either in front of the building or behind it). 2026-12-09: at
    // 80 % a village's Dragon (it coils just north of a big building) was invisible — "I did not see the Dragon of Gallbog".
    for (const nd of nativeDrawn) {
      const behind = drawOrder.some(e => { const p = positions.get(e.peerId); return p && p.y < nd.base && p.x > nd.x && p.x < nd.x + nd.dw && p.y > nd.y; });
      if (!behind) continue;
      ctx.globalAlpha = nd.ruined ? 0.24 : 0.4;
      ctx.drawImage(nd.src, 0, 0, nd.sx, nd.sy, nd.x, nd.y, nd.dw, nd.dh);
      ctx.globalAlpha = 1;
    }
    // Burning buildings and towers (2026-12-08): their flames and smoke over everything around them.
    if (burning.length || damage?.size) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      for (const b of burning) if (inView(b.x + b.w / 2, b.y + b.h / 2, b.w)) drawBurning(ctx, b.key, b.d, b.ruined, b.x, b.y, b.w, b.h, now, b.spots, b.body);
      for (const [k, d] of damage || []) {
        if (!k.startsWith('twr:')) continue;
        const [q, r] = k.slice(4).split(',').map(Number), P = hexToPixel(q, r);
        if (inView(P.x, P.y)) drawBurning(ctx, k, d, false, P.x - HEX_SIZE * 0.7, P.y - hexH * 1.6, HEX_SIZE * 1.4, hexH * 1.5, now);
      }
    }
    if (balloons.length) drawSpeechBalloons(ctx, balloons);
    if (tradeLabels.length) drawTradeMarks(ctx, tradeLabels);

    // Threat areas my journey walks into: a ring of tiny red arrows on the hexes
    // THREAT_RADIUS away from each such enemy, pointing out — "step inside and
    // it comes for you". Pulses so it reads as a warning, not terrain.
    if (threats.size) {
      const pulse = 0.55 + 0.45 * Math.sin(now / 180);
      const ah = isMobileUI ? 8 : 7;
      ctx.save();
      ctx.fillStyle = '#ff3b3b';
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.lineWidth = 1;
      ctx.globalAlpha = pulse;
      for (const e of state.entities) {
        if (!threats.has(e.peerId) || !e.tile) continue;
        const c = positions.get(e.peerId) || tilePx(e.tile.q, e.tile.r);
        for (let dq = -THREAT_RADIUS; dq <= THREAT_RADIUS; dq++) for (let dr = -THREAT_RADIUS; dr <= THREAT_RADIUS; dr++) {
          const h = { q: e.tile.q + dq, r: e.tile.r + dr };
          if (hexDistance(h, e.tile) !== THREAT_RADIUS) continue;
          const t = tilePx(h.q, h.r);
          const ang = Math.atan2(t.y - c.y, t.x - c.x);
          const tx = t.x, ty = t.y - 4;
          ctx.beginPath();
          ctx.moveTo(tx + Math.cos(ang) * ah, ty + Math.sin(ang) * ah);
          ctx.lineTo(tx + Math.cos(ang + 2.4) * ah * 0.75, ty + Math.sin(ang + 2.4) * ah * 0.75);
          ctx.lineTo(tx + Math.cos(ang - 2.4) * ah * 0.75, ty + Math.sin(ang - 2.4) * ah * 0.75);
          ctx.closePath(); ctx.fill(); ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Destination arrow: now that the entity loop has filled in selfDrawnPx,
    // we can draw the dashed polyline starting from the marker's *actual*
    // pixel (mid-slide if an animation is running) rather than the tile
    // centre of its destination cell. Any pathPlan prefix that happens to
    // match the marker's current tile is trimmed — otherwise, in the brief
    // window between a move landing and the next resumeJourney, the arrow
    // would draw a zero-length kink before continuing on.
    if (state.ui.destinationTile && selfDrawnPx) {
      const me = state.entities.find(p => p.isSelf);
      if (me) {
        const d = state.ui.destinationTile;
        let plan = Array.isArray(state.ui.pathPlan) && state.ui.pathPlan.length
          ? state.ui.pathPlan
          : [(me.tile.q === d.q && me.tile.r === d.r) ? d : stepToward({ q: me.tile.q, r: me.tile.r }, d)];
        // Drop any leading hex that is already the marker's current tile.
        while (plan.length > 1 && plan[0].q === me.tile.q && plan[0].r === me.tile.r) {
          plan = plan.slice(1);
        }
        ctx.save();
        ctx.strokeStyle = '#a08eff';
        ctx.fillStyle = '#a08eff';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(selfDrawnPx.x, selfDrawnPx.y);
        for (const hex of plan) {
          const p = tilePx(hex.q, hex.r);
          ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        const last = plan[plan.length - 1];
        const prevHex = plan.length > 1 ? plan[plan.length - 2] : null;
        const lp = tilePx(last.q, last.r);
        const pp = prevHex ? tilePx(prevHex.q, prevHex.r) : selfDrawnPx;
        const ang = Math.atan2(lp.y - pp.y, lp.x - pp.x);
        const ah = 10;
        ctx.beginPath();
        ctx.moveTo(lp.x, lp.y);
        ctx.lineTo(lp.x - ah * Math.cos(ang - Math.PI / 7), lp.y - ah * Math.sin(ang - Math.PI / 7));
        ctx.lineTo(lp.x - ah * Math.cos(ang + Math.PI / 7), lp.y - ah * Math.sin(ang + Math.PI / 7));
        ctx.closePath(); ctx.fill();
        if (!(last.q === d.q && last.r === d.r)) {
          const dp = tilePx(d.q, d.r);
          ctx.strokeStyle = '#a08eff88';
          ctx.setLineDash([2, 4]); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(dp.x, dp.y, HEX_SIZE * 0.5, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      }
    }

    // Floating "-N❤" damage markers: lerp from dealer tile to victim tile
    // while fading out. Expired entries are swept so the array doesn't grow
    // unbounded across a long session.
    const floats = state.ui.floatingDmgs || [];
    if (floats.length) {
      let liveWriteIdx = 0;
      for (let i = 0; i < floats.length; i++) {
        const f = floats[i];
        const t = (now - f.startAt) / f.duration;
        if (t >= 1) continue;
        if (liveWriteIdx !== i) floats[liveWriteIdx] = f;
        liveWriteIdx++;
        if (t < 0) continue;   // scheduled for later (normal action after a Haste bonus round)
        const k = ease(t);
        const from = tilePx(f.fromQ, f.fromR);
        const to   = tilePx(f.toQ, f.toR);
        // Slow travel + a gentle lift so the number drifts upward as it moves.
        const x = from.x + (to.x - from.x) * k;
        const y = from.y + (to.y - from.y) * k - 16 * t - (f.lift || 0);   // lift: my point-buy line sits above my hero
        const alpha = t < 0.75 ? 1 : (1 - (t - 0.75) / 0.25);
        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.font = 'bold 14px ui-sans-serif, system-ui';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.fillStyle = '#ff8888';
        const text = f.amount == null ? '' : `-${f.amount}❤${f.vs ? `  (${f.vs})` : ''}`;   // amount null: a point-buy line only   // "-1❤  (B > A)": the actions behind an action hit, two spaces before the bracket (user 2026-12-07)
        if (f.how) {   // effect damage: "  ≈(⚃+⚄)/10" in italics after the number (user 2026-12-25)
          const how = text ? `  ${f.how}` : f.how, w1 = text ? ctx.measureText(text).width : 0;
          ctx.font = 'italic 13px ui-sans-serif, system-ui';
          // the dice are drawn (fonts lack ⚀–⚅, italic ones most of all): a flat 13 px face with its pips, one colour
          // per value (user 2026-12-25: "more visible what is the value"; flat, not 3-D), text between them
          // the text part grey and quiet, "/10" smaller still (user 2026-12-25: "not so obtrusive")
          const parts = how.split(/([⚀-⚅]|\/10)/u).filter(Boolean), DIE = 13, GAP = 2;
          const fontOf = (s) => (s === '/10' ? 'italic 7px ui-sans-serif, system-ui' : 'italic 12px ui-sans-serif, system-ui');
          const wOf = (s) => (/^[⚀-⚅]$/u.test(s) ? DIE + 2 * GAP : (ctx.font = fontOf(s), ctx.measureText(s).width));
          const x0 = x - (w1 + parts.reduce((s, p) => s + wOf(p), 0)) / 2;
          ctx.textAlign = 'left';
          let cx = x0 + w1;
          for (const p of parts) {
            const n = '⚀⚁⚂⚃⚄⚅'.indexOf(p) + 1;
            if (n > 0) {
              const dx = cx + GAP, dy = y - DIE + 2, fs = ctx.fillStyle, ss = ctx.strokeStyle;
              // one pale face, the pips coloured per value in muted tones (user 2026-12-25: "only the dots … not so
              // screaming"): 1 red, 2 blue, 3 green, 4 ochre, 5 orange, 6 dark red
              const cf = '#e9e6e1', cp = ['#b23a3a', '#4a6fa8', '#3f8457', '#a88a2c', '#b8692e', '#8e2f3a'][n - 1];
              ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.fillStyle = cf;
              ctx.fillRect(dx, dy, DIE, DIE); ctx.strokeRect(dx, dy, DIE, DIE);
              const pip = { 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }[n];
              ctx.fillStyle = cp;
              for (const i of pip) { ctx.beginPath(); ctx.arc(dx + 3 + (i % 3) * 3.5, dy + 3 + Math.floor(i / 3) * 3.5, n === 1 ? 2.2 : 1.4, 0, Math.PI * 2); ctx.fill(); }
              ctx.fillStyle = fs; ctx.strokeStyle = ss; ctx.lineWidth = 3;
            } else {
              const fs = ctx.fillStyle, ss = ctx.strokeStyle;
              ctx.font = fontOf(p); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.fillStyle = '#b4b4b4';
              ctx.strokeText(p, cx, y); ctx.fillText(p, cx, y);
              ctx.fillStyle = fs; ctx.strokeStyle = ss; ctx.lineWidth = 3;
            }
            cx += wOf(p);
          }
          ctx.font = 'bold 14px ui-sans-serif, system-ui';
          ctx.strokeText(text, x0, y); ctx.fillText(text, x0, y);
        } else {
          ctx.strokeText(text, x, y);
          ctx.fillText(text, x, y);
        }
        ctx.restore();
      }
      floats.length = liveWriteIdx;
    }

    // Floating per-action icons (⚔️ / 🛡 / 🤺 / 👁 / ➙). Same lerp+fade as
    // damage: targeted actions (A/M/EM) travel actor→aim; self-only actions
    // (B/P/EP) rise straight up from the actor's tile. A tinted stroked halo
    // behind the glyph gives the per-action color — the OS emoji font won't
    // let us recolor the glyph itself.
    const icons = state.ui.floatingIcons || [];
    if (icons.length) {
      let liveWriteIdx = 0;
      for (let i = 0; i < icons.length; i++) {
        const f = icons[i];
        const t = (now - f.startAt) / f.duration;
        if (t >= 1) continue;
        if (liveWriteIdx !== i) icons[liveWriteIdx] = f;
        liveWriteIdx++;
        if (t < 0) continue;   // scheduled for later (normal action after a Haste bonus round)
        const spec = f.effect ? { glyph: f.glyph || '✺', color: '#e6a4ff' }
          : f.skill ? skillIcon(f.skill) : (ACTION_ICON[f.action] || ACTION_ICON.EP);
        const k = ease(t);
        const from = tilePx(f.fromQ, f.fromR);
        const to   = tilePx(f.toQ, f.toR);
        // `dx` spreads an action's icons (its options + its skills) into a row.
        const x = from.x + (to.x - from.x) * k + (f.dx || 0);
        // Self-only actions get a stronger vertical lift so they're clearly
        // "rising" rather than drifting sideways.
        const lift = f.upOnly ? 36 * t : 20 * t;
        const y = from.y + (to.y - from.y) * k - lift - 24;
        const alpha = t < 0.75 ? 1 : (1 - (t - 0.75) / 0.25);
        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.font = 'bold 18px "Segoe UI Emoji", "Apple Color Emoji", ui-sans-serif, system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 4;
        ctx.strokeStyle = spec.color;
        ctx.fillStyle = spec.color;
        // The ➙ standoff glyph points right by default; rotate it so each
        // arrow actually faces the enemy it's drifting toward. Other icons
        // are drawn upright.
        // Skills with a mapped WBC3 effect strip (data/skills.json
        // resources.sprites.effect) animate that strip over the actor; the
        // glyph is the fallback while the image loads or when none is mapped.
        const strip = f.skill ? effectStrip(resourcesFor(f.skill)?.sprites?.effect?.path) : null;
        if (strip) {
          drawEffectFrame(ctx, strip, t, x, y, 44);
          ctx.font = 'bold 11px "Segoe UI Emoji", "Apple Color Emoji", ui-sans-serif, system-ui';
          ctx.lineWidth = 3;
          ctx.strokeText(spec.glyph, x + 16, y + 16);
          ctx.fillText(spec.glyph, x + 16, y + 16);
        } else if (f.action === 'STANDOFF') {
          const ang = Math.atan2(to.y - from.y, to.x - from.x);
          ctx.translate(x, y);
          ctx.rotate(ang);
          ctx.strokeText(spec.glyph, 0, 0);
          ctx.fillText(spec.glyph, 0, 0);
        } else {
          ctx.strokeText(spec.glyph, x, y);
          ctx.fillText(spec.glyph, x, y);
        }
        ctx.restore();
      }
      icons.length = liveWriteIdx;
    }

    // Completed casts (user 2026-11-28): the effect's WBC3 strip, once through, over the target hex — fitted into a
    // ~2.4-hex box standing on the hex (a lightning pillar comes down onto it, a burst sits on it), additive when the
    // mapping says so. Fed by main.js from the action's cast outcome; ✺ ring while the strip is still loading.
    const bursts = state.ui.castBursts || [];
    if (bursts.length) {
      let live = 0;
      for (let i = 0; i < bursts.length; i++) {
        const f = bursts[i];
        const t = (now - f.startAt) / f.duration;
        if (t >= 1) continue;
        if (live !== i) bursts[live] = f;
        live++;
        if (t < 0) continue;
        const p = tilePx(f.q, f.r);
        if (!inView(p.x, p.y)) continue;
        const spr = resourcesFor(f.effect_id)?.sprites?.effect;
        const strip = effectStrip(spr?.path);
        ctx.save();
        ctx.globalAlpha = t > 0.85 ? Math.max(0, (1 - t) / 0.15) : 1;
        if (strip) {
          const cw = strip.img.width / strip.cols, ch = strip.img.height;
          const box = HEX_SIZE * (f.small ? 1.8 : 2.4), k = box / Math.max(cw, ch);   // the affected hexes' ones smaller
          const w = cw * k, h = ch * k;
          const fi = Math.min(strip.cols - 1, Math.floor(t * strip.cols));
          if (spr.blend === 'additive') ctx.globalCompositeOperation = 'lighter';
          ctx.drawImage(strip.img, fi * cw, 0, cw, ch, p.x - w / 2, p.y + HEX_SIZE * 0.35 - h, w, h);
        } else {
          ctx.strokeStyle = '#ffd27a';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, HEX_SIZE * (0.3 + t), HEX_SIZE * (0.3 + t) * 0.6, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
      bursts.length = live;
    }

    // Effect result toasts (user request 2026-11-17): "<effect> success" (green) / "<effect> failed" (red) over
    // the unit an enemy penalty landed on / missed — the effect's WBC3 strip (or a ✔ / ✖ glyph) above the text,
    // rising slowly and fading out. Fed by main.js onEffectResults from the peer's `effect_result` message.
    const toasts = state.ui.effectToasts || [];
    if (toasts.length) {
      let live = 0;
      for (let i = 0; i < toasts.length; i++) {
        const f = toasts[i];
        const t = (now - f.startAt) / f.duration;
        if (t >= 1) continue;
        if (live !== i) toasts[live] = f;
        live++;
        if (t < 0) continue;
        const p = tilePx(f.q, f.r);
        if (!inView(p.x, p.y)) continue;
        const x = p.x, y = p.y - HEX_SIZE * 0.9 - 26 * t - (f.dy || 0);
        const alpha = t < 0.1 ? t / 0.1 : t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        const col = f.ok ? '#7dff9a' : '#ff6b6b';
        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha);
        const strip = effectStrip(resourcesFor(f.effect_id)?.sprites?.effect?.path);
        if (strip) drawEffectFrame(ctx, strip, Math.min(1, t * 1.6), x, y - 18, 34);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 13px "Segoe UI Emoji", "Apple Color Emoji", ui-sans-serif, system-ui';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        if (!strip) { const g = f.glyph || (f.ok ? '✔' : '✖'); ctx.strokeText(g, x, y - 16); ctx.fillStyle = col; ctx.fillText(g, x, y - 16); }
        ctx.font = 'bold 12px ui-sans-serif, system-ui, sans-serif';
        ctx.strokeText(f.text, x, y);
        ctx.fillStyle = col;
        ctx.fillText(f.text, x, y);
        if (f.why) {
          ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
          ctx.lineWidth = 3;
          ctx.strokeText(f.why, x, y + 12);
          ctx.fillStyle = f.ok ? '#d0ffd8' : '#ffd0d0';
          ctx.fillText(f.why, x, y + 12);
        }
        ctx.restore();
      }
      toasts.length = live;
    }
    // the tiles fade in over the sketch (zoom TILE_ZOOM_MIN − BAND_FADE.tiles … TILE_ZOOM_MIN, 2026-12-25)
    if (zoom < TILE_ZOOM_MIN) {
      const a = (TILE_ZOOM_MIN - zoom) / BAND_FADE.tiles;
      applyCamera();
      drawBand('sketch', a);
      drawBandUnits(positions, state.ui?.sightSet || null, a);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  window.addEventListener('resize', () => { layout(); render(); });
  layout();

  // Wrap render so every external render-request also wakes the animation
  // loop if any entity is mid-slide.
  const renderPublic = () => { render(); scheduleIfAnimating(); };

  return { render: renderPublic, tilePx, toWorld, pickHex, zoom: () => zoom, setZoom, bandZoom, wasDrag, recentre, centreOn, isPanned: () => cam.manual, trigger };
}
