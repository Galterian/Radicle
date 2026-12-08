// Repairs for extraction damage in the WBC3 sprite pack (2026-12-08), applied once per image when it loads (browser
// only; node never draws). Both return an offscreen canvas carrying naturalWidth / naturalHeight like an Image, or the
// image itself when there is nothing to repair.
//   shadow fringe — the edge of a baked shadow (black at alpha 112) came out as opaque dark-red pixels: a red outline
//     round the shadow of the buildings (user: "throwing good shadow but it has some red edges"). An opaque
//     red-dominant patch at least half of whose pixels border shadow or air becomes shadow (a red roof borders its
//     walls: kept; the fringe loop round a shadow may graze the body at a few pixels: still fringe) when it is mostly
//     the fringe's own four reds — a rainbow's or a banner's red band against the air is not.
//   smeared shadow — on some sheets the shadow runs were stretched into bars across whole frames (the Wisp, the Ancient
//     Wisp, the Soul, many fliers' deaths, the breath / missile effects: user "the Ancient Wisp is flickering"). A good
//     sheet's shadow is ≤ ~45 % of its visible pixels, a smeared one 60–99 %: its shadow pixels are dropped.
export const SMEARED_SHADOW_SHARE = 0.55;
const isShadow = (d, i) => d[i + 3] === 112 && d[i] < 10 && d[i + 1] < 10 && d[i + 2] < 10;
const FRINGE_RGB = new Set([0xFF3030, 0xCD0000, 0x960000, 0x600000]);   // (255,48,48) (205,0,0) (150,0,0) (96,0,0)
const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];

// `fringe`: buildings and terrain features only — a unit may wear real red next to its shadow.
export function cleanSprite(img, { fringe = false } = {}) {
  if (typeof document === 'undefined' || !img) return img;
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if (!w || !h) return img;
  try {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const id = g.getImageData(0, 0, w, h), d = id.data;
    let shadow = 0, vis = 0, changed = 0;
    for (let i = 0; i < d.length; i += 4) { if (!d[i + 3]) continue; vis++; if (isShadow(d, i)) shadow++; }
    if (!shadow) return img;
    if (shadow / vis > SMEARED_SHADOW_SHARE) {
      for (let i = 0; i < d.length; i += 4) if (isShadow(d, i)) { d[i + 3] = 0; changed++; }
    } else if (fringe) {
      // a connected patch of opaque red-dominant pixels at least half of which border shadow or air is the fringe: it
      // becomes shadow. A red roof is surrounded by its walls, so it stays.
      const red = (i) => d[i + 3] === 255 && d[i] >= 40 && d[i] > 2.5 * d[i + 1] && d[i] > 2.5 * d[i + 2];
      const seen = new Uint8Array(w * h);
      for (let p0 = 0; p0 < w * h; p0++) {
        if (seen[p0] || !red(p0 * 4)) continue;
        const comp = [], st = [p0]; let edge = 0, pal = 0; seen[p0] = 1;
        while (st.length) {
          const p = st.pop(), x = p % w, y = (p - x) / w; comp.push(p);
          let out = false;
          if (FRINGE_RGB.has((d[p * 4] << 16) | (d[p * 4 + 1] << 8) | d[p * 4 + 2])) pal++;
          for (const [dx, dy] of NB) {
            const X = x + dx, Y = y + dy;
            if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
            const q = Y * w + X, k = q * 4;
            if (red(k)) { if (!seen[q]) { seen[q] = 1; st.push(q); } }
            else if (d[k + 3] !== 255) out = true;
          }
          if (out) edge++;
        }
        if (edge * 2 < comp.length || pal < comp.length * 0.6) continue;
        for (const p of comp) { const k = p * 4; d[k] = 0; d[k + 1] = 0; d[k + 2] = 0; d[k + 3] = 112; }
        changed += comp.length;
      }
    }
    if (!changed) return img;
    g.putImageData(id, 0, 0);
    cv.naturalWidth = w; cv.naturalHeight = h;
    return cv;
  } catch { return img; }
}

// Where a building's body is (not its shadow, not air): up to `n` points [u, v] (0..1 of the frame `fw` × height) on
// opaque pixels of the upper three quarters of its picture — the renderer sets its flames there. Cached per image.
const _body = new WeakMap();
export function bodySpots(img, fw = 0, n = 24) {
  if (!img || typeof document === 'undefined') return null;
  let s = _body.get(img);
  if (s) return s;
  const w = fw || img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  try {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, h, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, pts = [];
    let top = h;
    for (let y = 0; y < h && top === h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] === 255) { top = y; break; }
    const y1 = top + (h - top) * 0.75, step = Math.max(2, Math.floor(Math.sqrt(w * (y1 - top) / (n * 3))));
    for (let y = top + step; y < y1; y += step) for (let x = step; x < w - step; x += step) {
      const i = (Math.floor(y) * w + x) * 4;
      if (d[i + 3] === 255 && !(d[i] < 10 && d[i + 1] < 10 && d[i + 2] < 10)) pts.push([x / w, y / h]);
    }
    s = pts.length ? pts : null;
  } catch { s = null; }
  _body.set(img, s);
  return s;
}
