// Swarm test: host a fresh dimension through a launcher, join extra players and
// monsters until there are 5 players + 4 monsters (+ the roster ally), drive
// every player with an autonomous agent for a while, and audit consistency:
// does every peer agree on where everyone is, how much life they have, and
// how big the map is — and did any peer log a STATE DIVERGENCE?
//
//   node tools/swarm-test.mjs [launcherUrl=http://127.0.0.1:7357] [minutes=4] [dimension=Swarm-<hhmm>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKnownMap, initialBlock } from '../js/map.js';
import { hexDistance } from '../js/hex.js';
import { biomeFor } from '../js/biome.js';
import { featureAt as buildingFeatureAt, isBuildingFeature, isLabyrinthWallAt, setFeatureCatalog } from '../js/features.js';
import { setBigFeatureCatalog } from '../js/bigfeature.js';
import { fortressAt, buildingBonusAt } from '../js/building-bonus.js';
import { parseClassState, anyChargeUsed } from '../class-state.mjs';
import { loadClassDefs, abilityRecordsOf } from '../class-engine.mjs';
// F8: the bots read what an effect is from its definition (flags / naturalKind), never from its id.
import { EFFECT_RULES } from '../effects.mjs';
import { loadEffectDefs } from '../effect-engine.mjs';
import { naturalKind } from '../natural-perms.mjs';
import { ELEM_STAT } from '../monster-deck.mjs';
import { legalPick, safePick } from '../charges.mjs';   // 2026-11-30: card picks around the Smith charge bans (the peer's hand msg `banned`)
import { seedMathRandom } from '../seeded-random.mjs';
import { raidHead } from '../village-raid.mjs';   // the realm walk (2026-12-29): a village's leader = its raid head
import { villageById, villagesNear, isVillageWallAt, setVillageCatalog, gameModelsCatalogTries, testCatalogOverrides } from '../js/villages.js';
import { fieldsAt, fieldCode } from '../js/building-fields.js';   // SWARM_GOTO (2026-12-30): the walk keeps out of library / shrine / keep fields
if (process.env.SWARM_REALM_WALK === '1' || process.env.BOT_FORTRESS === '1') {   // (+ BOT_FORTRESS 2026-12-30: village keeps block the path)  the peers' catalog + their test overrides, or raidHead knows no village
  const hit = gameModelsCatalogTries([path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'gamemodels', 'catalog.json'), path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'gamemodels', 'catalog.json')]).find(f => fs.existsSync(f));
  if (hit) setVillageCatalog(testCatalogOverrides(JSON.parse(fs.readFileSync(hit, 'utf8')), process.env));
  console.log(`[swarm] realm walk: GameModels ${hit || 'NOT FOUND'}`);
}
import { homeLabel } from '../village-life.mjs';
// SWARM_RANDOM_SEED (2026-12-02, repeatable A/B swarms): the bots' choices come from the seed. Network timing still
// differs run to run, so two runs drift apart after a while — but they start the same.
if (seedMathRandom(process.env.SWARM_RANDOM_SEED, 'swarm-test')) console.log(`[swarm] SWARM_RANDOM_SEED ${process.env.SWARM_RANDOM_SEED}: bot choices are repeatable`);

const here = path.dirname(fileURLToPath(import.meta.url));
const launcher = process.argv[2] || 'http://127.0.0.1:7357';
// Optional second launcher (identity B, separate clone — tools/start-b.sh). One
// player joins through it, which exercises Doors read across namespaces and
// the joiner map seeding from another clone.
const launcherC = process.env.LAUNCHER_C || '';
const minutes = Number(process.argv[3] || 4);
const now = new Date();
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const p2 = (n) => String(n).padStart(2, '0');
// Swarm-HHMM repeats every day. A name used before (its Doors still on Radicle, its autosave / logs / sessions on this
// box) made the joiners start from the stale Doors (their pre-~v2 map seed, the old save's clock, old monsters) while
// the host's roster started fresh on the new seed — two camps, 241 / 383 divergences (Swarm-2001 / -2251, 2026-11-28).
// Taken → Swarm-MMDDHHMM (then + seconds); checked again against Radicle right before hosting (below).
const localUsed = (n) => [path.join(here, '..', '..', 'data', 'dimensions', `dim-${slug(n)}`), path.join(here, '..', 'logs', slug(n)), path.join(here, '..', 'sessions', n)].some(f => fs.existsSync(f));
const dimCandidates = [`Swarm-${p2(now.getHours())}${p2(now.getMinutes())}`, `Swarm-${p2(now.getMonth() + 1)}${p2(now.getDate())}${p2(now.getHours())}${p2(now.getMinutes())}`,
  `Swarm-${p2(now.getMonth() + 1)}${p2(now.getDate())}${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`];
let DIM = process.argv[4] || dimCandidates.find(n => !localUsed(n)) || dimCandidates[dimCandidates.length - 1];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Teams as peer.mjs sideOf(): A = player/npc_a, B = npc_b, C = player_c/npc_c, D = player_d/npc_d.
const sideOf = a => (a === 'player' || a === 'npc_a') ? 'A' : a === 'npc_b' ? 'B' : (a === 'player_c' || a === 'npc_c') ? 'C' : (a === 'player_d' || a === 'npc_d') ? 'D' : a;
// Class colours (user ruling 2026-10-30): the agents strike an adjacent enemy's class colour by colour and use
// their own class ability, so the swarm exercises both resolver paths. Canonical data only.
const readData = (f) => JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'data', f), 'utf8'));
const canon = (e) => e.versions.find(v => v.status === 'canonical') || e.versions[e.versions.length - 1];
const ELEM_TO_STAT = Object.fromEntries(readData('elements.json').entries.map(e => [e.id, (canon(e).data?.stat || '').replace(/^stat_/, '')]));
const CLASS_COLOURS = Object.fromEntries(readData('classes.json').entries.map(e => { const cols = {}; for (const el of canon(e).data?.colors || []) { const st = ELEM_TO_STAT[el]; if (st) (cols[st] ||= []).push(el); } return [e.id, cols]; }));
// Building catalogues (same lookup as peer.mjs): the bots look for buildings / fortresses next to them
// (Animator source, Cleric / Rogue world traps) with the same pure (seed, q, r) functions the resolver uses.
for (const [rel, set] of [['features/feature_table.json', setFeatureCatalog], ['terrain_bigfeatures/bigfeature_table.json', setBigFeatureCatalog]]) {
  const hit = [path.resolve(here, '..', 'js', 'catalog', path.basename(rel)), path.resolve(here, '..', '..', 'assets', rel)].find(f => fs.existsSync(f));
  if (hit) { try { set(JSON.parse(fs.readFileSync(hit, 'utf8'))); } catch {} }
}
const hexesWithin = (c, R) => { const out = []; for (let dq = -R; dq <= R; dq++) for (let dr = Math.max(-R, -dq - R); dr <= Math.min(R, -dq + R); dr++) out.push({ q: c.q + dq, r: c.r + dr }); return out; };
const _bldMemo = new Map();
// 'b' plain building, 'f' standing fortress (blocks the hex), '' nothing.
const buildingKind = (seed, q, r) => {
  const k = `${seed}:${q},${r}`;
  if (!_bldMemo.has(k)) { const f = buildingFeatureAt(seed, q, r); _bldMemo.set(k, !isBuildingFeature(f) ? '' : fortressAt(seed, q, r) ? 'f' : 'b'); }
  return _bldMemo.get(k);
};
// Building walls (2026-12-01): SWARM_WALLS_P (per action, default 0 = off) — walk to a walls building within 14 and
// stand on it SWARM_WALLS_STAY actions (default 24), so its ring rises arc by arc and a complete one says "already built".
const WALLS_P = Number(process.env.SWARM_WALLS_P ?? 0), WALLS_STAY = Math.max(3, Number(process.env.SWARM_WALLS_STAY ?? 24));
const WALLS_FIRST = process.env.SWARM_WALLS_FIRST === '1';
const _wallsMemo = new Map();
const isWallsBuilding = (seed, q, r) => {
  const k = `${seed}:${q},${r}`;
  if (!_wallsMemo.has(k)) { let w = false; try { const b = buildingBonusAt(seed, q, r); w = b?.kind === 'building' && b.bonus?.power?.kind === 'walls'; } catch {} _wallsMemo.set(k, w); }
  return _wallsMemo.get(k);
};
const wallsNear = (seed, c, R) => hexesWithin(c, R).filter(h => isWallsBuilding(seed, h.q, h.r) && buildingKind(seed, h.q, h.r) !== 'f')   /* not a keep: nobody stands on it (2026-12-30, swarm-12301231) */.map(h => ({ ...h, d: hexDistance(c, h) })).sort((x, y) => x.d - y.d || x.q - y.q || x.r - y.r)[0] || null;
// Buildings within R of c, nearest first (fortress: only with withFortress).
const buildingsNear = (seed, c, R, withFortress = false) => hexesWithin(c, R).filter(h => { const b = buildingKind(seed, h.q, h.r); return b === 'b' || (withFortress && b === 'f'); })
  .map(h => ({ ...h, d: hexDistance(c, h) })).sort((x, y) => x.d - y.d || x.q - y.q || x.r - y.r);
const walkableAt = (seed, q, r) => { try { return biomeFor(seed).isWalkable(q, r) && !isLabyrinthWallAt(seed, q, r) && buildingKind(seed, q, r) !== 'f'; } catch { return false; } };
// The hex `ahead` steps along a breadth-first path from `from` toward `to` (walkable, no village wall; at most `maxNodes`
// visited — the visited hex nearest `to` is the goal when `to` is farther), or null (2026-12-30: labyrinths, walls).
const PATH_DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const pathStep = (seed, from, to, ahead = 3, maxNodes = 2500, occ = null, needGoal = false) => {   // occ: Set of 'q,r' units stand on
  const key = (t) => `${t.q},${t.r}`, prev = new Map([[key(from), null]]), queue = [from];
  let best = from, bestD = hexDistance(from, to), head = 0;
  while (head < queue.length && prev.size < maxNodes) {
    const cur = queue[head++];
    for (const [dq, dr] of PATH_DIRS) {
      const n = { q: cur.q + dq, r: cur.r + dr }, k = key(n);
      if (prev.has(k)) continue;
      const atGoal = n.q === to.q && n.r === to.r;
      // (2026-12-31, phone: the walk aimed through a village centre the resolver refuses — peer labyrinthBlocks = wall or fortressAt)
      if (!atGoal && (occ?.has(k) || !walkableAt(seed, n.q, n.r) || (() => { try { return isVillageWallAt(seed, n.q, n.r) || !!fortressAt(seed, n.q, n.r); } catch { return false; } })())) continue;
      prev.set(k, cur);
      const d = hexDistance(n, to);
      if (d < bestD) { best = n; bestD = d; }
      if (atGoal) { head = queue.length; break; }
      queue.push(n);
    }
  }
  if (best === from || (needGoal && bestD > 0)) return null;   /* needGoal: no way to the goal itself = null, not the nearest dead end */
  const path = [best];
  while (prev.get(key(path[0])) && key(prev.get(key(path[0]))) !== key(from)) path.unshift(prev.get(key(path[0])));
  return path[Math.min(ahead, path.length) - 1];
};
// Generic bot planner (class isolation phase 5, user ruling 2026-11-20 #2 — no per-class bot block): what a class
// wants is inferred from its definition: flags.needs, the data knobs (near, place_range, range, lure_range,
// disable_range), its hooks (step / dungeon_step = trap-aware, contact / combat_in = wants contact) and the ability
// records its program can give (copy_building, build, disable_traps, …: class-engine.mjs#abilityRecordsOf). A class
// outside the bundle (foreign) falls back to needs + kind. What took effect is counted from the peers'
// `[class-event] {"class", "kind"}` lines (peer.mjs classEventLine), not from a regex per class.
const CLASS_DEFS = (() => { try { return loadClassDefs(undefined, { lenient: true }).defs; } catch { return new Map(); } })();
const _profiles = new Map();
const classProfile = (cid) => {
  if (!_profiles.has(cid)) {
    const d = CLASS_DEFS.get(cid), hooks = new Set(d?.flags?.hooks || []), recs = new Set(d ? abilityRecordsOf(d) : []);
    _profiles.set(cid, { recs, data: d?.data || {},
      trapAware: hooks.has('step') || hooks.has('dungeon_step') || recs.has('disable_traps'),
      wantsContact: hooks.has('contact') || hooks.has('combat_in'),
      places: recs.has('copy_building') || recs.has('build'),
      castsFrom: d?.flags?.local?.op === 'grant' });   // 2026-12-06: Summoner — the click casts Summoning from the class   // a tile click where a building rises
  }
  return _profiles.get(cid);
};
// FORCE_CLASS round-robin (tools/swarm-run.sh exports FORCE_CLASS_LABELS; peer.mjs applies it). Logged once.
const FORCED_CLASSES = (process.env.FORCE_CLASS || '').split(',').map(s => s.trim()).filter(Boolean);
const FORCED_LABELS = (process.env.FORCE_CLASS_LABELS || '').split(',').map(s => s.trim()).filter(Boolean);

async function api(route, body, base = launcher) {
  const r = await fetch(`${base}${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  return r.json();
}
async function status(port) {
  try { return await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(2000) }).then(r => r.json()); } catch { return null; }
}

// ---- 3. agents ----
// Agents start the moment their peer is up (a player left idle for two minutes
// while the others join just gets eaten by the monsters at spawn).
const agents = [];
function startAgent(peerId, port, attempt = 0) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
  const a = { peerId, port, ws, map: createKnownMap('0x0', [initialBlock()]), peers: new Map(), me: null, hand: [], rounds: 0, attacks: 0, moves: 0, skillsPlayed: 0, trances: 0, dest: null };
  // A queued card my charged items forbid this action (hand msg `banned`, the resolver's charges.mjs chargeBan) becomes
  // the first legal fallback (charges.mjs legalPick) — the peer would refuse it anyway (2026-11-30, swarm-1117)
  // user 2026-11-30: bots play it safe — hand msg `risky` (charges.mjs riskyCodes) also holds what an enemy within 3 hexes
  // could still get banned at resolution; safePick falls back to the real bans when nothing safe is in hand.
  const chargeSafe = (o) => {
    const bn = a.risky && Object.keys(a.risky).length ? a.risky : a.banned;
    if (o?.kind !== 'queue' || !bn || !Object.keys(bn).length || !Array.isArray(o.slots) || !o.slots.length) return o;
    const s0 = o.slots[0], code = typeof s0 === 'number' ? a.hand[s0]?.code : s0 === 'EMPTY' ? (bn.EP && bn.EM ? 'EP' : null) : s0;
    if (!code || !bn[code]) return o;
    const idx = (c) => a.hand.findIndex(x => x && x.kind === 'action' && x.code === c);
    const alt = safePick(code, ['A', 'B', 'M', 'P'].filter(c => idx(c) >= 0).concat(['EM', 'EP']), bn, a.banned || {});
    if (alt === code) return o;
    a.banAvoided = (a.banAvoided || 0) + 1;
    if (a.banAvoided <= 3 || a.banAvoided % 20 === 0) console.log(`[swarm] ${peerId.slice(0, 14)} charge ban: ${code} forbidden (${String(bn[code]).slice(0, 60)}) → ${alt} (${a.banAvoided})`);
    return { kind: 'queue', slots: [alt === 'EM' || alt === 'EP' ? 'EMPTY' : idx(alt)], skills: [] };
  };
  // Unstick (2026-12-30, swarms 1105 / 1203: the ruler stepped into a village keep 36–49 actions running — the peer walks
  // straight at the target): a move target sent while my last move left me where I was goes to the next hex of a
  // breadth-first path instead, whichever plan branch chose it.
  const unstick = (o) => {
    if (o?.kind === 'queue') { const s0 = o.slots?.[0]; a._qmove = s0 === 'EMPTY' || ['M', 'A'].includes(typeof s0 === 'number' ? a.hand[s0]?.code : s0); return o; }
    if (o?.kind !== 'target' || !a._qmove || !o.target || !a.map?.seed) return o;
    const me = a.peers.get(peerId);
    if (!me || !Number.isInteger(me.tile_q)) return o;
    const tp = typeof o.target === 'string' ? a.peers.get(o.target) : null;
    const t = tp ? (Number.isInteger(tp.tile_q) ? { q: tp.tile_q, r: tp.tile_r } : null) : o.target;
    if (!t || !Number.isInteger(t.q)) return o;
    const here = { q: me.tile_q, r: me.tile_r }, was = a._moveFrom;
    a._moveFrom = here;
    if (process.env.SWARM_MOVE_TRACE && new RegExp(process.env.SWARM_MOVE_TRACE).test(peerId) && was && was.q === here.q && was.r === here.r) {   // which plan branch sends a stuck move (2026-12-30)
      const at = (new Error().stack || '').split('\n').filter(l => /swarm-test\.mjs:\d+/.test(l)).slice(2, 3).map(l => (/swarm-test\.mjs:(\d+)/.exec(l) || [])[1]).join('');
      console.log(`[swarm] ${peerId.slice(0, 14)} move trace: line ${at} → ${tp ? `peer ${String(o.target).slice(0, 18)}` : ''}(${t.q},${t.r}) from (${here.q},${here.r})`);
    }
    const blockedNext = hexDistance(here, t) === 1 && !walkableAt(a.map.seed, t.q, t.r);   // an adjacent keep / wall: the peer refuses it every time
    if (!was || was.q !== here.q || was.r !== here.r || (hexDistance(here, t) <= 1 && !blockedNext)) return o;
    if (blockedNext) { a.unstuck = (a.unstuck || 0) + 1; return { ...o, target: null }; }
    const st = pathStep(a.map.seed, here, t, 1, 2500, occNow());
    if (!st) return o;
    a.unstuck = (a.unstuck || 0) + 1;
    if (a.unstuck % 10 === 1) console.log(`[swarm] ${peerId.slice(0, 14)} unstick: (${here.q},${here.r}) → (${st.q},${st.r}) on the way to (${t.q},${t.r}) (#${a.unstuck})`);
    return { ...o, target: { q: st.q, r: st.r } };
  };
  const send = o => { try { ws.send(JSON.stringify(chargeSafe(unstick(o)))); } catch {} };
  function occNow() { return new Set([...a.peers.values()].filter(p => p.peer_id !== peerId && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q)).map(p => `${p.tile_q},${p.tile_r}`)); }
  ws.addEventListener('open', () => send({ kind: 'bot_driver' }));   // Phase C: no player watches this hero (its talks stay templates)
  ws.onclose = () => { if (!a.me && attempt < 10) setTimeout(() => startAgent(peerId, port, attempt + 1), 2000); };
  const isAction = c => !!c && c.kind === 'action';
  const isSkill = c => !!c && c.kind === 'skill';
  // Skill indices riding on the given action codes (trance itself excluded).
  const skillsFor = (...codes) => a.hand.map((c, i) => isSkill(c) && !c.is_trance && codes.includes(c.requires) ? i : -1).filter(i => i >= 0);
  // a.reserved: the card id the Seeker attached this action — no other pick may cast it.
  const isEffect = c => !!c && c.kind === 'effect' && c.card_id !== a.reserved;
  const queue = (slot, skills = [], extra = null, effect = null) => {
    send({ kind: 'queue', slots: [slot], skills, extra, effect });
    a.skillsPlayed += skills.filter(i => !a.hand[i]?.is_trance).length;
    if (effect !== null) a.effectsCast = (a.effectsCast || 0) + 1;
  };
  // ---- My class ability (2026-11-15): use it whenever it is ready and its precondition holds ----
  // The reveal's classAbility carries the action's raw target, so only the classes whose click raises a building on a tile
  // shape the action; every other class just clicks and lets the normal pick below decide the action.
  // Returns { goal, goalP, act }: goal = a hex worth walking to for the precondition (taken with chance goalP
  // by the movement code), act = this action is already queued + locked. Skips are counted per class+reason
  // (a.classSkip) and printed in the summary.
  const skipClass = (cid, why) => { const k = `${String(cid).replace('class_', '')}:${why}`; (a.classSkip ||= {})[k] = (a.classSkip[k] || 0) + 1; };
  const useClass = (cid, extra = {}) => {
    if (extra.attach !== undefined) send({ kind: 'attach', slot: extra.attach });
    send({ kind: 'class_ability' });
    a.queuedClass = true;
    a.classUses = (a.classUses || 0) + 1;
    (a.classUseBy ||= {})[cid] = (a.classUseBy[cid] || 0) + 1;
  };
  // A free hex for a new building (Animator: next to me, Priest: ≤ 2), farthest band first so an Empty Move
  // toward it does not end on it. Known, walkable, no building, nobody standing there.
  const buildHexNear = (me, R) => {
    const seed = a.map.seed, here = { q: me.tile_q, r: me.tile_r };
    const occ = new Set([...a.peers.values()].filter(p => (p.life ?? 1) > 0 && Number.isInteger(p.tile_q)).map(p => `${p.tile_q},${p.tile_r}`));
    const c = hexesWithin(here, R).filter(h => { const d = hexDistance(here, h); return d >= 1 && a.map.has?.(h.q, h.r) !== false && walkableAt(seed, h.q, h.r) && !buildingKind(seed, h.q, h.r) && !occ.has(`${h.q},${h.r}`); });
    if (!c.length) return null;
    const far = c.filter(h => hexDistance(here, h) === R);
    const pool = far.length ? far : c;
    return pool[Math.floor(Math.random() * pool.length)];
  };
  const botClassPolicy = (turn, me, enemies, foeTraps, dist) => {
    const cs = a.classState, cid = cs?.class_id;
    const out = { goal: null, goalP: 0, act: false };
    if (!cid) return out;
    const seed = a.map.seed, here = { q: me.tile_q, r: me.tile_r };
    const hexD = (t) => hexDistance(here, t);
    const slotOf = code => a.hand.findIndex(c => isAction(c) && c.code === code);
    const wild = [...a.peers.values()].filter(p => p.peer_id !== peerId && sideOf(p.alliance) !== sideOf(me.alliance) && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q)
      && (p.monster_state === 'sleeping' || p.monster_state === 'awake') && !p.owner_peer_id).sort((x, y) => dist(x) - dist(y));
    // Steering goals (also for passive classes and while not ready — the walk sets the precondition up).
    const pf = classProfile(cid), D = pf.data, needs = cs.needs;
    if (pf.recs.has('copy_building')) { const b = buildingsNear(seed, here, 12, true).find(b => b.d > (D.near ?? 2)); if (b) { out.goal = b; out.goalP = 0.7; } }
    else if (pf.recs.has('disable_traps')) { const R = D.disable_range ?? 3, t = foeTraps.find(t => t.d > R && t.d <= 10) || buildingsNear(seed, here, 10).find(b => b.d > R); if (t) { out.goal = { q: t.q, r: t.r }; out.goalP = 0.6; } }
    else if (pf.trapAware) { const t = foeTraps.find(t => t.d >= 1 && t.d <= 8) || buildingsNear(seed, here, 8).find(b => b.d >= 1); if (t) { out.goal = { q: t.q, r: t.r }; out.goalP = 0.5; } }
    if (needs === 'monster_near' && (!wild.length || dist(wild[0]) > (D.lure_range ?? 10))) { const w = wild.find(p => dist(p) <= 25); if (w) { out.goal = { q: w.tile_q, r: w.tile_r }; out.goalP = 0.6; } }
    if ((needs === 'enemy_near' || pf.wantsContact) && enemies[0] && dist(enemies[0]) > 1) { out.goal = { q: enemies[0].tile_q, r: enemies[0].tile_r }; out.goalP = 0.8; }
    // Summoner (2026-12-06): its Summoning is cast from the class — keep emitting (Empty Posture) while it goes on.
    if (pf.castsFrom && a.permCast === cid) { queue('EMPTY', skillsFor('P')); send({ kind: 'lock' }); out.act = true; return out; }
    // Readiness.
    if (cs.kind === 'passive' || cs.kind === 'static') return out;   // fires by itself
    if (cs.archived) { skipClass(cid, 'archived'); return out; }
    if (cs.kind === 'tap' ? cs.tapped : cs.used_turn === turn) { skipClass(cid, cs.kind === 'tap' ? 'tapped' : 'used_this_turn'); return out; }
    if (cs.blocked) { skipClass(cid, 'blocked'); return out; }
    if (a.queuedClass) { skipClass(cid, 'already_queued'); return out; }
    // Preconditions.
    if (needs === 'enemy_near') {
      const R = D.range ?? 3;
      if (!enemies.some(p => dist(p) <= R)) { skipClass(cid, `no_enemy_${R}`); return out; }
      useClass(cid); return out;
    }
    if (needs === 'monster_near') {
      const R = D.lure_range ?? 10;
      if (!wild.some(p => dist(p) <= R)) { skipClass(cid, `no_wild_${R}`); return out; }
      useClass(cid); return out;
    }
    if (pf.recs.has('disable_traps')) {
      // Laid enemy traps are in the snapshots; world traps hide in buildings / dungeons (unknown to the bot) — try there too.
      const R = D.disable_range ?? 3;
      if (!foeTraps.some(t => t.d <= R) && !buildingsNear(seed, here, R).length) { skipClass(cid, `no_trap_${R}`); return out; }
      useClass(cid); return out;
    }
    if (needs === 'attach_effect' || needs === 'attach_nonaction') {
      const busy = new Set(a.casting?.card_ids || []);
      const ok = (c) => !!c && !busy.has(c.card_id) && (needs === 'attach_effect' ? c.kind === 'effect' : c.kind !== 'action');
      let i = a.hand.findIndex(c => ok(c) && !EFFECT_RULES[c.effect_id]?.hides);
      if (i < 0) i = a.hand.findIndex(ok);
      if (i < 0) { skipClass(cid, 'no_effect_card'); return out; }
      useClass(cid, { attach: i }); a.reserved = a.hand[i].card_id; return out;
    }
    if (pf.recs.has('copy_building') && !buildingsNear(seed, here, D.near ?? 2, true).length) { skipClass(cid, `no_building_${D.near ?? 2}`); return out; }
    if (needs === 'tile' && pf.places) {
      useClass(cid);
      if (a.casting?.card_ids?.length) return out;   // keep the cast going (Rule 19); the peer picks a random free hex
      const R = D.place_range ?? 1;
      const t = buildHexNear(me, R);
      const p = slotOf('P');
      // A Posture keeps me in place and carries the tile as the ability target; without one an Empty Move toward
      // a hex R ≥ 2 away still leaves it free; else an Empty Posture (no target → a random free hex).
      if (t && p >= 0) { queue(p, skillsFor('P')); send({ kind: 'target', target: { q: t.q, r: t.r } }); a.animatorPicks = (a.animatorPicks || 0) + 1; }
      else if (t && R >= 2 && hexD(t) === R) { queue('EMPTY', skillsFor('M', 'P')); send({ kind: 'target', target: { q: t.q, r: t.r } }); a.animatorPicks = (a.animatorPicks || 0) + 1; }
      else { queue('EMPTY', skillsFor('P')); send({ kind: 'target', target: null }); }
      send({ kind: 'lock' });
      out.act = true; return out;
    }
    if (pf.castsFrom) { useClass(cid); queue('EMPTY', skillsFor('P')); send({ kind: 'lock' }); out.act = true; return out; }
    // Everything else (no needs the bot can check) — just click.
    useClass(cid); return out;
  };
  // Fortress stat buy (2026-11-14): standing within reach of a fortress (hand msg `fortresses`) → emit its stat
  // (the peer stages the Posture). BOT_FORTRESS=1: always, and walk to the nearest fortress when no enemy is close.
  const botFortressBuy = (me, near, dist) => {
    const fz = (a.fortresses || []).filter(f => process.env.BOT_FORTRESS_DEN !== '1' || f.den)[0];   // BOT_FORTRESS_DEN=1: lairs only (not a village's own wall)
    if (!fz) return false;
    const keen = process.env.BOT_FORTRESS === '1';
    // BOT_FORTRESS_DEN=1 (2026-12-30): only the test ruler (TEST_RULER_WHO) goes for lairs — its stat buy converts — and
    // it keeps buying with the guardians beside it (they always are, next to their lair)
    const denMode = process.env.BOT_FORTRESS_DEN === '1';
    if (denMode && !(() => { try { return new RegExp(process.env.TEST_RULER_WHO || '^$').test(peerId.replace(/^peer:/, '')); } catch { return false; } })()) return false;
    if (denMode && a.rounds % 8 === 0) console.log(`[swarm] ${peerId.slice(0, 14)} lair: ${(a.fortresses || []).length} fortresses, dens ${(a.fortresses || []).filter(f => f.den).map(f => `(${f.q},${f.r})@${f.dist}${f.near ? ' near' : ''}`).join(' ') || 'none'}; me (${me.tile_q},${me.tile_r}); enemy ${near ? dist(near) : '-'}`);
    if (fz.near && (!near || dist(near) > 1 || denMode) && Math.random() < (keen ? 0.95 : 0.4)) {
      send({ kind: 'destroy', stat: fz.stat, building: fz.building }); send({ kind: 'lock' });
      a.fortressBuys = (a.fortressBuys || 0) + 1;
      return true;
    }
    if (keen && !fz.near && (!near || dist(near) > 3 || denMode)) {
      // The fortress hex itself blocks: walk to its neighbour nearest to me.
      const step = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([dq, dr]) => ({ q: fz.q + dq, r: fz.r + dr }))
        .sort((x, y) => hexDistance({ q: me.tile_q, r: me.tile_r }, x) - hexDistance({ q: me.tile_q, r: me.tile_r }, y))[0];
      // a keep / den raises a 4-hex field where only an Attack moves (item 13, 2026-12-29): step in with a tile Attack
      const atk = a.hand.findIndex(c => isAction(c) && c.code === 'A');
      const lib = (k) => { const [q, r] = k.split(',').map(Number); try { return fieldsAt(a.map.seed, q, r).some(f => f.kind === 'library'); } catch { return false; } };   // a library field: 20+ in a stat (the bots never have it)
      const units = occNow(), occ = { has: (k) => units.has(k) || lib(k) }, libOnly = { has: lib };
      const via = (a.map?.seed && (pathStep(a.map.seed, { q: me.tile_q, r: me.tile_r }, step, 1, 2500, occ) || pathStep(a.map.seed, { q: me.tile_q, r: me.tile_r }, step, 1, 2500, libOnly))) || step;   // units on every way out: wait at the exit, never straight into a keep   // the next hex of my path: the peer steps straight (swarm-0628: a Hatchery in the way, 41 refusals)
      // the step's field picks the card (2026-12-30, phone lair test: a Magic Pool's shrine field round the lair bars EM and A)
      const code = a.map?.seed ? (() => { try { return fieldCode(a.map.seed, via.q, via.r, fz.dist <= 5 ? 'A' : 'EM'); } catch (e) { if (!a._fcErr) { a._fcErr = 1; console.log('[swarm] fieldCode:', e.message); } return 'EM'; } })() : 'EM';
      const mv = a.hand.findIndex(c => isAction(c) && c.code === 'M');
      if (code === 'A' && atk >= 0) { queue(atk, skillsFor('A')); a.fieldAttacks = (a.fieldAttacks || 0) + 1; }
      else if (code === 'M' && mv >= 0) queue(mv, skillsFor('M'));
      else queue('EMPTY', skillsFor('M', 'P'));
      if (process.env.SWARM_MOVE_TRACE) console.log(`[swarm] den step: code ${code} atk ${atk} mv ${mv} hand ${a.hand.map(c => c?.code || c?.kind?.[0]).join('')}`);
      if ((code === 'M' && mv < 0) || (code === 'A' && atk < 0)) send({ kind: 'discard', slots: a.hand.map((c, i) => c && !(isAction(c) && (c.code === 'M' || c.code === 'A')) ? i : -1).filter(i => i >= 0) });   // cycle the hand for the card the field needs
      send({ kind: 'target', target: via }); send({ kind: 'lock' });
      a.moves++;
      return true;
    }
    return false;
  };
  // Rule 24 stat of each natural permanent (its element_cost, data/effects.json): what an emission against it must use.
  const FX_DEFS = loadEffectDefs();
  const NATURAL_STAT = Object.fromEntries([...FX_DEFS.values()].filter(d => d.flags?.naturalKind).map(d => [d.id, ELEM_STAT[d.elements[0]] || 'matter']));
  const plan = (turn, round) => {
    const me = a.peers.get(peerId);
    if (!me || (me.life ?? 1) <= 0) return;
    // Phylactery (user ruling 2026-11-17): click it as soon as the peer reports an enemy permanent in reach.
    if (a.phylTarget && !a.queuedPhyl) { send({ kind: 'phylactery' }); a.queuedPhyl = true; a.phylClicks = (a.phylClicks || 0) + 1; console.log(`[swarm] ${peerId.slice(0, 14)} clicks the Phylactery → ${a.phylTarget.name}'s ${a.phylTarget.perm}`); }
    // Dimension Out running (SWARM_DIMOUT): hold still with Empty Posture — a move, attack or cast would cancel it.
    if (Number(me.dim_out_until_turn ?? -1) >= 0) { queue('EMPTY', []); send({ kind: 'target', target: null }); a.dimOutHolds = (a.dimOutHolds || 0) + 1; return; }
    a.reserved = null;
    const dist = p => hexDistance({ q: me.tile_q, r: me.tile_r }, { q: p.tile_q, r: p.tile_r });
    // A Rogue who spent the threat charge this turn (stealth_turn) is not chased unless already adjacent (user ruling 2026-11-14).
    // Invisibility (user ruling 2026-11-14): an invisible enemy is not seen (unless I am invisible too).
    const invisOf = p => String(p?.permanents_csv || '').split(',').some(id => EFFECT_RULES[id]?.hides);
    const amInvis = invisOf(me);
    const enemies = [...a.peers.values()].filter(p => p.peer_id !== peerId && sideOf(p.alliance) !== sideOf(me.alliance) && p.life > 0 && Number.isInteger(p.tile_q) && !(anyChargeUsed(parseClassState(p.class_state_json), 'threat', turn) && dist(p) > 1) && !(invisOf(p) && !amInvis));
    // Rogue / Cleric (user rulings 2026-11-14): enemy enter-traps the bot can see in the peers' snapshots.
    const myClass = a.classState?.class_id || null, myProfile = myClass ? classProfile(myClass) : null;
    const foeTraps = myProfile?.trapAware ? [...a.peers.values()].filter(p => p.peer_id !== peerId && sideOf(p.alliance) !== sideOf(me.alliance))
      .flatMap(p => { try { return JSON.parse(p.traps_json || '[]'); } catch { return []; } }).filter(t => Number.isInteger(t.q) && Number.isInteger(t.r))
      .map(t => ({ ...t, d: hexDistance({ q: me.tile_q, r: me.tile_r }, { q: t.q, r: t.r }) })).sort((x, y) => x.d - y.d) : [];
    enemies.sort((x, y) => dist(x) - dist(y));
    if (a.unreach?.size) { const k = enemies.filter(e => !a.unreach.has(`${e.tile_q},${e.tile_r}`)); enemies.length = 0; enemies.push(...k); }   // behind sealed keeps (2026-12-30)
    const near = enemies[0];
    // the realm (2026-12-29, SWARM_REALM_WALK=1): visit another village's people one by one (60 hexes, 30 rounds each) —
    // its leader (GateKeeper / an outpost's fighter) answers pacts and "bow to us" when I rule a village
    if (process.env.SWARM_REALM_WALK === '1' && a.map?.seed) {
      const seed = a.map.seed;
      a.villSeen ||= new Set();
      if (a.realmGoal && a.rounds > (a.realmGoalUntil ?? 0)) { a.villSeen.add(a.realmGoal.vid); console.log(`[swarm] ${peerId.slice(0, 14)} realm: gave up on ${a.realmGoal.name}`); a.realmGoal = null; }
      if (!a.realmGoal) {   // the nearest village / outpost not yet visited: walk to it (its people spawn when a hero comes near)
        const far = process.env.TEST_RULER_FAR === '1';   // the ruler claimed elsewhere: the village I stand in is the one to talk to
        const v = villagesNear(seed, me.tile_q, me.tile_r, Number(process.env.SWARM_REALM_R || 60)).filter(x => !a.villSeen.has(x.id) && (far || dist({ tile_q: x.q, tile_r: x.r }) > 8)).sort((x, y) => process.env.SWARM_REALM_OUTPOST === '1' ? (/Outpost/.test(y.team) ? 1 : 0) - (/Outpost/.test(x.team) ? 1 : 0) : 0)[0];   // else not the one I stand in (TEST_NEAR_VILLAGE=inside: its ruler is me or a friend)
        if (v) { a.realmGoal = { vid: v.id, name: v.team, q: v.q, r: v.r }; a.realmGoalUntil = a.rounds + Number(process.env.SWARM_REALM_UNTIL || 80); console.log(`[swarm] ${peerId.slice(0, 14)} realm: walking to ${v.team} (${dist({ tile_q: v.q, tile_r: v.r })} hexes)`); }
      }
      const g = a.realmGoal;
      if (g) {
        let lead = null;
        try { const v = villageById(seed, g.vid), h = v && raidHead(seed, v); if (h) lead = [...a.peers.values()].find(p => p.village_id === g.vid && !p.owner_peer_id && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && homeLabel(String(p.standin_of || p.peer_id).replace(/^peer:/, '')) === h.label) || null; } catch {}
        a.realmAt = lead || { tile_q: g.q, tile_r: g.r };
        if (a.gateWith && a.rounds - (a.gateWithAt ?? a.rounds) > 6) a.gateWith = null;   // no answer: free the talk slot
        if (a.gateWith && a.gateWithAt == null) a.gateWithAt = a.rounds;
        if (!a.gateWith) a.gateWithAt = null;
        if (a.rounds % 8 === 0) console.log(`[swarm] ${peerId.slice(0, 14)} realm: at ${g.name} lead=${lead ? String(lead.name || lead.npc_id).slice(0, 20) + '@' + dist(lead) : 'none'} centre@${dist({ tile_q: g.q, tile_r: g.r })} gateWith=${a.gateWith ? 'busy' : '-'} near=${near ? dist(near) : '-'}`);
        if (lead && dist(lead) <= 3 && !a.gateWith) { a.villSeen.add(g.vid); a.realmGoal = null; a.gateWith = lead.peer_id; send({ kind: 'talk', npc: lead.peer_id }); console.log(`[swarm] ${peerId.slice(0, 14)} realm: talks to the leader of ${g.name}, ${String(lead.name || lead.npc_id).slice(0, 24)}`); }
      }
    }
    // SWARM_GOTO=q,r (2026-12-30, phone lair test): walk there along the path until within 5 hexes (a lair's keep field
    // is 4 — inside it only a tile Attack moves, and the den buy does that), around every building field on the way
    if (process.env.SWARM_GOTO && a.map?.seed) {   /* the hand lists far dens too — walk until close, then the den buy takes over */
      const [gq, gr] = process.env.SWARM_GOTO.split(',').map(Number), g = { q: gq, r: gr };
      if (hexDistance({ q: me.tile_q, r: me.tile_r }, g) > Number(process.env.SWARM_GOTO_NEAR ?? 5)) {   // NEAR=0: onto the goal hex itself (2026-12-31: step into the GateKeeper)
        const here = `${me.tile_q},${me.tile_r}`;   // my last goto step left me in place: that hex is taken by someone I do not see
        if (a.gotoLast?.from === here) (a.gotoBad ||= new Map()).set(a.gotoLast.to, a.rounds + 12);
        for (const [k, until] of a.gotoBad || []) if (a.rounds > until) a.gotoBad.delete(k);
        const seed = a.map.seed, units = new Set([...occNow(), ...(a.gotoBad?.keys() || [])]);
        const field = (k) => { const [q, r] = k.split(',').map(Number); try { const fs = fieldsAt(seed, q, r); return fs.some(f => f.kind === 'library') || (hexDistance({ q, r }, g) > 5 && fs.length > 0); } catch { return false; } };   /* a library field never (no bot has a 20 stat) */
        const occ = { has: (k) => units.has(k) || field(k) }, fieldsOnly = { has: field };
        const st = pathStep(seed, { q: me.tile_q, r: me.tile_r }, g, 1, 40000, occ, true) || pathStep(seed, { q: me.tile_q, r: me.tile_r }, g, 1, 40000, fieldsOnly) || pathStep(seed, { q: me.tile_q, r: me.tile_r }, g, 1, 40000, { has: (k) => { const [q, r] = k.split(',').map(Number); try { return fieldsAt(seed, q, r)[0]?.kind === 'library'; } catch { return false; } } }) || g;   /* through a shrine / keep field with its card */   /* someone in the only gate: wait there; the whole way (a 2,500-node search ends in dead ends) */
        a.gotoLast = { from: here, to: `${st.q},${st.r}` };
        const code = (() => { try { return fieldCode(seed, st.q, st.r, 'EM'); } catch { return 'EM'; } })(), card = a.hand.findIndex(c => isAction(c) && c.code === code);
        if (code !== 'EM' && card >= 0) queue(card, skillsFor(code)); else queue('EMPTY', skillsFor('M', 'P'));   // a shrine field: Move, a keep field: Attack
        if (code !== 'EM' && card < 0) send({ kind: 'discard', slots: a.hand.map((c, i) => c && !(isAction(c) && (c.code === 'M' || c.code === 'A')) ? i : -1).filter(i => i >= 0) });   // no such card: cycle the hand at the turn's end
        send({ kind: 'target', target: { q: st.q, r: st.r } }); send({ kind: 'lock' });
        a.moves++; a.gotoSteps = (a.gotoSteps || 0) + 1;
        if (a.gotoSteps % 10 === 1) console.log(`[swarm] ${peerId.slice(0, 14)} goto (${gq},${gr}): ${hexDistance({ q: me.tile_q, r: me.tile_r }, g)} hexes`);
        return;
      }
    }
    // the test ruler goes first (2026-12-30): walk to the leader unless an enemy is adjacent — the talk itself is free
    if (process.env.SWARM_REALM_WALK === '1' && a.realmGoal && a.realmAt && Number.isInteger(a.realmAt.tile_q) && !(process.env.BOT_FORTRESS === '1' && a.rounds < 60 && (a.fortresses || []).some(f => f.den))   // a lair near first (BOT_FORTRESS)
        && dist(a.realmAt) > 2 && !(near && dist(near) <= 1)
        && (() => { try { return new RegExp(process.env.TEST_RULER_WHO || '^$').test(peerId.replace(/^peer:/, '')); } catch { return false; } })()) {
      const d = dist(a.realmAt);
      if (d < (a.rushBest ?? Infinity)) { a.rushBest = d; a.rushStuck = 0; } else a.rushStuck = (a.rushStuck || 0) + 1;
      if (a.rushStuck >= 3 && !a.rushDetour) {   // a wall in the way: go round (a random tile 3–7 off), then retry
        const cands = [...a.map.tiles()].filter(t => { const k = hexDistance({ q: me.tile_q, r: me.tile_r }, t); return k >= 3 && k <= 7; });
        if (cands.length) { a.rushDetour = { ...cands[Math.floor(Math.random() * cands.length)], until: a.rounds + 3 }; console.log(`[swarm] ${peerId.slice(0, 14)} realm: detour (${d} hexes from the leader)`); }
        a.rushStuck = 0; a.rushBest = Infinity;
      }
      if (a.rushDetour && a.rounds > a.rushDetour.until) a.rushDetour = null;
      const goal = { q: a.realmAt.tile_q, r: a.realmAt.tile_r };
      const to = a.rushDetour || pathStep(a.map.seed, { q: me.tile_q, r: me.tile_r }, goal, 1, 2500, occNow()) || pathStep(a.map.seed, { q: me.tile_q, r: me.tile_r }, goal, 1) || goal;
      queue('EMPTY', skillsFor('M', 'P')); send({ kind: 'target', target: { q: to.q, r: to.r } }); send({ kind: 'lock' });
      a.moves++; a.realmRush = (a.realmRush || 0) + 1; return;
    }
    // Phase C (2026-11-29), kept light: now and then talk to a friendly hero within 3 (raid invite / "I am searching
    // for …" / a trade) or give my followers a command — the peers' `parley:` / `ally command:` lines count them.
    if (process.env.SWARM_PARLEY_DEBUG === '1' && a.rounds % 10 === 0) { const fr = [...a.peers.values()].filter(p => p.peer_id !== peerId && p.character_id && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q)).map(p => `${p.peer_id.slice(5, 14)}:${p.alliance}/${p.owner_peer_id ? 'owned' : ''}${p.npc_id ? 'npc' : ''}${p.shadow_of ? 'shadow' : ''} d${dist(p)}`); console.log(`[swarm] ${peerId.slice(0, 14)} parley debug r${a.rounds}: ${fr.join(', ')}`); }
    if (rounds0(a) && Math.random() < SWARM_PARLEY_P) {
      const friend = [...a.peers.values()].find(p => p.peer_id !== peerId && p.character_id && !p.owner_peer_id && !p.npc_id && !p.shadow_of && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && sideOf(p.alliance) === sideOf(me.alliance) && dist(p) <= 3);
      const mine = [...a.peers.values()].find(p => (p.owner_peer_id === peerId || p.companion_of === peerId) && (p.life ?? 0) > 0);
      if (friend) { a.parleyWith = friend.peer_id; a.parleyAt = a.rounds; send({ kind: 'talk', npc: friend.peer_id }); }
      else if (mine && Math.random() < 0.5) { a.cmdWith = mine.peer_id; a.parleyAt = a.rounds; send({ kind: 'talk', npc: mine.peer_id }); }
      else if (!friend && Math.random() < 0.5) {   // a friendly hero further off (≤ 25): walk over for a few rounds, talk then
        const far = [...a.peers.values()].filter(p => p.peer_id !== peerId && p.character_id && !p.owner_peer_id && !p.npc_id && !p.shadow_of && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && sideOf(p.alliance) === sideOf(me.alliance) && dist(p) <= 25).sort((x, y) => dist(x) - dist(y))[0];
        if (far) { a.friendGoal = far.peer_id; a.friendGoalUntil = a.rounds + 12; a.parleyAt = a.rounds - 10; }   // retry the talk soon
      }
      else {   // a villager near: if it is a GateKeeper gathering a raid, join it (so the bot can invite friends later)
        const vils = [...a.peers.values()].filter(p => p.npc_id && !p.owner_peer_id && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && dist(p) <= 3);
        const vil = vils.filter(p => !(a.gateSeen ||= new Set()).has(p.peer_id))[0] || vils[Math.floor(Math.random() * vils.length)];   // each villager in turn (2026-12-29: the leader answers pacts / converts)
        if (vil) a.gateSeen.add(vil.peer_id);
        if (vil) { a.gateWith = vil.peer_id; a.parleyAt = a.rounds; send({ kind: 'talk', npc: vil.peer_id }); }
      }
    }
    // Quest abandon (2026-12-22): SWARM_QUEST_ABANDON_P (default 0) — every 10 rounds or more a bot may drop the first
    // quest of its log (not a promise, not a Vision): −10 with that village, the profile counter.
    const qlog = (a.questLog || []).filter(x => !x.kind);
    if (qlog.length && a.rounds - (a.abandonAt ?? -99) >= 10 && Math.random() < Number(process.env.SWARM_QUEST_ABANDON_P ?? 0)) {
      a.abandonAt = a.rounds; a.abandons = (a.abandons || 0) + 1;
      send({ kind: 'quest_abandon', id: qlog[0].id }); console.log(`[swarm] ${peerId.slice(0, 14)} abandons quest ${qlog[0].id}`);
    }
    // SWARM_VISIT_NPC=<npc id> (tools/gm-gen-test.mjs, the GameModels editor's test): walk to that villager and ask
    // each of its questions once (one per planning phase, within the talk range; never "hire" or a build order).
    const visit = VISIT_NPC ? [...a.peers.values()].find(p => p.npc_id === VISIT_NPC && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q)) : null;
    if (visit && dist(visit) <= 3) {
      const next = (a.talkTopics || []).find(t => !(a.talked ||= new Set()).has(t));
      if (!a.talkTopics || a.talkNpc !== visit.peer_id) { a.talkNpc = visit.peer_id; send({ kind: 'talk', npc: visit.peer_id }); }
      else if (next) { a.talked.add(next); a.talks = (a.talks || 0) + 1; send({ kind: 'talk', npc: visit.peer_id, topic: next }); }
    }
    // NPC storylines (2026-12-20): a villager within 3 — now and then (SWARM_AGENDA_P, every 8 rounds) ask what it needs;
    // the answer's topics: a decide agenda is answered at once, else one agenda is promised (the talk handler below)
    {
      const vil = a.rounds - (a.agendaAt ?? -99) >= 8 ? [...a.peers.values()].find(p => p.npc_id && p.village_id && !p.owner_peer_id && !/siege/.test(p.npc_id) && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && dist(p) <= 3) : null;
      if (vil && Math.random() < Number(process.env.SWARM_AGENDA_P ?? 0.3)) { a.agendaAt = a.rounds; a.agendaNpc = vil.peer_id; a.agendaStep = 0; send({ kind: 'talk', npc: vil.peer_id, topic: 'agenda' }); }
    }
    // The political game (2026-12-29, SWARM_POL_P): a villager within 3, every 10 rounds — open the pretenders menu; the
    // talk handler below answers one option (a refutation / a detective first, else a lie, promise, slander or village lie)
    {
      const pv = a.rounds - (a.polAt ?? -99) >= 10 ? [...a.peers.values()].find(p => p.npc_id && p.village_id && !p.owner_peer_id && !/siege/.test(p.npc_id) && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && dist(p) <= 3) : null;
      if (pv && Math.random() < Number(process.env.SWARM_POL_P ?? 0.3)) { a.polAt = a.rounds; a.polNpc = pv.peer_id; send({ kind: 'talk', npc: pv.peer_id, topic: 'pol' }); }
    }
    // Quests for the abandon test (2026-12-22, SWARM_QUEST_ABANDON_P > 0): a villager within 3, every 6 rounds — open
    // its talk; the talk handler asks the first quest it offers (→ my quest log)
    if (Number(process.env.SWARM_QUEST_ABANDON_P ?? 0) > 0 && a.rounds - (a.questAskAt ?? -99) >= 6) {
      const qv = [...a.peers.values()].filter(p => p.npc_id && p.village_id && !p.owner_peer_id && !/siege/.test(p.npc_id) && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && dist(p) <= 3).sort((x, y) => (x.peer_id < y.peer_id ? -1 : 1))[Math.floor(Math.random() * 4)];
      if (qv) { a.questAskAt = a.rounds; a.questNpc = qv.peer_id; send({ kind: 'talk', npc: qv.peer_id }); }
    }
    // Phase E (2026-11-29): a Smith within 2 — now and then ask for its charges (SWARM_CHARGES_P), at most every 10 rounds
    {
      const smith = (a.chargeBuys || 0) < 6 && a.rounds - (a.smithAt ?? -99) >= 10 ? [...a.peers.values()].find(p => /smith/.test(p.npc_id || '') && !p.owner_peer_id && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && dist(p) <= 2) : null;
      if (smith && Math.random() < Number(process.env.SWARM_CHARGES_P ?? 0.3)) { a.smithAt = a.rounds; send({ kind: 'talk', npc: smith.peer_id }); console.log(`[swarm] ${peerId.slice(0, 14)} smith visit (${String(smith.name || smith.npc_id).slice(0, 24)})`); }
    }
    // Hired builder towers (2026-11-30): a village Builder within 2 — now and then (SWARM_BUILDER_P, every 15 rounds) open
    // its menu to hire it; my own hired Builder within 3 — every 8 rounds, to order a tower (else a Barricade).
    {
      const own = a.rounds - (a.builderAt ?? -99) >= 8 ? [...a.peers.values()].find(p => /builder/.test(p.npc_id || '') && p.owner_peer_id === peerId && (p.life ?? 0) > 0 && !p.village_leaving && Number.isInteger(p.tile_q) && dist(p) <= 3) : null;
      const vil = !own && (a.builderHires || 0) < 2 && a.rounds - (a.builderAt ?? -99) >= 15 ? [...a.peers.values()].find(p => /builder/.test(p.npc_id || '') && !p.owner_peer_id && !p.follower && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && dist(p) <= 2) : null;
      const b = own || (vil && Math.random() < Number(process.env.SWARM_BUILDER_P ?? 0.3) ? vil : null);
      if (b) { a.builderAt = a.rounds; a.builderWith = b.peer_id; send({ kind: 'talk', npc: b.peer_id }); console.log(`[swarm] ${peerId.slice(0, 14)} builder visit (${own ? 'mine' : 'village'}: ${String(b.name || b.npc_id).slice(0, 24)})`); }
    }
    // The village Dragon's stash (2026-11-30): a village Dragon within 3 — now and then (SWARM_STASH_P, every 15 rounds
    // at most, 8 moves a bot) deposit an archive card, or withdraw one the profile keeps there. Peers log `dragon stash:`.
    {
      const dragon = (a.stashMoves || 0) < 8 && a.rounds - (a.stashAt ?? -99) >= 15 ? [...a.peers.values()].find(p => /_dragon$/.test(p.npc_id || '') && p.village_id && !p.owner_peer_id && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && dist(p) <= (process.env.TEST_STASH_NEAR === '1' ? 40 : 3)) : null;
      if (dragon && (a.dragonGoal === dragon.peer_id || Math.random() < Number(process.env.SWARM_STASH_P ?? 0.3))) { a.dragonGoal = null; a.stashAt = a.rounds; a.stashWith = dragon.peer_id; send({ kind: 'talk', npc: dragon.peer_id }); console.log(`[swarm] ${peerId.slice(0, 14)} dragon visit (${String(dragon.name || dragon.npc_id).slice(0, 24)})`); }
    }
    const slotOf = code => a.hand.findIndex(c => isAction(c) && c.code === code);
    const actionIdx = a.hand.map((c, i) => isAction(c) ? i : -1).filter(i => i >= 0);
    // Recast / untap my own class when it is owed (a Posture emission — Invisibility survives it). A tapped
    // ability is what keeps a tap class from firing again, so untap eagerly.
    const cs = a.classState || null;
    if (cs && (cs.archived || cs.tapped) && !a.casting?.card_ids?.length && Math.random() < (cs.archived ? 0.5 : 0.8)) {
      const owed = Object.keys(cs.colours || {}).filter(s => !(cs.progress?.done || []).includes(s));
      if (owed.length) { send({ kind: 'destroy', stat: owed[0], ...(cs.archived ? { recast: true } : { untap: true }) }); if (near) send({ kind: 'target', target: near.peer_id }); send({ kind: 'lock' }); a.classRecasts = (a.classRecasts || 0) + 1; return; }
    }
    // My class ability whenever it is ready (also while invisible — a class ability does not break it).
    const cp = botClassPolicy(turn, me, enemies, foeTraps, dist);
    if (cp.act) return;
    const classGoal = cp.goal && Math.random() < cp.goalP && hexDistance({ q: me.tile_q, r: me.tile_r }, cp.goal) >= 1 ? cp.goal : null;
    if (classGoal) a.classWalks = (a.classWalks || 0) + 1;
    // Invisible: keep moving (Move / Empty Move toward the nearest enemy, else wander); in contact, now and
    // then break it with an Attack / Block so the drop path is exercised. A fortress in reach is still
    // stat-bought (a Posture emission does not break Invisibility).
    if (amInvis && !a.casting?.card_ids?.length && botFortressBuy(me, near, dist)) return;
    if (amInvis && !a.casting?.card_ids?.length) {
      const s = slotOf('A') >= 0 ? slotOf('A') : slotOf('B');
      if (near && dist(near) <= 1 && s >= 0 && Math.random() < 0.3) {
        queue(s, skillsFor(a.hand[s].code)); send({ kind: 'target', target: near.peer_id }); send({ kind: 'lock' });
        a.attacks++; a.invisBreaks = (a.invisBreaks || 0) + 1; return;
      }
      if (classGoal) a.dest = { q: classGoal.q, r: classGoal.r };
      else if (near && dist(near) > 1) a.dest = { q: near.tile_q, r: near.tile_r };
      else if (!a.dest || (a.dest.q === me.tile_q && a.dest.r === me.tile_r) || Math.random() < 0.3) {
        const cands = [...a.map.tiles()].filter(t => { const d = hexDistance({ q: me.tile_q, r: me.tile_r }, t); return d >= 2 && d <= 6; });
        a.dest = cands.length ? cands[Math.floor(Math.random() * cands.length)] : null;
      }
      if (!a.dest) return;
      const mv = slotOf('M');
      if (mv >= 0 && Math.random() < 0.5) queue(mv, skillsFor('M')); else queue('EMPTY', skillsFor('M'));
      send({ kind: 'target', target: { q: a.dest.q, r: a.dest.r } }); send({ kind: 'lock' });
      a.moves++; a.invisMoves = (a.invisMoves || 0) + 1; return;
    }
    // Haste holder: commit a bonus round first (Attack on the nearest enemy in
    // contact, else an Empty Move toward it) — the peer keeps those cards out of
    // the normal pick that follows.
    const allowance = a.bonusMax || 0;   // live allowance from the hand message (Haste 1, Balefire +3)
    if (allowance > 0 && near) {
      const ai = slotOf('A');
      const plans = [];
      // Plans carry instants (skills riding the code, an instant effect on the
      // Empty Posture) so the Rule 8 bonus-round judgment gets exercised.
      const instIdx = a.hand.findIndex(c => isEffect(c) && c.is_instant);
      for (let k = 0; k < allowance; k++) {
        if (k === 0 && dist(near) <= 1 && ai >= 0) plans.push({ slots: [ai], skills: skillsFor('A'), effect: null, target: near.peer_id });
        else if (dist(near) <= 1 && instIdx >= 0 && k <= 1) plans.push({ slots: ['EMPTY'], skills: skillsFor('P'), effect: instIdx, target: near.peer_id });
        else plans.push({ slots: ['EMPTY'], skills: skillsFor('M'), effect: null, target: { q: near.tile_q, r: near.tile_r } });
      }
      send({ kind: 'bonus', plans });
      a.hastes = (a.hastes || 0) + plans.length;
    }
    // Class strike (user ruling 2026-10-30): an adjacent enemy with a standing class colour — emit that colour
    // on a Posture against it (needs a die of 6). (Recast / untap of my own class: above, before Invisibility.)
    if (near && dist(near) <= 1 && near.class_id && !near.class_archived && Math.random() < 0.3) {
      const down = String(near.class_down_csv || '').split(',').filter(Boolean);
      const stat = Object.keys(CLASS_COLOURS[near.class_id] || {}).find(s => !down.includes(s));
      if (stat) { send({ kind: 'destroy', stat, class: near.peer_id, elem: CLASS_COLOURS[near.class_id][stat][0] }); send({ kind: 'target', target: near.peer_id }); send({ kind: 'lock' }); a.classStrikes = (a.classStrikes || 0) + 1; return; }
    }
    // Monster natural permanents (user rulings 2026-11-15, rule_monster_natural_permanents): an adjacent monster's
    // natural copies (perm_copies_json, power 6 each) — emit the stat of the effect's element against them (Rule 24
    // takes one copy at a time). The "cannot damage" afflictions are enforced by the resolver (my hits just do 0);
    // a hero afflicted by Fear (or Love / Awe of the monster next to it) mostly walks back to its tower to lift it.
    const natCopies = p => { try { return JSON.parse(p?.perm_copies_json || '{}') || {}; } catch { return {}; } };
    if (near && dist(near) <= 1 && Object.keys(natCopies(near)).length && Math.random() < 0.35) {
      const nid = Object.keys(natCopies(near)).sort()[0];
      send({ kind: 'destroy', stat: NATURAL_STAT[nid] || 'matter' }); send({ kind: 'target', target: near.peer_id }); send({ kind: 'lock' });
      a.natStrikes = (a.natStrikes || 0) + 1; return;
    }
    let myAffl = []; try { myAffl = JSON.parse(me.afflictions_json || '[]').filter(x => x?.natural); } catch {}
    const homeBound = myAffl.some(x => naturalKind(x.effect_id) === 'no_damage' || (naturalKind(x.effect_id) === 'spare_holder' && near && x.by === near.peer_id));
    if (homeBound && Number.isInteger(me.entry_q) && Number.isInteger(me.entry_r) && !(me.tile_q === me.entry_q && me.tile_r === me.entry_r) && Math.random() < 0.5) {
      a.dest = { q: me.entry_q, r: me.entry_r };
      queue('EMPTY', skillsFor('M', 'P')); send({ kind: 'target', target: { q: a.dest.q, r: a.dest.r } }); send({ kind: 'lock' });
      a.towerWalks = (a.towerWalks || 0) + 1; a.moves++; return;
    }
    // (My class ability: botClassPolicy above, before Invisibility.)
    if (botFortressBuy(me, near, dist)) return;
    const tranceIdx = a.hand.findIndex(c => isSkill(c) && c.is_trance);
    // Battle Trance: two options (Attack + a different code, Block preferred).
    if (tranceIdx >= 0 && actionIdx.length >= 2 && near && dist(near) <= 3 && Math.random() < 0.6) {
      const primary = slotOf('A') >= 0 ? slotOf('A') : actionIdx[0];
      const pCode = a.hand[primary].code;
      const others = actionIdx.filter(i => i !== primary && a.hand[i].code !== pCode);
      const extra = others.find(i => a.hand[i].code === 'B') ?? others[0] ?? null;
      const codes = [pCode, extra !== null ? a.hand[extra].code : null].filter(Boolean);
      queue(primary, [tranceIdx, ...skillsFor(...codes)], extra);
      send({ kind: 'target', target: near.peer_id });
      send({ kind: 'lock' });
      a.trances++; a.attacks++;
      return;
    }
    // A cast in progress (multi-Posture effect, Summoning's stat buy): keep
    // emitting on a Posture until it lands instead of interrupting it (Rule 19).
    if (a.casting?.card_ids?.length) {
      const ci = a.hand.findIndex(c => c.card_id === a.casting.card_ids[0]);
      if (ci >= 0) {
        const p = slotOf('P');
        queue(p >= 0 ? p : 'EMPTY', skillsFor('P'), null, ci);
        if (near) send({ kind: 'target', target: near.peer_id });
        send({ kind: 'lock' });
        a.continued = (a.continued || 0) + 1;
        return;
      }
    }
    // Building walls (SWARM_WALLS_P, 2026-12-01): walk to a walls building, stand on it WALLS_STAY actions.
    // SWARM_WALLS_FIRST=1 (2026-12-02, the walls load scenario): this runs before the fight branches and a monster in
    // reach does not call the walk off — the walls rise even in the combat swarm. Default: after them, as before.
    const wallsStep = () => {
      if (WALLS_P > 0 && !a.wallsGoal && a.rounds - (a.wallsAt ?? -99) >= 30 && Math.random() < WALLS_P) {
        const b = wallsNear(a.map.seed, { q: me.tile_q, r: me.tile_r }, 14);
        if (b) { a.wallsGoal = b; a.wallsUntil = a.rounds + 3 * b.d + 12; a.wallsStay = null; console.log(`[swarm] ${peerId.slice(0, 14)} walking to the walls building (${b.q},${b.r}), ${b.d} hexes`); }
      }
      if (a.wallsGoal) {
        const g = a.wallsGoal, on = me.tile_q === g.q && me.tile_r === g.r;
        if (on && a.wallsStay === null) { a.wallsStay = a.rounds + WALLS_STAY; a.wallsStands = (a.wallsStands || 0) + 1; console.log(`[swarm] ${peerId.slice(0, 14)} stands on the walls building (${g.q},${g.r}) for ${WALLS_STAY} actions`); }
        if (on && a.rounds < a.wallsStay) { queue('EMPTY', skillsFor('M', 'P')); send({ kind: 'target', target: null }); send({ kind: 'lock' }); return true; }
        if (!on && a.wallsStay === null && a.rounds <= a.wallsUntil && (WALLS_FIRST || !(near && dist(near) <= 2))) {
          a.dest = { q: g.q, r: g.r }; queue('EMPTY', skillsFor('M', 'P')); send({ kind: 'target', target: { q: g.q, r: g.r } }); send({ kind: 'lock' }); a.moves++; a.wallsWalks = (a.wallsWalks || 0) + 1; return true;
        }
        a.wallsGoal = null; a.wallsAt = a.rounds;
      }
      return false;
    };
    if (WALLS_FIRST && wallsStep()) return;   // SWARM_WALLS_FIRST: walls before the fight
    // Invisibility in hand and not invisible yet: cast it (Posture / Empty Posture, 2 emissions), mostly.
    const invIdx = amInvis ? -1 : a.hand.findIndex(c => isEffect(c) && EFFECT_RULES[c.effect_id]?.hides);
    if (invIdx >= 0 && Math.random() < 0.7) {
      const p = slotOf('P');
      queue(p >= 0 ? p : 'EMPTY', skillsFor('P'), null, invIdx);
      send({ kind: 'lock' });
      a.invisCasts = (a.invisCasts || 0) + 1;
      return;
    }
    // Awake (2026-11-17): cast it now and then on a Posture / Empty Posture — ~35% with a clicked hex 1–4 away,
    // ~15% clicking my own hex (I am the one to move), else no click (the resolver picks the most beneficial move).
    const awIdx = a.hand.findIndex(c => isEffect(c) && EFFECT_RULES[c.effect_id]?.surgery === 'awake');
    if (awIdx >= 0 && Math.random() < 0.4) {
      const p = slotOf('P');
      queue(p >= 0 ? p : 'EMPTY', skillsFor('P'), null, awIdx);
      const ring = [...a.map.tiles()].filter(t => { const d = hexDistance({ q: me.tile_q, r: me.tile_r }, t); return d >= 1 && d <= 4; });
      const roll = Math.random();
      const pick = roll < 0.35 && ring.length ? ring[Math.floor(Math.random() * ring.length)] : roll < 0.5 ? { q: me.tile_q, r: me.tile_r } : null;
      send({ kind: 'target', target: pick ? { q: pick.q, r: pick.r } : null }); send({ kind: 'lock' });
      a.awakeCasts = (a.awakeCasts || 0) + 1; a.awakePicks = (a.awakePicks || 0) + (pick ? 1 : 0);
      return;
    }
    // Adjacent with an effect in hand: cast it on a Posture (explicit P card
    // or the Empty Posture) half the time — this is what exercises the
    // Rule 21 effect-damage path in the resolver. A Summoning needs no enemy
    // in reach — start it whenever one is in sight.
    // SWARM_PREFER_EFFECT=<id> (tools/effect-gen-test.mjs): the effect under test goes first and is cast 90 % of the time.
    // 2026-12-06: a comma list (the first one in hand wins).
    const PREFS = (process.env.SWARM_PREFER_EFFECT || '').split(',').map(s => s.trim()).filter(Boolean);
    // Scenario hooks (2026-12-06, tools/out/_run_s.sh) for the paths the normal picks never reach — only for a
    // SWARM_PREFER_EFFECT effect. SWARM_EVERY=1: a second copy in hand goes along (the ∀ pair, WS queue effect2).
    // Possess ∀ / Resurrect ∀ wait for their pair + a reason (my summon within 2 / a fallen creature within 10) and
    // are kept out of the normal casts meanwhile.
    const twinOf = (i) => process.env.SWARM_EVERY === '1' ? a.hand.findIndex((c, j) => j !== i && isEffect(c) && c.effect_id === a.hand[i].effect_id) : -1;
    const castPair = (i, tgt, why) => {
      const p = slotOf('P'), j = twinOf(i);
      send({ kind: 'queue', slots: [p >= 0 ? p : 'EMPTY'], skills: [], extra: null, effect: i, ...(j >= 0 ? { effect2: j } : {}) });
      a.effectsCast = (a.effectsCast || 0) + 1;
      if (tgt) send({ kind: 'target', target: tgt });
      send({ kind: 'lock' });
      log(`  ${peerId} scenario: ${a.hand[i].effect_id}${j >= 0 ? ' ∀' : ''} — ${why}`);
    };
    const held = new Set();
    const sIdxs = PREFS.length && !a.casting ? a.hand.map((c, i) => isEffect(c) && PREFS.includes(c.effect_id) ? i : -1).filter(i => i >= 0) : [];
    for (const sIdx of sIdxs) {
      const id = a.hand[sIdx].effect_id, R = EFFECT_RULES[id] || {}, pair = twinOf(sIdx) >= 0;
      const hx = (p) => ({ q: p.tile_q, r: p.tile_r });
      const alive = [...a.peers.values()].filter(p => p.peer_id !== peerId && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q));
      if (R.vision && (!near || dist(near) > 1) && Math.random() < 0.7) { castPair(sIdx, null, 'no enemy in reach (Vision quest)'); return; }
      if (R.squeeze && near && dist(near) <= 1 && Math.random() < 0.9) {
        const reach = process.env.SWARM_EVERY === '1' && pair ? (R.everySqueeze || 1) : 1;
        const t = enemies.find(e => dist(e) <= 1 && alive.some(o => o.peer_id !== e.peer_id && hexDistance(hx(o), hx(e)) <= reach)) || near;
        castPair(sIdx, t.peer_id, t === near ? 'adjacent enemy' : 'an enemy with a unit beside it (squeeze)'); return;
      }
      if (R.everyPossessSummon) {
        const mine = alive.find(p => (p.owner_peer_id === peerId || p.companion_of === peerId) && dist(p) <= R.everyPossessSummon);
        if (pair && mine) { castPair(sIdx, null, `my summon ${mine.name || mine.peer_id.slice(0, 12)} within ${R.everyPossessSummon}`); return; }
        held.add(id);
      }
      if (R.resurrect && R.everyReviveRange) {
        // the raise takes the nearest fallen unit — so only when the nearest one is a creature 2+ hexes off (the ∀ reach)
        const fallen = [...a.peers.values()].filter(p => p.peer_id !== peerId && (p.life ?? 1) <= 0 && Number.isInteger(p.tile_q)).sort((x, y) => dist(x) - dist(y));
        const dead = fallen[0] && fallen[0].creature_id && dist(fallen[0]) >= 2 && dist(fallen[0]) <= R.everyReviveRange ? fallen[0] : null;
        if (pair && dead) { castPair(sIdx, dead.peer_id, `fallen ${dead.name || dead.creature_id} ${dist(dead)} hexes off`); return; }
        held.add(id);
      }
    }
    const prefIdx = PREFS.length ? a.hand.findIndex(c => isEffect(c) && PREFS.includes(c.effect_id) && !held.has(c.effect_id)) : -1;
    const effIdx = prefIdx >= 0 ? prefIdx : a.hand.findIndex(c => isEffect(c) && !held.has(c.effect_id));
    // Stat buys (Summoning, Golems, Elementals): start whenever an enemy is in sight.
    // Resurrect only with a fallen unit or an ally next to me (else it has nothing to aim at).
    const nextToMe = [...a.peers.values()].filter(p => p.peer_id !== peerId && Number.isInteger(p.tile_q) && dist(p) <= 1);
    const canRaise = nextToMe.some(p => (p.life ?? 1) <= 0 || (sideOf(p.alliance) === sideOf(me.alliance) && p.life > 0));
    const sumIdx = a.hand.findIndex(c => isEffect(c) && (c.effect_types || []).includes('stat_buy') && !held.has(c.effect_id) && (!EFFECT_RULES[c.effect_id]?.resurrect || canRaise));
    if (sumIdx >= 0 && near && Math.random() < 0.5) {
      const p = slotOf('P');
      const dead = nextToMe.find(p => (p.life ?? 1) <= 0);
      queue(p >= 0 ? p : 'EMPTY', skillsFor('P'), null, sumIdx);
      send({ kind: 'target', target: (EFFECT_RULES[a.hand[sumIdx].effect_id]?.resurrect && dead) ? dead.peer_id : near.peer_id }); send({ kind: 'lock' });
      a.summons = (a.summons || 0) + 1;
      return;
    }
    // A channel just cast (Harm, The Void, …): hold the Posture a couple of actions so it ticks
    // instead of breaking on the next move (general_ux_channeling).
    if (a.holdFor > 0) {
      a.holdFor--;
      const p = slotOf('P');
      queue(p >= 0 ? p : 'EMPTY', skillsFor('P'));
      if (near) send({ kind: 'target', target: near.peer_id });
      send({ kind: 'lock' });
      return;
    }
    const castEffect = (idx) => {
      const p = slotOf('P');
      queue(p >= 0 ? p : 'EMPTY', skillsFor('P'), null, idx);
      if ((a.hand[idx].effect_types || []).includes('channeling')) a.holdFor = 2;
      send({ kind: 'target', target: near.peer_id }); send({ kind: 'lock' });
    };
    if (near && dist(near) <= 1 && effIdx >= 0 && Math.random() < (prefIdx >= 0 ? 0.9 : 0.5)) { castEffect(effIdx); return; }
    // SWARM_PREFER_SKILL=<id> (tools/effect-gen-test.mjs): adjacent with the skill under test, play it on its own action
    // 85 % of the time, staying in contact (A / B at the enemy; M / P on the Posture or Empty Posture) — a reactive skill
    // (Dodge-like) only pays off when the enemy is in reach.
    const PREFER_SK = process.env.SWARM_PREFER_SKILL || '';
    const psIdx = PREFER_SK ? a.hand.findIndex(c => isSkill(c) && (c.skill_id || c.id) === PREFER_SK) : -1;
    if (near && dist(near) <= 1 && psIdx >= 0 && Math.random() < 0.85) {
      const code = a.hand[psIdx].requires;
      const s = code === 'A' || code === 'B' ? slotOf(code) : slotOf('P');
      if (s >= 0 || code === 'M' || code === 'P') {
        queue(s >= 0 ? s : 'EMPTY', skillsFor(...(code === 'M' || code === 'P' ? ['M', 'P'] : [code])));
        send({ kind: 'target', target: near.peer_id }); send({ kind: 'lock' });
        if (code === 'A') a.attacks++;
        return;
      }
    }
    // Set-up effects (traps, permanents, relocations — anything not aimed at a target) go out
    // while the enemy is still a few hexes off.
    const setupIdx = a.hand.findIndex(c => isEffect(c) && c.scope !== 'target' && !(c.effect_types || []).includes('stat_buy'));
    if (near && dist(near) > 1 && setupIdx >= 0 && Math.random() < 0.35) { castEffect(setupIdx); return; }
    if (near && dist(near) <= 1 && Math.random() < 0.75) {
      const s = slotOf('A') >= 0 ? slotOf('A') : slotOf('B');
      if (s >= 0) { queue(s, skillsFor(a.hand[s].code)); send({ kind: 'target', target: near.peer_id }); send({ kind: 'lock' }); a.attacks++; return; }
    }
    if (near && dist(near) <= 1) {
      // Adjacent without Attack/Block: hold the Posture (an explicit P card or
      // the Empty Posture) rather than walking into the monster's hex.
      const p = slotOf('P');
      if (p >= 0) queue(p, skillsFor('P')); else queue('EMPTY', skillsFor('M', 'P'));
      send({ kind: 'target', target: near.peer_id }); send({ kind: 'lock' });
      return;
    }
    if (!WALLS_FIRST && wallsStep()) return;   // building walls (wallsStep, defined above)
    // Hunt the nearest living monster (that is what stresses the resolver);
    // wander 3–9 hexes only when none is known.
    // Holding Resurrect with a corpse in view: walk to it (the raise needs contact).
    const corpse = a.hand.some(c => isEffect(c) && EFFECT_RULES[c.effect_id]?.resurrect)
      ? [...a.peers.values()].filter(p => p.peer_id !== peerId && (p.life ?? 1) <= 0 && Number.isInteger(p.tile_q) && dist(p) <= 8).sort((x, y) => dist(x) - dist(y))[0] : null;
    // A trap-aware class without a disable ability (a trap charge): walk onto a visible enemy trap within 8 hexes —
    // hunting monsters exercises the threat charge.
    const trapGoal = myProfile?.trapAware && !myProfile.recs.has('disable_traps') && Math.random() < 0.6 ? foeTraps.find(t => t.d >= 1 && t.d <= 8) : null;
    // Phase C raid coverage: a raid gathering near me (hand raid_status) and I am not in it → find its GateKeeper (the
    // villager whose menu offers raid_join), walk to it, join (gateWith), so later talks can invite a friend (p_raid).
    if (/gathering/.test(a.raidStatus || '') && !a.raidJoined && !a.gk && a.rounds - (a.gkProbeAt ?? -99) >= 6) {
      a.gkProbeAt = a.rounds;
      const vils = [...a.peers.values()].filter(p => p.npc_id && !p.owner_peer_id && !p.follower && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && dist(p) <= 25).sort((x, y) => dist(x) - dist(y)).slice(0, 8);
      a.gkProbe = new Set(vils.map(p => p.peer_id));
      for (const p of vils) send({ kind: 'talk', npc: p.peer_id });
    }
    const gk = a.gk && !a.raidJoined ? a.peers.get(a.gk) : null;
    const fg = a.friendGoal && a.rounds <= (a.friendGoalUntil ?? 0) ? a.peers.get(a.friendGoal) : null;
    const realmGoal = a.realmGoal ? a.realmAt : null;
    // the Dragon's stash: now and then (SWARM_STASH_WALK, per round) walk up to a village Dragon within 30 for 12 rounds
    if (!a.dragonGoal && (a.stashMoves || 0) < 8 && Math.random() < Number(process.env.SWARM_STASH_WALK ?? 0.03)) {
      const dg = [...a.peers.values()].filter(p => /_dragon$/.test(p.npc_id || '') && p.village_id && !p.owner_peer_id && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q) && dist(p) <= 30).sort((x, y) => dist(x) - dist(y))[0];
      if (dg) { a.dragonGoal = dg.peer_id; a.dragonGoalUntil = a.rounds + 12; console.log(`[swarm] ${peerId.slice(0, 14)} walking to the Dragon ${String(dg.name || dg.npc_id).slice(0, 24)} (${dist(dg)} hexes)`); }
    }
    if (a.dragonGoal && a.rounds > (a.dragonGoalUntil ?? 0)) a.dragonGoal = null;
    const dragonGoal = a.dragonGoal ? a.peers.get(a.dragonGoal) : null;
    if (fg && Number.isInteger(fg.tile_q) && dist(fg) > 2 && !gk && !(near && dist(near) <= 2)) { a.dest = { q: fg.tile_q, r: fg.tile_r }; a.friendWalks = (a.friendWalks || 0) + 1; }
    if (gk && dist(gk) <= 3 && !a.gateWith) { a.gateWith = gk.peer_id; send({ kind: 'talk', npc: gk.peer_id }); }
    if (gk && dist(gk) > 2 && Number.isInteger(gk.tile_q) && !(near && dist(near) <= 2)) { a.dest = { q: gk.tile_q, r: gk.tile_r }; a.gkWalks = (a.gkWalks || 0) + 1; }
    else if (visit && dist(visit) > 2 && (a.talkTopics || [null]).some(t => !a.talked?.has(t)) && !(near && dist(near) <= 2)) { a.dest = { q: visit.tile_q, r: visit.tile_r }; a.visitWalks = (a.visitWalks || 0) + 1; }
    else if (realmGoal && dist(realmGoal) > 2 && Number.isInteger(realmGoal.tile_q) && !(near && dist(near) <= 2)) { a.dest = { q: realmGoal.tile_q, r: realmGoal.tile_r }; a.realmWalks = (a.realmWalks || 0) + 1; }
    else if (dragonGoal && dist(dragonGoal) > 2 && !(near && dist(near) <= 2)) { a.dest = { q: dragonGoal.tile_q, r: dragonGoal.tile_r }; a.dragonWalks = (a.dragonWalks || 0) + 1; }
    else if (trapGoal) { a.dest = { q: trapGoal.q, r: trapGoal.r }; a.trapWalks = (a.trapWalks || 0) + 1; }
    // Class precondition walk (botClassPolicy goal): a building / trap, a wild monster or an enemy (classProfile).
    else if (classGoal) a.dest = { q: classGoal.q, r: classGoal.r };
    else if (corpse) a.dest = { q: corpse.tile_q, r: corpse.tile_r };
    else if (near) a.dest = { q: near.tile_q, r: near.tile_r };
    else if (!a.dest || (a.dest.q === me.tile_q && a.dest.r === me.tile_r) || Math.random() < 0.15) {
      const cands = [...a.map.tiles()].filter(t => { const d = hexDistance({ q: me.tile_q, r: me.tile_r }, t); return d >= 3 && d <= 9; });
      a.dest = cands.length ? cands[Math.floor(Math.random() * cands.length)] : null;
    }
    if (!a.dest) return;
    // 30%: an explicit Move card (with its skills) instead of the Empty Move.
    const mv = slotOf('M');
    if (mv >= 0 && Math.random() < 0.3) queue(mv, skillsFor('M'));
    else queue('EMPTY', skillsFor('M', 'P'));   // Move/Posture skills ride on Empty too
    // stuck (2026-12-30: a keep / labyrinth wall in the straight line — the peer refuses the same step every action):
    // my last move left me where I was → this one goes to the next hex of a breadth-first path
    const stuck = a.lastMoveFrom && a.lastMoveFrom.q === me.tile_q && a.lastMoveFrom.r === me.tile_r && hexDistance({ q: me.tile_q, r: me.tile_r }, a.dest) > 1;
    let to = (stuck && a.map?.seed && pathStep(a.map.seed, { q: me.tile_q, r: me.tile_r }, a.dest, 1, 2500, occNow())) || a.dest;
    if (stuck && to === a.dest) {   // no walking path: a sealed courtyard — remember it, walk somewhere else
      (a.unreach ||= new Set()).add(`${a.dest.q},${a.dest.r}`);
      const cands = [...a.map.tiles()].filter(t => { const d = hexDistance({ q: me.tile_q, r: me.tile_r }, t); return d >= 3 && d <= 9 && !a.unreach.has(`${t.q},${t.r}`); });
      if (cands.length) { a.dest = cands[Math.floor(Math.random() * cands.length)]; to = pathStep(a.map.seed, { q: me.tile_q, r: me.tile_r }, a.dest, 1, 2500, occNow()) || a.dest; }
    }
    if (stuck) a.unstuck = (a.unstuck || 0) + 1;
    a.lastMoveFrom = { q: me.tile_q, r: me.tile_r };
    send({ kind: 'target', target: { q: to.q, r: to.r } });
    send({ kind: 'lock' });
    a.moves++;
  };
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.kind === 'hello' && peerId === 'peer:attach' && m.peer_id) { a.peerId = peerId = m.peer_id; log(`attach: I am ${peerId}`); }
    if (m.kind === 'hello') { a.me = m.peer_id; a.hand = m.hand || []; if (m.map) { a.map = createKnownMap(m.map.seed, [initialBlock()]); a.map.addBlocks(m.map.blocks); } for (const p of m.peers || []) a.peers.set(p.peer_id, p); log(`  ${peerId} hello: map ${a.map.size()} hexes / ${a.map.blockCount()} blocks`); }
    if (m.kind === 'map') { if (m.map.seed !== a.map.seed) a.map = createKnownMap(m.map.seed, [initialBlock()]); a.map.addBlocks(m.map.blocks); }
    if (m.kind === 'hand' && Array.isArray(m.quest_log)) a.questLog = m.quest_log;   // quest abandon (2026-12-22)
    if (m.kind === 'hand') { if (m.perm_cast !== undefined) a.permCast = m.perm_cast || null; if (typeof m.raid_status === 'string') { if (!/gathering|marching|fight/.test(m.raid_status)) { a.raidJoined = false; a.gk = null; } a.raidStatus = m.raid_status; } a.hand = m.hand || a.hand; if (m.bonus) a.bonusMax = m.bonus.max || 0; if (m.casting !== undefined) a.casting = m.casting || null; if (m.class_state) a.classState = m.class_state; if (m.queued_class_ability !== undefined) a.queuedClass = !!m.queued_class_ability; if (Array.isArray(m.fortresses)) a.fortresses = m.fortresses; if (m.banned && typeof m.banned === 'object') a.banned = m.banned; a.risky = m.risky && typeof m.risky === 'object' ? m.risky : null; if (m.phylactery_target !== undefined) a.phylTarget = m.phylactery_target || null; if (m.queued_phylactery !== undefined) a.queuedPhyl = !!m.queued_phylactery; }
    if (m.kind === 'talk' && m.npc && m.npc === a.polNpc && !m.who) {   // the political game: one option, then done
      a.polNpc = null;
      const open = (m.topics || []).filter(t => !t.disabled && /^(pol:|det:)/.test(t.id || ''));
      const counter = open.filter(t => /^(pol:ref:|det:)/.test(t.id));
      const pick = counter[0] || open[Math.floor(Math.random() * open.length)];
      if (pick) { a.pols = (a.pols || 0) + 1; send({ kind: 'talk', npc: m.npc, topic: pick.id, bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} politics → ${String(m.name || m.npc).slice(0, 24)}: ${pick.id.replace(/:vpol:.*/, '')}`); }
      else { const shut = (m.topics || []).filter(t => t.disabled && /^pol:/.test(t.id)); if (shut.length) console.log(`[swarm] ${peerId.slice(0, 14)} politics: none open — ${String(shut[0].disabled).slice(0, 70)}`); }
    }
    if (m.kind === 'talk' && m.npc && m.npc === a.questNpc) {   // the abandon test: take the first quest offered
      a.questNpc = null;
      const qs = (m.topics || []).filter(t => !t.disabled && /^quest:/.test(t.id || ''));
      const qt = qs.find(t => /^(🌟)?📜/.test(t.ask || '')) || qs[0];   // a logged quest (📜) before a trade / hire (2026-12-23: the hand-in test)
      if (qt) { a.questsAsked = (a.questsAsked || 0) + 1; send({ kind: 'talk', npc: m.npc, topic: qt.id, bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} asks quest ${qt.id}`); }
    }
    if (m.kind === 'talk' && m.who === 'hero' && m.npc === a.parleyWith) {   // Phase C: one parley topic, then done
      // the first menu comes before their node told us its archive (p_trade "asking…"): ask again, up to 3 times
      const waiting = (m.topics || []).some(t => t.id === 'p_trade' && /^asking/.test(t.disabled || ''));
      if (waiting && (a.parleyRetry = (a.parleyRetry || 0) + 1) <= 3) { const id = m.npc; setTimeout(() => { if (a.parleyWith === id) send({ kind: 'talk', npc: id }); }, 2500); return; }
      a.parleyRetry = 0;
      const open = (m.topics || []).filter(t => !t.disabled && /^p_(raid|search|trade|pact:(alliance|empire|vassalage))$/.test(t.id)).map(t => t.id);   // + pacts between rulers (2026-12-29)
      // spread the swarm over every topic: a raid invite when I can (70%), else the topic I used least
      const used = (a.topicN ||= {});
      const least = open.length ? Math.min(...open.map(t => used[t] || 0)) : 0;
      const pool = open.filter(t => (used[t] || 0) === least);
      const forced = process.env.SWARM_PARLEY_TOPIC && open.includes(process.env.SWARM_PARLEY_TOPIC) ? process.env.SWARM_PARLEY_TOPIC : '';   // test hook
      const pick = forced || (open.includes('p_raid') && Math.random() < 0.7 ? 'p_raid' : pool[Math.floor(Math.random() * pool.length)]);
      if (pick) used[pick] = (used[pick] || 0) + 1;
      if (pick) { a.parleyWith = null; a.parleys = (a.parleys || 0) + 1; send({ kind: 'talk', npc: m.npc, topic: pick, bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} parley → ${String(m.name || m.npc).slice(0, 24)}: ${pick}`); }
      const shut = (m.topics || []).filter(t => t.disabled && /^p_/.test(t.id)).map(t => `${t.id} (${String(t.disabled).slice(0, 50)})`);
      if (shut.length) console.log(`[swarm] ${peerId.slice(0, 14)} parley: not offered — ${shut.join('; ')}`);
    }
    if (m.kind === 'talk' && !m.who && a.gkProbe?.has(m.npc)) {   // the GateKeeper of a gathering raid: its menu has raid_join
      a.gkProbe.delete(m.npc);
      if ((m.topics || []).some(t => t.id === 'raid_join')) { a.gk = m.npc; a.gkProbe = null; console.log(`[swarm] ${peerId.slice(0, 14)} raid: walking to the GateKeeper ${String(m.name || m.npc).slice(0, 24)}`); }
      if ((m.topics || []).some(t => t.id === 'raid_how' && /How goes/.test(t.ask || ''))) { a.raidJoined = true; a.gk = null; }
    }
    if (m.kind === 'talk' && m.npc === a.gateWith && !m.who) {
      a.gateWith = null;
      { const np = (m.topics || []).filter(t => !t.disabled && new RegExp(process.env.SWARM_REALM_TOPIC || "^(npact:|nconv)").test(t.id)); /* SWARM_REALM_TOPIC (2026-12-30): e.g. ^nconv */ if (np.length && (process.env.SWARM_REALM_WALK === '1' || Math.random() < 0.5)) { const t = np[Math.floor(Math.random() * np.length)]; send({ kind: 'talk', npc: m.npc, topic: t.id, bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} pact → ${String(m.name || m.npc).slice(0, 24)}: ${t.id}`); } }   // a leader signs for its village / an outpost is asked to bow (2026-12-29)
      if ((m.topics || []).some(t => t.id === 'raid_how' && /How goes/.test(t.ask || ''))) { a.raidJoined = true; a.gk = null; }
      const j = (m.topics || []).find(t => t.id === 'raid_join' && !t.disabled);
      if (j) { a.raidJoined = true; a.gk = null; a.raidJoins = (a.raidJoins || 0) + 1; send({ kind: 'talk', npc: m.npc, topic: 'raid_join', bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} raid join → ${String(m.name || m.npc).slice(0, 24)}`); }
    }
    if (m.kind === 'talk' && m.who === 'follower' && m.npc === a.cmdWith) {
      a.cmdWith = null;
      const cmd = ['cmd:hold', 'cmd:fallback', 'cmd:follow'][Math.floor(Math.random() * 3)];
      a.allyCmds = (a.allyCmds || 0) + 1; send({ kind: 'talk', npc: m.npc, topic: cmd, bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} ally command → ${cmd.slice(4)}`);
    }
    // Phase D (2026-11-29): a trap seeker's menu — hire it when it offers (a welcome hero within 2), tell my own to search ahead
    if (m.kind === 'talk' && m.role === 'trap_seeker' && !m.answer) {
      const tp = (m.topics || []).find(t => t.id === 'seek' && !t.disabled && !t.ready) || (Math.random() < 0.6 ? (m.topics || []).find(t => t.id === 'hire' && !t.disabled) : null);
      if (tp) { a.trapSeeks = (a.trapSeeks || 0) + 1; send({ kind: 'talk', npc: m.npc, topic: tp.id, bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} trap seeker → ${tp.id} (${String(m.name || m.npc).slice(0, 24)})`); }
    }
    // Phase E (2026-11-29): a Smith's menu — sometimes open its charges, then buy one item (an empty category first)
    if (m.kind === 'talk' && (m.role === 'smith' || (m.topics || []).some(t => t.id === 'charges' || String(t.id).startsWith('chg:'))) && !m.who) {
      const items = (m.topics || []).filter(t => String(t.id).startsWith('chg:') && !t.disabled);
      const open = (m.topics || []).find(t => t.id === 'charges' && !t.disabled);
      const pick = items.length ? (items.filter(t => !t.ready)[Math.floor(Math.random() * items.filter(t => !t.ready).length)] || null) : open && Math.random() < 0.5 && (a.chargeBuys || 0) < 6 ? open : null;
      if (pick) { if (items.length) a.chargeBuys = (a.chargeBuys || 0) + 1; send({ kind: 'talk', npc: m.npc, topic: pick.id, bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} smith → ${pick.id} (${String(m.name || m.npc).slice(0, 24)})`); }
    }
    // Hired builder towers (2026-11-30): the Builder I visited — mine: order a tower (a Barricade when the towers are
    // full); a village one: pay its "Hire me" when I can (peers log `hire:` / `hired builder` / `tower:`)
    if (m.kind === 'talk' && m.npc === a.builderWith && !m.answer && !m.stash) {
      a.builderWith = null;
      const tp = m.topics || [];
      const tower = tp.find(t => t.id === 'build:tower' && !t.disabled && !t.ready), wall = tp.find(t => t.id === 'build:barricade' && !t.disabled && !t.ready);
      const hire = tp.find(t => String(t.id).startsWith('quest:') && /^Hire me/.test(t.ask || '') && t.ready && !t.disabled);
      const pick = tower || (wall && Math.random() < 0.5 ? wall : null) || hire;
      if (pick) { if (pick === hire) a.builderHires = (a.builderHires || 0) + 1; send({ kind: 'talk', npc: m.npc, topic: pick.id, bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} builder → ${pick.id} (${String(m.name || m.npc).slice(0, 24)})`); }
    }
    // the Dragon's menu: withdraw when my profile keeps something here (half the time), else deposit; its popup: one card
    if (m.kind === 'talk' && m.npc === a.stashWith && !m.who) {
      if (m.stash) {
        a.stashWith = null;
        const c = (m.stash.cards || [])[0];
        if (c) { a.stashMoves = (a.stashMoves || 0) + 1; send(m.stash.mode === 'withdraw' ? { kind: 'stash_move', npc: m.npc, op: 'withdraw', dep: c.dep } : { kind: 'stash_move', npc: m.npc, op: 'deposit', card: c.card }); console.log(`[swarm] ${peerId.slice(0, 14)} dragon stash ${m.stash.mode} → ${String(c.name || c.id).slice(0, 30)}`); }
      } else if (!m.answer) {
        const out = (m.topics || []).find(t => t.id === 'stash_out' && !t.disabled), inn = (m.topics || []).find(t => t.id === 'stash_in' && !t.disabled);
        const pick = out && (!inn || Math.random() < 0.5) ? out : inn;
        if (pick) send({ kind: 'talk', npc: m.npc, topic: pick.id, bot: true });
        else { a.stashWith = null; const why = (id) => (m.topics || []).find(t => t.id === id)?.disabled || 'no topic'; console.log(`[swarm] ${peerId.slice(0, 14)} dragon: nothing to move (deposit: ${why('stash_in')}; withdraw: ${why('stash_out')})`); }
      }
    }
    if (m.kind === 'parley_ask') {   // another hero's popup: answer it after a moment, lightly random
      const yes = Math.random() < (m.ask === 'raid' ? 0.6 : 0.5);
      setTimeout(() => { send({ kind: 'parley_reply', id: m.id, yes }); a.parleyReplies = (a.parleyReplies || 0) + 1; console.log(`[swarm] ${peerId.slice(0, 14)} answers ${m.ask} from ${String(m.name || m.from).slice(0, 24)}: ${yes ? 'yes' : 'no'}`); }, 1000 + Math.random() * 3000);
    }
    if (m.kind === 'talk' && m.npc === a.agendaNpc && (a.agendaStep ?? 9) < 1) {   // 2026-12-20: decide one, or promise one
      a.agendaStep = 1;
      const ts = (m.topics || []).filter(t => !t.disabled);
      const pick = ts.find(t => /^agd:/.test(t.id) && Math.random() < 0.7) || ts.find(t => /^ag:/.test(t.id));
      if (pick) { send({ kind: 'talk', npc: m.npc, topic: pick.id }); a.agendaTalks = (a.agendaTalks || 0) + 1; console.log(`[swarm] ${peerId.slice(0, 14)} agenda: ${pick.id} with ${String(m.name || m.npc).slice(0, 24)}`); }
    }
    // the 200-turn favours (2026-12-23; TEST_FAVOUR_REP lifts the standing in a swarm): ask one favour of a menu now and
    // then, take the first card of its list; a quest giver's reward offer — the first item
    if (m.kind === 'talk' && !m.answer && !m.stash && a.rounds - (a.favourAt ?? -99) >= 6) {
      const ft = (m.topics || []).filter(t => !t.disabled && /^(fav_(forge|where_fx|where_sk|thief_task|traps)|wares_pick|erch:w+)$/.test(t.id));
      const pick = ft[Math.floor(Math.random() * ft.length)];
      if (pick && Math.random() < 0.5) { a.favourAt = a.rounds; send({ kind: 'talk', npc: m.npc, topic: pick.id, bot: true }); console.log(`[swarm] ${peerId.slice(0, 14)} favour → ${pick.id} (${String(m.name || m.npc).slice(0, 24)})`); }
    }
    if (m.kind === 'talk' && m.stash && /^(forge|where|thief)$/.test(m.stash.mode) && !m.stash.wait && (m.stash.cards || []).length) {
      const c = m.stash.cards[0];
      a.favourPicks = (a.favourPicks || 0) + 1; send({ kind: 'favour_pick', mode: m.stash.mode, npc: m.npc, id: c.id, card: c.card || null });
      console.log(`[swarm] ${peerId.slice(0, 14)} favour pick ${m.stash.mode} → ${String(c.name || c.id).slice(0, 30)}`);
    }
    if (m.kind === 'hand' && Array.isArray(m.reward_offers) && m.reward_offers.length && !(a.rewardSent ||= new Set()).has(m.reward_offers[0].qid)) {
      const o = m.reward_offers[0]; a.rewardSent.add(o.qid);
      send({ kind: 'favour_pick', mode: 'reward', qid: o.qid, id: o.ids[0] }); console.log(`[swarm] ${peerId.slice(0, 14)} reward pick ${o.tier} ${o.ids[0]}`);
    }
    if (m.kind === 'talk' && m.npc === a.talkNpc) a.talkTopics = (m.topics || []).filter(t => !t.disabled && t.id !== 'hire' && t.id !== 'bye' && !String(t.id).startsWith('build:')).map(t => t.id);
    if (m.kind === 'peers') { for (const p of m.peers || []) a.peers.set(p.peer_id, { ...(a.peers.get(p.peer_id) || {}), ...p }); if (a.selfTile && a.peers.get(a.me)) Object.assign(a.peers.get(a.me), { tile_q: a.selfTile.q, tile_r: a.selfTile.r }); }   /* attach: /status wins over the lagging list */
    if (m.kind === 'phase' && m.name === 'planning') { a.rounds++; a.queuedClass = false;setTimeout(() => plan(m.turn, m.round), 300 + Math.random() * 1500); }
  };
  ws.onerror = () => {};
  const idx = agents.findIndex(x => x.peerId === peerId);
  if (idx >= 0) agents[idx] = a; else agents.push(a);
}

// ---- 1. host ----
// AI skirmish (llm-brain.mjs) only with SWARM_AI=1: rival team + NPC builders + AI_ROLE bots; else the classic roster.
// SWARM_MODE=test-random (tools/effect-gen-test.mjs, 2026-11-23): a PRIVATE test game instead — loopback, no Door,
// no bus — with only the launcher's roster (player-1, ally-1, foe-1, foe-2); nobody joins, player-1's agent drives.
const PRIVATE_RUN = process.env.SWARM_MODE === 'test-random';
const VISIT_NPC = process.env.SWARM_VISIT_NPC || '';
// Phase C: the chance per planning phase that a bot talks to a friendly hero / its followers (SWARM_PARLEY_P, 0 = off),
// at most once every 12 rounds per bot.
const SWARM_PARLEY_P = Number(process.env.SWARM_PARLEY_P ?? 0.08);
const SWARM_PARLEY_EVERY = Math.max(1, Number(process.env.SWARM_PARLEY_EVERY ?? 12));
const rounds0 = (a) => a.rounds - (a.parleyAt ?? -99) >= SWARM_PARLEY_EVERY;
if (process.env.SWARM_ATTACH) {   // drive one existing peer (2026-12-30: the phone hero over adb forward), then stop
  log(`attach: driving the peer on :${process.env.SWARM_ATTACH} for ${minutes} min`);
  startAgent('peer:attach', Number(process.env.SWARM_ATTACH));
  // the phone's `peers` messages lag my own position by several hexes (the hero walked back and forth): read it from /status
  const at = agents[agents.length - 1];
  setInterval(async () => {
    try {
      const s = await (await fetch(`http://127.0.0.1:${process.env.SWARM_ATTACH}/status`)).json(), t = s?.entity?.tile, me = at.me && at.peers.get(at.me);
      if (Number.isInteger(t?.q)) { at.selfTile = { q: t.q, r: t.r }; if (me) { me.tile_q = t.q; me.tile_r = t.r; } }
    } catch {}
  }, 1500);
  await sleep(minutes * 60_000);
  log('attach: done'); process.exit(0);
}
if (!process.argv[4] && !PRIVATE_RUN) {
  // Published already (another clone's swarm, or a box whose logs were cleaned)? Its stale Doors would seed the joiners.
  const published = new Set(((await api('/api/dimensions').catch(() => null))?.items || []).map(x => x.dimension_name));
  const free = dimCandidates.find(n => !published.has(n) && !localUsed(n));
  if (free && free !== DIM) { log(`dimension name ${DIM} already used (Radicle / local) — hosting ${free} instead`); DIM = free; }
  else if (!free) log(`warning: ${dimCandidates.join(', ')} all used before — joiners may start from stale Doors of ${DIM}`);
}
const host = await api('/api/launch', { mode: PRIVATE_RUN ? 'test-random' : 'host', dimensionName: DIM, ai: process.env.SWARM_AI === '1' });
if (!host.ok) { console.error('host failed', host); process.exit(1); }
log(`hosted ${DIM}: player-1 on :${host.peerPort}`);
// PS: partial foreign swarms — FOREIGN_HOLDERS / FOREIGN_REFUSERS reach every peer through the launcher's env (foreign-select.mjs).
{
  const fsel = await import('../foreign-select.mjs');
  const fk = ['FORCE_FOREIGN_EFFECT', 'FORCE_FOREIGN_SKILL', 'FORCE_FOREIGN_CLASS'].filter(k => process.env[k]).map(k => `${k.slice(14).toLowerCase()} ${process.env[k].split(',').map(f => path.basename(f)).join('+')}`);   // a comma list (Test Random drafts) too
  if (fk.length) log(`foreign: ${fk.join(', ')} — holders ${(fsel.foreignHolders() || ['every peer']).join(',')}; refusers ${fsel.foreignRefusers().join(',') || 'none'}; cache ${process.env.CHAOSD6_DEFS_CACHE_ROOT ? `per peer under ${process.env.CHAOSD6_DEFS_CACHE_ROOT}` : 'shared (~/.local/share/chaosd6)'}`);
}
// NOGUN=1 reaches every peer through the launcher's env (tools/swarm-run.sh exports it before start-all.mjs).
log(`gun: ${process.env.NOGUN === '1' ? 'OFF (NOGUN=1) — clock via libp2p/bus clock frames, directory via Door + bus who' : 'on (default)'}`);
if (FORCED_CLASSES.length > 1 && FORCED_LABELS.length) log(`force-class: ${FORCED_LABELS.map((l, i) => `${l}=${FORCED_CLASSES[i % FORCED_CLASSES.length]}`).join(', ')}${process.env.FORCE_CLASS_MONSTERS === '1' ? ' (+ wild lurkers by label hash)' : ''}`);
else if (FORCED_CLASSES.length > 1) log(`force-class: ${FORCED_CLASSES.join(',')} by label hash (no FORCE_CLASS_LABELS — not every class is guaranteed a holder)`);
else if (FORCED_CLASSES.length === 1) log(`force-class: every peer = ${FORCED_CLASSES[0]}`);
const ports = new Map([['peer:player-1', host.peerPort], ['peer:ally-1', host.peerPort + 1], ['peer:foe-1', host.peerPort + 2], ['peer:foe-2', host.peerPort + 3]]);
await sleep(3000);
startAgent('peer:player-1', host.peerPort);

// ---- 2. wait until the Doors are on Radicle, then join the rest ----
for (let i = 0; !PRIVATE_RUN && i < 40; i++) {
  const d = await api('/api/dimensions');
  const mine = (d.items || []).find(x => x.dimension_name === DIM);
  if (mine && mine.doors?.length >= 1) { log(`Doors published (${mine.doors.length})`); break; }
  await sleep(5000);
}
// Monsters the bots meet (foe-1 is always the Ruinous Minotaur — natural Earthquake). SWARM_MONSTERS=mon_a,mon_b[,…]
// pins M-Foe3 / M-Foe4 (and adds M-Foe5…); by default M-Foe3 rotates per run over the monsters with a natural permanent
// (rule_monster_natural_permanents) and M-Foe4 is the Tangle Spider (natural Creation).
const NATURAL_POOL = ['mon_etherium_abomination', 'mon_rakewalk_gargantuan', 'mon_bant_battlemage_3p', 'mon_angel_of_mercy', 'mon_selftower_sphynx', 'mon_greater_basilisk', 'mon_nacatl_hunt_pride', 'mon_loxodon_mystic', 'mon_infectious_horror', 'mon_summit_apes'];
const SWARM_MONSTERS = (process.env.SWARM_MONSTERS || '').split(',').map(x => x.trim()).filter(Boolean);
if (!SWARM_MONSTERS[0]) SWARM_MONSTERS[0] = NATURAL_POOL[Math.floor(Date.now() / 60000) % NATURAL_POOL.length];
if (!SWARM_MONSTERS[1]) SWARM_MONSTERS[1] = 'mon_tangle_spider_2b';
log(`monsters: foe-1 mon_ruinous_minotaur, foe-2 mon_ridge_runnet_3a, ${SWARM_MONSTERS.map((m, i) => `M-Foe${3 + i} ${m}`).join(', ')}`);
const joins = [
  { label: 'P-Agent2', side: 'player', characterId: 'char_oran_rief' },
  { label: 'P-Agent3', side: 'player', characterId: 'char_cynder_pyromancer' },
  { label: 'P-Agent4', side: 'player', characterId: 'char_rhox_bodyguard' },
  { label: 'P-Agent5', side: 'player', characterId: 'char_godtracker_jund' },
  { label: 'M-Foe3',   side: 'npc_b',  creatureId: SWARM_MONSTERS[0] },
  { label: 'M-Foe4',   side: 'npc_b',  creatureId: SWARM_MONSTERS[1] },
  ...SWARM_MONSTERS.slice(2).map((creatureId, i) => ({ label: `M-Foe${5 + i}`, side: 'npc_b', creatureId })),
];
// TEAM_C=1: one human-driven bot on the third team (hostile to A and B).
if (process.env.TEAM_C === '1') joins.push({ label: 'C-Agent6', side: 'player_c', characterId: 'char_akki_coalfinger' });
// TEAM_D=1: one human-driven bot on the fourth team (player_d, hostile to A, B and C — user ruling 2026-11-15).
if (process.env.TEAM_D === '1') joins.push({ label: 'D-Agent7', side: 'player_d', characterId: 'char_oran_rief' });
for (const j of PRIVATE_RUN ? [] : joins) {
  let base = launcher;
  if (launcherC && j.label === 'P-Agent5') {
    // The other identity only sees the dimension once the seeds have replicated our Doors.
    for (let i = 0; i < 24; i++) {
      const d = await api('/api/dimensions', null, launcherC).catch(() => ({}));
      if ((d.items || []).some(x => x.dimension_name === DIM && x.doors?.length)) { base = launcherC; break; }
      await sleep(5000);
    }
    log(base === launcherC ? `launcher C sees ${DIM} — joining ${j.label} through it` : `launcher C never saw ${DIM}; joining ${j.label} through A`);
  }
  const out = await api('/api/launch', { mode: 'join', dimensionName: DIM, doorId: null, placement: j.side === 'player' ? 'nearby' : 'random', ...j, entityName: j.label }, base)
    .catch(e => ({ ok: false, error: `${e.message} (${e.cause?.code || 'no code'})` }));   // a busy launcher's headers timeout must not kill the driver
  if (!out.ok) { console.error('join failed', j.label, out.error); continue; }
  ports.set(`peer:${j.label}`, out.peerPort);
  log(`joined ${j.label} (${j.side}) at (${out.startTile.q},${out.startTile.r}) on :${out.peerPort}${base === launcherC ? ' via launcher C' : ''}`);
  await sleep(1500);
  if (j.side === 'player' || j.side === 'player_c' || j.side === 'player_d') startAgent(`peer:${j.label}`, out.peerPort);
}
log(`agents driving: ${agents.map(a => a.peerId).join(', ')}`);

// ---- 4. audit ----
async function audit(label) {
  const snaps = new Map();
  for (const [id, port] of ports) { const s = await status(port); if (s) snaps.set(id, s); }
  let mismatches = [], mapSizes = new Map(), alive = 0, regions = [];
  for (const [id, s] of snaps) {
    mapSizes.set(id, s.map?.tiles);
    regions.push(s.region?.strong?.length ?? '?');
    if (s.entity.life > 0) alive++;
    for (const [oid, os] of snaps) {
      if (oid === id) continue;
      const v = (os.peers || []).find(p => p.peer_id === id);
      if (!v) { mismatches.push(`${oid} has no entry for ${id}`); continue; }
      if (v.tile_q !== s.entity.tile.q || v.tile_r !== s.entity.tile.r || v.life !== s.entity.life)
        mismatches.push(`${oid} sees ${id} at (${v.tile_q},${v.tile_r}) hp${v.life}, truth (${s.entity.tile.q},${s.entity.tile.r}) hp${s.entity.life}`);
    }
  }
  const turns = [...snaps.values()].map(s => `${s.turn}.${s.round}`);
  const sizes = [...new Set(mapSizes.values())];
  log(`[${label}] peers up ${snaps.size}/${ports.size}, alive ${alive}, clocks ${[...new Set(turns)].join('|')}, map sizes ${sizes.join('|')}, strong-region sizes ${regions.join(',')}, view mismatches ${mismatches.length}`);
  for (const m of mismatches.slice(0, 6)) log('   ', m);
  return { mismatches, sizes };
}

const endAt = Date.now() + minutes * 60_000;
// SWARM_SHADOW=1 (rule_hero_shadow, 2026-11-16): a third of the way in, one bot hero's game "closes" — its peer
// process is SIGKILLed (SWARM_SHADOW_LABEL, default P-Agent4) and its agent stops. After the silence (SHADOW_MS,
// 120 s unless the launcher env shortens it) one live hero's game starts its shadow; the log scan counts them.
const SHADOW_KILL = process.env.SWARM_SHADOW === '1' ? (process.env.SWARM_SHADOW_LABEL || 'P-Agent4') : null;
const shadowKillAt = Date.now() + minutes * 60_000 / 3;
let shadowKilled = false;
function killHeroPeer(label) {
  for (const pid of fs.readdirSync('/proc').filter(d => /^\d+$/.test(d))) {
    try {
      if (!fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('peer.mjs')) continue;
      const env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
      if (env.includes(`PEER_LABEL=${label}`) && env.includes(`DIM_NAME=${DIM}`) && !env.some(e => e.startsWith('SHADOW_OF=') && e.length > 10)) { process.kill(Number(pid), 'SIGKILL'); return Number(pid); }
    } catch {}
  }
  return null;
}
while (Date.now() < endAt) {
  await sleep(30_000);
  if (SHADOW_KILL && !shadowKilled && Date.now() >= shadowKillAt) {
    shadowKilled = true;
    const ag = agents.find(a => a.peerId === `peer:${SHADOW_KILL}`);
    if (ag) { try { ag.ws.onclose = null; ag.ws.close(); } catch {} agents.splice(agents.indexOf(ag), 1); }
    ports.delete(`peer:${SHADOW_KILL}`);
    const pid = killHeroPeer(SHADOW_KILL);
    log(`shadow test: ${SHADOW_KILL} ${pid ? `killed (pid ${pid})` : 'not found'} — its shadow should stand in after the silence`);
  }
  await audit('live');
}
for (const a of agents) { try { a.ws.onclose = null; a.ws.close(); } catch {} }
log(`agents stopped: ${agents.map(a => `${a.peerId.replace('peer:', '')} rounds ${a.rounds} moves ${a.moves} attacks ${a.attacks} skills ${a.skillsPlayed} trances ${a.trances} effects ${a.effectsCast || 0} hastes ${a.hastes || 0} summons ${a.summons || 0} continued ${a.continued || 0} class-uses ${a.classUses || 0} class-strikes ${a.classStrikes || 0} class-recasts ${a.classRecasts || 0} class-walks ${a.classWalks || 0} trap-walks ${a.trapWalks || 0} invis-casts ${a.invisCasts || 0} invis-moves ${a.invisMoves || 0} invis-breaks ${a.invisBreaks || 0} natural-strikes ${a.natStrikes || 0} tower-walks ${a.towerWalks || 0} visit-walks ${a.visitWalks || 0} talks ${a.talks || 0}`).join('; ')}`);
await sleep(20_000);
const fin = await audit('settled');

// ---- 5. log scan ----
const dirs = [path.join(here, '..', 'logs', slug(DIM))];
if (process.env.LOGS_C) dirs.push(path.join(process.env.LOGS_C, slug(DIM)));
const counts = {};
for (const dir of dirs) for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
  if (!f.endsWith('.log') || f.endsWith('.ui.log')) continue;
  const txt = fs.readFileSync(path.join(dir, f), 'utf8');
  const c = k => (txt.match(k) || []).length;
  counts[f] = { divergence: c(/STATE DIVERGENCE/g), heal: c(/mesh heal:/g), relink: c(/closed — will re-dial/g), catchup: c(/clock catch-up/g), uncaught: c(/UNCAUGHT|UNHANDLED/g), died: c(/DIED at/g), mapBlocks: c(/map \+/g), mapSync: c(/map sync/g), natural: c(/\] natural /g), shadow: c(/\] shadow: /g) };
  const gs = [...txt.matchAll(/gossip state: topics=\d+ totalPeers=(\d+) subscribersOnStrong=(\d+)/g)].at(-1);
  counts[f].lastPubsubPeers = gs ? `${gs[2]}/${gs[1]}` : '?';
  const bus = [...txt.matchAll(/bus: (\d+)\/(\d+) relays, sent (\d+), received (\d+)/g)].at(-1);
  counts[f].bus = bus ? `sent ${bus[3]} rx ${bus[4]} (${bus[1]}/${bus[2]} relays)` : '?';
}
console.table(counts);
// Awake (FORCE_EFFECTS=<the surgery 'awake' effect>): bot casts / clicked, and the resolver's move lines across every peer log.
{
  let units = 0, blds = 0, dropped = 0, fizzled = 0;
  for (const dir of dirs) for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.log') || f.endsWith('.ui.log')) continue;
    const txt = fs.readFileSync(path.join(dir, f), 'utf8');
    units += (txt.match(/\] awake: \S+ moves (itself|\S+) to \(/g) || []).length;
    blds += (txt.match(/\] awake: \S+ moves the .* → \(/g) || []).length;
    dropped += (txt.match(/\] awake: .* dropped/g) || []).length;
    for (const id of Object.keys(EFFECT_RULES).filter(x => EFFECT_RULES[x]?.surgery === 'awake')) fizzled += txt.split(`cast ${id} fizzled`).length - 1;
  }
  const casts = agents.reduce((s, a) => s + (a.awakeCasts || 0), 0);
  if (casts || units || blds) log(`awake: bot casts ${casts} (clicked ${agents.reduce((s, a) => s + (a.awakePicks || 0), 0)}) · unit moves ${units} / building moves ${blds} (lines, all peers) · dropped ${dropped} · fizzled (caster) ${fizzled}`);
}
// Swaps (Manipulator): every peer logs `<class>: <A> forces <B> to swap <old>→<new>`.
{
  const seen = new Map();   // swap text → number of peer logs that carry it
  for (const dir of dirs) for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.log') || f.endsWith('.ui.log')) continue;
    for (const m of new Set([...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/\] \S+: (\S+ forces \S+ to swap \S+)/g)].map(x => x[1]))) seen.set(m, (seen.get(m) || 0) + 1);
  }
  if (seen.size) log(`swaps: ${seen.size} distinct (${[...seen].slice(0, 6).map(([k, n]) => `${k} ×${n} logs`).join('; ')})`);
}
// Invisibility (FORCE_EFFECTS=<a `hides` effect>): landed / shown (every peer) / broken (holder) / area hits.
{
  const inv = { up: 0, shows: 0, broken: 0, area: 0 };
  for (const dir of dirs) for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.log') || f.endsWith('.ui.log')) continue;
    const txt = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const id of Object.keys(EFFECT_RULES).filter(x => EFFECT_RULES[x]?.hides)) inv.up += txt.split(`permanent ${id} up`).length - 1;
    inv.shows += (txt.match(/invisibility: \S+ shows itself/g) || []).length;
    inv.broken += (txt.match(/invisibility broken:/g) || []).length;
    inv.area += (txt.match(/area hits the invisible/g) || []).length;
  }
  if (inv.up || inv.shows) log(`invisibility: ${inv.up} landed, ${inv.shows} show-lines (all peers), ${inv.broken} broken (holder), ${inv.area} area hits`);
}
// Fortress stat buy + what the building / trap classes left on the map (2026-11-14; BOT_FORTRESS=1). Per class: the
// [class-event] counts below.
{
  const k = { banked: 0, broken: 0, trapVision: 0 };
  for (const dir of dirs) for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.log') || f.endsWith('.ui.log')) continue;
    const txt = fs.readFileSync(path.join(dir, f), 'utf8');
    k.banked += (txt.match(/\] fortress bld:\S+: banked/g) || []).length;
    k.broken += (txt.match(/\] fortress bld:\S+ broken/g) || []).length;
    k.fzTokens = (k.fzTokens || 0) + (txt.match(/\] fortress bld:\S+ broken .* bonus token \+\d+ \(elem_/g) || []).length;
    k.fzTokenLost = (k.fzTokenLost || 0) + (txt.match(/\] my stat \S+#fz\d+ (destroyed|taken) by /g) || []).length;
    k.made = (k.made || 0) + (txt.match(/\] building made: /g) || []).length;
    k.trapVision += (txt.match(/seeker vision: /g) || []).length;
  }
  log(`fortress: bot stat-buys ${agents.reduce((s, a) => s + (a.fortressBuys || 0), 0)}, banked ${k.banked}, broken ${k.broken} (bonus tokens ${k.fzTokens || 0}, destroyed by Rule 24 ${k.fzTokenLost || 0}) · tile picks (bot) ${agents.reduce((s, a) => s + (a.animatorPicks || 0), 0)} · building-made lines (all peers) ${k.made || 0} · trap-vision lines ${k.trapVision}`);
}
// Per class (2026-11-15): who held it (every agent's peer view + the agent itself), bot uses and skip reasons
// (botClassPolicy), the clicker's own `class class_x:` lines and the [class-event] kinds across every peer log.
{
  const holders = new Map();   // label → class id
  for (const a of agents) {
    for (const p of a.peers.values()) if (p?.peer_id && p.class_id) holders.set(p.peer_id.replace('peer:', ''), p.class_id);
    if (a.classState?.class_id) holders.set(a.peerId.replace('peer:', ''), a.classState.class_id);
  }
  const bots = new Set(agents.map(a => a.peerId.replace('peer:', '')));
  const txts = [];
  for (const dir of dirs) for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (f.endsWith('.log') && !f.endsWith('.ui.log')) txts.push(fs.readFileSync(path.join(dir, f), 'utf8'));
  const n = (re) => txts.reduce((s, t) => s + (t.match(re) || []).length, 0);
  const events = {};   // class → kind → lines (all peers)
  for (const tx of txts) for (const m of tx.matchAll(/\[class-event\] (\{[^\n]*\})/g)) { try { const e = JSON.parse(m[1]); ((events[e.class] ||= {})[e.kind] = (events[e.class][e.kind] || 0) + 1); } catch {} }
  const classes = [...new Set([...FORCED_CLASSES, ...agents.map(a => a.classState?.class_id).filter(Boolean)])].sort();
  log(`force-class actual: ${[...holders].sort((x, y) => x[0].localeCompare(y[0])).map(([l, c]) => `${l}${bots.has(l) ? '*' : ''}=${c.replace('class_', '')}`).join(', ')} (* = bot-driven)`);
  for (const cid of classes) {
    const short = cid.replace('class_', '');
    const who = [...holders].filter(([, c]) => c === cid).map(([l]) => `${l}${bots.has(l) ? '*' : ''}`);
    const uses = agents.reduce((s, a) => s + (a.classUseBy?.[cid] || 0), 0);
    const skips = {};
    for (const a of agents) for (const [k, v] of Object.entries(a.classSkip || {})) if (k.startsWith(`${short}:`)) skips[k.slice(short.length + 1)] = (skips[k.slice(short.length + 1)] || 0) + v;
    const fired = n(new RegExp(`\\] class ${cid}: `, 'g'));
    const ev = Object.entries(events[cid] || {}).sort().map(([k, v]) => `${k}=${v}`).join(' ');
    log(`class ${short}: holders ${who.join(',') || 'none'} · bot uses ${uses} · class skip ${Object.entries(skips).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k}=${v}`).join(' ') || '-'} · fired (clicker log) ${fired}${ev ? ` · events (all peers) ${ev}` : ''}`);
  }
}
const divergences = Object.values(counts).reduce((s, c) => s + c.divergence, 0);

// ---- 6. tape scan: did skills / Battle Trance actually get played? ----
// The host's hashgraph tape holds every envelope it saw (own + received). Only
// rows after the last evt_genesis belong to this run of the dimension.
try {
  const tape = path.join(here, '..', 'sessions', DIM, 'hashgraph.jsonl');
  // swarm-run.sh caps the tape (TAPE_MAX_BYTES): the older part, if rotated, is in hashgraph.1.jsonl.
  const older = tape.replace(/\.jsonl$/, '.1.jsonl');
  const rows = ((fs.existsSync(older) ? fs.readFileSync(older, 'utf8') + '\n' : '') + fs.readFileSync(tape, 'utf8')).split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const gi = rows.map((r, i) => r.type === 'evt_genesis' ? i : -1).filter(i => i >= 0).at(-1) ?? 0;
  const run = rows.slice(gi);
  const reveals = run.filter(r => r.type === 'evt_action_reveal');
  const withSkills = reveals.filter(r => Array.isArray(r.payload?.skills) && r.payload.skills.length);
  const trances = reveals.filter(r => r.payload?.action === 'BT');
  const perSkill = {};
  for (const r of withSkills) for (const s of r.payload.skills) perSkill[s] = (perSkill[s] || 0) + 1;
  const hashesWithDmg = run.filter(r => r.type === 'evt_state_hash' && (r.payload?.damage_applied || []).length).length;
  log(`tape: ${reveals.length} reveals, ${withSkills.length} with skills, ${trances.length} Battle Trance (${trances.map(r => `${r.actor_peer_id.replace('peer:', '')}:${(r.payload.trance || []).join('|')}`).slice(0, 8).join(' ')}), ${hashesWithDmg} state hashes with damage`);
  log(`tape skills: ${Object.entries(perSkill).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k.replace('skill_', '')}=${v}`).join(' ') || 'none'}`);
} catch (e) { log(`tape scan skipped: ${e.message}`); }
log(`RESULT: ${fin.mismatches.length} settled view mismatches, ${fin.sizes.length === 1 ? 'map consistent' : 'MAP SIZES DIFFER ' + fin.sizes.join('|')}, ${divergences} state divergences logged`);
process.exit(0);
