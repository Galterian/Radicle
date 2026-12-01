// Unit checks for game/gun-member.mjs (the slim Gun member record) and join-plan doorMapSummaries.
// Run from game/: node tools/gun-member-check.mjs  → "all gun-member checks passed"
import assert from 'node:assert/strict';
import { slimMemberRecord, gunMemberPatch, pickGunMember, gunMergeable, recordBytes, GUN_MEMBER_CAP, GUN_MEMBER_KEYS, GUN_KEEPALIVE_MS, GUN_MIN_PUT_MS } from '../gun-member.mjs';
import { doorMapSummaries, describeDimension } from '../join-plan.mjs';
import { initialBlock, discBlock, createKnownMap } from '../js/map.js';

const addr = i => `/ip4/192.168.1.${i}/tcp/74${10 + i}/ws/p2p/12D3KooWQx9pzk3Jf8nN1yR6m2vVtQ6c7x8z9AbCdEfGhIjKlMn${i}`;
// A full snapshot the way currentStateSnapshot() builds it (abridged game fields + the full-only ones).
const full = {
  peer_id: 'peer:alice', character_id: 'char_mage', creature_id: null, tile_q: 3, tile_r: -2, life: 7, life_max: 9,
  alliance: 'player', name: 'Alice', source_id: 'src_char_mage_v1', last_seen: new Date(1_000_000).toISOString(),
  owner_peer_id: '', summoned_csv: '', wards_csv: '', entry_q: 1, entry_r: 2,
  turn: 4, round: 1, action: 13, phase: 'planning', phase_ends_at: 1_006_000, map_blocks: 12,
  stat_vitality: 30, stat_world: 25, permanents_csv: 'effect_shield,effect_haste', stat_tokens_json: '[]',
  traps_json: '[{"q":1,"r":1}]', world_edits_json: '[]', replaces: '', team_name: 'MoonGuard', profile_char_id: 'p1', resources_id: 'res_mage',
  gun_url: 'http://192.168.1.5:7520/gun', multiaddrs_csv: [1, 2, 3].map(addr).join(','),
  nostr_pubkey: 'f'.repeat(64), nostr_relays_csv: 'wss://relay.damus.io,wss://nos.lol,wss://relay.nostr.band',
  map_tiles: 1419, map_sketch: Array.from({ length: 128 }, (_, i) => (1e8 + i * 7919).toString(36)).join(','),
};
const fullBytes = recordBytes(full);

// 1. Only whitelisted fields, never the fingerprint or game state; under the cap.
const { rec, bytes, dropped, over } = slimMemberRecord(full);
assert.equal(over, false); assert.deepEqual(dropped, []);
assert.ok(bytes <= GUN_MEMBER_CAP, `slim ${bytes} B`);
for (const k of Object.keys(rec)) assert.ok(GUN_MEMBER_KEYS.includes(k), k);
for (const k of ['map_sketch', 'permanents_csv', 'stat_vitality', 'traps_json', 'entry_q', 'summoned_csv']) assert.ok(!(k in rec), `${k} must stay out of Gun`);
for (const k of ['peer_id', 'name', 'alliance', 'tile_q', 'tile_r', 'life', 'life_max', 'turn', 'round', 'action', 'map_tiles', 'map_blocks', 'last_seen', 'multiaddrs_csv', 'gun_url'])
  assert.ok(k in rec, `${k} kept`);
console.log(`ok  slim record ${bytes} B (full snapshot here ${fullBytes} B)`);

// 2. Over the cap: optional fields go last-first, multiaddrs trimmed before dropped; core always stays.
const fat = { ...full, multiaddrs_csv: Array.from({ length: 30 }, (_, i) => addr(i)).join(','), team_name: 'x'.repeat(500) };
const r2 = slimMemberRecord(fat);
assert.ok(r2.bytes <= GUN_MEMBER_CAP, `capped ${r2.bytes}`);
assert.equal(slimMemberRecord({ ...full, team_name: 'x'.repeat(500) }).rec.team_name.length, 160, 'long single field truncated');
assert.ok(r2.dropped.includes('multiaddrs_csv(trimmed)'), r2.dropped.join());
assert.ok(r2.rec.multiaddrs_csv.split(',').length >= 1 && r2.rec.multiaddrs_csv.split(',').length < 30);
assert.ok(r2.dropped.indexOf('profile_char_id') < r2.dropped.indexOf('multiaddrs_csv(trimmed)'), 'drop order: tail of OPTIONAL first');
assert.ok(!r2.dropped.includes('resources_id') && r2.rec.resources_id === full.resources_id, 'resources_id (the look ref the race comes from) is core: never dropped');
for (const k of ['peer_id', 'tile_q', 'life', 'turn', 'map_tiles']) assert.ok(k in r2.rec);
const r3 = slimMemberRecord({ ...fat, multiaddrs_csv: 'x'.repeat(5000) });   // one unsplittable address
assert.ok(!('multiaddrs_csv' in r3.rec) && r3.bytes <= GUN_MEMBER_CAP && r3.dropped.includes('multiaddrs_csv'));
const r4 = slimMemberRecord(full, { cap: 200 });   // core alone over a silly cap: flagged, core kept
assert.equal(r4.over, true); assert.ok('peer_id' in r4.rec && !('multiaddrs_csv' in r4.rec));
console.log(`ok  cap: ${r2.bytes} B after dropping ${r2.dropped.join(', ')}`);

// 3. Dedupe: first put = whole record; clock ticks alone wait for the keep-alive; real changes go
//    (rate-limited) and carry only the changed fields; a field the cap drops is put as null.
const t0 = 2_000_000;
assert.deepEqual(gunMemberPatch(null, rec), rec);
const tick = slimMemberRecord({ ...full, action: 14, round: 2, phase: 'planning', phase_ends_at: 1_012_000, last_seen: new Date(t0 + 500).toISOString() }).rec;
const tp = gunMemberPatch(rec, tick, { now: t0 + 500, lastPutAt: t0 });
assert.deepEqual(Object.keys(tp).sort(), ['action', 'last_seen', 'phase_ends_at', 'round'], 'clock change goes out at once, unthrottled (Swarm-0226)');
const beat = slimMemberRecord({ ...full, last_seen: new Date(t0 + 15000).toISOString() }).rec;
assert.equal(gunMemberPatch(rec, beat, { now: t0 + 15000, lastPutAt: t0 }), null, 'heartbeat with nothing new is deduped');
const ka = gunMemberPatch(rec, beat, { now: t0 + GUN_KEEPALIVE_MS, lastPutAt: t0 });
assert.ok(ka && Object.keys(ka).join() === 'last_seen', 'keep-alive carries just last_seen');
const moved = slimMemberRecord({ ...full, tile_q: 4, last_seen: new Date(t0 + 5000).toISOString() }).rec;
assert.equal(gunMemberPatch(rec, moved, { now: t0 + GUN_MIN_PUT_MS - 1, lastPutAt: t0 }), null, 'rate-limited');
const mp = gunMemberPatch(rec, moved, { now: t0 + GUN_MIN_PUT_MS, lastPutAt: t0 });
assert.deepEqual(Object.keys(mp).sort(), ['last_seen', 'tile_q']);
assert.equal(gunMemberPatch(rec, rec, { now: t0 + 10 * GUN_KEEPALIVE_MS, lastPutAt: t0 }), null, 'identical → nothing');
const fullAgain = gunMemberPatch(rec, tick, { now: t0 + GUN_KEEPALIVE_MS, lastPutAt: t0 + GUN_KEEPALIVE_MS - 500, lastFullAt: t0 });
assert.deepEqual(fullAgain, tick, 'a keep-alive after the last full put → the whole record again (heals a lost first put)');
assert.equal(Object.keys(gunMemberPatch(rec, tick, { now: t0 + 500, lastPutAt: t0, lastFullAt: t0 })).length, 4, 'before that: changed fields only');
const gone = { ...rec }; delete gone.team_name;
assert.equal(gunMemberPatch(rec, gone, { now: t0 + GUN_MIN_PUT_MS, lastPutAt: t0 }).team_name, null);
console.log(`ok  dedupe: move patch ${recordBytes(mp)} B, keep-alive ${recordBytes(ka)} B`);

// 4. Reader: whitelist (Gun meta + stale/legacy full fields dropped), stale echoes only fill gaps.
assert.equal(rec.gun_v, 2, 'slim records are versioned');
const gunNode = { _: { '#': 'x', '>': {} }, ...full, gun_v: 2, permanents_csv: 'stale', map_sketch: 'stale' };
const picked = pickGunMember(gunNode);
assert.ok(!('_' in picked) && !('permanents_csv' in picked) && !('map_sketch' in picked) && picked.tile_q === 3);
const legacy = pickGunMember({ _: { '#': 'x' }, ...full });   // an older build's full-snapshot put
assert.ok(!('_' in legacy) && legacy.permanents_csv === full.permanents_csv && legacy.map_sketch === full.map_sketch, 'legacy record taken whole');
assert.equal(pickGunMember({ name: 'no id' }), null);
const fresher = { ...full, tile_q: 9, last_seen: new Date(2_000_000).toISOString() };
assert.equal(gunMergeable(fresher, picked), null, 'older echo with nothing new is ignored');
const fill = gunMergeable({ peer_id: full.peer_id, tile_q: 9, last_seen: fresher.last_seen }, picked);
assert.equal(fill.tile_q, undefined); assert.equal(fill.name, 'Alice'); assert.equal(fill.last_seen, fresher.last_seen);
assert.equal(gunMergeable({ ...full, last_seen: new Date(1).toISOString() }, picked), picked, 'newer echo applies');
assert.equal(gunMergeable(undefined, picked), picked);
console.log('ok  reader whitelist + freshness merge');

// 5. Door map summaries: exact `held` from blocks; sketch-only and legacy Doors.
const seed = '0x1234abcd';
const bA = [initialBlock(), discBlock(10, 0, 3, 'peer:a')], bB = [initialBlock(), discBlock(-10, 0, 3, 'peer:b')];
const now = new Date().toISOString();
const dim = { dimension_name: 'T', dimension_id: 'dim-t', namespaces: [], legacy_doors: [], doors: [
  { door_version: 2, peer_id: 'peer:a', name: 'A', character_id: 'char_x', pushed_at: now, map: { seed, tiles_known: 62, blocks: bA }, map_tiles: 62, map_sketch: 'abc,def' },
  { door_version: 2, peer_id: 'peer:b', name: 'B', character_id: 'char_y', pushed_at: now, map: { seed, tiles_known: 62, blocks: bB } },
  { door_version: 2, peer_id: 'peer:c', name: 'C', creature_id: 'mon_z', pushed_at: now, map_sketch: 'k1,k2' },
] };
const km = createKnownMap(seed, [...bA, ...bB]);
const sums = doorMapSummaries(dim, km);
const A = sums.find(s => s.peer_id === 'peer:a'), C = sums.find(s => s.peer_id === 'peer:c');
assert.equal(A.held, createKnownMap(seed, bA).size()); assert.equal(A.held_of, km.size());
assert.equal(A.map_sketch, 'abc,def'); assert.equal(C.held, null); assert.equal(C.map_sketch, 'k1,k2');
assert.ok(A.held / km.size() > 0.5 && A.held / km.size() < 1, `share ${A.held}/${km.size()}`);
const desc = describeDimension(dim);
assert.equal(desc.doors.find(d => d.peer_id === 'peer:a').map_sketch, 'abc,def');
assert.equal(desc.doors.find(d => d.peer_id === 'peer:b').map_sketch, null);
console.log(`ok  door summaries: A holds ${A.held}/${km.size()} hexes (exact), C sketch-only`);

// 6. Source guard (M5 "Gun is used properly"): every Gun put in peer.mjs is either the slim member
//    patch (putGunMember → myNode.put(patch)) or a map put behind MAP_SYNC_LEGACY; the member reader
//    goes through pickGunMember. A new put / a new Gun path added later fails here first.
{
  const fsm = await import('node:fs');
  const src = fsm.readFileSync(new URL('../peer.mjs', import.meta.url), 'utf8').split('\n');
  const puts = src.map((l, i) => [i + 1, l]).filter(([, l]) => /\.put\(/.test(l) && !/^\s*\/\//.test(l));
  const allowed = ([, l]) => /myNode\.put\(patch\)/.test(l) || (/gunMap\.get\(b\.id\)\.put\(b\)/.test(l) && (/MAP_SYNC_LEGACY/.test(l) || /function syncMapToGun/.test(l)));
  const bad = puts.filter(p => !allowed(p));
  assert.equal(bad.length, 0, `unexpected Gun put(s) in peer.mjs: ${bad.map(([n, l]) => `${n}: ${l.trim().slice(0, 100)}`).join(' | ')}`);
  const memberPut = puts.filter(([, l]) => /myNode\.put\(patch\)/.test(l));
  assert.equal(memberPut.length, 1, 'exactly one member put site');
  const syncCalls = src.filter(l => /syncMapToGun\(\)/.test(l) && !/function syncMapToGun/.test(l));
  assert.ok(syncCalls.length && syncCalls.every(l => /if \(MAP_SYNC_LEGACY\)/.test(l)), 'syncMapToGun only under MAP_SYNC_LEGACY');
  const readers = src.map((l, i) => [i + 1, l]).filter(([, l]) => /\.get\('members'\)\.map\(\)\.on\(/.test(l));
  assert.equal(readers.length, 1, 'one member reader');
  const body = src.slice(readers[0][0], readers[0][0] + 6).join('\n');
  assert.ok(/pickGunMember\(m\)/.test(body) && /gunMergeable\(/.test(body), 'member reader takes pickGunMember + gunMergeable');
  const gets = [...new Set(src.flatMap(l => [...l.matchAll(/(?:dimRoot|gun)\.get\('([a-z0-9]+)'\)/g)].map(m => m[1])))].sort();
  assert.deepEqual(gets, ['chaosd6', 'doors', 'map'], `Gun paths used: ${gets}`);
  console.log(`ok  source guard: ${puts.length} put sites (1 member patch, ${puts.length - 1} MAP_SYNC_LEGACY-only), reader whitelisted, paths ${gets.join('/')}`);
}

// 7. Simulated 10-minute session through a real in-process Gun, driven exactly like peer.mjs
//    publishPublicState (every phase change + the 15 s heartbeat): puts per action, keep-alive gaps,
//    souls / keys written, record size, graph growth.
{
  const os = await import('node:os'), path = await import('node:path');
  const fsRm = (d) => (await_fs).rmSync(d, { recursive: true, force: true });
  const await_fs = await import('node:fs');
  const { default: Gun } = await import('gun');
  const gunDir = path.join(os.tmpdir(), `gun-member-check-${process.pid}`);   // radisk on (with radisk:false Gun drops chained puts), removed below
  process.on('exit', () => { try { fsRm(gunDir); } catch {} });
  const gun = Gun({ peers: [], file: gunDir, localStorage: false, axe: false, multicast: false, faith: false });
  const writes = [];
  gun._.on('put', function (msg) { this.to.next(msg); const p = msg?.put; if (p && typeof p['#'] === 'string') writes.push({ soul: p['#'], key: p['.'] }); });
  const node = gun.get('chaosd6').get('dimensions').get('dim-check').get('doors').get('door-primary').get('members').get('peer:alice');
  let last = null, lastAt = 0, fullAt = 0, puts = 0;
  const putTimes = [];
  const ROUND = 6000, RES = 900, HB = 15000, SPAN = 10 * 60_000;
  let t = 0, action = 0, phase = 'planning', ends = ROUND, tile = 0, life = 9, nextHb = HB;
  const snap = () => ({ ...full, turn: Math.floor(action / 3), round: action % 3, action, phase, phase_ends_at: 1_000_000 + ends, tile_q: tile, life, last_seen: new Date(1_000_000 + t).toISOString(), map_tiles: 1419 + action });
  const publish = () => {
    const { rec } = slimMemberRecord(snap());
    const patch = gunMemberPatch(last, rec, { now: t, lastPutAt: lastAt, lastFullAt: fullAt });
    if (!patch) return;
    assert.ok(recordBytes(patch) <= GUN_MEMBER_CAP);
    node.put(patch); last = rec; lastAt = t; puts++; putTimes.push(t);
    if (Object.keys(rec).every(k => k in patch)) fullAt = t;
  };
  publish();
  // A real peer's puts are seconds apart; the sim's are not. Issued in one synchronous burst, before Gun has resolved the
  // fresh chained path, Gun keeps only some of the queued puts (that was the "9 keys" flake, 2026-12-01). So: let the first
  // put land, and yield to the event loop after every later put, like a peer between two phase changes.
  const memberSoulW = 'chaosd6/dimensions/dim-check/doors/door-primary/members/peer:alice';
  for (let i = 0; i < 50 && !(gun._.graph[memberSoulW] && gun._.graph[memberSoulW].name === full.name); i++) await new Promise(r => setTimeout(r, 20));
  const firstLanded = !!(gun._.graph[memberSoulW] && gun._.graph[memberSoulW].name === full.name);
  const graph0 = () => Object.keys(gun._.graph).length;
  let g1 = null;
  while (t < SPAN) {
    const next = Math.min(ends, nextHb);
    t = next;
    if (t === nextHb) { nextHb += HB; publish(); }
    if (t === ends) {
      if (phase === 'planning') { phase = 'resolution'; ends = t + RES; }
      else { phase = 'planning'; action++; ends = t + ROUND; if (action % 4 === 0) tile++; if (action % 7 === 0) life--; }
      publish();
    }
    await new Promise(r => setImmediate(r));
    if (t >= 60_000 && g1 === null) g1 = graph0();
  }
  const memberSoul0 = 'chaosd6/dimensions/dim-check/doors/door-primary/members/peer:alice';
  for (let i = 0; i < 50 && !(gun._.graph[memberSoul0] && gun._.graph[memberSoul0].map_tiles === 1419 + action); i++) await new Promise(r => setTimeout(r, 100));
  const perAction = puts / action;
  const gaps = putTimes.slice(1).map((x, i) => x - putTimes[i]);
  const souls = new Set(writes.map(w => w.soul));
  const memberSoul = 'chaosd6/dimensions/dim-check/doors/door-primary/members/peer:alice';
  // The keys Gun wrote: the per-key put messages it emitted PLUS the keys of the record it holds. The sim replays 10
  // minutes in ~0.5 s of real time, so Gun (HAM state = the real clock) merges puts landing in the same millisecond and
  // a key's write can reach the hook only inside a merged message — counting the hook alone saw 9 keys now and then.
  const keys = new Set(writes.filter(w => w.soul === memberSoul && w.key).map(w => w.key));
  for (const k of Object.keys(gun._.graph[memberSoul] || {})) if (k !== '_') keys.add(k);
  assert.ok(perAction <= 3, `${perAction.toFixed(2)} puts per action (GUN_URGENT: ≤ 2 phase changes + 1 rate-limited change)`);
  assert.ok(Math.max(...gaps) <= GUN_KEEPALIVE_MS, `max gap ${Math.max(...gaps)} ms`);
  for (const s of souls) assert.ok(memberSoul.startsWith(s), `soul outside the member path: ${s}`);
  for (const k of keys) assert.ok(GUN_MEMBER_KEYS.includes(k), `key ${k}`);
  assert.ok(![...souls].some(s => /\/map/.test(s)), 'no map soul');
  assert.ok(souls.has(memberSoul) && keys.size >= 10, `Gun saw the puts: ${souls.size} souls, ${keys.size} keys`);
  { const g = gun._.graph[memberSoul] || {};
    const miss = ['peer_id', 'name', 'character_id', 'resources_id', 'alliance', 'life_max'].filter(k => g[k] !== full[k]);
    assert.equal(miss.length, 0, `static core in Gun's record after 10 min (a lost first put must heal): missing ${miss}`); }
  const gEnd = graph0();
  assert.ok(gEnd > 0 && gEnd <= 7, `graph ${gEnd} nodes (member + its 6 path nodes)`);
  const rec = gun._.graph[memberSoul]; const clean = { ...rec }; delete clean._;
  assert.ok(recordBytes(clean) <= GUN_MEMBER_CAP, `graph record ${recordBytes(clean)} B, first put ${firstLanded ? 'landed' : 'LOST (healed by the periodic full put)'}`);
  console.log(`ok  10-min sim: ${action} actions, ${puts} puts (${perAction.toFixed(2)}/action — literal "≤ 1/action" would need dropping GUN_URGENT), max gap ${Math.max(...gaps) / 1000} s, ${souls.size} souls (member path only), ${keys.size} keys ⊆ GUN_MEMBER_KEYS, graph ${gEnd} nodes after 10 min, record ${recordBytes(clean)} B, first put ${firstLanded ? 'landed' : 'LOST (healed by the periodic full put)'}`);
}

console.log('all gun-member checks passed');
process.exit(0);   // the in-process Gun keeps timers alive
