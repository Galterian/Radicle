// Read-only data shared by the units of one host (team peers T1b, user 2026-12-03: "do it all" — share the rules data
// and the definitions once per host). Every hosted unit has its own copy of every game module (unit-host-hook.mjs), so
// each parsed the 2 MB GameModels catalog, data/*.json and the effect / skill / class definitions again: ~17.6 MB per
// further unit in one host (tools/out/_hostmem_probe.sh). In a unit host (globalThis.__chaosHostShared, set by
// unit-host.mjs) a JSON file is parsed once and the same frozen object goes to every unit; a standalone peer parses its
// own, as before. Frozen: a unit that writes into shared data throws (loud) instead of changing its siblings' rules.
import fs from 'node:fs';

const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) deepFreeze(v[k]); }
  return v;
};
const strip = (t) => (t.charCodeAt(0) === 0xFEFF ? t.slice(1) : t);

// The parsed JSON of `file` (BOM stripped). Hosted: one object per (file, size, mtime) for the whole host, frozen unless
// { freeze: false } (the effect / skill / class definitions: their engines bind `$subs` on them once, same libs).
export function sharedJson(file, { freeze = true } = {}) {
  const reg = globalThis.__chaosHostShared;
  if (!reg) return JSON.parse(strip(fs.readFileSync(file, 'utf8')));
  let key = `${freeze ? 'f' : 'u'}:${file}`;
  try { const st = fs.statSync(file); key += `|${st.size}|${st.mtimeMs}`; } catch {}
  let v = reg.get(key);
  if (v === undefined) { v = JSON.parse(strip(fs.readFileSync(file, 'utf8'))); if (freeze) deepFreeze(v); reg.set(key, v); }
  return v;
}
export const hostShared = () => !!globalThis.__chaosHostShared;
