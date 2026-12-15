// The iOS download for the web app (2026-12-15). Two halves:
//   on the GitHub macOS runner (after build.sh + sim-test.sh):
//     node _tools/ios/package-ios.mjs --from-app dist/ios/chaosD6-simulator.app
//       → dist/ios/chaosd6-ios-simulator.zip (ditto: the .app at the zip's root, modes kept — what Xcode's simulator and
//         appetize.io take) + dist/ios/version.json { code, name, platform, kind, file, size, sha256, commit, built_at, tested }
//   here, from the run's artifact (chaosD6-ios-<run>.zip, downloaded by _tools/release.sh with gh, or by hand):
//     node _tools/ios/package-ios.mjs [chaosD6-ios-<run>.zip]        # default: the newest one in dist/ios/artifacts/
//       → the same two files in dist/ios/, the zip checked against version.json's sha256
// No Apple developer account yet: a simulator build, no signed .ipa for a phone. Then: bash _tools/ios/publish-ios.sh --apply
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const FILE = 'chaosd6-ios-simulator.zip';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'dist', 'ios');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// a zip's entries from its central directory (zip64 refused: the artifact holds one ~60 MB zip and a json)
export function readZip(buf) {
  let eo = buf.length - 22;
  while (eo >= 0 && buf.readUInt32LE(eo) !== 0x06054b50) eo--;
  if (eo < 0) throw new Error('not a zip (no end of central directory)');
  const n = buf.readUInt16LE(eo + 10);
  let p = buf.readUInt32LE(eo + 16);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`bad central directory entry ${i}`);
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    if ([csize, lo].includes(0xffffffff)) throw new Error('zip64 entries are not supported');
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const ds = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    out.push({ name, method, raw: buf.subarray(ds, ds + csize) });
    p += 46 + nl + xl + cl;
  }
  return out;
}
const inflate = (e) => e.method === 0 ? Buffer.from(e.raw) : e.method === 8 ? zlib.inflateRawSync(e.raw) : (() => { throw new Error(`${e.name}: compression method ${e.method}`); })();

function fromApp(app) {
  const bj = JSON.parse(fs.readFileSync(path.join(app, 'nodejs-project', 'build.json'), 'utf8'));
  if (bj.platform !== 'ios') throw new Error(`build.json is not an iOS build (${bj.platform})`);
  fs.mkdirSync(OUT, { recursive: true });
  const zipPath = path.join(OUT, FILE);
  fs.rmSync(zipPath, { force: true });
  execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zipPath]);
  const zip = fs.readFileSync(zipPath);
  const tested = fs.existsSync(path.join(OUT, 'sim-test', '2-game.png'));
  const version = { code: bj.code, name: bj.name, platform: 'ios', kind: 'simulator', file: FILE, size: zip.length, sha256: sha(zip),
    commit: bj.commit, built_at: bj.built_at, tested, ...(process.env.GITHUB_RUN_NUMBER ? { source: `chaosD6-ios-${process.env.GITHUB_RUN_NUMBER}` } : {}) };
  fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify(version, null, 2) + '\n');
  console.log(`[ios] dist/ios/${FILE} (${(zip.length / 1048576).toFixed(1)} MB, v${version.name} code ${version.code}${tested ? ', simulator-tested' : ''})`);
}

function fromArtifact(src) {
  const all = readZip(fs.readFileSync(src));
  const ze = all.find(e => e.name.endsWith(FILE)), ve = all.find(e => /(^|\/)version\.json$/.test(e.name) && !e.name.includes('.app/'));
  if (!ze || !ve) throw new Error(`${path.basename(src)} has no ${FILE} + version.json (a failed run?)`);
  const zip = inflate(ze), version = JSON.parse(inflate(ve).toString('utf8'));
  if (version.platform !== 'ios' || version.file !== FILE) throw new Error(`version.json is not the iOS zip's (${version.platform} ${version.file})`);
  if (sha(zip) !== version.sha256) throw new Error(`${FILE}'s sha256 does not match version.json`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, FILE), zip);
  fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify({ ...version, source: version.source || path.basename(src, '.zip') }, null, 2) + '\n');
  console.log(`[ios] ${path.basename(src)} → dist/ios/${FILE} (${(zip.length / 1048576).toFixed(1)} MB, v${version.name} code ${version.code}, commit ${version.commit}${version.tested ? ', simulator-tested' : ', NOT simulator-tested'})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  try {
    if (a[0] === '--from-app') fromApp(path.resolve(a[1] || path.join(OUT, 'chaosD6-simulator.app')));
    else {
      let src = a[0];
      if (!src) {
        const dir = path.join(OUT, 'artifacts');
        const c = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^chaosD6-ios-\d+\.zip$/.test(f)).sort((x, y) => Number(x.match(/\d+/)[0]) - Number(y.match(/\d+/)[0])) : [];
        if (!c.length) throw new Error(`no chaosD6-ios-<run>.zip in ${dir}: download the iOS workflow's artifact`);
        src = path.join(dir, c.at(-1));
      }
      fromArtifact(src);
      console.log('[ios] next: bash _tools/ios/publish-ios.sh --apply');
    }
  } catch (e) { console.error(`[ios] ${e.message}`); process.exit(1); }
}
