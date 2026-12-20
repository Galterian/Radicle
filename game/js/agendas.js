// NPC storylines and guilds (user 2026-12-19/20). Pure helpers — peer.mjs owns the checks and the ledger edits.
//
// Every villager has a story: one storyline of each tier (GameModels storylines, catalog `storylines: {1|2|3: [...]}`,
// 20 per tier, 5 agendas each = 300 agendas), seeded by the map and the villager's home label. With a hero it walks
// each storyline agenda by agenda (a → e); the three storylines' next agendas are what it asks of that hero now.
// A finished agenda helps the villager's GUILD — one per NPC type across every race (an Orc and an Elf village's
// Thieves' Guild both remember you): score = Σ tier of the agendas done for that type, ranks by score, the Master is
// the top score among the heroes who met each other (no central list, decision 2026-12-20).
import { comicRace } from './comics.js';

const h32 = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h; };

// villager label → [tier 1, tier 2, tier 3 storyline] (null when the catalog has none)
export function npcStory(cat, seed, label) {
  const S = cat?.storylines;
  if (!S) return null;
  const out = [1, 2, 3].map(t => { const list = S[t] || S[String(t)] || []; return list.length ? list[h32(`${seed}:story:${t}:${label}`) % list.length] : null; }).filter(Boolean);
  return out.length ? out : null;
}
// the next agenda of each storyline that this hero has not done (done = Set of agenda ids) → [{ a, s }]
export const openAgendas = (story, done) => (story || []).map(s => ({ s, a: (s.agendas || []).find(a => !done.has(a.id)) })).filter(x => x.a);
export const agendaById = (story, id) => { for (const s of story || []) for (const a of s.agendas || []) if (a.id === id) return { a, s }; return null; };
export const agendaTier = (id) => Number(/^ag_([1-3])_/.exec(String(id))?.[1]) || 1;
export const fillAgenda = (txt, village = 'the village', target = 'that place') => String(txt || '').replace(/\{village\}/g, village).replace(/\{target\}/g, target);

// ---- guilds: NPC types (decision 2026-12-20: the Thieves' Guild is the Trap Seeker — the wanderer once rescued)
export const GUILDS = {
  thieves: { name: "Thieves' Guild", roles: ['trap_seeker', 'wanderer', 'ambusher'] },
  wizards: { name: "Wizards' Guild", roles: ['wizard'] },
  smiths: { name: "Smiths' Guild", roles: ['smith'] },
  healers: { name: "Healers' Guild", roles: ['healer'] },
  merchants: { name: "Merchants' Guild", roles: ['trader'] },
  mercenaries: { name: "Mercenaries' Guild", roles: ['mercenary', 'fighter'] },
  diplomats: { name: "Diplomats' Guild", roles: ['diplomat'] },
  wardens: { name: "Wardens' Guild", roles: ['guard'] },
  masons: { name: "Masons' Guild", roles: ['builder', 'engineer'] },
  bards: { name: "Bards' Guild", roles: ['storyteller'] },
  adventurers: { name: "Adventurers' Guild", roles: ['quest_giver'] },
  commons: { name: "Commons' Guild", roles: ['villager'] },
  dragons: { name: 'Dragon Court', roles: ['dragon'] },
};
const ROLE_GUILD = Object.fromEntries(Object.entries(GUILDS).flatMap(([g, x]) => x.roles.map(r => [r, g])));
export const guildOfRole = (role) => ROLE_GUILD[role] || null;
export const guildName = (g) => GUILDS[g]?.name || g;
// ranks by score; the Master is not a rank you reach alone (masterOf)
export const GUILD_RANKS = [[15, 'Expert'], [10, 'Adept'], [6, 'Journeyman'], [3, 'Member'], [1, 'Initiate']];
export const guildRank = (n) => (GUILD_RANKS.find(([min]) => n >= min) || [0, ''])[1];
export const GUILD_NOTIFY_MIN = 3;    // a hero with this much in a guild hears who outranks it (decision 2026-12-20)
export const GUILD_MASTER_MIN = 6;    // the Master: the top score among the heroes known, at least this much
export const GUILD_REL_STEP = 2;      // +2 % with that NPC type per contribution (user 2026-12-19)
export const GUILD_REL_MAX = 40;
// done edits [{ g, t }] → { guild: score }
export function guildScores(edits) {
  const out = {};
  for (const e of edits || []) if (e?.g) out[e.g] = (out[e.g] || 0) + (Number(e.t) || 1);
  return out;
}
// known = [{ key, name, scores }] (me included) → { key, name, n } | null
export function masterOf(g, known) {
  const best = (known || []).filter(k => (k.scores?.[g] || 0) >= GUILD_MASTER_MIN)
    .sort((a, b) => (b.scores[g] - a.scores[g]) || String(a.key).localeCompare(String(b.key)))[0];
  return best ? { key: best.key, name: best.name, n: best.scores[g] } : null;
}

// ---- greetings by race (user 2026-12-19: "Need something?" / "Wanna somtinnn, aaa?" / "How may I help you")
export const GREETINGS = {
  barbarians: ['Need something, stranger?', 'Speak quick, the mead is getting warm.'],
  daemons: ['Mortal. What do you crave?', 'A visitor! Do you want something… or someone?'],
  dark_dwarves: ['State your business. Time is ore.', 'What do you want, surface-walker?'],
  dark_elves: ['You came to me. So you want something.', 'Whisper it. Walls have ears.'],
  dwarves: ['Aye? Out with it.', 'Need a hand? Or an axe?'],
  empire: ['State your business, citizen.', 'How may the Empire serve you?'],
  fey: ['Ooh, a wish? Tell me your wish!', 'You look like someone with a riddle.'],
  high_elves: ['How may I help you?', 'Be welcome. What brings you to us?'],
  knights: ['Well met! How may I be of service?', 'Speak, friend — honour listens.'],
  minotaurs: ['WHAT. You want WHAT?', 'Hmph. Speak.'],
  orcs: ['Wanna somtinnn, aaa?', 'Oi! Wot you want?'],
  plaguelords: ['Come closer… cough… what do you need?', 'Ah, fresh lungs. What brings you?'],
  ssrathi: ['Sssspeak. What do you sssseek?', 'The sun is warm. Your need?'],
  swarm: ['Click-click. Need? Need?', 'The hive hears you. Ask.'],
  undead: ['…You still breathe. What do you want?', 'The dead have time. Do you?'],
  wood_elves: ['The forest greets you. What do you need?', 'Walk softly. How can I help?'],
};
export const greetingOf = (race, key = '') => { const g = GREETINGS[comicRace(race)] || ['Need something?']; return g[h32(`greet:${key}`) % g.length]; };

// ---- the comic of an agenda (user 2026-12-20 PS: finishing an agenda opens a comic carrying that very agenda):
// comics-index.json `agendas: { npc race: { agenda id: [[hero race, folder, pages], …] } }` (tools/comic-index.mjs);
// my hero's race first, else a seeded one.
export function comicForAgenda(index, { npcRace, agenda, heroRace = '', key = '' } = {}) {
  const rows = index?.agendas?.[comicRace(npcRace)]?.[agenda];
  if (!Array.isArray(rows) || !rows.length) return null;
  const mine = rows.filter(r => r[0] === comicRace(heroRace));
  const list = mine.length ? mine : rows;
  const r = list[h32(`agenda-comic:${key}:${agenda}`) % list.length];
  return { f: r[1], type: 'agenda', pages: r[2] || 6, base: index.base || 'Images/Comic', agenda };
}
