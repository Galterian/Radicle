// Comic meetings (user 2026-12-17: "based on the behaviour and race of the NPC you meet and your character … get on
// demand the right 6 pages comic page by page on the left side of the screen"). The comics live in chaosD6-Resources
// assets/Images/Comic/<player>_meets_<npc>_<type>_<slug>/ (page_01..06.png + page_NN.json TTS files); game/
// comics-index.json (tools/comic-index.mjs) lists them per race pair as [type, folder, npc id, persona, pattern, pages].
//
// Which comic: my hero's race × the villager's race, then the villager's part —
//   1. the comics written for its own GameModels npc (a smith: forge + teach; a quest giver: quest, monster hunt, spy),
//      else the types its role stands for (ROLE_TYPES);
//   2. among those, the ones whose NPC has the villager's own personality, then its village pattern, first;
//   3. the gag comics (sarcastic, dumb) woven in between (user 2026-12-17: "make the Dumb and sarcastic comics come much
//      more often"): the list alternates gag / own part, seeded which comes first — so about every other meeting is a
//      gag, and a villager with no comic of its own gets one of those.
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

// The hero's comic portrait (user 2026-12-18: "for my hero generation use the portrait used by the comic … your hero will
// look like the portrait on the comic and in the unit list"): one of the comic MCP's hero portraits (js/comic_portraits.json,
// tools/comic-index.mjs) — the one the player picked (character.comic_portrait), else a seeded one of the hero's race
// (else of all). The comic viewer draws it over the comic's own player portrait (page_NN.json "hero" + its mask).
// cat = comic_portraits.json · → '' when there is no catalog
export function heroPortraitFor(cat, { pick = '', race = '', key = '' } = {}) {
  const P = cat?.portraits || {};
  if (pick && P[pick]) return pick;
  const mine = (cat?.races?.[comicRace(race)] || []).filter(id => P[id]);
  const all = mine.length ? mine : Object.keys(P).sort();
  return all.length ? all[h32(`${key}:hero-portrait`) % all.length] : '';
}
// that portrait inked for a comic page's hero slot (page_NN.json "hero": {key, w, h}) → its asset path
export const heroSlotFile = (cat, id, hero) => (cat?.portraits?.[id] && hero?.key ? `${cat.base || 'Images/Comic/_hero'}/${id}/${hero.key}_${hero.w}x${hero.h}.webp` : '');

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
  const ranked = (t) => rows.filter(r => tier(r) === t)
    .map(r => ({ r, k: [fit(r), h32(`${seed}:comic:${key}:${r[1]}`)] }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1]);
  const part = ranked(0), gags = ranked(2), list = [];
  const gagFirst = h32(`${seed}:comic-gag:${key}`) % 2 === 0;
  for (let i = 0; i < Math.max(part.length, gags.length); i++) {
    const pair = gagFirst ? [gags[i], part[i]] : [part[i], gags[i]];
    for (const x of pair) if (x) list.push(x);
  }
  if (!list.length) return null;
  const r = list[((Number(n) || 0) % list.length + list.length) % list.length].r;
  return { f: r[1], type: r[0], pages: r[5] || 6, base: index.base || 'Images/Comic' };
}
