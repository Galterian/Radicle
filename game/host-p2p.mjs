// One libp2p node per unit host (team peers T1b, user 2026-12-03: "do it all" — one libp2p per host). Every hosted
// unit ran its own node: its own TCP server, Noise / Yamux sessions, identify, gossipsub mesh — and every gossip message
// was received, signature-checked and decoded once per unit on the host's one thread (the CPU lesson of swarm-0439).
// Now the first unit of a dimension in this host creates the node; the others get a view of it. Nothing changes in the
// game protocol: envelopes carry the sender's game id (actor_peer_id), never the libp2p peer id, so N units can share
// one transport identity (research 2026-12-02, project_team_peers).
//
// A unit's view (the `libp2p` peer.mjs uses):
//   pubsub  subscribe once per topic for the host; every message the node receives goes to every unit's listeners; a
//           unit's own publish goes out once AND to its sibling units (gossipsub never echoes to its publisher).
//   handle  a protocol is served under `<proto>@<my game id>` (exactly me) and `<proto>` (the host's first unit: an old
//           build's dial, or one that does not know whom it talks to). withTarget(conn, id) makes a dialer ask for
//           `<proto>@<id>` first, `<proto>` second — multistream-select takes the first one the other side speaks.
//   hangUp  only the host's first unit prunes links (the others would cut its connections).
//   stop    my registrations / listeners / topics go; the last unit stops the node.
// A standalone peer gets the same view of a node of its own (one unit), so both paths run the same code.
const reg = () => (globalThis.__chaosHostP2P ??= new Map());

// Process lane (lag program P6b, 2026-12-11 L20 CPU profile: ~2/3 of the CPU went to socket writes, Noise and gossipsub
// between ONE device's own nodes). On the phone the hero (main thread) and its team hosts (workers) are isolates of one
// process, each with its own node, linked over loopback TCP. Every node now also posts its own publishes on a
// BroadcastChannel per dimension and hands what the other isolates post to its units as from the wire; a hello every
// 5 s tells each node which libp2p peers live in its process (laneMates) — peer.mjs neither dials nor keeps links to
// them. A desktop's processes do not share the channel: nothing changes there. On by default (2026-12-13 phone-sim A/B,
// one core, 14 villagers: commit-wait median 0.2-0.4 s vs 0.6-1.0 s, reveal-wait 0.1 s vs 0.2-0.4 s); P2P_LANE=0: off.
const P2P_LANE = process.env.P2P_LANE !== '0';
let LaneBC = globalThis.BroadcastChannel || null;
if (!LaneBC) { try { LaneBC = (await import('node:worker_threads')).BroadcastChannel; } catch { LaneBC = null; } }
const LANE_FRESH_MS = 20_000;

function entryOf(node, key) {
  const e = { node, users: [], topics: new Map(), protos: new Map(), lane: null, laneTimer: null, laneMates: new Map() };
  node.services.pubsub.addEventListener('message', (ev) => { for (const u of e.users.slice()) u.deliver(ev); });
  if (P2P_LANE && LaneBC) {
    try {
      const pid = node.peerId.toString();
      e.lanePid = pid;
      e.lane = new LaneBC(`chaosd6-p2p:${key}`);
      e.lane.onmessage = (ev) => {
        const m = ev?.data;
        if (!m || !m.pid || m.pid === pid) return;
        e.laneMates.set(m.pid, Date.now());
        if (m.ask) { try { e.lane?.postMessage({ pid }); } catch {} }   // a new node asks who is there
        if (!m.topic) return;   // a hello
        const data = m.data instanceof Uint8Array ? m.data : new Uint8Array(m.data);
        for (const u of e.users.slice()) if (u.topics.has(m.topic)) u.deliver({ detail: { topic: m.topic, data, local: true, lane: true } });
      };
      e.lane.unref?.();
      const hello = () => { try { e.lane?.postMessage({ pid }); } catch {} };
      try { e.lane.postMessage({ pid, ask: 1 }); } catch {}
      e.laneSettled = new Promise(r => setTimeout(r, 300).unref?.());   // the answers are in by then
      hello(); e.laneTimer = setInterval(hello, 5_000); e.laneTimer.unref?.();
    } catch { e.lane = null; }
  }
  return e;
}
function closeLane(e) {
  clearInterval(e.laneTimer); e.laneTimer = null;
  try { e.lane?.close(); } catch {}
  e.lane = null;
}

// → the unit's libp2p view. make(): a started node (called by the host's first unit only); port: my libp2p port
// (the view's announcePort is the node's, i.e. its creator's).
export async function unitLibp2p({ key, selfId, hosted, make, port }) {
  let e = hosted ? reg().get(key) : null;
  if (!e) {
    e = { ready: null };
    if (hosted) reg().set(key, e);
    e.ready = (async () => { const node = await make(); Object.assign(e, entryOf(node, key), { port }); return e; })();
    e.ready.catch(() => { if (reg().get(key) === e) reg().delete(key); });
  }
  await e.ready;
  return viewOf(e, key, selfId, hosted);
}

function viewOf(e, key, selfId, hosted) {
  const node = e.node, ps = node.services.pubsub;
  const u = { selfId, msgFns: new Set(), topics: new Set(), nodeListeners: [], psListeners: [], aliases: [], bases: [], stopped: false,
    deliver(ev) { if (this.stopped) return; for (const f of this.msgFns) { try { f(ev); } catch (err) { console.error(`[host-p2p] ${selfId} message listener: ${err?.message || err}`); } } } };
  e.users.push(u);
  const leader = () => e.users[0] === u;
  const release = async () => {
    if (u.stopped) return;
    u.stopped = true;
    const i = e.users.indexOf(u); if (i >= 0) e.users.splice(i, 1);
    for (const [t, f] of u.nodeListeners) { try { node.removeEventListener(t, f); } catch {} }
    for (const [t, f] of u.psListeners) { try { ps.removeEventListener(t, f); } catch {} }
    for (const p of u.aliases) { try { await node.unhandle(p); } catch {} }
    for (const base of u.bases) { const l = e.protos.get(base); if (l) { const j = l.findIndex(x => x.u === u); if (j >= 0) l.splice(j, 1); } }
    for (const t of u.topics) { const n = (e.topics.get(t) || 1) - 1; if (n > 0) e.topics.set(t, n); else { e.topics.delete(t); if (e.users.length) { try { ps.unsubscribe(t); } catch {} } } }
    u.msgFns.clear();
    if (e.users.length) return;
    if (reg().get(key) === e) reg().delete(key);
    closeLane(e);
    try { await node.stop(); } catch {}
  };
  const psView = {
    async subscribe(topic) { if (u.topics.has(topic)) return; u.topics.add(topic); const n = e.topics.get(topic) || 0; e.topics.set(topic, n + 1); if (!n) await ps.subscribe(topic); },
    unsubscribe(topic) { if (!u.topics.delete(topic)) return; const n = (e.topics.get(topic) || 1) - 1; if (n > 0) e.topics.set(topic, n); else { e.topics.delete(topic); ps.unsubscribe(topic); } },
    async publish(topic, data, opts) {
      // siblings first-hand (the node never hands its own publish back), as from the wire: a later task, not in my stack
      for (const s of e.users) if (s !== u && s.topics.has(topic)) setImmediate(() => s.deliver({ detail: { topic, data, local: true } }));
      if (e.lane) { try { e.lane.postMessage({ pid: e.lanePid, topic, data }); } catch {} }   // P6b: the other isolates of my process
      return ps.publish(topic, data, opts);
    },
    addEventListener(type, fn, opts) { if (type === 'message') u.msgFns.add(fn); else { ps.addEventListener(type, fn, opts); u.psListeners.push([type, fn]); } },
    removeEventListener(type, fn) { if (type === 'message') u.msgFns.delete(fn); else ps.removeEventListener(type, fn); },
  };
  const pubsub = new Proxy(ps, { get: (t, p) => (p in psView ? psView[p] : (typeof t[p] === 'function' ? t[p].bind(t) : t[p])) });
  const view = {
    announcePort: e.port,
    hosted,
    // P6b: libp2p peer ids of the nodes in my process heard on the lane lately (none without a lane)
    laneSettled() { return e.laneSettled || Promise.resolve(); },
    laneMates() { const now = Date.now(), out = new Set(); for (const [p, t] of e.laneMates) { if (now - t <= LANE_FRESH_MS) out.add(p); else e.laneMates.delete(p); } return out; },
    services: new Proxy(node.services, { get: (t, p) => (p === 'pubsub' ? pubsub : t[p]) }),
    async start() {},
    stop: release,
    async handle(proto, handler, opts) {
      const alias = `${proto}@${selfId}`;
      await node.handle(alias, handler, opts); u.aliases.push(alias);
      let l = e.protos.get(proto);
      if (!l) { l = []; e.protos.set(proto, l); await node.handle(proto, (stream, conn) => { const h = l[0]; if (h) return h.handler(stream, conn); try { stream.abort(new Error(`no unit serves ${proto}`)); } catch {} }, opts); }
      l.push({ u, handler }); u.bases.push(proto);
    },
    async hangUp(peer, opts) { if (leader()) return node.hangUp(peer, opts); },
    addEventListener(type, fn, opts) { node.addEventListener(type, fn, opts); u.nodeListeners.push([type, fn]); },
    removeEventListener(type, fn) { node.removeEventListener(type, fn); },
  };
  return new Proxy(node, { get: (t, p) => (p in view ? view[p] : (typeof t[p] === 'function' ? t[p].bind(t) : t[p])) });
}

// A connection whose newStream asks for `<proto>@<target>` first (the exact unit behind a shared node), `<proto>` second.
export function withTarget(conn, target) {
  if (!conn || !target) return conn;
  return new Proxy(conn, { get: (t, p) => {
    if (p === 'newStream') return (protos, opts) => t.newStream(typeof protos === 'string' ? [`${protos}@${target}`, protos] : protos, opts);
    const v = t[p]; return typeof v === 'function' ? v.bind(t) : v;
  } });
}
