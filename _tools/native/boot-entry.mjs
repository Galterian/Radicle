// The iOS app's and the Windows installer's start (2026-12-15): what nodejs-mobile and AssetBootstrap.gd do on Android
// before mobile-entry.mjs runs. Android extracts the bundle into filesDir/nodejs-project on each new APK and downloads
// the rulebook into filesDir/data (= the bundle's ../data, peer.mjs DATA_DIR; also CHAOSD6_USER_DATA_DIR there). Here:
//   CHAOSD6_ROOT (writable: iOS Application Support/chaosd6, Windows %LOCALAPPDATA%\chaosD6)
//     nodejs-project/   this bundle, copied when its build.json differs from the copy's (a new app version)
//     data/             the bundle's data/*.json laid over it each new version; profile, logs, saves stay
//     assets/ tmp/ xdg/ sprites fetched from the OCI pack, the cleared tmp, XDG_DATA_HOME
// then imports <root>/nodejs-project/mobile-entry.mjs with the Android app's env (EmbeddedPeer.gd).
// Staged as boot-entry.mjs beside mobile-entry.mjs by _tools/stage-bundle.sh (ios / windows).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const bundle = path.dirname(fileURLToPath(import.meta.url));
const root = process.env.CHAOSD6_ROOT;
if (!root) { console.error('[boot] CHAOSD6_ROOT is not set'); process.exit(1); }
const project = path.join(root, 'nodejs-project'), data = path.join(root, 'data');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const want = read(path.join(bundle, 'build.json'));
if (path.resolve(bundle) !== path.resolve(project) && read(path.join(project, 'build.json')) !== want) {
  const t0 = Date.now();
  const next = `${project}.new`;
  fs.rmSync(next, { recursive: true, force: true });
  fs.cpSync(bundle, next, { recursive: true });
  fs.rmSync(project, { recursive: true, force: true });
  fs.renameSync(next, project);
  fs.mkdirSync(data, { recursive: true });
  for (const f of fs.readdirSync(path.join(bundle, 'data'))) if (f.endsWith('.json')) fs.copyFileSync(path.join(bundle, 'data', f), path.join(data, f));
  console.log(`[boot] bundle ${JSON.parse(want || '{}').name || '?'} extracted to ${project} in ${Date.now() - t0} ms`);
}
for (const d of ['data', 'assets', 'tmp', 'xdg']) fs.mkdirSync(path.join(root, d), { recursive: true });
const env = process.env;
env.CHAOSD6_MOBILE ||= '1';
env.PEER_LABEL ||= 'mobile-dev';
env.CHARACTER_ID ||= 'random';
env.DIM_NAME ||= 'Ashfall-Micro';
env.PEER_PORT_HTTP ||= '7401';
env.RADICLE_PUSH_REMOTE ||= '0';
env.CHAOSD6_USER_DATA_DIR ||= data;
env.CHAOSD6_ASSETS_DIR ||= path.join(root, 'assets');
env.CHAOSD6_TMP ||= path.join(root, 'tmp');
env.XDG_DATA_HOME ||= path.join(root, 'xdg');
env.HOME ||= root;
await import(pathToFileURL(path.join(project, 'mobile-entry.mjs')).href);
