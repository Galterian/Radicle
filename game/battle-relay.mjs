// Battle relay client (lag program P8, user 2026-12-10: "proceed with the temporary OCI relay in case there is a battle
// with more teams and players … once there are few teams and units on your 15 hexes range not to rely on this temporary
// relay"). The OCI bus relay (tools/oci/bus-relay.mjs) doubles as a SEQUENCER: while a battle is on, every unit near it
// sends its commits / reveals / fallbacks there too and the relay gives each unit's action one final verdict — `in`
// (its reveal came within the relay's limit after its commit; the reveal rides along) or `late` (it did not, or it never
// committed there; its fallback rides along). Every battle peer resolves a relay unit by its verdict, so a reveal that
// reached some peers late is in everybody's resolution or in nobody's. Gossip / the bus keep carrying everything.
//
// Temporary: the socket opens only while a battle is near (`engage()` keeps it wanted) and closes IDLE_MS after the
// last engage. `up` = the relay answered CHAOS_SEQ_OK (an older relay without the sequencer never does → never up).
//   wire: → ["CHAOS_SEQ_SUB", dim]  ← ["CHAOS_SEQ_OK", dim, late_ms]
//         → ["CHAOS_SEQ", dim, a, "c"|"r"|"f", actor, env?]   → ["CHAOS_SEQ_ASK", dim, a, [ids]]
//         ← ["CHAOS_V", dim, a, actor, "in"|"late", env|null]
const IDLE_MS = 30_000;
const KEEP_ACTIONS = 16;
// `unreachable` (2026-12-15, Crowd-1215: 16 desktop heroes whose network refused the OCI relay waited SEAL_WAIT_MS 4 s
// on every battle action for verdicts that could never come — 80 catch-ups each, the phone waited for them in turn):
// wanted for this long without the relay's CHAOS_SEQ_OK = no verdict will reach me; peer.mjs then resolves from gossip
const UNREACHABLE_MS = Math.max(500, Number(globalThis.process?.env?.BATTLE_RELAY_UNREACHABLE_MS || 3000));
// Node < 22 (the phone's nodejs-mobile, a worker isolate there) has no global WebSocket — the `ws` package then, as
// mobile-entry.mjs does for the main thread
let WSImpl = globalThis?.process?.env?.BUS_WS === 'ws' ? null : globalThis.WebSocket;   // BUS_WS=ws: the ws package (see nostr-bus.mjs)
if (typeof WSImpl !== 'function') { try { WSImpl = (await import('ws')).default; } catch { WSImpl = null; } }

export function createBattleRelay({ url, dimId, label = 'peer', onVerdict, log = console.log, warn = console.warn }) {
  let ws = null, ok = false, wantUntil = 0, nextTry = 0, backoff = 2000, opens = 0, lateMs = 3000;   // lateMs: the relay's LATE_MS (CHAOS_SEQ_OK)
  let downSince = 0;   // wanted and not up since (0 = up, or not wanted)
  let errs = 0;
  const verdicts = new Map();   // action → Map(actor → { v, env })
  const verdictsOf = (a) => {
    let vs = verdicts.get(a);
    if (!vs) {
      verdicts.set(a, vs = new Map());
      if (verdicts.size > KEEP_ACTIONS) for (const k of [...verdicts.keys()].sort((x, y) => x - y).slice(0, verdicts.size - KEEP_ACTIONS)) verdicts.delete(k);
    }
    return vs;
  };
  const stats = { sent: 0, in: 0, late: 0, asks: 0, drops: 0, adopted: 0 };
  const WS = WSImpl;
  function connect() {
    if (!WS || !url) return;
    try { ws = new WS(url); } catch (e) { ws = null; nextTry = Date.now() + backoff; return; }
    const me = ws;
    me.onopen = () => { try { me.send(JSON.stringify(['CHAOS_SEQ_SUB', dimId])); } catch {} };
    me.onmessage = (e) => {
      let m; try { m = JSON.parse(typeof e.data === 'string' ? e.data : e.data.toString()); } catch { return; }
      if (!Array.isArray(m) || m[1] !== dimId) return;
      if (m[0] === 'CHAOS_SEQ_OK') { if (Number(m[2]) > 0) lateMs = Number(m[2]); if (!ok) { ok = true; downSince = 0; opens++; backoff = 2000; log(`[${label}] battle relay up (${url}, late after ${m[2]} ms)`); } }
      else if (m[0] === 'CHAOS_V' && Number.isInteger(m[2]) && typeof m[3] === 'string' && (m[4] === 'in' || m[4] === 'late')) {
        const vs = verdictsOf(m[2]);
        if (vs.has(m[3]) && !vs.get(m[3]).seal) return;   // a verdict is final (a re-asked copy) — a seal's stub gives way to the relay's own (same verdict, its envelope)
        const env = m[5] && typeof m[5] === 'object' ? m[5] : null;
        const wasSeal = vs.has(m[3]);
        vs.set(m[3], { v: m[4], env }); if (!wasSeal) stats[m[4]]++;
        try { onVerdict?.(m[2], m[3], m[4], env); } catch (err) { warn(`[${label}] battle relay verdict handler: ${err.message}`); }
      }
    };
    me.onerror = (e) => {   // the reason, on the first failure and every 20th (2026-12-15: WSL never got up — why was nowhere)
      errs++; if (errs === 1 || errs % 20 === 0) { const x = e?.error ?? e, c = x?.cause; warn(`[${label}] battle relay socket error #${errs} (${url}): ${[x?.message || e?.message || 'error', c?.code || x?.code, c?.message].filter(Boolean).join(' · ').slice(0, 200)}`); }
    };
    me.onclose = () => {
      if (ws === me) { ws = null; if (ok) log(`[${label}] battle relay closed`); ok = false; nextTry = Date.now() + backoff; backoff = Math.min(30_000, backoff * 2); }
    };
  }
  const tidy = setInterval(() => {
    if (Date.now() > wantUntil) downSince = 0;
    if (ws && Date.now() > wantUntil) { const w = ws; ws = null; ok = false; try { w.close(); } catch {} log(`[${label}] battle relay released (no battle near)`); }
  }, 5000);
  tidy.unref?.();
  const sendRaw = (arr) => { if (!ok || !ws || ws.readyState !== 1) return false; try { ws.send(JSON.stringify(arr)); return true; } catch { stats.drops++; return false; } };
  return {
    get up() { return ok && !!ws && ws.readyState === 1; },
    get engaged() { return Date.now() <= wantUntil; },
    get lateMs() { return lateMs; },
    get unreachable() { return !(ok && !!ws && ws.readyState === 1) && downSince > 0 && Date.now() - downSince >= UNREACHABLE_MS; },
    engage() { wantUntil = Date.now() + IDLE_MS; if (!(ok && ws && ws.readyState === 1) && !downSince) downSince = Date.now(); if (!ws && Date.now() >= nextTry) connect(); },
    // kind 'c' commit (no env), 'r' reveal, 'f' fallback; a = actionKey(turn, round)
    send(kind, a, env) { const r = sendRaw(['CHAOS_SEQ', dimId, a, kind, env.actor_peer_id, ...(kind === 'c' ? [] : [env])]); if (r) stats.sent++; return r; },
    ask(a, ids) { stats.asks++; return sendRaw(['CHAOS_SEQ_ASK', dimId, a, ids.slice(0, 200)]); },
    verdicts(a) { return verdicts.get(a) || new Map(); },
    // a verdict passed on over gossip by a follower (peer.mjs evt_relay_seal) — final like the relay's own; env = the judged
    // envelope or a { _hash, type } stub of it. Returns true when it was new here.
    adopt(a, id, v, env) { const vs = verdictsOf(a); if (vs.has(id)) return false; vs.set(id, { v, env: env || null, seal: true }); stats.adopted++; return true; },
    stats() { return { ...stats, up: ok, opens }; },
    close() { clearInterval(tidy); if (ws) try { ws.close(); } catch {} ws = null; ok = false; },
  };
}
