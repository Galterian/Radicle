// Sprite / sound layer for the browser client.
//
// Resolves an entity's `resources` block (entry-level key in data/characters.json
// and data/creatures.json — see assets/resources_schema.json), loads the frame
// grids from assets/frames.json, lazily loads the WBC3 sheets served under
// /assets/, and drives per-entity frame animation (idle / fidget / walk /
// attack / cast / death). Also a tiny sound bank for the unit voice lines.
//
// Everything here is best-effort: until a sheet is loaded (or if an entity has
// no resources at all) callers fall back to the old disc marker.

import { cleanSprite } from './sprite-clean.js';
import { WBC3_CATALOG_URL, isWbc3Ref, wbc3Known, wbc3Resources, wbc3Grids, wbc3Unit } from './wbc3.js';

// Row order of every WBC3 8-direction unit sheet, verified visually on the
// Knight Champion (mounted) and Minotaur sheets: clockwise starting from
// "facing away from the viewer". Row 0 = N … row 4 = S (facing the camera).
export const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const DIR_S = 4;

// Screen-space motion vector (y grows downward) → row index.
export function dirIndexFromVector(dx, dy) {
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return DIR_S;
  const a = Math.atan2(dx, -dy) * 180 / Math.PI;   // 0 = north, 90 = east
  return ((Math.round(a / 45) % 8) + 8) % 8;
}

// ---------------------------------------------------------------------------
// frames.json + resources

let frames = null;                 // path -> grid
const extraGrids = {};             // path -> grid of WBC3 look sheets (js/wbc3_units.json), when frames.json lacks one
let wbc3Cat = null;                // the WBC3 look catalog (null until loaded / when unavailable)
const wbc3Res = new Map();         // ref -> resources block
let framesLoading = null;
const resourcesById = new Map();   // source_id -> resources
let resourcesLoading = null;
const listeners = new Set();

function notify() { for (const fn of listeners) { try { fn(); } catch { /* ignore */ } } }
export function onAssetsChanged(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function loadFrames() {
  if (!framesLoading) {
    framesLoading = fetch('/assets/frames.json')
      .then(r => r.ok ? r.json() : {})
      .catch(() => ({}))
      .then(j => { frames = j || {}; notify(); return frames; });
  }
  return framesLoading;
}

function activeVersion(entry) {
  const vs = Array.isArray(entry?.versions) ? entry.versions : [];
  let best = null;
  for (const v of vs) {
    if (v && v.status === 'rejected') continue;
    if (!best || (v.weight ?? 0) > (best.weight ?? 0)) best = v;
  }
  return best;
}

export function loadResources() {
  if (!resourcesLoading) {
    const one = (url) => fetch(url).then(r => r.ok ? r.json() : null).catch(() => null);
    // Skills and effects carry `resources` too (effect strip + fx sounds), so a
    // revealed skill id resolves through the same resourcesFor() lookup.
    // + the GameModels catalog (2026-11-24): villagers / wanderers are creatures whose sprites live in their NPC entry.
    loadWbc3Catalog();   // the WBC3 look picks (user 2026-12-01) resolve on their own, without holding the rest up
    resourcesLoading = Promise.all([one('/data/characters.json'), one('/data/creatures.json'), one('/data/creatures_builtin.json'), one('/data/skills.json'), one('/data/effects.json'), one('/assets/gamemodels/catalog.json')]).then(docs => {
      for (const doc of docs) {
        const entries = Array.isArray(doc) ? doc : doc?.npcs ? Object.entries(doc.npcs).map(([id, n]) => ({ id, name: n.name, resources: n.resources })) : (doc?.entries || []);
        for (const e of entries) {
          if (!e || !e.id) continue;
          // `resources` is an entry-level key by contract; tolerate a version
          // that carries it in `data` as well.
          const res = e.resources || activeVersion(e)?.data?.resources || null;
          if (res) resourcesById.set(e.id, { ...res, _entryName: e.name });
        }
      }
      notify();
      return resourcesById;
    });
  }
  return resourcesLoading;
}

export function resourcesFor(sourceId) {
  if (!sourceId) return null;
  if (isWbc3Ref(sourceId)) {
    if (!wbc3Cat) return null;
    let r = wbc3Res.get(sourceId);
    if (r === undefined) {
      r = wbc3Resources(wbc3Cat, sourceId);
      if (r) { r._entryName = r.wbc3_name; Object.assign(extraGrids, wbc3Grids(wbc3Unit(wbc3Cat, sourceId))); }
      wbc3Res.set(sourceId, r);
    }
    return r;
  }
  return resourcesById.get(sourceId) || null;
}

// The WBC3 look catalog (js/wbc3.js): small, shipped with the game code; the sheets load on demand from /assets/.
// Unavailable → every wbc3 ref is unknown → the default look.
let wbc3Loading = null;
export function loadWbc3Catalog() {
  if (!wbc3Loading) {
    wbc3Loading = fetch(WBC3_CATALOG_URL).then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(j => { wbc3Cat = j && Array.isArray(j.units) ? j : null; wbc3Res.clear(); notify(); return wbc3Cat; });
  }
  return wbc3Loading;
}
export const wbc3Catalog = () => wbc3Cat;
/** A look ref worth drawing: anything that is not a WBC3 ref, or a WBC3 ref the catalog knows (else the caller falls
 *  back to the default look — unknown ref, catalog not loaded yet, or not reachable). */
// A WBC3 look whose idle / walk sheet failed to load (offline phone, a file the pack lacks) is not usable either.
export function lookUsable(id) {
  if (!id) return false;
  if (!isWbc3Ref(id)) return true;
  if (!wbc3Cat || !wbc3Known(wbc3Cat, id)) return false;
  const sp = resourcesFor(id)?.sprites || {};
  const s = sheets.get(sp.idle?.path || sp.walk?.path || '');
  return !(s && s.failed);
}

export function assetUrl(path) {
  if (!path) return null;
  return '/' + String(path).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/');
}

// ---------------------------------------------------------------------------
// Effect strips (skills / effects `resources.sprites.effect`): one row of
// frames, cols from frames.json or inferred from the aspect ratio.

const effectStrips = new Map();   // path -> {img, ready, cols, fps}

// Smeared shadows (2026-12-08): js/sprite-clean.js drops the shadow of a sheet whose shadow runs were stretched into bars.

export function effectStrip(path) {
  if (!path) return null;
  let s = effectStrips.get(path);
  if (!s) {
    s = { img: new Image(), ready: false, cols: 1, fps: 10 };
    s.img.onload = () => {
      s.img = cleanSprite(s.img);
      const g = frames ? frames[path] : null;
      s.cols = g?.cols || Math.max(1, Math.round(s.img.width / s.img.height));
      s.fps = g?.fps || 10;
      s.ready = true;
      notify();
    };
    s.img.src = assetUrl(path);
    effectStrips.set(path, s);
  }
  return s.ready ? s : null;
}

// Draw frame `t` (0..1 through the strip) centred on (x, y) at height `h`.
export function drawEffectFrame(ctx, strip, t, x, y, h) {
  const cw = strip.img.width / strip.cols;
  const ch = strip.img.height;
  const i = Math.min(strip.cols - 1, Math.floor(Math.max(0, t) * strip.cols));
  const w = h * (cw / ch);
  ctx.drawImage(strip.img, i * cw, 0, cw, ch, x - w / 2, y - h / 2, w, h);
}

// ---------------------------------------------------------------------------
// Sheets

const sheets = new Map();   // path -> sheet

// Fallback grid when frames.json lacks the sheet or its detection looks
// wrong (cell wider than ~2.2× its height is never a unit frame): 8 rows,
// and the divisor of the width whose cell is closest to 1.1× the cell height.
function fallbackGrid(w, h) {
  const rows = 8;
  const ch = h / rows;
  let bestCols = Math.max(1, Math.round(w / (ch * 1.1)));
  let bestErr = Infinity;
  for (let n = 1; n <= 64; n++) {
    if (w % n) continue;
    const cw = w / n;
    if (cw < ch * 0.5 || cw > ch * 2.2) continue;
    const err = Math.abs(cw - ch * 1.1);
    if (err < bestErr) { bestErr = err; bestCols = n; }
  }
  return { cols: bestCols, rows, cw: w / bestCols, ch };
}

function applyGrid(sheet) {
  const w = sheet.img.naturalWidth, h = sheet.img.naturalHeight;
  const g = (frames ? frames[sheet.path] : null) || extraGrids[sheet.path] || null;
  let cols, rows, cw, ch;
  if (g && g.cols > 0 && g.rows > 0) {
    cols = g.cols; rows = g.rows; cw = w / cols; ch = h / rows;
    sheet.kind = g.kind || sheet.kind;
    sheet.fps = g.fps || sheet.fps;
    if (typeof g.loop === 'boolean') sheet.loop = g.loop;
  }
  const isUnit = sheet.kind === 'unit-8dir' || sheet.unitLike;
  if (isUnit && (!g || cw > ch * 2.2 || rows !== 8)) {
    if (!(g && g.kind === 'strip' && rows === 1)) {
      ({ cols, rows, cw, ch } = fallbackGrid(w, h));
      sheet.method = 'fallback';
    }
  }
  if (!cols) { cols = 1; rows = 1; cw = w; ch = h; }
  sheet.cols = cols; sheet.rows = rows; sheet.cw = cw; sheet.ch = ch;
  sheet.ready = true;
}

export function getSheet(path, opts = {}) {
  if (!path) return null;
  let s = sheets.get(path);
  if (s) return s;
  s = { path, img: new Image(), ready: false, failed: false, cols: 1, rows: 1, cw: 0, ch: 0,
        kind: opts.kind || 'unit-8dir', unitLike: opts.unitLike !== false, fps: opts.fps || 12, loop: opts.loop !== false, method: 'frames' };
  s.img.onload = () => { s.img = cleanSprite(s.img); applyGrid(s); notify(); };
  s.img.onerror = () => { s.failed = true; notify(); };
  s.img.src = assetUrl(path);
  sheets.set(path, s);
  loadFrames();
  return s;
}

// ---------------------------------------------------------------------------
// Team colour. The extractor normalises the WBC3 player-colour palette ramp to
// pure (0, g, 0); a recoloured copy of the sheet is produced once per
// (sheet, team) on an offscreen canvas and cached on the sheet object.

function parseColor(css) {
  if (!css) return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const v = parseInt(h, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function teamSource(sheet, team) {
  if (!team || !sheet.ready || sheet.failed) return sheet.img;
  sheet.tints ||= new Map();
  let cv = sheet.tints.get(team);
  if (cv) return cv;
  const rgb = parseColor(team);
  if (!rgb) return sheet.img;
  cv = document.createElement('canvas');
  cv.width = sheet.img.naturalWidth; cv.height = sheet.img.naturalHeight;
  const g2 = cv.getContext('2d', { willReadFrequently: true });
  g2.drawImage(sheet.img, 0, 0);
  try {
    const id = g2.getImageData(0, 0, cv.width, cv.height);
    const d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      // saturated green = team ramp; only opaque pixels — the baked shadow (alpha ≈ 112) is greenish at a sprite's
      // edges and turned into red / orange fringes under a building (2026-12-08)
      if (d[i + 3] > 180 && g > 38 && r < 0.08 * g + 5 && b < 0.08 * g + 5) {
        const k = g / 255;
        d[i] = rgb[0] * k; d[i + 1] = rgb[1] * k; d[i + 2] = rgb[2] * k;
      }
    }
    g2.putImageData(id, 0, 0);
  } catch { return sheet.img; }
  sheet.tints.set(team, cv);
  return cv;
}

// Draw one cell. (x, y) is the bottom-centre anchor in world pixels.
export function drawCell(ctx, sheet, col, row, x, y, scale, footOffset = 0, team = null) {
  if (!sheet || !sheet.ready || sheet.failed) return false;
  const c = Math.max(0, Math.min(sheet.cols - 1, col | 0));
  const r = Math.max(0, Math.min(sheet.rows - 1, row | 0));
  const dw = sheet.cw * scale, dh = sheet.ch * scale;
  ctx.drawImage(teamSource(sheet, team), c * sheet.cw, r * sheet.ch, sheet.cw, sheet.ch, x - dw / 2, y - dh + footOffset * dh, dw, dh);
  return true;
}

// ---------------------------------------------------------------------------
// Per-entity animation

// How tall a unit should stand on screen, in world pixels. HEX_SIZE 46 →
// a hex is ~66 px tall after the iso squash, so this is ≈1.6 hexes.
export const UNIT_TARGET_H = 74;
// Fraction of the cell height that hangs *below* the anchor — the WBC3 cells
// include the drop shadow under the feet, so the feet sit a little above the
// cell's bottom edge.
const FOOT_OFFSET = 0.22;

const ONE_SHOT = new Set(['attack', 'cast', 'special', 'death', 'fidget']);

// The WBC3 Wisp and Ancient Wisp sheets are broken past repair (2026-12-09, user: "the Ancient Wisp is still
// flickering"): the extraction wrote the smeared shadow runs OVER the orb, so every frame — the info portrait too —
// misses a different part of it. They are drawn here instead, as the WBC3 portrait shows them (user's picture
// 2026-12-09): a dark see-through glass sphere full of swirling white smoke, a marbled glowing core inside, a glossy
// rim — the smoke turns slowly, the core pulses, the whole floats; a flash on attack, a fade on death. Nothing to flicker.
const WISP_LOOK = {
  'Ancient Wisp': { r: 22, hover: 30, core: ['#f6a27a', '#c8523a', '#6e1c14'], vein: 'rgba(80,18,10,0.45)', glow: 'rgba(255,120,70,' },
  Wisp: { r: 14, hover: 21, core: ['#fff0b8', '#e2a640', '#7a4410'], vein: 'rgba(100,55,10,0.45)', glow: 'rgba(255,200,90,' },
};
function wispOf(resources) {
  for (const sp of Object.values(resources?.sprites || {})) {
    const m = /\/(Ancient Wisp|Wisp)\//.exec(String(sp?.path || ''));
    if (m) return WISP_LOOK[m[1]];
  }
  return null;
}
// Soft textures, drawn once per look (seeded, the same on every screen): the swirling smoke and the marbled core.
function wispRand(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const _wispTex = new Map();
function wispTextures(look) {
  let tx = _wispTex.get(look);
  if (tx || typeof document === 'undefined') return tx || null;
  const N = 160, c = N / 2, mk = () => { const cv = document.createElement('canvas'); cv.width = cv.height = N; return cv; };
  // smoke: many faint white strands swirling round the centre, a few soft puffs; two layers turn against each other
  const smoke = (seed, n) => {
    const cv = mk(), g = cv.getContext('2d'), rnd = wispRand(seed);
    g.filter = 'blur(1.6px)'; g.lineCap = 'round';
    for (let i = 0; i < 14; i++) {   // puffs
      const a = rnd() * Math.PI * 2, d = c * (0.35 + 0.55 * rnd()), x = c + Math.cos(a) * d, y = c + Math.sin(a) * d, r = c * (0.15 + 0.25 * rnd());
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(235,238,245,${0.16 + 0.18 * rnd()})`); gr.addColorStop(1, 'rgba(235,238,245,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    for (let i = 0; i < n; i++) {   // strands: a curve that winds round the centre and drifts in or out
      const a = rnd() * Math.PI * 2, d0 = c * (0.3 + 0.65 * rnd()), sweep = (0.6 + 1.6 * rnd()) * (rnd() < 0.5 ? -1 : 1), drift = (rnd() - 0.5) * c * 0.5;
      g.strokeStyle = `rgba(242,244,250,${0.25 + 0.45 * rnd()})`; g.lineWidth = 1.2 + 4.5 * rnd() * rnd();
      g.beginPath();
      for (let k = 0; k <= 16; k++) { const f = k / 16, aa = a + sweep * f, dd = d0 + drift * f + Math.sin(f * 6 + i) * 2.5; const X = c + Math.cos(aa) * dd, Y = c + Math.sin(aa) * dd * 0.9; if (k) g.lineTo(X, Y); else g.moveTo(X, Y); }
      g.stroke();
    }
    return cv;
  };
  // the core: its colour from the light side to the dark, then light and dark veins winding through it
  const core = (() => {
    const cv = mk(), g = cv.getContext('2d'), rnd = wispRand(look.r * 7919);
    const gr = g.createRadialGradient(c * 0.7, c * 0.65, c * 0.05, c, c, c);
    gr.addColorStop(0, look.core[0]); gr.addColorStop(0.5, look.core[1]); gr.addColorStop(1, look.core[2]);
    g.fillStyle = gr; g.beginPath(); g.arc(c, c, c, 0, Math.PI * 2); g.fill();
    g.save(); g.beginPath(); g.arc(c, c, c, 0, Math.PI * 2); g.clip(); g.filter = 'blur(2.2px)'; g.lineCap = 'round';
    for (let i = 0; i < 22; i++) {
      const light = rnd() < 0.45, y0 = c * 2 * rnd(), amp = c * (0.05 + 0.2 * rnd()), ph = rnd() * 6;
      g.strokeStyle = light ? `rgba(255,220,180,${0.15 + 0.25 * rnd()})` : look.vein; g.lineWidth = 1 + 4 * rnd() * rnd();
      g.beginPath();
      for (let k = 0; k <= 20; k++) { const X = (k / 20) * N, Y = y0 + Math.sin(k / 20 * 5 + ph) * amp + (k / 20 - 0.5) * c * 0.4; if (k) g.lineTo(X, Y); else g.moveTo(X, Y); }
      g.stroke();
    }
    g.restore();
    const sh = g.createRadialGradient(c * 0.75, c * 0.7, c * 0.3, c, c, c);   // round it: darker towards the edge
    sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(20,0,0,0.55)');
    g.fillStyle = sh; g.beginPath(); g.arc(c, c, c, 0, Math.PI * 2); g.fill();
    return cv;
  })();
  tx = { smokeA: smoke(look.r * 31 + 1, 34), smokeB: smoke(look.r * 31 + 2, 26), core };
  _wispTex.set(look, tx);
  return tx;
}
function createWispAnim(look, size = 1) {
  const st = { name: 'idle', flashAt: -1e9, deadAt: null, t0: performance.now() };
  const r0 = look.r * size, hover = look.hover * size;
  const spin = (ctx, img, cx, cy, R, ang, al) => { ctx.save(); ctx.globalAlpha *= al; ctx.translate(cx, cy); ctx.rotate(ang); ctx.drawImage(img, -R, -R, R * 2, R * 2); ctx.restore(); };
  return {
    tick(now, { moving, dead }) {
      if (dead) { if (st.deadAt === null) st.deadAt = now; st.name = 'death'; return; }
      st.deadAt = null; st.name = moving ? 'walk' : 'idle';
    },
    trigger(name) { if (name === 'attack' || name === 'cast') st.flashAt = performance.now(); },
    draw(ctx, x, y, now, alpha = 1) {
      const tx = wispTextures(look);
      if (!tx) return false;
      const t = (now - st.t0) / 1000, dead = st.deadAt !== null, k = dead ? Math.max(0, 1 - (now - st.deadAt) / 900) : 1;
      const flash = Math.max(0, 1 - (now - st.flashAt) / 450);
      const bob = (st.name === 'walk' ? 4 : 3) * Math.sin(t * (st.name === 'walk' ? 3.2 : 1.6)) * k;
      const R = r0 * (0.4 + 0.6 * k), cx = x, cy = y - hover * (0.4 + 0.6 * k) + bob;
      const a0 = ctx.globalAlpha; ctx.save(); ctx.globalAlpha = a0 * alpha * (dead ? 0.3 + 0.7 * k : 1);
      ctx.fillStyle = `${look.glow}${0.14 * k + 0.2 * flash})`; ctx.beginPath(); ctx.ellipse(x, y + 2, R * 1.05, R * 0.38, 0, 0, Math.PI * 2); ctx.fill();   // its light on the ground
      // the glass: nearly black and see-through, greyer towards the rim
      const glass = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R);
      glass.addColorStop(0, 'rgba(6,6,10,0.78)'); glass.addColorStop(0.82, 'rgba(10,10,16,0.86)'); glass.addColorStop(0.95, 'rgba(110,110,125,0.78)'); glass.addColorStop(1, 'rgba(200,200,210,0.8)');
      ctx.fillStyle = glass; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R * 0.97, 0, Math.PI * 2); ctx.clip();
      spin(ctx, tx.smokeB, cx, cy, R, -t * 0.16, 0.9);   // the smoke behind the core
      const rc = R * (0.58 + 0.025 * Math.sin(t * 2.1)) * (1 + 0.1 * flash);
      spin(ctx, tx.core, cx + R * 0.02, cy + R * 0.05, rc, t * 0.12, 1);   // the marbled core, turning slowly
      if (flash > 0) { ctx.fillStyle = `${look.glow}${0.45 * flash})`; ctx.beginPath(); ctx.arc(cx, cy, rc * 1.2, 0, Math.PI * 2); ctx.fill(); }
      spin(ctx, tx.smokeA, cx, cy, R, t * 0.22, 0.95);   // the smoke in front
      ctx.restore();
      // the gloss: a bright crescent at the upper left, a faint one lower right
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = Math.max(1, R * 0.06); ctx.beginPath(); ctx.arc(cx, cy, R * 0.86, Math.PI * 1.1, Math.PI * 1.4); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.beginPath(); ctx.arc(cx, cy, R * 0.88, Math.PI * 0.1, Math.PI * 0.35); ctx.stroke();
      ctx.restore(); ctx.globalAlpha = a0;
      return true;
    },
    height() { return hover + r0 * 2; },
    get name() { return st.name; },
  };
}

export function createUnitAnim(resources, opts = {}) {
  const wisp = wispOf(resources);
  if (wisp) return createWispAnim(wisp, Number(opts.size) > 0 ? Number(opts.size) : 1);
  const team = opts.team || null;   // CSS hex colour for the player-colour ramp
  const size = Number(opts.size) > 0 ? Number(opts.size) : 1;   // × UNIT_TARGET_H (a dragon stands twice as tall, 2026-11-28)
  const sprites = resources?.sprites || {};
  const sheetFor = (name) => sprites[name]?.path ? getSheet(sprites[name].path) : null;
  const has = (name) => !!sprites[name]?.path;

  const st = { name: 'idle', startAt: performance.now(), dir: DIR_S, nextFidget: performance.now() + 3000 + Math.random() * 6000, pending: null, scale: null, deadDone: false };

  function play(name, now) {
    if (!has(name)) return false;
    st.name = name; st.startAt = now;
    return true;
  }

  // Scale is derived once from the idle sheet (fallback: walk) so all
  // animations of the unit share a pixel scale and don't pop in size.
  function scaleFor() {
    if (st.scale) return st.scale;
    const ref = sheetFor('idle') || sheetFor('walk') || sheetFor('attack');
    if (!ref || !ref.ready) return null;
    st.scale = UNIT_TARGET_H * size / Math.max(1, ref.ch * (1 - FOOT_OFFSET));
    return st.scale;
  }

  function trigger(name) { if (has(name)) st.pending = name; }

  // moving: bool, dirIdx: 0..7 or null, dead: bool
  function tick(now, { moving, dirIdx, dead }) {
    if (Number.isInteger(dirIdx)) st.dir = dirIdx;
    if (dead) {
      if (st.name !== 'death') { if (!play('death', now)) st.name = 'idle'; }
      return;
    }
    if (st.name === 'death') { st.name = 'idle'; st.startAt = now; }  // resurrected / reset
    const cur = sheetFor(st.name);
    const oneShot = ONE_SHOT.has(st.name);
    if (oneShot && cur && cur.ready) {
      const dur = (cur.cols / (cur.fps || 12)) * 1000;
      if (now - st.startAt < dur) return;   // let it finish
      st.name = 'idle'; st.startAt = now;
    } else if (oneShot && cur && !cur.ready && !cur.failed) {
      return;   // waiting for the sheet
    }
    if (st.pending) { const p = st.pending; st.pending = null; if (play(p, now)) return; }
    if (moving) {
      if (st.name !== 'walk') { if (!play('walk', now)) st.name = 'idle'; }
      st.nextFidget = now + 3000 + Math.random() * 6000;
      return;
    }
    if (st.name === 'walk') { st.name = 'idle'; st.startAt = now; }
    if (st.name === 'idle' && now > st.nextFidget) {
      st.nextFidget = now + 4000 + Math.random() * 8000;
      play('fidget', now);
    }
  }

  function frameIndex(sheet, now) {
    const fps = sheet.fps || 12;
    const n = Math.max(1, sheet.cols);
    const f = Math.floor((now - st.startAt) * fps / 1000);
    if (st.name === 'death') return Math.min(n - 1, f);            // hold the last frame
    if (ONE_SHOT.has(st.name)) return Math.min(n - 1, f);
    if (st.name === 'idle' && n <= 2) return Math.floor((now - st.startAt) / 600) % n;  // slow breathe
    return f % n;
  }

  // Returns true when something was drawn.
  function draw(ctx, x, y, now, alpha = 1) {
    let sheet = sheetFor(st.name) || sheetFor('idle');
    if (!sheet) return false;
    if (!sheet.ready) {
      if (sheet.failed) { sheet = sheetFor('idle'); if (!sheet || !sheet.ready) return false; }
      else return false;
    }
    const scale = scaleFor();
    if (!scale) return false;
    const row = sheet.rows >= 8 ? st.dir : 0;
    const col = frameIndex(sheet, now);
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * alpha;
    drawCell(ctx, sheet, col, row, x, y, scale, FOOT_OFFSET, team);
    ctx.globalAlpha = prevAlpha;
    return true;
  }

  // Footprint (world px) of the current frame — used for hit-testing / labels.
  function height() { const s = scaleFor(); const sh = sheetFor('idle') || sheetFor('walk'); return s && sh && sh.ready ? sh.ch * s * (1 - FOOT_OFFSET) : UNIT_TARGET_H * size; }

  return { tick, trigger, draw, height, get name() { return st.name; } };
}

// ---------------------------------------------------------------------------
// Sounds

export function createSoundBank() {
  let muted = false;
  const last = new Map();  // key -> time
  const cache = new Map(); // url -> Audio (template)
  function pick(list) { return Array.isArray(list) && list.length ? list[Math.floor(Math.random() * list.length)] : null; }
  function play(resources, kind, { throttleMs = 350, volume = 0.6 } = {}) {
    if (muted || !resources) return false;
    const entry = pick(resources.sounds?.[kind]);
    if (!entry?.path) return false;
    const key = `${resources.wbc3_code || resources._entryName || '?'}:${kind}`;
    const now = performance.now();
    if (now - (last.get(key) || 0) < throttleMs) return false;
    last.set(key, now);
    const url = assetUrl(entry.path);
    try {
      let tpl = cache.get(url);
      if (!tpl) { tpl = new Audio(url); tpl.preload = 'auto'; cache.set(url, tpl); }
      const a = tpl.cloneNode();
      a.volume = volume;
      a.play().catch(() => { /* autoplay blocked until a gesture — fine */ });
    } catch { return false; }
    return true;
  }
  // A unit tapped / clicked (user 2026-11-25, media only): every tap plays its NEXT voice line — select, ready, order in
  // turn (spawn / fx when it has none), per unit (`key`: the peer id) — and cuts the line still playing, so fast taps
  // walk through its whole voice instead of repeating one line or being throttled away. `dedupeMs` drops the second
  // report of ONE gesture (a phone tap that is also a click).
  const cycle = new Map();   // unit key -> { i, at }
  let speaking = null;
  function voice(resources, { key = '', kinds = ['select', 'ready', 'order'], fallback = ['spawn', 'fx'], volume = 0.6, dedupeMs = 120 } = {}) {
    if (muted || !resources) return false;
    const lines = (ks) => ks.flatMap(k => (Array.isArray(resources.sounds?.[k]) ? resources.sounds[k] : []).filter(s => s?.path));
    let list = lines(kinds);
    if (!list.length) list = lines(fallback);
    if (!list.length) return false;
    const id = key || resources.wbc3_code || resources._entryName || list[0].path;
    const now = performance.now();
    const c = cycle.get(id) || { i: 0, at: -1e9 };
    if (now - c.at < dedupeMs) return true;
    cycle.set(id, { i: (c.i + 1) % list.length, at: now });
    const url = assetUrl(list[c.i % list.length].path);
    try {
      let tpl = cache.get(url);
      if (!tpl) { tpl = new Audio(url); tpl.preload = 'auto'; cache.set(url, tpl); }
      try { speaking?.pause(); } catch { /* already gone */ }
      const a = tpl.cloneNode();
      a.volume = volume;
      a.play().catch(() => { /* autoplay blocked until a gesture — fine */ });
      speaking = a;
    } catch { return false; }
    return true;
  }
  function playUrl(path, volume = 0.5) {
    if (muted || !path) return;
    try { const a = new Audio(assetUrl(path)); a.volume = volume; a.play().catch(() => {}); } catch { /* ignore */ }
  }
  return {
    play, playUrl, voice,
    get muted() { return muted; },
    toggle() { muted = !muted; return muted; },
    set(m) { muted = !!m; },
  };
}

// ---------------------------------------------------------------------------
// Terrain tiles (assets/terrain/terrain_tiles.json + PNGs)

let terrainInfo = null;
let terrainLoading = null;
const terrainImgs = new Map();  // path -> {img, ready}

export function loadTerrain() {
  if (!terrainLoading) {
    terrainLoading = fetch('/assets/terrain/terrain_tiles.json')
      .then(r => r.ok ? r.json() : null).catch(() => null)
      .then(j => { terrainInfo = j; notify(); return j; });
  }
  return terrainLoading;
}

// Returns {img, w, h} for terrain type + variant or null while loading.
export function terrainTile(type, variant) {
  if (!terrainInfo) return null;
  const set = terrainInfo.chaos_terrain?.[type];
  const list = set?.variants;
  if (!list || !list.length) return null;
  const path = list[((variant % list.length) + list.length) % list.length];
  let t = terrainImgs.get(path);
  if (!t) {
    t = { img: new Image(), ready: false, failed: false };
    t.img.onload = () => { t.ready = true; notify(); };
    t.img.onerror = () => { t.failed = true; };
    t.img.src = assetUrl(path);
    terrainImgs.set(path, t);
  }
  return t.ready ? t : null;
}

export function terrainMeta() { return terrainInfo?.hex || null; }
