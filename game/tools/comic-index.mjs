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
const comics = {};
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
  (comics[`${pl.race}|${np.race}`] ||= []).push([p.type, f, np.npc || '', np.behaviours?.persona || '', np.behaviours?.pattern || '', pages]);
  n++;
}
const out = JSON.stringify({ schema: 'chaosd6.comics_index/1', base: 'Images/Comic', count: n,
  note: 'built by tools/comic-index.mjs from chaosD6-Resources; row = [type, folder, npc id, npc persona, npc pattern, pages]', comics }) + '\n';
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  console.log(cur === out ? `comic-index: up to date (${n} comics)` : 'comic-index: OUT OF DATE — run node tools/comic-index.mjs');
  process.exit(cur === out ? 0 : 1);
}
fs.writeFileSync(OUT, out);
console.log(`comic-index: ${n} comics in ${Object.keys(comics).length} race pairs${bad ? `, ${bad} incomplete skipped` : ''} → ${path.relative(process.cwd(), OUT)} (${(out.length / 1024).toFixed(0)} KB)`);
