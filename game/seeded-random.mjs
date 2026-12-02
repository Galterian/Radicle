// Repeatable Math.random for A/B swarms (SWARM_RANDOM_SEED, 2026-12-02): the launcher (host hero, random monsters), the
// swarm bots and every peer (its own class pick, deck shuffles, NPC wandering) draw from seed + name instead of the
// engine's own. Only for test runs — never the resolver, which rolls its own seeded dice.
export function seededRandom(text) {
  let h = 2166136261 >>> 0;   // FNV-1a of the text → mulberry32
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  let s = h || 1;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// Replace Math.random of this process; → true when it did.
export function seedMathRandom(seed, name) {
  if (!seed) return false;
  Math.random = seededRandom(`${seed}:${name}`);
  return true;
}
