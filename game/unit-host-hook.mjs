// Loader hook of unit-host.mjs (team peers T1a, 2026-12-02): a game module imported by a hosted unit's copy of
// peer.mjs (URL `peer.mjs?unit=<label>&n=<k>`) gets the same query, so every unit has its OWN instance of every game
// module (their module-level state stays per unit, as in a process of its own). node_modules stay shared: one copy of
// libp2p / Gun / ws code for all the units of the host.
export async function resolve(specifier, context, next) {
  const r = await next(specifier, context);
  if (!context.parentURL || !(specifier.startsWith('./') || specifier.startsWith('../'))) return r;
  const parent = new URL(context.parentURL);
  if (!parent.search.startsWith('?unit=') || !r.url.startsWith('file:') || r.url.includes('/node_modules/')) return r;
  const u = new URL(r.url);
  u.search = parent.search;
  return { ...r, url: u.href };
}
