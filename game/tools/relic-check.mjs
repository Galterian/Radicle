#!/usr/bin/env node
// Oracles for the City-Heart Relics (user 2026-12-07): the 16 relic buildings in the GameModels catalog, their JsonLogic
// (can_activate / auto / regen / ally / foe, the agenda library's relic_* conditions expanded), the ±6 permanent tokens,
// the placement next to the centre in every layout, and planted mistakes the checker catches. Pure.
//   node tools/relic-check.mjs → "all relic checks passed"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jsonLogic from 'json-logic-js';
import { loadGameModels, checkGameModels, knownIds, RELIC_ELEM_STAT, RELIC_TOKEN, STATS } from '../gamemodels.mjs';
import { setVillageCatalog, templateOf } from '../js/villages.js';
import { assetFile } from '../asset-root.mjs';
import { createHash } from 'node:crypto';
import { relicUses, relicState, canActivate, autoActivate, whyNot, relicSides, relicOutcomes, relicEditId, relicTokenId, relicVsOk, relicTokenElem, ridersCsv, ridersOf, limitsCsv, limitsOf, useOf, limitSwap, killerOf } from '../relics.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let fails = 0, n = 0;
const eq = (label, got, want) => { n++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { fails++; console.log(`FAIL ${label}: got ${a}, want ${b}`); } else console.log(`ok   ${label}`); };
const cat = JSON.parse(fs.readFileSync(path.resolve(HERE, '../../assets/gamemodels/catalog.json'), 'utf8'));
setVillageCatalog(cat);
const relics = Object.entries(cat.buildings).filter(([, b]) => b.role === 'city_heart_relic');
const hl = ([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));

// ---- the 16
eq('16 relics, one per race', [relics.length, new Set(relics.map(([, b]) => b.race)).size], [16, 16]);
eq('every relic: 45 charge, 10 a use, 10-turn cooldown, +10 after 50, 15 hexes, rep 70', relics.every(([, b]) => JSON.stringify(b.relic.charge) === JSON.stringify({ max_capacity: 45, current: 45, cost_per_use: 10, cooldown_turns: 10, regen_delay_turns: 50, regen_amount: 10 }) && b.relic.zone.radius === 15 && b.relic.zone.min_reputation === 70), true);
eq('the break bank is the element\'s stat, 45', relics.every(([, b]) => b.bank.stat === RELIC_ELEM_STAT[b.relic.element] && b.bank.value === 45), true);
// RELIC_ELEM_STAT = data/elements.json (each element's active version: data.stat)
const els = JSON.parse(fs.readFileSync(path.resolve(HERE, '../../data/elements.json'), 'utf8'));
const active = (e) => [...(e.versions || [])].filter(v => !['rejected', 'superseded'].includes(v.status)).sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))[0];
eq('RELIC_ELEM_STAT matches data/elements.json', Object.fromEntries((Array.isArray(els) ? els : els.entries).map(e => [e.id, String(active(e)?.data?.stat || '').replace(/^stat_/, '')])), RELIC_ELEM_STAT);
const toks = relics.flatMap(([, b]) => b.relic.ops.filter(o => o.op === 'token'));
eq('every token is ±6 (allies +, foes and the bolt target −)', toks.every(o => o.value === (o.to === 'allies' ? RELIC_TOKEN : -RELIC_TOKEN)), true);
eq('the activation skills are named skill_<race>_*', relics.every(([, b]) => b.relic.zone.activation_skill.startsWith(`skill_${b.race.replace(/^race_/, '')}_`)), true);
eq('the Empire relic does not take the Quartermaster shop\'s id', [cat.buildings.bld_empire_quartermaster.role, cat.buildings.bld_empire_qm_exchange.role], ['shop', 'city_heart_relic']);

// ---- JsonLogic (from the catalog: conditions already expanded)
const R = cat.buildings.bld_orcs_warchief_totem.relic, L = R.logic;
const ctx = (relic = {}, hero = {}, turn = 100) => ({ relic: { ...R.charge, charge: 45, last_used: null, regen_from: 0, broken: 0, ...relic }, zone: R.zone, hero: { rep: 70, dist: 15, ...hero }, turn });
const can = (...a) => !!jsonLogic.apply(L.can_activate, ctx(...a));
eq('no {cond} left in the catalog', JSON.stringify(Object.values(cat.buildings).filter(b => b.relic).map(b => b.relic.logic)).includes('"cond"'), false);
eq('can_activate: full, never used, rep 70, 15 hexes', can(), true);
eq('can_activate: rep 69 / 16 hexes / charge 9 / broken → no', [can({}, { rep: 69 }), can({}, { dist: 16 }), can({ charge: 9 }), can({ broken: 1 })], [false, false, false, false]);
eq('cooldown: used at 100 → no at 109, yes at 110', [can({ last_used: 100 }, {}, 109), can({ last_used: 100 }, {}, 110)], [false, true]);
eq('charge 10 is one more use', can({ charge: 10 }), true);
const auto = (village, relic = {}) => !!jsonLogic.apply(L.auto, { ...ctx(relic), village });
eq('auto: only under attack with a foe in the zone', [auto({ alarm: 1, foes_in_zone: 2 }), auto({ alarm: 0, foes_in_zone: 2 }), auto({ alarm: 1, foes_in_zone: 0 }), auto({ alarm: 1, foes_in_zone: 1 }, { charge: 5 })], [true, false, false, false]);
const regen = (relic, turn) => !!jsonLogic.apply(L.regen, ctx(relic, {}, turn));
eq('regen: 50 turns after the pool last changed, never over 45', [regen({ charge: 25, regen_from: 100 }, 149), regen({ charge: 25, regen_from: 100 }, 150), regen({ charge: 45, regen_from: 0 }, 500), regen({ charge: 5, regen_from: 0, broken: 1 }, 500)], [false, true, false, false]);
const unit = (u) => ({ unit: { dist: 5, friendly: 0, hostile: 0, race: 'race_orcs', ...u }, zone: R.zone });
eq('ally / foe: friendly or hostile, within 15', [!!jsonLogic.apply(L.ally, unit({ friendly: 1 })), !!jsonLogic.apply(L.ally, unit({ friendly: 1, dist: 16 })), !!jsonLogic.apply(L.foe, unit({ hostile: 1 })), !!jsonLogic.apply(L.foe, unit({ friendly: 1 }))], [true, false, true, false]);
const Lm = cat.buildings.bld_minotaurs_altar_sartek.relic.logic;
eq("Sartek's Blessing: only Minotaurs are its allies", [!!jsonLogic.apply(Lm.ally, unit({ friendly: 1, race: 'race_minotaurs' })), !!jsonLogic.apply(Lm.ally, unit({ friendly: 1, race: 'race_empire' }))], [true, false]);
const kv = cat.buildings.bld_knights_dancing_blade.relic.ops.find(o => o.op === 'token').vs;
eq('the Knights\' +6 Matter only against Shadow / Chaos (alignment under 40)', [!!jsonLogic.apply(kv, { target: { alignment_pct: 0 } }), !!jsonLogic.apply(kv, { target: { alignment_pct: 80 } })], [true, false]);
eq('the Daemons bolt comes first, its tokens hit the target', cat.buildings.bld_daemons_stormcall_spire.relic.ops.map(o => `${o.op}:${o.to}`), ['bolt:chosen_foe', 'token:target', 'token:target', 'token:allies']);
eq('Ssrathi: a random Pillar each side', cat.buildings.bld_ssrathi_sun_temple.relic.ops.map(o => [o.to, o.stat, o.value]), [['foes', 'random', -6], ['allies', 'random', 6]]);

// ---- placement: next to the centre, in every layout, on its own hex
const full = Object.entries(cat.villages).filter(([, v]) => !v.size);
eq('every full village holds its race\'s relic 3 from the centre (catalog)', full.every(([, v]) => v.layout.filter(l => cat.buildings[l.building]?.role === 'city_heart_relic').length === 1 && v.layout.some(l => cat.buildings[l.building]?.role === 'city_heart_relic' && cat.buildings[l.building].race === v.race && hl(l.at) === 3)), true);
eq('no outpost has one', Object.values(cat.villages).filter(v => v.size).every(v => !v.layout.some(l => cat.buildings[l.building]?.role === 'city_heart_relic')), true);
for (const L of [1, 2, 3]) {
  const bad = [];
  for (const [id] of full) {
    const t = templateOf(id, L), rl = t.layout.find(l => cat.buildings[l.building]?.role === 'city_heart_relic');
    const occ = [...t.layout.filter(l => l !== rl).map(l => String(l.at)), ...(t.residents || []).map(r => String(r.at)), ...(t.towers || []).map(x => String(x.at))];
    if (hl(rl.at) > (L === 1 ? 3 : 2) || occ.includes(String(rl.at))) bad.push(`${id}@${rl.at}`);
  }
  eq(`layout ${L}: the relic within ${L === 1 ? 3 : 2} of the centre, alone on its hex`, bad, []);
}

// ---- planted mistakes
const m = loadGameModels(), known = knownIds();
eq('the definitions check clean', checkGameModels(m, { known, assetFile }), []);
const planted = (label, fn, re) => { const c = structuredClone(m); fn(c); const errs = checkGameModels(c, { known, assetFile }); eq(`planted: ${label}`, errs.some(e => re.test(e)) ? 'caught' : errs, 'caught'); };
const B = 'bld_orcs_warchief_totem';
planted('+4 instead of +6', c => { c.building[B].relic.ops[0].value = 4; }, /value 6/);
planted('a foe token +6', c => { c.building.bld_dwarves_runic_brewery.relic.ops[1].value = 6; }, /value -6/);
planted('an unknown op', c => { c.building[B].relic.ops.push({ op: 'nuke' }); }, /op not in/);
planted('a target without a bolt', c => { c.building[B].relic.ops.push({ op: 'token', to: 'target', stat: 'will', value: -6 }); }, /only after a bolt/);
planted('an unknown cast effect', c => { c.building.bld_high_elves_silver_moon.relic.ops[1].effect = 'effect_nope'; }, /unknown effect effect_nope/);
planted('the wrong bank stat', c => { c.building[B].bank.stat = 'will'; }, /bank.stat: matter/);
planted('logic reading a typo', c => { c.building[B].relic.logic.ally = { var: 'unti.dist' }; }, /reads "unti.dist"/);
planted('an unknown condition', c => { c.building[B].relic.logic.auto = { cond: 'relic_nope' }; }, /unknown condition "relic_nope"/);
planted('a summoned unit whose life is not Σ/10', c => { c.building.bld_knights_dancing_blade.relic.ops[0].unit.life = 5; }, /unit.life = round/);
planted('a relic far from the centre', c => { c.village.vil_orcs.layout.find(l => l.building === B).at = [0, 5]; }, /within 3 of the centre/);
planted('two relics', c => { c.village.vil_orcs.layout.push({ building: B, at: [5, -5] }); }, /exactly one City-Heart Relic/);
planted('a relic role without the block', c => { delete c.building[B].relic; }, /exactly a city_heart_relic has one/);
planted('charge over the capacity', c => { c.building[B].relic.charge.current = 50; }, /≤ max_capacity/);

// ---- the engine's pure part (relics.mjs, 2026-12-07)
{
const sha = (s) => createHash('sha256').update(s).digest('hex');
const D = (id) => ({ name: cat.buildings[id].name, relic: cat.buildings[id].relic });
const orc = D('bld_orcs_warchief_totem');
const ed = (uses) => new Map(uses.map(([t, a, by]) => [relicEditId('vil:0,0', t, a), { v: 'vil:0,0', turn: t, action: a, by }]));
// the pool
eq('a fresh relic: 45, never used', relicState(orc, [], 5), { charge: 45, last_used: null, regen_from: 0, broken: 0, uses: 0 });
const U = relicUses(ed([[30, 4, 'peer:b'], [12, 1, 'peer:a'], [12, 0, 'peer:c']]), 'vil:0,0');
eq('uses: oldest first, other villages ignored', [U.map(u => `${u.turn}.${u.action}`), relicUses(ed([[3, 0, 'x']]), 'vil:9,9').length], [['12.0', '12.1', '30.4'], 0]);
eq('three uses → 15 left, last 30', relicState(orc, U, 31).charge, 15);
eq('+10 at 80 (50 after the last use), +10 at 130, never over 45', [relicState(orc, U, 79).charge, relicState(orc, U, 80).charge, relicState(orc, U, 130).charge, relicState(orc, U, 1000).charge], [15, 25, 35, 45]);
eq('a later use restarts the regen clock', relicState(orc, relicUses(ed([[10, 0, 'a'], [55, 0, 'a']]), 'vil:0,0'), 104).charge, 25);
eq('a broken relic never regenerates', relicState(orc, U, 1000, { broken: true }).charge, 15);
eq('only the uses up to now count', relicState(orc, U, 20).uses, 2);
// may it fire
const s0 = relicState(orc, [], 5), s1 = relicState(orc, relicUses(ed([[50, 0, 'a']]), 'vil:0,0'), 55);
eq('a welcome hero within 15 may; 69 % or 16 hexes may not; cooldown until 60', [canActivate(orc, s0, { rep: 70, dist: 15 }, 5), canActivate(orc, s0, { rep: 69, dist: 1 }, 5), canActivate(orc, s0, { rep: 90, dist: 16 }, 5), canActivate(orc, s1, { rep: 90, dist: 1 }, 59), canActivate(orc, s1, { rep: 90, dist: 1 }, 60)], [true, false, false, false, true]);
eq('why not, in the order a player fixes it', [whyNot(orc, s0, { rep: 40, dist: 20 }, 5), whyNot(orc, s0, { rep: 40, dist: 3 }, 5), whyNot(orc, s1, { rep: 80, dist: 3 }, 55), whyNot(orc, s0, { rep: 80, dist: 3 }, 5)], ['come within 15 hexes', 'the village must trust you 70 % (now 40 %)', 'ready again on turn 60', null]);
const empty = relicState(orc, relicUses(ed([[1, 0, 'a'], [20, 0, 'a'], [40, 0, 'a'], [60, 0, 'a']]), 'vil:0,0'), 70);
eq('four uses empty it below the cost (45 → 5)', [empty.charge, whyNot(orc, empty, { rep: 80, dist: 3 }, 70)], [5, 'charge 5/45 — it needs 10']);
eq('the village fires it itself only under attack', [autoActivate(orc, s0, { alarm: 1, foes_in_zone: 1 }, 5), autoActivate(orc, s0, { alarm: 0, foes_in_zone: 3 }, 5)], [true, false]);
// sides
const units = [{ id: 'h1', dist: 3, friendly: 1, hostile: 0, race: 'race_orcs' }, { id: 'm1', dist: 9, friendly: 0, hostile: 1 }, { id: 'm2', dist: 16, friendly: 0, hostile: 1 }, { id: 'n1', dist: 2, friendly: 0, hostile: 0 }];
eq('allies and foes within 15; a neutral is neither', relicSides(orc, units), { allies: ['h1'], foes: ['m1'] });
eq("Sartek's allies are Minotaurs only", relicSides(D('bld_minotaurs_altar_sartek'), [...units, { id: 'h2', dist: 1, friendly: 1, hostile: 0, race: 'race_minotaurs' }]).allies, ['h2']);
// outcomes
const ctx = { allies: ['a1', 'a2'], foes: ['f1'], chosen: null, turn: 40, seed: 'salt:vil:0,0:40', sha };
eq('Orcs: +6 Matter and Blood-Trophy on each ally', relicOutcomes(orc, ctx).map(o => `${o.kind}:${o.on}:${o.stat || o.rider}:${o.value}`), ['token:a1:matter:6', 'token:a2:matter:6', 'rider:a1:on_kill_heal:1', 'rider:a2:on_kill_heal:1']);
eq('one token id per stat and sign (no stacking past 6)', [relicTokenId('matter', 6), relicTokenId('matter', -6)], ['relic:matter:+', 'relic:matter:-']);
const dm = D('bld_daemons_stormcall_spire');
eq('Daemons: no chosen foe → no bolt, no target tokens', relicOutcomes(dm, ctx).map(o => o.kind), ['token', 'token']);
eq('Daemons: the chosen foe takes the bolt and −6 / −6', relicOutcomes(dm, { ...ctx, chosen: 'f1' }).map(o => `${o.kind}:${o.on}:${o.stat || o.effect}:${o.value ?? ''}`), ['bolt:f1:effect_lightning:', 'token:f1:matter:-6', 'token:f1:vitality:-6', 'token:a1:will:6', 'token:a2:will:6']);
eq('a chosen unit that is no foe is ignored', relicOutcomes(dm, { ...ctx, chosen: 'a1' }).some(o => o.kind === 'bolt'), false);
const ss = relicOutcomes(D('bld_ssrathi_sun_temple'), ctx);
eq('Ssrathi: a seeded random Pillar per unit, the same every time', [ss.every(o => ['vitality', 'world', 'matter', 'will'].includes(o.stat)), JSON.stringify(ss) === JSON.stringify(relicOutcomes(D('bld_ssrathi_sun_temple'), ctx))], [true, true]);
const statsOver = new Set(Array.from({ length: 40 }, (_, i) => relicOutcomes(D('bld_ssrathi_sun_temple'), { ...ctx, seed: `s${i}` })[0].stat));
eq('Ssrathi: all four Pillars over seeds', statsOver.size, 4);
eq('Swarm: EP at most once a turn for 3 turns', relicOutcomes(D('bld_swarm_hive_dunekeep'), ctx)[0], { kind: 'limit', on: 'f1', card: 'EP', max: 1, until: 43 });
const w = relicOutcomes(D('bld_minotaurs_altar_sartek'), ctx).find(o => o.kind === 'walls');
eq('Minotaurs: 4 arcs, each at 9..15, gap 1', [w.arcs.length, w.arcs.every(a => a.radius >= 9 && a.radius <= 15 && a.gap === 1)], [4, true]);
eq('Undead: night, tokens, vision 1 until +3', relicOutcomes(D('bld_undead_ossuary_night'), ctx).map(o => o.kind === 'vision' ? `vision:${o.radius}:${o.until}` : o.kind), ['night', 'token', 'token', 'token', 'token', 'token', 'vision:1:43']);
eq('Knights: 2 Dancing Swords by the relic; the token keeps its vs', [relicOutcomes(D('bld_knights_dancing_blade'), ctx)[0].count, !!relicOutcomes(D('bld_knights_dancing_blade'), ctx)[1].vs], [2, true]);
eq('Dark Elves: the token lasts to the next Attack', relicOutcomes(D('bld_dark_elves_hatchery'), ctx)[1].until, 'next_attack');

eq('a vs token: only against alignment under 40 (a wild monster is 0)', [relicVsOk(cat.buildings.bld_knights_dancing_blade.relic.ops[1].vs, 0), relicVsOk(cat.buildings.bld_knights_dancing_blade.relic.ops[1].vs, 80)], [true, false]);
const E2S = { elem_fire: 'matter', elem_earth: 'matter', elem_souls: 'world', elem_harmony: 'will', elem_vitality: 'vitality' };
eq("a token's element: the relic's when it feeds the stat, else the stat's first", [relicTokenElem('matter', 'elem_fire', E2S), relicTokenElem('will', 'elem_fire', E2S)], ['elem_fire', 'elem_harmony']);
eq('rider / limit / use CSVs round-trip', [ridersOf(ridersCsv([{ kind: 'reflect', value: 1 }, { kind: 'on_kill_heal', value: 1 }])), limitsOf(limitsCsv([{ card: 'EM', max: 1, until: 43 }]), 42), limitsOf(limitsCsv([{ card: 'EM', max: 1, until: 43 }]), 43), useOf('42:1:0', 42), useOf('41:1:0', 42)], [{ on_kill_heal: 1, reflect: 1 }, [{ card: 'EM', max: 1, until: 43 }], [], { EM: 1, EP: 0 }, { EM: 0, EP: 0 }]);
eq('a limit: the second EM becomes an EP, the second EP an EM; the first passes', [limitSwap('EM', [{ card: 'EM', max: 1 }], { EM: 0 }), limitSwap('EM', [{ card: 'EM', max: 1 }], { EM: 1 }), limitSwap('EP', [{ card: 'EP', max: 1 }], { EP: 1 }), limitSwap('EP', [{ card: 'EM', max: 1 }], { EP: 5 })], [null, 'EP', 'EM', null]);
eq('the killer: most damage, ties by id, never the victim itself', [killerOf([{ attacker: 'b', amount: 1 }, { attacker: 'a', amount: 1 }]), killerOf([{ attacker: 'b', amount: 2 }, { attacker: 'a', amount: 1 }]), killerOf([{ attacker: 'v', amount: 3 }], 'v')], ['a', 'b', null]);
}
console.log(fails ? `${fails} relic check(s) FAILED` : `all relic checks passed (${n})`);
process.exit(fails ? 1 : 0);
