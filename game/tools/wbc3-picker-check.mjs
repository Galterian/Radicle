// Oracles for the WBC3 hero / unit look picker of new characters (user 2026-12-01; js/wbc3.js, js/wbc3_units.json,
// wbc3-catalog.mjs, profile.mjs, sprites.js lookUsable, peer.mjs heroRaceOf).
//   node tools/wbc3-picker-check.mjs   → "all wbc3 picker checks passed (N)" / exit 1
// Also writes tools/out/wbc3-pack-missing.txt: the catalog's sheets the phone pack manifest (godot/assets_manifest.json)
// does not list — the OCI /pack/ needs them for the phone to show those looks (see the printed upload hint).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as P from '../profile.mjs';
import * as W from '../js/wbc3.js';
import { buildWbc3Catalog, readSources, catalogText, CATALOG_FILE } from './wbc3-catalog-build.mjs';
import { mediaPath } from '../asset-root.mjs';
import { lookRaceOf, lookKnown, loadWbc3Catalog } from '../wbc3-catalog.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(GAME, '..');
const dataDir = path.join(ROOT, 'data');
let fails = 0, n = 0;
const ok = (cond, msg) => { n++; if (!cond) { fails++; console.log(`FAIL ${msg}`); } };
const throwsMsg = (fn, re, msg) => { try { fn(); ok(false, `${msg}: did not throw`); } catch (e) { ok(re.test(e.message), `${msg}: ${e.message}`); } };

// 1. Catalog build: committed file current; every listed sheet = an existing file + a frames.json entry of that grid.
const src = readSources();
const haveMedia = fs.existsSync(mediaPath('assets/Sprites/Units'));
const built = buildWbc3Catalog({ ...src, ...(haveMedia ? {} : { exists: () => true }) });
const cat = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
ok(fs.readFileSync(CATALOG_FILE, 'utf8') === catalogText(built.catalog), 'js/wbc3_units.json is current (node tools/wbc3-catalog-build.mjs)');
ok(cat.format === 'chaosd6.wbc3-units/1' && cat.units.length >= 150, `catalog: ${cat.units.length} units`);
ok(cat.races.length === 16 && cat.races.every(r => src.races.includes(r)), `16 village races: ${cat.races}`);
ok(cat.races.filter(r => cat.units.some(u => u.race === r && u.hero)).length >= 15, 'a hero in (almost) every race (Plaguelords has none in WBC3)');
ok(fs.statSync(CATALOG_FILE).size < 130_000, `the catalog stays small (${fs.statSync(CATALOG_FILE).size} bytes; ~50 KB of it the voice file names, 2026-12-01)`);
const ids = new Set();
const sheetsAll = [];
let badFile = [], badFrame = [];
for (const u of cat.units) {
  ok(!ids.has(u.id) && W.parseWbc3Ref(u.id)?.race === (u.race || u.group) && W.parseWbc3Ref(u.id)?.unit === u.name, `stable unique ref ${u.id}`);
  ids.add(u.id);
  ok(!!u.anims.walk && (!!u.anims.idle || !!u.anims.attack), `${u.id}: walk + idle/attack`);
  for (const [anim, g] of Object.entries(u.anims)) {
    const p = W.wbc3SheetPath(u, anim);
    sheetsAll.push(p);
    if (haveMedia && !fs.existsSync(mediaPath(p))) badFile.push(p);
    const f = src.frames[p];
    if (!f || f.cols !== g[0] || f.rows !== g[1]) badFrame.push(p);
  }
  // its voice (user 2026-12-01: a picked look speaks): files on disk, and in the pack gap list below like the sheets
  for (const list of Object.values(W.wbc3Sounds(u))) for (const x of list) {
    sheetsAll.push(x.path);
    if (haveMedia && !fs.existsSync(mediaPath(x.path))) badFile.push(x.path);
  }
}
ok(!badFile.length, `every sheet exists in the media root (${haveMedia ? 'checked' : 'NO media root — skipped'}): ${badFile.slice(0, 5)}`);
ok(!badFrame.length, `every sheet has its frames.json grid: ${badFrame.slice(0, 5)}`);
{ // the voice of a pick: its own lines with their quotes; a hero without one speaks with a default hero voice; the Reaper is mute
  const so = W.wbc3Resources(cat, 'wbc3:Dark Elves/Sorceror').sounds;
  ok(so.select?.some(x => x.quote === 'Beware!' && x.path === 'assets/Sounds/Units/Dark Elves/Sorceror/Sorceror - Select 1 - Beware!.wav') && so.ready?.length && so.order?.length, `a unit's voice: ${JSON.stringify(so.select?.[0])}`);
  ok(/^assets\/Sounds\/Heroes\/Default Heroes\/Default Hero Voice \d\//.test(W.wbc3Resources(cat, 'wbc3:Empire/Empire Hero').sounds.select?.[0]?.path || ''), 'a hero without its own voice: a default hero voice');
  ok(cat.units.filter(u => !Object.keys(W.wbc3Sounds(u)).length).length <= 2, `looks without a voice: ${cat.units.filter(u => !Object.keys(W.wbc3Sounds(u)).length).map(u => u.id)}`);
}
const kh = W.wbc3Resources(cat, 'wbc3:Knights/Knight Hero');
ok(kh && kh.wbc3_race === 'Knights' && kh.hero && /Knight Hero - walk \[\w+w\]\.png$/.test(kh.sprites.walk.path) && kh.sprites.idle && kh.sprites.attack, `resources of a pick: ${JSON.stringify(kh?.sprites?.walk)}`);
ok(Object.keys(W.wbc3Grids(W.wbc3Unit(cat, 'wbc3:Knights/Knight Hero'))).every(p => src.frames[p]), 'grids are keyed like frames.json');
ok(W.wbc3Groups(cat).length === 17 && W.wbc3Groups(cat).every(g => g.units.length && (g.units[0].hero || !g.units.some(u => u.hero))), 'picker groups by race, heroes first');

// 2. createCharacter with a WBC3 pick: look + race from the pick, everything else from the character rules.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-wbc3-'));
const file = path.join(dir, 'profile.json');
const pc = P.loadCatalog(dataDir);
ok(pc.wbc3 && pc.wbc3.units.length === cat.units.length, 'the profile catalogue carries the WBC3 catalog');
const d = P.newDraft(pc);
const statsBefore = structuredClone(d.stats), baseBefore = d.base_character;
d.resources = { kind: 'wbc3', id: 'wbc3:Undead/Liche' };
d.race = 'Knights';   // the client's word does not count
d.locked = true;      // nor does a client "locked" (it would skip the catalog check)
d.name = W.wbc3NameSuggestion(cat, 'wbc3:Undead/Liche', new Set(), () => 0);
ok(d.name === `${cat.names.Undead[0]} the Liche`, `name suggestion of a unit: ${d.name}`);
ok(W.wbc3NameSuggestion(cat, 'wbc3:Orcs/Orc Hero', new Set(), () => 0) === cat.names.Orcs[0], 'a hero gets a plain race name');
ok(P.validateCharacter({ ...d, locked: false }, pc).length === 0, `valid draft: ${P.validateCharacter({ ...d, locked: false }, pc)}`);
P.updateProfile(p => P.createCharacter(p, d, pc), file);
let c = P.characterOf(P.loadProfile(file), d.id);
ok(c && c.resources.kind === 'wbc3' && c.resources.id === 'wbc3:Undead/Liche', 'the pick is stored as the look ref');
ok(c?.race === 'Undead', `race from the catalog, not the client: ${c?.race}`);
ok(JSON.stringify(c?.stats) === JSON.stringify(statsBefore) && c.base_character === baseBefore && c.locked, 'stats / base character untouched by the pick, locked');
ok(P.profileEnv(file, c).CHARACTER_ID === baseBefore, 'the peer still plays the base character (rules), only the look changes');
// 3. Stats rules unchanged with a pick.
ok(P.LIMITS.STAT_SUM === 40 && P.LIMITS.STAT_MIN === 1 && P.LIMITS.STAT_MAX === 30, 'stat limits unchanged');
const bad = P.newDraft(pc); bad.resources = { kind: 'wbc3', id: 'wbc3:Orcs/Orc Hero' }; bad.stats.will += 1;
throwsMsg(() => P.createCharacter(P.loadProfile(file), bad, pc), /sum to 40/, 'Σ ≠ 40 still refused with a WBC3 pick');
const hi = P.newDraft(pc); hi.resources = { kind: 'wbc3', id: 'wbc3:Orcs/Orc Hero' }; hi.stats = { vitality: 31, world: 3, matter: 3, will: 3 };
throwsMsg(() => P.createCharacter(P.loadProfile(file), hi, pc), /1–30/, 'a stat over 30 still refused');
// 4. Unknown refs: refused at creation; a created character whose ref left the catalog keeps a usable deck + default look.
const unk = P.newDraft(pc); unk.resources = { kind: 'wbc3', id: 'wbc3:Knights/No Such Unit' };
throwsMsg(() => P.createCharacter(P.loadProfile(file), unk, pc), /unknown WBC3 unit/, 'unknown ref refused at creation');
const unk2 = P.newDraft(pc); unk2.resources = { kind: 'wbc3', id: 'wbc3:../../etc/passwd' };
throwsMsg(() => P.createCharacter(P.loadProfile(file), unk2, pc), /unknown WBC3 unit/, 'a path-like ref refused');
const pcGone = { ...pc, wbc3: { races: [], units: [] } };
const c2 = P.characterOf(P.loadProfile(file), d.id);
ok(P.validateCharacter(c2, pcGone).length === 0, `a locked character whose look left the catalog stays valid: ${P.validateCharacter(c2, pcGone)}`);
ok(W.wbc3Resources(cat, 'wbc3:Knights/No Such Unit') === null && W.wbc3RaceOf(cat, 'wbc3:Knights/No Such Unit') === '', 'unknown ref → no resources, no race');
ok(lookRaceOf('wbc3:Undead/Liche') === 'Undead' && lookRaceOf('char_pride_guardian') === '' && lookRaceOf(undefined) === '' && lookRaceOf('wbc3:bad') === '', 'Node lookRaceOf (peer.mjs heroRaceOf)');
// Determinism (2026-12-01): the race feeds village reputation → traps / towers in the resolver. It must come from the ref
// STRING (same on every peer whatever catalog build it has) and from fields no transport drops.
ok(lookRaceOf('wbc3:Knights/Unit Not In This Catalog') === 'Knights' && W.wbc3RefRace('wbc3:Knights/Unit Not In This Catalog') === 'Knights', 'race from the ref string, not the catalog');
const wcat = fs.readFileSync(path.join(GAME, 'wbc3-catalog.mjs'), 'utf8');
ok(/export const lookRaceOf = \(id\) => wbc3RefRace\(id\);/.test(wcat), 'lookRaceOf never consults the catalog');
// "Other (no race)" (user 2026-12-01): Fliers, Dragons, Siege, Temples, Harmless Animals — no village race, neutral.
{
  const other = cat.units.filter(u => !u.race);
  ok(JSON.stringify(cat.other_groups) === JSON.stringify(W.WBC3_OTHER_GROUPS) && other.length >= 25 && other.every(u => W.WBC3_OTHER_GROUPS.includes(u.group)), `Other groups: ${cat.other_groups} (${other.length} units)`);
  ok(cat.units.filter(u => u.race).every(u => !u.group && cat.races.includes(u.race)), 'race units carry their race, no group');
  ok(!cat.units.some(u => /^(Summons|Misc)$/.test(W.parseWbc3Ref(u.id)?.race)), 'no Summons / Misc folders');
  ok(['wbc3:Dark Dwarves/Flame Cannon', 'wbc3:Dwarves/Ballista', 'wbc3:Empire/The Lion Throne'].every(id => W.wbc3Unit(cat, id)?.race), 'war machines in race folders stay, with their race');
  const g = W.wbc3Groups(cat).at(-1);
  ok(g.other && g.race === W.WBC3_OTHER_TAB && g.units.length === other.length, 'the last picker tab is "Other (no race)"');
  for (const id of ['wbc3:Fliers/Griffon', 'wbc3:Dragons/Fire Dragon', 'wbc3:Siege/Catapult', 'wbc3:Temples/Fire Elemental', 'wbc3:Harmless Animals/Sheep']) {
    ok(W.wbc3Known(cat, id) && W.wbc3RefRace(id) === W.WBC3_NO_RACE && lookRaceOf(id) === W.WBC3_NO_RACE, `${id}: known, race 'none' from the ref text`);
    // = peer.mjs heroRaceOf: lookRaceOf(resources_id) || base race → 'none' never falls back to the base character's race
    ok((lookRaceOf(id) || 'Daemons') === 'none', `${id}: the base character's race does not come back`);
  }
  ok(W.wbc3RefRace('wbc3:Fliers/Not In Any Catalog') === 'none', 'no race even for a unit this catalog lacks (ref text only)');
  const sug = W.wbc3NameSuggestion(cat, 'wbc3:Fliers/Griffon', new Set(), () => 0);
  ok(sug === `${cat.names.Other[0]} the Griffon` && cat.names.Other.length >= 10, `generic name pool: ${sug}`);
  const V = await import('../js/villages.js');
  V.setVillageCatalog(JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'gamemodels', 'catalog.json'), 'utf8')));
  ok(V.raceOfHero('none') === null && V.heroAlignment([], 'peer:x', 'none') === 50, 'villages: no race → neutral alignment 50');
  ok(V.raceOfHero('Undead') && V.heroAlignment([], 'peer:x', 'Undead') !== 50, 'villages: a race still counts');
  const dd = P.newDraft(pc); dd.resources = { kind: 'wbc3', id: 'wbc3:Dragons/Fire Dragon' }; dd.race = 'Knights';
  P.updateProfile(p => P.createCharacter(p, dd, pc), file);
  const cd = P.characterOf(P.loadProfile(file), dd.id);
  ok(cd?.race === 'none' && cd.resources.id === 'wbc3:Dragons/Fire Dragon', `an Other pick is created with race none: ${cd?.race}`);
  const rend = fs.readFileSync(path.join(GAME, 'js', 'renderer.js'), 'utf8');
  ok(rend.includes('/^wbc3:Dragons\\//.test('), 'a picked dragon stands twice as tall (renderer)');
}
const G = await import('../gun-member.mjs');
ok(G.GUN_MEMBER_CORE.includes('resources_id') && G.GUN_MEMBER_CORE.includes('character_id') && !G.GUN_MEMBER_OPTIONAL.includes('resources_id'), 'Gun keeps resources_id + character_id as core fields');
{
  const snap = { gun_v: 2, peer_id: 'peer:x', name: 'X', alliance: 'player', character_id: 'char_pride_guardian', tile_q: 1, tile_r: 2, life: 4, life_max: 4, turn: 3, round: 1, action: 9, phase: 'planning', last_seen: 1,
    resources_id: 'wbc3:Undead/Liche', team_name: 'x'.repeat(900), multiaddrs_csv: Array.from({ length: 40 }, (_, i) => `/ip4/10.0.0.${i}/tcp/4001/p2p/12D3KooW${'a'.repeat(44)}`).join(','), source_id: 's'.repeat(300) };
  const r = G.slimMemberRecord(snap);
  ok(r.rec.resources_id === 'wbc3:Undead/Liche' && r.rec.character_id === 'char_pride_guardian' && r.dropped.length > 0, `an over-size Gun record still carries the look ref (dropped ${r.dropped.join(', ')})`);
}
const peerSrc = fs.readFileSync(path.join(GAME, 'peer.mjs'), 'utf8');
// every village rule call in peer.mjs gets its race from heroRaceOf (resources_id + character_id) or my own MY_RACE / myLookRace
let raceCalls = 0;
const badCalls = [];
const resStart = peerSrc.indexOf('async function doResolution()'), resEnd = peerSrc.indexOf('const stateHash = digestObj(regionState)');
let resCalls = 0; const resBad = [];
for (const m of peerSrc.matchAll(/\b(villageRep|heroAlignment)\(/g)) {
  // the argument list of this call (balanced parentheses)
  let i = m.index + m[0].length, d = 1; const st = i;
  while (i < peerSrc.length && d) { if (peerSrc[i] === '(') d++; else if (peerSrc[i] === ')') d--; i++; }
  const args = peerSrc.slice(st, i - 1); raceCalls++;
  if (/^function|^\s*seed\b/.test(args)) continue;
  if (!/(heroRaceOf\([^()]*\)|revealRaceOf\([^()]*\)|MY_RACE|myLookRace\(\))\s*$/.test(args.trim())) badCalls.push(`${m[1]}(${args.slice(0, 80)})`);
  // JOIN-RACE (2026-12-01): inside the resolver the race comes from the action records (revealRaceOf), never the snapshot alone
  if (m.index > resStart && m.index < resEnd) { resCalls++; if (!/(revealRaceOf\([^()]*\)|MY_RACE)\s*$/.test(args.trim())) resBad.push(`${m[1]}(${args.slice(0, 80)})`); }
}
ok(raceCalls >= 10 && !badCalls.length, `every villageRep / heroAlignment call (${raceCalls}) takes heroRaceOf / revealRaceOf / MY_RACE / myLookRace: ${badCalls.slice(0, 3).join(' | ')}`);
ok(resStart > 0 && resEnd > resStart && resCalls >= 1 && !resBad.length, `every resolver villageRep / heroAlignment call (${resCalls}) takes the record-carried race (revealRaceOf; MY_RACE = my own, what my records state): ${resBad.slice(0, 3).join(' | ')}`);
{
  // the record path: payload fields, the resolver record, the precedence own record → unit's owner_race → snapshot
  const C = await import('../wbc3-catalog.mjs');
  ok(JSON.stringify(C.raceRecordFields({ hero: true, race: 'Undead' })) === '{"race":"Undead"}', 'a hero states its race');
  ok(JSON.stringify(C.raceRecordFields({ hero: true, race: '' })) === '{"race":""}', 'a hero with no race still states it (empty string, not absent)');
  ok(JSON.stringify(C.raceRecordFields({ ownerRace: 'Orc' })) === '{"owner_race":"Orc"}' && JSON.stringify(C.raceRecordFields({ ownerRace: null })) === '{}', 'a led unit states its leader race; none known → no field');
  ok(JSON.stringify(C.raceRecordFields({ hero: true, race: 'x'.repeat(99) })).length < 60, 'race strings are capped');
  const pr = C.payloadRaceFields({ race: 'Human', owner_race: 7 });
  ok(pr.race === 'Human' && pr.ownerRace === null, 'payloadRaceFields keeps strings only');
  ok(C.payloadRaceFields({}).race === null && C.payloadRaceFields(null).ownerRace === null, 'payloadRaceFields of an old payload = not stated');
  const recs = [{ actor: 'h1', race: 'Undead' }, { actor: 'u1', ownerRace: 'Human' }, { actor: 'u2', ownerRace: 'Orc' }, { actor: 'h3', race: '' }];
  ok(C.recordRaceOf(recs, 'h1', 'u1') === 'Undead', "the hero's own record beats its unit's owner_race");
  ok(C.recordRaceOf(recs, 'h2', 'u2') === 'Orc', "a hero with no record: its moving unit's owner_race");
  ok(C.recordRaceOf(recs, 'h3') === '', 'an empty stated race is a stated race (no snapshot fallback)');
  ok(C.recordRaceOf(recs, 'h9', 'u9') === null && C.recordRaceOf(null, 'h1') === null, 'no record → null (the resolver falls back to heroRaceOf)');
  // peer.mjs wiring: every record carries it, every resolver record reads it
  const rw = peerSrc.slice(peerSrc.indexOf('function revealWire('), peerSrc.indexOf('function revealWire(') + 400);
  ok(/r\.raceFields = myRaceFields\(\)/.test(rw) && /\.\.\.r\.raceFields/.test(rw), 'the reveal / fallback payload (revealWire) carries the race, fixed once per plan');
  ok(/type: 'evt_action_commit',[\s\S]{0,400}payload: \{ commitment: commitHash, [^\n]*\.\.\.myRaceFields\(\)/.test(peerSrc), 'the commit (standing orders) carries the race');
  ok(/function takeReveal\(env[\s\S]{0,1500}\.\.\.payloadRaceFields\(env\.payload\)/.test(peerSrc), 'takeReveal reads the race off the reveal record');
  ok(/standing: true, \.\.\.payloadRaceFields\(prev\.payload\)/.test(peerSrc), 'a standing order reads the race off its commit');
  ok(/\.\.\.payloadRaceFields\(myLastReveal\.raceFields \|\| myRaceFields\(\)\)/.test(peerSrc), 'my own reveal record (no self-echo) carries the same race');
  ok(/const revealRaceOf = \(hid, who, h\) => recordRaceOf\(revealsThisTurn, hid, who\) \?\? heroRaceOf\(h\);/.test(peerSrc), 'the resolver prefers the record, the snapshot only when no record says');
  ok(/OWNER_RACE: wild \? '' : MY_RACE/.test(peerSrc), 'a spawned companion knows its owner race');
  const mrf = peerSrc.slice(peerSrc.indexOf('function myRaceFields()'), peerSrc.indexOf('function myRaceFields()') + 500);
  ok(mrf.length > 100 && !/hand|deck|archive|card/i.test(mrf), 'the race record holds no hand / deck info');
}
ok(!/data\.characters\[[^\]]*\]\??\.race/.test(peerSrc.split('\n').filter(l => !/^const heroRaceOf = |^function myLookRace\(\) /.test(l)).join('\n')), 'no other peer.mjs code reads a race straight from the base character');
const slimPart = peerSrc.slice(peerSrc.indexOf('function currentStateSnapshot('), peerSrc.indexOf('if (slim) return s;'));
ok(/resources_id: myLookId\(\)/.test(slimPart), 'resources_id rides on the slim envelope snapshot too');
ok(/SHADOW_RESOURCES_ID: p\.resources_id/.test(peerSrc) && /function myLookId\(\) \{ return profileChar\?\.resources\?\.id \|\| process\.env\.SHADOW_RESOURCES_ID/.test(peerSrc), 'a hero shadow keeps the look ref of its hero (and so its race)');
const mainJs = fs.readFileSync(path.join(GAME, 'js', 'main.js'), 'utf8');
ok(/const heroRaceOfPeer = .*wbc3RefRace\(e\?\.resources_id\)/.test(mainJs), 'the browser derives the race the same way');
ok(lookKnown('wbc3:Undead/Liche') && !lookKnown('wbc3:Undead/Nope'), 'lookKnown');
ok(loadWbc3Catalog().units.length === cat.units.length, 'wbc3-catalog.mjs reads the shipped catalog');
// peer.mjs: the race falls back to the base character; resources_id never enters the state hash.
const peer = fs.readFileSync(path.join(GAME, 'peer.mjs'), 'utf8');
ok(/const heroRaceOf = \(p\) => lookRaceOf\(p\?\.resources_id\) \|\| data\.characters\[p\?\.character_id\]\?\.race \|\| '';/.test(peer), 'peer heroRaceOf: the pick, else the base race');
const rs = peer.slice(peer.indexOf('const regionState = revealsThisTurn'), peer.indexOf('const stateHash = digestObj(regionState)'));
ok(rs.length > 50 && !/resources|race|look/i.test(rs), 'the state hash input has no look / race field');
// 5. Browser fallback (sprites.js lookUsable): unknown or not-yet-loaded → default look.
const S = await import('../js/sprites.js');
ok(!S.lookUsable('wbc3:Undead/Liche') && S.lookUsable('char_pride_guardian') && !S.lookUsable(''), 'before the catalog loads a pick is not drawn (default look)');
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => (String(url) === W.WBC3_CATALOG_URL ? { ok: true, json: async () => cat } : { ok: false, json: async () => null });
await S.loadWbc3Catalog();
globalThis.fetch = realFetch;
ok(S.lookUsable('wbc3:Undead/Liche') && !S.lookUsable('wbc3:Undead/Nope'), 'after it loads: a known pick is drawn, an unknown one falls back');
ok(S.resourcesFor('wbc3:Undead/Liche')?.sprites?.walk?.path === W.wbc3SheetPath(W.wbc3Unit(cat, 'wbc3:Undead/Liche'), 'walk'), 'resourcesFor resolves a pick');
ok(S.resourcesFor('wbc3:Undead/Nope') === null, 'resourcesFor of an unknown pick = null');
// 6. Phone: the bundle ships the catalog only; the pack manifest gap is reported.
const stage = fs.readFileSync(path.join(GAME, 'tools', 'stage-mobile-bundle.mjs'), 'utf8');
ok(stage.includes("'js/wbc3_units.json'") && !/Sprites\/Units/.test(stage), 'the stage script ships the catalog, never sheets');
const DEST = path.join(ROOT, 'godot/android/plugins/nodejs_mobile/src/main/assets/nodejs-project');
if (fs.existsSync(DEST)) ok(!fs.existsSync(path.join(DEST, 'assets', 'Sprites')) && !fs.existsSync(path.join(DEST, 'js', 'Sprites')), 'no sprite sheets in the staged bundle');
const man = (() => { try { return new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'godot/assets_manifest.json'), 'utf8')).entries.map(e => e.path)); } catch { return null; } })();
if (man) {
  const gap = sheetsAll.filter(p => !man.has(p));
  fs.mkdirSync(path.join(GAME, 'tools', 'out'), { recursive: true });
  fs.writeFileSync(path.join(GAME, 'tools', 'out', 'wbc3-pack-missing.txt'), gap.map(p => p.slice('assets/'.length)).join('\n') + (gap.length ? '\n' : ''));
  console.log(`[wbc3] ${sheetsAll.length} catalog sheets, ${sheetsAll.length - gap.length} in the phone pack manifest, ${gap.length} not (listed in tools/out/wbc3-pack-missing.txt — the OCI /pack/ needs them for the phone: WBC3_ONLY=1 bash infra/oci/upload-asset-pack.sh)`);
}
fs.rmSync(dir, { recursive: true, force: true });
if (fails) { console.log(`${fails} of ${n} wbc3 picker checks FAILED`); process.exit(1); }
console.log(`all wbc3 picker checks passed (${n})`);
