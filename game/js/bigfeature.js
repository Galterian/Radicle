// Deterministic placer for "big feature" landmarks — forest clumps, boulder
// piles, snow pines, palm stands, ruins — that visually span ~2 hex widths.
// Mirror of godot/scripts/BigFeature.gd: the same (dim_seed, q, r, biome) must
// yield the same landmark in both runtimes.
//
// Pipeline per hex (lifted from BigFeature.gd):
//   1. biomeAt(q, r) resolves the biome string; no catalog pool → nothing.
//   2. _roll01("f") < density[biome] * groveMult(q, r) → "passes density".
//      groveMult is a coarse value-noise field so trees gather into clumps.
//   3. Nearest-wins Poisson spacing within min_separation (per-biome override
//      in `min_separation_by_biome`; forests use 1 so canopies overlap).
//   4. Pick the pool entry with the highest _roll01("p<i>") * weight.
//
// Salt scheme is "%s:B:%s:%d:%d" % [seed, salt, q, r] — note the ":B" — so the
// rolls never collide with Features.gd (":") or Scatter.gd (":s").
import { cleanSprite } from './sprite-clean.js';
import { hash32 } from './map.js';
import { biomeFor, valueNoise } from './biome.js';
import { villageAround } from './villages.js';

export const GROVE_SCALE = 0.22;
export const GROVE_MIN = 0.15;
export const GROVE_MAX = 1.8;
export const GROVE_GAIN = 3.0;
export const GROVE_BIAS = 0.35;

let catalog = null;   // { by_biome, density, min_separation, min_separation_by_biome, landmarks }
let loading = null;
const listeners = new Set();
export function onBigFeaturesChanged(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify() { for (const fn of listeners) { try { fn(); } catch { /* ignore */ } } }

export function loadBigFeatures() {
  if (!loading) {
    loading = fetch('/assets/terrain_bigfeatures/bigfeature_table.json')
      .then(r => r.ok ? r.json() : null)
      .catch(() => null)
      .then(j => {
        catalog = j && typeof j === 'object' ? {
          by_biome: j.by_biome || {},
          density: j.density || {},
          min_separation: Number.isInteger(j.min_separation) ? j.min_separation : 6,
          min_separation_by_biome: j.min_separation_by_biome || {},
          landmarks: j.landmarks || null,
        } : null;
        _lmCells.clear();
        notify();
        return catalog;
      });
  }
  return loading;
}

// Allow Node tests to inject the catalog without fetch().
export function setBigFeatureCatalog(j) {
  catalog = j ? {
    by_biome: j.by_biome || {},
    density: j.density || {},
    min_separation: Number.isInteger(j.min_separation) ? j.min_separation : 6,
    min_separation_by_biome: j.min_separation_by_biome || {},
    landmarks: j.landmarks || null,
  } : null;
  _lmCells.clear();
  notify();
}

function roll01(seed, q, r, salt) {
  return hash32(`${seed}:B:${salt}:${q}:${r}`) / 4294967296;
}

function sepFor(bt) {
  const v = catalog.min_separation_by_biome[bt];
  return Number.isInteger(v) ? v : catalog.min_separation | 0;
}

function groveMult(seed, q, r) {
  const g = valueNoise(seed, q * GROVE_SCALE, r * GROVE_SCALE, 'g');
  return Math.min(GROVE_MAX, Math.max(GROVE_MIN, (g - GROVE_BIAS) * GROVE_GAIN));
}

function passesDensity(seed, q, r, bt) {
  const d = +(catalog.density[bt] || 0);
  if (d <= 0) return false;
  return roll01(seed, q, r, 'f') < d * groveMult(seed, q, r);
}

function isCandidate(seed, q, r, biomeAt) {
  const bt = biomeAt(q, r);
  const pool = catalog.by_biome[bt];
  if (!pool || !pool.length) return false;
  if (!passesDensity(seed, q, r, bt)) return false;
  const my = roll01(seed, q, r, 'f');
  const R = sepFor(bt);
  for (let dq = -R; dq <= R; dq++) {
    const lo = Math.max(-R, -dq - R);
    const hi = Math.min(R, -dq + R);
    for (let dr = lo; dr <= hi; dr++) {
      if (dq === 0 && dr === 0) continue;
      const nq = q + dq, nr = r + dr;
      const nbt = biomeAt(nq, nr);
      const nPool = catalog.by_biome[nbt];
      if (!nPool || !nPool.length) continue;
      if (!passesDensity(seed, nq, nr, nbt)) continue;
      const nh = roll01(seed, nq, nr, 'f');
      if (nh < my || (nh === my && (nr < r || (nr === r && nq < q)))) return false;
    }
  }
  return true;
}

// Returns {path, label, kind: 'big_feature', biome, id, native_w, native_h} or null.
export function bigFeatureAt(seedHex, q, r, biomeAt = null) {
  if (!catalog) return null;
  // ~v5: no tree clump / boulder pile on or right next to a landmark's footprint
  if (catalog.landmarks && isV5(seedHex) && (landmarkAt(seedHex, q, r) || LM_DIRS.some(([dq, dr]) => landmarkAt(seedHex, q + dq, r + dr)))) return null;
  const bAt = biomeAt || biomeFor(seedHex).biomeAt;
  if (!isCandidate(seedHex, q, r, bAt)) return null;
  const bt = bAt(q, r);
  const pool = catalog.by_biome[bt];
  if (!pool || !pool.length) return null;
  let bestIdx = -1;
  let bestScore = -1;
  for (let i = 0; i < pool.length; i++) {
    const w = +(pool[i].weight ?? 1);
    const s = roll01(seedHex, q, r, 'p' + i) * w;
    if (s > bestScore) { bestScore = s; bestIdx = i; }
  }
  if (bestIdx < 0) return null;
  const c = pool[bestIdx];
  return {
    path: c.path,
    label: c.label,
    kind: 'big_feature',
    biome: bt,
    id: c.id || c.label,
    native_w: c.native_w | 0,
    native_h: c.native_h | 0,
  };
}

// ---------------------------------------------------------------------------
// Landmarks (~v5 maps, user 2026-12-08: "bigger terrain beauties like the ruins … really big compared to the units …
// more often … they occupy multiple tiles"): ruin sites, ruined hamlets and shipwrecks at native WBC3 size, each piece
// blocking the hexes of its footprint. Pure (seed, q, r) + the catalog's `landmarks` block: the plane is cut into
// cell×cell axial cells; a cell holds a site with probability `rate` — its main piece anchored inset..cell−inset into
// the cell (so a site never reaches a neighbouring cell), its biome picks the site (max-score over the sites that grow
// there), then n satellites on free spots 3–5 hexes out. A piece whose hexes touch unwalkable ground, a village's
// cleared disc or the spawn (within 3 of (0, 0)) is left out; no main piece, no site.
const LM_DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const LM_DISC = (R) => { const o = []; for (let q = -R; q <= R; q++) for (let r = Math.max(-R, -q - R); r <= Math.min(R, -q + R); r++) o.push([q, r]); return o.sort((a, b) => hl(a) - hl(b) || a[0] - b[0] || a[1] - b[1]); };
const hl = ([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
// the same shapes as a village building's (js/villages.js footprintOffsets)
const LM_FOOT = { 1: [[0, 0]], 3: [[0, 0], [0, -1], [1, -1]], 7: LM_DISC(1), 19: LM_DISC(2) };
const isV5 = (seed) => /~v(?:[5-9]|[1-9]\d)$/.test(String(seed ?? ''));   // ~v5 and later marks (~v6: spaced villages, 2026-12-09)
const _lmCells = new Map();   // `${seed}|cx,cy` → Map("q,r" → { piece, label, anchor, hexes })
function lmCell(seed, cx, cy) {
  const k = `${seed}|${cx},${cy}`;
  let m = _lmCells.get(k);
  if (m) return m;
  m = new Map();
  const L = catalog.landmarks, C = L.cell | 0 || 16, inset = L.inset | 0 || 6;
  const roll = (salt) => hash32(`${seed}:L:${salt}:${cx}:${cy}`) / 4294967296;
  if (roll('site') < +(L.rate ?? 0.5)) {
    const B = biomeFor(seed);
    const aq = cx * C + inset + Math.floor(roll('q') * (C - 2 * inset)), ar = cy * C + inset + Math.floor(roll('r') * (C - 2 * inset));
    const bt = B.biomeAt(aq, ar);
    const sites = (L.sites || []).filter(st => (st.biomes || []).includes(bt));
    let site = null, best = -1;
    sites.forEach((st, i) => { const sc = roll('s' + i) * +(st.weight ?? 1); if (sc > best) { best = sc; site = st; } });
    const taken = new Set();
    const fits = (q, r, offs) => offs.every(([dq, dr]) => {
      const x = q + dq, y = r + dr;
      if (taken.has(`${x},${y}`) || LM_DIRS.some(([a, b]) => taken.has(`${x + a},${y + b}`))) return false;   // one free hex between pieces
      return B.isWalkable(x, y) && hl([x, y]) > 3 && !villageAround(seed, x, y);
    });
    const put = (label, q, r, offs) => {
      const hexes = offs.map(([dq, dr]) => [q + dq, r + dr]);
      for (const [x, y] of hexes) { taken.add(`${x},${y}`); m.set(`${x},${y}`, { label, anchor: { q, r }, hexes }); }
    };
    const pieceOf = (label) => L.pieces?.[label] || null;
    const main = site && pieceOf(site.main);
    const mainOffs = main && (LM_FOOT[main.footprint] || LM_FOOT[1]);
    if (main && fits(aq, ar, mainOffs)) {
      put(site.main, aq, ar, mainOffs);
      const [lo, hi] = site.n || [0, 0];
      const n = lo + Math.floor(roll('n') * (hi - lo + 1)), sats = site.satellites || [];
      const ring = LM_DISC(5).filter(o => hl(o) >= 3);
      for (let i = 0; i < n && sats.length; i++) {
        const label = sats[Math.floor(roll('sat' + i) * sats.length)], pc = pieceOf(label);
        if (!pc) continue;
        const offs = LM_FOOT[pc.footprint] || LM_FOOT[1];
        const start = Math.floor(roll('at' + i) * ring.length);
        for (let j = 0; j < ring.length; j++) {
          const [dq, dr] = ring[(start + j) % ring.length];
          if (fits(aq + dq, ar + dr, offs)) { put(label, aq + dq, ar + dr, offs); break; }
        }
      }
    }
  }
  if (_lmCells.size > 4096) _lmCells.clear();
  _lmCells.set(k, m);
  return m;
}
// The landmark piece covering (q, r) on a ~v5 map: { label, path, anchor: {q, r}, hexes: [[q, r]…], part } or null.
export function landmarkAt(seed, q, r) {
  if (!catalog?.landmarks || !isV5(seed)) return null;
  const C = catalog.landmarks.cell | 0 || 16;
  const h = lmCell(seed, Math.floor(q / C), Math.floor(r / C)).get(`${q},${r}`);
  if (!h) return null;
  const pc = catalog.landmarks.pieces?.[h.label];
  return { ...h, path: pc?.path || '', ...(pc?.body ? { body: pc.body } : {}), part: h.anchor.q !== q || h.anchor.r !== r };
}

// ---------------------------------------------------------------------------
// Image cache, same shape as features.featureImage / scatter.scatterImage.
const _imgs = new Map();
export function bigFeatureImage(path) {
  if (!path) return null;
  let t = _imgs.get(path);
  if (!t) {
    t = { img: new Image(), ready: false, failed: false };
    _imgs.set(path, t);
    const url = '/' + String(path).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/');
    t.img.onload = () => { t.img = cleanSprite(t.img, { fringe: true }); t.ready = true; notify(); };   // js/sprite-clean.js: the red shadow fringe
    t.img.onerror = () => { t.failed = true; console.warn('[bigfeature] image failed to load:', url); };
    t.img.src = url;
  }
  return t.ready ? t : null;
}

export function bigFeaturesReady() { return catalog != null; }
