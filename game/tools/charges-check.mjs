#!/usr/bin/env node
// Oracles for the Smith charges (phase E, user 2026-11-29; game/charges.mjs — what peer.mjs simulate runs).
//   node tools/charges-check.mjs   → "all charge checks passed (N)" / exit 1
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../charges.mjs';
import { CHARGE_KINDS as GM_KINDS, CHARGE_CATEGORIES as GM_CATS } from '../gamemodels.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const eq = (label, got, want) => { n++; const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { fails++; console.log(`FAIL ${label}: got ${g}, want ${w}`); } };
const with1 = (cat, kind, extra = {}) => { const st = C.emptyCharges(); st.s[cat] = { id: `chg_${kind}`, kind, n: 20, max: 20, ...extra }; return st; };
const ctx = (o = {}) => ({ turn: 5, action: 15, near: false, chased: false, ...o });
const apply = (st, recs) => C.applyCharges(st, recs, { turn: 5, action: 15 }).st;

// ---- the model: lists equal to the GameModels engine's, 17 items in the catalog with a picture ----
eq('kinds = GameModels CHARGE_KINDS', C.CHARGE_KINDS, GM_KINDS);
eq('categories = GameModels', C.CHARGE_CATEGORIES, GM_CATS);
eq('spend slots A/B/M/P', [C.spendSlotOf('A'), C.spendSlotOf('B'), C.spendSlotOf('M'), C.spendSlotOf('P'), C.spendSlotOf('EP'), C.spendSlotOf('EM')], ['weapon', 'equipment', 'special', 'perk', null, null]);
const catFile = path.resolve(HERE, '..', '..', 'assets', 'gamemodels', 'catalog.json');
if (fs.existsSync(catFile)) {
  const cat = JSON.parse(fs.readFileSync(catFile, 'utf8')).charges || {};
  eq('catalog: 17 charge items', Object.keys(cat).length, 17);
  eq('catalog: every kind once', Object.values(cat).map(c => c.kind).sort(), Object.keys(C.CHARGE_KINDS).sort());
  eq('catalog: Spears half charged, the rest 20', Object.values(cat).filter(c => c.charges !== 20).map(c => [c.kind, c.charges]), [['spears', 10]]);
  eq('catalog: a picture for each', Object.values(cat).every(c => /\.png$/.test(c.resources?.sprites?.info?.path || '')), true);
}

// ---- state: parse / json / buy / spend / temporary ----
let st = C.buyCharge(C.emptyCharges(), { id: 'chg_bow', kind: 'bow', category: 'weapon', charges: 20 });
eq('buy: 20 charges in the weapon slot', st.s.weapon, { id: 'chg_bow', kind: 'bow', n: 20, max: 20 });
eq('json round trip', C.parseCharges(C.chargesJson(st)).s, st.s);
eq('nothing charged → no snapshot string', C.chargesJson(C.emptyCharges()), '');
st = apply(st, [{ t: 'spend', cat: 'weapon' }]);
eq('an Attack spends 1 weapon charge', st.s.weapon.n, 19);
st = C.buyCharge(st, { id: 'chg_bow', kind: 'bow', category: 'weapon', charges: 20 });
eq('revisit: back to 20', st.s.weapon.n, 20);
st = C.buyCharge(st, { id: 'chg_katana', kind: 'katana', category: 'weapon', charges: 20 });
eq('another weapon replaces the bow', st.s.weapon.kind, 'katana');
eq('a category mismatch is refused', C.buyCharge(C.emptyCharges(), { id: 'x', kind: 'bow', category: 'perk', charges: 20 }).s, {});
let one = with1('perk', 'steal', { n: 1 });
eq('the last charge spent: the item is gone', apply(one, [{ t: 'spend', cat: 'perk' }]).s, {});
eq('usedItem: the declared card of the slot', C.usedItem(with1('special', 'sprint'), 'M')?.kind, 'sprint');
eq('usedItem: Empty Move spends nothing', C.usedItem(with1('special', 'sprint'), 'EM'), null);

// ---- 1a Bow ----
eq('1a bow: +1 range', C.reachBonus('bow'), 1);
eq('1a bow: no Attack with an enemy adjacent', !!C.chargeBan(with1('weapon', 'bow'), 'A', ctx({ near: true })), true);
eq('1a bow: Attack fine at range', C.chargeBan(with1('weapon', 'bow'), 'A', ctx()), null);
// ---- 1b Great Axe ----
eq('1b great axe: every unit next to me, any side', C.axeTargets({ id: 'me', q: 0, r: 0 }, [{ id: 'foe', q: 1, r: 0, life: 2 }, { id: 'ally', q: 0, r: 1, life: 1 }, { id: 'far', q: 2, r: 0, life: 3 }, { id: 'dead', q: -1, r: 0, life: 0 }]), ['ally', 'foe']);
// ---- 1c Spears ----
eq('1c spears: +1 range (1 and 2)', C.reachBonus('spears'), 1);
let sp = apply(with1('weapon', 'spears', { n: 1, max: 10 }), [{ t: 'spend', cat: 'weapon' }]);
eq('1c spears: after the 10th Attack they are broken', sp.s.weapon, { id: 'chg_spears', kind: 'spears', n: 0, max: 10, broken: 1 });
eq('1c spears: spent → plain Attacks (2026-12-23, no ban)', C.chargeBan(sp, 'A', ctx()), null);
eq('1c spears: broken survives the snapshot', C.parseCharges(C.chargesJson(sp)).s.weapon.broken, 1);
eq('1c spears: the blacksmith mends them', C.buyCharge(sp, { id: 'chg_spears', kind: 'spears', category: 'weapon', charges: 10 }).s.weapon, { id: 'chg_spears', kind: 'spears', n: 10, max: 10 });
// ---- 1d Hammer ----
let hm = apply(with1('weapon', 'hammer'), [{ t: 'spend', cat: 'weapon' }, { t: 'hn', v: 16 }]);
eq('1d hammer: next action must be empty', [C.chargeBan(hm, 'A', ctx({ action: 16 })) !== null, C.chargeBan(hm, 'M', ctx({ action: 16 })) !== null, C.chargeBan(hm, 'EP', ctx({ action: 16 })), C.chargeBan(hm, 'EM', ctx({ action: 16 }))], [true, true, null, null]);
eq('1d hammer: free again the action after', C.chargeBan(hm, 'A', ctx({ action: 17 })), null);
// ---- 1e Katana ----
let kt = with1('weapon', 'katana');
eq('1e katana: 1st/2nd hit no crit', [C.katanaCrit(kt.s.weapon), C.katanaCrit(apply(kt, [{ t: 'hit', cat: 'weapon' }]).s.weapon)], [false, false]);
kt = apply(kt, [{ t: 'hit', cat: 'weapon' }, { t: 'hit', cat: 'weapon' }]);
eq('1e katana: the 3rd successful Attack is a critical', C.katanaCrit(kt.s.weapon), true);
eq('1e katana: the count starts over after it', C.katanaCrit(apply(kt, [{ t: 'crit', cat: 'weapon' }]).s.weapon), false);
let kb = apply(with1('weapon', 'katana'), [{ t: 'blocked', cat: 'weapon' }, { t: 'blocked', cat: 'weapon' }]);
eq('1e katana: 2 blocks — still whole', kb.s.weapon.broken, undefined);
kb = apply(kb, [{ t: 'blocked', cat: 'weapon' }]);
eq('1e katana: the 3rd successful block breaks it (plain Attacks after, 2026-12-23)', [kb.s.weapon.n, kb.s.weapon.broken, C.chargeBan(kb, 'A', ctx())], [0, 1, null]);
// ---- 2026-12-23: a spent epic item stays as a husk; only epic charges or a Smith fill it ----
{
  const ep = C.giveEpic(C.emptyCharges(), { id: 'chg_bow', kind: 'bow', category: 'weapon', charges: 20 });
  let e1 = ep; for (let i = 0; i < 10; i++) e1 = apply(e1, [{ t: 'spend', cat: 'weapon' }]);
  // 2026-12-23 (user): a spent epic vanishes like any other item (the peer remembers it; a Smith charges it back)
  eq('epic: spent → gone', e1.s.weapon ?? null, null);
  eq('epic gone: plain Attacks', C.chargeBan(e1, 'A', ctx()), null);
  eq('epic gone: found charges fill the slot', C.lootCharge(e1, { id: 'chg_bow', kind: 'bow', category: 'weapon', charges: 20 }, 3).result, 'new');
  eq('epic gone: an epic grant fills it', C.giveEpic(e1, { id: 'chg_bow', kind: 'bow', category: 'weapon', charges: 20 }).s.weapon.n, C.EPIC_MAX);
}
// ---- legendary (2026-12-23: the Smith / a quest giver at 90 %): LEGEND_MAX charges, a weapon has both extras ----
{
  const lg = C.giveEpic(C.emptyCharges(), { id: 'chg_bow', kind: 'bow', category: 'weapon', charges: 20 }, 'first', true);
  eq('legendary: charges', [lg.s.weapon.n, lg.s.weapon.max, lg.s.weapon.lg, lg.s.weapon.ep], [C.LEGEND_MAX, C.LEGEND_MAX, 1, 1]);
  eq('legendary: survives the snapshot', C.parseCharges(C.chargesJson(lg)).s.weapon, lg.s.weapon);
  eq('legendary bow: reach 2 + the reach extra', C.reachBonus(lg.s.weapon), 3);
  eq('legendary: the first-hit extra too', C.firstHitBonus(lg, 4), 1);
  const ep = C.giveEpic(C.emptyCharges(), { id: 'chg_bow', kind: 'bow', category: 'weapon', charges: 20 }, 'first');
  eq('epic bow (first): no reach extra', C.reachBonus(ep.s.weapon), 2);
  eq('epic: still EPIC_MAX after a parse', C.parseCharges(C.chargesJson(ep)).s.weapon.max, C.EPIC_MAX);
}
// ---- 2a Shield ----
const sh = with1('equipment', 'shield');
eq('2a shield: the first ranged hit of the turn', C.defendStop(sh, { ranged: true, turn: 5 }), 'sh');
eq('2a shield: not a melee hit', C.defendStop(sh, { ranged: false, turn: 5 }), null);
eq('2a shield: once a turn', C.defendStop(apply(sh, [{ t: 'flag', k: 'sh', v: 5 }]), { ranged: true, turn: 5 }), null);
eq('2a shield: next turn again', C.defendStop(apply(sh, [{ t: 'flag', k: 'sh', v: 5 }]), { ranged: true, turn: 6 }), 'sh');
eq('2a shield: delayed cast recorded once', apply(sh, [{ t: 'sd', v: 'effect_fireball:c1' }]).sd, 'effect_fireball:c1');
// ---- 2b Heavy armour ----
const ha = with1('equipment', 'heavy_armour');
eq('2b heavy armour: the first combat hit of the turn, any kind', [C.defendStop(ha, { ranged: false, turn: 5 }), C.defendStop(ha, { ranged: true, turn: 5 })], ['ha', 'ha']);
eq('2b heavy armour: only the first in the action', C.defendStop(ha, { ranged: false, turn: 5, used: new Set(['ha']) }), null);
eq('2b heavy armour: once a turn', C.defendStop(apply(ha, [{ t: 'flag', k: 'ha', v: 5 }]), { ranged: false, turn: 5 }), null);
let hm2 = apply(ha, [{ t: 'move' }, { t: 'move' }]);
eq('2b heavy armour: 2 Moves a turn out of combat', [C.chargeBan(apply(ha, [{ t: 'move' }]), 'M', ctx()), !!C.chargeBan(hm2, 'M', ctx()), !!C.chargeBan(hm2, 'EM', ctx())], [null, true, true]);
eq('2b heavy armour: 1 while an enemy is near', !!C.chargeBan(apply(ha, [{ t: 'move' }]), 'M', ctx({ near: true })), true);
eq('2b heavy armour: the count is per turn', C.chargeBan(hm2, 'M', ctx({ turn: 6 })), null);
// ---- 2c Parry ----
eq('2c parry: missing health — the damage heals', C.parryHeal(2, 1), 1);
eq('2c parry: never above full life', C.parryHeal(1, 3), 1);
eq('2c parry: at full life it is plain damage', C.parryHeal(0, 2), 0);
// ---- 2d Disarm ----
eq('2d disarm: the attacker\'s weapon breaks back to the regular one', apply(with1('weapon', 'katana'), [{ t: 'break', cat: 'weapon' }]).s, {});
// ---- 2e Sunder / 4b Steal ----
const thief = C.emptyCharges(), victim = with1('weapon', 'bow', { n: 12 });
eq('2e sunder: 5 of the attacker\'s weapon charges leave it', apply(victim, [{ t: 'take', cat: 'weapon', n: C.STEAL_N }]).s.weapon.n, 7);
// ruling 2026-11-30: the charges taken become the thief's OWN item's charges of that category; an empty slot gets the victim's item
eq('2e/4b: an empty slot gets the victim item', C.stealTarget(thief, 'weapon', victim.s.weapon), { id: 'chg_bow', kind: 'bow', max: 20, own: false });
eq('2e/4b: they become my own item (steal Hammer → my Katana)', C.stealTarget(with1('weapon', 'katana', { n: 7 }), 'weapon', with1('weapon', 'hammer').s.weapon), { id: 'chg_katana', kind: 'katana', max: 20, own: true });
eq('2e/4b: a broken item of mine counts as an empty slot', C.stealTarget(with1('weapon', 'katana', { n: 0, broken: 1 }), 'weapon', victim.s.weapon).id, 'chg_bow');
eq('2e/4b: my Spears cap at 10 — the excess is lost', C.stealLands({ n: 8 }, 5, 10), 2);
eq('2e/4b: all 5 land below the cap', C.stealLands({ n: 7 }, 5, 20), 5);
eq('2e/4b: an empty slot takes them all', C.stealLands(null, 5, 20), 5);
eq('2e/4b: my Katana +5 (transformed)', apply(with1('weapon', 'katana', { n: 7 }), [{ t: 'give', cat: 'weapon', id: 'chg_katana', kind: 'katana', n: 5, max: 20 }]).s.weapon.n, 12);
eq('2e sunder: the gain fills an empty slot', apply(thief, [{ t: 'give', cat: 'weapon', id: 'chg_bow', kind: 'bow', n: 5, max: 20 }]).s.weapon, { id: 'chg_bow', kind: 'bow', n: 5, max: 20 });
eq('2e sunder: capped at the item\'s 20', apply(with1('weapon', 'bow', { n: 18 }), [{ t: 'give', cat: 'weapon', id: 'chg_bow', kind: 'bow', n: 5, max: 20 }]).s.weapon.n, 20);
eq('2e sunder: a different item in the slot keeps it', apply(with1('weapon', 'katana'), [{ t: 'give', cat: 'weapon', id: 'chg_bow', kind: 'bow', n: 5, max: 20 }]).s.weapon.kind, 'katana');
eq('2e/4b steal: fewer than 5 left — what is there', apply(with1('weapon', 'bow', { n: 3 }), [{ t: 'take', cat: 'weapon', n: 5 }]).s, {});
const shaT = (x) => createHash('sha256').update(x, 'utf8').digest('hex');
const four = with1('weapon', 'bow', { n: 4 }); four.s.equipment = { id: 'chg_shield', kind: 'shield', n: 2, max: 20 }; four.s.special = { id: 'chg_sprint', kind: 'sprint', n: 9, max: 20 }; four.s.perk = { id: 'chg_steal', kind: 'steal', n: 1, max: 20 };
const picks = new Set(); for (let k = 0; k < 60; k++) picks.add(C.stealSlot(four, shaT, `salt${k}`));
eq('4b steal: a random charged category — all four come up over 60 salts', [...picks].sort(), ['equipment', 'perk', 'special', 'weapon']);
eq('4b steal: the same salt picks the same (every peer)', C.stealSlot(four, shaT, 'abc'), C.stealSlot(four, shaT, 'abc'));
const one1 = with1('weapon', 'bow', { n: 0, broken: 1 }); one1.s.perk = { id: 'chg_steal', kind: 'steal', n: 3, max: 20 };
eq('4b steal: only charged slots (a broken one is not)', [0, 1, 2, 3, 4, 5].map(k => C.stealSlot(one1, shaT, `s${k}`)).every(c => c === 'perk'), true);
eq('4b steal: nothing charged — nothing to take', C.stealSlot(C.emptyCharges(), shaT, 'x'), null);
// ---- 3a Move behind ----
eq('3a move behind: the hex behind the enemy', C.behindHex({ q: 0, r: 0 }, { q: 1, r: 0 }), { q: 2, r: 0 });
eq('3a move behind: from 2 away too', C.behindHex({ q: 0, r: 0 }, { q: 2, r: -1 }), { q: 3, r: -2 });
eq('3a move behind: no Empty Move with an enemy near', [!!C.chargeBan(with1('special', 'move_behind'), 'EM', ctx({ near: true })), C.chargeBan(with1('special', 'move_behind'), 'EM', ctx())], [true, null]);
// ---- 3b Sprint ----
let spr = apply(with1('special', 'sprint'), [{ t: 'spend', cat: 'special' }, { t: 'flag', k: 'sp', v: 5 }]);
eq('3b sprint: no Attack or Block that turn', [!!C.chargeBan(spr, 'A', ctx()), !!C.chargeBan(spr, 'B', ctx()), C.chargeBan(spr, 'P', ctx()), C.chargeBan(spr, 'A', ctx({ turn: 6 }))], [true, true, null, null]);
// ---- 3c Squeeze ----
eq('3c squeeze: over the unit to the hex beyond', C.hopHex({ q: 0, r: 0 }, { q: 0, r: 1 }), { q: 0, r: 2 });
eq('3c squeeze: only over a neighbour', C.hopHex({ q: 0, r: 0 }, { q: 0, r: 2 }), null);
// ---- 3d Hide in shadows ----
const mon = { q: 0, r: 0 }, face = { dq: 1, dr: 0 };
eq('3d hide: seen on the faced hex and its two neighbours by the monster', [C.inFrontOf(mon, face, { q: 1, r: 0 }), C.inFrontOf(mon, face, { q: 1, r: -1 }), C.inFrontOf(mon, face, { q: 0, r: 1 })], [true, true, true]);
eq('3d hide: unseen behind / beside it, or with no facing', [C.inFrontOf(mon, face, { q: -1, r: 0 }), C.inFrontOf(mon, face, { q: -1, r: 1 }), C.inFrontOf(mon, null, { q: 1, r: 0 })], [false, false, false]);
const hd2 = apply(with1('special', 'hide'), [{ t: 'move' }, { t: 'move' }]);
eq('3d hide: 2 Moves a turn while chased / an enemy near', [!!C.chargeBan(hd2, 'M', ctx({ chased: true })), C.chargeBan(hd2, 'M', ctx())], [true, null]);
// ---- 3e Charge ----
eq('3e charge: the enemy is pushed straight back', C.pushHex({ q: 0, r: 0 }, { q: 1, r: -1 }), { q: 2, r: -2 });
eq('3e charge: only in contact', C.pushHex({ q: 0, r: 0 }, { q: 2, r: 0 }), null);
eq('3e charge: no Empty Move while chased', !!C.chargeBan(with1('special', 'charge'), 'EM', ctx({ chased: true })), true);
// ---- 4a Martial arts ----
eq('4a martial arts: no Empty action with an enemy near or chasing', [!!C.chargeBan(with1('perk', 'martial_arts'), 'EP', ctx({ near: true })), !!C.chargeBan(with1('perk', 'martial_arts'), 'EM', ctx({ chased: true })), C.chargeBan(with1('perk', 'martial_arts'), 'P', ctx({ near: true })), C.chargeBan(with1('perk', 'martial_arts'), 'EP', ctx())], [true, true, null, null]);
// ---- chasing ----
const dist = C.hexDist;
eq('chasing: moved toward me last action, within 3', C.isChasing({ q: 5, r: 0, a: 14 }, { q: 3, r: 0 }, { q: 0, r: 0 }, 15, dist), true);
eq('chasing: not when it moved away', C.isChasing({ q: 2, r: 0, a: 14 }, { q: 3, r: 0 }, { q: 0, r: 0 }, 15, dist), false);
eq('chasing: not when it moved earlier', C.isChasing({ q: 5, r: 0, a: 13 }, { q: 3, r: 0 }, { q: 0, r: 0 }, 15, dist), false);
eq('chasing: not beyond 3', C.isChasing({ q: 6, r: 0, a: 14 }, { q: 4, r: 0 }, { q: 0, r: 0 }, 15, dist), false);
eq('mv_from parse', C.parseMoveFrom('-3,4,77'), { q: -3, r: 4, a: 77 });

// ---- planning (2026-11-30): bannedCodes is chargeBan over every code; legalPick the fallback ----
{
  const ma = with1('perk', 'martial_arts');
  for (const st of [with1('weapon', 'bow'), ma, with1('equipment', 'heavy_armour'), with1('special', 'charge'), C.emptyCharges()]) for (const cx of [ctx(), ctx({ near: true }), ctx({ chased: true })]) {
    const b = C.bannedCodes(st, cx);
    eq(`plan: bannedCodes = chargeBan for every code (${Object.keys(st.s).join(',') || 'none'}, near ${!!cx.near}, chased ${!!cx.chased})`, C.PLAN_CODES.map(c => b[c] || null), C.PLAN_CODES.map(c => C.chargeBan(st, c, cx)));
  }
  const bMA = C.bannedCodes(ma, ctx({ near: true }));
  eq('plan: Martial arts near an enemy bans both Empty actions only', Object.keys(bMA).sort(), ['EM', 'EP']);
  eq('plan: a banned EP becomes the Posture card', C.legalPick('EP', ['A', 'P', 'EM', 'EP'], bMA), 'P');
  eq('plan: no Posture card → Block', C.legalPick('EP', ['B', 'M', 'EM', 'EP'], bMA), 'B');
  eq('plan: a banned EM becomes the Move card', C.legalPick('EM', ['M', 'EM', 'EP'], bMA), 'M');
  eq('plan: an allowed pick stays', C.legalPick('A', ['A', 'EP'], bMA), 'A');
  const bHm = C.bannedCodes(hm, ctx({ action: 16 }));
  eq('plan: Hammer next action — an Attack becomes an Empty action', C.legalPick('A', ['A', 'B', 'P', 'M', 'EM', 'EP'], bHm), 'EP');
  const both = { ...bHm, EP: 'x', EM: 'y' };
  eq('plan: every option banned → the wanted one (least bad: lost anyway)', C.legalPick('A', ['A', 'EP', 'EM'], both), 'A');
  eq('plan: no charges → nothing banned', C.bannedCodes(C.emptyCharges(), ctx({ near: true })), {});
}
// ---- user rulings 2026-11-30: Hammer wins over Martial arts (resolver); bots play it safe within 3 hexes (planning) ----
{
  const hmMa = apply(with1('weapon', 'hammer'), [{ t: 'spend', cat: 'weapon' }, { t: 'hn', v: 16 }]);
  hmMa.s.perk = { id: 'chg_martial_arts', kind: 'martial_arts', n: 20, max: 20 };
  const nearA16 = ctx({ action: 16, near: true, chased: true });
  eq('rule: Hammer + Martial arts, the action after the blow, enemy near: EM / EP allowed', [C.chargeBan(hmMa, 'EP', nearA16), C.chargeBan(hmMa, 'EM', nearA16)], [null, null]);
  eq('rule: ... and A / B / M / P still banned by the Hammer', ['A', 'B', 'M', 'P'].map(c => /^Hammer/.test(C.chargeBan(hmMa, c, nearA16) || '')), [true, true, true, true]);
  eq('rule: Martial arts locks again the action after', !!C.chargeBan(hmMa, 'EP', ctx({ action: 17, near: true })), true);
  eq('rule: so the planner always has a legal action after a Hammer blow', C.legalPick('A', ['A', 'B', 'EP'], C.bannedCodes(hmMa, nearA16)), 'EP');
  const ma = with1('perk', 'martial_arts'), chg = with1('special', 'charge'), ha = with1('equipment', 'heavy_armour'), bow = with1('weapon', 'bow');
  const close = ctx({ close: true }), far = ctx();
  eq('risk: Martial arts, enemy within 3 → EP / EM risky', Object.keys(C.riskyCodes(ma, close)).sort(), ['EM', 'EP']);
  eq('risk: Charge, enemy within 3 → EM risky', Object.keys(C.riskyCodes(chg, close)), ['EM']);
  eq('risk: Heavy armour after 1 Move, enemy within 3 → M / EM risky', Object.keys(C.riskyCodes(apply(ha, [{ t: 'move' }]), close)).sort(), ['EM', 'M']);
  eq('risk: Heavy armour, no Move yet → nothing risky', C.riskyCodes(ha, close), {});
  eq('risk: a bow keeps shooting from range', C.riskyCodes(bow, close), {});
  eq('risk: no enemy within 3 → the real bans', [C.riskyCodes(ma, far), C.riskyCodes(chg, far)], [{}, {}]);
  eq('risk: always covers the real bans', Object.keys(C.riskyCodes(bow, ctx({ near: true, close: true }))), ['A']);
  eq('risk: the reason says why', /may close in/.test(C.riskyCodes(ma, close).EP), true);
  eq('risk: Hammer + Martial arts after the blow, enemy close → EM / EP still safe', Object.keys(C.riskyCodes(hmMa, ctx({ action: 16, close: true }))).sort(), ['A', 'B', 'M', 'P']);
  const rMa = C.riskyCodes(ma, close), bMa = C.bannedCodes(ma, close);
  eq('safePick: a risky EP becomes the Posture card', C.safePick('EP', ['P', 'EM', 'EP'], rMa, bMa), 'P');
  eq('safePick: nothing safe in hand → keep the risky-but-legal EP', C.safePick('EP', ['EM', 'EP'], rMa, bMa), 'EP');
  const bMaNear = C.bannedCodes(ma, ctx({ near: true, close: true }));
  eq('safePick: really banned and nothing safe → the wanted one', C.safePick('EP', ['EM', 'EP'], C.riskyCodes(ma, ctx({ near: true, close: true })), bMaNear), 'EP');
  eq('safePick: no risk → unchanged', C.safePick('EM', ['M', 'EM'], {}, {}), 'EM');
}
// ---- user spec 2026-12-01: Martial arts Posture needs 2 other action cards; a dead end is a forced pass; Smith stock; monster loadouts ----
{
  const ma = with1('perk', 'martial_arts');
  const P = (held, o = {}) => C.chargeBan(ma, 'P', ctx({ held, ...o }));
  eq('MA posture: 1 other action card → disabled', /2 other action cards/.test(P(['A', 'P']) || ''), true);
  eq('MA posture: 2 other action cards → allowed', P(['A', 'B', 'P']), null);
  eq('MA posture: a 2nd Posture counts as another card', P(['P', 'P', 'M']), null);
  eq('MA posture: the resolver (no ctx.held — the hand is never revealed) does not judge it', P(null), null);
  eq('MA posture: other perks are not touched', C.chargeBan(with1('perk', 'parry'), 'P', ctx({ held: ['P'] })), null);
  eq('MA posture: Attack untouched', C.chargeBan(ma, 'A', ctx({ held: ['A'] })), null);
  eq('MA posture: a used-up Martial arts (0 charges) does not disable it', C.chargeBan(with1('perk', 'martial_arts', { n: 0 }), 'P', ctx({ held: ['P'] })), null);
  eq('MA posture: bannedCodes / the hand UI see it', Object.keys(C.bannedCodes(ma, ctx({ held: ['P', 'A'] }))), ['P']);
  const near = (held) => ctx({ near: true, held });
  eq('pass: MA, enemy near, only a Posture (disabled) → forced pass', C.forcedPass(ma, 'EP', near(['P'])), true);
  eq('pass: MA, enemy near, an empty hand → forced pass', C.forcedPass(ma, 'EM', near([])), true);
  eq('pass: an Attack card left → no pass (the action is lost: a legal card was there)', C.forcedPass(ma, 'EP', near(['A'])), false);
  eq('pass: the played code allowed → no pass', C.forcedPass(ma, 'EP', ctx({ held: [] })), false);
  eq('pass: no hand info (the resolver) → never a pass by itself — only a declared one', C.forcedPass(ma, 'EP', ctx({ near: true })), false);
  const mc = with1('perk', 'martial_arts'); mc.s.special = { id: 'chg_charge', kind: 'charge', n: 20, max: 20 };
  eq('pass: Charge + MA, chased, only Moves in hand but heavy-armour-free → the Move is legal, no pass', C.forcedPass(mc, 'EM', ctx({ chased: true, held: ['M'] })), false);
  const hmMa = apply(with1('weapon', 'hammer'), [{ t: 'spend', cat: 'weapon' }, { t: 'hn', v: 16 }]); hmMa.s.perk = { id: 'chg_martial_arts', kind: 'martial_arts', n: 20, max: 20 };
  eq('pass: after a Hammer blow the Empty actions stay legal → no pass', C.forcedPass(hmMa, 'A', ctx({ action: 16, near: true, held: ['A'] })), false);
  eq('declared pass: EM + pass → always legal', C.declaredPass('EM', 1, null), true);
  eq('declared pass: only an Empty Move', [C.declaredPass('EP', 1, null), C.declaredPass('M', 1, null)], [false, false]);
  eq('declared pass: no flag → an ordinary Empty Move (bans apply)', C.declaredPass('EM', undefined, null), false);
  eq('declared pass: never a trance', C.declaredPass('EM', 1, ['A', 'M']), false);
  eq('declared pass: shared-state bans stay for an undeclared Empty Move', !!C.chargeBan(ma, 'EM', ctx({ near: true })), true);
  const sha = (x) => createHash('sha256').update(x).digest('hex');
  const catF = path.resolve(HERE, '..', '..', 'assets', 'gamemodels', 'catalog.json');
  const defs = fs.existsSync(catF) ? JSON.parse(fs.readFileSync(catF, 'utf8')).charges || {} : {};
  const ids = Object.keys(defs);
  if (ids.length) {
    const st1 = C.smithStock(ids, defs, '0x0:smith:vil_0_0', sha), st1b = C.smithStock([...ids].reverse(), defs, '0x0:smith:vil_0_0', sha);
    eq('smith: 4 different items', [st1.length, new Set(st1).size], [4, 4]);
    eq('smith: seeded (same seed + village → same stock, any input order)', st1b, st1);
    const many = Array.from({ length: 40 }, (_, i) => C.smithStock(ids, defs, `0x0:smith:vil_${i}_0`, sha));
    eq('smith: villages differ', new Set(many.map(x => x.join(','))).size > 20, true);
    eq('smith: every stock 4 known items, listed by category', many.every(x => x.length === 4 && x.every(id => defs[id]) && x.every((id, i) => i === 0 || C.CHARGE_CATEGORIES.indexOf(defs[x[i - 1]].category) <= C.CHARGE_CATEGORIES.indexOf(defs[id].category))), true);
    eq('smith: a category may repeat', many.some(x => new Set(x.map(id => defs[id].category)).size < 4), true);
    eq('smith: an NPC list smaller than 4 → all of it', C.smithStock(ids.slice(0, 3), defs, 's', sha).length, 3);
    const den = Array.from({ length: 60 }, (_, i) => C.monsterLoadout(ids, defs, `0x0:monster:den_${i}_0_0`, sha, C.MONSTER_DEN_ITEMS));
    eq('monster: den guardian 2 items of different categories', den.every(x => x.length === 2 && defs[x[0]].category !== defs[x[1]].category), true);
    eq('monster: map guard 1 item', C.monsterLoadout(ids, defs, '0x0:monster:lurker_3_4', sha, C.MONSTER_WILD_ITEMS).length, 1);
    eq('monster: seeded by label', C.monsterLoadout(ids, defs, '0x0:monster:foe-1', sha, 2), C.monsterLoadout([...ids].reverse(), defs, '0x0:monster:foe-1', sha, 2));
    eq('monster: the loadouts vary (≥ 12 items seen over 60 dens)', new Set(den.flat()).size >= 12, true);
    eq('monster: full charges', C.buyCharge(C.emptyCharges(), { id: den[0][0], ...defs[den[0][0]] }).s[defs[den[0][0]].category].n, defs[den[0][0]].charges);
  }
}
console.log(fails ? `${fails} of ${n} charge checks FAILED` : `all charge checks passed (${n})`);
process.exit(fails ? 1 : 0);
