#!/usr/bin/env node
// Oracles for rival-party.mjs and the rival rules of village-life.mjs villageNeutral (2026-12-06): the schedule, the
// band, its target, a hero's standing, who it fights. Pure.   node tools/rival-party-check.mjs → "all rival party checks passed"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RIVAL, rivalPartyNo, rivalPartyId, isRivalPartyId, rivalParties, rivalPartyNear, rivalPartyLive, rivalSize, rivalBandName, rivalCharacters, rivalSpawnAt, pickRivalTarget, rivalRelation, rivalRiders, rivalJoinedRaid, rivalHostiles } from '../rival-party.mjs';
import { villageNeutral, isRivalSnap } from '../village-life.mjs';
import { setVillageCatalog } from '../js/villages.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
setVillageCatalog(JSON.parse(fs.readFileSync(path.resolve(HERE, '../../assets/gamemodels/catalog.json'), 'utf8')));
let fails = 0;
const eq = (label, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { fails++; console.log(`FAIL ${label}: got ${a}, want ${b}`); } else console.log(`ok   ${label}`); };
const dist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const led = (edits, id = 'peer:h') => ({ peer_id: id, world_edits_json: JSON.stringify(edits) });

// schedule: one band per 100 turns per region
eq('no band before turn 100', [rivalPartyNo(0), rivalPartyNo(99), rivalPartyNo(100), rivalPartyNo(250)], [0, 0, 1, 2]);
const id = rivalPartyId(1, 'abc123');
eq('the id', [id, isRivalPartyId(id), isRivalPartyId('rvp:x')], ['rvp:1:abc123', true, false]);
const rec = { id, n: 1, turn: 100, at: 300, q: 10, r: 0 };
eq('a band of this period near me blocks another; far away or another period does not',
  [rivalPartyNear([rec], 1, { q: 50, r: 0 }), rivalPartyNear([rec], 1, { q: 200, r: 0 }), rivalPartyNear([rec], 2, { q: 10, r: 0 })], [true, false, false]);
eq('records sorted, one per id, need a hex', rivalParties([rec, { ...rec }, { id: 'rvp:2:z', n: 2 }]).map(p => p.id), [id]);
eq('it roams life_turns (150)', [rivalPartyLive(rec, 249), rivalPartyLive(rec, 250)], [true, false]);
// the band
const sizes = Array.from({ length: 60 }, (_, i) => rivalSize('s', `rvp:${i}:x`));
eq('3..5 heroes, all three sizes seen', [Math.min(...sizes), Math.max(...sizes), new Set(sizes).size], [3, 5, 3]);
eq('a name, the same every time', [/^the \w+ \w+$/.test(rivalBandName('s', id)), rivalBandName('s', id) === rivalBandName('s', id)], [true, true]);
const chars = ['char_a', 'char_b', 'char_c', 'char_d', 'char_e', 'char_f'];
const cs = rivalCharacters('s', id, 5, chars);
eq('its heroes: no repeats, from the list, deterministic', [new Set(cs).size, cs.every(c => chars.includes(c)), JSON.stringify(rivalCharacters('s', id, 5, [...chars].reverse())) === JSON.stringify(cs)], [5, true, true]);
eq('more heroes than characters: the list again', rivalCharacters('s', id, 4, ['char_a', 'char_b']).length, 4);
const hero = { q: 0, r: 0 }, at = rivalSpawnAt('s', id, hero, () => true);
eq('it enters 20..30 hexes from the hero', dist(at, hero) >= 20 && dist(at, hero) <= 30, true);
eq('no free hex → null', rivalSpawnAt('s', id, hero, () => false), null);
// its target: somewhere real near where it enters (a den not broken or a village), the same on every peer
let found = 0;
for (let i = 0; i < 20; i++) {
  const pid = `rvp:1:t${i}`, a = { q: i * 37, r: -i * 11 }, t = pickRivalTarget('seed-r', pid, a, []);
  if (!t) continue;
  found++;
  const okKind = (t.kind === 'den' && dist(a, t) <= RIVAL.den_radius) || (t.kind === 'village' && /^vil:/.test(t.id));
  if (!okKind || JSON.stringify(pickRivalTarget('seed-r', pid, a, [])) !== JSON.stringify(t)) { fails++; console.log(`FAIL target ${pid}: ${JSON.stringify(t)}`); }
}
eq('targets found for most entry points (den or village near by)', found >= 10, true);
// a hero's standing with the bands
eq('start 50, its own rvrel edits move it, clamped', [rivalRelation([], 'peer:h'), rivalRelation([led([{ id: 'rvrel:praise:x', d: 5 }])], 'peer:h'), rivalRelation([led([{ id: 'rvrel:fight:x:1', d: -100 }])], 'peer:h')], [50, 55, 0]);
const L = [led([{ id: `rvme:${id}`, turn: 101 }, { id: 'rvrel:fight:y:1', d: -100 }], 'peer:a'), led([{ id: 'rvrel:fight:x:1', d: -100 }], 'peer:b'), led([], 'peer:c'),
  led([{ id: `rvj:${id}`, raid: { v: 'vil:1,1', n: 1 }, target: { kind: 'den', id: 'den:5,5', q: 5, r: 5, name: 'the Lair' }, turn: 120 }], 'peer:d')];
eq('riders of the band', rivalRiders(L, id), ['peer:a']);
eq('its hostile list: low standing, not riding with it', rivalHostiles(L, id, ['peer:a', 'peer:b', 'peer:c']), ['peer:b']);
eq('talked into a raid: that raid\'s target', [rivalJoinedRaid(L, id)?.target?.name, rivalJoinedRaid(L, id)?.by, rivalJoinedRaid(L, 'rvp:9:z')], ['the Lair', 'peer:d', null]);
// who fights whom (the resolver's villageNeutral)
const riv = { peer_id: 'peer:rv', character_id: 'char_a', alliance: 'npc_c', rival_party: id, rival_target: 'vil:1,1', hostile_to_csv: 'peer:b' };
const vilA = { peer_id: 'peer:va', npc_id: 'npc_x', village_id: 'vil:1,1' }, vilB = { peer_id: 'peer:vb', npc_id: 'npc_y', village_id: 'vil:2,2' };
const wild = { peer_id: 'peer:w', creature_id: 'cr_x', alliance: 'npc_b' };
eq('isRivalSnap', [isRivalSnap(riv), isRivalSnap({ ...riv, owner_peer_id: 'peer:x' }), isRivalSnap(vilA)], [true, false, false]);
eq('bands leave each other alone', villageNeutral(riv, { ...riv, peer_id: 'peer:rv2', rival_party: 'rvp:2:q' }), true);
eq('a band fights the villagers it raids, not the others', [villageNeutral(riv, vilA), villageNeutral(vilB, riv)], [false, true]);
eq('a band fights wild monsters', villageNeutral(riv, wild), false);
eq('a band fights the heroes (and their units) on its list only', [villageNeutral(riv, { peer_id: 'peer:b' }), villageNeutral({ peer_id: 'peer:s', owner_peer_id: 'peer:b' }, riv), villageNeutral(riv, { peer_id: 'peer:c' })], [false, false, true]);
eq('a band raiding a den: every villager is neutral', villageNeutral({ ...riv, rival_target: '' }, vilA), true);
console.log(fails ? `${fails} rival party check(s) FAILED` : 'all rival party checks passed');
process.exit(fails ? 1 : 0);
