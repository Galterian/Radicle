// Village life (chaosD6-GameModels, 2026-11-24): who lives in a village at a given turn, which of them walk the map,
// what they say. Pure (no I/O) — peer.mjs villageTick() / agendaPlan() / questTick() drive it.
//
// Units of a village (all deterministic from the seed, the founding turn and the world-edit ledger):
//   residents   the template's residents, there from the founding        label <vid>_r<i>
//   produced    each standing producer building makes one of its NPC every `every_turns` turns after the founding,
//               while fewer than `cap` units are alive                     label <vid>_p<building index>_<n>
//   reborn      (2026-11-25, the user: "each NPC in case of dying is produced again from a building in the village")
//               a resident that died (`vgone:<label>` { turn }) — or that a hero led away and that died there, or a
//               diplomat that stayed as an envoy — comes back from its home building RESPAWN_TURNS after (a fighter
//               after FIGHTER_RESPAWN_TURNS), while that building stands: label <vid>_r<i>_g<n> (its n-th life). The
//               builders come back from the centre building. A recruited unit still alive elsewhere leaves its slot empty.
// Only a few are ACTIVE (a running peer) at a time — the nearest-to-a-hero villages, the most useful roles first —
// the others are the village's count (its centre card shows it). A villager far from every hero leaves the map
// (it is not gone: it walks out again when a hero comes near).
import { villageResidents, villageWanderers, villagesNear, compass, villageCatalog, personName, villageTemplate } from './js/villages.js';

const dist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
// The village roster in slot order (user 2026-11-29: 11 units, roles merged into one NPC each): 1 the gate unit (post
// "gate", ranked first by activeUnits), 2 the dragon, 3 quest giver + guard, 4 storyteller + healer, 5 trader + diplomat,
// 6 builder (+ mason), 7 engineer, 8 wizard, 9 smith, 10 mercenary, 11 the wanderer (out in the land). The siege
// engines (only at war / under attack) after them; the absorbed roles and the dropped fighters (outposts keep theirs) last.
export const ROLE_PRIORITY = { guard: 0, dragon: 1, quest_giver: 2, storyteller: 3, trader: 4, builder: 5, engineer: 6, wizard: 7, smith: 8, mercenary: 9, wanderer: 10, siege: 10.5, healer: 11, diplomat: 11.2, fighter: 11.5, villager: 12 };
export const MAX_PRODUCED = 64;   // safety bound on the production timeline

export const RESPAWN_TURNS = 20, FIGHTER_RESPAWN_TURNS = 50;   // fighters: the outposts' (a full village has none since 2026-11-29)
export const respawnDelay = (npc) => npc?.role === 'fighter' ? FIGHTER_RESPAWN_TURNS : RESPAWN_TURNS;
// The resident slot label of a unit label: '<vid>_r3_g2' → '<vid>_r3' (a follower's '<label>_f' too).
export const homeLabel = (label) => String(label || '').replace(/_f$/, '').replace(/_g\d+$/, '');
// The hex a resident is (re)born at: its home building's when that building is in the layout (the builders: the
// centre), else the centre. → { q, r, building } or null.
export function rebirthSite(v, npcId) {
  const cat = villageCatalog(), t = villageTemplate(v), n = cat?.npcs?.[npcId];   // layout 2: the half-size template
  if (!t) return null;
  const centre = (t.layout || []).find(l => cat.buildings[l.building]?.role === 'centre') || (t.layout || [])[0];
  const home = n?.role === 'builder' ? centre : (t.layout || []).find(l => l.building === n?.home) || centre;
  return home ? { q: v.q + home.at[0], r: v.r + home.at[1], building: home.building } : null;
}
// → [{ label, npc, name, q, r, born, kind: 'resident'|'produced', life }] alive at `turn` (founding `founded`;
// `gone`: Map label → the turn it died / left (null: no rebirth — e.g. recruited, still alive) — a Set means "gone
// for good" (older callers); `broken`: Set of 'q,r' of broken buildings), oldest first, at most the village cap.
export function villageUnits(seed, v, { turn, founded, gone = new Map(), broken = new Set() }) {
  const cat = villageCatalog();
  const t = villageTemplate(v);
  if (!t || !Number.isInteger(founded)) return [];
  const goneTurn = (l) => gone instanceof Map ? (gone.has(l) ? gone.get(l) : undefined) : gone.has(l) ? null : undefined;
  const events = [];
  for (const r0 of villageResidents(seed, v)) {
    let label = r0.label, born = founded, life = 0;
    for (let n = 0; n <= MAX_PRODUCED; n++) {
      const g = goneTurn(label);
      if (g === undefined) { events.push({ ...r0, label, born, kind: 'resident', life, ...(life ? { name: personName(seed, v, `${r0.label}_g${life}`, r0.npc) } : {}) }); break; }
      const site = rebirthSite(v, r0.npc);
      if (!Number.isFinite(g) || !site || broken.has(`${site.q},${site.r}`)) break;   // waits for its building (or never)
      // a raider who fell on a raid (R6, 2026-11-29: `vgone:` { raid }): ready RAID_RESPAWN_TURNS (50) later
      const next = g + (gone instanceof Map && gone.delays?.get(label) || respawnDelay(cat.npcs[r0.npc]));
      if (next > turn) break;
      life = n + 1; label = `${r0.label}_g${life}`; born = next;
    }
  }
  (t.layout || []).forEach((l, bi) => {
    const b = cat.buildings[l.building];
    const q = v.q + l.at[0], r = v.r + l.at[1];
    if (!b?.produces || broken.has(`${q},${r}`)) return;
    const npc = b.produces.npc, every = b.produces.every_turns;
    for (let n = 1; n <= MAX_PRODUCED && founded + n * every <= turn; n++) {
      events.push({ npc, q: v.q + l.at[0], r: v.r + l.at[1], label: `${v.id.replace(/[^a-z0-9]+/gi, '_')}_p${bi}_${n}`, name: `${cat.npcs[npc]?.name || 'Villager'} of ${v.name}`, born: founded + n * every, kind: 'produced', from: l.building });
    }
  });
  events.sort((a, b) => a.born - b.born || (a.label < b.label ? -1 : 1));
  const alive = [];
  for (const e of events) {
    if (alive.length >= t.cap) {
      if (e.kind === 'produced') continue;   // full: the producer waits (this slot is skipped)
    }
    if (e.kind === 'produced' && goneTurn(e.label) !== undefined) continue;
    if (alive.length < t.cap) alive.push(e);
  }
  return alive;
}
// The units worth a running peer now: the gate guard first (a walled village is shut without him), then roles in
// ROLE_PRIORITY order, then oldest; at most `max`.
export function activeUnits(units, max) {
  const cat = villageCatalog();
  const rank = (u) => u.post === 'gate' ? -1 : ROLE_PRIORITY[cat?.npcs?.[u.npc]?.role] ?? 11;
  return [...units].sort((a, b) => rank(a) - rank(b) || a.born - b.born || (a.label < b.label ? -1 : 1)).slice(0, Math.max(0, max));
}
export const wanderersOf = (seed, v, gone = new Set()) => villageWanderers(seed, v).filter(w => !gone.has(w.label));
// The trap seekers of a village (phase D, user 2026-11-29): a wanderer a hero walked home (`vhome:<label>`) lives in
// its village from then on as its GameModels trap seeker (npc rescued_from = the wanderer) — label '<label>_h' (the
// raid party's rescued wanderer), at the centre; for hire like a mercenary. One that fell (`vgone:`) is back
// RESPAWN_TURNS later ('<label>_h_g<n>'); a hired one (`vrec:`, gone null) leaves its place empty while it lives.
// `edits`: the ledger edits; `gone`: villageGoneMap (peer.mjs). → [{ label, npc, name, q, r, born, kind: 'rescued' }]
export function rescuedUnits(seed, v, { turn, edits = [], gone = new Map() }) {
  const cat = villageCatalog();
  if (!cat) return [];
  const homeAt = new Map();
  for (const e of edits || []) { const m = /^vhome:(.+)$/.exec(String(e?.id || '')); if (m && e.v === v.id) homeAt.set(m[1], Number.isInteger(e.turn) ? e.turn : Math.floor((e.at ?? 0) / 3)); }
  const out = [];
  for (const w of villageWanderers(seed, v)) {
    if (!homeAt.has(w.label)) continue;
    const npc = Object.keys(cat.npcs || {}).sort().find(id => cat.npcs[id]?.rescued_from === w.npc);
    const site = npc && rebirthSite(v, npc);
    if (!site) continue;
    let label = `${w.label}_h`, born = homeAt.get(w.label), life = 0;
    for (let n = 0; n <= MAX_PRODUCED; n++) {
      const g = gone.has(label) ? gone.get(label) : undefined;
      if (g === undefined) { out.push({ label, npc, name: w.name, q: site.q, r: site.r, born, kind: 'rescued', life }); break; }
      if (!Number.isFinite(g) || g + RESPAWN_TURNS > turn) break;   // hired (null) or not back yet
      life = n + 1; label = `${w.label}_h_g${life}`; born = g + RESPAWN_TURNS;
    }
  }
  return out;
}

// Is a village ATTACKED right now (user 2026-11-29: its catapults / ballista roll out, its dragon roars)? Pure: the
// live snapshots and the world-edit ledger every peer has. → { why, by } or null. Its threat area: the threat radius
// around the centre, at least 3 hexes past the wall. Attacked when, in that area, stands
//   a wild monster  ·  a hero (or a unit of one) a villager of it is hostile to (its hostile_to_csv)  ·  a villager
//   of a village at war with it (`war(vidA, vidB)`, js/villages.js atWar)
// or when one of its people was hurt / killed or its wall rammed or a tower hit in the last 2 turns (`vhit:` / `vgone:` / `vwall:` / `vtwr:`
// edits naming it; `at` = the global action, 3 a turn).
export const ATTACK_MEMORY_TURNS = 2;
export function villageAttack(v, peers, edits, { turn = 0, war = null } = {}) {
  if (!v) return null;
  const threat = Math.max(v.reputation?.threat_radius ?? v.clear_radius ?? 9, (v.wall?.radius ?? v.radius ?? 0) + 3);
  const near = (p) => Number.isInteger(p?.tile_q) && (p.life ?? 1) > 0 && dist({ q: p.tile_q, r: p.tile_r }, v) <= threat;
  const live = (peers || []).filter(near);
  const hostile = new Set();
  for (const p of peers || []) if (isVillagerSnap(p) && p.village_id === v.id) for (const h of String(p.hostile_to_csv || '').split(',')) if (h) hostile.add(h);
  for (const p of [...live].sort((a, b) => (a.peer_id < b.peer_id ? -1 : 1))) {
    if (isWildMonsterSnap(p)) return { why: 'monster', by: p.name || p.creature_id || 'a monster' };
    if ([p.peer_id, p.owner_peer_id, p.shadow_of].some(k => k && hostile.has(k))) return { why: 'hostile', by: p.name || p.peer_id };
    if (isVillagerSnap(p) && p.village_id !== v.id && war && war(v.id, p.village_id)) return { why: 'war', by: p.name || p.village_id };
  }
  for (const e of edits || []) {
    const id = String(e?.id || '');
    if (e?.v !== v.id || !/^v(hit|gone|wall|twr):/.test(id)) continue;
    if (id.startsWith('vgone:') && e.raid) continue;   // a raider who fell far away on a raid is no attack on the village
    const t = Number.isInteger(e.turn) ? e.turn : Math.floor((e.at ?? -99) / 3);
    if (t >= turn - ATTACK_MEMORY_TURNS) return { why: id.startsWith('vwall:') ? 'wall' : id.startsWith('vtwr:') ? 'tower' : id.startsWith('vgone:') ? 'killed' : 'hit', by: e.by || '' };
  }
  return null;
}
// The posted siege engines walk out only for a war party (the village is at war with a village found) or while the
// village is attacked (user 2026-11-29) — not always.
export const siegeWanted = (atWarNow, attack) => !!atWarNow || !!attack;
// Within this many hexes of an attacked village a hero hears its dragon roar (user 2026-11-29).
export const ROAR_RADIUS = 100;

// A line of an NPC: `kind` (greet / quest / thanks / lore / warn) rotated by `n`, placeholders filled from `vars`.
export function npcLine(npc, kind, n, vars = {}) {
  const list = npc?.lines?.[kind];
  if (!Array.isArray(list) || !list.length) return '';
  const tpl = list[((n % list.length) + list.length) % list.length];
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? '') === '' ? m : String(vars[k])).replace(/\{\w+\}/g, '').replace(/\s{2,}/g, ' ').trim();
}
// How far, as a traveller says it (user 2026-11-24: "not the number of hexes … an Orc at 3 minutes walking distance
// at north-east"): a hero walks one hex per action, an action lasts `roundSec` seconds.
export function walkWords(hexes, roundSec = 6) {
  const m = hexes * roundSec / 60;
  if (hexes <= 2) return 'a stone\'s throw away';
  if (m < 0.9) return 'less than a minute\'s walk away';
  if (m < 1.5) return 'about a minute\'s walk away';
  if (m <= 20) return `about ${Math.round(m)} minutes' walk away`;
  if (m <= 45) return `half an hour's walk or so`;
  return `a long journey — the better part of ${m <= 75 ? 'an hour' : 'a day'} on foot`;
}
const pick = (list, n) => list[((n % list.length) + list.length) % list.length];
const article = (s) => /^(the |an? )/i.test(s) ? s : `${/^[aeiou]/i.test(s) ? 'an' : 'a'} ${s}`;
// One piece of intel as a storyteller tells it. `f` = { kind: monster | hero | village | dungeon | school | item |
// wanderer | quiet, name, dir, hexes, … }; `n` rotates the wording.
export function intelLine(f, n = 0, roundSec = 6) {
  const walk = Number.isFinite(f.hexes) ? walkWords(f.hexes, roundSec) : '';
  const dir = f.dir || 'somewhere';
  switch (f.kind) {
    case 'monster': return pick([
      `${article(f.name)} prowls to the ${dir}, ${walk}. Keep your blade loose in its sheath.`,
      `Scouts saw ${article(f.name)} to the ${dir} — ${walk}. It looked hungry.`,
      `Beware the ${dir}: ${article(f.name)} hunts there, ${walk}.`,
      `The birds went quiet to the ${dir}. ${article(f.name).replace(/^./, c => c.toUpperCase())} — ${walk}.`,
    ], n);
    case 'pack': return pick([
      `${f.count} ${f.name}s run together to the ${dir}, ${walk}. Do not meet them alone.`,
      `A pack — ${f.count} ${f.name}s — was seen to the ${dir}, ${walk}.`,
    ], n);
    case 'hero': return pick([
      `Another hero walks the land: ${f.name}, ${walk} to the ${dir}. Friend or foe, who can say?`,
      `A stranger called ${f.name} passed to the ${dir} — ${walk}. Armed, and in a hurry.`,
    ], n);
    case 'village': return pick([
      `${f.name} of the ${f.race} stands to the ${dir}, ${walk}. Tell them we sent you.`,
      `Follow the ${dir} road and you reach ${f.name}, where the ${f.race} live — ${walk}.`,
    ], n);
    case 'dungeon': return f.explored
      ? `Old stones hide a dungeon to the ${dir}, ${walk}. Someone emptied it lately — give it time.`
      : pick([
        `Old stones hide a dungeon to the ${dir}, ${walk}. A trap waits inside — and what it guards.`,
        `There is a hole in the earth to the ${dir}, ${walk}: the ${f.name}. Brave fools come back richer.`,
      ], n);
    case 'school': return `The ${f.name} to the ${dir} (${walk}) still teaches those who rest there a while.`;
    case 'item': return pick([
      `${article(f.name).replace(/^./, c => c.toUpperCase())} hums with ${f.elem} to the ${dir}, ${walk}. Stand upon it and that power is yours.`,
      `To the ${dir}, ${walk}, lies ${article(f.name)} — ${f.elem} gathers there.`,
    ], n);
    case 'wanderer': return `${f.name} roams the wilds to the ${dir}, ${walk}. Ask for news if you meet them.`;
    case 'dimension': return `This land is called ${f.name}. ${f.heroes ? `${f.heroes} hero${f.heroes === 1 ? '' : 'es'} walk${f.heroes === 1 ? 's' : ''} it now.` : 'Few heroes walk it.'}`;
    case 'quiet': default: return pick(['The roads are quiet. Too quiet.', 'Nothing stirs near by — enjoy it while it lasts.'], n);
  }
}
// A storyteller's fact about the Dimension, `n` rotating through what it knows: other villages, a monster near by,
// the heroes walking the land, the Dimension's name — as intelLine says it (direction + walking time).
// The 3 nearest other villages of a lore line, memoised per 20-hex block (2026-12-10 L0 profile: villagesNear(450) ran on
// every greeting of every villager — ~530 cells each time).
const _loreV = new Map();
function loreVillages(seed, here, v) {
  const k = `${seed}|${v?.id || ''}|${Math.floor(here.q / 20)},${Math.floor(here.r / 20)}`;
  let l = _loreV.get(k);
  if (!l) { l = villagesNear(seed, here.q, here.r, 450).filter(o => o.id !== v?.id).slice(0, 3); if (_loreV.size > 64) _loreV.clear(); _loreV.set(k, l); }
  return l;
}
export function loreFact(seed, v, here, n, { monsters = [], heroes = 0, dimension = '', roundSec = 6 } = {}) {
  const facts = [];
  for (const o of loreVillages(seed, here, v)) facts.push({ kind: 'village', name: o.team, race: o.race_name, dir: compass(here, o), hexes: dist(here, o) });
  const m = [...monsters].sort((a, b) => dist(here, a) - dist(here, b))[0];
  if (m) facts.push({ kind: 'monster', name: m.name, dir: compass(here, m), hexes: dist(here, m) });
  if (dimension) facts.push({ kind: 'dimension', name: dimension, heroes });
  return facts.length ? intelLine(pick(facts, n), n, roundSec) : '';
}
// The archive items a quest's `need` reads: [{ kind, id, tags }] from peer.mjs archive cards.
export function archiveItems(archive, creatureTags = () => []) {
  return (archive || []).map(c => c?.kind === 'effect' ? { kind: 'effect', id: c.effect_id } : c?.kind === 'skill' ? { kind: 'skill', id: c.skill_id }
    : c?.kind === 'creature' ? { kind: 'creature', id: c.creature_id, tags: creatureTags(c.creature_id) } : null).filter(x => x && x.id);
}
export const rewardWords = (r, nameOf = (id) => id) => r.kind === 'reputation' ? `our trust in you grows by ${r.value}%` : r.kind === 'allies' ? `${r.count} of us will follow you`
  : r.kind === 'effect' || r.kind === 'skill' ? `take this ${nameOf(r.id)}` : r.kind === 'enter' ? 'our gates are open to you' : r.kind === 'epic' ? 'an epic 🌟 item from our Smith' : '';

// A wild monster: a creature with no owner and no village.
export const isWildMonsterSnap = (p) => !!p?.creature_id && !p.owner_peer_id && !p.npc_id && p.alliance === 'npc_b';
// Villages are neutral in the resolver too (2026-11-24): two view snapshots → true when a village keeps them apart
// (no foes whatever their sides) — both villagers, or a villager and a unit that is no wild monster and not on the
// villager's hostile_to_csv (by its id, its owner, the hero it shadows). peer.mjs enemyOf; pure, so every resolver
// judges the same.
export const isVillagerSnap = (p) => !!p?.npc_id && !p.follower && !!p.village_id;
// `war(vidA, vidB)` (optional, 2026-11-25): true when two villages are at war (js/villages.js atWar) — their people fight.
// A rival band's hero (rival-party.mjs, 2026-12-06): snapshot rival_party (its party id), rival_target (the village id
// it raids, '' for a den), hostile_to_csv (the heroes it fights).
export const isRivalSnap = (p) => !!p?.rival_party && !p.owner_peer_id;
export function villageNeutral(a, b, war = null) {
  // rival bands (2026-12-06) — neutral to each other and to everyone but wild monsters, the villagers of the village
  // they raid, and the heroes (and their units) on their hostile list
  const ra = isRivalSnap(a), rb = isRivalSnap(b);
  if (ra || rb) {
    if (ra && rb) return true;
    const riv = ra ? a : b, other = ra ? b : a;
    if (!other || isWildMonsterSnap(other)) return false;
    if (isVillagerSnap(other)) return !(riv.rival_target && other.village_id === riv.rival_target);
    const hostile = String(riv.hostile_to_csv || '').split(',').filter(Boolean);
    return ![other.peer_id, other.owner_peer_id, other.shadow_of, other.standin_of].some(k => k && hostile.includes(k));
  }
  const va = isVillagerSnap(a), vb = isVillagerSnap(b);
  if (!va && !vb) return false;
  if (va && vb) return !(war && a.village_id !== b.village_id && war(a.village_id, b.village_id));
  const vil = va ? a : b, other = va ? b : a;
  if (!other || isWildMonsterSnap(other)) return false;
  const hostile = String(vil.hostile_to_csv || '').split(',').filter(Boolean);
  return ![other.peer_id, other.owner_peer_id, other.shadow_of, other.standin_of].some(k => k && hostile.includes(k));
}
