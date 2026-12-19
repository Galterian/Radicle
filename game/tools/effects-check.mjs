// Effect engine check against the worked examples from the pc rule overrides.
//   node tools/effects-check.mjs
import { createHash } from 'node:crypto';
import { manipulatorConfig, rogueConfig, clericConfig } from '../classes-data/oracle/class-configs.mjs';
import { pickAltAction, combatHit, pickManipTarget, applyManipSwap } from '../contact-prims.mjs';
import { chargesLeft, trapsInRange, clericRoute, disabledCardMoves } from '../world-prims.mjs';   // class isolation phase 6 (were class-*.mjs)
import { diceCount, pointBuy, resolveEffect, roundHalfUp10, trapDamageSum } from '../effects.mjs';
import { invisibilityBreaks } from '../effects-data/oracle/effects-js.mjs';   // F9e: the JS reference (Invisibility's break rule)
import { pickBySalt, pickHandDiscards, placeBestStatToken, EFFECT_RULES } from '../effects.mjs';
import { awakePlan, gatherPlan } from '../awake.mjs';
import { possessArchivePick, phylacteryPick, releasedPossessed, releasedCompanions } from '../possess.mjs';
import { placedBuildingsFrom } from '../js/features.js';
import { ledgerUnits, ledgerFor } from '../js/world-ledger.js';

const sha = s => createHash('sha256').update(s).digest('hex');
let fails = 0;
const eq = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`); };

// Dice count: 6n nearest the stat, ties → more dice.
eq('dice 15', diceCount(15), 3); eq('dice 8', diceCount(8), 1); eq('dice 9', diceCount(9), 2); eq('dice 20', diceCount(20), 3); eq('dice 3', diceCount(3), 1);
// Point-buy: sum ≤ stat keeps the highest die, otherwise it fails (retry).
{ let fail = 0, okv = 0; for (let i = 0; i < 200; i++) { const r = pointBuy(15, `s${i}`, sha); if (r.fail) fail++; else { okv++; if (r.value < 1 || r.value > 6 || r.dice.reduce((a, b) => a + b, 0) > 15) fails++; } } console.log(`ok   point-buy(15) over 200 seeds: ${okv} kept, ${fail} failed (sum > 15)`); }
eq('point-buy stat 0', pointBuy(0, 'x', sha), { fail: false, dice: [], value: 0 });

// A tiny world: caster C, enemy E, enemy F, ally A.
const ELEM_TO_STAT = { elem_vitality: 'vitality', elem_souls: 'world', elem_time: 'world', elem_space: 'world', elem_air: 'matter', elem_water: 'matter', elem_earth: 'matter', elem_fire: 'matter', elem_concentration: 'will', elem_harmony: 'will' };
function world(stats, tiles, sides, opts = {}) {
  const pen = opts.pen || {};          // id → { elem: amount }
  const perms = opts.perms || {};
  return {
    me: 'C',
    elemStat: el => ELEM_TO_STAT[el],
    statFor: (id, el) => Math.max(0, stats[id][ELEM_TO_STAT[el]] - (pen[id]?.[el] || 0)),
    baseStat: (id, sk) => stats[id][sk],
    lifeOf: id => opts.life?.[id] ?? 4,
    enemyOf: (a, b) => sides[a] !== sides[b],
    dist: (a, b) => Math.max(Math.abs(tiles[a].q - tiles[b].q), Math.abs(tiles[a].r - tiles[b].r), Math.abs((tiles[a].q + tiles[a].r) - (tiles[b].q + tiles[b].r))),
    tileOf: id => tiles[id],
    isFree: (q, r) => !Object.values(tiles).some(t => t.q === q && t.r === r),
    neighbours: (q, r) => [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([dq, dr]) => ({ q: q + dq, r: r + dr })),
    hasPerm: (id, p) => !!perms[id]?.includes(p),
    shieldedAgainst: (id, el) => !!opts.shield?.[id]?.includes(el),
    disabledElems: id => new Set(opts.disabled?.[id] || []),
    invisible: id => !!perms[id]?.includes('effect_invisibility'),
    peers: () => Object.keys(tiles).sort(),
    sha, actionIndex: 7,
    threatElem: () => 'elem_fire',
    castElemOf: () => 'elem_fire',
  };
}
const M = (v, w, m, wi) => ({ vitality: v, world: w, matter: m, will: wi });
const tiles = { C: { q: 0, r: 0 }, E: { q: 1, r: 0 }, F: { q: 0, r: 1 }, A: { q: -1, r: 0 } };
const sides = { C: 'player', E: 'npc_b', F: 'npc_b', A: 'player' };
const dmgTo = (oc, id) => { const h = oc.hits.find(h => h.victim === id); return h ? h.legs.map(l => roundHalfUp10(l.sum)) : null; };

// Lightning (fire+air), enemy caster Matter 16 vs my Matter 8 → (16−8)+(16−8) = 16 → 2.
// With my Counter Spell on fire: (16−8−8) + (16−8) = 8 → 1.
{
  const stats = { C: M(10, 10, 16, 10), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  const cast = { actor: 'C', effect_id: 'effect_lightning', elements: ['elem_fire', 'elem_air'], salt: 'abc', target: { kind: 'character', ref: 'E' }, is_instant: false };
  eq('lightning 16 vs 8', dmgTo(resolveEffect(world(stats, tiles, sides), cast), 'E'), [2]);
  eq('lightning countered on fire', dmgTo(resolveEffect(world(stats, tiles, sides, { pen: { C: { elem_fire: 8 } } }), cast), 'E'), [1]);
  eq('lightning locks 1 action', resolveEffect(world(stats, tiles, sides), cast).locks, [{ on: 'E', n: 1, by: 'C', effect_id: 'effect_lightning' }]);
  eq('double-cast lightning locks 2 actions', resolveEffect(world(stats, tiles, sides), { ...cast, every: true }).locks.map(l => l.n), [2]);
  // Meteor Shower hits every unit within 10 hexes — me, my ally, both enemies (F out at 6).
  const far = { ...tiles, F: { q: 6, r: 0 } };
  const ms = { ...cast, effect_id: 'effect_meteor_shower', elements: ['elem_fire', 'elem_fire', 'elem_fire'], of: 3, step: 3, kept: [3, 4, 5] };
  const mstats = { ...stats, C: M(10, 10, 30, 10) };
  eq('meteor shower hits everyone within 10 hexes, caster included', resolveEffect(world(mstats, far, sides), { ...ms, target: null }).hits.map(h => h.victim), ['A', 'C', 'E', 'F']);
  // Mutate on an enemy: big die as a penalty on their best stat, small die as a bonus on their weakest.
  const mu = resolveEffect(world({ ...stats, C: M(30, 10, 16, 10) }, tiles, sides), { ...cast, effect_id: 'effect_mutate', elements: ['elem_vitality'] });   // Vitality 30: five dice never overshoot
  // E is 10/10/8/10: biggest (tie → matter? no: matter is 8, the smallest) → biggest tie among 10s resolves to 'will' (order V, W, Wi, M).
  eq('mutate vs enemy: big die penalty on their biggest, small die bonus on their smallest', mu.statTokens.map(t => [t.stat, Math.sign(t.value)]), [['will', -1], ['matter', 1]]);
  const muSelf = resolveEffect(world({ ...stats, C: M(30, 10, 10, 10) }, { ...tiles, E: { q: 5, r: 0 }, F: { q: 5, r: 1 } }, sides), { ...cast, effect_id: 'effect_mutate', elements: ['elem_vitality'], target: null });
  eq('mutate on myself: big die bonus on my smallest (tie → world), small die penalty on my biggest', muSelf.statTokens.map(t => [t.stat, Math.sign(t.value)]), [['world', 1], ['vitality', -1]]);
}
// Fireball (fire+fire) Matter 15 vs 7: main (15−7)×2 = 16 → 2, plus a point-buy token leg.
// Countered (−7 on fire): (15−7−7)×2 = 2 → 0; token point-buy on 8.
{
  const stats = { C: M(10, 10, 15, 10), E: M(10, 10, 7, 10), F: M(10, 10, 7, 10), A: M(10, 10, 7, 10) };
  const cast = { actor: 'C', effect_id: 'effect_fireball', elements: ['elem_fire', 'elem_fire'], salt: 'abc', target: { kind: 'character', ref: 'E' }, is_instant: false };
  const oc = resolveEffect(world(stats, tiles, sides), cast);
  const legs = dmgTo(oc, 'E');
  eq('fireball main leg', legs?.[0], 2);
  console.log(`ok   fireball token leg: ${oc.status === 'retry' ? 'point-buy failed → retry' : `die ${oc.hits[0].legs[1].sum} → ${legs[1]} dmg`}`);
  const oc2 = resolveEffect(world(stats, tiles, sides, { pen: { C: { elem_fire: 7 } } }), cast);
  if (oc2.status === 'done') eq('fireball countered main leg', dmgTo(oc2, 'E')[0], 0); else console.log('ok   fireball countered: point-buy failed → retry');
  // Elementalist (class, user ruling 2026-10-30): the extra point-buy die rides on the main leg before rounding: 16 + 5 = 21 → 2; 16 + 9 = 25 → 3.
  const ocB = resolveEffect(world(stats, tiles, sides), { ...cast, boost: 9 });
  if (ocB.status === 'done') eq('fireball with an Elementalist boost of 9 on the main leg (16 + 9 = 25 → 3)', dmgTo(ocB, 'E')[0], 3); else console.log('ok   fireball boost: point-buy failed → retry');
}
// Rule 15 target choice: no declared target → the enemy my cast hurts most, lowest life next.
{
  const stats = { C: M(10, 10, 15, 10), E: M(10, 10, 14, 10), F: M(10, 10, 5, 10), A: M(10, 10, 7, 10) };
  const cast = { actor: 'C', effect_id: 'effect_throw', elements: ['elem_air'], salt: 'abc', target: null, is_instant: false };
  eq('auto-target picks the softer enemy', resolveEffect(world(stats, tiles, sides), cast).hits.map(h => h.victim), ['F']);
}
// Shield: an element I am shielded against adds nothing. Invisible enemies cannot be targeted.
{
  const stats = { C: M(10, 10, 16, 10), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  const cast = { actor: 'C', effect_id: 'effect_lightning', elements: ['elem_fire', 'elem_air'], salt: 'abc', target: { kind: 'character', ref: 'E' }, is_instant: false };
  eq('shielded against fire', dmgTo(resolveEffect(world(stats, tiles, sides, { shield: { E: ['elem_fire'] } }), cast), 'E'), [1]);
  eq('invisible target skipped → other enemy', resolveEffect(world(stats, tiles, sides, { perms: { E: ['effect_invisibility'] } }), cast).hits.map(h => h.victim), ['F']);
  eq('emotions bombard blocks my cast', resolveEffect(world(stats, tiles, sides, { perms: { E: ['effect_emotions_bombard'] } }), cast).status, 'blocked');
  eq('disabled element blocks my cast', resolveEffect(world(stats, tiles, sides, { disabled: { C: ['elem_air'] } }), cast).status, 'blocked');
}
// Invisibility (user ruling 2026-11-14): hidden from enemies only, seen by another invisible unit, Meteor Shower
// still hits it; the permanent breaks on Attack / Block / a cast (not on its own cast, a Move or an Empty action).
{
  const stats = { C: M(10, 10, 16, 10), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  const lt = { actor: 'C', effect_id: 'effect_lightning', elements: ['elem_fire', 'elem_air'], salt: 'abc', target: { kind: 'character', ref: 'E' }, is_instant: false };
  eq('invisibility: declared invisible enemy not hit, none other in reach', resolveEffect(world(stats, tiles, sides, { perms: { E: ['effect_invisibility'], F: ['effect_invisibility'] } }), lt).hits.map(h => h.victim), []);
  eq('invisibility: an invisible caster sees an invisible enemy', resolveEffect(world(stats, tiles, sides, { perms: { C: ['effect_invisibility'], E: ['effect_invisibility'] } }), lt).hits.map(h => h.victim), ['E']);
  const eq1 = { actor: 'C', effect_id: 'effect_earthquake', elements: ['elem_earth'], salt: 'abc', target: null, is_instant: false };
  eq('invisibility: earthquake skips the invisible adjacent enemy', resolveEffect(world(stats, tiles, sides, { perms: { E: ['effect_invisibility'] } }), eq1).hits.map(h => h.victim), ['F']);
  const ms = { actor: 'C', effect_id: 'effect_meteor_shower', elements: ['elem_fire', 'elem_fire', 'elem_fire'], salt: 'abc', target: null, is_instant: false, of: 3, step: 3, kept: [3, 4, 5] };
  eq('invisibility: meteor shower (untargeted area) still hits the invisible', resolveEffect(world(stats, tiles, sides, { perms: { E: ['effect_invisibility'], A: ['effect_invisibility'] } }), ms).hits.map(h => h.victim), ['A', 'C', 'E', 'F']);
  const inv = { actor: 'C', effect_id: 'effect_invisibility', elements: ['elem_fire', 'elem_space'], salt: 'abc', target: null, is_instant: false, of: 2, step: 2 };
  eq('invisibility: the cast lands a permanent on me', resolveEffect(world(stats, tiles, sides), inv).permanents, [{ on: 'C', id: 'effect_invisibility' }]);
  const brk = (rv, o) => invisibilityBreaks(rv, o);
  eq('invisibility breaks on Attack', brk({ action: 'A' }), true);
  eq('invisibility breaks on Block', brk({ action: 'B' }), true);
  eq('invisibility breaks on a Battle Trance with an A/B option', brk({ action: 'BT', trance: ['M', 'B'] }), true);
  eq('invisibility breaks when a cast emits (Posture + Fireball)', brk({ action: 'P', effect: { effect_id: 'effect_fireball' } }), true);
  eq('invisibility breaks on an instant / bonus plan effect', brk({ action: 'EP', effect_id: 'effect_counter_spell' }), true);
  eq('invisibility holds through its own cast', brk({ action: 'P', effect: { effect_id: 'effect_invisibility' } }), false);
  eq('invisibility holds on Move / EM / EP / bare Posture', ['M', 'EM', 'EP', 'P'].map(a => brk({ action: a })), [false, false, false, false]);
  eq('invisibility: a Reaver EP / EM fights as Attack → breaks', [brk({ action: 'EP' }, { reaver: true }), brk({ action: 'EM' }, { reaver: true }), brk({ action: 'M' }, { reaver: true })], [true, true, false]);
  eq('invisibility: no reveal (idle) holds', brk(null), false);
}
// Aura turns a single-target cast into a mass one; Earthquake hits every adjacent enemy.
{
  const stats = { C: M(10, 10, 16, 10), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  const cast = { actor: 'C', effect_id: 'effect_throw', elements: ['elem_air'], salt: 'abc', target: { kind: 'character', ref: 'E' }, is_instant: false };
  eq('aura → mass', resolveEffect(world(stats, tiles, sides, { perms: { C: ['effect_aura'] } }), cast).hits.map(h => h.victim), ['E', 'F']);
  eq('earthquake all adjacent enemies', resolveEffect(world(stats, tiles, sides), { ...cast, effect_id: 'effect_earthquake', elements: ['elem_earth'] }).hits.map(h => h.victim), ['E', 'F']);
}
// Drain (Vitality + Harmony) point-buys one element per emission: step 1 banks the
// Vitality die, step 2 buys Harmony and resolves on the banked pair. A failed roll
// comes back as 'retry' for that element alone, with the bank intact.
{
  const stats = { C: M(30, 10, 10, 30), E: M(8, 10, 10, 10), F: M(8, 10, 10, 10), A: M(8, 10, 10, 10) };
  const base = { actor: 'C', effect_id: 'effect_drain', elements: ['elem_vitality', 'elem_harmony'], salt: 'abc', target: { kind: 'character', ref: 'E' }, is_instant: false, of: 2 };
  const s1 = resolveEffect(world(stats, tiles, sides), { ...base, step: 1, kept: null });
  eq('drain step 1 banks the Vitality die, nothing lands', [s1.status, s1.hits.length, s1.kept[0] > 0, s1.kept[1]], ['casting', 0, true, null]);
  const s2 = resolveEffect(world(stats, tiles, sides), { ...base, step: 2, kept: s1.kept });
  eq('drain step 2 buys Harmony and resolves on both dice', [s2.status, s2.hits[0].legs[0].sum === s1.kept[0] + s2.kept[1]], ['done', true]);
  // Will 1: a Harmony roll overshoots on any die above 1 → only Harmony is retried, the Vitality die stays banked.
  const weak = { ...stats, C: M(30, 10, 10, 1) };
  let s2f = null;
  for (let i = 0; i < 40 && s2f?.status !== 'retry'; i++) s2f = resolveEffect(world(weak, tiles, sides), { ...base, salt: `r${i}`, step: 2, kept: s1.kept });
  eq('drain step 2 failed roll retries Harmony only', [s2f.status, s2f.kept[0], s2f.kept[1]], ['retry', s1.kept[0], null]);
}
// Super Force pushes the target one tile away; Teleportation moves me to a free tile target.
{
  const stats = { C: M(16, 10, 10, 10), E: M(8, 10, 10, 10), F: M(8, 10, 10, 10), A: M(8, 10, 10, 10) };
  const cast = { actor: 'C', effect_id: 'effect_super_force', elements: ['elem_vitality', 'elem_vitality'], salt: 'abc', target: { kind: 'character', ref: 'E' }, is_instant: false };
  eq('super force pushes E away', resolveEffect(world(stats, tiles, sides), cast).moves, [{ who: 'E', q: 2, r: 0, reason: 'pushed' }]);
  eq('teleport self', resolveEffect(world(stats, tiles, sides), { actor: 'C', effect_id: 'effect_teleportation', elements: ['elem_space'], salt: 'x', target: { kind: 'tile', ref: { q: 3, r: 3 } } }).moves, [{ who: 'C', q: 3, r: 3, reason: 'teleported' }]);
}
// Turn Life with nobody in reach heals me for round(Vitality / 10).
{
  const stats = { C: M(15, 10, 10, 10), E: M(8, 10, 10, 10), F: M(8, 10, 10, 10), A: M(8, 10, 10, 10) };
  const far = { C: { q: 0, r: 0 }, E: { q: 5, r: 0 }, F: { q: 0, r: 5 }, A: { q: -1, r: 0 } };
  eq('turn life heals when alone', resolveEffect(world(stats, far, sides), { actor: 'C', effect_id: 'effect_turn_life', elements: ['elem_vitality', 'elem_harmony'], salt: 'x', target: null, is_instant: true }).heals, [{ on: 'C', amount: 2 }]);
  // ∀ (user 2026-12-07): the alt heal goes to me and every ally within 1 — A at (-1,0) is, F (an enemy) is not.
  const tl = { actor: 'C', effect_id: 'effect_turn_life', elements: ['elem_vitality', 'elem_harmony'], salt: 'x', target: null, is_instant: true, every: true };
  eq('turn life ∀ alone: me + the adjacent ally', resolveEffect(world(stats, far, sides), tl).heals, [{ on: 'C', amount: 2 }, { on: 'A', amount: 2 }]);
  eq('turn life ∀ pointed at the ally: the same two heals', resolveEffect(world(stats, far, sides), { ...tl, target: { kind: 'character', ref: 'A' } }).heals, [{ on: 'C', amount: 2 }, { on: 'A', amount: 2 }]);
  eq('turn life ∀ with an enemy in reach still damages', resolveEffect(world(stats, tiles, sides), { ...tl, target: { kind: 'character', ref: 'E' } }).heals.length, 0);
}
// Summoning (user spec): stat buy — each Souls emission banks my World stat (12); a creature of Σ30
// needs 3 emissions: casting, casting, done with the permanent (power fixed at 6 on the peer side).
{
  const stats = { C: M(10, 12, 10, 10), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  const cast = { actor: 'C', effect_id: 'effect_summoning', elements: ['elem_souls'], salt: 's', target: null, is_instant: false, of: 3, summon: { creature_id: 'mon_x', name: 'X', need: 30 } };
  const s1 = resolveEffect(world(stats, tiles, sides), { ...cast, step: 1, kept: null });
  eq('summoning step 1: casting, bank 12', [s1.status, s1.kept], ['casting', [12]]);
  const s2 = resolveEffect(world(stats, tiles, sides), { ...cast, step: 2, kept: s1.kept });
  eq('summoning step 2: casting, bank 24', [s2.status, s2.kept], ['casting', [12, 12]]);
  const s3 = resolveEffect(world(stats, tiles, sides), { ...cast, step: 3, kept: s2.kept });
  eq('summoning step 3: paid → permanent + summon', [s3.status, s3.permanents, s3.summon.creature_id, s3.summon.need], ['done', [{ on: 'C', id: 'effect_summoning' }], 'mon_x', 30]);
  // Still short at the estimated last emission → keeps casting (the peer grows the cast by one).
  const short = resolveEffect(world(stats, tiles, sides), { ...cast, step: 3, kept: [8, 8] });
  eq('summoning short at the last emission keeps casting', [short.status, short.kept], ['casting', [8, 8, 12]]);
  // ∀: binds the creature in view; gone → fizzles.
  const bind = resolveEffect(world(stats, tiles, sides), { ...cast, step: 3, kept: [12, 12], every: true, summon: { ...cast.summon, bind: 'E' } });
  eq('summoning ∀ binds the creature in view', [bind.status, bind.summon.bind], ['done', 'E']);
  const gone = resolveEffect(world(stats, tiles, sides, { life: { E: 0 } }), { ...cast, step: 3, kept: [12, 12], every: true, summon: { ...cast.summon, bind: 'E' } });
  eq('summoning ∀ with the creature dead fizzles', gone.status, 'fizzled');
}

// Golems (user spec): Souls, Harmony in turn — emission 1 banks World (12), emission 2 Will (6),
// emission 3 World again … until the bank covers 24: 12, 18, 30 → done at the third.
{
  const stats = { C: M(10, 12, 10, 6), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  const cast = { actor: 'C', effect_id: 'effect_golems_earth', elements: ['elem_souls', 'elem_harmony'], salt: 's', target: null, is_instant: false, of: 3, summon: { creature_id: 'mon_golem_living', name: 'Living Golem', need: 24 } };
  const g1 = resolveEffect(world(stats, tiles, sides), { ...cast, step: 1, kept: null });
  eq('golems step 1 banks World', [g1.status, g1.kept], ['casting', [12]]);
  const g2 = resolveEffect(world(stats, tiles, sides), { ...cast, step: 2, kept: g1.kept });
  eq('golems step 2 banks Will', [g2.status, g2.kept], ['casting', [12, 6]]);
  const g3 = resolveEffect(world(stats, tiles, sides), { ...cast, step: 3, kept: g2.kept });
  eq('golems step 3 (World again) pays 24 → permanent + golem', [g3.status, g3.kept, g3.permanents, g3.summon.creature_id], ['done', [12, 6, 12], [{ on: 'C', id: 'effect_golems_earth' }], 'mon_golem_living']);
  // Elementals: Harmony (Will 6), Concentration (Will 6) … need 30 → five emissions.
  const e = { ...cast, effect_id: 'effect_elementals_air', elements: ['elem_harmony', 'elem_concentration'], of: 5, summon: { creature_id: 'mon_elemental_world', name: 'World Elemental', need: 30 } };
  const e4 = resolveEffect(world(stats, tiles, sides), { ...e, step: 4, kept: [6, 6, 6] });
  eq('elementals short at 24/30 keeps casting', [e4.status, e4.kept], ['casting', [6, 6, 6, 6]]);
  const e5 = resolveEffect(world(stats, tiles, sides), { ...e, step: 5, kept: e4.kept });
  eq('elementals paid at 30 → permanent + elemental', [e5.status, e5.summon.creature_id, e5.permanents], ['done', 'mon_elemental_world', [{ on: 'C', id: 'effect_elementals_air' }]]);
}
// Resurrect / Death Ward (user spec): Vitality stat buy next to a fallen unit; the raised one
// comes back (a player at full life, a creature as my ally). Ward: an ally next to me, no bank.
{
  const stats = { C: M(10, 12, 10, 6), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  const cast = { actor: 'C', effect_id: 'effect_resurrect_death_ward', elements: ['elem_vitality'], salt: 's', target: null, is_instant: false, of: 2, summon: { revive: 'E', creature_id: 'mon_x', name: 'X', need: 20 } };
  const r1 = resolveEffect(world(stats, tiles, sides, { life: { E: 0 } }), { ...cast, step: 1, kept: null });
  eq('resurrect step 1 banks Vitality 10/20', [r1.status, r1.kept], ['casting', [10]]);
  const r2 = resolveEffect(world(stats, tiles, sides, { life: { E: 0 } }), { ...cast, step: 2, kept: r1.kept });
  eq('resurrect paid → raise E', [r2.status, r2.summon.revive, r2.permanents], ['done', 'E', [{ on: 'C', id: 'effect_resurrect_death_ward' }]]);
  const up = resolveEffect(world(stats, tiles, sides), { ...cast, step: 2, kept: [10] });
  eq('resurrect with the unit alive again fizzles', up.status, 'fizzled');
  const far = resolveEffect(world(stats, { ...tiles, E: { q: 3, r: 0 } }, sides, { life: { E: 0 } }), { ...cast, step: 2, kept: [10] });
  eq('resurrect with the corpse out of reach fizzles', far.status, 'fizzled');
  const ward = resolveEffect(world(stats, tiles, sides), { ...cast, of: 1, step: 1, kept: null, summon: { ward: 'A', name: 'A', need: 0 } });
  eq('death ward on the ally next to me: permanent at once', [ward.status, ward.summon.ward, ward.permanents], ['done', 'A', [{ on: 'C', id: 'effect_resurrect_death_ward' }]]);
  const foe = resolveEffect(world(stats, tiles, sides), { ...cast, of: 1, step: 1, kept: null, summon: { ward: 'E', name: 'E', need: 0 } });
  eq('death ward on an enemy fizzles', foe.status, 'fizzled');
  const none = resolveEffect(world(stats, tiles, sides), { ...cast, of: 1, step: 1, kept: null, summon: { pending: true, need: 0 } });
  eq('resurrect with nothing to aim at fizzles', none.status, 'fizzled');
}

// Channel tokens (user ruling 2026-10-29): Harm / Combustion / The Void / Light-Darkness are
// permanent-until-round-end channels. The cast fires its own leg once and registers the channel;
// each subsequent action peer.mjs re-fires the (non-permanent, non-emission) leg via
// resolveEffect({..._channel_tick: true}). Stop condition: adjacency for Harm/Combustion,
// round-end for The Void/Light-Darkness.
{
  const stats = { C: M(10, 10, 16, 12), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  // Harm: cast with Vitality element. Permanent + channel registered + Vitality shield token on caster's tile.
  const harm = { actor: 'C', effect_id: 'effect_harm', elements: ['elem_vitality'], salt: 'h', target: { kind: 'character', ref: 'E' }, is_instant: false, of: 1, step: 1, kept: null };
  const oc = resolveEffect(world(stats, tiles, sides), harm);
  eq('harm cast lands permanent on caster', oc.permanents, [{ on: 'C', id: 'effect_harm' }]);
  eq('harm cast registers a break-stop channel on target E', oc.channels, [{ on: 'C', effect_id: 'effect_harm', target: 'E', elements: ['elem_vitality'], salt: 'h', stop: 'break' }]);
  // The shield token's die value comes from a point-buy against Vitality (same seed on every peer).
  const vitTokens = oc.tokens.filter(t => t.kind === 'shield' && t.elem === 'elem_vitality' && t.q === 0 && t.r === 0);
  eq('harm cast puts a Vitality shield token on the caster', vitTokens.length, 1);
  // Tick mode: no new permanent, no new channel, damage fresh-rolls on caster's current Vitality.
  const tick = resolveEffect(world(stats, tiles, sides), { ...harm, is_instant: true, _channel_tick: true, kept: [0] });
  eq('harm tick does not re-land the permanent', tick.permanents, []);
  eq('harm tick does not re-register the channel', tick.channels, []);
  eq('harm tick still hurts the target', (tick.hits.find(h => h.victim === 'E')?.legs?.length || 0) > 0, true);
  // Combustion tick: statPenalty on Harmony, no permanent re-landing.
  const comb = { actor: 'C', effect_id: 'effect_combustion', elements: ['elem_harmony'], salt: 'c', target: { kind: 'character', ref: 'E' }, is_instant: false, of: 1, step: 1, kept: null };
  const cb = resolveEffect(world(stats, tiles, sides), comb);
  eq('combustion cast registers a channel + permanent', [cb.permanents, cb.channels[0]?.stop], [[{ on: 'C', id: 'effect_combustion' }], 'break']);
  const cbTick = resolveEffect(world(stats, tiles, sides), { ...comb, is_instant: true, _channel_tick: true });
  eq('combustion tick stacks another Harmony penalty on target', cbTick.statTokens.some(t => t.on === 'E' && t.elem === 'elem_harmony' && t.value < 0) && cbTick.permanents.length === 0 && cbTick.channels.length === 0, true);
  // The Void: round-end channel, voids this action + Concentration bonus on caster's tile.
  const voidC = { actor: 'C', effect_id: 'effect_the_void', elements: ['elem_concentration'], salt: 'v', target: null, is_instant: true, of: 1, step: 1, kept: null };
  const voc = resolveEffect(world(stats, tiles, sides), voidC);
  eq('the void voids damage this action and banks a Concentration token', [voc.voidFor, voc.tokens.filter(t => t.kind === 'bonus' && t.elem === 'elem_concentration').length], [['C'], 1]);
  eq('the void registers a break-stop channel + permanent', [voc.channels[0]?.stop, voc.permanents], ['break', [{ on: 'C', id: 'effect_the_void' }]]);
  const vocTick = resolveEffect(world(stats, tiles, sides), { ...voidC, _channel_tick: true });
  eq('the void tick keeps voiding damage but does not re-register', [vocTick.voidFor, vocTick.channels], [['C'], []]);
  // Light / Darkness: zone over self + 6 neighbours, Fire bonus token on caster, round-end channel.
  const ld = { actor: 'C', effect_id: 'effect_light_darkness', elements: ['elem_fire'], salt: 'l', target: null, is_instant: true, of: 1, step: 1, kept: null };
  const ldOc = resolveEffect(world(stats, tiles, sides), ld);
  eq('light/darkness puts no-damage zone on self + 6 neighbours', ldOc.zones.length, 7);
  eq('light/darkness registers a break-stop channel + permanent', [ldOc.channels[0]?.stop, ldOc.permanents], ['break', [{ on: 'C', id: 'effect_light_darkness' }]]);
  const ldTick = resolveEffect(world(stats, tiles, sides), { ...ld, _channel_tick: true });
  eq('light/darkness tick re-fires zones but not channel', [ldTick.zones.length, ldTick.channels], [7, []]);
}

// Traps (Rule 2/4, user spec 2026-10-29): Poison damages AND leaves itself under me as a 'targeted' trap;
// Sleep / Confusion are 'enter' traps that become the owner's perm on the victim; Traps Mastery lays the
// attached card; Space Bending with nobody in reach lays the attached card on a random free tile within 10.
{
  const stats = { C: M(10, 10, 16, 12), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  const w = world(stats, tiles, sides);
  w.freeTilesWithin = (q, r, d) => [{ q: 3, r: 0 }, { q: 4, r: 0 }, { q: 5, r: -1 }];
  const poison = { actor: 'C', effect_id: 'effect_poison', elements: ['elem_water', 'elem_vitality'], salt: 'p', target: { kind: 'character', ref: 'E' }, is_instant: false, card_id: 'card-p1' };
  const po = resolveEffect(w, poison);
  eq('poison hits E and leaves a targeted trap under C', [po.status, po.hits.map(h => h.victim), po.traps.map(t => [t.q, t.r, t.trigger, t.mode, t.power, t.card_id])], ['done', ['E'], [[0, 0, 'targeted', 'damage', 20, 'card-p1']]]);
  const alone = { C: { q: 0, r: 0 }, E: { q: 5, r: 0 }, F: { q: 6, r: 0 }, A: { q: -1, r: 0 } };
  const wa = world(stats, alone, sides); wa.freeTilesWithin = w.freeTilesWithin;
  const poAlone = resolveEffect(wa, poison);
  eq('poison with nobody in reach still sets the trap (not fizzled)', [poAlone.status, poAlone.hits.length, poAlone.traps.length], ['done', 0, 1]);
  const sleep = resolveEffect(w, { actor: 'C', effect_id: 'effect_sleep', elements: ['elem_souls', 'elem_concentration'], salt: 's', target: null, is_instant: false, card_id: 'card-s1' });
  eq('sleep: enter trap in perm mode under C, no permanent yet', [sleep.status, sleep.traps[0]?.trigger, sleep.traps[0]?.mode, sleep.permanents], ['done', 'enter', 'perm', []]);
  const tm = { actor: 'C', effect_id: 'effect_traps_mastery', elements: ['elem_space'], salt: 't', target: null, is_instant: false, attach: { effect_id: 'effect_fireball', elements: ['elem_fire', 'elem_fire'], card_id: 'card-fb' } };
  const tmo = resolveEffect(w, tm);
  eq('traps mastery: permanent + attached fireball as a targeted trap held by it', [tmo.permanents, tmo.traps.map(t => [t.effect_id, t.trigger, t.holder, t.card_id])], [[{ on: 'C', id: 'effect_traps_mastery' }], [['effect_fireball', 'targeted', 'effect_traps_mastery', 'card-fb']]]);
  eq('traps mastery without an attachment fizzles', resolveEffect(w, { ...tm, attach: null }).status, 'fizzled');
  const sb = { actor: 'C', effect_id: 'effect_space_bending', elements: ['elem_space'], salt: 'b', target: null, is_instant: false, attach: { effect_id: 'effect_lightning', elements: ['elem_fire', 'elem_air'], card_id: 'card-l' } };
  const sbo = resolveEffect(wa, sb);
  eq('space bending alone fizzles — no alt trap since 2026-12-07', [sbo.status, sbo.traps.length], ['fizzled', 0]);
  eq('space bending with an enemy in reach damages + locks, no trap', [resolveEffect(w, { ...sb, target: { kind: 'character', ref: 'E' } }).traps.length, resolveEffect(w, { ...sb, target: { kind: 'character', ref: 'E' } }).locks.length], [0, 1]);
  // ∀ (2026-12-07): 2 locks; the teleport building is the peer's (resolver), not the effect's outcome
  eq('space bending ∀ on E: 2 locks, no trap', [resolveEffect(w, { ...sb, every: true, target: { kind: 'character', ref: 'E' } }).locks.map(l => l.n), resolveEffect(w, { ...sb, every: true, target: { kind: 'character', ref: 'E' } }).traps.length], [[2], 0]);
  // Traps Mastery ∀ (2026-12-07): 2 more enter traps of the attached effect on free tiles within 2 (no card of their own)
  const tmx = resolveEffect(w, { ...tm, every: true });
  eq('traps mastery ∀: the held trap + 2 enter traps nearby, no card', [tmx.traps.length, tmx.traps.slice(1).map(t => [t.effect_id, t.trigger, t.card_id, t.holder]), tmx.traps.slice(1).every(t => t.q || t.r),tmx.traps[1].q !== tmx.traps[2].q || tmx.traps[1].r !== tmx.traps[2].r],
    [3, [['effect_fireball', 'enter', null, 'effect_traps_mastery'], ['effect_fireball', 'enter', null, 'effect_traps_mastery']], true, true]);
  // Trap damage: power 20 per element vs the victim's stat, /10. Water+Vitality vs Matter 8 / Vitality 10 → 12 + 10 = 22 → 2.
  eq('trap damage 20/20 vs 8/10 → 22', trapDamageSum(['elem_water', 'elem_vitality'], el => ({ elem_water: 8, elem_vitality: 10 })[el]), 22);
}

// Teleportation (user spec 2026-10-29): the chosen tile within 10 takes me, or the adjacent ally with
// less life (tie → me); no tile chosen → a random free tile within 10.
{
  const stats = { C: M(10, 10, 16, 12), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 10, 8, 10) };
  const w = world(stats, tiles, sides, { life: { C: 4, A: 2 } });
  w.freeTilesWithin = () => [{ q: 3, r: 0 }, { q: 4, r: 0 }];
  const tp = { actor: 'C', effect_id: 'effect_teleportation', elements: ['elem_space'], salt: 'tp', target: { kind: 'tile', ref: { q: 2, r: 2 } }, is_instant: false };
  eq('teleport sends the weaker adjacent ally to the chosen tile', resolveEffect(w, tp).moves, [{ who: 'A', q: 2, r: 2, reason: 'teleported' }]);
  const we = world(stats, tiles, sides, { life: { C: 4, A: 4 } }); we.freeTilesWithin = w.freeTilesWithin;
  eq('teleport on equal life sends me', resolveEffect(we, tp).moves[0].who, 'C');
  const noT = resolveEffect(we, { ...tp, target: null });
  eq('teleport without a tile picks a random free tile within 10', [noT.status, [3, 4].includes(noT.moves[0]?.q)], ['done', true]);
  // ∀ (user 2026-12-07): 50 hexes along my facing — the free walkable hex nearest that point (farFreeNear, known or not)
  const wf = world(stats, tiles, sides, { life: { C: 4, A: 4 } }); wf.farFreeNear = (q, r) => [{ q: q + 1, r }, { q, r }, { q: q - 1, r: r + 1 }];
  eq('teleport ∀ jumps 50 hexes along my facing', resolveEffect(wf, { ...tp, every: true, facing: { dq: 0, dr: 1 } }).moves, [{ who: 'C', q: 0, r: 50, reason: 'teleported' }]);
  eq('teleport ∀ without a facing goes east', resolveEffect(wf, { ...tp, every: true }).moves[0], { who: 'C', q: 50, r: 0, reason: 'teleported' });
  eq('teleport ∀ sends the weaker adjacent ally', resolveEffect(world(stats, tiles, sides, { life: { C: 4, A: 2 } }), { ...tp, every: true }).status, 'fizzled');
  const wfa = world(stats, tiles, sides, { life: { C: 4, A: 2 } }); wfa.farFreeNear = wf.farFreeNear;
  eq('teleport ∀ moves the weaker adjacent ally 50 ahead', resolveEffect(wfa, { ...tp, every: true, facing: { dq: -1, dr: 0 } }).moves, [{ who: 'A', q: -50, r: 0, reason: 'teleported' }]);
  eq('teleport to a tile beyond 10 falls back to a random tile', resolveEffect(we, { ...tp, target: { kind: 'tile', ref: { q: 30, r: 0 } } }).moves[0].q <= 4, true);
}

// Banish / Creation / Spirit Link (user spec 2026-10-29).
{
  const stats = { C: M(10, 14, 16, 12), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 12, 8, 10) };
  const w = world(stats, tiles, sides);
  w.freeTilesWithin = (q, r, d) => [{ q: 2, r: 0 }, { q: 20, r: 0 }, { q: 21, r: -1 }];
  const bn = { actor: 'C', effect_id: 'effect_banish', elements: ['elem_space', 'elem_souls'], salt: 'bn', target: { kind: 'character', ref: 'E' }, is_instant: false };
  const bo = resolveEffect(w, bn);
  eq('banish: World 14 beats 10 → E lands ≥18 hexes away', [bo.status, bo.moves[0]?.who, bo.moves[0]?.q >= 20], ['done', 'E', true]);
  const wk = world({ ...stats, C: M(10, 8, 16, 12) }, tiles, sides); wk.freeTilesWithin = w.freeTilesWithin;
  eq('banish fizzles when my World does not beat the target', resolveEffect(wk, bn).status, 'fizzled');
  const cr = { actor: 'C', effect_id: 'effect_creation', elements: ['elem_earth'], salt: 'cr', target: { kind: 'tile', ref: { q: 0, r: -1 } }, is_instant: false };
  // 2026-12-05: three walls in front — the faced hex and the two beside it, the free ones (E, F, A stand on (1,0), (0,1), (-1,0)).
  const at = (o) => o.obstacles.map(x => `${x.q},${x.r}:${x.hp}`);
  eq('creation: the clicked hex and the free one beside it (the other is A\'s)', at(resolveEffect(w, cr)), ['1,-1:5', '0,-1:5']);
  eq('creation: my facing (1,-1) when nothing is clicked', at(resolveEffect(w, { ...cr, target: null, facing: { dq: 1, dr: -1 } })), ['1,-1:5', '0,-1:5']);
  eq('creation: facing (-1,1) — only (-1,1) is free there', at(resolveEffect(w, { ...cr, target: null, facing: { dq: -1, dr: 1 } })), ['-1,1:5']);
  eq('creation: no facing → toward the closest enemy (E at 1,0)', at(resolveEffect(w, { ...cr, target: null })), ['1,-1:5']);
  eq('creation: an occupied clicked hex still aims the walls (its free flank)', at(resolveEffect(w, { ...cr, target: { kind: 'tile', ref: { q: 1, r: 0 } } })), ['1,-1:5']);
  const crE = resolveEffect(w, { ...cr, every: true, elements: ['elem_earth', 'elem_earth'] });
  eq('creation ∀: no walls, the quarry is the resolver\'s', [crE.status, crE.obstacles.length, crE.notes.includes('∀ a Stone Quarry rises in front of me')], ['done', 0, true]);
  const wf = world({ ...stats, X: M(10, 10, 10, 10), Y: M(10, 10, 10, 10) }, { ...tiles, X: { q: 1, r: -1 }, Y: { q: 0, r: -1 } }, { ...sides, X: 'player', Y: 'player' });
  eq('creation fizzles when nothing in front is free', resolveEffect(wf, { ...cr, target: null, facing: { dq: 1, dr: -1 } }).status, 'fizzled');
  const sl = { actor: 'C', effect_id: 'effect_spirit_link', elements: ['elem_souls'], salt: 'sl', target: null, is_instant: false, link: { peer_id: 'A', stat: 'world' } };
  eq('spirit link adds the ally\'s World 12 to mine + permanent', [resolveEffect(w, sl).links, resolveEffect(w, sl).permanents], [[{ on: 'C', from: 'A', stat: 'world', value: 12 }], [{ on: 'C', id: 'effect_spirit_link' }]]);
  eq('spirit link ∀ links all four stats', resolveEffect(w, { ...sl, every: true }).links.map(l => l.stat), ['vitality', 'world', 'will', 'matter']);
  eq('spirit link on an enemy fizzles', resolveEffect(w, { ...sl, link: { peer_id: 'E', stat: 'world' } }).status, 'fizzled');
}

// Balefire rework (user spec 2026-10-29): the completed cast deals its delta damage, lands Balefire(6) and draws 5;
// it completes even with nobody in reach (Rule 18 — the elements went out).
{
  const stats = { C: M(10, 14, 16, 12), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 12, 8, 10) };
  const bf = { actor: 'C', effect_id: 'effect_balefire', elements: ['elem_fire', 'elem_harmony', 'elem_time'], salt: 'bf', target: { kind: 'character', ref: 'E' }, is_instant: false, step: 3, of: 3 };
  const o = resolveEffect(world(stats, tiles, sides), bf);
  eq('balefire: damage + Balefire(6) permanent + 5 cards', [o.status, o.hits.map(h => h.victim), o.permanents, o.draw], ['done', ['E'], [{ on: 'C', id: 'effect_balefire' }], 5]);
  const alone = resolveEffect(world(stats, { ...tiles, E: { q: 5, r: 0 }, F: { q: 6, r: 0 } }, sides), bf);
  eq('balefire with nobody in reach still lands the permanent', [alone.status, alone.hits.length, alone.permanents.length, alone.draw], ['done', 0, 1, 5]);
}

// Force Pull / Artifice tile token / Ageing feature (user spec 2026-10-29).
{
  const stats = { C: M(10, 14, 30, 12), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 12, 8, 10) };
  const w = world(stats, tiles, sides);
  // A Fire(3) bonus token lies under enemy E (adjacent); nothing under ally A.
  w.tileTokensAt = (q, r) => (q === 1 && r === 0) ? [{ id: 'tk1', kind: 'bonus', elem: 'elem_fire', value: 3, owner: 'E', item: 'Sphere of Fire' }] : [];
  const th = { actor: 'C', effect_id: 'effect_throw', elements: ['elem_air'], salt: 'th', target: { kind: 'character', ref: 'E' }, is_instant: false };
  const po = resolveEffect(w, th);
  eq('throw (2026-12-07): damage + the Fire(3) token under E onto my tile', [po.status, po.hits.length, po.pulls.map(p => [p.token_id, p.owner, p.from, p.q, p.r])], ['done', 1, [['tk1', 'E', 'tile', 0, 0]]]);
  // E also carries stat (character) tokens: the best one goes first; ∀ takes everything positive
  w.statTokensOf = (id) => id === 'E' ? [{ id: 'st1', stat: 'world', elem: 'elem_air', value: 5 }, { id: 'st2', stat: 'will', elem: 'elem_souls', value: -2 }] : [];
  eq('throw takes the best token — the Air(5) character token', resolveEffect(w, th).pulls.map(p => [p.token_id, p.from, p.elem, p.value]), [['st1', 'stat', 'elem_air', 5]]);
  eq('throw ∀ takes every positive token of E', resolveEffect(w, { ...th, every: true }).pulls.map(p => p.token_id), ['st1', 'tk1']);
  w.statTokensOf = () => [];
  w.tileTokensAt = (q, r) => (q === -1 && r === 0) ? [{ id: 'tk2', kind: 'bonus', elem: 'elem_fire', value: 3, owner: 'A' }] : [];
  eq('throw ignores a token that is not on the target → damage only', [resolveEffect(w, th).pulls.length, resolveEffect(w, th).hits.length], [0, 1]);
  const ar = { actor: 'C', effect_id: 'effect_artifice', elements: ['elem_earth'], salt: 'ar', target: { kind: 'tile', ref: { q: 0, r: -1 } }, is_instant: false, elem: 'elem_fire' };
  const ao = resolveEffect(w, ar);
  eq('artifice with a neighbour tile puts a Fire bonus token there and no holding token', [ao.tokens.map(t => [t.kind, t.elem, t.q, t.r]), ao.statTokens.length], [[['bonus', 'elem_fire', 0, -1]], 0]);
  eq('artifice without a tile keeps the Earth holding token', resolveEffect(w, { ...ar, target: null }).statTokens.map(t => [t.on, t.elem]), [['C', 'elem_earth']]);
  const far = { C: { q: 0, r: 0 }, E: { q: 6, r: 0 }, F: { q: 7, r: 0 }, A: { q: -1, r: 0 } };
  const wa = world(stats, far, sides); wa.freeTilesWithin = () => [{ q: 1, r: 0 }, { q: 0, r: 1 }];
  const ag = resolveEffect(wa, { actor: 'C', effect_id: 'effect_aging', elements: ['elem_time', 'elem_souls'], salt: 'ag', target: null, is_instant: false });
  eq('ageing with nobody in reach fizzles (2026-12-05: the feature alt is gone)', [ag.status, ag.tokens.length], ['fizzled', 0]);
  wa.tileTokensAt = (q, r) => (q === 1 && r === 0 ? [{ kind: 'bonus', elem: 'elem_fire', value: 3, item: 'Ruins' }] : []); wa.library = () => [{ effect_id: 'effect_fireball', elements: ['elem_fire'] }];
  const ag2 = resolveEffect(wa, { actor: 'C', effect_id: 'effect_aging', elements: ['elem_time', 'elem_souls'], salt: 'ag', target: null, is_instant: false, every: true });
  eq('ageing ∀ lays a Library card trap on the building within 10 (nobody in reach: still done)', [ag2.status, ag2.traps.length, ag2.traps[0]?.q, ag2.traps[0]?.r, ag2.traps[0]?.effect_id, ag2.traps[0]?.library], ['done', 1, 1, 0, 'effect_fireball', true]);
  // 2026-12-05 ∀ reworks: Blizzard ∀ = one no-damage zone of radius 5 (Aura: 8); Banish ∀ = 48–50 hexes away
  const bz = { actor: 'C', effect_id: 'effect_blizzard', elements: ['elem_air', 'elem_water'], salt: 'bz', target: null, is_instant: false, every: true, kept: [1, 1] };
  const bzo = resolveEffect(w, bz);
  eq('Blizzard ∀: one no-damage zone of radius 5 on my tile', bzo.status === 'done' ? bzo.zones : 'not done', [{ q: 0, r: 0, rad: 5 }]);
  eq('Blizzard (no ∀): my tile and the 6 neighbours', resolveEffect(w, { ...bz, every: false }).zones.length, 7);
  const wb = world(stats, w.tiles || { C: { q: 0, r: 0 }, E: { q: 1, r: 0 }, F: { q: 7, r: 0 }, A: { q: -1, r: 0 } }, sides);
  wb.freeTilesWithin = (q, r, d) => { const o = []; for (let dq = -d; dq <= d; dq++) for (let dr = Math.max(-d, -dq - d); dr <= Math.min(d, -dq + d); dr++) if (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr) >= 2 * (d - 3)) o.push({ q: q + dq, r: r + dr }); return o; };
  const bn = { actor: 'C', effect_id: 'effect_banish', elements: ['elem_space', 'elem_souls'], salt: 'bn', target: { kind: 'character', ref: 'E' }, is_instant: false };
  const hd = (t) => Math.max(Math.abs(t.q), Math.abs(t.r), Math.abs(t.q + t.r));
  const bn1 = resolveEffect(wb, bn), bn2 = resolveEffect(wb, { ...bn, every: true });
  eq('Banish lands 18–24 away, Banish ∀ 48–50 away', [bn1.moves.length ? hd(bn1.moves[0]) >= 18 && hd(bn1.moves[0]) <= 24 : bn1.notes.join(';'), bn2.moves.length ? hd(bn2.moves[0]) >= 48 && hd(bn2.moves[0]) <= 50 : bn2.notes.join(';')], [true, true]);
  eq('ageing with an enemy in reach keeps its penalties', resolveEffect(w, { actor: 'C', effect_id: 'effect_aging', elements: ['elem_time', 'elem_souls'], salt: 'ag', target: { kind: 'character', ref: 'E' }, is_instant: false }).statTokens.length, 2);
}

// Map surgery (user spec 2026-10-29): Metaphysics unites (nearby feature/trap → chosen free tile), Disruption splits
// (any trap in view → chosen free tile), Mind Blast switches my tile with the chosen one, Awake moves an adjacent ally / me.
{
  const stats = { C: M(10, 14, 16, 12), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 12, 8, 10) };
  const far = { C: { q: 0, r: 0 }, E: { q: 5, r: 0 }, F: { q: 6, r: 0 }, A: { q: -1, r: 0 } };
  const mk = (tl) => {
    const w = world(stats, tl, sides);
    w.tileTokensAt = (q, r) => (q === 0 && r === -1) ? [{ id: 'f1', kind: 'bonus', elem: 'elem_souls', value: 6, owner: 'A', item: 'Sacred Land' }] : [];
    w.trapsAt = (q, r) => (q === 5 && r === 0) ? [{ id: 't9', owner: 'E', effect_id: 'effect_poison' }] : [];
    w.obstacleAt = () => null;
    w.freeTilesWithin = () => [{ q: 2, r: 2 }, { q: 3, r: 0 }, { q: 1, r: 1 }];
    return w;
  };
  const meta = { actor: 'C', effect_id: 'effect_metaphysics', elements: ['elem_space', 'elem_earth'], salt: 'mp', target: { kind: 'tile', ref: { q: 2, r: 2 } }, is_instant: false };
  // Metaphysics 2026-12-06: damage + the squeeze (links kind squeeze).
  const mph = { ...meta, target: { kind: 'character', ref: 'E' } };
  const mo = resolveEffect(mk(tiles), mph), mo2 = resolveEffect(mk(tiles), { ...mph, every: true });
  eq('metaphysics hits the enemy and squeezes it with the enemy next to it', [mo.hits.length, mo.links], [1, [{ kind: 'squeeze', on: 'E', with: 'F', by: 'C' }]]);
  eq('metaphysics ∀ squeezes every other unit within 3 of it, allies too', mo2.links.map(l => l.with), ['A', 'F']);
  eq('metaphysics with nobody in reach fizzles', [resolveEffect(mk(far), mph).status, resolveEffect(mk(far), mph).links.length], ['fizzled', 0]);
  const dis = { ...meta, effect_id: 'effect_disruption', elements: ['elem_souls', 'elem_harmony'] };
  eq('disruption moves the trap under the far enemy onto the chosen tile', resolveEffect(mk(far), dis).relocations, [{ kind: 'trap', owner: 'E', id: 't9', label: 'effect_poison', q: 2, r: 2 }]);
  // Mind Blast 2026-12-06: the buildings of the two tiles switch; ∀ with the resolver's pick (cast.bswap).
  const mb = { actor: 'C', effect_id: 'effect_mind_blast', elements: ['elem_concentration'], salt: 'mb', target: { kind: 'character', ref: 'E' }, is_instant: false, step: 1, of: 1, kept: [4] };
  const mbo = resolveEffect(mk(tiles), mb);
  eq('mind blast hits, takes the same damage and switches the two tiles\' buildings', [mbo.hits.length, mbo.hits[0]?.selfDamageEqual, mbo.moves.length, mbo.relocations.map(r => [r.kind, r.a.q, r.a.r, r.b.q, r.b.r, r.via])], [1, true, 0, [['bswap', 0, 0, 1, 0, 'mind_blast']]]);
  const mbe = resolveEffect(mk(far), { ...mb, every: true, of: 2, step: 2, bswap: { q: 3, r: 1, label: 'Mill' } });
  eq('mind blast ∀ switches with the best building within 5 — nobody in reach, the cast still completes', [mbe.status, mbe.relocations.map(r => [r.b.q, r.b.r, r.via]), mbe.notes.includes('nobody in reach — the cast still completes')], ['done', [[3, 1, 'mind_blast_every']], true]);
  eq('mind blast with nobody in reach fizzles', resolveEffect(mk(far), mb).status, 'fizzled');
  const aw = { actor: 'C', effect_id: 'effect_awake', elements: ['elem_harmony'], salt: 'aw', target: { kind: 'tile', ref: { q: 3, r: 0 } }, is_instant: false };
  eq('awake moves the adjacent ally first', resolveEffect(mk(far), aw).moves, [{ who: 'A', q: 3, r: 0, reason: 'awakened' }]);
  eq('awake without an adjacent ally moves me', resolveEffect(mk({ ...far, A: { q: -4, r: 0 } }), aw).moves[0].who, 'C');
  eq('awake without a tile fizzles', resolveEffect(mk(far), { ...aw, target: null }).status, 'fizzled');
  // Awake plan (user request 2026-11-17: clicked tile, else the most beneficial move — game/awake.mjs → cast.awake).
  const U = (id, q, r, side, life = 4, lifeMax = 4) => ({ id, q, r, side, life, lifeMax });
  const plan = (units, extra = {}) => {
    const occ = (q, r) => units.some(u => u.q === q && u.r === r);
    const blds = extra.buildings || [];
    return awakePlan({ me: { id: 'C', q: units[0].q, r: units[0].r }, units, buildings: blds, picked: extra.picked || null, far: extra.far || null,
      unitFree: extra.none ? () => false : (q, r) => !occ(q, r), siteFree: extra.none ? () => false : (q, r) => !occ(q, r) && !blds.some(b => b.q === q && b.r === r),
      hasBuilding: (q, r) => blds.some(b => b.q === q && b.r === r) });
  };
  const fight = [U('C', 0, 0, 'me'), U('A', -1, 0, 'ally'), U('E', 5, 0, 'enemy')];
  eq('awake plan, no click: the healthy ally 6 hexes off gains most → toward the enemy, as far as the reach (3, user 2026-12-01) allows', plan(fight), { kind: 'unit', who: 'A', from: { q: -1, r: 0 }, q: 3, r: 0, gain: 4, how: 'auto' });
  eq('awake plan, clicked free tile: the subject that gains most there (the ally, +3)', plan(fight, { picked: { q: 2, r: 0 } }), { kind: 'unit', who: 'A', from: { q: -1, r: 0 }, q: 2, r: 0, gain: 3, how: 'picked tile' });
  eq('awake plan, clicked my own hex: I move, to my best hex', plan(fight, { picked: { q: 0, r: 0 } }), { kind: 'unit', who: 'C', from: { q: 0, r: 0 }, q: 3, r: 0, gain: 3, how: 'picked thing' });
  eq('awake plan, clicked hex 11 away: auto', plan(fight, { picked: { q: 11, r: 0 } }).how, 'auto (picked hex not usable)');
  eq('awake plan, hurt (1/4) next to a foe: as far as the reach (3) allows, shortest move', plan([U('C', 0, 0, 'me', 1, 4), U('A', -4, 0, 'ally'), U('E', 2, 0, 'enemy')]), { kind: 'unit', who: 'C', from: { q: 0, r: 0 }, q: -3, r: 0, gain: 3, how: 'auto' });
  eq('awake plan, no foe: the building 2 away goes next to me and my ally (+2 each)', plan([U('C', 0, 0, 'me'), U('A', 1, 0, 'ally')], { buildings: [{ q: 0, r: -2, label: 'Tower' }] }), { kind: 'building', label: 'Tower', from: { q: 0, r: -2 }, q: 1, r: -1, gain: 4, how: 'auto' });
  eq('awake plan, clicked the building: it is what moves', plan([U('C', 0, 0, 'me'), U('A', 1, 0, 'ally')], { buildings: [{ q: 0, r: -2, label: 'Tower' }], picked: { q: 0, r: -2 } }).kind, 'building');
  eq('awake plan, nothing can move → none', plan(fight, { none: true }).kind, 'none');
  // Awake ∀ (2026-12-05): the destinations lie around the hex 10 along my facing.
  const calm = [U('C', 0, 0, 'me'), U('A', -1, 0, 'ally')];
  eq('awake ∀ plan: to the hex 10 along my facing (me: the shortest trip on a tie)', plan(calm, { far: { q: 10, r: 0 } }), { kind: 'unit', who: 'C', from: { q: 0, r: 0 }, q: 10, r: 0, gain: 0, how: 'auto' });
  eq('awake ∀ plan: a clicked hex near the far one counts', plan(calm, { far: { q: 10, r: 0 }, picked: { q: 9, r: 1 } }).how, 'picked tile');
  eq('awake ∀ plan: a clicked hex near me does not', plan(calm, { far: { q: 10, r: 0 }, picked: { q: 2, r: 0 } }).how, 'auto (picked hex not usable)');
  eq('awake ∀ plan: the far hex taken → the nearest free one within 2 of it', (p => [p.q, p.r, Math.max(Math.abs(p.q - 10), Math.abs(p.r), Math.abs(p.q + p.r - 10))])(plan([...calm, U('X', 10, 0, 'ally')], { far: { q: 10, r: 0 } })).slice(2), [1]);
  // Dark Matter ∀ gather (2026-12-05): 5–10 away → the free hex within 5 nearest each, nearest ones first.
  const gp = gatherPlan({ me: { id: 'C', q: 0, r: 0 }, buildings: [{ q: 6, r: 0, label: 'Tower' }, { q: 2, r: 0, label: 'Near' }, { q: 11, r: 0, label: 'Far' }],
    walls: [{ q: 0, r: -7, lab: true }, { q: -8, r: 0, owner: 'A', id: 'o1', label: 'obstacle' }], siteFree: (q, r) => !(q === 5 && r === 0) });
  eq('gather: 5–10 only, nearest first, each to the free hex within 5 nearest it', gp.map(g => [g.kind, g.from ? `${g.from.q},${g.from.r}` : g.id, `${g.q},${g.r}`]),
    [['building', '6,0', '4,0'], ['wall', '0,-7', '0,-5'], ['obstacle', 'o1', '-5,0']]);
  eq('gather: stops when the free hexes run out', gatherPlan({ me: { id: 'C', q: 0, r: 0 }, buildings: [{ q: 6, r: 0 }, { q: 7, r: 0 }], siteFree: (q, r) => q === 1 && r === 0 }).length, 1);
  eq('gather: capped', gatherPlan({ me: { id: 'C', q: 0, r: 0 }, buildings: Array.from({ length: 40 }, (_, i) => ({ q: 6, r: i - 20 })).filter(b => Math.max(6, Math.abs(b.r), Math.abs(6 + b.r)) <= 10), siteFree: () => true, cfg: { from: [5, 10], to: [1, 5], cap: 3 } }).length, 3);
  const bo = resolveEffect(mk(far), { ...aw, awake: { kind: 'building', label: 'Tower', from: { q: 0, r: -2 }, q: 1, r: -1, gain: 4, how: 'auto' } });
  eq('awake with a building plan → a building relocation, done', [bo.status, bo.relocations], ['done', [{ kind: 'building', owner: 'world', id: 'bld:0,-2', label: 'Tower', by: 'C', from: { q: 0, r: -2 }, q: 1, r: -1 }]]);
  eq('awake with a unit plan ignores the legacy tile rule', resolveEffect(mk(far), { ...aw, target: null, awake: { kind: 'unit', who: 'C', from: { q: 0, r: 0 }, q: 4, r: 0, gain: 4, how: 'auto' } }).moves, [{ who: 'C', q: 4, r: 0, reason: 'awakened' }]);
  eq('awake with a none plan fizzles, no move', (o => [o.status, o.moves.length])(resolveEffect(mk(far), { ...aw, awake: { kind: 'none', why: 'x' } })), ['fizzled', 0]);
  // features.js overlay: a vacated hex hides the building, a later `made` there stands again.
  const pb = placedBuildingsFrom([{ peer_id: 'C', world_edits_json: JSON.stringify([{ id: 'moved:0,-2', q: 0, r: -2, vacated: true, at: 5 }, { id: 'made:1,-1', q: 1, r: -1, made: { label: 'Tower' }, at: 5 }]) },
    { peer_id: 'B', world_edits_json: JSON.stringify([{ id: 'made:0,-2', q: 0, r: -2, made: { label: 'Old' }, at: 2 }, { id: 'made:3,3', q: 3, r: 3, made: { label: 'X' }, at: 1 }]) }]);
  eq('placed overlay: vacated hex, moved building, untouched one', pb.map(b => [b.q, b.r, b.vacated ? 'vacated' : b.label]), [[0, -2, 'vacated'], [1, -1, 'Tower'], [3, 3, 'X']]);
  eq('placed overlay: a made after the vacate stands', placedBuildingsFrom([{ peer_id: 'C', world_edits_json: JSON.stringify([{ id: 'moved:0,-2', q: 0, r: -2, vacated: true, at: 5 }, { id: 'made:0,-2', q: 0, r: -2, made: { label: 'Back' }, at: 9 }]) }]).map(b => b.label), ['Back']);
  // Wall tokens (2026-11-18): a hurt caster whose only movable thing is a wall → the wall goes between it and the enemy.
  const wallPlan = awakePlan({ me: { id: 'C', q: 0, r: 0 }, units: [U('C', 0, 0, 'me', 1, 4), U('E', 3, 0, 'enemy')], walls: [{ q: 0, r: -2, owner: 'A', id: 'o1', label: 'obstacle' }],
    unitFree: () => false, siteFree: (q, r) => !(q === 0 && r === 0) && !(q === 3 && r === 0), hasBuilding: () => false });
  eq('awake plan: a wall shields the hurt caster (next to it, toward the enemy)', wallPlan, { kind: 'wall', label: 'obstacle', from: { q: 0, r: -2 }, q: 1, r: 0, gain: 3, how: 'auto', reloc: { kind: 'obstacle', owner: 'A', id: 'o1', label: 'obstacle', by: 'C', q: 1, r: 0 } });
  eq('awake plan: a labyrinth wall relocation is a world edit (kind wall)', awakePlan({ me: { id: 'C', q: 0, r: 0 }, units: [U('C', 0, 0, 'me', 1, 4), U('E', 3, 0, 'enemy')], walls: [{ q: -1, r: 1, lab: true }], unitFree: () => false, siteFree: () => true, hasBuilding: () => false }).reloc,
    { kind: 'wall', owner: 'world', id: 'lab:-1,1', label: 'Impassable Wall', by: 'C', from: { q: -1, r: 1 }, q: 1, r: 0 });
  const wo = resolveEffect(mk(far), { ...aw, awake: wallPlan });
  eq('awake with a wall plan → the obstacle relocation (applied by its owner)', wo.relocations, [wallPlan.reloc]);
  const tk = resolveEffect(mk(far), { ...aw, target: null, _channel_tick: true });
  eq('awake channel tick: a Harmony bonus token on my tile (Will 12 point-buy) or a failed roll, nothing moves', [tk.status, tk.moves.length, tk.tokens.every(t => t.kind === 'bonus' && t.elem === 'elem_harmony' && t.q === 0 && t.r === 0), tk.rolls.length], ['done', 0, true, 1]);
  const first = resolveEffect(mk(far), aw);
  eq('awake cast: the card stands as a channel permanent (stop break; contact stop keyed in peer.mjs)', [first.permanents, first.channels.map(c => c.stop)], [[{ on: 'C', id: 'effect_awake' }], ['break']]);
  // World-edit ledger (user ruling 2026-11-18): a mover who left still counts through the others' ledgers.
  const mv = [{ id: 'made:1,-1', q: 1, r: -1, made: { label: 'Tower' }, at: 5 }, { id: 'moved:0,-2', q: 0, r: -2, vacated: true, at: 5 }];
  const gone = ledgerUnits([{ peer_id: 'B', world_edits_json: '[]', world_ledger_json: JSON.stringify(mv.map(e => ({ ...e, by: 'M' }))) }]);
  eq('ledger: the mover left — the moved building still stands for the others', placedBuildingsFrom(gone).map(b => [b.q, b.r, b.vacated ? 'vacated' : b.label, b.by]), [[0, -2, 'vacated', 'M'], [1, -1, 'Tower', 'M']]);
  const d4 = { id: 'dng:3,3', explored: 4, at: 4, by: 'M' }, d9 = { id: 'dng:3,3', explored: 9, at: 9, by: 'M' };
  eq('ledger: last writer wins by clock, whatever the order', [JSON.parse(ledgerUnits([{ peer_id: 'B', world_ledger_json: JSON.stringify([d9]) }, { peer_id: 'C', world_ledger_json: JSON.stringify([d4]) }]).find(u => u.peer_id === 'M').world_edits_json)[0].explored,JSON.parse(ledgerUnits([{ peer_id: 'C', world_ledger_json: JSON.stringify([d4]) }, { peer_id: 'B', world_ledger_json: JSON.stringify([d9]) }]).find(u => u.peer_id === 'M').world_edits_json)[0].explored], [9, 9]);
  eq('ledger: an author\'s own newer edit beats a stale copy', JSON.parse(ledgerUnits([{ peer_id: 'M', world_edits_json: JSON.stringify([{ id: 'dng:3,3', explored: 12, at: 12 }]) }, { peer_id: 'B', world_ledger_json: JSON.stringify([d9]) }]).find(u => u.peer_id === 'M').world_edits_json)[0].explored, 12);
  eq('ledger: my published ledger leaves my own edits out (they travel in world_edits_json)', ledgerFor([{ peer_id: 'B', world_edits_json: JSON.stringify([{ id: 'x', at: 1 }]), world_ledger_json: JSON.stringify([{ ...d9 }]) }], 'B').map(e => [e.by, e.id]), [['M', 'dng:3,3']]);
  eq('ledger: the same bytes whatever the unit order', JSON.stringify(ledgerUnits([{ peer_id: 'A', world_edits_json: JSON.stringify(mv) }, { peer_id: 'B', world_ledger_json: JSON.stringify([d9]) }])), JSON.stringify(ledgerUnits([{ peer_id: 'B', world_ledger_json: JSON.stringify([d9]) }, { peer_id: 'A', world_edits_json: JSON.stringify(mv) }])));
}

// Blessing / Phantom / Possess / Vision (user spec 2026-10-29).
{
  const stats = { C: M(12, 14, 16, 12), E: M(10, 10, 8, 10), F: M(10, 10, 8, 10), A: M(10, 12, 8, 10) };
  const w = world(stats, tiles, sides, { perms: { E: ['effect_haste'] } });
  const bl = { actor: 'C', effect_id: 'effect_blessing_curse', elements: ['elem_time'], salt: 'bl', target: { kind: 'character', ref: 'E' }, is_instant: false, attach: { effect_id: 'effect_fireball', elements: ['elem_fire', 'elem_fire'], card_id: 'card-fb' } };
  const bo = resolveEffect(w, bl);
  eq('blessing: permanent + the attached fireball held by it (stop held: its holder casts it, 2026-12-05)', [bo.permanents, bo.channels.map(c => [c.effect_id, c.stop, c.holder, c.card_id])], [[{ on: 'C', id: 'effect_blessing_curse' }], [['effect_fireball', 'held', 'effect_blessing_curse', 'card-fb']]]);
  eq('blessing without an attachment stands empty (2026-12-05)', (o => [o.status, o.permanents.length, o.channels.length])(resolveEffect(w, { ...bl, attach: null })), ['done', 1, 0]);
  const cf = { actor: 'C', effect_id: 'effect_confusion', elements: ['elem_space', 'elem_souls'], salt: 'cf', target: null, is_instant: false, every: true };
  eq('confusion ∀: no trap, the permanent stands (cast from it)', (o => [o.status, o.traps.length, o.permanents])(resolveEffect(w, cf)), ['done', 0, [{ on: 'C', id: 'effect_confusion' }]]);
  eq('phantom flags the spawn + permanent', [resolveEffect(w, { actor: 'C', effect_id: 'effect_phantom', elements: ['elem_vitality', 'elem_souls', 'elem_space'], salt: 'ph', target: null, is_instant: false }).phantom, resolveEffect(w, { actor: 'C', effect_id: 'effect_phantom', elements: ['elem_vitality', 'elem_souls', 'elem_space'], salt: 'ph', target: null, is_instant: false }).permanents.length], [true, 1]);
  const ps = { actor: 'C', effect_id: 'effect_possess_phylactery', elements: ['elem_vitality'], salt: 'ps', target: { kind: 'character', ref: 'E' }, is_instant: false };
  // Possess (user ruling 2026-11-17): the archived creature picked in the reveal → I play it; the permanent is MINE.
  const pso = resolveEffect(w, { ...ps, possess: { creature_id: 'mon_wolf', card_id: 'mon_wolf#ab12', name: 'Wolf' } });
  eq('possess: the picked archive creature rides out, the permanent lands in my holding', [pso.status, pso.possess, pso.permanents], ['done', { creature: { creature_id: 'mon_wolf', card_id: 'mon_wolf#ab12', name: 'Wolf' } }, [{ on: 'C', id: 'effect_possess_phylactery' }]]);
  eq('possess needs no target and no Σ contest (a stronger enemy next to me changes nothing)', resolveEffect(world({ ...stats, E: M(20, 20, 20, 20) }, tiles, sides), { ...ps, target: null, possess: { creature_id: 'mon_wolf' } }).possess, { creature: { creature_id: 'mon_wolf', card_id: null, name: null } });
  const phy = resolveEffect(w, ps);
  eq('possess with no creature in my archive → the Phylactery permanent (mine)', [phy.status, phy.possess, phy.permanents], ['done', { phylactery: true }, [{ on: 'C', id: 'effect_possess_phylactery' }]]);
  eq('a bogus pick (non-string id) is the Phylactery too', resolveEffect(w, { ...ps, possess: { creature_id: 7 } }).possess, { phylactery: true });
  // possess.mjs: the archive pick and the Phylactery's target (user ruling 2026-11-17).
  const arch = [{ kind: 'skill', card_id: 's1' }, { kind: 'creature', card_id: 'w#1', creature_id: 'mon_wolf', name: 'Wolf', stat_sum: 30 }, { kind: 'creature', card_id: 't#1', creature_id: 'mon_troll', name: 'Troll', stat_sum: 44 }];
  eq('possess pick: the picked card', possessArchivePick(arch, 'w#1').card_id, 'w#1');
  eq('possess pick: none picked (or gone) → the strongest Σ', [possessArchivePick(arch, null).card_id, possessArchivePick(arch, 'gone').card_id], ['t#1', 't#1']);
  eq('possess pick: no creature → null (Phylactery)', possessArchivePick([{ kind: 'effect', card_id: 'e' }], null), null);
  const T = { C: { q: 0, r: 0 }, E: { q: 1, r: 0 }, F: { q: 2, r: 0 }, G: { q: 5, r: 0 }, A: { q: -1, r: 0 } };
  const SD = { C: 'p', A: 'p', E: 'm', F: 'm', G: 'm' };
  const P = { E: ['class_rogue'], F: ['effect_shield', 'effect_summoning', 'effect_haste'], G: ['effect_balefire'], A: ['effect_aura'] };
  const PW = { F: { effect_shield: 4, effect_summoning: 6, effect_haste: 6 }, G: { effect_balefire: 6 } };
  const pctx = (over = {}) => ({ me: 'C', ids: Object.keys(T), alive: () => true, enemy: (a, b) => SD[a] !== SD[b], dist: (a, b) => Math.max(Math.abs(T[a].q - T[b].q), Math.abs(T[a].r - T[b].r)),
    perms: (id) => P[id] || [], power: (id, p) => PW[id]?.[p] || 1, holdsCreature: (p) => p === 'effect_summoning', hostile: (p) => p === 'effect_balefire', ...over });
  const pp = phylacteryPick(pctx(), 2);
  eq('phylactery: the nearest enemy WITH a permanent (E holds only its class) → F; power 6 tie → the creature holder Summoning', [pp?.peer_id, pp?.perm, pp?.power], ['F', 'effect_summoning', 6]);
  eq('phylactery: nothing within reach → null (inactive)', phylacteryPick(pctx({ ids: ['C', 'A', 'E', 'G'] }), 2), null);
  eq('phylactery: allies never, reach 5 takes the farther enemy when the near ones hold nothing', phylacteryPick(pctx({ ids: ['C', 'A', 'E', 'G'] }), 5)?.perm, 'effect_balefire');
  // Swarm-1536 T16.R2: a released possessed creature is gone for every resolver, whether or not its own life-0
  // snapshot arrived (stale living copy at (2,6) vetoed its possessor's move on 3 of 12 peers).
  const rv = (ownerSum, extra = {}) => new Map([
    ['peer:H', { peer_id: 'peer:H', summoned_csv: ownerSum, permanents_csv: '' }],
    ['peer:H-sum1', { peer_id: 'peer:H-sum1', possessed_by: 'peer:H', owner_peer_id: 'peer:H', life: 5, tile_q: 2, tile_r: 6 }],
    ['peer:B', { peer_id: 'peer:B', owner_peer_id: 'peer:H', life: 3 }],   // a bound / summoned unit (no possessed_by): untouched
    ['peer:X', { peer_id: 'peer:X', possessed_by: 'peer:Y', life: 4 }],   // 2026-10-30 form (possessed enemy, own holding): untouched
    ...Object.entries(extra)]);
  eq('possess release: possessor no longer lists its creature → it leaves the view (stale living snapshot or not)', releasedPossessed(rv('peer:B')), ['peer:H-sum1']);
  eq('possess release: still listed → stays', releasedPossessed(rv('peer:B,peer:H-sum1')), []);
  eq('possess release: possessor not in the view → no judgement', releasedPossessed(new Map([...rv('')].filter(([id]) => id !== 'peer:H'))), []);
  eq('possess release: never myself (a vanishing creature resolving)', releasedPossessed(rv(''), 'peer:H-sum1'), []);
  // 2026-11-18: every companion (companion_of marker) — Summoning / Golems / phantom alike; bound creatures never.
  const cv = (ownerSum, withOwner = true) => new Map([
    ...(withOwner ? [['peer:O', { peer_id: 'peer:O', summoned_csv: ownerSum }]] : []),
    ['peer:O-sum1', { peer_id: 'peer:O-sum1', companion_of: 'peer:O', owner_peer_id: 'peer:O', life: 4, tile_q: 1, tile_r: 1 }],   // Golem companion
    ['peer:O-sum2', { peer_id: 'peer:O-sum2', companion_of: 'peer:O', owner_peer_id: 'peer:O', life: 4, tile_q: 1, tile_r: 2 }],   // Summoning companion
    ['peer:W', { peer_id: 'peer:W', owner_peer_id: 'peer:O', life: 5 }]]);   // a wild creature BOUND by O (∀ Summoning): no companion_of
  eq('companion release: the owner no longer lists it → dropped; the bound creature (not listed either) untouched', releasedCompanions(cv('peer:O-sum2')), ['peer:O-sum1']);
  eq('companion release: listed companions stay', releasedCompanions(cv('peer:O-sum1,peer:O-sum2,peer:W')), []);
  eq('companion release: owner absent from the view → no judgement', releasedCompanions(cv('', false)), []);
  eq('companion release: never myself', releasedCompanions(cv(''), 'peer:O-sum1'), ['peer:O-sum2']);
  const vi = { actor: 'C', effect_id: 'effect_vision', elements: ['elem_time'], salt: 'vi', target: { kind: 'character', ref: 'E' }, is_instant: false };
  eq('vision: World 14 beats 10 → peek at E\'s hand', resolveEffect(w, vi).peeks, [{ by: 'C', kind: 'hand', of: 'E' }]);
  { const wf = world(stats, { C: { q: 0, r: 0 }, E: { q: 6, r: 0 }, F: { q: 0, r: 6 }, A: { q: -1, r: 0 } }, sides), o1 = resolveEffect(wf, { ...vi, target: null }), o2 = resolveEffect(wf, { ...vi, target: null, every: true });
    eq('vision with no enemy in reach: a quest peek (∀ flagged), the cast completes (2026-12-06)', [o1.status, o1.peeks, o2.peeks], ['done', [{ by: 'C', kind: 'quest', every: false }], [{ by: 'C', kind: 'quest', every: true }]]); }
  eq('vision against a higher World fizzles', resolveEffect(world({ ...stats, C: M(12, 8, 16, 12) }, tiles, sides), vi).status, 'fizzled');
}

// Manipulator (passive, once per turn — user ruling 2026-11-14): committed alt, combat-hit trigger, salted pick, swap.
{
  eq('manipulator config defaults', manipulatorConfig({}), { range: 3, publishRange: 6 });
  eq('manipulator config from data', manipulatorConfig({ range: 2, publish_range: 5 }), { range: 2, publishRange: 5 });
  const hand = [{ kind: 'action', code: 'A', card_id: 'a1' }, { kind: 'effect', card_id: 'e1' }, { kind: 'action', code: 'A', card_id: 'a2' }, { kind: 'action', code: 'B', card_id: 'b1' }];
  eq('alt: never the played card, may be the same kind', pickAltAction(hand, ['a1'], () => 0), { code: 'A', card_id: 'a2' });
  eq('alt: last pool card', pickAltAction(hand, ['a1'], () => 0.99), { code: 'B', card_id: 'b1' });
  eq('alt: no other Action card → Empty Posture', pickAltAction(hand, ['a1', 'a2', 'b1']), { code: 'EP', card_id: null });
  eq('combat hit: a matrix strike counts', combatHit([{ source: 'action', amount: 1 }]), true);
  eq('combat hit: spells, traps, bonus rounds and 0-damage strikes do not', combatHit([{ source: 'effect', amount: 3 }, { source: 'action', amount: 1, bonus: true }, { source: 'action', amount: 0 }]), false);
  const ids = ['peer:z', 'peer:b', 'peer:m'];
  const t1 = pickManipTarget('salt1:manipulator:4.1', ids, sha);
  eq('pick: order of the candidate list does not matter', pickManipTarget('salt1:manipulator:4.1', [...ids].reverse(), sha), t1);
  eq('pick: index = sha(seed) mod n over sorted ids', t1, ['peer:b', 'peer:m', 'peer:z'][parseInt(sha('salt1:manipulator:4.1').slice(0, 8), 16) % 3]);
  eq('pick: nobody near → nothing', pickManipTarget('x', [], sha), null);
  const atk = { actor: 'E', action: 'A', target: { kind: 'character', ref: 'C' }, skills: ['skill_powerful_attack', 'skill_sanctuary_b'], buildingSkill: 'skill_sanctuary_b', trance: null, effect: { effect_id: 'effect_fireball', is_instant: false }, destroy: { stat: 'world' } };
  const s1 = applyManipSwap(atk, { code: 'B', target: null });
  eq('swap A→B: action replaced, riding skills back to hand, building skill kept, cast and destroy dropped (B does not emit)', [s1, atk.action, atk.target, atk.skills, atk.effect, atk.destroy], [{ old: 'A', new: 'B' }, 'B', null, ['skill_sanctuary_b'], null, null]);
  const po = { actor: 'E', action: 'P', target: null, skills: [], trance: null, effect: { effect_id: 'effect_fireball', is_instant: false }, destroy: null };
  eq('swap P→EP keeps the cast (EP emits)', [applyManipSwap(po, { code: 'EP', target: null }), po.effect?.effect_id], [{ old: 'P', new: 'EP' }, 'effect_fireball']);
  const bt = { actor: 'E', action: 'BT', target: null, skills: ['skill_battle_trance'], trance: ['A', 'B'], effect: { effect_id: 'effect_haste', is_instant: true }, destroy: null };
  eq('swap a Battle Trance → A on the Manipulator; an instant effect still rides', [applyManipSwap(bt, { code: 'A', target: { kind: 'character', ref: 'C' } }), bt.trance, bt.skills, bt.target.ref, bt.effect.effect_id], [{ old: 'BT', new: 'A' }, null, [], 'C', 'effect_haste']);
}

// Rogue / Cleric trap rules (user rulings 2026-11-14, game/class-traps.mjs).
{
  const hd = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
  eq('rogue defaults: 1 trap + 1 threat charge per turn, ring 2', rogueConfig({}), { trapPerTurn: 1, threatPerTurn: 1, threatRadius: 2 });
  eq('rogue config is data-driven', rogueConfig({ trap_dodges_per_turn: 2, threat_dodges_per_turn: 0, threat_radius: 3 }), { trapPerTurn: 2, threatPerTurn: 0, threatRadius: 3 });
  eq('rogue trap charge fresh this turn', chargesLeft(1, 4, 1, 5), 1);
  eq('rogue trap charge spent this turn', chargesLeft(1, 5, 1, 5), 0);
  eq('rogue 2-per-turn charge after one use', chargesLeft(2, 5, 1, 5), 1);
  eq('rogue never-used (-1) charge', chargesLeft(1, -1, 0, 0), 1);
  eq('cleric default disable range 3', clericConfig({}), { range: 3 });
  const traps = [{ id: 'b', q: 3, r: 0 }, { id: 'a', q: 1, r: 1 }, { id: 'c', q: 4, r: 0 }, { id: 'x' }];
  eq('cleric reach: traps within 3, sorted by id', trapsInRange(traps, { q: 0, r: 0 }, 3, hd).map(t => t.id), ['a', 'b']);
  const laid = { owner: 'E', id: 't1' }, wt = { owner: 'world', id: 'wtrap:1,1' };
  eq('cleric active: laid trap card → its owner\'s discard', clericRoute(laid, 'C', 'active'), { victim: 'C', to: 'E' });
  eq('cleric active: owner keeps the card (it does not change hands)', disabledCardMoves({ ...laid, ...clericRoute(laid, 'C', 'active') }), false);
  eq('cleric active: a world trap is just gone', clericRoute(wt, 'C', 'active'), { victim: 'C', to: null });
  eq('cleric passive: building trap card → the Cleric\'s discard', clericRoute(wt, 'C', 'passive'), { victim: 'C', to: 'C' });
  eq('cleric passive: an enemy\'s laid trap on the building changes hands', disabledCardMoves({ ...laid, ...clericRoute(laid, 'C', 'passive') }), true);
}

// Hand classes (user rework 2026-11-14): a victim and the Witch's cards are picked from the reveal salt
// (the Priest's forced discard is gone — it raises a Shrine since rework #2, oracles in tools/fortress-check.mjs).
{
  eq('victim among the enemies in range, by the salt', pickBySalt('salt1:priest:7:P:who', ['E', 'F', 'G'], sha), 'E');
  eq('pick with nobody in range → null', pickBySalt('s', [], sha), null);
  eq('witch: 3 of 5 hand cards, by the salt', pickHandDiscards('salt1:witch:7:W', ['c5', 'c1', 'c3', 'c2', 'c4'], 3, sha), ['c2', 'c5', 'c4']);
  eq('witch: hand order does not matter (ids sorted first)', pickHandDiscards('salt1:witch:7:W', ['c4', 'c2', 'c3', 'c1', 'c5'], 3, sha), ['c2', 'c5', 'c4']);
  eq('witch: fewer cards than 3 → all of them, no repeats', pickHandDiscards('x', ['a', 'b'], 3, sha).sort(), ['a', 'b']);
  eq('empty hand → nothing', pickHandDiscards('x', [], 3, sha), []);
  { let ok = true; for (let i = 0; i < 100; i++) { const got = pickHandDiscards(`s${i}`, ['a', 'b', 'c', 'd', 'e', 'f'], 3, sha); if (new Set(got).size !== 3) ok = false; } eq('witch: 3 distinct cards over 100 seeds', ok, true); }
}

// Monster natural permanents (user rulings 2026-11-15, game/natural-perms.mjs; peer.mjs hooks call these).
{
  const N = await import('../natural-perms.mjs');
  const hd = (a, b) => { const q1 = a.q ?? a.tile_q, r1 = a.r ?? a.tile_r, q2 = b.q ?? b.tile_q, r2 = b.r ?? b.tile_r; return Math.max(Math.abs(q1 - q2), Math.abs(r1 - r2), Math.abs(q1 + r1 - q2 - r2)); };
  const cfg = N.naturalConfig({ copies: 2, power: 6 });
  eq('natural: Minotaur starts with 2 Earthquakes, power 6', N.naturalPermFor({ innate_effect: 'effect_earthquake' }, { effect_earthquake: {} }, cfg), { id: 'effect_earthquake', copies: 2, power: 6 });
  eq('natural: a creature without innate effect gets none', N.naturalPermFor({ innate_effect: null }, { effect_earthquake: {} }, cfg), null);
  eq('natural: copies 0 in the rule → none', N.naturalPermFor({ innate_effect: 'effect_love' }, { effect_love: {} }, N.naturalConfig({ copies: 0 })), null);
  // Rule 24 takes the two copies one at a time; the permanent itself only goes with the last.
  const one = N.dropOneCopy({ effect_earthquake: 2 }, 'effect_earthquake');
  eq('rule 24: first copy destroyed → 1 left, the permanent stands', [one.left, one.last, one.copies], [1, false, { effect_earthquake: 1 }]);
  const two = N.dropOneCopy(one.copies, 'effect_earthquake');
  eq('rule 24: second copy destroyed → the permanent falls', [two.left, two.last, two.copies], [0, true, {}]);
  eq('rule 24: a non-natural permanent (no count) falls at once', N.dropOneCopy({}, 'effect_shield').last, true);
  eq('perm_copies_json parse drops junk', N.parseCopies('{"effect_love":2,"x":0,"y":"a"}'), { effect_love: 2 });
  // Earthquake tick: the existing rule (delta Earth→Matter, all enemies in contact). Minotaur Matter 15 vs E 10, F 12.
  const stats = { C: M(17, 10, 15, 13), E: M(10, 10, 10, 10), F: M(10, 10, 12, 10), A: M(10, 10, 8, 10) };
  const tick = { actor: 'C', effect_id: 'effect_earthquake', elements: ['elem_earth'], salt: 'natural:C:4', target: null, is_instant: true, step: 1, of: 1, _channel_tick: true };
  const oc = resolveEffect(world(stats, tiles, sides), tick);
  eq('earthquake tick hits E and F (enemies in contact), not the ally', oc.hits.map(h => h.victim), ['E', 'F']);
  eq('earthquake tick: 15−10 = 5 → 1 dmg, 15−12 = 3 → 0', [dmgTo(oc, 'E'), dmgTo(oc, 'F')], [[1], [0]]);
  eq('earthquake tick lands no new permanent', oc.permanents, []);
  // The 7 rule-less effects: never cast, but a rule exists (permanent, fixed power 6) so the card is a real Permanent.
  for (const id of ['effect_love', 'effect_awe', 'effect_fear', 'effect_anger', 'effect_domination', 'effect_petrify', 'effect_mists']) {
    const o = resolveEffect(world(stats, tiles, sides), { actor: 'C', effect_id: id, elements: ['elem_harmony'], salt: 's', target: null, is_instant: false });
    eq(`${id}: a permanent on the caster`, [o.status, o.permanents], ['done', [{ on: 'C', id }]]);
  }
  // Damage gates. X = the monster, E = the afflicted hero, F = another unit (its ally or a third monster).
  const pos = { X: { q: 0, r: 0 }, E: { q: 1, r: 0 }, F: { q: 3, r: 0 }, G: { q: 0, r: 1 } };
  const dist = (a, b) => hd(pos[a], pos[b]);
  const holdsAll = () => true;
  const aff = (e) => [{ effect_id: e, by: 'X', natural: 1 }];
  eq('love: E cannot damage X', !!N.naturalDamageBlock({ attacker: 'E', victim: 'X', afflictions: aff('effect_love'), holds: holdsAll, dist }), true);
  eq('love: E may damage F', N.naturalDamageBlock({ attacker: 'E', victim: 'F', afflictions: aff('effect_love'), holds: holdsAll, dist }), null);
  eq('awe: same as love', !!N.naturalDamageBlock({ attacker: 'E', victim: 'X', afflictions: aff('effect_awe'), holds: holdsAll, dist }), true);
  eq('fear: E cannot damage F either', !!N.naturalDamageBlock({ attacker: 'E', victim: 'F', afflictions: aff('effect_fear'), holds: holdsAll, dist }), true);
  eq('fear: self-damage (Mind Blast) is not blocked', N.naturalDamageBlock({ attacker: 'E', victim: 'E', afflictions: aff('effect_fear'), holds: holdsAll, dist }), null);
  eq('anger in contact: E may damage X', N.naturalDamageBlock({ attacker: 'E', victim: 'X', afflictions: aff('effect_anger'), holds: holdsAll, dist }), null);
  eq('anger in contact: E cannot damage G', !!N.naturalDamageBlock({ attacker: 'E', victim: 'G', afflictions: aff('effect_anger'), holds: holdsAll, dist }), true);
  eq('anger out of contact: no restriction', N.naturalDamageBlock({ attacker: 'F', victim: 'G', afflictions: aff('effect_anger'), holds: holdsAll, dist }), null);
  eq('anger forced target in contact → X', N.angerForcedTarget({ actor: 'E', afflictions: aff('effect_anger'), holds: holdsAll, dist }), 'X');
  eq('anger forced target out of contact → none', N.angerForcedTarget({ actor: 'F', afflictions: aff('effect_anger'), holds: holdsAll, dist }), null);
  eq('perms fallen (holds false) → no block', N.naturalDamageBlock({ attacker: 'E', victim: 'X', afflictions: aff('effect_fear'), holds: () => false, dist }), null);
  eq('a trap affliction (not natural) is ignored', N.naturalDamageBlock({ attacker: 'E', victim: 'X', afflictions: [{ effect_id: 'effect_fear', by: 'X' }], holds: holdsAll, dist }), null);
  // Contact afflictions and the tower.
  eq('contact: an adjacent Fear holder afflicts me', N.contactAfflictions({ mine: [], holders: [{ id: 'X', effect_id: 'effect_fear', dist: 1 }, { id: 'Y', effect_id: 'effect_love', dist: 2 }], onTower: false }), [{ effect_id: 'effect_fear', by: 'X', natural: 1 }]);
  eq('contact: already afflicted → nothing new', N.contactAfflictions({ mine: aff('effect_fear'), holders: [{ id: 'X', effect_id: 'effect_fear', dist: 1 }], onTower: false }), []);
  eq('contact: on my tower → nothing', N.contactAfflictions({ mine: [], holders: [{ id: 'X', effect_id: 'effect_fear', dist: 1 }], onTower: true }), []);
  eq('contact: Domination / Petrify leave no affliction', N.contactAfflictions({ mine: [], holders: [{ id: 'X', effect_id: 'effect_petrify', dist: 1 }], onTower: false }), []);
  eq('tower lifts natural afflictions, keeps a Sleep trap', N.liftAtTower([...aff('effect_love'), { effect_id: 'effect_sleep', by: 'Z' }], true), [{ effect_id: 'effect_sleep', by: 'Z' }]);
  eq('away from the tower nothing lifts', N.liftAtTower(aff('effect_love'), false), aff('effect_love'));
  // Creation ward: Matter < the holder's Matter may not enter its adjacent hexes.
  const spider = [{ id: 'X', q: 0, r: 0, matter: 10 }];
  eq('creation: Matter 8 cannot step next to the spider', N.creationBars({ dest: { q: 1, r: 0 }, from: { q: 2, r: 0 }, moverMatter: 8, holders: spider, hexDist: hd })?.id, 'X');
  eq('creation: Matter 10 (not below) may', N.creationBars({ dest: { q: 1, r: 0 }, from: { q: 2, r: 0 }, moverMatter: 10, holders: spider, hexDist: hd }), null);
  eq('creation: a hex 2 away is free', N.creationBars({ dest: { q: 2, r: 0 }, from: { q: 3, r: 0 }, moverMatter: 8, holders: spider, hexDist: hd }), null);
  // Domination: one holder in contact → the 3rd action of the turn is lost; two → the 2nd and 3rd.
  eq('domination 1 holder: actions 1,2,3 → lost?', [0, 1, 2].map(r => N.lostToHolders(1, 3, r)), [false, false, true]);
  eq('domination 2 holders: actions 1,2,3 → lost?', [0, 1, 2].map(r => N.lostToHolders(2, 3, r)), [false, true, true]);
  // Spirit Link: the nearest allied creature, none when alone.
  const me = { peer_id: 'X', tile_q: 0, tile_r: 0, side: 'b' };
  const others = [{ peer_id: 'H', tile_q: 1, tile_r: 0, life: 3, character_id: 'c', side: 'a' }, { peer_id: 'Y', tile_q: 3, tile_r: 0, life: 3, creature_id: 'm', side: 'b' }, { peer_id: 'W', tile_q: 2, tile_r: 0, life: 0, creature_id: 'm', side: 'b' }];
  eq('spirit link: nearest living allied creature', N.nearestAlliedCreature(me, others, hd)?.peer_id, 'Y');
  eq('spirit link: alone → nothing', N.nearestAlliedCreature(me, others.slice(0, 1), hd), null);
  eq('spirit link: 2 copies = ∀ → all four stats', N.naturalLinkStats(2), ['vitality', 'world', 'will', 'matter']);
  eq('spirit link: 1 copy left → Vitality only', N.naturalLinkStats(1), ['vitality']);
  eq('spirit link: no copy → no link', N.naturalLinkStats(0), []);
}

// Fossilization 1.1.0 (user request 2026-11-17): Earth OR Vitality bonus tile token — the cast's elem picks it,
// else the caster's higher stat (tie Earth); the Earth shield token and the rest-of-turn lock are unchanged.
{
  const { tileTokenElem } = await import('../effects.mjs');
  const ms = (v, m) => (el) => (el === 'elem_vitality' ? v : m);
  eq('fossil pick: no elem, Matter higher → Earth', tileTokenElem({ effect_id: 'effect_fossilization' }, 'elem_earth', ms(8, 15)), 'elem_earth');
  eq('fossil pick: no elem, Vitality higher → Vitality', tileTokenElem({ effect_id: 'effect_fossilization' }, 'elem_earth', ms(15, 8)), 'elem_vitality');
  eq('fossil pick: tie → Earth', tileTokenElem({ effect_id: 'effect_fossilization' }, 'elem_earth', ms(12, 12)), 'elem_earth');
  eq('fossil pick: clicked Vitality', tileTokenElem({ effect_id: 'effect_fossilization', elem: 'elem_vitality' }, 'elem_earth', ms(1, 20)), 'elem_vitality');
  eq('fossil pick: clicked Fire is not offered → stat rule', tileTokenElem({ effect_id: 'effect_fossilization', elem: 'elem_fire' }, 'elem_earth', ms(1, 20)), 'elem_earth');
  eq('Ice Blast: Vitality not offered → water (tie)', tileTokenElem({ effect_id: 'effect_ice_blast', elem: 'elem_vitality' }, 'elem_water', ms(20, 1)), 'elem_water');
  eq('Ice Blast: clicked Fire (2026-12-06)', tileTokenElem({ effect_id: 'effect_ice_blast', elem: 'elem_fire' }, 'elem_water', ms(1, 1)), 'elem_fire');
  const tiles = { C: { q: 0, r: 0 }, E: { q: 1, r: 0 } };
  const sides = { C: 'a', E: 'b' };
  let landedV = null, landedLock = 0;
  for (let i = 0; i < 40 && landedV === null; i++) {
    const oc = resolveEffect(world({ C: M(15, 10, 8, 10), E: M(10, 10, 10, 10) }, tiles, sides), { actor: 'C', effect_id: 'effect_fossilization', elements: ['elem_earth', 'elem_vitality'], salt: `fz${i}`, target: { kind: 'character', ref: 'E' }, is_instant: false });
    if (oc.status === 'done') { landedV = oc.tokens.filter(t => t.kind === 'bonus').map(t => t.elem); landedLock = oc.locks.filter(l => l.on === 'E' && l.restOfTurn).length; eq('fossil shield stays Earth', oc.tokens.filter(t => t.kind === 'shield').map(t => t.elem), ['elem_earth']); }
  }
  eq('fossil Vitality 15 > Matter 8 → Vitality bonus token', landedV, ['elem_vitality']);
  eq('fossil locks E for the rest of the turn', landedLock, 1);
}
// Effect result toasts (effect-results.mjs): success over the locked enemy; failed over the declared target.
{
  const { effectResultsOf, plannedLossResults, isPenaltyRule } = await import('../effect-results.mjs');
  const { EFFECT_RULES, EFFECT_UI } = await import('../effects.mjs');
  const enemyOf = (a, b) => (a < 'M') !== (b < 'M');   // A..L one side, M..Z the other
  const base = { rules: EFFECT_RULES, ui: EFFECT_UI, enemyOf, tileOf: (id) => ({ q: id.charCodeAt(0) - 65, r: 0 }), tag: '1:0' };
  const oc = (status, extra = {}) => ({ status, hits: [], tokens: [], statTokens: [], locks: [], moves: [], peeks: [], notes: [], ...extra });
  eq('penalty: fossilization / oblivion / lightning / aging / banish', ['effect_fossilization', 'effect_oblivion', 'effect_lightning', 'effect_aging', 'effect_banish'].map(id => isPenaltyRule(EFFECT_RULES[id])), [true, true, true, true, true]);
  eq('no penalty: fireball / shield / potion brew', ['effect_fireball', 'effect_shield', 'effect_potion_brew'].map(id => isPenaltyRule(EFFECT_RULES[id])), [false, false, false]);
  const ok = effectResultsOf([{ actor: 'A', eff: { effect_id: 'effect_fossilization', name: 'Fossilization' }, oc: oc('done', { locks: [{ on: 'X', restOfTurn: true }] }) }], base);
  eq('fossil success over X', ok.map(i => [i.name, i.on, i.ok]), [['Fossilization', 'X', true]]);
  const bad = effectResultsOf([{ actor: 'A', eff: { effect_id: 'effect_fossilization', name: 'Fossilization' }, oc: oc('retry', { notes: ['point-buy tile:elem_earth failed'] }) }], { ...base, targetOf: () => 'Y' });
  eq('fossil roll failed over the declared Y', bad.map(i => [i.on, i.ok, i.why]), [['Y', false, 'roll failed']]);
  const auto = effectResultsOf([{ actor: 'A', eff: { effect_id: 'effect_oblivion' }, oc: oc('fizzled', { notes: ['nobody in reach'] }) }], { ...base, autoTarget: () => null });
  eq('nobody in reach → over the caster', auto.map(i => [i.on, i.why]), [['A', 'nobody in reach']]);
  const dis = effectResultsOf([{ actor: 'A', eff: { effect_id: 'effect_lightning' }, oc: oc('blocked', { notes: ['peer:Z\'s Disable bars elem_air'] }) }], { ...base, disableTriggers: [{ holder: 'Z', caster: 'A', elem: 'elem_air', perm: 'effect_disable' }] });
  eq('Disable: lightning failed over Z + Disable success over A', dis.map(i => [i.effect_id, i.on, i.ok]), [['effect_lightning', 'Z', false], ['effect_disable', 'A', true]]);
  const bl = effectResultsOf([{ actor: 'A', eff: { effect_id: 'effect_fossilization' }, oc: oc('done') }], { ...base, blessFired: [{ holder: 'X', caster: 'A', effect_id: 'effect_fossilization' }] });
  eq('Blessing ∀ negation → failed over X', bl.map(i => [i.on, i.ok, i.why]), [['X', false, 'Blessing ∀']]);
  eq('casting step → nothing', effectResultsOf([{ actor: 'A', eff: { effect_id: 'effect_fossilization' }, oc: oc('casting') }], base), []);
  eq('fireball done → nothing (damage only)', effectResultsOf([{ actor: 'A', eff: { effect_id: 'effect_fireball' }, oc: oc('done', { hits: [{ victim: 'X' }] }) }], base), []);
  const lt = (n, R, r) => n > 0 && r >= Math.max(1, R - n);
  const pl = plannedLossResults([{ id: 'X', foes: [{ id: 'A', delay: 'effect_delay_time' }] }, { id: 'Y', foes: [{ id: 'B', petrify: 'effect_petrify' }] }], { roundsPerTurn: 3, round: 2, lostToHolders: lt });
  eq('planned losses: Delay Time on X (last action), Petrify on Y', pl.map(i => [i.effect_id, i.on]), [['effect_delay_time', 'X'], ['effect_petrify', 'Y']]);
  eq('Delay Time not on the first action', plannedLossResults([{ id: 'X', foes: [{ id: 'A', delay: 'effect_delay_time' }] }], { roundsPerTurn: 3, round: 0, lostToHolders: lt }), []);
  // Round 2 (user ruling 2026-11-18): Blizzard hits and natural Mists / Anger / Love / Awe / Fear get toasts.
  const bz = effectResultsOf([{ actor: 'A', eff: { effect_id: 'effect_blizzard', name: 'Blizzard' }, oc: oc('done', { hits: [{ victim: 'X' }, { victim: 'Y' }, { victim: 'B' }] }) }], base);
  eq('Blizzard success over each enemy hit (not the ally B)', bz.map(i => [i.name, i.on, i.ok]), [['Blizzard', 'X', true], ['Blizzard', 'Y', true]]);
  const { naturalResults } = await import('../effect-results.mjs');
  const nat = naturalResults([{ effect_id: 'effect_mists', on: 'A', by: 'X', kind: 'ban' }, { effect_id: 'effect_anger', on: 'B', by: 'X', kind: 'aim' }, { effect_id: 'effect_fear', on: 'C', by: 'Y', kind: 'block' }, { effect_id: 'effect_love', on: 'D', by: 'Y', kind: 'afflict' }, { effect_id: 'effect_mists', on: 'A', by: 'X', kind: 'ban' }], { nameOf: (id) => id.replace('effect_', ''), tag: '2:1' });
  eq('natural toasts (deduped)', nat.map(i => [i.name, i.on, i.why]), [['mists', 'A', 'cannot Attack in contact'], ['anger', 'B', 'may only aim at it'], ['fear', 'C', 'cannot damage anyone'], ['love', 'D', 'afflicted until its tower']]);
}
// Fossilization token retry (user ruling 2026-11-18: "No, the old token stays but you are spending one more round in
// retrying (lock)"): a failed token roll keeps the lock + the bought token; the retry emission buys only the owed one
// and locks nobody again (ruling 2026-11-18 #2: "do retry, not lock").
{
  const { tokenRetryOwed } = await import('../effects.mjs');
  const tiles = { C: { q: 0, r: 0 }, E: { q: 1, r: 0 } };
  const sides = { C: 'a', E: 'b' };
  const W = () => world({ C: M(15, 10, 3, 10), E: M(10, 10, 10, 10) }, tiles, sides);
  const fz = (salt, kept) => resolveEffect(W(), { actor: 'C', effect_id: 'effect_fossilization', elements: ['elem_earth', 'elem_vitality'], salt, target: { kind: 'character', ref: 'E' }, is_instant: false, ...(kept ? { kept } : {}) });
  let first = null;
  for (let i = 0; i < 80 && !first; i++) { const o = fz(`fr${i}`); if (o.status === 'done' && Array.isArray(o.kept) && o.kept[0] != null && o.kept[1] == null) first = o; }
  eq('token fail keeps the cast done', first?.status, 'done');
  eq('… the rest-of-turn lock lands', first?.locks.map(l => [l.on, !!l.restOfTurn]), [['E', true]]);
  eq('… the bought Vitality bonus lands, the shield is owed', [first?.tokens.map(t => t.kind), first?.kept[1]], [['bonus'], null]);
  eq('… tokenRetryOwed → the peer re-emits', tokenRetryOwed('effect_fossilization', first), true);
  let retry = null;
  for (let i = 0; i < 80 && !retry; i++) { const o = fz(`rt${i}`, first?.kept); if (o.status === 'done' && !o.kept) retry = o; }
  eq('retry emission: no new lock ("do retry, not lock")', retry?.locks, []);
  eq('retry emission: only the owed shield is bought', retry?.tokens.map(t => [t.kind, t.elem]), [['shield', 'elem_earth']]);
  eq('retry emission: nothing owed any more', tokenRetryOwed('effect_fossilization', retry), false);
  const away = resolveEffect(world({ C: M(15, 10, 3, 10), E: M(10, 10, 10, 10) }, { C: { q: 0, r: 0 }, E: { q: 5, r: 0 } }, sides), { actor: 'C', effect_id: 'effect_fossilization', elements: ['elem_earth', 'elem_vitality'], salt: 'rt0', target: null, is_instant: false, kept: [4, null] });
  eq('retry with nobody in reach: no fizzle, no lock', [away.status === 'fizzled', away.locks.length], [false, 0]);
  eq('Ice Blast keeps the old all-or-nothing retry', tokenRetryOwed('effect_ice_blast', { status: 'done', kept: [null] }), false);
}

// Potion Brew (user 2026-12-19): "brew at the stat where I don't have a stat token … on all 4 stats try to brew bigger than
// the existing one. If there is an ally around brew to the ally at first priority".
{
  const stats = { C: M(10, 10, 10, 10), E: M(10, 10, 10, 10), F: M(10, 10, 10, 10), A: M(10, 10, 10, 10), B: M(10, 10, 10, 10) };
  const pb = { actor: 'C', effect_id: 'effect_potion_brew', elements: ['elem_vitality'], salt: 'abc', target: null, is_instant: false };
  const on = (w, c = pb) => resolveEffect(w, c).statTokens.map(t => t.on);
  eq('potion brew: no click, an ally in contact → the ally', on(world(stats, tiles, sides)), ['A']);
  eq('potion brew: an enemy clicked → still the ally', on(world(stats, tiles, sides), { ...pb, target: { kind: 'character', ref: 'E' } }), ['A']);
  eq('potion brew: no ally in contact → me', on(world(stats, { ...tiles, A: { q: -3, r: 0 } }, sides)), ['C']);
  const two = { ...tiles, B: { q: 0, r: -1 } }, sides2 = { ...sides, B: 'player' };
  const w2 = world(stats, two, sides2); w2.statTokensOf = (id) => id === 'A' ? [{ id: 't1', stat: 'will', elem: 'elem_harmony', value: 3 }] : [];
  eq('potion brew: two allies → the one with fewer bonus stats', resolveEffect(w2, pb).notes.filter(n => n.startsWith('potion brew:')), ['potion brew: for the ally in contact B (an ally first)']);   // (this salt's roll fails: the recipient shows in the note)
  eq('potion brew: the clicked ally wins', on(w2, { ...pb, target: { kind: 'character', ref: 'A' } }), ['A']);
  eq('potion brew places on its best stat', !!EFFECT_RULES.effect_potion_brew.statBonusBest, true);
  const tok = (stat, value) => ({ id: `${stat}${value}`, stat, elem: Object.keys(ELEM_TO_STAT).find(e => ELEM_TO_STAT[e] === stat), value });
  const brew = (list, v) => placeBestStatToken(list, { id: 'new', stat: 'vitality', elem: 'elem_vitality', value: v, effect_id: 'effect_potion_brew' }, M(10, 10, 10, 10), ELEM_TO_STAT);
  eq('brew: vitality has a token → a stat with none', brew([tok('vitality', 4)], 3).stat, 'world');
  eq('brew: all 4 hold one → it replaces the smallest', [brew([tok('vitality', 4), tok('world', 2), tok('matter', 5), tok('will', 6)], 3)].map(r => [r.stat, r.replaced?.value]), [['world', 2]]);
  eq('brew: all 4 hold a bigger one → dropped', brew([tok('vitality', 4), tok('world', 4), tok('matter', 5), tok('will', 6)], 3).placed, false);
  // Awake (user 2026-12-19): a standing Awake permanent can be spent for an Awake ∀ cast of its card.
  eq('awake: permanent can be spent for its ∀', !!EFFECT_RULES.effect_awake.permConsumeEvery, true);
}
console.log(fails ? `\n${fails} FAILED` : '\nall checks passed');
process.exit(fails ? 1 : 0);
