// Comic meetings (user 2026-12-17: "based on the behaviour and race of the NPC you meet and your character … get on
// demand the right 6 pages comic page by page on the left side of the screen"). The comics live in chaosD6-Resources
// assets/Images/Comic/<player>_meets_<npc>_<type>_<slug>/ (page_01..06.png + page_NN.json TTS files); game/
// comics-index.json (tools/comic-index.mjs) lists them per race pair as [type, folder, npc id, persona, pattern, pages].
//
// Which comic: my hero's race × the villager's race, then the villager's part —
//   1. the comics written for its own GameModels npc (a smith: forge + teach; a quest giver: quest, monster hunt, spy),
//      else the types its role stands for (ROLE_TYPES);
//   2. among those, the ones whose NPC has the villager's own personality, then its village pattern, first;
//   3. the gag comics (sarcastic, dumb) last — a villager with no comic of its own gets one of those.
// The n-th meeting with the same villager takes the n-th of that list (seeded order inside a tier), so meeting it again
// tells another story.
export const COMIC_TYPES = ['quest', 'monster_hunt', 'spy', 'forge', 'teach', 'healer', 'legend', 'trade', 'sarcastic', 'dumb'];
export const ROLE_TYPES = {
  quest_giver: ['quest', 'monster_hunt', 'spy'], smith: ['forge', 'teach'], healer: ['healer'], storyteller: ['legend'],
  trader: ['trade'], mercenary: ['trade', 'monster_hunt'], diplomat: ['spy'], ambusher: ['spy'], trap_seeker: ['spy', 'teach'],
  wizard: ['teach', 'legend'], engineer: ['teach'], builder: ['teach'], guard: ['monster_hunt'], fighter: ['monster_hunt'],
  siege: ['monster_hunt'], dragon: ['legend', 'trade'], wanderer: ['legend'],
};
const GAGS = ['sarcastic', 'dumb'];
// 'race_dark_elves' | 'Dark Elves' | 'dark_elves' → 'dark_elves' (the comics' race keys)
export const comicRace = (r) => String(r || '').toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_+|_+$/g, '').replace(/^race_/, '');
const h32 = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h; };

// index = comics-index.json · ctx = { heroRace, npcRace, npcId, role, roles?, persona, pattern, seed, key, n }
// → { f, type, pages, base } | null
export function comicFor(index, { heroRace, npcRace, npcId = '', role = '', roles = null, persona = '', pattern = '', seed = '', key = '', n = 0 } = {}) {
  const rows = index?.comics?.[`${comicRace(heroRace)}|${comicRace(npcRace)}`];
  if (!Array.isArray(rows) || !rows.length) return null;
  const own = rows.filter(r => npcId && r[2] === npcId).map(r => r[0]);
  const byRole = [...new Set((roles?.length ? roles : [role]).flatMap(x => ROLE_TYPES[x] || []))];
  const want = own.length ? own : byRole;
  const tier = (r) => want.includes(r[0]) ? 0 : GAGS.includes(r[0]) ? 2 : 3;
  const fit = (r) => (persona && r[3] === persona ? 0 : 2) + (pattern && r[4] === pattern ? 0 : 1);
  const list = rows.filter(r => tier(r) < 3)
    .map(r => ({ r, k: [tier(r), fit(r), h32(`${seed}:comic:${key}:${r[1]}`)] }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2]);
  if (!list.length) return null;
  const r = list[((Number(n) || 0) % list.length + list.length) % list.length].r;
  return { f: r[1], type: r[0], pages: r[5] || 6, base: index.base || 'Images/Comic' };
}
