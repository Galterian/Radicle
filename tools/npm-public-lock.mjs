// Point every package of a package-lock.json at the public npm registry (2026-12-21: a developer's company mirror in
// game/package-lock.json made `npm install` hang off that network, and npm's --replace-registry-host keeps the mirror's
// path → 404). The address is rebuilt from the package's name and version: https://registry.npmjs.org/<name>/-/<base>-<version>.tgz
// (same tarball, same integrity hash). Entries already on the public registry, links and git / file deps stay as they are.
//   node tools/npm-public-lock.mjs game/package-lock.json [--check]     → "N rewritten" (--check: exit 1 when any would be)
import fs from 'node:fs';
const [file, flag] = process.argv.slice(2);
if (!file) { console.error('usage: node tools/npm-public-lock.mjs <package-lock.json> [--check]'); process.exit(2); }
const text = fs.readFileSync(file, 'utf8');
const lock = JSON.parse(text);
const PUBLIC = 'https://registry.npmjs.org/';
let n = 0;
const nameOf = (key, p) => p.name || key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
for (const [key, p] of Object.entries(lock.packages || {})) {
  if (!key || !p?.resolved || p.link || !/^https?:\/\//.test(p.resolved) || p.resolved.startsWith(PUBLIC) || !p.version) continue;
  if (!/\.tgz(\?|$)/.test(p.resolved)) continue;   // (a git / tarball URL that is not a registry package)
  const name = nameOf(key, p), base = name.split('/').pop();
  p.resolved = `${PUBLIC}${name}/-/${base}-${p.version}.tgz`;
  n++;
}
if (flag === '--check') { console.log(`${n} package(s) not on the public registry`); process.exit(n ? 1 : 0); }
if (n) fs.writeFileSync(file, JSON.stringify(lock, null, 2) + (text.endsWith('\n') ? '\n' : ''));
console.log(`${n} rewritten`);
