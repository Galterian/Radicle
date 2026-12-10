// Solo region (solo-region relay plan L1, user 2026-12-10: "If I am the only player in an area of 15 hexes when I manage
// more than 15 units, they have lag and miss their turns … one relay might sync them"). PURE: from the snapshots a peer
// holds, is the human hero `meId` alone with units of its own device? Every unit then runs on the hero's device (the
// hero spawned their team hosts), so a local relay may pace and batch their actions (L2) and resolve them once (L3).
//   solo  the hero is a live human, not a companion; every live unit within `radius` of it (COMMITTER_RADIUS + margin —
//         past the reach of any wait or veto) carries the hero's device id, and none of them is another human hero.
// Decided by the hero at a turn start and published (`solo_turn`); the switch on / off happens only at turn starts
// (user 2026-12-10). A snapshot without `device` (an older build) is never on my device.
export const SOLO_MARGIN = 5;
const hexDist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;

// snaps: Map peer_id → snapshot { tile_q, tile_r, life, human, device, out }. → { solo, why, members (sorted ids), device }
export function soloRegion(meId, snaps, radius) {
  const me = snaps.get(meId);
  if (!me) return { solo: false, why: 'no snapshot of me', members: [], device: null };
  if (Number(me.human) !== 1) return { solo: false, why: 'not a human hero', members: [], device: me.device || null };
  if (!me.device) return { solo: false, why: 'no device id', members: [], device: null };
  if (!Number.isInteger(me.tile_q) || !Number.isInteger(me.tile_r)) return { solo: false, why: 'no tile', members: [], device: me.device };
  const at = { q: me.tile_q, r: me.tile_r }, members = [];
  for (const [id, s] of [...snaps].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    if (id === meId || !s || !((s.life ?? 1) > 0) || s.out || !Number.isInteger(s.tile_q) || !Number.isInteger(s.tile_r)) continue;
    if (hexDist(at, { q: s.tile_q, r: s.tile_r }) > radius) continue;
    if (Number(s.human) === 1) return { solo: false, why: `another hero near: ${s.name || id}`, members: [], device: me.device };
    if (s.device !== me.device) return { solo: false, why: `${s.name || id} runs on another device`, members: [], device: me.device };
    members.push(id);
  }
  return { solo: true, why: `${members.length} unit(s) near, all on my device`, members: [meId, ...members].sort(), device: me.device };
}

// Battle region (lag program P8, user 2026-12-10: the temporary OCI relay "in case there is a battle with more teams and
// players"; "once there are few teams and units on your 15 hexes range not to rely on this temporary relay"). PURE: does
// the hero `meId` stand in a battle that the relay should sequence? Counted over the live units within `radius`:
//   heroes   human heroes incl. me            → battle at ≥ minHeroes (3)
//   devices  distinct device ids incl. mine   → battle at ≥ minDevices (3)
//   foreign  units of another device          → battle at ≥ minForeign (12) when 2 devices meet
// Fewer = normal p2p play; no other device at all = the solo region above.
export const BATTLE_DEFAULTS = { minHeroes: 3, minDevices: 3, minForeign: 12 };
export function battleRegion(meId, snaps, radius, opts = {}) {
  const o = { ...BATTLE_DEFAULTS, ...opts };
  const me = snaps.get(meId);
  if (!me || !Number.isInteger(me.tile_q) || !Number.isInteger(me.tile_r)) return { battle: false, why: 'no tile', heroes: 0, devices: 0, foreign: 0 };
  const at = { q: me.tile_q, r: me.tile_r }, devices = new Set([me.device || `id:${meId}`]);
  let heroes = Number(me.human) === 1 ? 1 : 0, foreign = 0;
  for (const [id, s] of snaps) {
    if (id === meId || !s || !((s.life ?? 1) > 0) || s.out || !Number.isInteger(s.tile_q) || !Number.isInteger(s.tile_r)) continue;
    if (hexDist(at, { q: s.tile_q, r: s.tile_r }) > radius) continue;
    const dev = s.device || `id:${id}`;
    devices.add(dev);
    if (dev !== (me.device || `id:${meId}`)) foreign++;
    if (Number(s.human) === 1) heroes++;
  }
  const n = { heroes, devices: devices.size, foreign };
  const why = `${heroes} hero(es), ${devices.size} device(s), ${foreign} unit(s) of other devices within ${radius}`;
  const battle = heroes >= o.minHeroes || devices.size >= o.minDevices || (devices.size >= 2 && foreign >= o.minForeign);
  return { battle, why, ...n };
}
