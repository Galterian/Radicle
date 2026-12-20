// NPC storylines + guilds (js/agendas.js, 2026-12-20): the pure parts, over the built GameModels catalog.
//   node tools/agendas-check.mjs   → "all agenda checks passed"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { npcStory, openAgendas, agendaById, agendaTier, fillAgenda, guildOfRole, guildName, guildRank, guildScores, masterOf, greetingOf, comicForAgenda, GUILDS, GREETINGS } from '../js/agendas.js';
import { AGENDA_KINDS, ROLES } from '../gamemodels.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const cat = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'assets', 'gamemodels', 'catalog.json'), 'utf8'));
let bad = 0;
const eq = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };

eq('catalog: 20 storylines per tier', [1, 2, 3].map(t => (cat.storylines?.[t] || []).length), [20, 20, 20]);
const st = npcStory(cat, 'seed-1', 'vil_3_4_r2');
eq('a story = one storyline of each tier', st.map(s => s.id.slice(3, 4)), ['1', '2', '3']);
eq('the story is seeded (same map + villager → same story)', npcStory(cat, 'seed-1', 'vil_3_4_r2').map(s => s.id), st.map(s => s.id));
const many = new Set(Array.from({ length: 60 }, (_, i) => npcStory(cat, 'seed-1', `vil_0_0_r${i}`)[0].id));
eq('villagers get different storylines (≥ 10 of 20 over 60 villagers)', many.size >= 10, true);
const open0 = openAgendas(st, new Set());
eq('open agendas: each storyline\'s first', open0.map(x => x.a.id), st.map(s => s.agendas[0].id));
const open1 = openAgendas(st, new Set([st[0].agendas[0].id, st[0].agendas[1].id]));
eq('done a, b → c is next', open1[0].a.id, st[0].agendas[2].id);
eq('a storyline done → it asks nothing more', openAgendas([st[0]], new Set(st[0].agendas.map(a => a.id))).length, 0);
eq('agendaById', agendaById(st, st[2].agendas[4].id)?.s.id, st[2].id);
eq('agendaTier', [agendaTier('ag_1_05_a'), agendaTier('ag_3_20_e')], [1, 3]);
eq('fillAgenda', fillAgenda('Help {village} reach {target}.', 'Ironfield'), 'Help Ironfield reach that place.');
// every agenda kind the data uses is one the engine checks (peer.mjs agendaMet), every goal value known
const kinds = new Set(Object.values(cat.storylines).flat().flatMap(s => s.agendas.map(a => a.kind)));
eq('agenda kinds ⊆ AGENDA_KINDS', [...kinds].filter(k => !AGENDA_KINDS[k]), []);
const peer = fs.readFileSync(path.join(HERE, '..', 'peer.mjs'), 'utf8');
const met = peer.slice(peer.indexOf('function agendaMet('), peer.indexOf('function agendaRaidKind('));
eq('agendaMet has a case for every kind', Object.keys(AGENDA_KINDS).filter(k => !met.includes(`case '${k}'`)), []);
// guilds: every NPC role but the siege engine has one; the Thieves' Guild = the Trap Seeker (decision 2026-12-20)
eq('every role (but siege) has a guild', ROLES.filter(r => r !== 'siege' && !guildOfRole(r)), []);
eq('trap seeker / wanderer → Thieves', [guildOfRole('trap_seeker'), guildOfRole('wanderer'), guildName('thieves')], ['thieves', 'thieves', "Thieves' Guild"]);
eq('guild names unique', new Set(Object.values(GUILDS).map(g => g.name)).size, Object.keys(GUILDS).length);
eq('guildScores = Σ tier', guildScores([{ g: 'wizards', t: 1 }, { g: 'wizards', t: 3 }, { g: 'smiths', t: 2 }]), { wizards: 4, smiths: 2 });
eq('ranks', [0, 1, 3, 6, 10, 15, 40].map(guildRank), ['', 'Initiate', 'Member', 'Journeyman', 'Adept', 'Expert', 'Expert']);
const known = [{ key: 'me', name: 'Me', scores: { wizards: 7 } }, { key: 'b', name: 'Bo', scores: { wizards: 9, smiths: 2 } }, { key: 'c', name: 'Cy', scores: { wizards: 9 } }];
eq('Master: top score, tie → key', masterOf('wizards', known), { key: 'b', name: 'Bo', n: 9 });
eq('no Master under the minimum', masterOf('smiths', known), null);
eq('greeting by race (orc)', GREETINGS.orcs.includes(greetingOf('race_orcs', 'k')), true);
eq('greeting fallback', greetingOf('race_nobody', 'k'), 'Need something?');
eq('every comic race has greetings', ['barbarians', 'daemons', 'dark_dwarves', 'dark_elves', 'dwarves', 'empire', 'fey', 'high_elves', 'knights', 'minotaurs', 'orcs', 'plaguelords', 'ssrathi', 'swarm', 'undead', 'wood_elves'].filter(r => !GREETINGS[r]), []);
const idx = { base: 'Images/Comic', agendas: { orcs: { ag_1_01_a: [['dwarves', 'dwarf_meets_orc_x', 6], ['high_elves', 'high_elf_meets_orc_y', 6]] } } };
eq('agenda comic: my race first', comicForAgenda(idx, { npcRace: 'race_orcs', agenda: 'ag_1_01_a', heroRace: 'High Elves', key: 'k' })?.f, 'high_elf_meets_orc_y');
eq('agenda comic: another race when mine has none', !!comicForAgenda(idx, { npcRace: 'race_orcs', agenda: 'ag_1_01_a', heroRace: 'undead', key: 'k' })?.f, true);
eq('agenda comic: none for an unknown agenda', comicForAgenda(idx, { npcRace: 'race_orcs', agenda: 'ag_9_99_z' }), null);
// a character's share of each dimension lives in the profile (2026-12-20): guild contributions + village standing under
// the dimension, written on a schedule, merged across devices (guilds a union, standing the later write)
{
  const os = await import('node:os');
  const { loadProfile, saveProfile, characterOf, profileDimOf, saveProfileDims } = await import('../profile.mjs');
  const { mergeProfiles } = await import('../profile-radicle.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaosd6-dims-'));
  const file = path.join(dir, 'profile.json');
  saveProfile({ version: 1, team_name: 'T', team_order: ['c1'], characters: [{ id: 'c1', name: 'Hero', rev: 1, cards: [] }] }, file);
  const st = [{ id: 'vq:vil_0_0:q1', v: 'vil:0,0', at: 30 }];
  eq('profile: a dimension\'s share is written', saveProfileDims(file, 'c1', { Moon: { guilds: { 'vag:ag_1_02_a@v_r1': { g: 'smiths', t: 1 } }, standing: st } }), true);
  eq('profile: the same share again changes nothing (no push)', saveProfileDims(file, 'c1', { Moon: { guilds: { 'vag:ag_1_02_a@v_r1': { g: 'smiths', t: 1 } }, standing: st } }), false);
  saveProfileDims(file, 'c1', { Sun: { guilds: { 'vag:ag_1_05_a@v_r2': { g: 'healers', t: 1 } }, standing: [] } });
  const c = characterOf(loadProfile(file), 'c1');
  eq('profile: each dimension keeps its own (scores)', [guildScores(Object.values(profileDimOf(c, 'Moon').guilds)), guildScores(Object.values(profileDimOf(c, 'Sun').guilds))], [{ smiths: 1 }, { healers: 1 }]);
  eq('profile: the standing reloads under its dimension', profileDimOf(c, 'Moon').standing, st);
  eq('profile: the character rev moved twice (two real writes)', c.rev, 3);
  const phone = structuredClone(loadProfile(file)), desk = loadProfile(file);
  const pm = characterOf(phone, 'c1');
  pm.dims.Moon = { ...pm.dims.Moon, guilds: { ...pm.dims.Moon.guilds, 'vag:ag_2_03_b@v_r4': { g: 'healers', t: 2 } }, standing: [...st, { id: 'vinf:vil_0_0:x', v: 'vil:0,0', at: 40 }], at: '2026-12-21T10:00:00Z' };
  pm.rev = 9;
  const dm = characterOf(desk, 'c1');
  dm.dims.Moon = { ...dm.dims.Moon, guilds: { ...dm.dims.Moon.guilds, 'vag:ag_1_09_a@v_r6': { g: 'bards', t: 1 } }, at: '2026-12-21T09:00:00Z' };
  const m = characterOf(mergeProfiles(desk, phone), 'c1');
  eq('sync: both devices\' contributions in a dimension survive', Object.keys(profileDimOf(m, 'Moon').guilds).sort(), ['vag:ag_1_02_a@v_r1', 'vag:ag_1_09_a@v_r6', 'vag:ag_2_03_b@v_r4']);
  eq('sync: the standing of the later write', profileDimOf(m, 'Moon').standing.length, 2);
  eq('sync: the other dimension is kept', Object.keys(profileDimOf(m, 'Sun').guilds), ['vag:ag_1_05_a@v_r2']);
  fs.rmSync(dir, { recursive: true, force: true });
}
// the comics index (when built from the rewritten comics): every agenda of every NPC race has a comic
try {
  const ci = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'comics-index.json'), 'utf8'));
  if (ci.agendas && Object.keys(ci.agendas).length) {
    const all = Object.values(cat.storylines).flat().flatMap(s => s.agendas.map(a => a.id));
    const miss = Object.entries(ci.agendas).map(([r, m]) => [r, all.filter(id => !m[id]).length]).filter(x => x[1]);
    console.log(miss.length ? `note: agenda comics still missing (the rewrite is partial?): ${miss.map(([r, n]) => `${r} ${n}`).join(', ')}` : 'ok   every agenda has a comic in every NPC race');
  } else console.log('note: comics-index.json has no agenda pages yet (run node tools/comic-index.mjs after the rewrite)');
} catch { console.log('note: no comics-index.json'); }
console.log(bad ? `${bad} agenda check(s) FAILED` : 'all agenda checks passed');
process.exit(bad ? 1 : 0);
