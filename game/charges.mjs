// Smith charges (user spec 2026-11-29, memory project_smith_charges): a Smith charges one item per category with 20
// temporary charges (Spears 10) for 1 skill card. Pure and deterministic — the resolver (peer.mjs simulate) reads every
// unit's state from its snapshot string `charges_json`, the owner applies the outcome records after the action.
// Never saved in the profile; gone when spent, on death or on leaving the dimension (a new process starts empty).
//
// Spending: an Attack spends 1 weapon charge, a Block 1 equipment, a Move 1 special, a Posture 1 perk; Empty Move /
// Empty Posture spend nothing. The card the player put down counts (r.declared), not a class stance.
// Passive items (Shield, Heavy armour, Hide in shadows) work while the item holds charges; every drawback holds while
// the item holds charges. Out of charges (user 2026-12-23: "switch to normal actions until I find charges of the same
// level … or the smith recharges"): the action is a plain one — a spent Spears / Katana (broken) no longer bars the
// Attack, and a spent epic / legendary item vanishes like any other (user 2026-12-23) — the hero's peer remembers it, and
// a Smith can charge it back (peer.mjs epicMemory) until a higher level replaces it.
//
// State: { s: { weapon|equipment|special|perk: { id, kind, n, max, hits?, blk?, broken? } }, ha, sh, sp, hn, mt, mn, sd }
//   ha / sh: the turn Heavy armour / Shield last stopped a hit; sp: the turn I sprinted (no Attack / Block that turn);
//   hn: the action at which a Hammer blow obliges an Empty action; mt / mn: the turn and count of my Moves / Empty Moves;
//   sd: the cast a Shield already delayed by one action (`<effect_id>:<card_id>`).

export const CHARGE_CATEGORIES = ['weapon', 'equipment', 'special', 'perk'];
export const CHARGE_SLOT_OF = { A: 'weapon', B: 'equipment', M: 'special', P: 'perk' };
export const CHARGE_KINDS = {
  bow: 'weapon', great_axe: 'weapon', spears: 'weapon', hammer: 'weapon', katana: 'weapon',
  shield: 'equipment', heavy_armour: 'equipment', parry: 'equipment', disarm: 'equipment', sunder: 'equipment',
  move_behind: 'special', sprint: 'special', squeeze: 'special', hide: 'special', charge: 'special',
  martial_arts: 'perk', steal: 'perk',
};
export const CHARGE_MAX = 20;
export const STEAL_N = 5;            // Sunder block and the Steal perk take 5 charges (ruling 2026-11-29)
export const KATANA_CRIT_AT = 3;     // the 3rd successful Attack deals 2
export const KATANA_BREAK_AT = 3;    // 3 successful enemy blocks break it
export const CHASE_RANGE = 3;        // "chasing" = moved toward you in the last action, within 3
// Epic items (user 2026-12-06, an epic quest's reward): `ep: 1` on the item, `x` its extra. At most EPIC_MAX charges, and
// every charge it gets later (a chest, the Smith, a Steal / Sunder) counts half (rounded up). Its number is doubled —
// Bow / Spears +2 range, Katana a critical every 2nd hit, Steal / Sunder 10, Sprint 3 hexes, Heavy armour / Shield stop
// the first 2 hits a turn; the on/off items keep their rule. The extra: 'reach' (+1 range on the Attack, weapons only)
// or 'first' (+1 on the unit's first combat hit that deals damage each turn, while the item holds charges).
export const EPIC_MAX = 10;
// Legendary items (user 2026-12-23: the Smith / a quest giver at 90 %): an epic item (`ep: 1`) with `lg: 1` — LEGEND_MAX
// (10, as an epic) charges, and a weapon has both extras (+1 reach and +1 on the first hit each turn).
export const LEGEND_MAX = 10;   // user 2026-12-23: "10 charges per legendary and epic ones"
export const EPIC_EXTRAS = ['reach', 'first'];
export const epicHalf = (n) => Math.ceil(Math.max(0, Number(n) || 0) / 2);
export const stealN = (it) => (it?.ep ? 2 * STEAL_N : STEAL_N);
export const sprintSteps = (it) => (it?.ep ? 3 : 2);
export const stopsPerTurn = (it) => (it?.ep ? 2 : 1);

const int = (x, d = 0) => (Number.isInteger(x) ? x : d);
export function emptyCharges() { return { s: {}, ha: -1, sh: -1, sp: -1, hn: -1, mt: -1, mn: 0, sd: '', fx: -1, hac: 0, shc: 0 }; }
export function parseCharges(str) {
  let o = null;
  if (str && typeof str === 'object') o = str;
  else { try { o = JSON.parse(str || 'null'); } catch { o = null; } }
  const st = emptyCharges();
  if (!o || typeof o !== 'object') return st;
  for (const cat of CHARGE_CATEGORIES) {
    const it = o.s?.[cat];
    if (!it || typeof it !== 'object' || CHARGE_KINDS[it.kind] !== cat) continue;
    st.s[cat] = { id: String(it.id || ''), kind: it.kind, n: Math.max(0, int(it.n)), max: Math.max(1, int(it.max, CHARGE_MAX)), ...(it.hits ? { hits: int(it.hits) } : {}), ...(it.blk ? { blk: int(it.blk) } : {}), ...(it.broken ? { broken: 1 } : {}),
      ...(it.ep ? { ep: 1, ...(it.lg ? { lg: 1 } : {}), max: Math.min(it.lg ? LEGEND_MAX : EPIC_MAX, Math.max(1, int(it.max, it.lg ? LEGEND_MAX : EPIC_MAX))), ...(EPIC_EXTRAS.includes(it.x) ? { x: it.x } : {}) } : {}) };
  }
  for (const k of ['ha', 'sh', 'sp', 'hn', 'mt', 'fx']) st[k] = int(o[k], -1);
  st.hac = Math.max(0, int(o.hac)); st.shc = Math.max(0, int(o.shc));   // stops this turn (an epic armour stops 2)
  st.mn = Math.max(0, int(o.mn));
  st.sd = typeof o.sd === 'string' ? o.sd : '';
  return st;
}
// The snapshot string: '' while nothing is charged (no slot, nothing broken).
export function chargesJson(st) {
  if (!st || !Object.keys(st.s || {}).length) return '';
  return JSON.stringify({ s: st.s, ha: st.ha, sh: st.sh, sp: st.sp, hn: st.hn, mt: st.mt, mn: st.mn, sd: st.sd, ...(st.fx >= 0 ? { fx: st.fx } : {}), ...(st.hac ? { hac: st.hac } : {}), ...(st.shc ? { shc: st.shc } : {}) });
}
// The item charged in a slot (n > 0), else null.
export const itemIn = (st, cat) => { const it = st?.s?.[cat]; return it && it.n > 0 ? it : null; };
export const kindIn = (st, cat) => itemIn(st, cat)?.kind || null;
export const brokenIn = (st, cat) => !!st?.s?.[cat]?.broken;
export const movesThisTurn = (st, turn) => (st.mt === turn ? st.mn : 0);
export const spendSlotOf = (code) => CHARGE_SLOT_OF[code] || null;

// Chasing (2026-11-29 assumption): `from` = where the other unit stood before its last move ({ q, r, a }), `now` its
// tile, `me` mine; it moved in the action just before `action`, ends within 3 of me and closer than it was.
export function isChasing(from, now, me, action, dist) {
  if (!from || !now || !me || from.a !== action - 1) return false;
  const d = dist(now, me);
  return d <= CHASE_RANGE && d < dist(from, me);
}
export function parseMoveFrom(s) {
  const m = /^(-?\d+),(-?\d+),(-?\d+)$/.exec(String(s || ''));
  return m ? { q: Number(m[1]), r: Number(m[2]), a: Number(m[3]) } : null;
}

// Drawbacks (resolver, before the moves): the reason the played code may not be played, or null. The action is then
// lost (it resolves as an Empty Posture that emits nothing). ctx: { turn, action, near (an enemy adjacent), chased,
// held? }. held = the A/B/M/P codes of every action card in MY hand (the played one included) — given only by the unit's
// own node (planner / hand UI); the resolver never passes it (user 2026-12-01: no hidden card is ever revealed), so the
// hand rules below are own-node rules and the resolver judges shared state only.
// Martial arts Posture (user 2026-12-01; reading: "2 more action cards" = 2 OTHER non-Empty action cards A/B/M/P): a
// Posture that would spend the Martial arts charge needs MA_POSTURE_OTHERS other action cards in the hand.
export const MA_POSTURE_OTHERS = 2;
export function chargeBan(st, code, ctx) {
  const w = st.s.weapon, wk = kindIn(st, 'weapon'), ek = kindIn(st, 'equipment'), sk = kindIn(st, 'special'), pk = kindIn(st, 'perk');
  const threat = ctx.near || ctx.chased;
  if (st.hn === ctx.action && code !== 'EP' && code !== 'EM') return 'Hammer: after its blow only an Empty Move or Empty Posture';
  if (code === 'A') {
    if (wk === 'bow' && ctx.near) return 'Bow: no Attack while an enemy is next to you';
  }
  if ((code === 'A' || code === 'B') && st.sp === ctx.turn) return 'Sprint: no Attack or Block in the turn you sprinted';
  if (code === 'P' && pk === 'martial_arts' && Array.isArray(ctx.held) && ctx.held.length - 1 < MA_POSTURE_OTHERS) return `Martial arts: its Posture needs ${MA_POSTURE_OTHERS} other action cards in your hand`;
  if (code === 'M' || code === 'EM') {
    const mv = movesThisTurn(st, ctx.turn);
    if (ek === 'heavy_armour' && mv >= (ctx.near ? 1 : 2)) return `Heavy armour: at most ${ctx.near ? '1 Move while an enemy is near' : '2 Moves a turn'}`;
    if (sk === 'hide' && threat && mv >= 2) return 'Hide in shadows: at most 2 Moves a turn while chased or an enemy is near';
    if (code === 'EM' && sk === 'move_behind' && ctx.near) return 'Move behind: no Empty Move while an enemy is near';
    if (code === 'EM' && sk === 'charge' && threat) return 'Charge: no Empty Move while chased or an enemy is near';
  }
  // Hammer wins over Martial arts (user 2026-11-30): in the action right after a Hammer blow (only EM / EP allowed) the
  // Martial arts lock does not apply, so the unit keeps a legal action.
  if ((code === 'EP' || code === 'EM') && pk === 'martial_arts' && threat && st.hn !== ctx.action) return 'Martial arts: no Empty action while an enemy is near or chasing';
  return null;
}
// Planning (2026-11-30, swarm-1117: >2000 actions lost to bans): the codes chargeBan forbids this action — the SAME
// predicate the resolver uses, so a planner / the hand UI cannot drift from it. → { code: reason } (only banned ones).
export const PLAN_CODES = ['A', 'B', 'M', 'P', 'EM', 'EP'];
export function bannedCodes(st, ctx) {
  const out = {};
  if (!st?.s) return out;
  for (const c of PLAN_CODES) { const why = chargeBan(st, c, ctx); if (why) out[c] = why; }
  return out;
}
// Play it safe (user 2026-11-30, swarm-1236): an enemy within RISK_RANGE hexes can step next to me during the action, so a
// bot plans as if it already did (near + chasing) — the "enemy near / chasing" drawbacks (Charge, Martial arts, Heavy
// armour, Hide, Move behind) count as banned. Attack keeps the real situation: the only near-ban on A is the Bow's, and a
// bow shoots from range on purpose. ctx.close: an enemy within RISK_RANGE. Planning only; the resolver uses chargeBan.
export const RISK_RANGE = 3;
export function riskyCodes(st, ctx) {
  const out = bannedCodes(st, ctx);
  if (!st?.s || !ctx?.close) return out;
  const worst = { ...ctx, near: true, chased: true };
  for (const c of PLAN_CODES) { if (c === 'A' || out[c]) continue; const why = chargeBan(st, c, worst); if (why) out[c] = `${why} (an enemy within ${RISK_RANGE} hexes may close in)`; }
  return out;
}
// legalPick over the risky set; when nothing safe is left, over the codes really banned now (riskyCodes ⊇ bannedCodes).
export function safePick(wanted, avail, risky, banned) {
  const alt = legalPick(wanted, avail, risky);
  return risky?.[alt] ? legalPick(wanted, avail, banned) : alt;
}
// Dead end (user 2026-12-01; own node only — needs ctx.held): the played code is banned and so is every other option
// (each action card held, Empty Move, Empty Posture) → the node declares a pass (reveal `pass: 1`: an Empty Move in
// place, no element), which every resolver accepts as always legal.
// The resolver's side: a reveal declaring a pass (`pass: 1` on an Empty Move, not a trance) is always legal — no charge
// ban applies to it; it does not move and emits no element.
export const declaredPass = (code, pass, trance) => (pass === 1 || pass === true) && !trance && code === 'EM';
export function forcedPass(st, code, ctx) {
  if (!Array.isArray(ctx?.held) || !chargeBan(st, code, ctx)) return false;
  return [...new Set([...ctx.held, 'EM', 'EP'])].every(c => !!chargeBan(st, c, ctx));
}
// Seeded picks (user 2026-12-01). `sha` = a sha256 hex function (peer: sha256Hex), `ids` = the charge item ids, `defs` =
// id → { category }. The order is by sha(`${seed}:${id}`) — the same on every node for the same seed.
const bySeed = (ids, seed, sha) => [...new Set(ids)].sort().map(id => ({ id, h: sha(`${seed}:${id}`) })).sort((a, b) => (a.h < b.h ? -1 : a.h > b.h ? 1 : 0)).map(x => x.id);
// A village Smith's stock: SMITH_STOCK different items (any categories — one may repeat), listed by category then id.
// seed: `${MAP_SEED}:smith:${village id}`.
export const SMITH_STOCK = 4;
export function smithStock(ids, defs, seed, sha, n = SMITH_STOCK) {
  const pick = new Set(bySeed(ids.filter(id => defs?.[id]), seed, sha).slice(0, n));
  const cat = (id) => CHARGE_CATEGORIES.indexOf(defs[id].category);
  return [...pick].sort((a, b) => cat(a) - cat(b) || a.localeCompare(b));
}
// A monster's items: den / lair / hive guardians MONSTER_DEN_ITEMS of different categories, monsters guarding on the
// map (lurkers, wild guards) MONSTER_WILD_ITEMS. seed: `${MAP_SEED}:monster:${its label}`.
export const MONSTER_DEN_ITEMS = 2, MONSTER_WILD_ITEMS = 1;
export function monsterLoadout(ids, defs, seed, sha, n) {
  const out = [], cats = new Set();
  for (const id of bySeed(ids.filter(id => defs?.[id]), seed, sha)) {
    if (out.length >= n) break;
    if (cats.has(defs[id].category)) continue;
    cats.add(defs[id].category); out.push(id);
  }
  return out;
}
// What to play instead of a banned `wanted` code: the first legal one of its fallbacks that I can play (`avail`: the
// codes in my hand plus EM / EP). Every option banned → `wanted` itself (the least bad: the action is lost anyway).
const FALLBACK = { A: ['B', 'P', 'M', 'EP', 'EM'], B: ['P', 'A', 'EP', 'M', 'EM'], M: ['EM', 'P', 'EP', 'B', 'A'], P: ['EP', 'B', 'A', 'M', 'EM'], EM: ['M', 'EP', 'P', 'B', 'A'], EP: ['P', 'B', 'A', 'M', 'EM'] };
export function legalPick(wanted, avail, banned) {
  if (!banned?.[wanted]) return wanted;
  const can = new Set(avail || []);
  return (FALLBACK[wanted] || PLAN_CODES).find(c => can.has(c) && !banned[c]) || wanted;
}
// The item a unit uses this action: the declared card's slot holds charges (the charge is spent).
export const usedItem = (st, declared) => { const cat = spendSlotOf(declared); return cat ? itemIn(st, cat) : null; };

// Katana: the attack that would be the 3rd successful one deals 2.
export const katanaCrit = (it) => !!it && it.kind === 'katana' && int(it.hits) >= (it.ep ? 2 : KATANA_CRIT_AT) - 1;   // epic: every 2nd
// Which slot a Steal takes from (user ruling 2026-11-30): a RANDOM one of the victim's charged categories (weapon,
// equipment, special, perk — a broken or empty slot is not charged), picked from a seeded hash (`sha(salt)`, the
// action's reveal salt) so every peer picks the same; null when nothing is charged.
export function stealSlot(st, sha, salt) {
  const cats = CHARGE_CATEGORIES.filter(cat => { const it = itemIn(st, cat); return !!it && it.n > 0; });
  if (!cats.length) return null;
  return cats[parseInt(sha(`steal:${salt}`).slice(0, 8), 16) % cats.length];
}
// What stolen charges become (ruling 2026-11-30, Steal 4b and Sunder 2e alike): charges of the thief's OWN item in that
// category (steal 5 Hammer → my Katana +5), capped at its full count (20, Spears 10 — the excess is lost); when the
// thief's slot is empty (or its item broken) it gets the victim's item itself with those charges.
// → { id, kind, max, own } for the 'give' record.
export function stealTarget(thiefSt, cat, victimItem) {
  const mine = itemIn(thiefSt, cat);
  if (mine && mine.n > 0) return { id: mine.id, kind: mine.kind, max: mine.max || CHARGE_MAX, own: true };
  return { id: victimItem.id, kind: victimItem.kind, max: victimItem.ep ? CHARGE_MAX : victimItem.max || CHARGE_MAX, own: false };   // an epic item stolen is a plain one
}
// How many of `n` given charges land (the item's cap): `cur` = the thief's item now (or null).
export const stealLands = (cur, n, max) => Math.max(0, Math.min(cur?.ep && cur.n > 0 ? epicHalf(n) : int(n), (max || CHARGE_MAX) - (cur && cur.n > 0 ? int(cur.n) : 0)));   // onto an epic: half

// Hex helpers (axial).
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
export const hexDist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
export const neighbours = (h) => DIRS.map(([dq, dr]) => ({ q: h.q + dq, r: h.r + dr }));
// Move behind: the enemy's neighbour farthest from where I start, the one nearest the line through us first
// (ties: q, r).
export function behindHex(me, foe) {
  const far = { q: 2 * foe.q - me.q, r: 2 * foe.r - me.r };
  return neighbours(foe).sort((a, b) => hexDist(b, me) - hexDist(a, me) || hexDist(a, far) - hexDist(b, far) || a.q - b.q || a.r - b.r)[0];
}
// Charge: the hex directly beyond the adjacent enemy (my step's direction continued), or null when not adjacent.
export function pushHex(me, foe) {
  if (hexDist(me, foe) !== 1) return null;
  return { q: foe.q + (foe.q - me.q), r: foe.r + (foe.r - me.r) };
}
// Squeeze: the hex beyond an occupied one on the way (from → over → beyond), or null.
export function hopHex(from, over) {
  if (hexDist(from, over) !== 1) return null;
  return { q: over.q + (over.q - from.q), r: over.r + (over.r - from.r) };
}
// Hide in shadows: a monster sees the hider only in front of it — the hex it faces and that hex's two neighbours next to
// the monster. `facing` = the monster's last step direction { dq, dr } (null: it sees nobody hiding).
export function inFrontOf(monster, facing, h) {
  if (!facing) return false;
  const f = { q: monster.q + facing.dq, r: monster.r + facing.dr };
  if (h.q === f.q && h.r === f.r) return true;
  return hexDist(h, f) === 1 && hexDist(h, monster) === 1;
}

// The owner applies the outcome records of one action to its own state (pure: returns a new state).
// rec: { t: spend|hit|crit|blocked|break|take|give|flag|hn|move|sd, cat?, n?, k?, v?, id?, kind?, max? }
export function applyCharges(st0, recs, { turn, action } = {}) {
  const st = parseCharges(st0);   // a fresh copy (parseCharges builds new objects)
  const notes = [];
  for (const r of recs || []) {
    const it = r.cat ? st.s[r.cat] : null;
    switch (r.t) {
      case 'spend':
        if (it && it.n > 0) { it.n -= 1; if (it.n === 0 && it.kind === 'spears') { it.broken = 1; notes.push('the Spears are spent — plain Attacks until you find Spears charges or a blacksmith'); } }
        break;
      case 'hit': if (it) it.hits = int(it.hits) + 1; break;
      case 'crit': if (it) it.hits = 0; break;
      case 'blocked':
        if (it && it.kind === 'katana') { it.blk = int(it.blk) + 1; if (it.blk >= KATANA_BREAK_AT) { it.n = 0; it.broken = 1; notes.push('the Katana breaks — plain Attacks until a blacksmith'); } }
        break;
      case 'break': if (it) { delete st.s[r.cat]; notes.push(`your ${it.kind.replace(/_/g, ' ')} is broken — back to the regular one`); } break;
      case 'take': if (it) { const k = Math.min(it.n, int(r.n)); it.n -= k; if (it.n <= 0 && !it.broken) delete st.s[r.cat]; notes.push(`${k} charge(s) stolen`); } break;
      case 'give': {
        const cur = st.s[r.cat];
        if (cur && cur.n > 0 && cur.id !== r.id) break;
        const max = Math.max(1, int(r.max, CHARGE_MAX));
        if (cur && cur.id === r.id && cur.n > 0) cur.n = Math.min(cur.ep ? cur.max : max, cur.n + (cur.ep ? epicHalf(r.n) : int(r.n)));
        else st.s[r.cat] = { id: r.id, kind: r.kind, n: Math.min(max, int(r.n)), max };
        notes.push(`+${r.n} ${r.kind.replace(/_/g, ' ')} charge(s)`);
        break;
      }
      case 'flag':
        if (r.k === 'ha' || r.k === 'sh') { const v = int(r.v, turn), c = `${r.k}c`; st[c] = st[r.k] === v ? st[c] + 1 : 1; st[r.k] = v; }
        else if (['sp', 'fx'].includes(r.k)) st[r.k] = int(r.v, turn);
        break;
      case 'hn': st.hn = int(r.v, (action ?? 0) + 1); break;
      case 'move': if (st.mt !== turn) { st.mt = turn; st.mn = 0; } st.mn += 1; break;
      case 'sd': st.sd = String(r.v || ''); break;
      default: break;
    }
  }
  for (const cat of CHARGE_CATEGORIES) {
    const it = st.s[cat];
    if (!it || it.n > 0 || it.broken) continue;
    if (it.ep) notes.push(`your ${it.lg ? 'legendary' : 'epic'} ${it.kind.replace(/_/g, ' ')} is spent — gone; a Smith can charge it back (a skill card)`);
    delete st.s[cat];
  }
  return { st, notes };
}
// A visit to the Smith: the item fills its category's slot with def.charges (replacing whatever was there).
export function buyCharge(st0, def) {
  const st = parseCharges(st0);
  const cat = CHARGE_KINDS[def.kind];
  if (!cat || cat !== def.category) return st;
  const max = Math.max(1, Math.min(CHARGE_MAX, int(def.charges, CHARGE_MAX)));
  const cur = st.s[cat];
  if (cur?.ep && cur.id === def.id && !cur.broken) { cur.n = Math.min(cur.max, cur.n + epicHalf(max)); return st; }   // an epic item: half, up to 10
  st.s[cat] = { id: def.id, kind: def.kind, n: max, max };
  return st;
}
// An epic quest's reward: the item as an epic one, EPIC_MAX charges, its extra (weapons: seeded 'reach' | 'first').
export function epicExtra(def, seed, sha) {
  return def?.category === 'weapon' ? EPIC_EXTRAS[parseInt(sha(`epic:${seed}`).slice(0, 8), 16) % EPIC_EXTRAS.length] : 'first';
}
export function giveEpic(st0, def, x, legend = false) {
  const st = parseCharges(st0);
  const cat = CHARGE_KINDS[def?.kind];
  if (!cat || cat !== def.category) return st;
  const m = legend ? LEGEND_MAX : EPIC_MAX;
  st.s[cat] = { id: def.id, kind: def.kind, n: m, max: m, ep: 1, ...(legend ? { lg: 1 } : {}), ...(EPIC_EXTRAS.includes(x) ? { x } : {}) };
  return st;
}
// The words of an epic item (the hand, the Smith, the notices).
export const EPIC_WORDS = { bow: '+2 range on your Attack', spears: 'reach 1–3 hexes (+2 range)', katana: 'every 2nd successful Attack is a critical (2)', steal: 'steals 10 charges',
  sunder: 'a successful Block steals 10 weapon charges', sprint: 'your Move goes 3 hexes', heavy_armour: 'the first 2 combat hits each turn are stopped', shield: 'the first 2 ranged hits each turn are stopped' };
export const EXTRA_WORDS = { reach: '+1 range on your Attack', first: '+1 damage on your first hit each turn' };

// Loot (user 2026-12-05): a small world feature I trash (step onto: a chest of the road, Ruins, a Grove …) holds charges
// one time in two — 1 (25 %), 2 (50 %) or 3 (25 %) of a random item — seeded by the map and the feature, so the same for
// whoever searches it. → { id, n } | null
export const LOOT_CHANCE = 50;   // % of the features that hold charges
export function lootRoll(seed, itemIds, sha256Hex) {
  const ids = [...itemIds].map(String).sort();
  if (!ids.length) return null;
  const h = sha256Hex(String(seed));
  const a = parseInt(h.slice(0, 8), 16), b = parseInt(h.slice(8, 16), 16), c = parseInt(h.slice(16, 24), 16);
  if (a % 100 >= LOOT_CHANCE) return null;
  const k = b % 4;
  return { id: ids[c % ids.length], n: k === 0 ? 1 : k === 3 ? 3 : 2 };
}
// Found charges on my holding: the same item stacks (up to its full count); another item of that category replaces
// mine only with MORE charges than mine has left (an empty / broken slot: always); else I keep mine.
// → { st, result: 'stacked' | 'replaced' | 'new' | 'kept' | 'none', got, had }
export function lootCharge(st0, def, n) {
  const st = parseCharges(st0);
  const cat = CHARGE_KINDS[def?.kind];
  if (!cat || cat !== def.category || !(n > 0)) return { st, result: 'none', got: 0, had: null };
  const max = Math.max(1, Math.min(CHARGE_MAX, int(def.charges, CHARGE_MAX)));
  const cur = st.s[cat] || null;
  const live = cur && !cur.broken && cur.n > 0 ? cur : null;
  if (live && live.id === def.id) {
    const got = Math.max(0, Math.min(live.ep ? epicHalf(n) : int(n), (live.max || max) - live.n));   // onto an epic: half
    st.s[cat] = { ...live, n: live.n + got };
    return { st, result: 'stacked', got, had: live };
  }
  if (live && live.n >= n) return { st, result: 'kept', got: 0, had: live };
  st.s[cat] = { id: def.id, kind: def.kind, n: Math.min(int(n), max), max };
  return { st, result: cur ? 'replaced' : 'new', got: Math.min(int(n), max), had: cur };
}

// Small pure pieces the resolver uses (kept here so tools/charges-check.mjs tests exactly what runs).
// +1 range (epic +2), stacks with Ranged Weapon; an epic weapon's 'reach' extra +1 more. `k`: the kind or the item.
export const reachBonus = (k) => { const it = k && typeof k === 'object' ? k : { kind: k }; return (it.kind === 'bow' || it.kind === 'spears' ? (it.ep ? 2 : 1) : 0) + (it.ep && (it.x === 'reach' || (it.lg && (it.kind === 'bow' || it.kind === 'spears' || it.kind === 'katana' || CHARGE_KINDS[it.kind] === 'weapon'))) ? 1 : 0); };
// Which passive item stops this combat hit: Heavy armour the first of the turn (any kind), else the Shield the first
// ranged one of the turn. `used`: what already stopped a hit of this unit in this action ('ha' / 'sh').
// An epic one stops the first 2 a turn. `used`: a Set (one stop this action) or a Map key → stops this action.
export function defendStop(st, { ranged, turn, used = new Set() }) {
  const item = (k) => Object.values(st.s).find(it => it.n > 0 && it.kind === k);
  const n = (k) => (st[k] === turn ? (st[`${k}c`] || 1) : 0) + (used instanceof Map ? (used.get(k) || 0) : used.has(k) ? 1 : 0);
  const ha = item('heavy_armour'), sh = item('shield');
  if (ha && n('ha') < stopsPerTurn(ha)) return 'ha';
  if (ranged && sh && n('sh') < stopsPerTurn(sh)) return 'sh';
  return null;
}
// The 'first' extra: an epic item holding charges whose +1 is not used this turn (st.fx = the turn it was).
export const firstHitBonus = (st, turn) => (st.fx !== turn && Object.values(st.s).some(it => it.ep && (it.x === 'first' || it.lg) && it.n > 0) ? 1 : 0);
export const parryHeal = (room, dmg) => (room > 0 && dmg > 0 ? Math.min(room, dmg) : 0);
// Great Axe: every living unit within 1 of the swinger (ids sorted) — enemies, allies and neutrals alike.
export const axeTargets = (me, units) => units.filter(u => u.id !== me.id && u.life > 0 && hexDist(u, me) <= 1).map(u => u.id).sort();
