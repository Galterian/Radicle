// Node side of the WBC3 look catalog (js/wbc3.js, user 2026-12-01): reads js/wbc3_units.json once (it sits beside the
// game code on desktop and in the phone bundle). A missing / broken file = an empty catalog: every wbc3 ref is unknown,
// so every character keeps its default look and its base character's race.
import fs from 'node:fs';
import { wbc3RefRace, wbc3Known } from './js/wbc3.js';

const FILE = new URL('./js/wbc3_units.json', import.meta.url);
let _cat = null;
export function loadWbc3Catalog() {
  if (!_cat) {
    try { _cat = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { _cat = { races: [], units: [] }; }
    if (!Array.isArray(_cat.units)) _cat.units = [];
  }
  return _cat;
}
/** The race a character's look ref gives, '' when it is not a WBC3 ref. Read from the ref string only (never the
 *  catalog): the village rules (traps, towers, reputation) must give the same answer on every peer. */
export const lookRaceOf = (id) => wbc3RefRace(id);
export const lookKnown = (id) => wbc3Known(loadWbc3Catalog(), id);

// JOIN-RACE (user 2026-12-01 "let it resolve"): the race the resolver's village rules read (village traps: a hero's
// relationship to the ward's village) rides on the action records themselves — the reveal / fallback payload and the
// commit (its standing order) — so every peer resolving an action uses the same string whichever snapshots reached it
// (a joiner's first snapshot may never arrive; a non-revealing owner may be stale or absent from a view). Strings only;
// nothing about the hand. A hero states its own race (`race`); a unit led by someone states its leader's race as it
// knows it (`owner_race`) — whatever it says, every peer reads the same bytes.
const RACE_MAX = 40;
const raceStr = (x) => (typeof x === 'string' ? x.slice(0, RACE_MAX) : null);
/** The payload fields of my action records: { race } for a hero, { owner_race } for a led unit, {} otherwise. */
export function raceRecordFields({ hero = false, race = '', ownerRace = null } = {}) {
  if (hero) return { race: raceStr(String(race ?? '')) };
  const o = raceStr(ownerRace);
  return o === null ? {} : { owner_race: o };
}
/** A received payload → the resolver record's { race, ownerRace } (null = not stated). */
export const payloadRaceFields = (p) => ({ race: raceStr(p?.race), ownerRace: raceStr(p?.owner_race) });
/** The race of hero `heroId` as this action's records state it: the hero's own record first, then the record of the
 *  unit `unitId` it leads; null when no record says (the caller falls back to the snapshot, heroRaceOf). */
export function recordRaceOf(records, heroId, unitId = null) {
  if (!Array.isArray(records) || !heroId) return null;
  const own = records.find(r => r && r.actor === heroId && typeof r.race === 'string');
  if (own) return own.race;
  if (unitId && unitId !== heroId) {
    const u = records.find(r => r && r.actor === unitId && typeof r.ownerRace === 'string');
    if (u) return u.ownerRace;
  }
  return null;
}
