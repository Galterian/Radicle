#!/usr/bin/env node
// Oracles for the GameModels layer: definitions check (and catch planted mistakes), agendas pick the expected
// goals, quests read the archive, villages are placed deterministically ≥ 100 hexes apart.
//   node tools/gamemodels-check.mjs → "all gamemodels checks passed"
import assert from 'node:assert/strict';
import { loadGameModels, checkGameModels, compileCatalog, knownIds } from '../gamemodels.mjs';
import { agendaGoal, questMet } from '../agenda.mjs';
import { setVillageCatalog, villageOfCell, villagesNear, villageHexAt, villageFeatureAt, villageResidents, villageWanderers, nearestVillage, compass, isVillageWallAt, villageRep, standingOf, villageColour, villageWallRing, MIN_APART, ORIGIN_MIN, ORIGIN_MAX } from '../js/villages.js';
import { assetFile } from '../asset-root.mjs';

const dist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const m = loadGameModels();
const known = knownIds();
assert.deepEqual(checkGameModels(m, { known, assetFile }), []);

// planted mistakes are caught
const planted = (fn, re) => {
  const c = structuredClone(m); fn(c);
  const errs = checkGameModels(c, { known, assetFile });
  assert.ok(errs.some(e => re.test(e)), `expected ${re} in:\n  ${errs.join('\n  ')}`);
};
planted(c => { c.npc.npc_empire_reeve.unit.life = 9; }, /npc_empire_reeve: unit.life 9/);
planted(c => { c.npc.npc_empire_reeve.agenda.rules = [{ id: 'x', when: { cond: 'nope' }, goal: { do: 'idle' } }]; }, /unknown condition "nope"/);
planted(c => { c.npc.npc_empire_reeve.agenda.rules = [{ id: 'x', when: { var: 'mee.life' }, goal: { do: 'idle' } }]; }, /reads "mee.life"/);
planted(c => { c.npc.npc_empire_reeve.agenda.rules = [{ id: 'x', when: true, goal: { do: 'dance' } }]; }, /unknown goal "dance"/);
planted(c => { c.npc.npc_empire_reeve.unit.deck_effects = ['effect_nope']; }, /unknown deck effect effect_nope/);
planted(c => { c.building.bld_empire_barn.bank.value = 0; }, /bld_empire_barn: bank/);
planted(c => { c.building.bld_empire_barn.card.resources.sprites.base = 'assets/Sprites/Buildings/Empire/Nope.png'; }, /missing sprite/);
planted(c => { c.village.vil_empire.layout[0].at = [1, 1]; }, /centre building stands at \[0,0\]/);
planted(c => { c.village.vil_empire.cap = 25; }, /cap 1..20/);
planted(c => { c.village.vil_empire.residents[0].at = [0, -3]; }, /stands on a building hex/);
planted(c => { c.quest.quest_empire_barricade.need = true; }, /need already holds/);
planted(c => { c.village.vil_empire.team = 'Village'; }, /team must contain \{name\}/);
planted(c => { c.village.vil_empire.wall.gate = [3, 5]; }, /wall.gate must be a corner hex/);
planted(c => { c.village.vil_empire.wall.radius = 10; }, /wall.radius must lie in/);
planted(c => { c.village.vil_empire.residents.find(r => r.post === 'gate').at = [0, 7]; }, /the gate post stands right outside the gate/);
planted(c => { c.village.vil_empire.residents.push({ ...c.village.vil_empire.residents.find(r => r.post === 'gate') }); }, /exactly one gate guard/);
planted(c => { c.village.vil_empire.wall.sprites.joint = 'assets/Sprites/Buildings/Shared/Nope.png'; }, /missing sprite/);

const cat = compileCatalog(m);
// agendas
const npc = (id) => cat.npcs[id].agenda;
const village = { id: 'vil:0,0', radius: 6, cap: 20, units: 8, alarm: false, rep: { hostile: 40, enter: 70, ally_all: 90 } };
const me = { life: 4, life_max: 4, q: 0, r: 0, dist_home: 1 };
const goal = (a, ctx) => agendaGoal(a, { me, village, turn: 3, foe: null, friend: null, stranger: null, ...ctx })?.id;
assert.equal(goal(npc('npc_empire_reeve'), { stranger: { dist: 1, rep: 50, quests_open: 2, quests_ready: 1 } }), 'reward');
assert.equal(goal(npc('npc_empire_reeve'), { stranger: { dist: 2, rep: 50, quests_open: 2, quests_ready: 0 } }), 'ask');
assert.equal(goal(npc('npc_empire_reeve'), { stranger: { dist: 5, rep: 50, quests_open: 1, quests_ready: 0 } }), 'beckon');
assert.equal(goal(npc('npc_empire_reeve'), { stranger: { dist: 1, rep: 35, quests_open: 1, quests_ready: 0 } }), 'walk');   // quest giver + guard (2026-11-29): walks the wall
assert.equal(goal(npc('npc_empire_reeve'), {}), 'walk');
assert.equal(goal(npc('npc_empire_halberdier'), { stranger: { dist: 3, dist_village: 4, rep: 50 } }), 'warn');
assert.equal(goal(npc('npc_empire_halberdier'), { stranger: { dist: 3, dist_village: 4, rep: 75 } }), 'patrol');
assert.equal(goal(npc('npc_empire_halberdier'), { village: { ...village, alarm: true }, foe: { dist: 9 } }), 'alarm');
// villages at war (2026-11-25): wall guards walk the wall, fighters fall on a foe at war; since 2026-11-29 everyone
// fights an enemy near (nobody runs from a foe at war)
assert.equal(goal(npc('npc_empire_pikeman'), {}), 'walk');
assert.equal(goal(npc('npc_empire_pikeman'), { foe: { dist: 3, war: 1 } }), 'war');
assert.equal(goal(npc('npc_empire_archer'), { foe: { dist: 12, war: 1 } }), 'war');
assert.equal(goal(npc('npc_empire_archer'), { foe: { dist: 3, war: 0 } }), 'fight');
assert.equal(goal(npc('npc_empire_archer'), { foe: { dist: 9, war: 0 } }), 'drill');
assert.equal(goal(npc('npc_undead_fighter'), { foe: { dist: 5, war: 1 } }), 'war');
assert.equal(goal(npc('npc_empire_trader'), { foe: { dist: 2, war: 1 } }), 'fight');
assert.equal(goal(npc('npc_empire_halberdier'), { foe: { dist: 3, war: 1 } }), 'war');
assert.equal(goal(npc('npc_empire_mason'), {}), 'mend');
assert.equal(goal(npc('npc_empire_mason'), { foe: { dist: 2 } }), 'fight');
assert.equal(goal(npc('npc_knights_diplomat'), { stranger: { dist: 5, rep: 50 } }), 'offer');
assert.equal(goal(npc('npc_knights_diplomat'), { stranger: { dist: 1, rep: 50 } }), 'greet');
assert.equal(goal(npc('npc_empire_builder'), { foe: { dist: 2 } }), 'fight');
assert.equal(goal(npc('npc_empire_builder'), {}), 'build');
assert.equal(goal(npc('npc_empire_builder'), { village: { ...village, broken: 1 } }), 'mend', 'the builder (+ mason) mends first');
assert.equal(goal(npc('npc_high_elves_lorekeeper'), { stranger: { dist: 2, rep: 50 } }), 'tell');
assert.equal(goal(npc('npc_high_elves_lorekeeper'), { stranger: { dist: 10, rep: 50 } }), 'meet');
assert.equal(goal(npc('npc_empire_reeve'), { stranger: { dist: 10, rep: 50, quests_open: 1, quests_ready: 0 } }), 'beckon');
assert.equal(goal(npc('npc_high_elves_healer'), { friend: { dist: 2, life: 1, life_max: 4 } }), 'heal');
assert.equal(goal(npc('npc_high_elves_elder'), { me: { ...me, life: 2 }, foe: { dist: 2 } }), 'fight');
assert.equal(goal(npc('npc_high_elves_unicorn_rider'), {}), 'roam');
assert.equal(goal(cat.monsters.mon_ruinous_minotaur.agenda, { foe: { dist: 7 } }), 'hunt');
assert.equal(goal(cat.monsters.mon_guardian_of_coverdell.agenda, { foe: { dist: 7 } }), 'rest');
assert.equal(goal(cat.monsters.mon_guardian_of_coverdell.agenda, { foe: { dist: 2 } }), 'defend');
assert.equal(goal(cat.monsters.mon_tangle_spider_2b.agenda, { foe: { dist: 1 } }), 'back_off');
assert.equal(goal(npc('npc_empire_gatekeeper'), { stranger: { dist: 4, rep: 50 } }), 'bar');
assert.equal(goal(npc('npc_empire_gatekeeper'), { stranger: { dist: 2, rep: 70 } }), 'let_in');
assert.equal(goal(npc('npc_empire_gatekeeper'), { stranger: { dist: 12, rep: 50 } }), 'watch');
assert.equal(goal(npc('npc_high_elves_gatekeeper'), { village: { ...village, alarm: true }, foe: { dist: 6 } }), 'alarm');
// quests read the archive
const Qs = cat.quests;
assert.equal(questMet(Qs.quest_high_elves_starfire, { archive: [{ kind: 'effect', id: 'effect_fireball' }] }), true);
assert.equal(questMet(Qs.quest_high_elves_starfire, { archive: [{ kind: 'skill', id: 'effect_fireball' }] }), false);
assert.equal(questMet(Qs.quest_high_elves_frost, { archive: [{ kind: 'effect', id: 'effect_blizzard' }] }), true);
assert.equal(questMet(Qs.quest_empire_barricade, { archive: [{ kind: 'skill', id: 'skill_barricade' }] }), true);
assert.equal(questMet(Qs.quest_empire_supply, { archive: [{ kind: 'creature', id: 'mon_rhox_brute', tags: ['brute'] }] }), true);
assert.equal(questMet(Qs.quest_empire_supply, { archive: [{ kind: 'creature', id: 'mon_dragon', tags: ['boss'] }] }), false);
console.log('gamemodels definitions + agendas + quests: ok');

// villages on the map
setVillageCatalog(cat);
let villages = 0, races = new Set();
for (let s = 0; s < 40; s++) {
  const seed = `seed${s}`;
  const all = [];
  for (let cx = -3; cx <= 3; cx++) for (let cy = -3; cy <= 3; cy++) { const v = villageOfCell(seed, cx, cy); if (v) all.push(v); }
  const o = villageOfCell(seed, 0, 0);
  assert.ok(o, 'the spawn cell always holds a village');
  const od = dist(o, { q: 0, r: 0 });
  assert.ok(od >= ORIGIN_MIN && od <= ORIGIN_MAX, `spawn village ${od} hexes out`);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.ok(dist(all[i], all[j]) >= MIN_APART, `${seed}: ${all[i].id} – ${all[j].id} only ${dist(all[i], all[j])} apart`);
  villages += all.length;
  for (const v of all) races.add(v.race);
  // determinism + the building layer
  assert.deepEqual(villageOfCell(seed, 1, 2), villageOfCell(seed, 1, 2));
  const c = villageHexAt(seed, o.q, o.r);
  assert.equal(c.def.role, 'centre');
  const f = villageFeatureAt(seed, o.q, o.r);
  assert.equal(f.theme, 'fortress'); assert.ok(f.bank.value > 0); assert.ok(f.label.startsWith(o.name));
  assert.equal(villageHexAt(seed, o.q + o.clear_radius + 1, o.r), null);
  assert.ok(villageHexAt(seed, o.q + 1, o.r + 1).clear || villageHexAt(seed, o.q + 1, o.r + 1).def);
  { const first = villageResidents(seed, o).map(rs => rs.name.split(',')[0]).slice(0, cat.races[o.race].person_names.length);
    assert.equal(new Set(first).size, first.length, `${seed}: two villagers share a name (${first})`); }
  for (const rs of villageResidents(seed, o)) assert.ok(!villageHexAt(seed, rs.q, rs.r)?.def && !villageHexAt(seed, rs.q, rs.r)?.wall, 'a resident never starts on a building or the wall');
  for (const w of villageWanderers(seed, o)) { const d = dist(w, o); assert.ok(d >= 30 && d <= 50, `wanderer ${d} out`); }   // 2026-12-05: 30–50
  assert.equal(nearestVillage(seed, 0, 0).id, o.id);
  assert.ok(villagesNear(seed, 0, 0, 300).length >= 1);
}
assert.deepEqual([...races].sort(), Object.keys(cat.races).sort(), 'every race founds villages');

// the map layer: featureAt answers the village buildings, fortressAt gives their bank, labyrinth walls stay out
{
  const fs = await import('node:fs');
  const { setFeatureCatalog, featureAt, labyrinthWallAt } = await import('../js/features.js');
  const { fortressAt, buildingBonusAt } = await import('../js/building-bonus.js');
  const { biomeFor } = await import('../js/biome.js');
  const { featureAt: worldItemAt } = await import('../js/map.js');
  const rel = (p) => new URL(`../../assets/${p}`, import.meta.url);
  setFeatureCatalog(JSON.parse(fs.readFileSync(rel('features/feature_table.json'), 'utf8')));
  for (const seed of ['seed1', 'seed7', 'a1b2c3']) {
    const o = villageOfCell(seed, 0, 0);
    const tpl = cat.villages[o.template];
    for (const l of tpl.layout) {
      const q = o.q + l.at[0], r = o.r + l.at[1];
      const f = featureAt(seed, q, r);
      assert.equal(f?.village?.building, l.building, `${seed}: featureAt(${q},${r})`);
      const fz = fortressAt(seed, q, r);
      assert.deepEqual([fz?.stat, fz?.value], [cat.buildings[l.building].bank.stat, cat.buildings[l.building].bank.value]);
      assert.equal(fortressAt(seed, q, r, new Set([`bld:${q},${r}`])), null, 'a broken village building is gone');
    }
    let walls = 0;
    for (let dq = -o.clear_radius; dq <= o.clear_radius; dq++) for (let dr = -o.clear_radius; dr <= o.clear_radius; dr++) {
      const q = o.q + dq, r = o.r + dr;
      if (dist({ q, r }, o) > o.clear_radius) continue;
      // the wall ring blocks (labyrinthWallAt = every blocking rule), all but its gate; nothing else in the disc does
      const onRing = dist({ q, r }, o) === o.wall.radius && !(q === o.wall.gate.q && r === o.wall.gate.r);
      const lw = labyrinthWallAt(seed, q, r);
      assert.equal(!!lw, onRing, `${seed}: (${q},${r}) wall ${!!lw}, ring ${onRing}`);
      if (lw) { walls++; assert.ok(lw.blocking && lw.kind === 'wall' && lw.id.startsWith('village_wall/') && lw.path); assert.ok(isVillageWallAt(seed, q, r)); }
      const f = featureAt(seed, q, r);
      assert.ok(!f || f.village, `${seed}: only village buildings inside the disc (${q},${r}: ${f?.label})`);
      assert.equal(worldItemAt(seed, q, r), null, `${seed}: a world item inside the village at (${q},${r})`);
      assert.ok(biomeFor(seed).isWalkable(q, r),`${seed}: (${q},${r}) inside the village is ${biomeFor(seed).biomeAt(q, r)} — a village clears its land`);
    }
    assert.equal(walls, 6 * o.wall.radius - 1, 'the whole ring but the gate');
    for (const h of [o.wall.gate, o.wall.inner, o.wall.outer]) assert.equal(labyrinthWallAt(seed, h.q, h.r), null, 'gate, its inner hex and the guard post are open');
    const guard = villageResidents(seed, o).find(rs => rs.post === 'gate');
    assert.deepEqual([guard.q, guard.r], [o.wall.outer.q, o.wall.outer.r], 'the gate guard stands right outside the gate');
    assert.ok(buildingBonusAt(seed, o.q, o.r)?.bonus?.power?.kind === 'fortress');
  }
  console.log('map layer: village buildings are stat-buy fortresses, the disc is clear');
}
// relationship in percent (user 2026-11-24; start 2026-11-29 #2: 65 − |hero − village race goodness| / 2), quest +5,
// a hurt villager −5 (once per unit — the writer keeps one vhit per label), an uninvited entry −5 each, clamped 0..100
{
  const o = villageOfCell('seed3', 0, 0);
  const led = (edits) => [{ peer_id: 'peer:h', world_edits_json: JSON.stringify(edits) }];
  const raceName = cat.races[o.race].wbc3_race, oGood = cat.races[o.race].alignment_pct;
  // the start (user 2026-11-29 #2): 65 − |the hero's goodness (live) − the village race's goodness| / 2, half up
  const base = Math.round(65 - Math.abs(50 - oGood) / 2);   // a hero of no known race: 50 % good
  assert.equal(villageRep('seed3', o, 'peer:h', []), base);
  assert.equal(villageRep('seed3', o, 'peer:h', [], raceName), 65, 'a hero of the village race (the same goodness) starts at 65');
  assert.equal(villageRep('seed3', o, 'peer:h', [], 'High Elves'), Math.round(65 - Math.abs(100 - oGood) / 2));
  assert.equal(villageRep('seed3', o, 'peer:h', [], 'Undead'), Math.round(65 - oGood / 2));
  assert.equal(villageRep('seed3', o, 'peer:h', led([{ id: 'vq:quest_x', v: o.id, d: 5 }, { id: 'vhit:vil_0_0_r1', v: o.id }, { id: 'vhit:vil_0_0_r2', v: o.id }])), base - 5);
  assert.equal(villageRep('seed3', o, 'peer:h', led([{ id: `ventry:${o.id}:1`, v: o.id }, { id: `ventry:${o.id}:2`, v: o.id }, { id: 'vhit:x', v: 'vil:9,9' }])), base - 10);
  // the hero's goodness is LIVE: its deeds (valign) move the start
  assert.equal(villageRep('seed3', o, 'peer:h', led([{ id: 'valign:hit:a', d: -5 }, { id: 'valign:hit:b', d: -5 }]), 'High Elves'), Math.round(65 - Math.abs(90 - oGood) / 2));
  { const V0 = await import('../js/villages.js');
    const hv = { id: 'vil:1,0', race: 'race_high_elves', reputation: { start: 50 } }, uv = { id: 'vil:2,0', race: 'race_undead', reputation: { start: 50 } };
    assert.equal(V0.startRelation(hv, 100), 65, 'same goodness → 65'); assert.equal(V0.startRelation(hv, 0), 15, 'gap 100 → 15'); assert.equal(V0.startRelation(uv, 100), 15); assert.equal(V0.startRelation(uv, 0), 65);
    assert.equal(V0.startRelation(hv, 50), 40, 'gap 50 → 40 (hostile)');
    assert.equal(V0.startRelation({ race: 'race_empire' }, 55), 58, 'half up: 65 − 15 / 2 = 57.5 → 58');
    assert.equal(V0.startRelation({ race: 'race_empire' }, 85), 58, 'the gap is symmetric: |85 − 70| = 15');
    assert.equal(V0.villageRep('s', uv, 'peer:x', [], 'High Elves'), 15); assert.equal(V0.villageRep('s', hv, 'peer:x', [], 'Undead'), 15);
    for (const t of Object.values(cat.villages)) assert.equal(t.reputation.start_same_race, undefined, 'start_same_race is gone'); }
  assert.equal(villageRep('seed3', o, 'peer:h', led(Array.from({ length: 30 }, (_, i) => ({ id: `vhit:u${i}`, v: o.id })))), 0, 'clamped at 0');
  assert.equal(standingOf(39, o.reputation), 'hostile'); assert.equal(standingOf(40, o.reputation), 'stranger');
  assert.equal(standingOf(70, o.reputation), 'welcome'); assert.equal(standingOf(90, o.reputation), 'ally');
  // every village its own colour, never green (allies) nor red (monsters)
  const hueOf = (hex) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
  const cols = new Set();
  for (let cx = -4; cx <= 4; cx++) for (let cy = -4; cy <= 4; cy++) { const c = villageColour('seed3', `vil:${cx},${cy}`); cols.add(c); const h = hueOf(c); assert.ok((h >= 20 && h <= 70) || (h >= 203 && h <= 332), `${c} hue ${h.toFixed(0)}`); }
  assert.ok(cols.size > 40, 'villages wear different colours');
  console.log('relationship: percent rules, race start, clamp, standings; village colours never green / red');
}
assert.equal(compass({ q: 0, r: 0 }, { q: 5, r: 0 }).includes('east'), true);
// directions as the map shows them (north = up the screen)
assert.equal(compass({ q: 0, r: 0 }, { q: 5, r: -5 }), 'north-east'); assert.equal(compass({ q: 0, r: 0 }, { q: 0, r: -5 }), 'north-west'); assert.equal(compass({ q: 0, r: 0 }, { q: 3, r: -6 }), 'north');
assert.equal(compass({ q: 0, r: 0 }, { q: -3, r: 6 }), 'south'); assert.equal(compass({ q: 0, r: 0 }, { q: -5, r: 0 }), 'west');
// dialogues (user 2026-11-24): role people, their own questions, the quest givers + storyteller outside the wall
{
  const { walkWords, intelLine } = await import('../village-life.mjs');
  assert.equal(walkWords(30), 'about 3 minutes\' walk away'); assert.equal(walkWords(2), 'a stone\'s throw away');
  assert.match(intelLine({ kind: 'monster', name: 'Orc', dir: 'north-east', hexes: 30 }, 0), /Orc.*north-east.*3 minutes/);
  assert.ok(!/\d+ hexes/.test(intelLine({ kind: 'village', name: 'Ashford Village', race: 'Empire', dir: 'south', hexes: 240 }, 1)), 'no hex counts in the lore');
  planted(c => { c.village.vil_empire.residents.find(r => r.post === 'outside').at = [-1, 9]; }, /must not stand next to the gate/);
  planted(c => { c.village.vil_empire.residents.find(r => r.post === 'outside').at = [-1, 3]; }, /between the wall and the cleared edge/);
  planted(c => { c.npc.npc_empire_trader.talk[0].id = 'news'; }, /talk: id "news"/);
  planted(c => { c.npc.npc_empire_trader.quests = []; }, /a trader needs a barter/);
  for (const vid of ['vil_empire', 'vil_high_elves']) {
    const t = cat.villages[vid];
    const roles = new Set(t.residents.map(r => cat.npcs[r.npc].role));
    for (const r of ['smith', 'wizard', 'mercenary', 'trader', 'quest_giver', 'storyteller']) assert.ok(roles.has(r), `${vid} has a ${r}`);
    for (const r of t.residents.filter(r => cat.npcs[r.npc].role === 'storyteller')) assert.equal(r.post, 'outside', `${vid}: ${r.npc} waits outside the wall`);
    for (const r of t.residents.filter(r => cat.npcs[r.npc].role === 'quest_giver')) assert.equal(r.post, 'wall', `${vid}: ${r.npc} (+ guard) walks the wall inside`);
  }
  assert.equal(goal(npc('npc_empire_trader'), { stranger: { dist: 2, rep: 50 } }), 'greet');
  assert.equal(goal(npc('npc_high_elves_trader'), { stranger: { dist: 6, rep: 50 } }), 'hawk', 'a trader walks up to a customer');
  assert.equal(goal(npc('npc_empire_trader'), { stranger: { dist: 6, rep: 30 } }), 'idle', 'but not to a hostile one');
  assert.equal(goal(npc('npc_high_elves_mercenary'), { stranger: { dist: 3, dist_village: 4, rep: 50 } }), 'warn');
  assert.equal(goal(npc('npc_empire_mercenary'), { stranger: { dist: 5, dist_village: 4, rep: 70 } }), 'offer', 'a sellsword walks up to a welcome hero');
  assert.equal(questMet(Qs.quest_empire_trade_creature, { archive: [{ kind: 'creature', id: 'mon_rhox_brute' }] }), true);
  assert.equal(Qs.quest_empire_trade_creature.consume && Qs.quest_empire_trade_creature.repeatable, true);
  console.log('dialogues: walking-time lore, role people in both villages, the storyteller outside the wall, the quest giver on it');
}
// hired builders + outposts (user 2026-11-24; hamlet → outpost 2026-11-28): a builder's price is a barter whose reward is the builder; its menu
// names race buildings and a power; some villages are outposts (no wall, few people), never the spawn one
{
  planted(c => { c.npc.npc_empire_trader.builds = c.npc.npc_empire_builder.builds; c.npc.npc_empire_trader.build_max = 2; }, /builds: only a builder builds/);
  planted(c => { c.npc.npc_empire_builder.builds[0].power = { kind: 'fly' }; }, /power.kind not in/);
  planted(c => { c.npc.npc_empire_builder.builds[0].building = 'bld_high_elves_healer'; }, /missing or of another race/);
  planted(c => { c.npc.npc_empire_builder.quests = []; c.quest.quest_empire_hire_builder.giver = 'npc_empire_reeve'; c.npc.npc_empire_reeve.quests.push('quest_empire_hire_builder'); }, /needs its price/);
  planted(c => { c.village.vil_empire_outpost.size = 'tiny'; }, /size: "outpost" or none/);
  for (const id of ['npc_empire_builder', 'npc_high_elves_builder']) {
    const n = cat.npcs[id], price = cat.quests[n.quests[0]];
    assert.ok(price.consume && price.repeatable && price.rewards.some(r => r.kind === 'allies' && r.units.includes(id)), `${id}: hire price`);
    assert.ok(n.builds.some(b => b.id === 'tower') && n.builds.some(b => b.wall), `${id}: a tower and a barricade on the menu`);
  }
  assert.equal(goal(npc('npc_empire_builder'), { stranger: { dist: 5, rep: 50 } }), 'offer', 'a builder for hire walks up to a stranger');
  assert.equal(goal(npc('npc_empire_builder'), { stranger: { dist: 5, rep: 30 } }), 'build', 'but not to a hostile one');
  assert.equal(questMet(Qs.quest_empire_hire_builder, { archive: [{ kind: 'effect', id: 'effect_haste' }] }), true);
  assert.equal(questMet(Qs.quest_high_elves_hire_builder, { archive: [{ kind: 'effect', id: 'effect_haste' }] }), false);
  let outposts = 0, full = 0;
  for (let s = 0; s < 40; s++) for (let cx = -3; cx <= 3; cx++) for (let cy = -3; cy <= 3; cy++) {
    const v = villageOfCell(`seed${s}`, cx, cy);
    if (!v) continue;
    const t = cat.villages[v.template];
    if (t.size === 'outpost') {
      outposts++;
      assert.ok(cx || cy, 'the spawn village is never an outpost');
      assert.equal(v.wall, null, 'an outpost has no wall'); assert.ok(v.team.endsWith('Outpost'));
      const roles = new Set(villageResidents(`seed${s}`, v).map(rs => cat.npcs[rs.npc].role));
      for (const r of ['quest_giver', 'storyteller', 'builder', 'trader']) assert.ok(roles.has(r), `${v.team} has a ${r}`);
    } else full++;
  }
  assert.ok(outposts > 0.25 * (outposts + full) && outposts < 0.5 * (outposts + full), `outposts ${outposts} of ${outposts + full}`);
  console.log(`builders for hire (price + menu) and outposts: ${outposts} outposts, ${full} villages`);
  // villages are neutral in the resolver (contact / area / autotarget): only wild monsters and heroes on the list
  const { villageNeutral } = await import('../village-life.mjs');
  const vil = { peer_id: 'peer:v1', npc_id: 'npc_empire_healer', village_id: 'vil:0,0', alliance: 'village_x', hostile_to_csv: '' };
  const hero = { peer_id: 'peer:h', character_id: 'char_x', alliance: 'player' };
  const wild = { peer_id: 'peer:m', creature_id: 'mon_rhox_brute', alliance: 'npc_b' };
  assert.equal(villageNeutral(vil, hero), true, 'a friendly village and a hero');
  assert.equal(villageNeutral(hero, vil), true);
  assert.equal(villageNeutral(vil, wild), false, 'villagers fight wild monsters');
  assert.equal(villageNeutral({ ...vil, hostile_to_csv: 'peer:h' }, hero), false, 'a hostile village fights the hero');
  assert.equal(villageNeutral({ ...vil, hostile_to_csv: 'peer:h' }, { peer_id: 'peer:s', creature_id: 'mon_x', owner_peer_id: 'peer:h', alliance: 'npc_a' }), false, '…and its summons');
  assert.equal(villageNeutral(vil, { ...vil, peer_id: 'peer:v2', village_id: 'vil:1,0' }), true, 'villages leave each other alone');
  assert.equal(villageNeutral({ ...vil, follower: 1 }, wild), false, 'a follower is no villager');
  assert.equal(villageNeutral(hero, wild), false, 'no village, no say');
  console.log('villages neutral in the resolver: friendly heroes, other villages; hostile heroes + wild monsters fight');
  // the village dragon, the engineer and his siege engines (user 2026-11-25)
  planted(c => { delete c.npc.npc_empire_dragon.unit.breath; }, /a dragon needs unit.breath/);
  planted(c => { c.npc.npc_empire_dragon.unit.tags = ['swimming']; }, /unit.tags: a list of/);
  planted(c => { c.npc.npc_empire_catapult.siege.min = 1; }, /siege catapult: min 2/);
  planted(c => { c.npc.npc_empire_ram.siege.rounds = 0; }, /siege.rounds/);
  planted(c => { c.npc.npc_empire_catapult.quests = ['quest_empire_engine_ram']; }, /gives no quests/);
  planted(c => { c.npc.npc_empire_reeve.siege = c.npc.npc_empire_catapult.siege; }, /exactly the siege role has one/);
  planted(c => { c.npc.npc_empire_engineer.quests = []; for (const k of ['catapult', 'ballista', 'ram']) c.quest[`quest_empire_engine_${k}`].giver = 'npc_empire_reeve'; }, /an engineer needs a consume quest/);
  planted(c => { c.village.vil_empire.residents.find(r => r.post === 'centre').at = [2, -1]; }, /post "centre" stands next to the centre building/);
  planted(c => { c.village.vil_empire.residents.find(r => r.post === 'centre').npc = 'npc_empire_reeve'; }, /only a dragon holds post "centre"/);
  for (const race of ['empire', 'high_elves']) {
    const d = cat.npcs[`npc_${race}_dragon`], u = d.unit;
    assert.deepEqual([u.stats.vitality, u.stats.world, u.stats.matter, u.stats.will, u.breath.range], [30, 30, 30, 30, 2], `${race} dragon 30/30/30/30, breath 2`);
    assert.ok(u.tags.includes('flying'));
    const vt = Object.values(cat.villages).find(v => v.race === `race_${race}` && !v.size);
    assert.ok(vt.residents.some(r => r.npc === `npc_${race}_dragon` && r.post === 'centre') && vt.residents.some(r => r.npc === `npc_${race}_engineer`), `${race} village houses its dragon and engineer`);
    for (const k of ['catapult', 'ballista', 'ram']) {
      const s = cat.npcs[`npc_${race}_${k}`];
      assert.deepEqual([s.role, s.unit.stats.matter, s.unit.stats.vitality + s.unit.stats.world + s.unit.stats.will, s.siege.kind], ['siege', 25, 0, k]);
      const q = cat.quests[`quest_${race}_engine_${k}`];
      assert.ok(q.consume && q.repeatable && q.rewards.some(r => r.kind === 'allies' && r.count === 1 && r.units.includes(`npc_${race}_${k}`)), `${race} ${k}: one archive card`);
    }
    assert.equal(goal(npc(`npc_${race}_dragon`), { foe: { dist: 2 } }), 'breathe');
    assert.equal(goal(npc(`npc_${race}_dragon`), { me: { ...me, dist_home: 5 } }), 'hold', 'the dragon is leashed to the wall, not to its post');
    assert.equal(goal(npc(`npc_${race}_dragon`), { me: { ...me, dist_wall: 4 } }), 'leash');
    assert.equal(goal(npc(`npc_${race}_dragon`), { me: { ...me, dist_wall: 3 } }), 'hold');
  }
  console.log('village dragons (30×4, breath 2, flying, post centre) and engineers (catapult / ballista / ram for one card)');
}
// diplomats, the Ministry, rebirth, the mason, wall guards, fighters, all 16 races, villages at war, alignment (user 2026-11-25)
{
  const V = await import('../js/villages.js'), L = await import('../village-life.mjs');
  planted(c => { delete c.race.race_orcs.alignment_pct; }, /race_orcs: alignment_pct 0..100/);
  planted(c => { c.npc.npc_empire_trader.repairs = { rounds: 3 }; }, /repairs: only a builder mends/);
  planted(c => { c.npc.npc_empire_mason.repairs = { rounds: 9 }; }, /repairs: \{ rounds 1..6 \}/);
  planted(c => { c.village.vil_empire.residents.push({ npc: 'npc_empire_peasant', at: [5, 0] }, { npc: 'npc_empire_peasant', at: [5, -1] }); }, /at most two builders/);
  planted(c => { c.npc.npc_empire_reeve.roles = ['knight']; }, /roles: a non-empty list of other roles/);
  planted(c => { c.npc.npc_empire_reeve.roles = ['quest_giver']; }, /roles: a non-empty list of other roles/);
  planted(c => { c.npc.npc_empire_reeve.roles = ['guard', 'guard']; }, /roles: a non-empty list of other roles/);
  planted(c => { c.npc.npc_empire_reeve.roles = ['siege']; }, /roles: a non-empty list of other roles/);
  planted(c => { c.village.vil_empire.layout = c.village.vil_empire.layout.filter(l => l.building !== 'bld_empire_ministry'); }, /needs the Ministry of Foreign Affairs/);
  planted(c => { c.village.vil_empire.residents.find(r => r.post === 'wall').at = [0, -6]; }, /post "wall" starts on the ring inside the wall/);
  planted(c => { c.npc.npc_empire_diplomat.home = null; }, /a diplomat needs its home/);
  planted(c => { c.quest.quest_empire_engine_ram.rewards = [{ kind: 'sabotage' }]; }, /reward sabotage: a consume quest of a diplomat/);   // (the trader is the diplomat now: its barters may)
  const ALIGN = { race_high_elves: 100, race_wood_elves: 95, race_fey: 85, race_knights: 80, race_dwarves: 75, race_empire: 70, race_barbarians: 60, race_orcs: 55, race_minotaurs: 45, race_ssrathi: 40, race_dark_dwarves: 35, race_dark_elves: 30, race_swarm: 20, race_daemons: 15, race_plaguelords: 5, race_undead: 0 };
  assert.deepEqual(Object.keys(cat.races).sort(), Object.keys(ALIGN).sort(), 'the 16 races');
  for (const [race, pct] of Object.entries(ALIGN)) {
    assert.equal(cat.races[race].alignment_pct, pct, `${race} ${pct}%`);
    const vt = Object.values(cat.villages).find(v => v.race === race && !v.size), roles = vt.residents.map(r => cat.npcs[r.npc]);
    // the 11-unit village (user 2026-11-29): 10 residents + 1 wanderer, cap 20, roles merged into one NPC each
    assert.equal(vt.cap, 20); assert.equal(vt.residents.length, 10, `${race}: 10 residents`); assert.equal(vt.wanderers.npcs.length, 2, `${race}: 2 wanderers`);   // 2026-12-05: two per village
    // wanderer rogues (2026-12-06): two different wanderers, Rogues with Invisibility first in the deck (a wild deck keeps
    // the first 4 effects); the 2nd walked home is the ambusher (Rogue, Invisibility), whose barter trades an Invisibility
    const [w1, w2] = vt.wanderers.npcs;
    assert.notEqual(w1, w2, `${race}: two different wanderers`);
    for (const w of [w1, w2]) assert.ok(cat.npcs[w].unit.classes?.includes('class_rogue') && cat.npcs[w].unit.deck_effects[0] === 'effect_invisibility', `${race}: ${w} a Rogue, Invisibility first`);
    const amb = Object.entries(cat.npcs).find(([, n]) => n.rescued_from === w2);
    assert.ok(amb && amb[1].role === 'ambusher' && amb[1].unit.classes?.includes('class_rogue') && amb[1].unit.deck_effects.includes('effect_invisibility'), `${race}: the 2nd wanderer walked home is a Rogue ambusher`);
    assert.ok((amb[1].quests || []).some(q => cat.quests[q]?.consume && cat.quests[q].rewards.some(r => r.kind === 'effect' && r.id === 'effect_invisibility')), `${race}: the ambusher trades an Invisibility`);
    const count = (f) => roles.filter(f).length;
    assert.deepEqual([count(n => n.role === 'dragon'), count(n => n.role === 'builder'), count(n => n.repairs && n.builds), count(n => n.role === 'fighter'), vt.residents.filter(r => r.post === 'gate').length, vt.residents.filter(r => r.post === 'wall').length],
      [1, 1, 1, 0, 1, 1], `${race}: 1 dragon, 1 builder (for hire + repairs), no fighters, 1 gate unit, the quest giver on the wall`);
    for (const role of ['quest_giver', 'storyteller', 'trader', 'smith', 'wizard', 'mercenary', 'healer', 'engineer', 'diplomat', 'guard']) assert.equal(count(n => V.npcHasRole(n, role)), role === 'guard' ? 2 : 1, `${race}: one ${role}`);
    assert.deepEqual(vt.residents.map(r => [r.post === 'gate' ? 'gate' : cat.npcs[r.npc].role, ...(cat.npcs[r.npc].roles || [])].join('+')),
      ['gate', 'dragon', 'quest_giver+guard', 'storyteller+healer', 'trader+diplomat', 'builder', 'engineer', 'wizard', 'smith', 'mercenary'], `${race}: the slot order`);
    assert.deepEqual(L.activeUnits(L.villageUnits('seed1', { id: 'vil:9,9', q: 0, r: 0, template: vt.id === 'vil_empire' ? 'vil_empire' : Object.keys(cat.villages).find(k => cat.villages[k] === vt), name: 'X', race }, { turn: 1, founded: 0 }), 20).map(u => u.label.replace(/^vil_9_9_r/, '')),
      ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], `${race}: ROLE_PRIORITY walks the slot order`);
    assert.ok(vt.layout.some(l => cat.buildings[l.building].role === 'ministry'), `${race}: its Ministry`);
    for (const r of vt.residents) { const n = cat.npcs[r.npc]; if (n.home && n.role !== 'builder') assert.ok(vt.layout.some(l => l.building === n.home), `${race}: ${r.npc} is reborn in its home ${n.home}`); }
    assert.ok(Object.values(cat.villages).some(v => v.race === race && v.size === 'outpost'), `${race} outpost`);
    for (const b of vt.layout) assert.ok(!cat.buildings[b.building].produces, `${race}: ${b.building} produces nobody (they are reborn)`);
  }
  // relations: 100 − 2·gap, +5 per diplomat led, −5 per spy mission, war under 40
  const he = { id: 'vil:1,0', race: 'race_high_elves' }, un = { id: 'vil:2,0', race: 'race_undead' }, em = { id: 'vil:3,0', race: 'race_empire' }, orc = { id: 'vil:4,0', race: 'race_orcs' };
  assert.equal(V.villageRelation(he, em), 40); assert.equal(V.villageRelation(he, un), 0); assert.equal(V.villageRelation(em, orc), 70); assert.equal(V.villageRelation(he, he), 100);
  assert.equal(V.atWar(he, em), false); assert.equal(V.atWar(he, un), true);
  const led = (edits, id = 'peer:h') => ({ peer_id: id, world_edits_json: JSON.stringify(edits) });
  const ledger = [led([{ id: `vdip:${V.pairKey(he.id, em.id)}`, v: he.id, v2: em.id, d: 5 }]), led([{ id: `vdip:${V.pairKey(he.id, em.id)}`, v: em.id, v2: he.id, d: 5 }], 'peer:h2')];
  assert.equal(V.villageRelation(he, em, V.diplomacyLedger(ledger)), 50, 'two heroes led diplomats: +10');
  const spied = [...ledger, led([{ id: `vspy:${V.pairKey(he.id, em.id)}#1`, v: em.id, v2: he.id, d: -5 }, { id: `vspy:${V.pairKey(he.id, em.id)}#2`, v: em.id, v2: he.id, d: -5 }, { id: `vspy:${V.pairKey(he.id, em.id)}#3`, v: em.id, v2: he.id, d: -5 }], 'peer:s')];
  assert.equal(V.villageRelation(he, em, V.diplomacyLedger(spied)), 35); assert.equal(V.atWar(he, em, V.diplomacyLedger(spied)), true, 'spies drive them to war');
  const emV = { ...em, reputation: cat.villages.vil_empire.reputation };
  // (a hero of no known race: 50 % good → starts at 65 − |50 − 70| / 2 = 55 with the Empire, 65 − 50 / 2 = 40 with the High Elves)
  assert.equal(V.villageRep('s', emV, 'peer:s', spied), 70, 'the spy\'s client: +5 per mission'); assert.equal(V.villageRep('s', { ...he, reputation: cat.villages.vil_high_elves.reputation }, 'peer:s', spied), 40, 'the target never knows');
  assert.equal(V.villageRep('s', emV, 'peer:w', [led([{ id: 'vhome:x_w0', v: em.id, d: 5 }], 'peer:w')]), 60, 'a wanderer walked home');
  // the ruler (2026-12-06): allies at 80, ruler at 90; the earliest claim still standing at ≥ 90 rules; the race's title
  assert.equal(emV.reputation.ally_all, 80); assert.equal(emV.reputation.ruler, 90); assert.equal(V.rulerTitle(emV), 'Governor');
  { const claim = (id, turn, d) => led([{ id: 'vq:a', v: em.id, d }, { id: `vrule:${em.id}`, v: em.id, race: '', turn }], id);
    assert.equal(V.villageRuler('s', emV, [claim('peer:b', 9, 40), claim('peer:a', 4, 40)])?.peer_id, 'peer:a', 'the earliest claim rules');
    assert.equal(V.villageRuler('s', emV, [claim('peer:b', 9, 40), claim('peer:a', 4, 30)])?.peer_id, 'peer:b', 'one fallen under 90 is deposed (55 + 30 = 85)');
    assert.equal(V.villageRuler('s', emV, [claim('peer:b', 4, 40), claim('peer:a', 4, 40)])?.peer_id, 'peer:a', 'a tie: the smaller peer id');
    assert.equal(V.villageRuler('s', emV, [led([{ id: 'vq:a', v: em.id, d: 40 }], 'peer:c')]), null, 'no claim, no ruler');
    const rd = [led([{ id: `vrdip:${V.pairKey(he.id, em.id)}#1`, v: em.id, v2: he.id, d: -5 }], 'peer:r')];
    assert.equal(V.villageRelation(he, em, V.diplomacyLedger(rd)), 35, "the ruler's enmity: −5"); }
  // the hero's alignment: its race + its deeds; neutrality of villages at war
  assert.equal(V.heroAlignment([], 'peer:x', 'Undead'), 0); assert.equal(V.heroAlignment([], 'peer:x', ''), 50); assert.equal(V.heroAlignment([], 'peer:x', 'High Elves'), 100);
  assert.equal(V.heroAlignment([led([{ id: 'valign:hit:a', d: -5 }, { id: 'valign:hit:b', d: -5 }, { id: 'valign:quest:q', d: 5 }], 'peer:x')], 'peer:x', 'Empire'), 65);
  assert.equal(V.heroAlignment([led([{ id: 'valign:quest:q', d: 5 }], 'peer:x')], 'peer:x', 'High Elves'), 100, 'clamped');
  const a = { peer_id: 'peer:a', npc_id: 'npc_undead_fighter', village_id: un.id }, b = { peer_id: 'peer:b', npc_id: 'npc_high_elves_longbow', village_id: he.id };
  assert.equal(L.villageNeutral(a, b), true, 'no war judge: neutral');
  assert.equal(L.villageNeutral(a, b, (x, y) => V.atWar(x === un.id ? un : he, y === un.id ? un : he)), false, 'villages at war fight');
  assert.equal(L.villageNeutral(a, { ...a, peer_id: 'peer:c' }, () => true), true, 'one village never fights itself');
  // repairs: a broken building counts until a repair as late
  assert.deepEqual([...V.brokenHexes([{ id: 'bld:1,2', gone: true, at: 10 }, { id: 'bld:3,4', gone: true, at: 10 }, { id: 'vfix:3,4', at: 12 }])], ['1,2']);
  assert.deepEqual([...V.brokenHexes([{ id: 'vfix:3,4', at: 12 }, { id: 'bld:3,4', gone: true, at: 20 }])], ['3,4'], 'broken again after the repair');
  // rebirth: 20 turns (a fighter 50) from its home building, a new life label; a broken home waits; a recruit leaves the slot empty
  let vx = null;
  for (let cx = 1; cx < 6 && !vx; cx++) for (let cy = 0; cy < 6 && !vx; cy++) { const v = villageOfCell('seed1', cx, cy); if (v && !cat.villages[v.template].size) vx = v; }
  const res = villageResidents('seed1', vx), ri = res.findIndex(r => V.npcHasRole(cat.npcs[r.npc], 'diplomat'));
  const dl = res[ri].label;
  const units = (gone, turn, broken) => L.villageUnits('seed1', vx, { turn, founded: 0, gone, broken });
  assert.equal(units(new Map(), 5).length, 10);
  assert.equal(units(new Map([[dl, 10]]), 29).some(u => u.label.startsWith(dl)), false, 'not before 20 turns');
  const back = units(new Map([[dl, 10]]), 30).find(u => u.label.startsWith(dl));
  assert.equal(back?.label, `${dl}_g1`); assert.equal(back.born, 30);
  const site = L.rebirthSite(vx, res[ri].npc);
  assert.equal(site.building, cat.npcs[res[ri].npc].home, 'the trader + diplomat comes back from its home');
  assert.equal(units(new Map([[dl, 10]]), 40, new Set([`${site.q},${site.r}`])).some(u => u.label.startsWith(dl)), false, 'a broken home trains nobody');
  assert.equal(L.respawnDelay({ role: 'fighter' }), 50, 'an outpost fighter after 50'); assert.equal(L.respawnDelay(cat.npcs[res[ri].npc]), 20);
  assert.equal(units(new Map([[dl, null]]), 400).some(u => u.label.startsWith(dl)), false, 'led away and alive: no rebirth');
  const bi = res.findIndex(r => cat.npcs[r.npc].role === 'builder');
  assert.equal(L.rebirthSite(vx, res[bi].npc).building, cat.villages[vx.template].layout[0].building, 'the builders come back from the centre');
  console.log('diplomats + Ministry, rebirth (20 / 50 turns), builder + mason, 16 races (11 units, merged roles), relations, spies, war, alignment');
}
// the 11-unit village (user 2026-11-29): everyone fights an enemy near, nobody runs from a foe at war; the gate unit and
// the dragon never more than 3 hexes past the wall; the engines only at war / under attack; the dragon's roar
{
  const V = await import('../js/villages.js'), L = await import('../village-life.mjs');
  const all = new Set();
  for (const t of Object.values(cat.villages)) for (const r of t.residents) all.add(r.npc);
  for (const id of all) {
    const n = cat.npcs[id];
    if (n.role === 'siege') continue;
    const alert = n.agenda.params.alert ?? 3;
    for (const war of [0, 1]) {
      const g = agendaGoal(n.agenda, { me, village, turn: 3, foe: { id: 'peer:f', dist: 1, war, life: 3, life_max: 4 }, friend: null, stranger: null });
      assert.equal(g?.goal?.do, 'attack', `${id}: an enemy next to it (war ${war}) → it fights (${g?.id})`);
      const g2 = agendaGoal(n.agenda, { me, village, turn: 3, foe: { id: 'peer:f', dist: alert, war, life: 3, life_max: 4 }, friend: null, stranger: null });
      assert.notEqual(g2?.goal?.do, 'flee', `${id}: never runs from an enemy near (${g2?.id})`);
    }
    if (V.npcHasRole(n, 'healer')) assert.equal(agendaGoal(n.agenda, { me, village, turn: 3, foe: { dist: 2 }, friend: { dist: 2, life: 1, life_max: 4 } })?.goal?.do, 'heal', `${id}: heals a hurt friend first`);
  }
  for (const race of Object.keys(cat.races)) {
    const vt = Object.values(cat.villages).find(v => v.race === race && !v.size);
    const gate = cat.npcs[vt.residents.find(r => r.post === 'gate').npc], drg = cat.npcs[vt.residents.find(r => r.post === 'centre').npc];
    for (const n of [gate, drg]) {
      assert.equal(agendaGoal(n.agenda, { me: { ...me, dist_wall: 4 }, village, turn: 3, foe: { dist: 2 } })?.goal?.do, 'return', `${n.id}: back within 3 of the wall, even with a foe near`);
      assert.equal(agendaGoal(n.agenda, { me: { ...me, dist_wall: 3 }, village, turn: 3, foe: { dist: 2 } })?.goal?.do, 'attack', `${n.id}: fights within the leash`);
    }
    const qg = cat.npcs[vt.residents.find(r => cat.npcs[r.npc].role === 'quest_giver').npc];
    assert.deepEqual(agendaGoal(qg.agenda, { me, village, turn: 3 })?.goal, { do: 'post', at: 'wall' }, `${qg.id}: patrols along the wall, inside`);
  }
  // layout 2: the cap stays 20 with the engines (no longer + 3)
  const t2 = V.templateOf('vil_empire', 2);
  assert.equal(t2.cap, 20); assert.equal(t2.residents.filter(r => r.post === 'siege').length, 3);
  // attacked or not: the snapshots + the ledger (pure)
  const vv = { id: 'vil:0,0', q: 0, r: 0, radius: 3, clear_radius: 5, wall: { radius: 4 }, reputation: { threat_radius: 5 } };
  const at = (q, r, x) => ({ tile_q: q, tile_r: r, life: 3, ...x });
  assert.equal(L.villageAttack(vv, [], [], { turn: 10 }), null);
  assert.equal(L.villageAttack(vv, [at(6, 0, { peer_id: 'peer:m', creature_id: 'mon_x', alliance: 'npc_b', name: 'Orc' })], [], { turn: 10 })?.why, 'monster');
  assert.equal(L.villageAttack(vv, [at(9, 0, { peer_id: 'peer:m', creature_id: 'mon_x', alliance: 'npc_b' })], [], { turn: 10 }), null, 'farther than 3 past the wall: not yet');
  const vil = at(1, 0, { peer_id: 'peer:v', npc_id: 'npc_empire_reeve', village_id: vv.id, hostile_to_csv: 'peer:h' });
  assert.equal(L.villageAttack(vv, [vil, at(3, 0, { peer_id: 'peer:h', character_id: 'c' })], [], { turn: 10 })?.why, 'hostile');
  assert.equal(L.villageAttack(vv, [vil, at(3, 0, { peer_id: 'peer:s', creature_id: 'mon_y', owner_peer_id: 'peer:h', alliance: 'npc_a' })], [], { turn: 10 })?.why, 'hostile', 'its summons too');
  assert.equal(L.villageAttack(vv, [{ ...vil, hostile_to_csv: '' }, at(3, 0, { peer_id: 'peer:h', character_id: 'c' })], [], { turn: 10 }), null, 'a welcome hero is no attack');
  const foreign = at(2, 0, { peer_id: 'peer:w', npc_id: 'npc_undead_quest_giver', village_id: 'vil:5,5' });
  assert.equal(L.villageAttack(vv, [foreign], [], { turn: 10, war: () => true })?.why, 'war');
  assert.equal(L.villageAttack(vv, [foreign], [], { turn: 10, war: () => false }), null);
  assert.equal(L.villageAttack(vv, [], [{ id: 'vhit:vil_0_0_r3', v: vv.id, at: 27 }], { turn: 10 })?.why, 'hit', 'hurt 1 turn ago');
  assert.equal(L.villageAttack(vv, [], [{ id: 'vhit:vil_0_0_r3', v: vv.id, at: 21 }], { turn: 10 }), null, 'hurt 3 turns ago: over');
  assert.equal(L.villageAttack(vv, [], [{ id: 'vgone:vil_0_0_r3', v: vv.id, turn: 9 }], { turn: 10 })?.why, 'killed');
  assert.equal(L.villageAttack(vv, [], [{ id: 'vwall:4,0', v: vv.id, at: 30 }], { turn: 10 })?.why, 'wall');
  assert.equal(L.siegeWanted(false, null), false); assert.equal(L.siegeWanted(true, null), true); assert.equal(L.siegeWanted(false, { why: 'monster' }), true);
  assert.equal(L.ROAR_RADIUS, 100);
  console.log('11-unit villages: everyone fights, the gate unit + dragon leashed 3 past the wall, quest giver on the wall, engines only at war / attacked');
}
// R5–R8 (user 2026-11-29): dens and their guardians, tower wear / targets, raids (record, phases, party, target, allies)
{
  const fs = await import('node:fs');
  const V = await import('../js/villages.js'), L = await import('../village-life.mjs');
  const D = await import('../js/dens.js'), R = await import('../village-raid.mjs');
  const { setBigFeatureCatalog } = await import('../js/bigfeature.js');
  setBigFeatureCatalog(JSON.parse(fs.readFileSync(new URL('../../assets/terrain_bigfeatures/bigfeature_table.json', import.meta.url), 'utf8')));
  // planted raid blocks
  planted(c => { c.village.vil_empire.raid = { ...c.village.vil_empire.raid, max_party: 0 }; }, /raid\.max_party: an integer/);
  planted(c => { c.village.vil_empire.raid = { ...c.village.vil_empire.raid, party_roles: ['dragon'] }; }, /raid\.party_roles/);
  planted(c => { c.village.vil_empire.raid = { ...c.village.vil_empire.raid, nope: 1 }; }, /raid\.nope: unknown/);
  planted(c => { c.village.vil_empire.raid = { ...c.village.vil_empire.raid, max_party: 6, party_roles: ['smith'] }; }, /fewer party_roles than max_party/);
  const outpost = Object.keys(m.village).find(id => m.village[id].size);
  if (outpost) planted(c => { c.village[outpost].raid = { max_party: 2, party_roles: ['fighter', 'dragon'] }; }, /no siege \/ dragon\)/);   // an outpost raids (2026-12-25), never with its dragon
  if (outpost) planted(c => { c.village[outpost].residents = c.village[outpost].residents.filter(r => c.npc[r.npc]?.role !== 'fighter'); c.village[outpost].raid = { max_party: 1, party_roles: ['quest_giver'] }; }, /only with a fighter/);
  assert.ok(Object.values(cat.villages).filter(t => !t.size).every(t => t.raid), 'every full village has its raid block');
  // layout ~v4 (2026-12-07 "increase the city radius by 1"): a walled village's ring 5, disc 4, cleared 6; ~v3 keeps 4
  const v4 = villageOfCell('grow0~v4', 0, 0), v3 = villageOfCell('grow0~v3', 0, 0);
  assert.deepEqual([v4.wall?.radius, v4.radius, v4.clear_radius, v4.towers?.length, v3.wall?.radius, v3.radius], [5, 4, 6, 4, 4, 3], 'the ~v4 village is one hex bigger');
  assert.deepEqual([villageWallRing(v4).hexes.length, villageWallRing(v4).hexes.filter(h => h.tower).length, villageWallRing(v3).hexes.length], [30, 4, 24], 'the ~v4 wall ring: 6 × 5 hexes');
  // layout ~v5 (2026-12-08 "buildings bigger, occupying multiple tiles … villages around 40 apart"): native-size
  // templates (each building on its GameModels footprint, blocking), a 40-hex grid, ≥ 26 apart, cleared disc ≤ 13
  {
    const BB = await import('../js/building-bonus.js');
    const hl5 = ([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
    const DIRS6 = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    const bad = [];
    // ~v6 (layout 5, 2026-12-09 "space … and the dragon is not hidden"): the same rules, plus a free hex between any two
    // footprints and no resident starting behind a building's picture (the renderer draws the building over it)
    const { hexToPixel: h2p, HEX_SIZE: HS, H_SQUASH: HSQ } = await import('../js/hex.js');
    const pics = (t) => t.layout.map(l => { const b = cat.buildings[l.building] || {}, body = b.sprite_body, px = b.sprite_px; if (!body && !px) return null;
      const P = V.footprintOffsets(l.footprint).map(o => h2p(l.at[0] + o[0], l.at[1] + o[1])), cx = (Math.min(...P.map(p => p.x)) + Math.max(...P.map(p => p.x))) / 2;
      const bottom = Math.max(...P.map(p => p.y)) + 2 * HS * HSQ * 0.3, w = body ? body[2] - body[0] : px[0], h = body ? body[3] - body[1] : px[1];
      return { x0: cx - w * 0.46, x1: cx + w * 0.46, y0: bottom - h, y1: bottom, id: l.building }; }).filter(Boolean);
    for (const L of [4, 5]) for (const id of Object.keys(cat.villages).sort()) {
      const t = V.templateOf(id, L), blk = new Map();
      if (L === 5) {
        const own = new Map();
        t.layout.forEach((l, i) => { for (const o of V.footprintOffsets(l.footprint)) own.set(`${l.at[0] + o[0]},${l.at[1] + o[1]}`, i); });
        for (const [k, i] of own) { const [q, r] = k.split(',').map(Number); for (const d of DIRS6) { const j = own.get(`${q + d[0]},${r + d[1]}`); if (j !== undefined && j !== i) bad.push(`${id} ~v6: ${t.layout[i].building} touches ${t.layout[j].building}`); } }
        const P = pics(t);
        for (const rs of t.residents) if (!rs.post || rs.post === 'centre') { const p = h2p(rs.at[0], rs.at[1]), o = P.find(o => p.x > o.x0 && p.x < o.x1 && p.y > o.y0 && p.y < o.y1); if (o) bad.push(`${id} ~v6: ${rs.npc} starts behind ${o.id}`); }
      }
      for (const l of t.layout) for (const o of V.footprintOffsets(l.footprint)) { const k = `${l.at[0] + o[0]},${l.at[1] + o[1]}`; if (blk.has(k)) bad.push(`${id}: ${l.building} on ${blk.get(k)}`); blk.set(k, l.building); }
      for (const l of t.layout) if (l.footprint !== V.footprintOf(cat.buildings[l.building])) bad.push(`${id}: ${l.building} footprint ${l.footprint}`);
      const R = t.wall?.radius || 0, lim = R ? R - 1 : t.radius + 2;
      for (const tw of t.towers || []) blk.set(`${tw.at}`, 'tower');
      const start = R ? [t.wall.gate[0] / R * (R - 1), t.wall.gate[1] / R * (R - 1)] : [0, -lim];
      const seen = new Set([`${start}`]), st = [start];
      while (st.length) { const h = st.pop(); for (const d of DIRS6) { const n = [h[0] + d[0], h[1] + d[1]], k = `${n}`; if (seen.has(k) || blk.has(k) || hl5(n) > lim) continue; seen.add(k); st.push(n); } }
      for (const l of t.layout) if (!V.footprintOffsets(l.footprint).some(o => DIRS6.some(d => seen.has(`${l.at[0] + o[0] + d[0]},${l.at[1] + o[1] + d[1]}`)))) bad.push(`${id}: ${l.building} cannot be reached from the gate`);
      for (const rs of t.residents) if (blk.has(`${rs.at}`)) bad.push(`${id}: ${rs.npc} stands on ${blk.get(`${rs.at}`)}`);
      if (t.clear_radius > 13) bad.push(`${id}: cleared disc ${t.clear_radius} > 13 (the ~v5 inset)`);
      if (R && t.layout.some(l => V.footprintOffsets(l.footprint).some(o => hl5([l.at[0] + o[0], l.at[1] + o[1]]) > R - 2))) bad.push(`${id}: a building on the wall's inner ring`);
    }
    assert.deepEqual(bad, [], 'every ~v5 / ~v6 template packs its footprints apart, reachable from the gate, inside the wall (~v6: spaced, residents in the open)');
    assert.deepEqual(['s~v5', 's~v6'].map(V.villageLayoutOf), [4, 5], '~v6 seeds use the spaced native layout');
    let min5 = Infinity, sum5 = 0, n5 = 0;
    for (let s = 0; s < 40; s++) {
      const seed = `v5scan${s}~v5`, vs = [];
      for (let cx = -3; cx <= 3; cx++) for (let cy = -3; cy <= 3; cy++) { const v = villageOfCell(seed, cx, cy); if (v) vs.push(v); }
      for (const a of vs) { let best = Infinity; for (const b of vs) if (a !== b) best = Math.min(best, hl5([a.q - b.q, a.r - b.r])); min5 = Math.min(min5, best); if (best < Infinity) { sum5 += best; n5++; } }
    }
    assert.ok(min5 >= 26, `~v5 villages ≥ 26 apart (got ${min5})`);
    assert.ok(sum5 / n5 >= 32 && sum5 / n5 <= 46, `~v5 nearest neighbour ~40 on average (got ${(sum5 / n5).toFixed(1)})`);
    // a footprint's hexes are one fortress: the anchor's id, near along its whole edge, gone with it
    // (the first village near the origin with a 19-hex building)
    let v5 = null, big = null;
    for (let cx = 0; cx <= 4 && !big; cx++) for (let cy = 0; cy <= 4 && !big; cy++) { const v = villageOfCell('grow0~v5', cx, cy); big = v && V.villageTemplate(v)?.layout.find(l => l.footprint === 19); if (big) v5 = v; }
    assert.ok(big, 'a ~v5 village with a 19-hex building');
    assert.equal(v5.layout, 4);
    const aq = v5.q + big.at[0], ar = v5.r + big.at[1], fz = BB.fortressAt('grow0~v5', aq + 2, ar - 1);
    assert.deepEqual([fz?.id, fz?.hexes?.length, BB.fortressDistance(fz, aq + 3, ar - 1), BB.fortressDistance(fz, aq + 4, ar - 1)], [`bld:${aq},${ar}`, 19, 1, 2], 'a 19-hex building: one fortress, next to it along its edge');
    assert.equal(BB.fortressAt('grow0~v5', aq + 1, ar, new Set([`bld:${aq},${ar}`])), null, 'broken: every hex of it opens');
    assert.equal(V.villageHexAt('grow0~v5', aq + 1, ar)?.part?.q ?? V.villageHexAt('grow0~v5', aq + 1, ar)?.anchor?.q, aq);
    // older layouts are untouched: no footprints there
    assert.ok(V.templateOf('vil_empire', 3).layout.every(l => l.footprint === undefined) && V.templateOf('vil_empire', 1).layout.every(l => l.footprint === undefined), '~v4 and older keep 1-hex buildings');
    console.log(`~v5: native footprints packed in all ${Object.keys(cat.villages).length} templates, villages ≥ ${min5} apart (mean ${(sum5 / n5).toFixed(1)}), a footprint = one fortress; ~v6: spaced, no resident behind a building`);
  }
  // R5 dens
  const seed = 'raidscan0~v2', v = villageOfCell(seed, 0, 0);
  assert.ok(D.DEN.test('Lair (Goblin)') && D.DEN.test('Harpy nest') && !D.DEN.test('Crypt'), 'den names');
  const dens = D.densNear(seed, v.q, v.r, 50);
  assert.ok(dens.length > 0, `a den near the ${seed} village`);
  const den = dens[0];
  assert.deepEqual(D.denAt(seed, den.q, den.r)?.id, `den:${den.q},${den.r}`);
  const gs = D.denGuardians(seed, den, ['mon_a', 'mon_b', 'mon_c']);
  assert.ok(gs.length >= 2 && gs.length <= 3, '2–3 guardians');
  assert.deepEqual(gs, D.denGuardians(seed, den, ['mon_a', 'mon_b', 'mon_c']), 'deterministic');
  assert.ok(gs.every(g => /^den_m?\d+_m?\d+_\d$/.test(g.label) && ['mon_a', 'mon_b', 'mon_c'].includes(g.creature_id)));
  let st = D.denState(seed, den, []);
  assert.equal(st.broken, null); assert.equal(st.cleared, false);
  const fell = gs.map(g => ({ id: `dgone:${g.label}`, den: `${den.q},${den.r}`, turn: 5 }));
  assert.equal(D.denState(seed, den, fell.slice(1)).cleared, false, 'one guardian still stands');
  assert.equal(D.denState(seed, den, fell).cleared, true);
  const broke = [...fell, { id: `dden:${den.q},${den.r}`, q: den.q, r: den.r, turn: 7, by_raid: 'X Village' }];
  st = D.denState(seed, den, broke);
  assert.equal(st.broken?.turn, 7);
  assert.match(D.denCardText(seed, den, broke), /BROKEN on turn 7 by the raid of X Village/);
  assert.match(D.denCardText(seed, den, []), /guardians lair here/);
  // R8 towers
  const tw = { q: 10, r: -3 };
  const hits = [{ id: 'vtwr:10,-3#30:a', d: 1, at: 30 }, { id: 'vtwr:10,-3#30:a', d: 1, at: 30 }, { id: 'vtwr:10,-3#31:b', d: 1, at: 31 }, { id: 'vtwr:9,-3#31:b', d: 1, at: 31 }];
  assert.equal(V.towerHits(hits, 10, -3), 2, 'a duplicate id counts once, another tower apart');
  assert.equal(V.towerHp(hits, 10, -3), V.TOWER_HP - 2);
  assert.equal(V.towerHp([...hits, { id: 'made:10,-3', at: 40 }], 10, -3), V.TOWER_HP, 'a rebuilt tower: full HP');
  assert.equal(V.towerHp([...hits, ...[32, 33, 34].map(a => ({ id: `vtwr:10,-3#${a}:c`, d: 1, at: a }))], 10, -3), 0, 'clamped at 0');
  const T = (id, q, r, life) => ({ id, q, r, life });
  assert.equal(V.towerTarget(tw, [T('peer:b', 12, -3, 3), T('peer:a', 13, -3, 1)])?.id, 'peer:b', 'the nearest');
  assert.equal(V.towerTarget(tw, [T('peer:b', 12, -3, 3), T('peer:a', 12, -4, 1)])?.id, 'peer:a', 'a tie: the weaker');
  assert.equal(V.towerTarget(tw, [T('peer:b', 12, -3, 2), T('peer:a', 12, -4, 2)])?.id, 'peer:a', 'then the smaller id');
  assert.equal(V.towerTarget(tw, [T('peer:b', 10 + V.TOWER_RANGE + 1, -3, 2)]), null, 'out of range');
  assert.equal(V.towerTarget(tw, [T('peer:b', 11, -3, 0)]), null, 'the dead');
  // R6 raids
  const cfg = R.raidCfg(v);
  assert.equal(cfg.cooldown_turns, 50); assert.equal(cfg.respawn_turns, 50);   // a raid per 50 turns (2026-12-05)
  assert.equal(cfg.max_party, 6);
  assert.equal(R.raidCfg(v, { wait_turns: 2, den_radius: undefined }).wait_turns, 2); assert.equal(R.raidCfg(v, { den_radius: undefined }).den_radius, 50);
  const units = L.villageUnits(seed, v, { turn: 100, founded: 0, gone: new Map(), broken: new Set() });
  assert.equal(R.villageFull(seed, v, units, new Map()), true, 'every resident slot alive');
  const resid = V.villageResidents(seed, v), lost = resid.find(x => x.post !== 'gate').label;
  const less = units.filter(u => L.homeLabel(u.label) !== lost);
  assert.equal(R.villageFull(seed, v, less, new Map([[lost, 98]])), false, 'one fallen');
  assert.equal(R.villageFull(seed, v, less, new Map([[lost, null]])), true, 'one led away by a hero does not block');
  const party = R.raidParty(seed, v, units, [], cfg);
  assert.ok(party.length >= 1 && party.length <= cfg.max_party);
  assert.equal(party[0].role, 'quest_giver', 'the quest giver + guard leads');
  assert.ok(party.every(x => x.label !== resid.find(y => y.post === 'gate').label && cat.npcs[x.npc]?.role !== 'dragon' && x.role !== 'siege'), 'no GateKeeper, dragon or engine');
  const wl = V.villageWanderers(seed, v)[0];
  if (wl) assert.ok(R.raidParty(seed, v, units, [{ id: `vhome:${wl.label}` }], cfg).some(x => x.label === `${wl.label}_h` && x.rescued), 'a rescued wanderer marches');
  const tgt = R.pickRaidTarget(seed, v, [], [], cfg);
  const far = dens.find(d => d.dist > (v.clear_radius ?? 6));
  assert.equal(tgt?.kind, 'den'); assert.deepEqual([tgt.q, tgt.r], [far.q, far.r], 'the nearest den past the clearing');
  assert.equal(R.pickRaidTarget(seed, v, [], [], cfg, () => false), null, 'an unknown den is no target');
  const nxt = R.pickRaidTarget(seed, v, [{ id: `dden:${far.q},${far.r}`, turn: 1 }], [], cfg);
  assert.ok(!nxt || nxt.q !== far.q || nxt.r !== far.r, 'a broken den is no target');
  const vid = v.id, rec = { id: `vrd:${vid}:1`, v: vid, n: 1, turn: 10, at: 30, target: tgt, party: party.map(x => x.label), lead: party[0].label };
  let raids = R.raidsOf([rec], vid);
  assert.equal(raids.length, 1); assert.equal(R.openRaid(raids)?.n, 1); assert.equal(R.nextRaidNo(raids), 2);
  assert.equal(R.raidSlotFree(raids, 12, cfg), 'a raid is out', 'one at a time');
  assert.equal(R.raidOfUnit([rec], party[0].label)?.vid, vid); assert.equal(R.raidOfUnit([rec], 'nobody'), null);
  assert.equal(R.raidPhase(seed, raids[0], [rec], 11, cfg), 'gather', 'waits for a hero');
  assert.equal(R.raidPhase(seed, raids[0], [rec], 10 + cfg.wait_turns, cfg), 'march', 'goes without one after wait_turns');
  const join = { id: `vrj:${vid}:1`, v: vid, n: 1, turn: 11, by: 'peer:h' };
  raids = R.raidsOf([rec, join], vid);
  assert.ok(raids[0].joiners.has('peer:h')); assert.equal(R.raidPhase(seed, raids[0], [rec, join], 11, cfg), 'march', 'a hero joined: it marches');
  const dead = party.map(x => ({ id: `vgone:${x.label}`, v: vid, turn: 14, raid: `${vid}:1` }));
  assert.equal(R.raidPhase(seed, R.raidsOf([rec], vid)[0], [rec, ...dead], 11 + cfg.wait_turns, cfg), 'failed', 'every raider fell, no hero');
  assert.equal(R.raidPhase(seed, raids[0], [rec, join, ...dead], 16, cfg, () => true), 'march', 'the joined hero fights on');
  assert.equal(R.raidPhase(seed, raids[0], [rec, join], 10 + cfg.max_turns, cfg), 'timeout');
  const brk = { id: `dden:${tgt.q},${tgt.r}`, q: tgt.q, r: tgt.r, turn: 20 };
  assert.equal(R.raidPhase(seed, raids[0], [rec, join, brk], 20, cfg), 'success', 'the den broken');
  assert.equal(R.raidSuccess(seed, rec, [{ ...brk, turn: 5 }]), false, 'broken before the raid: not its success');
  const end = { id: `vrde:${vid}:1`, v: vid, n: 1, turn: 21, result: 'success' };
  raids = R.raidsOf([rec, join, brk, end], vid);
  assert.equal(R.openRaid(raids), null); assert.equal(R.raidPhase(seed, raids[0], [], 21, cfg), 'success');
  assert.match(String(R.raidSlotFree(raids, 21 + cfg.cooldown_turns - 1, cfg)), /turns' rest/); assert.equal(R.raidSlotFree(raids, 21 + cfg.cooldown_turns, cfg), true);
  // a village target: its GateKeeper killed
  const others = villagesNear(seed, v.q, v.r, 400).filter(x => x.id !== v.id && !cat.villages[x.template]?.size);
  assert.ok(others.length >= 1, 'a neighbour village');
  const o = others[0], og = V.villageResidents(seed, o).find(x => x.post === 'gate');
  const vrec = { ...rec, target: { kind: 'village', id: o.id, q: o.q, r: o.r, name: o.team } };
  assert.equal(R.raidSuccess(seed, vrec, [{ id: `vgone:${og.label}`, turn: 12 }]), true); assert.equal(R.raidSuccess(seed, vrec, []), false);
  // the +10 of a joined survivor; a raider's slot ready respawn_turns later
  const led = (edits, by = 'peer:h') => [{ peer_id: by, world_edits_json: JSON.stringify(edits) }];
  assert.equal(V.villageRep(seed, v, 'peer:h', led([{ id: `vraid:${vid}:1`, v: vid, n: 1, d: 10 }])) - V.villageRep(seed, v, 'peer:h', []), 10, 'vraid +10');
  const g2 = new Map([[lost, 100]]); g2.delays = new Map([[lost, 50]]);
  const at140 = L.villageUnits(seed, v, { turn: 140, founded: 0, gone: g2, broken: new Set() }), at151 = L.villageUnits(seed, v, { turn: 151, founded: 0, gone: g2, broken: new Set() });
  assert.ok(!at140.some(u => L.homeLabel(u.label) === lost) && at151.some(u => L.homeLabel(u.label) === lost), 'a fallen raider is back 50 turns later');
  // R7 allies: the diplomat calls a found village at peace; the price −10 lands on the two villages' relation
  const B = others[others.length > 1 ? 1 : 0];
  const vf = led([{ id: `vfound:${B.id}`, v: B.id, turn: 1 }], 'peer:x');
  assert.equal(R.allyVillage(seed, v, units.filter(u => !V.npcHasRole(cat.npcs[u.npc], 'diplomat')), vf, tgt, cfg), null, 'no diplomat, no allies');
  const rel0 = V.villageRelations(seed, v, vf)[0]?.relation;
  const al = R.allyVillage(seed, v, units, vf, tgt, cfg);
  if (rel0 - cfg.ally_price >= V.WAR_BELOW && Math.round(Math.max(Math.abs(B.q - tgt.q), Math.abs(B.r - tgt.r), Math.abs(B.q + B.r - tgt.q - tgt.r))) <= cfg.ally_radius) assert.equal(al?.village.id, B.id, 'the village at peace comes');
  const paid = [...vf, ...led([{ id: `vally:${vid}:1`, v: vid, v2: B.id, d: -10 }])];
  assert.equal(rel0 - V.villageRelations(seed, v, paid)[0].relation, Math.min(10, rel0), 'the price: −10 between the two');
  // the agenda: a raider marches (after `fight`); the GateKeeper never
  const at2 = (role) => cat.npcs[V.villageTemplate(v).residents.find(x => cat.npcs[x.npc]?.role === role)?.npc];
  const me = { life: 3, life_max: 3, q: v.q, r: v.r, dist_home: 0, role: 'x', dist_wall: 0 };
  const raidCtx = { dist: 20, lead: 0, phase: 'march', kind: 'den', to: { q: tgt.q, r: tgt.r }, leader: null };
  for (const role of ['smith', 'wizard', 'quest_giver', 'storyteller']) {
    const npc = at2(role);
    if (!npc) continue;
    assert.deepEqual(agendaGoal(npc.agenda, { me, village: { id: vid, rep: {} }, raid: raidCtx, turn: 3 })?.goal, { do: 'raid' }, `${npc.id}: marches with the raid`);
    assert.notDeepEqual(agendaGoal(npc.agenda, { me, village: { id: vid, rep: {} }, raid: null, turn: 3 })?.goal, { do: 'raid' }, `${npc.id}: no raid, no march`);
  }
  const gk = cat.npcs[V.villageTemplate(v).residents.find(x => x.post === 'gate').npc];
  assert.notDeepEqual(agendaGoal(gk.agenda, { me, village: { id: vid, rep: {} }, raid: raidCtx, turn: 3 })?.goal, { do: 'raid' }, 'the GateKeeper never leaves');
  assert.ok(gk.lines?.raid?.length, 'the GateKeeper has its raid lines');
  console.log(`R5–R8: dens (${gs.length} guardians, broken), towers (HP from edits, targets), raids (phases, party of ${party.length}, target ${tgt.name} at ${tgt.dist}, +10, 50-turn respawn, allies −10)`);
}
console.log(`villages: ${villages} placed over 40 seeds × 49 cells, all ≥ ${MIN_APART} apart, all ${races.size} races used`);
console.log('all gamemodels checks passed');
