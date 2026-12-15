#!/usr/bin/env node
// Build game/js/wbc3_units.json — the WBC3 unit / hero LOOK catalog of the new-character picker (user 2026-12-01).
// Source: assets/frames.json (every sheet under assets/Sprites/Units/<Race>/<Unit>/) + the media root (asset-root.mjs)
// to prove each listed sheet exists. Pool: every unit folder of the 16 village races (GameModels races wbc3_race) with a
// walk sheet and an idle or attack sheet. Per unit: id (wbc3:<Race>/<Unit>), race, name, code, hero, dir, and per
// animation [cols, rows, fps] (file names follow "<Unit> - <anim> [<code><suffix>].png"; exceptions in `files`).
// The sheets are NOT copied anywhere: the browser / phone load them on demand from /assets/.
//
//   node tools/wbc3-catalog-build.mjs            # write the catalog
//   node tools/wbc3-catalog-build.mjs --check    # exit 1 when the committed catalog is stale (or a sheet is missing)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mediaPath, MEDIA } from '../asset-root.mjs';
import { WBC3_ANIM_SUFFIX, WBC3_OTHER_GROUPS, wbc3RefOf } from '../js/wbc3.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(GAME, '..');
export const CATALOG_FILE = path.join(GAME, 'js', 'wbc3_units.json');
const ANIMS = Object.keys(WBC3_ANIM_SUFFIX);
// Name suggestions of an "Other (no race)" pick (user 2026-12-01: a generic pool).
const GENERIC_NAMES = ['Ash', 'Bram', 'Corin', 'Dara', 'Ember', 'Fen', 'Gale', 'Hollis', 'Iris', 'Jory', 'Kestrel', 'Lark', 'Moss', 'Nell', 'Orrin', 'Pip', 'Quill', 'Rook', 'Sable', 'Thorn'];

// The unit's voice (user 2026-12-01: a picked look must speak too): the first folder of these holding sound files —
// assets/Sounds/Units/<Race>/<Unit>, then Heroes/<Race>/<Unit> (a "(variant n)" unit also tries its base name); a hero
// without its own voice gets one of the 8 Default Hero Voices (by its ref, so it never changes). Per unit in the catalog:
// sdir (under assets/Sounds/), snd (file names minus the "<prefix> - " head), spre (that prefix when it is not the folder name).
const SOUND_RE = /\.(wav|ogg|mp3)$/i;
export function listSoundDir(rel) { try { return fs.readdirSync(mediaPath(rel)).filter(f => SOUND_RE.test(f)).sort(); } catch { return []; } }
export function unitVoice(folder, name, hero, ref, ls = listSoundDir) {
  const base = name.replace(/\s*\(variant \d+\)$/, '');
  const dirs = [`Units/${folder}/${name}`, `Units/${folder}/${base}`, `Heroes/${folder}/${name}`, `Heroes/${folder}/${base}`];
  if (hero) { let h = 0; for (const ch of ref) h = (h * 31 + ch.charCodeAt(0)) >>> 0; dirs.push(`Heroes/Default Heroes/Default Hero Voice ${h % 8}`); }
  for (const d of dirs) {
    const files = ls(`assets/Sounds/${d}`);
    if (!files.length) continue;
    const pre = d.slice(d.lastIndexOf('/') + 1);
    const heads = new Set(files.map(f => f.split(' - ')[0]));
    const spre = heads.size === 1 ? [...heads][0] : pre;
    const snd = files.filter(f => f.startsWith(`${spre} - `)).map(f => f.slice(spre.length + 3));
    if (snd.length) return { sdir: d, snd, ...(spre !== pre ? { spre } : {}) };
  }
  return null;
}

export function buildWbc3Catalog({ frames, races, names, exists = (rel) => fs.existsSync(mediaPath(rel)), ls = listSoundDir }) {
  const byUnit = new Map();
  for (const [p, g] of Object.entries(frames)) {
    const m = /^assets\/Sprites\/Units\/([^/]+)\/([^/]+)\/([^/]+\.png)$/.exec(p);
    if (!m || !(races.includes(m[1]) || WBC3_OTHER_GROUPS.includes(m[1]))) continue;
    const anim = g?.animation;
    if (!ANIMS.includes(anim)) continue;
    const key = `${m[1]}/${m[2]}`;
    if (!byUnit.has(key)) byUnit.set(key, { race: m[1], name: m[2], sheets: {} });
    byUnit.get(key).sheets[anim] = { file: m[3], g };
  }
  const units = [], skipped = [], missing = [];
  for (const [key, x] of [...byUnit.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const s = x.sheets;
    if (!s.walk || !(s.idle || s.attack)) { skipped.push(`${key} (no walk + idle/attack)`); continue; }
    const codeOf = (anim) => { const mm = /\[([A-Za-z0-9]+)\]\.png$/.exec(s[anim]?.file || ''); if (!mm) return null; const sfx = WBC3_ANIM_SUFFIX[anim]; return sfx && mm[1].endsWith(sfx) ? mm[1].slice(0, -sfx.length) : mm[1]; };
    const code = codeOf('idle') || codeOf('walk');
    const dir = `assets/Sprites/Units/${key}`;
    const anims = {}, files = {};
    let bad = false;
    for (const anim of ANIMS) {
      if (!s[anim]) continue;
      const rel = `${dir}/${s[anim].file}`;
      if (!exists(rel)) { missing.push(rel); if (anim === 'walk' || anim === 'idle') bad = true; continue; }
      anims[anim] = [s[anim].g.cols | 0, s[anim].g.rows | 0, s[anim].g.fps | 0];
      if (s[anim].file !== `${x.name} - ${anim} [${code}${WBC3_ANIM_SUFFIX[anim]}].png`) files[anim] = s[anim].file;
    }
    if (bad) { skipped.push(`${key} (walk/idle sheet missing on disk)`); continue; }
    const other = WBC3_OTHER_GROUPS.includes(x.race);   // "Other (no race)": race '' + its folder as the group
    const hero = /\bHero\b/.test(x.name), id = wbc3RefOf(x.race, x.name);
    units.push({ id, race: other ? '' : x.race, ...(other ? { group: x.race } : {}), name: x.name, code, hero, dir, anims, ...(Object.keys(files).length ? { files } : {}), ...(unitVoice(x.race, x.name, hero, id, ls) || {}) });
  }
  const usedRaces = races.filter(r => units.some(u => u.race === r));
  return {
    catalog: {
      format: 'chaosd6.wbc3-units/1',
      about: 'WBC3 hero / unit looks a new character may pick (look + race only; stats follow the character rules). Built by game/tools/wbc3-catalog-build.mjs from assets/frames.json — do not edit by hand. Sheets load on demand from /assets/.',
      races: usedRaces,
      other_groups: WBC3_OTHER_GROUPS.filter(g => units.some(u => u.group === g)),
      names: { ...Object.fromEntries(usedRaces.map(r => [r, (names[r] || []).slice(0, 12)])), Other: GENERIC_NAMES },
      units,
    },
    skipped, missing,
  };
}

export function readSources() {
  const frames = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'frames.json'), 'utf8'));
  const gm = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'gamemodels', 'catalog.json'), 'utf8'));
  const raceDefs = Object.values(gm.races || {}).filter(r => r?.wbc3_race);
  const races = raceDefs.map(r => r.wbc3_race);
  const names = Object.fromEntries(raceDefs.map(r => [r.wbc3_race, Array.isArray(r.person_names) ? r.person_names : []]));
  return { frames, races, names };
}
// Compact, one unit per line (small for the phone bundle, still diff-able).
export const catalogText = ({ units, ...head }) => `${JSON.stringify(head).slice(0, -1)},"units":[\n${units.map(u => JSON.stringify(u)).join(',\n')}\n]}\n`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // No media checkout (CI / phone): trust frames.json, say so.
  const haveMedia = fs.existsSync(mediaPath('assets/Sprites/Units'));
  if (!haveMedia) console.log('[wbc3] WARN no media root with Sprites/Units — sheets not checked on disk');
  const { catalog, skipped, missing } = buildWbc3Catalog({ ...readSources(), ...(haveMedia ? {} : { exists: () => true }) });
  const text = catalogText(catalog);
  console.log(`[wbc3] media root ${MEDIA.root} (${MEDIA.via})`);
  console.log(`[wbc3] ${catalog.units.length} units (${catalog.units.filter(u => u.hero).length} heroes, ${catalog.units.filter(u => u.snd).length} with a voice) in ${catalog.races.length} races, ${text.length} bytes; skipped ${skipped.length}${skipped.length ? `: ${skipped.join(', ')}` : ''}`);
  if (missing.length) console.log(`[wbc3] ${missing.length} listed sheets missing on disk (left out): ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ' …' : ''}`);
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(CATALOG_FILE) ? fs.readFileSync(CATALOG_FILE, 'utf8') : '';
    if (cur !== text) { console.log(`[wbc3] FAIL ${path.relative(ROOT, CATALOG_FILE)} is stale — run node tools/wbc3-catalog-build.mjs`); process.exit(1); }
    console.log('[wbc3] catalog up to date');
  } else {
    fs.writeFileSync(CATALOG_FILE, text);
    console.log(`[wbc3] wrote ${path.relative(ROOT, CATALOG_FILE)}`);
  }
}
