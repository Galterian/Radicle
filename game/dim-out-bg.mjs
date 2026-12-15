// Dimension Out from the start menu, in the background (user 2026-12-04: "Make the option Dimension out possible also
// outside the game. From the startup menu not to enter the game just to get out of that dimension"). The character
// still leaves by the rule (rule_dimension_out: 10 rounds of channelling in the dimension, it can be hit meanwhile —
// so it is no escape from a fight), but its peer runs without the game view: the desktop launcher (ui-server.mjs) as
// a child process, the phone menu (mobile-menu.mjs / mobile-entry.mjs) as a worker beside the menu. While nobody plays
// it, its fallback keeps the channel going (peer.mjs fallbackSetup: a Block against an adjacent enemy, else an Empty
// Posture — never a move, an attack or a cast). The menu lists each one with its countdown (GET /api/dim-out).
//
// Registry: one per process (globalThis, so a phone menu reopened after a game still sees the workers it started).
// Entry: { id, character, dimension, port, started_at, stop(), exited, exit_code, last }. `last` = the newest
// status read: { state, rounds_left, turn, life }.
const reg = () => (globalThis.__chaosDimOutBg ??= new Map());

export function registerDimOut({ character, dimension, port, stop }) {
  const id = `${dimension}|${character}|${Date.now().toString(36)}`;
  const e = { id, character, dimension, port, started_at: Date.now(), stop, exited: false, exit_code: null, last: { state: 'starting', rounds_left: null, turn: null, life: null } };
  reg().set(id, e);
  return e;
}
export function markExited(e, code = null) { if (!e) return; e.exited = true; e.exit_code = code; }

// The state of one background Dimension Out from its peer's /status (peer.mjs: dim_out, out, entity.life).
//   starting — the peer is not up yet / has not started the channel (DIM_OUT_ON_START waits for a planning phase)
//   leaving  — channelling: rounds_left until it leaves
//   left     — done: out of the dimension, the peer ended (free for another dimension)
//   fell     — killed while channelling (the peer is stopped: nobody plays a dead hero)
//   stopped  — ended any other way (stopped from the menu, crashed)
export async function readDimOut(e, { fetchImpl = fetch } = {}) {
  if (e.exited) {
    if (!['left', 'fell', 'stopped'].includes(e.last.state)) e.last = { ...e.last, state: e.last.out || e.last.state === 'leaving' && (e.last.rounds_left ?? 9) <= 1 ? 'left' : 'stopped' };
    return e.last;
  }
  let st = null;
  try { st = await fetchImpl(`http://127.0.0.1:${e.port}/status`, { signal: AbortSignal.timeout(1500) }).then(r => r.json()); } catch { /* not up, or just ended */ }
  if (!st) return e.last;
  const life = Number(st.entity?.life ?? 0), d = st.dim_out || null, turn = d?.turn ?? null;
  if (st.out) e.last = { state: 'leaving', rounds_left: 0, turn, life, out: true };
  else if (life <= 0 && e.last.state !== 'starting') { e.last = { state: 'fell', rounds_left: null, turn, life }; try { e.stop?.(); } catch {} }
  else if (d && d.until_turn > 0) e.last = { state: 'leaving', rounds_left: Math.max(0, d.until_turn - d.turn), turn, life };
  else if (e.last.state === 'leaving') e.last = { state: 'interrupted', rounds_left: null, turn, life };
  else e.last = { state: 'starting', rounds_left: null, turn, life };
  return e.last;
}

// GET /api/dim-out: every background Dimension Out of this process, finished ones for 10 minutes.
export async function listDimOuts(opts = {}) {
  const now = Date.now(), out = [];
  for (const [id, e] of reg()) {
    const s = await readDimOut(e, opts);
    if (e.exited && now - (e.exited_at ??= now) > 600_000) { reg().delete(id); continue; }
    out.push({ id, character: e.character, dimension: e.dimension, started_at: new Date(e.started_at).toISOString(), ...s, out: undefined });
  }
  return out;
}
// POST /api/dim-out/stop {id}: stop a background peer (the character stays where it stands, unattended — as if the
// app had been closed there).
export function stopDimOut(id) {
  const e = reg().get(String(id || ''));
  if (!e) return false;
  if (!e.exited) { e.last = { ...e.last, state: 'stopped' }; try { e.stop?.(); } catch {} }
  return true;
}
// A character with a running background Dimension Out (one at a time per character).
export const dimOutRunning = (character) => [...reg().values()].some(e => e.character === character && !e.exited);
