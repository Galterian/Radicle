// Player profiles (user ruling 2026-11-13). A profile is the player's list of
// characters + their team, kept in the app's private data folder:
//   desktop (WSL2 / Linux)  $XDG_DATA_HOME/chaosd6/profile.json  (default ~/.local/share/chaosd6)
//   mobile                  $CHAOSD6_USER_DATA_DIR/profile.json   (Godot user://data)
//   override                $CHAOSD6_PROFILE_DIR (tests)
// Later the profile moves to Radicle; until then this file is the only copy.
//
// A character:
//   { id, name, created_at, team, locked,
//     base_character   data/characters.json id the peer reads the rest of the data from
//     stats            { vitality, world, matter, will } — Σ = 40, each 1..30
//     class_id         data/classes.json id, or a foreign class id with
//     class_ref        its handshake ref {id, sha256, libs, …} (CH: a player-branch class of chaosD6-Classes)
//     resources        { kind: 'character'|'creature', id } — the Warlords III Battlecry unit whose
//                      sprites / portrait / sounds this character uses; or { kind: 'wbc3', id: 'wbc3:<Race>/<Unit>' }
//                      (user 2026-12-01): any WBC3 hero / unit of js/wbc3_units.json — its LOOK (sprites) and RACE only
//     race             the WBC3 race a 'wbc3' look gives (set by createCharacter from the catalog, not the client)
//     combo            3 letters of A/B/M/P with at least two A/B (BAM, APB, AMA …)
//     actions          { A, B, M, P } — action cards in the deck (any count)
//     cards            [{ uid, kind: 'skill'|'effect', id, where: 'deck'|'archive', from?, ref?, source? }]
//                      ref: a FOREIGN (player-branch) card's handshake ref {id, sha256, libs, repo?, branch?, commit?,
//                      name?, verdict?} (FXG) — the peer rebuilds it from the content cache / a fetch; source = ref (UI badge)
//     deaths, kills, quests_abandoned }   (quests_abandoned: user 2026-12-22, countQuestAbandoned)
// Created: 4 random skills + 10 random effects; the player edits stats, class and resources
// once, then `locked` — afterwards only the deck (actions, deck vs archive) can change.
// Deck = Σ actions + cards in the deck, at least DECK_MIN.
// Death (user ruling 2026-11-13): the dead character drops one random non-action card from its
// deck (from the profile — future games lose it); it goes to the killer's archive.
const ENV = globalThis.__chaosUnitEnv?.get(new URL(import.meta.url).search) ?? process.env;   // team peers T1a: a unit in a unit-host.mjs isolate reads its own env
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { playableEffects, EFFECT_RULES, builtinEffectCatalog } from './effects.mjs';
import { fancyLabel } from './js/names.js';
import { readCollection } from './defs-collection.mjs';
import { SKILLS_IMPLEMENTED, NEGATING_SKILLS, TRANCE, builtinSkillCatalog } from './skills.mjs';   // S1; skill isolation: + builtinSkillCatalog
import { collectionOf, ratingOf, ratingsForUI } from './proposal-votes.mjs';
import { loadWbc3Catalog } from './wbc3-catalog.mjs';   // WBC3 look picker (user 2026-12-01)
import { WBC3_KIND, wbc3Known, wbc3RefRace } from './js/wbc3.js';   // a met / custom proposal whose votes say "needs rework" is not offered (2026-11-28)

// S1: the skills the resolver plays, the negating ones and Battle Trance come from skills.mjs (SKILL_RULES).
export const PROFILE_SKILLS = [...SKILLS_IMPLEMENTED];
const TRANCE_SKILL = TRANCE;
export const STAT_KEYS = ['vitality', 'world', 'matter', 'will'];
export const STAT_SUM = 40, STAT_MIN = 1, STAT_MAX = 30;
export const DECK_MIN = 15, ACTION_MAX = 30;
export const ACTION_CODES = ['A', 'B', 'M', 'P'];
export const SKILL_COUNT = 4, EFFECT_COUNT = 10;
// At most 6 characters, one delete per 3 days (user 2026-12-04: so a team cannot keep making fresh characters once its
// own die too often or are stripped of their usable skills / effects).
export const CHARACTER_MAX = 6, DELETE_EVERY_MS = 3 * 24 * 3600 * 1000;
export const LIMITS = { STAT_KEYS, STAT_SUM, STAT_MIN, STAT_MAX, DECK_MIN, ACTION_MAX, ACTION_CODES, SKILL_COUNT, EFFECT_COUNT, CHARACTER_MAX, DELETE_EVERY_MS };
// The last delete = the newest tombstone (they sync over Radicle, so another device's delete counts too). A character
// handed over through cryptoAnarchy (p.ca_gone, ca-bridge.mjs) leaves a tombstone too, but it is no delete.
export const lastDeleteAt = (p) => Object.entries(p?.deleted || {}).filter(([id]) => !p?.ca_gone?.[id]).reduce((a, [, t]) => (String(t) > a ? String(t) : a), '');
export function nextDeleteAt(p) { const t = Date.parse(lastDeleteAt(p)); return Number.isFinite(t) ? t + DELETE_EVERY_MS : 0; }

// ---------------------------------------------------------------------------------------------
// Storage
export function profileDir() {
  if (ENV.CHAOSD6_PROFILE_DIR) return ENV.CHAOSD6_PROFILE_DIR;
  if (ENV.CHAOSD6_USER_DATA_DIR) return ENV.CHAOSD6_USER_DATA_DIR;
  return path.join(ENV.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'chaosd6');
}
export const profilePath = () => path.join(profileDir(), 'profile.json');

const emptyProfile = () => ({ version: 1, team_name: '', team_order: [], characters: [] });
export function loadProfile(file = profilePath()) {
  let p;
  try { p = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { p = emptyProfile(); }
  p.version ??= 1; p.team_name ??= ''; p.characters ??= []; p.team_order ??= [];
  // The order holds every character exactly once (new ones at the end).
  const ids = new Set(p.characters.map(c => c.id));
  p.team_order = p.team_order.filter((id, i, a) => ids.has(id) && a.indexOf(id) === i);
  for (const c of p.characters) if (!p.team_order.includes(c.id)) p.team_order.push(c.id);
  // Benched (user 2026-12-04): kept in the order, left out of "Test my team" / "Join my team".
  p.team_out = (Array.isArray(p.team_out) ? p.team_out : []).filter((id, i, a) => ids.has(id) && a.indexOf(id) === i);
  for (const c of p.characters) {
    c.team = p.team_name;
    // Taken before the "new" mark existed: still unseen.
    for (const x of c.cards || []) if (x.from && x.new === undefined) x.new = true;
  }
  return p;
}
export const newCardCount = (c) => (c?.cards || []).filter(x => x.new).length;
export function saveProfile(p, file = profilePath()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(p, null, 2));
  fs.renameSync(tmp, file);   // atomic: a peer and the launcher may both write
}
// Read-modify-write in one go (peers write on death / kill while the launcher may be open).
// Every character the edit changed gets rev+1 / updated_at: the Radicle sync (profile-radicle.mjs) merges
// devices per character by them.
export function updateProfile(fn, file = profilePath()) {
  const p = loadProfile(file);
  const before = new Map(p.characters.map(c => [c.id, JSON.stringify(c)]));
  const out = fn(p);
  const now = new Date().toISOString();
  for (const c of p.characters) {
    if (before.get(c.id) === JSON.stringify(c)) continue;
    c.rev = (c.rev | 0) + 1; c.updated_at = now;
  }
  saveProfile(p, file);
  return out;
}
export const characterOf = (p, id) => p.characters.find(c => c.id === id) || null;
// A whole character registered as tradeable in cryptoAnarchy (c.ca_char, ca-bridge.mjs; user 2026-12-26) is held for
// whoever trades for it: it plays no game until it is turned off again (or handed over and gone).
export const caHeld = (c) => !!c?.ca_char;
export const caHeldWhy = (c) => `${c.name} is registered as tradeable in cryptoAnarchy — turn it off in its Edit first`;
export const topCharacter = (p) => [characterOf(p, p.team_order[0]), ...p.team_order.map(id => characterOf(p, id)), ...p.characters].find(c => c && !caHeld(c)) || null;
// The team in priority order (top first), `n` of them — without the benched ones (p.team_out) and the held ones.
export const teamCharacters = (p, n = Infinity) => p.team_order.filter(id => !(p.team_out || []).includes(id)).map(id => characterOf(p, id)).filter(c => c && !caHeld(c)).slice(0, n);
// The team the start menu chose (user 2026-12-04: the order without the greyed ones — benched, or in another
// dimension): launch bodies carry its ids, top first. null when the body has none (older menus: teamCharacters).
export const chosenCharacters = (p, ids) => Array.isArray(ids) && ids.length
  ? ids.map(String).filter((id, i, a) => a.indexOf(id) === i).map(id => characterOf(p, id)).filter(c => c && !caHeld(c)) : null;

// ---------------------------------------------------------------------------------------------
// Catalogue (what a character may be made of) — from data/*.json, active versions only.
function pickActive(entry) {
  const live = (entry.versions || []).filter(v => v.status !== 'rejected' && v.status !== 'superseded');
  live.sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
  const v = live[0] ?? entry.versions?.[0];
  return { id: entry.id, name: entry.name, tags: entry.tags || [], data: v?.data || {}, resources: entry.resources || null,
    source: entry.source || v?.data?.source || null };   // chaosD6-Effects / chaosD6-Skills provenance (js/effect_source.js contract)
}
const _catalogs = new Map();
export function loadCatalog(dataDir) {
  if (_catalogs.has(dataDir)) return _catalogs.get(dataDir);
  const read = (n) => Object.fromEntries(readCollection(dataDir, n).entries.map(e => [e.id, pickActive(e)]));   // split A: creatures from the GameModels catalog
  const characters = read('characters'), creatures = read('creatures'), classes = read('classes'), skills = Object.fromEntries(builtinSkillCatalog().entries.map(e => [e.id, pickActive(e)])), effects = Object.fromEntries(builtinEffectCatalog().entries.map(e => [e.id, pickActive(e)]));   // F9 / skill isolation: effect + skill cards = definitions
  const portraitOf = (r) => r?.portrait?.path || r?.sprites?.info?.path || null;
  const soundOf = (r) => r?.sounds?.select?.[0]?.path || r?.sounds?.ready?.[0]?.path || r?.sounds?.order?.[0]?.path || null;
  // every voice line of the unit (user 2026-11-23: ▶ plays them one after another, click again and again)
  const soundsOf = (r) => ['select', 'ready', 'order'].flatMap(k => (Array.isArray(r?.sounds?.[k]) ? r.sounds[k] : []).filter(s => s?.path).map(s => ({ path: s.path, kind: k, ...(s.quote ? { line: String(s.quote) } : {}) })));
  const units = [
    ...Object.values(characters).map(e => ({ kind: 'character', ...e })),
    ...Object.values(creatures).map(e => ({ kind: 'creature', ...e })),
  ].filter(e => e.resources?.sprites && Object.keys(e.resources.sprites).length)
    .map(e => ({ kind: e.kind, id: e.id, name: e.name, unit: e.resources.wbc3_name || e.name, race: e.resources.wbc3_race || '', portrait: portraitOf(e.resources), sound: soundOf(e.resources), sounds: soundsOf(e.resources), idle: e.resources.sprites.idle?.path || null }));
  const cat = {
    characters, creatures, classes, skills, effects, units, wbc3: loadWbc3Catalog(),
    skillIds: PROFILE_SKILLS.filter(id => skills[id]),
    effectIds: playableEffects(effects).sort(),
  };
  _catalogs.set(dataDir, cat);
  return cat;
}
// The catalogue as the UI needs it (small). `p` (the profile): its team's published custom classes join the class list
// (user 2026-11-23: a new character may take one; custom: true + the ref the peer boots it from + its unit voice).
// Met classes (user 2026-11-28: "you will be able to create a character of those classes"): met: true, same shape.
// `file` (the profile file) finds the players' vote collections: a class version that needs rework is left out.
export const reworkOf = (kind, ref, file = '') => { try { const a = collectionOf({ ...ref, kind }, file); return a.review ? a : null; } catch { return null; } };
export function catalogForUI(cat, p = null, { file = '' } = {}) {
  const own = new Set(customClassesOf(p).map(x => x.id));
  return {
    limits: LIMITS,
    classes: [...Object.values(cat.classes).map(c => ({ id: c.id, name: c.name, text: c.data.text || '', kind: c.data.ability_kind || '', colors: c.data.colors || [] })),
      ...customClassesOf(p).filter(x => !cat.classes[x.id]).map(x => ({ id: x.id, name: x.name, text: x.text, kind: x.kind, colors: x.colors, custom: true, ref: x.ref, voice: x.voice || [] })),
      ...metClassesOf(p).filter(x => !cat.classes[x.id] && !own.has(x.id) && !reworkOf('class', x.ref, file)).map(x => ({ id: x.id, name: x.name, text: x.text, kind: '', colors: [], met: true, from: x.from || '', ref: x.ref, voice: [] }))],
    units: cat.units,
    // The flags the in-game hand shows (peer.mjs makeSkillCard / makeEffectCard + main.js card chips).
    skills: cat.skillIds.map(id => {
      const s = cat.skills[id];
      return { id, name: s.name, text: s.data.text || '', action_type: id === TRANCE_SKILL ? '*' : s.data.action_type || '', permanent: !!s.data.is_permanent,
        negating: NEGATING_SKILLS.has(id), point_buy_stat: s.data.point_buy_stat || null, tags: s.tags || [],
        source: s.source || null };   // chaosD6-Skills provenance (js/effect_source.js contract)
    }),
    effects: cat.effectIds.map(id => {
      const e = cat.effects[id], rule = EFFECT_RULES[id] || {};
      const types = Array.isArray(e.data.effect_types) ? e.data.effect_types : [];
      return { id, name: e.name, text: e.data.text || '', elements: e.data.element_cost || [], permanent: !!rule.permanent,
        damage: !!rule.damage, point_buy: rule.damage === 'pointbuy', instant: types.includes('instant'), channel: types.includes('channel'),
        tile_target: !!rule.tileTarget, tags: e.tags || [], source: e.source || null };
    }),
    base_characters: Object.values(cat.characters).map(c => ({ id: c.id, name: c.name })),
  };
}

// ---------------------------------------------------------------------------------------------
// Generation + validation
const uid = () => `c_${randomBytes(4).toString('hex')}`;
const pick = (list, rnd) => list[Math.floor(rnd() * list.length)];
function shuffle(list, rnd) { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

export const comboValid = (combo) => Array.isArray(combo) && combo.length === 3 && combo.every(c => ACTION_CODES.includes(c)) && combo.filter(c => c === 'A' || c === 'B').length >= 2;
export function randomCombo(rnd = Math.random) {
  for (;;) { const c = [0, 1, 2].map(() => pick(ACTION_CODES, rnd)); if (comboValid(c)) return c; }
}
export function randomStats(rnd = Math.random) {
  const s = Object.fromEntries(STAT_KEYS.map(k => [k, 4]));
  for (let left = STAT_SUM - 16; left > 0;) { const k = pick(STAT_KEYS, rnd); if (s[k] < STAT_MAX) { s[k] += 1; left -= 1; } }
  return s;
}
export const deckSize = (c) => ACTION_CODES.reduce((a, k) => a + (c.actions?.[k] | 0), 0) + (c.cards || []).filter(x => x.where === 'deck').length;

// A fresh, fully random character (not saved): the editable template of "Create a new character".
export function newDraft(cat, p = null, rnd = Math.random) {
  const unit = pick(cat.units, rnd);
  const base = cat.characters[unit.id] ? unit.id : pick(Object.keys(cat.characters), rnd);
  const combo = randomCombo(rnd);
  const skills = shuffle(cat.skillIds, rnd).slice(0, SKILL_COUNT);
  const effects = shuffle(cat.effectIds, rnd).slice(0, EFFECT_COUNT);
  const actions = { A: 2, B: 2, M: 2, P: 2 };
  for (const k of combo) actions[k] += 1;
  const taken = new Set((p?.characters || []).map(c => c.name));
  return {
    id: `pc_${randomBytes(4).toString('hex')}`, name: fancyLabel(taken, rnd), created_at: new Date().toISOString(),
    team: p?.team_name || '', locked: false, base_character: base,
    stats: randomStats(rnd), class_id: pick(Object.keys(cat.classes), rnd), resources: { kind: unit.kind, id: unit.id },
    combo, actions,
    cards: [...skills.map(id => ({ uid: uid(), kind: 'skill', id, where: 'deck' })), ...effects.map(id => ({ uid: uid(), kind: 'effect', id, where: 'deck' }))],
    deaths: 0, kills: 0,
  };
}
export function validateCharacter(c, cat) {
  const err = [];
  if (!c || typeof c !== 'object') return ['no character'];
  if (!String(c.name || '').trim()) err.push('a name is needed');
  const vals = STAT_KEYS.map(k => c.stats?.[k]);
  if (vals.some(v => !Number.isInteger(v) || v < STAT_MIN || v > STAT_MAX)) err.push(`each stat must be a whole number ${STAT_MIN}–${STAT_MAX}`);
  else if (vals.reduce((a, b) => a + b, 0) !== STAT_SUM) err.push(`the four stats must sum to ${STAT_SUM} (now ${vals.reduce((a, b) => a + b, 0)})`);
  // CH: a foreign (player-branch) class carries its handshake ref (class_ref); the peer's classes handshake checks it.
  if (!cat.classes[c.class_id] && !foreignRefOf({ id: c.class_id, ref: c.class_ref })) err.push(`unknown class ${c.class_id}`);
  // a WBC3 look (user 2026-12-01) must be in the catalog when the character is made; a created (locked) one whose ref
  // left the catalog keeps working — it is drawn with the default look (js/wbc3.js), its deck stays editable
  if (c.resources?.kind === WBC3_KIND) { if (!c.locked && !wbc3Known(cat.wbc3, c.resources.id)) err.push(`unknown WBC3 unit ${c.resources.id}`); }
  else if (!cat.units.some(u => u.kind === c.resources?.kind && u.id === c.resources?.id)) err.push('unknown unit resources');
  if (!cat.characters[c.base_character]) err.push(`unknown base character ${c.base_character}`);
  if (!comboValid(c.combo)) err.push('the combo needs 3 actions with at least two A/B');
  for (const k of ACTION_CODES) { const n = c.actions?.[k]; if (!Number.isInteger(n) || n < 0 || n > ACTION_MAX) err.push(`${k} cards: 0–${ACTION_MAX}`); }
  for (const x of c.cards || []) {
    if (!['deck', 'archive'].includes(x.where)) err.push(`card ${x.uid}: deck or archive`);
    if (foreignRefOf(x)) continue;   // FXG: a foreign card (won from a kill) is checked by the peer's handshake, not the catalogue
    if (x.kind === 'skill' ? !cat.skills[x.id] : x.kind === 'effect' ? !cat.effects[x.id] : true) err.push(`card ${x.uid}: unknown ${x.kind} ${x.id}`);
  }
  if (deckSize(c) < DECK_MIN) err.push(`the deck needs at least ${DECK_MIN} cards (now ${deckSize(c)})`);
  // the hero's comic portrait (2026-12-18): one of the comic MCP's hero portraits by id ('00'…), or none (seeded by race)
  if (c.comic_portrait != null && !/^\d{2,3}$/.test(String(c.comic_portrait))) err.push(`unknown comic portrait ${c.comic_portrait}`);
  return err;
}

// ---------------------------------------------------------------------------------------------
// Profile edits (each returns the changed profile or throws Error with a player-readable message)
const fail = (msg) => { const e = new Error(msg); e.status = 400; throw e; };
export function createCharacter(p, draft, cat, { file = '' } = {}) {
  if (p.characters.length >= CHARACTER_MAX) fail(`a team has at most ${CHARACTER_MAX} characters — delete one first (one delete per 3 days)`);
  const c = structuredClone(draft);
  c.id = c.id && !characterOf(p, c.id) ? c.id : `pc_${randomBytes(4).toString('hex')}`;
  c.name = String(c.name || '').trim().slice(0, 40);
  c.created_at ||= new Date().toISOString();
  c.deaths ??= 0; c.kills ??= 0; c.quests_abandoned ??= 0;
  for (const x of c.cards || []) x.uid ||= uid();
  // a custom class: only one the team published (profile.custom_classes), with ITS ref (not the client's)
  if (!cat.classes[c.class_id]) {
    const cc = customClassesOf(p).find(x => x.id === c.class_id) || metClassesOf(p).find(x => x.id === c.class_id);   // + a class I met in a game
    if (!cc) fail(`unknown class ${c.class_id} (a custom class must be one your team published or one you met in a game)`);
    const rw = reworkOf('class', cc.ref, file);
    if (rw) fail(`${cc.name || c.class_id} needs rework (${rw.n} test votes, mean ${rw.mean}): it can be taken again once its author updates it`);
    c.class_ref = structuredClone(cc.ref);
  } else delete c.class_ref;
  // the race comes with a WBC3 look, from the catalog (never the client's word); other looks keep the base character's
  c.locked = false;
  // (the same ref-text rule every peer applies: an "Other (no race)" look → 'none', neutral to villages)
  if (c.resources?.kind === WBC3_KIND) c.race = wbc3Known(cat.wbc3, c.resources.id) ? wbc3RefRace(c.resources.id) : undefined; else delete c.race;
  if (c.race === undefined) delete c.race;
  const err = validateCharacter(c, cat);
  if (err.length) fail(err.join('; '));
  // The template from newDraft fixes the 4 skills + 10 effects + combo; the editor may only touch
  // stats / class / resources / name / deck placement — refuse a different card set.
  if ((c.cards || []).filter(x => x.kind === 'skill').length !== SKILL_COUNT || (c.cards || []).filter(x => x.kind === 'effect').length !== EFFECT_COUNT) fail(`a new character has ${SKILL_COUNT} skills and ${EFFECT_COUNT} effects`);
  c.locked = true;
  c.team = p.team_name;
  p.characters.push(c);
  p.team_order.push(c.id);
  return p;
}
// Deck edits only: action counts and where each card sits. Stats / class / resources are locked. The comic portrait
// (2026-12-18) is only a face — it may change at any time ('' = back to the seeded one of the race).
// `seen: [uid…]` clears the "new" mark of cards taken from kills (the editor glows them until tapped).
export function editDeck(p, id, { actions, cards, seen, comic_portrait }, cat) {
  const c = characterOf(p, id) || fail('no such character');
  if (Array.isArray(seen)) for (const x of c.cards) if (seen.includes(x.uid)) x.new = false;
  if (caHeld(c) && (actions || Array.isArray(cards))) fail(caHeldWhy(c));
  if (comic_portrait !== undefined) {
    if (comic_portrait === '' || comic_portrait === null) delete c.comic_portrait;
    else if (/^\d{2,3}$/.test(String(comic_portrait))) c.comic_portrait = String(comic_portrait);
    else fail(`unknown comic portrait ${comic_portrait}`);
  }
  if (!actions && !Array.isArray(cards)) return p;
  const next = structuredClone(c);
  if (actions) for (const k of ACTION_CODES) if (actions[k] !== undefined) next.actions[k] = Number(actions[k]);
  if (Array.isArray(cards)) for (const { uid: u, where } of cards) { const x = next.cards.find(y => y.uid === u); if (x && !x.trade_hold && !x.ca && ['deck', 'archive'].includes(where)) x.where = where; }   // a card in a pending trade / in cryptoAnarchy stays put
  const err = validateCharacter(next, cat);
  if (err.length) fail(err.join('; '));
  Object.assign(c, { actions: next.actions, cards: next.cards });
  return p;
}
export function setTeam(p, { team_name, order, out }) {
  if (team_name !== undefined) p.team_name = String(team_name).trim().slice(0, 30);
  if (Array.isArray(out)) {
    const ids = new Set(p.characters.map(c => c.id));
    p.team_out = out.filter((id, i, a) => ids.has(id) && a.indexOf(id) === i);
    p.order_at = new Date().toISOString();
  }
  if (Array.isArray(order)) {
    const ids = new Set(p.characters.map(c => c.id));
    const o = order.filter((id, i, a) => ids.has(id) && a.indexOf(id) === i);
    for (const c of p.characters) if (!o.includes(c.id)) o.push(c.id);
    p.team_order = o;
    p.order_at = new Date().toISOString();
  }
  for (const c of p.characters) c.team = p.team_name;
  return p;
}
export function deleteCharacter(p, id, now = Date.now()) {
  const c0 = characterOf(p, id) || fail('no such character');
  if (caHeld(c0) || c0.cards.some(x => x.ca)) fail(`${c0.name} (or one of its cards) is registered as tradeable in cryptoAnarchy — turn it off first`);
  const next = nextDeleteAt(p);
  if (next > now) fail(`one character delete per 3 days — the next one is possible ${new Date(next).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  p.characters = p.characters.filter(c => c.id !== id);
  p.team_order = p.team_order.filter(x => x !== id);
  p.team_out = (p.team_out || []).filter(x => x !== id);
  (p.deleted ||= {})[id] = new Date().toISOString();   // tombstone: other devices drop it on sync
  return p;
}

// ---------------------------------------------------------------------------------------------
// FXG: a foreign card's ref, kept compact ({id, sha256, libs} + provenance), or null (built-in card / no valid ref).
const SHA64 = /^[0-9a-f]{64}$/;
export function foreignRefOf(x) {
  const r = x?.ref;
  if (!r || typeof r !== 'object' || r.id !== x.id || !SHA64.test(String(r.sha256 || '')) || !r.libs || typeof r.libs !== 'object') return null;
  const o = { id: r.id, sha256: r.sha256, libs: { ...r.libs } };
  for (const k of ['repo', 'branch', 'commit', 'name', 'verdict']) if (typeof r[k] === 'string' && r[k]) o[k] = r[k].slice(0, 200);
  return o;
}
// {kind, id} (+ ref for a foreign card): what a death drop / gift / profile card says about a card.
const cardRefOut = (x) => { const ref = foreignRefOf(x); return ref ? { kind: x.kind, id: x.id, ref } : { kind: x.kind, id: x.id }; };

// ---------------------------------------------------------------------------------------------
// Death / kill bookkeeping (called by peer.mjs; writes the profile file)
// The dead character loses one random non-action card from its DECK; returns it ({kind,id}) or null.
export function dropRandomDeckCard(file, charId, rnd = Math.random) {
  return updateProfile(p => {
    const c = characterOf(p, charId);
    if (!c) return null;
    c.deaths = (c.deaths | 0) + 1;
    const inDeck = c.cards.filter(x => x.where === 'deck');
    if (!inDeck.length) return null;
    const lost = pick(inDeck, rnd);
    c.cards = c.cards.filter(x => x !== lost);
    return cardRefOut(lost);   // FXG: + ref for a foreign card
  }, file);
}
// A quest the character abandoned (user 2026-12-22: "a profile rating counter of quest abandoned") → the new count.
export function countQuestAbandoned(file, charId) {
  return updateProfile(p => {
    const c = characterOf(p, charId);
    if (!c) return null;
    c.quests_abandoned = (c.quests_abandoned | 0) + 1;
    return c.quests_abandoned;
  }, file);
}
// Playtime (user 2026-12-26: the acquisition time is a resource's cryptoAnarchy anchor): the peer adds what it played
// on its profile schedule (peer.mjs playtimeTick). c.played_ms = the character's whole playtime.
export function addPlaytime(file, charId, ms) {
  if (!(ms > 0)) return null;
  return updateProfile(p => {
    const c = characterOf(p, charId);
    if (!c) return null;
    c.played_ms = (c.played_ms | 0) + Math.round(ms);
    return c.played_ms;
  }, file);
}
// A card taken from a unit I killed lands in my archive.
// kill: false = not a kill reward; custom: true = the team's own published custom card (gen-api.mjs) — the profile
// editor shows it as "New effect type is added" with a custom badge.
export function addArchivedCard(file, charId, card, from = '', { kill = true, custom = false } = {}) {
  return updateProfile(p => {
    const c = characterOf(p, charId);
    if (!c || !['skill', 'effect'].includes(card?.kind) || !card.id) return null;
    if (kill) c.kills = (c.kills | 0) + 1;
    const x = { uid: uid(), kind: card.kind, id: card.id, where: 'archive', from: String(from).slice(0, 60), new: true, taken_at: new Date().toISOString() };
    if (custom) x.custom = true;
    // the playtime it took to win it (since the last card won): its cryptoAnarchy anchor (ca-bridge.mjs)
    const acq = (c.played_ms | 0) - (c.acq_mark_ms | 0);
    if (acq > 0) x.acq_ms = acq;
    c.acq_mark_ms = c.played_ms | 0;
    const ref = foreignRefOf(card);   // FXG: a foreign card keeps its ref (rebuilt next session from the cache / a fetch)
    if (ref) { x.ref = ref; x.source = { ...ref, kind: card.kind, ...(custom ? { custom: true } : {}) }; }
    c.cards.push(x);
    return x;
  }, file);
}

// A character's share of each dimension it played (user 2026-12-20: "the contribution should be stored in your profile as
// well, since on opening the game it should be reloaded … under the proper dimension. Also the relationship with the
// villages … synced at 10 minutes … not on change but on a schedule trigger"):
//   c.dims["<dimension>"] = { guilds: { "vag:<agenda>@<villager>": { g, t, at } },   the agendas finished there
//                             standing: [world edit, …],   my village edits there (villageRep: vq: / ventry: / vinf: / vrec: …)
//                             at }                         when it was written
// The peer writes it on a schedule (peer.mjs PROFILE_DIM_EVERY_MS) and reloads it at start; the Radicle sync merges two
// devices' (mergeDims: the guilds a union, the standing of the later write).
export const profileDimOf = (c, dim) => (c?.dims && typeof c.dims === 'object' && c.dims[dim] && typeof c.dims[dim] === 'object' ? c.dims[dim] : {});
export function mergeDims(a, b) {
  const out = {};
  for (const dim of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    const x = (a || {})[dim] || {}, y = (b || {})[dim] || {};
    const [old, neu] = String(x.at || '') > String(y.at || '') ? [y, x] : [x, y];
    out[dim] = { ...old, ...neu, guilds: { ...(old.guilds || {}), ...(neu.guilds || {}) } };
    if (!Object.keys(out[dim].guilds).length) delete out[dim].guilds;
  }
  return out;
}
// dims: { "<dimension>": { guilds?, standing? } } — guilds are added (never dropped), standing replaces that dimension's.
// → true when the profile changed (updateProfile bumps the character's rev: the sync pushes it)
export function saveProfileDims(file, charId, dims) {
  return updateProfile(p => {
    const c = characterOf(p, charId);
    if (!c) return false;
    const before = JSON.stringify(c.dims || {});
    const now = new Date().toISOString(), next = { ...(c.dims || {}) };
    for (const [dim, d] of Object.entries(dims || {})) {
      const was = next[dim] || {}, g = { ...(was.guilds || {}) };
      for (const [k, v] of Object.entries(d.guilds || {})) if (v?.g && !g[k]) g[k] = { g: String(v.g), t: v.t | 0, at: v.at || now };
      const rec = { ...was, ...(Object.keys(g).length ? { guilds: g } : {}), ...(Array.isArray(d.standing) ? { standing: d.standing } : {}) };
      if (JSON.stringify(rec) !== JSON.stringify(was)) next[dim] = { ...rec, at: now };
    }
    if (JSON.stringify(next) === before) return false;
    c.dims = next;
    return true;
  }, file);
}

// A card I bartered away (GameModels trader, peer.mjs completeQuest consume): the first archived card of that kind + id.
export function removeArchivedCard(file, charId, card) {
  return updateProfile(p => {
    const c = characterOf(p, charId);
    if (!c || !card?.id) return null;
    const i = c.cards.findIndex(x => x.where === 'archive' && !x.trade_hold && !x.ca && x.kind === card.kind && x.id === card.id);
    if (i < 0) return null;
    const [x] = c.cards.splice(i, 1);
    return x;
  }, file);
}

// Hero ↔ hero trades (Phase C, user 2026-11-29: "Trade me <their archive card> for <my archive card>"; ANY archive card —
// built-in, won, met proposal cards — keeps its ref). The archive cards a character may trade: [{ kind, id, ref?, met?,
// custom? }]. tradeArchivedCard applies MY side of trade `tid` once: `give` leaves my archive, `take` enters it (ref
// kept, `traded`, glowing new). The id is remembered in character.trades (last 100), so a repeated message is a no-op
// ({ ok: true, dup: true }). → { ok, dup?, gave?, got?, why? }
export const sameArchiveCard = (a, b) => !!a && !!b && a.kind === b.kind && a.id === b.id && (a.ref?.sha256 || '') === (b.ref?.sha256 || '');
export function archiveCardsOf(p, charId) {
  const c = characterOf(p, charId);
  return c && !caHeld(c) ? c.cards.filter(x => x.where === 'archive' && !x.trade_hold && !x.ca && (x.kind === 'skill' || x.kind === 'effect') && x.id)
    .map(x => ({ ...cardRefOut(x), ...(x.met ? { met: true } : {}), ...(x.custom ? { custom: true } : {}) })) : [];
}
export function tradeDone(p, charId, tid) { return !!characterOf(p, charId)?.trades?.includes(tid); }
export function tradeArchivedCard(file, charId, { tid, give, take, from = '' }) {
  return updateProfile(p => {
    const c = characterOf(p, charId);
    if (!c || !tid) return { ok: false, why: 'no character' };
    const trades = Array.isArray(c.trades) ? c.trades : [];
    if (trades.includes(tid)) return { ok: true, dup: true };
    if (!['skill', 'effect'].includes(take?.kind) || !take.id) return { ok: false, why: 'bad card' };
    const i = c.cards.findIndex(x => x.where === 'archive' && !x.trade_hold && !x.ca && sameArchiveCard(x, give));
    if (i < 0) return { ok: false, why: 'the card is no longer in the archive' };
    const [gone] = c.cards.splice(i, 1);
    const x = { uid: uid(), kind: take.kind, id: take.id, where: 'archive', from: `trade: ${String(from)}`.slice(0, 60), new: true, traded: true, taken_at: new Date().toISOString() };
    const ref = foreignRefOf(take);
    if (ref) { x.ref = ref; x.source = { ...ref, kind: take.kind, ...(take.custom ? { custom: true } : {}) }; }
    if (take.met) x.met = true;
    if (take.custom) x.custom = true;
    c.cards.push(x);
    trades.push(tid);
    if (trades.length > 100) trades.splice(0, trades.length - 100);
    c.trades = trades;
    return { ok: true, gave: cardRefOut(gone), got: x };
  }, file);
}

// Half-done trades (user 2026-11-29: "an unfinished trade either COMPLETES or GIVES THE CARD BACK"): a write-ahead record
// per trade in character.pending_trades = [{ tid, role: 'offer'|'accept', peer, peer_char, name, give, take, state:
// 'offered'|'reserved'|'applied', at, gave?, got_uid? }]. The card a record holds carries `trade_hold: tid` — not offered
// for trade (archiveCardsOf), not movable to the deck (editDeck), not consumed by a quest (removeArchivedCard). Every
// step is ONE profile write, so a crash leaves either the step before or the step after, never half a step.
// character.trades = tids whose half was applied; character.trades_void = tids cancelled / reverted / tombstoned (never
// applied by this character again). The pure step functions work on a character object (the peer's in-memory store for
// a profile-less game uses the same ones); trade<Op> wrap them in updateProfile.
const TRADE_KEEP = 100;
const tPush = (c, key, tid) => { const a = Array.isArray(c[key]) ? c[key] : []; if (!a.includes(tid)) a.push(tid); if (a.length > TRADE_KEEP) a.splice(0, a.length - TRADE_KEEP); c[key] = a; };
const tRec = (c, tid) => (Array.isArray(c.pending_trades) ? c.pending_trades : []).find(r => r.tid === tid) || null;
const tDrop = (c, tid) => { c.pending_trades = (c.pending_trades || []).filter(r => r.tid !== tid); };
const tCard = (x) => (x ? { kind: x.kind, id: x.id, ...(x.ref ? { ref: x.ref } : {}), ...(x.met ? { met: true } : {}), ...(x.custom ? { custom: true } : {}) } : null);
export function tradeStateOf(c, tid) {
  const r = c ? tRec(c, tid) : null;
  if (r) return r.state;
  if (c?.trades_void?.includes(tid)) return 'void';
  if (c?.trades?.includes(tid)) return 'settled';
  return 'none';
}
export const pendingTradesOf = (c) => (Array.isArray(c?.pending_trades) ? c.pending_trades : []);
// Write-ahead: the record + the hold on my card, before anything moves. → { ok, dup?, rec?, why? }
export function tradeBeginOn(c, { tid, role, peer = '', peer_char = '', name = '', give, take, at = new Date().toISOString() }) {
  if (!c || !tid || !['offer', 'accept'].includes(role)) return { ok: false, why: 'bad trade' };
  const old = tRec(c, tid);
  if (old) return { ok: true, dup: true, rec: old };
  if (c.trades_void?.includes(tid) || c.trades?.includes(tid)) return { ok: false, why: 'that trade is over' };
  if (!['skill', 'effect'].includes(take?.kind) || !take.id || !give?.id) return { ok: false, why: 'bad card' };
  const x = (c.cards || []).find(y => y.where === 'archive' && !y.trade_hold && !y.ca && sameArchiveCard(y, give));
  if (!x) return { ok: false, why: 'the card is no longer free in the archive' };
  x.trade_hold = tid;
  const rec = { tid, role, peer: String(peer).slice(0, 80), peer_char: String(peer_char).slice(0, 80), name: String(name).slice(0, 60), give: tCard(give), take: tCard(take), state: role === 'offer' ? 'offered' : 'reserved', at };
  (c.pending_trades ||= []).push(rec);
  return { ok: true, rec };
}
// My half: my held card out, theirs in (held until settled), state 'applied' — one step. → { ok, dup?, gave?, got?, why? }
export function tradeApplyOn(c, tid, { from = '' } = {}) {
  const r = c ? tRec(c, tid) : null;
  if (!r) return c?.trades?.includes(tid) ? { ok: true, dup: true } : { ok: false, why: 'no such pending trade' };
  if (r.state === 'applied') return { ok: true, dup: true };
  const i = c.cards.findIndex(y => y.trade_hold === tid);
  if (i < 0) return { ok: false, why: 'the card is no longer in the archive' };
  const [gone] = c.cards.splice(i, 1);
  delete gone.trade_hold;
  const take = r.take;
  const x = { uid: uid(), kind: take.kind, id: take.id, where: 'archive', from: `trade: ${String(from || r.name)}`.slice(0, 60), new: true, traded: true, taken_at: new Date().toISOString(), trade_hold: tid };
  const ref = foreignRefOf(take);
  if (ref) { x.ref = ref; x.source = { ...ref, kind: take.kind, ...(take.custom ? { custom: true } : {}) }; }
  if (take.met) x.met = true;
  if (take.custom) x.custom = true;
  c.cards.push(x);
  r.gave = gone; r.got_uid = x.uid; r.state = 'applied'; r.applied_at = new Date().toISOString();
  tPush(c, 'trades', tid);
  return { ok: true, gave: cardRefOut(gone), got: x };
}
// Undo my half (the other side never applied / cannot): their card out, mine back. → { ok, restored?, removed?, why? }
export function tradeRevertOn(c, tid) {
  const r = c ? tRec(c, tid) : null;
  if (!r) return c?.trades_void?.includes(tid) ? { ok: true, dup: true } : { ok: false, why: 'no such pending trade' };
  if (r.state !== 'applied') return { ok: false, why: 'nothing to give back' };
  const i = c.cards.findIndex(y => y.uid === r.got_uid);
  const removed = i >= 0 ? c.cards.splice(i, 1)[0] : null;
  const back = { ...(r.gave || { uid: uid(), ...r.give, where: 'archive' }), where: 'archive', returned: true, new: true };
  delete back.trade_hold;
  c.cards.push(back);
  tDrop(c, tid);
  c.trades = (c.trades || []).filter(t => t !== tid);
  tPush(c, 'trades_void', tid);
  return { ok: true, restored: cardRefOut(back), removed: removed ? cardRefOut(removed) : null };
}
// Cancel a half not applied (or tombstone an unknown id so it is never applied later). → { ok, dup?, why? }
export function tradeVoidOn(c, tid) {
  if (!c || !tid) return { ok: false, why: 'no character' };
  const r = tRec(c, tid);
  if (r?.state === 'applied') return { ok: false, why: 'my half is applied — revert it' };
  if (!r && c.trades?.includes(tid)) return { ok: false, why: 'applied and settled already' };
  const dup = !r && !!c.trades_void?.includes(tid);
  for (const y of c.cards || []) if (y.trade_hold === tid) delete y.trade_hold;
  tDrop(c, tid);
  tPush(c, 'trades_void', tid);
  return { ok: true, ...(dup ? { dup: true } : {}) };
}
// Both halves applied: clear the record, the received card is free. → { ok, dup?, why? }
export function tradeSettleOn(c, tid) {
  const r = c ? tRec(c, tid) : null;
  if (!r) return c?.trades?.includes(tid) ? { ok: true, dup: true } : { ok: false, why: 'no such pending trade' };
  if (r.state !== 'applied') return { ok: false, why: 'my half is not applied' };
  for (const y of c.cards || []) if (y.trade_hold === tid) delete y.trade_hold;
  tDrop(c, tid);
  return { ok: true };
}
const tradeOnFile = (fn) => (file, charId, ...a) => updateProfile(p => { const c = characterOf(p, charId); return c ? fn(c, ...a) : { ok: false, why: 'no character' }; }, file);
export const tradeBegin = tradeOnFile(tradeBeginOn);
export const tradeApply = tradeOnFile(tradeApplyOn);
export const tradeRevert = tradeOnFile(tradeRevertOn);
export const tradeVoid = tradeOnFile(tradeVoidOn);
export const tradeSettle = tradeOnFile(tradeSettleOn);
// The hero's saved ally command (Phase C, user 2026-11-29: "a unit stays in the state last ordered").
export function setFollowOrder(file, charId, cmd) {
  return updateProfile(p => { const c = characterOf(p, charId); if (!c) return false; c.follow_cmd = String(cmd).slice(0, 20); return true; }, file);
}

// The team's published custom classes (gen-api.mjs publish of a class, user 2026-11-23: a class is not a card — a NEW
// character may take one). profile.custom_classes = [{ id, name, text, kind, colors, ref, voice, at }]; a valid ref only.
export function customClassesOf(p) {
  return (Array.isArray(p?.custom_classes) ? p.custom_classes : []).filter(x => x && /^class_[a-z0-9_]+$/.test(String(x.id)) && foreignRefOf({ id: x.id, ref: x.ref }));
}
export function addCustomClass(file, def, ref) {
  return updateProfile(p => {
    const r = foreignRefOf({ id: def?.id, ref });
    if (!r) return null;
    const voice = Array.isArray(def.resources?.sounds?.voice) ? def.resources.sounds.voice.slice(0, 16).map(s => ({ path: String(s.path), kind: String(s.kind || ''), ...(s.line ? { line: String(s.line) } : {}) })) : [];
    const x = { id: def.id, name: String(def.name || def.id).slice(0, 80), text: String(def.data?.text || '').slice(0, 600), kind: def.data?.ability_kind || '', colors: [...(def.data?.colors || [])],
      ref: r, voice, ...(def.resources?.unit ? { unit: { race: String(def.resources.unit.race), unit: String(def.resources.unit.unit) } } : {}), at: new Date().toISOString() };
    p.custom_classes = [...customClassesOf(p).filter(y => y.id !== x.id), x];
    return x;
  }, file);
}

// ---------------------------------------------------------------------------------------------
// Met proposals (user 2026-11-28: "just seeing it saves it" — effects, skills, classes and GameModels alike). A player who
// meets a player-made definition in a game keeps it: an effect / skill as an archive card of the character who met it
// (met: true, playable like a won card), a class or a GameModels entry in the team's met lists. One entry per proposal
// BRANCH (the author keeps pushing to it; the latest seen version is what the entry carries), else per exact version.
// Latest (user 2026-11-28): seeing ANOTHER version of a branch I hold moves the entry to it, unless it is one the
// entry already moved on from (`seen`: the versions it carried before, newest last) — no flip-flop between two peers.
const verOf = (r) => r?.sha256 || r?.commit || '';
function moveToLatest(x, ref) {
  const cur = verOf(x.ref), nv = verOf(ref);
  if (!nv || nv === cur || (x.seen || []).includes(nv)) return false;
  x.seen = [...(x.seen || []).filter(v => v !== cur), cur].filter(Boolean).slice(-20);
  x.ref = ref;
  return true;
}
const metKeyOf = (kind, id, ref) => `${kind}:${id}:${ref?.branch || ref?.sha256 || ref?.commit || ''}`;
export function addMetCard(file, charId, card, from = '') {
  return updateProfile(p => {
    const c = characterOf(p, charId);
    const ref = foreignRefOf(card);
    if (!c || !['skill', 'effect'].includes(card?.kind) || !ref) return null;
    const key = metKeyOf(card.kind, card.id, ref);
    const held = c.cards.find(x => x.ref && metKeyOf(x.kind, x.id, x.ref) === key);   // already held (won, granted or met)
    if (held) {
      if (!ref.branch || !moveToLatest(held, ref)) return null;
      held.source = { ...ref, kind: card.kind }; held.updated_at = new Date().toISOString(); held.new = true;
      return { ...held, updated: true };
    }
    const x = { uid: uid(), kind: card.kind, id: card.id, where: 'archive', from: String(from).slice(0, 60), new: true, met: true, taken_at: new Date().toISOString(),
      ref, source: { ...ref, kind: card.kind } };
    c.cards.push(x);
    return x;
  }, file);
}
/** The newest known version of character charId's foreign class on the same branch → { ref, moved } (moved: class_ref
 *  updated in the file), or null (built-in class / no branch / nothing newer). */
export function followClassRef(file, charId) {
  let out = null;
  updateProfile(p => {
    const c = characterOf(p, charId), cur = c?.class_ref;
    if (!cur?.branch || cur.id !== c.class_id) return null;
    const cand = [...customClassesOf(p), ...metClassesOf(p)].find(x => x.id === c.class_id && x.ref?.branch === cur.branch && verOf(x.ref) && verOf(x.ref) !== verOf(cur));
    const ref = cand && foreignRefOf({ id: c.class_id, ref: cand.ref });
    if (!ref || (c.class_seen || []).includes(verOf(ref))) { out = { ref: cur, moved: false }; return null; }
    c.class_seen = [...(c.class_seen || []), verOf(cur)].slice(-20);
    c.class_ref = ref;
    out = { ref, moved: true };
    return p;
  }, file);
  return out;
}
export function metClassesOf(p) {
  return (Array.isArray(p?.met_classes) ? p.met_classes : []).filter(x => x && /^class_[a-z0-9_]+$/.test(String(x.id)) && foreignRefOf({ id: x.id, ref: x.ref }));
}
export function addMetClass(file, def, ref, from = '') {
  return updateProfile(p => {
    const r = foreignRefOf({ id: def?.id, ref });
    if (!r || customClassesOf(p).some(y => y.id === def.id)) return null;   // my team's own class is in custom_classes
    const key = metKeyOf('class', def.id, r);
    const held = metClassesOf(p).find(y => metKeyOf('class', y.id, y.ref) === key);
    if (held) {
      if (!r.branch || !moveToLatest(held, r)) return null;
      if (def.name) held.name = String(def.name).slice(0, 80);
      if (def.data?.text) held.text = String(def.data.text).slice(0, 600);
      held.at = new Date().toISOString();
      p.met_classes = metClassesOf(p).map(y => (metKeyOf('class', y.id, y.ref) === key ? held : y));
      return { ...held, updated: true };
    }
    const x = { id: def.id, name: String(def.name || def.id).slice(0, 80), text: String(def.data?.text || '').slice(0, 600), ref: r, from: String(from).slice(0, 60), at: new Date().toISOString() };
    p.met_classes = [...metClassesOf(p), x];
    return x;
  }, file);
}
// A GameModels proposal entry (npc_ / mon_ / bld_ …) met in a game: its proposal ref (gm-proposals.mjs) — repo, branch,
// commit, sha256 of the bundle, ns, author. What "using" it later means is the user's open question (2026-11-28).
const GM_ID = /^(npc|mon|bld|qst|vil|race)_[a-z0-9_]+$/;
export function metGameModelsOf(p) {
  return (Array.isArray(p?.met_gamemodels) ? p.met_gamemodels : []).filter(x => x && GM_ID.test(String(x.id)) && x.ref && typeof x.ref === 'object');
}
export function addMetGameModel(file, entry, from = '') {
  return updateProfile(p => {
    const id = String(entry?.id || ''), r = entry?.ref;
    if (!GM_ID.test(id) || !r || typeof r !== 'object' || !(r.branch || r.commit || r.sha256)) return null;
    const ref = {};
    for (const k of ['repo', 'branch', 'commit', 'sha256', 'ns', 'author', 'bundle']) if (typeof r[k] === 'string' && r[k]) ref[k] = r[k].slice(0, 200);
    const key = metKeyOf('gm', id, ref);
    const held = metGameModelsOf(p).find(y => metKeyOf('gm', y.id, y.ref) === key);
    if (held) {
      if (!ref.branch || !moveToLatest(held, ref)) return null;
      if (entry.name) held.name = String(entry.name).slice(0, 80);
      held.at = new Date().toISOString();
      p.met_gamemodels = metGameModelsOf(p).map(y => (metKeyOf('gm', y.id, y.ref) === key ? held : y));
      return { ...held, updated: true };
    }
    const x = { id, name: String(entry.name || id).slice(0, 80), ref, from: String(from).slice(0, 60), at: new Date().toISOString() };
    p.met_gamemodels = [...metGameModelsOf(p), x];
    return x;
  }, file);
}

// ---------------------------------------------------------------------------------------------
// What a peer process needs to play a profile character (spread into its env).
export function profileEnv(file, c) {
  return { PROFILE_FILE: file, PROFILE_CHAR_ID: c.id, CHARACTER_ID: c.base_character, ENTITY_NAME: c.name, PROFILE_TEAM: c.team || '' };
}

// ---------------------------------------------------------------------------------------------
// HTTP API, shared by the desktop launcher (ui-server.mjs) and the phone's menu (mobile-entry.mjs).
//   GET    /api/profile                      → { profile, limits }
//   GET    /api/profile/catalog              → classes, units, skills, effects, limits
//   POST   /api/profile/draft                → a random, unsaved character template
//   POST   /api/profile/characters           { character } → create (validated, then locked)
//   PUT    /api/profile/characters/<id>      { actions?, cards?: [{uid, where}] } → deck edit
//   DELETE /api/profile/characters/<id>
//   PUT    /api/profile/team                 { team_name?, order?: [id…] }
//   GET    /api/profile/sync                 → Radicle sync status (profile-radicle.mjs), { state: 'off' } without it
//   POST   /api/profile/sync                 → sync now, then the status
//   POST   /api/profile/sync/approve         { id } → add that device to the team's owners
//   GET    /api/profile/ca                   → cryptoAnarchy Resource Gateway status (ca-bridge.mjs)
//   POST   /api/profile/ca/toggle            { char, uid? , on } → register / turn off a card (uid) or the whole character
//   POST   /api/profile/ca/sync              → hand over what was redeemed, take in what was handed to me, now
//   POST   /api/profile/ca/pair              → ask this device's wallet to pair chaosD6 (to take resources in)
// Returns true when it answered the request.
let _sync = null, _caStarted = false;
/** The running Radicle sync (profile-radicle.mjs startProfileSync), or null. */
export function attachProfileSync(s) { _sync = s; }
async function readBody(req) {
  let s = '';
  for await (const ch of req) { s += ch; if (s.length > 1e6) break; }
  try { return s ? JSON.parse(s) : {}; } catch { return {}; }
}
export async function handleProfileApi(req, res, urlPath, { file = profilePath(), dataDir }) {
  if (!urlPath.startsWith('/api/profile')) return false;
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  try {
    const cat = loadCatalog(dataDir);
    const m = req.method;
    // the cryptoAnarchy hand-overs run in the background (ca-bridge.mjs: idle until a toggle made its key)
    if (!_caStarted) { _caStarted = true; import('./ca-bridge.mjs').then(ca => ca.startCaSync(file, cat)).catch(() => {}); }
    if (m === 'GET' && urlPath === '/api/profile') return send(200, { profile: loadProfile(file), limits: LIMITS, file }), true;
    // my team's author rating (user 2026-11-28) + every author's, as last collected from the public votes
    if (m === 'GET' && urlPath === '/api/profile/rating') { const p = loadProfile(file); return send(200, { team: p.team_name || '', rating: p.team_name ? ratingOf(p.team_name, file) : null, authors: ratingsForUI(file) }), true; }
    if (m === 'GET' && urlPath === '/api/profile/catalog') return send(200, catalogForUI(cat, loadProfile(file), { file })), true;
    if (m === 'POST' && urlPath === '/api/profile/draft') return send(200, { character: newDraft(cat, loadProfile(file)) }), true;
    if (m === 'POST' && urlPath === '/api/profile/characters') { const b = await readBody(req); return send(200, { profile: updateProfile(p => createCharacter(p, b.character, cat, { file }), file) }), true; }
    const cm = /^\/api\/profile\/characters\/([\w-]+)$/.exec(urlPath);
    if (m === 'PUT' && cm) { const b = await readBody(req); return send(200, { profile: updateProfile(p => editDeck(p, cm[1], b, cat), file) }), true; }
    if (m === 'DELETE' && cm) return send(200, { profile: updateProfile(p => deleteCharacter(p, cm[1]), file) }), true;
    if (m === 'PUT' && urlPath === '/api/profile/team') { const b = await readBody(req); return send(200, { profile: updateProfile(p => setTeam(p, b), file) }), true; }
    if (urlPath === '/api/profile/sync' && m === 'GET') return send(200, _sync ? _sync.status() : { state: 'off', message: 'Radicle sync is not running' }), true;
    if (urlPath === '/api/profile/sync' && m === 'POST') return send(200, _sync ? await _sync.syncNow({ requests: true }) : { state: 'off', message: 'Radicle sync is not running' }), true;
    if (urlPath === '/api/profile/sync/approve' && m === 'POST') {
      const b = await readBody(req);
      if (!_sync) fail('Radicle sync is not running');
      return send(200, await _sync.approve(String(b.id || ''))), true;
    }
    if (urlPath === '/api/profile/ca' || urlPath.startsWith('/api/profile/ca/')) {
      const ca = await import('./ca-bridge.mjs');
      ca.startCaSync(file, cat);
      if (m === 'GET' && urlPath === '/api/profile/ca') return send(200, await ca.caStatus(file, cat)), true;
      if (m === 'POST' && urlPath === '/api/profile/ca/toggle') { const b = await readBody(req); return send(200, await ca.caToggle(file, cat, b)), true; }
      if (m === 'POST' && urlPath === '/api/profile/ca/sync') return send(200, await ca.caSyncNow(file, cat)), true;
      if (m === 'POST' && urlPath === '/api/profile/ca/pair') return send(200, await ca.caPair(file)), true;
    }
    send(404, { error: `no ${m} ${urlPath}` });
  } catch (e) { send(e.status || 500, { error: e.message }); }
  return true;
}
