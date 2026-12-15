// WBC3 unit / hero looks for new characters (user 2026-12-01): a new character may take the LOOK (sprites) and the
// RACE of any Warlords Battlecry 3 hero or unit of the 16 village races, not only the default characters' units.
// Stats, class and deck come from the normal character rules — the pick is cosmetic + the race the villages read.
//
// The catalog is game/js/wbc3_units.json (built by tools/wbc3-catalog-build.mjs from assets/frames.json + the media
// root; small, shipped in the phone bundle). The sheets themselves are NOT shipped: they load on demand from /assets/
// (desktop: the media root; phone: user://assets, filled lazily from the OCI /pack/ by peer.mjs / mobile-menu.mjs
// fetchPackAsset). A missing sheet just leaves the default look.
//
// A pick is a stable ref `wbc3:<Race>/<Unit folder>` (e.g. "wbc3:Knights/Knight Hero"). It travels as the profile
// character's resources { kind: 'wbc3', id } and as the peer snapshot's cosmetic `resources_id` (never in the state hash).
// Pure helpers only (browser + Node + the check script); Godot mirror: godot/scripts/Wbc3Units.gd.

export const WBC3_PREFIX = 'wbc3:';
export const WBC3_KIND = 'wbc3';
export const WBC3_CATALOG_URL = '/js/wbc3_units.json';
// Suffix letter of each animation in the WBC3 file names ("Knight - walk [AHKXw].png"; idle has none).
// WBC3 unit folders that are no village race (user 2026-12-01): picked from the "Other (no race)" tab; a character with
// such a look has NO village race (WBC3_NO_RACE) — neutral to every village, on every peer (read from the ref text).
export const WBC3_OTHER_GROUPS = ['Fliers', 'Dragons', 'Siege', 'Temples', 'Harmless Animals'];
export const WBC3_NO_RACE = 'none';
export const WBC3_OTHER_TAB = 'Other (no race)';
export const WBC3_ANIM_SUFFIX = { idle: '', walk: 'w', attack: 'a', cast: 'c', death: 'd', fidget: 'f', special: 's', info: 'i' };

export const isWbc3Ref = (id) => typeof id === 'string' && id.startsWith(WBC3_PREFIX);
/** 'wbc3:Knights/Knight Hero' → { race: 'Knights', unit: 'Knight Hero' } or null. */
export function parseWbc3Ref(id) {
  if (!isWbc3Ref(id)) return null;
  const rest = id.slice(WBC3_PREFIX.length), i = rest.indexOf('/');
  if (i <= 0 || i === rest.length - 1 || rest.includes('..')) return null;
  return { race: rest.slice(0, i), unit: rest.slice(i + 1) };
}
export const wbc3RefOf = (race, unit) => `${WBC3_PREFIX}${race}/${unit}`;

// id → unit, built once per catalog object.
const _index = new WeakMap();
function indexOf(cat) {
  if (!cat || typeof cat !== 'object') return new Map();
  let m = _index.get(cat);
  if (!m) { m = new Map((Array.isArray(cat.units) ? cat.units : []).filter(u => u && u.id).map(u => [u.id, u])); _index.set(cat, m); }
  return m;
}
/** The catalog unit of a ref, or null (unknown ref / no catalog → the caller keeps the default look). */
export const wbc3Unit = (cat, id) => (isWbc3Ref(id) ? indexOf(cat).get(id) || null : null);
export const wbc3Known = (cat, id) => !!wbc3Unit(cat, id);
/** The race a valid ref gives ('' for an unknown ref — the base character's race then applies). */
export const wbc3RaceOf = (cat, id) => wbc3Unit(cat, id)?.race || '';
/** The race written IN the ref string ('wbc3:Undead/Liche' → 'Undead'), no catalog: what the village rules read, so two
 *  peers with different catalog builds still agree (determinism, 2026-12-01). villages.js raceOfHero ignores a race
 *  that is not a village race. */
export function wbc3RefRace(id) {
  const r = parseWbc3Ref(id);
  if (!r) return '';
  // an "Other" folder: no race at all — 'none' (truthy, so the base character's race does NOT come back; villages.js
  // raceOfHero knows no such race → neutral)
  return WBC3_OTHER_GROUPS.includes(r.race) ? WBC3_NO_RACE : r.race;
}
/** Repo-relative sheet path of one animation of a unit, or null. */
export function wbc3SheetPath(u, anim) {
  if (!u || !u.anims || !u.anims[anim]) return null;
  const file = u.files?.[anim] || `${u.name} - ${anim} [${u.code}${WBC3_ANIM_SUFFIX[anim] ?? ''}].png`;
  return `${u.dir}/${file}`;
}
// Voice file kind → the sound bank's kind (sprites.js createSoundBank: select / ready / order on a tap, deathblow, spell).
const WBC3_SOUND_KIND = { Select: 'select', Ready: 'ready', Order: 'order', Deathblow: 'deathblow', Conversion: 'conversion', Spell: 'spell', Mana: 'spell' };
/** A unit's voice (catalog sdir / snd / spre, tools/wbc3-catalog-build.mjs) as a resources `sounds` block:
 *  { select: [{ path, quote? }], ready, order, deathblow, conversion, spell }; {} without voice files. */
export function wbc3Sounds(u) {
  const out = {};
  if (!u || !Array.isArray(u.snd) || !u.sdir) return out;
  const pre = u.spre || u.sdir.slice(u.sdir.lastIndexOf('/') + 1);
  for (const f of u.snd) {
    const m = /^([A-Za-z]+)(?: \d+)?(?: - (.+?))?\.[A-Za-z0-9]+$/.exec(f);
    const kind = m && WBC3_SOUND_KIND[m[1]];
    if (!kind) continue;
    (out[kind] ||= []).push({ path: `assets/Sounds/${u.sdir}/${pre} - ${f}`, ...(m[2] ? { quote: m[2] } : {}) });
  }
  return out;
}
/** frames.json-shaped grids of every sheet of a unit: { path: { cols, rows, fps, kind } } (sprites.js uses them when
 *  frames.json is not loaded / lacks the sheet). */
export function wbc3Grids(u) {
  const out = {};
  for (const [anim, g] of Object.entries(u?.anims || {})) {
    const p = wbc3SheetPath(u, anim);
    if (p && Array.isArray(g)) out[p] = { cols: g[0], rows: g[1], fps: g[2] || 0, kind: anim === 'info' ? 'info' : 'unit-8dir' };
  }
  return out;
}
/** A `resources` block (assets/resources_schema.json shape) for a ref, or null: what resourcesFor() / Godot
 *  DataLoader.resources_of() hand the unit animator; its voice from the catalog (wbc3Sounds). */
export function wbc3Resources(cat, id) {
  const u = wbc3Unit(cat, id);
  if (!u) return null;
  const sprites = {};
  for (const anim of Object.keys(u.anims || {})) { const p = wbc3SheetPath(u, anim); if (p) sprites[anim] = { path: p }; }
  if (!sprites.idle && sprites.walk) sprites.idle = sprites.walk;
  return { source: 'warlords3_battlecry', wbc3_name: u.name, wbc3_code: u.code, wbc3_race: u.race, ...(u.group ? { wbc3_group: u.group } : {}), wbc3_ref: u.id, hero: !!u.hero, sprites, sounds: wbc3Sounds(u) };
}
/** The picker's groups: [{ race, units: [unit…] }] in catalog race order, heroes first then by name. */
export function wbc3Groups(cat) {
  const races = Array.isArray(cat?.races) ? cat.races : [];
  const units = Array.isArray(cat?.units) ? cat.units : [];
  const order = (a, b) => (b.hero ? 1 : 0) - (a.hero ? 1 : 0) || a.name.localeCompare(b.name);
  const other = units.filter(u => !u.race).sort((a, b) => String(a.group).localeCompare(String(b.group)) || order(a, b));
  return [...races.map(race => ({ race, units: units.filter(u => u.race === race).sort(order) })),
    { race: WBC3_OTHER_TAB, other: true, units: other }].filter(g => g.units.length);
}
/** A name suggestion for a pick: a person name of its race (GameModels races person_names, copied into the catalog),
 *  + " the <Unit>" for a plain unit. `taken`: names already in the profile; `rnd`: random source. */
export function wbc3NameSuggestion(cat, id, taken = new Set(), rnd = Math.random) {
  const u = wbc3Unit(cat, id);
  if (!u) return '';
  const key = u.race || 'Other';   // an "Other (no race)" pick: the generic pool
  const names = (cat.names && Array.isArray(cat.names[key]) && cat.names[key].length) ? cat.names[key] : ['Arin', 'Bel', 'Cora', 'Dace', 'Eda', 'Finn'];
  const title = u.hero ? '' : ` the ${u.name.replace(/\s*\(variant \d+\)$/, '')}`;
  for (let i = 0; i < 30; i++) {
    const n = `${names[Math.floor(rnd() * names.length)]}${title}`.slice(0, 40);
    if (!taken.has(n)) return n;
  }
  return `${names[0]}${title} ${Math.floor(rnd() * 90 + 10)}`.slice(0, 40);
}
