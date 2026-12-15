// One Gun per unit host (team peers T1b, user 2026-12-03: "do it all" — one Gun per host). Every hosted unit used to
// run its own Gun: its own relay server, radisk folder, graph, dedup table and mesh — and every member record of the
// Door came in once per unit and was ingested once per unit on gun.js's ONE job queue (the phone's 20k-job backlog).
// Now the first unit of a dimension in this host creates the Gun (its relay port, its folder); the others use it and
// advertise its relay. A chain the units listen to (`.map().on`) is subscribed ONCE; each unit registers a callback in
// the host's dispatcher and drops it when it stops (a Gun listener per unit would keep a stopped unit's whole module
// state alive). Each unit still puts only its own member record and its own map blocks. The last unit to leave
// closes the relay server and wipes the folder. The registry is on globalThis (every peer.mjs copy of the isolate).
const reg = () => (globalThis.__chaosHostGuns ??= new Map());

// The host Gun of `key` (the dimension id), or null when none runs yet (the caller creates it and register()s it).
export const hostGunFor = (key) => reg().get(key) || null;

// The caller is the host's first unit of `key`: it registers at once (its relay URL) — a sibling starting meanwhile
// waits on `ready` ({ gun }) for the Gun instead of making a second one — and calls e.set({ gun, dir, close }) once it made it
// (close() ends the relay server and wipes the folder).
export function registerHostGun(key, { url }) {
  let resolve;
  const e = { key, gun: null, url, dir: null, close: null, users: 0, subs: new Map(), ready: new Promise((r) => { resolve = r; }) };
  e.set = ({ gun, dir, close }) => { Object.assign(e, { gun, dir, close }); resolve({ gun }); };   // wrapped: a Gun chain is a thenable (await would wait for its data)
  reg().set(key, e);
  return e;
}

// A unit takes a hold on the host Gun; the returned release() drops it (the last one closes the Gun's server / folder).
export function holdHostGun(e) {
  e.users++;
  let done = false;
  return () => {
    if (done) return; done = true;
    if (--e.users > 0) return;
    if (reg().get(e.key) === e) reg().delete(e.key);
    for (const s of e.subs.values()) { try { s.ev?.off?.(); } catch {} }
    e.subs.clear();
    try { e.close?.(); } catch {}
  };
}

// `chain().map().on` once per host and key; cb(data, key) for this unit until the returned off() is called.
export function onHostChain(e, subKey, chain, cb) {
  let s = e.subs.get(subKey);
  if (!s) {
    s = { fns: new Set(), ev: null };
    e.subs.set(subKey, s);
    const fns = s.fns;
    chain().map().on(function (d, k, _msg, ev) { if (ev && !s.ev) s.ev = ev; for (const f of fns) { try { f(d, k); } catch (err) { console.error(`[host-gun] ${subKey} listener: ${err?.message || err}`); } } });
  }
  s.fns.add(cb);
  return () => s.fns.delete(cb);
}
