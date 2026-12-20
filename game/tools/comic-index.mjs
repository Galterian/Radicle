// Comic index (2026-12-17): the 2560 "race meets race" comics of chaosD6-Resources (assets/Images/Comic/<folder>/ —
// page_01..06.png + page_01..06.json TTS files, written by the comic MCP in that repo) → game/comics-index.json, which
// js/comics.js picks from when a hero talks to a villager (peer.mjs comicFor). Rebuild after the comics change:
//   node tools/comic-index.mjs [--check]        (--check: exit 1 if the index on disk differs)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetFile } from '../asset-root.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'comics-index.json');
const probe = assetFile('Images/Comic/barbarian_meets_orc_quest_loot_the_dwarf_hold/page_01.json');
if (!probe) { console.error('comic-index: no comics under the media root (chaosD6-Resources assets/Images/Comic)'); process.exit(1); }
const DIR = path.resolve(path.dirname(probe), '..');
const comics = {}, agendas = {};
let n = 0, bad = 0;
for (const f of fs.readdirSync(DIR).sort()) {
  if (!f.includes('_meets_')) continue;
  const d = path.join(DIR, f);
  try { if (!fs.statSync(d).isDirectory()) continue; } catch { continue; }
  let p;
  try { p = JSON.parse(fs.readFileSync(path.join(d, 'page_01.json'), 'utf8')); } catch { bad++; continue; }
  const pages = Number(p.pages) || 6;
  if (![...Array(pages).keys()].every(i => fs.existsSync(path.join(d, `page_0${i + 1}.png`)) && fs.existsSync(path.join(d, `page_0${i + 1}.json`)))) { bad++; continue; }
  const pl = p.cast?.player, np = p.cast?.npc;
  if (!pl?.race || !np?.race || !p.type) { bad++; continue; }
  // the agenda pages (2026-12-20, comic-mcp agenda_pages.py): page_02/03.json "agenda" → the agenda comics of the NPC race
  const ag = [2, 3].map(i => { try { return JSON.parse(fs.readFileSync(path.join(d, `page_0${i}.json`), 'utf8')).agenda || ''; } catch { return ''; } });
  (comics[`${pl.race}|${np.race}`] ||= []).push([p.type, f, np.npc || '', np.behaviours?.persona || '', np.behaviours?.pattern || '', pages, ...(ag.some(Boolean) ? ag : [])]);
  for (const id of new Set(ag.filter(Boolean))) ((agendas[np.race] ||= {})[id] ||= []).push([pl.race, f, pages]);
  n++;
}
const out = JSON.stringify({ schema: 'chaosd6.comics_index/1', base: 'Images/Comic', count: n,
  note: 'built by tools/comic-index.mjs from chaosD6-Resources; row = [type, folder, npc id, npc persona, npc pattern, pages, agenda of page 2, agenda of page 3]; agendas = { npc race: { agenda id: [[hero race, folder, pages]] } }', comics, agendas }) + '\n';
// The hero portraits (2026-12-18): the comic MCP's hero_overlays.py writes Images/Comic/_hero/index.json (every portrait
// inked for every comic slot) → js/comic_portraits.json: what the character editor offers, what the comic viewer draws
// over a page, and the hero's face in the roster / hero card (js/comics.js heroPortraitFor).
const OUT2 = path.join(HERE, '..', 'js', 'comic_portraits.json');
let out2 = null;
try {
  const hi = JSON.parse(fs.readFileSync(path.join(DIR, '_hero', 'index.json'), 'utf8'));
  const races = {};
  for (const [id, p] of Object.entries(hi.portraits || {}).sort()) (races[p.race || 'other'] ||= []).push(id);
  out2 = JSON.stringify({ schema: 'chaosd6.comic_portraits/1', base: 'Images/Comic/_hero', count: Object.keys(hi.portraits || {}).length,
    note: 'built by tools/comic-index.mjs from chaosD6-Resources Images/Comic/_hero/index.json (tools/comic-mcp/hero_overlays.py)',
    slots: hi.slots || {}, portraits: hi.portraits || {}, races }) + '\n';
} catch { console.warn('comic-index: no Images/Comic/_hero/index.json (run hero_overlays.py portraits) — js/comic_portraits.json left as it is'); }
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  const cur2 = out2 && fs.existsSync(OUT2) ? fs.readFileSync(OUT2, 'utf8') : out2;
  const ok = cur === out && cur2 === out2;
  console.log(ok ? `comic-index: up to date (${n} comics)` : 'comic-index: OUT OF DATE — run node tools/comic-index.mjs');
  process.exit(ok ? 0 : 1);
}
fs.writeFileSync(OUT, out);
if (out2) { fs.writeFileSync(OUT2, out2); console.log(`comic-index: hero portraits → ${path.relative(process.cwd(), OUT2)} (${(out2.length / 1024).toFixed(0)} KB)`); }
console.log(`comic-index: ${n} comics in ${Object.keys(comics).length} race pairs, ${Object.values(agendas).reduce((k, x) => k + Object.keys(x).length, 0)} agenda pages${bad ? `, ${bad} incomplete skipped` : ''} → ${path.relative(process.cwd(), OUT)} (${(out.length / 1024).toFixed(0)} KB)`);
