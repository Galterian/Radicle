// Publishes chaosD6's pages (firebase/public/) to the live Firebase Hosting site WITHOUT redeploying the rest of it
// (user 2026-12-19: "I want this script not to remove the /crypto-anarchy"): clone the live version, put every file of
// firebase/public/ over it, finalize, release. Whatever else is live — cryptoAnarchy's /crypto-anarchy* pages, which
// its tools/firebase/publish.mjs adds the same way — stays exactly as it is. A plain `firebase deploy` would replace the
// whole site and drop them.
//
// What it does not do: remove a page deleted from firebase/public/ (the clone still has it), or change the hosting
// config (rewrites, headers, cleanUrls: the live one is kept). For either, a full `firebase deploy --only hosting`,
// then cryptoAnarchy's publish.mjs again.
//
// Speed (user 2026-12-19: "why does the publish become so slow"): 3933 of the 3940 files are the Radicle Explorer
// under /radicle/ (its emoji), static and already live — the clone keeps them, so they are skipped unless
// --with-radicle (after an Explorer update). Uploads go 16 at a time; each phase prints its time.
//
// Run it yourself (it uses your firebase-tools login; node 20+):
//   node firebase/publish.mjs [--dry-run] [--with-radicle] [--project dimensions-4e9ae] [--site dimensions-4e9ae]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

if (+process.versions.node.split('.')[0] < 20) { console.error(`node ${process.version} is too old (firebase-tools needs 20+): use the nvm node, e.g. ~/.nvm/versions/node/v22.23.4/bin/node`); process.exit(1); }
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PROJECT = arg('--project', 'dimensions-4e9ae'), SITE = arg('--site', PROJECT), DRY = process.argv.includes('--dry-run');
const WITH_RADICLE = process.argv.includes('--with-radicle');
const T0 = Date.now(), secs = () => `${((Date.now() - T0) / 1000).toFixed(1)} s`;
// paths other tools own on this site: never written from here
const FOREIGN = ['/crypto-anarchy'];

// firebase-tools: FIREBASE_TOOLS, else this node's global install, else any nvm node's (it may sit under another version)
const nvm = path.join(process.env.HOME || '', '.nvm', 'versions', 'node');
const FT = [process.env.FIREBASE_TOOLS, (() => { try { return path.join(execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), 'firebase-tools'); } catch { return null; } })(),
  ...(fs.existsSync(nvm) ? fs.readdirSync(nvm).sort().reverse().map(v => path.join(nvm, v, 'lib', 'node_modules', 'firebase-tools')) : [])]
  .find(d => d && fs.existsSync(path.join(d, 'lib', 'requireAuth.js'))) || 'firebase-tools';
if (!fs.existsSync(path.join(FT, 'lib', 'requireAuth.js'))) {
  console.error(`firebase-tools is not installed here (${FT}). Run this where you ran 'firebase login' (Windows: npm i -g firebase-tools), or set FIREBASE_TOOLS.`);
  process.exit(1);
}
const req = createRequire(path.join(FT, 'package.json'));
const { requireAuth } = req('./lib/requireAuth');
const { selectAccount, setActiveAccount } = req('./lib/auth');
const { Client } = req('./lib/apiv2');
const { hostingApiOrigin } = req('./lib/api');
const hosting = req('./lib/hosting/api');

// the files: everything under firebase/public/ (firebase.json's ignore: dotfiles, node_modules)
const files = {}, body = {};
let skippedRadicle = 0;
for (const f of fs.readdirSync(PUBLIC, { recursive: true })) {
  const rel = f.replace(/\\/g, '/');
  if (rel.split('/').some(s => s.startsWith('.') || s === 'node_modules')) continue;
  const p = path.join(PUBLIC, f);
  if (!fs.statSync(p).isFile()) continue;
  if (!WITH_RADICLE && rel.startsWith('radicle/')) { skippedRadicle++; continue; }   // the live copy stays (see the header)
  const url = '/' + rel;
  if (FOREIGN.some(x => url === x || url.startsWith(x + '/') || url.startsWith(x + '.'))) throw new Error(`refusing to publish ${url}: ${FOREIGN.join(', ')} belongs to another tool`);
  if (/\.(apk|exe|msi|dmg|bat|sh|jar)$/i.test(url)) throw new Error(`refusing to publish ${url}: the Spark plan refuses executables (link to them instead)`);
  const gz = zlib.gzipSync(fs.readFileSync(p), { level: 9 });
  const hash = crypto.createHash('sha256').update(gz).digest('hex');
  files[url] = hash; body[hash] = gz;
}
{ // a count per top folder, the top-level pages by name
  const by = {};
  for (const u of Object.keys(files)) { const top = u.split('/').length > 2 ? `/${u.split('/')[1]}/…` : u; by[top] = (by[top] || 0) + 1; }
  console.log(`${Object.keys(files).length} files (${secs()}):`); for (const [k, n] of Object.entries(by).sort()) console.log(`  ${k}${n > 1 ? `  (${n})` : ''}`);
  if (skippedRadicle) console.log(`  /radicle/… (${skippedRadicle}) skipped: the live copy stays (--with-radicle publishes them)`);
}

// the account of `firebase login`, as the CLI picks it
const opts = { project: PROJECT };
const account = selectAccount(undefined, undefined);
if (!account) throw new Error('not signed in: run firebase login');
setActiveAccount(opts, account);
await requireAuth(opts);
console.log(`as ${account.user?.email}`);
const live = await hosting.getChannel(PROJECT, SITE, 'live');
const source = live?.release?.version?.name;
if (!source) throw new Error(`no live release on ${SITE}`);
console.log(`live version: ${source} (${live.release.version.fileCount ?? '?'} files) — kept: everything not listed above`);
if (DRY) { console.log('--dry-run: nothing changed'); process.exit(0); }

// 1. a copy of the live version, not yet finalized
const clone = await hosting.cloneVersion(PROJECT, SITE, source, false);
const version = clone.name || clone.response?.name;
if (!version) throw new Error(`clone gave no version: ${JSON.stringify(clone)}`);
const versionId = version.split('/').pop();
console.log(`cloned → ${version} (${secs()})`);
// the clone keeps the live config (rewrites, cleanUrls…); if not, copy it over
if (JSON.stringify(clone.config || null) !== JSON.stringify(live.release.version.config || null)) {
  await hosting.updateVersion(PROJECT, SITE, versionId, { config: live.release.version.config });
  console.log('config copied from the live version');
}

// 2. put my files over the clone's, upload the ones Hosting does not have yet
const api = new Client({ urlPrefix: hostingApiOrigin(), apiVersion: 'v1beta1', auth: true });
// in batches of 1000 paths, as firebase-tools sends them
const urls = Object.keys(files), need = [];
let pop;
for (let i = 0; i < urls.length; i += 1000) {
  pop = (await api.post(`/${version}:populateFiles`, { files: Object.fromEntries(urls.slice(i, i + 1000).map(u => [u, files[u]])) })).body;
  need.push(...(pop.uploadRequiredHashes || []));
}
console.log(`upload ${need.length} of ${Object.keys(files).length} (${secs()})`);
if (need.length) {
  const up = new Client({ urlPrefix: pop.uploadUrl, auth: true });
  // a dropped connection or a 5xx: the same file again, up to 5 times, waiting longer each time
  // (nothing is live before step 3; a rerun uploads only what Hosting still lacks); 16 uploads at a time
  let n = 0, next = 0;
  const one = async (h) => {
    for (let a = 1; ; a++) {
      try {
        const res = await up.request({ method: 'POST', path: `/${h}`, body: body[h], resolveOnHTTPError: true, responseType: 'stream' });
        if (res.status === 200) break;
        if (res.status < 500 || a >= 5) throw new Error(`upload ${h}: HTTP ${res.status}`);
      } catch (e) {
        if (a >= 5 || /HTTP [1-4]\d\d/.test(e.message)) throw e;
        console.log(`  upload ${h.slice(0, 12)}…: ${e.original?.code || e.code || e.message} — again (${a}/5)`);
      }
      await new Promise(r => setTimeout(r, 2000 * a * a));
    }
    if (++n % 20 === 0) console.log(`  ${n}/${need.length} (${secs()})`);
  };
  await Promise.all(Array.from({ length: Math.min(16, need.length) }, async () => { while (next < need.length) await one(need[next++]); }));
}

// 3. finalize and release
await hosting.updateVersion(PROJECT, SITE, versionId, { status: 'FINALIZED' });
const rel = await hosting.createRelease(PROJECT, SITE, 'live', version, { message: 'chaosD6 pages (firebase/public), on top of the live version' });
console.log(`released ${rel.name} (${secs()})\n  https://${SITE}.web.app/`);
