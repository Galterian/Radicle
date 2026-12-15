#!/usr/bin/env node
// Oracles for the epic items (user 2026-12-06): charges.mjs ep / x — max 10, later charges count half, doubled numbers,
// the 'reach' / 'first' extras. Pure.   node tools/epic-check.mjs
import { createHash } from 'node:crypto';
import * as C from '../charges.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');
let fails = 0;
const eq = (label, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { fails++; console.log(`FAIL ${label}: got ${a}, want ${b}`); } else console.log(`ok   ${label}`); };
const bow = { id: 'chg_bow', kind: 'bow', category: 'weapon', charges: 20 }, kat = { id: 'chg_katana', kind: 'katana', category: 'weapon', charges: 20 };
const ha = { id: 'chg_heavy_armour', kind: 'heavy_armour', category: 'equipment', charges: 20 }, st = { id: 'chg_steal', kind: 'steal', category: 'perk', charges: 20 };

const e1 = C.giveEpic(C.emptyCharges(), bow, 'reach');
eq('an epic item: 10 charges, max 10, ep + extra', e1.s.weapon, { id: 'chg_bow', kind: 'bow', n: 10, max: 10, ep: 1, x: 'reach' });
eq('the snapshot keeps it', C.parseCharges(C.chargesJson(e1)).s.weapon, e1.s.weapon);
eq('a forged max above 10 is cut', C.parseCharges(JSON.stringify({ s: { weapon: { ...e1.s.weapon, max: 40, n: 40 } } })).s.weapon.max, 10);
eq('extras: weapons seeded reach|first, others first', [C.EPIC_EXTRAS.includes(C.epicExtra(bow, 's', sha)), C.epicExtra(ha, 's', sha)], [true, 'first']);
const seen = new Set(Array.from({ length: 20 }, (_, i) => C.epicExtra(bow, `s${i}`, sha)));
eq('both weapon extras over seeds', seen.size, 2);
// half the charges later, up to 10
const spent = C.applyCharges(e1, Array.from({ length: 7 }, () => ({ t: 'spend', cat: 'weapon' }))).st;
eq('spent to 3', spent.s.weapon.n, 3);
eq('the Smith: the same item +10 (half of 20), up to 10', C.buyCharge(spent, bow).s.weapon, { ...e1.s.weapon, n: 10 });
eq('the Smith: another weapon replaces the epic one', C.buyCharge(spent, kat).s.weapon.ep, undefined);
const sp9 = C.applyCharges(e1, [{ t: 'spend', cat: 'weapon' }, { t: 'spend', cat: 'weapon' }, { t: 'spend', cat: 'weapon' }, { t: 'spend', cat: 'weapon' }, { t: 'spend', cat: 'weapon' }, { t: 'spend', cat: 'weapon' }]).st;   // 4 left
const lt = C.lootCharge(sp9, bow, 3);
eq('a chest: 3 → +2 on an epic (half, rounded up)', [lt.result, lt.got, lt.st.s.weapon.n, lt.st.s.weapon.ep], ['stacked', 2, 6, 1]);
eq('a chest of another weapon with fewer charges: kept', C.lootCharge(sp9, kat, 3).result, 'kept');
eq('a give onto an epic: half', C.applyCharges(sp9, [{ t: 'give', cat: 'weapon', id: 'chg_bow', kind: 'bow', n: 5, max: 20 }]).st.s.weapon.n, 4 + 3);
eq('stealLands onto an epic: half', C.stealLands(sp9.s.weapon, 5, 10), 3);
eq('an epic item stolen becomes a plain one (max 20)', C.stealTarget(C.emptyCharges(), 'weapon', e1.s.weapon).max, 20);
// doubled numbers
eq('reach: bow 1, epic bow 2, epic bow + reach 3, epic katana + reach 1', [C.reachBonus('bow'), C.reachBonus({ kind: 'bow', ep: 1 }), C.reachBonus(e1.s.weapon), C.reachBonus({ kind: 'katana', ep: 1, x: 'reach' })], [1, 2, 3, 1]);
eq('katana: plain crit at the 3rd, epic at the 2nd', [C.katanaCrit({ kind: 'katana', hits: 1 }), C.katanaCrit({ kind: 'katana', hits: 2 }), C.katanaCrit({ kind: 'katana', hits: 1, ep: 1 })], [false, true, true]);
eq('steal / sunder 5 → 10, sprint 2 → 3', [C.stealN({ kind: 'steal' }), C.stealN({ kind: 'steal', ep: 1 }), C.sprintSteps({ kind: 'sprint' }), C.sprintSteps({ kind: 'sprint', ep: 1 })], [5, 10, 2, 3]);
const plainHA = C.buyCharge(C.emptyCharges(), ha), epicHA = C.giveEpic(C.emptyCharges(), ha, 'first');
const after1 = (s0) => C.applyCharges(s0, [{ t: 'flag', k: 'ha', v: 7 }]).st;
eq('heavy armour: plain stops 1 a turn, epic 2', [C.defendStop(after1(plainHA), { ranged: false, turn: 7 }), C.defendStop(after1(epicHA), { ranged: false, turn: 7 }), C.defendStop(C.applyCharges(after1(epicHA), [{ t: 'flag', k: 'ha', v: 7 }]).st, { ranged: false, turn: 7 })], [null, 'ha', null]);
eq('heavy armour: a new turn resets the count', C.defendStop(C.applyCharges(after1(epicHA), [{ t: 'flag', k: 'ha', v: 7 }]).st, { ranged: false, turn: 8 }), 'ha');
eq('in one action: a Map of stops', [C.defendStop(epicHA, { turn: 7, used: new Map([['ha', 1]]) }), C.defendStop(epicHA, { turn: 7, used: new Map([['ha', 2]]) }), C.defendStop(plainHA, { turn: 7, used: new Set(['ha']) })], ['ha', null, null]);
eq('old snapshots (no count) still read as one stop', C.defendStop(C.parseCharges(JSON.stringify({ s: plainHA.s, ha: 7 })), { turn: 7 }), null);
// the 'first' extra
const ef = C.giveEpic(C.emptyCharges(), st, 'first');
eq("'first': +1 until used this turn", [C.firstHitBonus(ef, 3), C.firstHitBonus(C.applyCharges(ef, [{ t: 'flag', k: 'fx', v: 3 }]).st, 3), C.firstHitBonus(C.applyCharges(ef, [{ t: 'flag', k: 'fx', v: 3 }]).st, 4)], [1, 0, 1]);
eq("'first' needs charges and an epic", [C.firstHitBonus(C.buyCharge(C.emptyCharges(), st), 3), C.firstHitBonus(C.emptyCharges(), 3)], [0, 0]);
eq('a plain state serialises as before', C.chargesJson(C.buyCharge(C.emptyCharges(), bow)), JSON.stringify({ s: { weapon: { id: 'chg_bow', kind: 'bow', n: 20, max: 20 } }, ha: -1, sh: -1, sp: -1, hn: -1, mt: -1, mn: 0, sd: '' }));
console.log(fails ? `${fails} epic check(s) FAILED` : 'all epic checks passed');
process.exit(fails ? 1 : 0);
