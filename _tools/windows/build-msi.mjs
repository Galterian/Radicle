// The chaosD6 Windows installer (user 2026-12-15: "make an windows release"): a per-user MSI (no administrator) with
// the Node.js runtime, the phone's node bundle (_tools/stage-bundle.sh … windows: the same code, data and node_modules
// as the APK) and the start script _tools/windows/desktop-entry.mjs, into %LOCALAPPDATA%\Programs\chaosD6, with Start
// menu and desktop shortcuts. Modelled on cryptoAnarchy's tools/windows/build-msi.mjs.
//
//   node _tools/windows/build-msi.mjs [--node-major 22] [--node <node.exe>] [--radicle <dir>|--no-radicle] [--stage-only]
//
// Run it in WSL (release.sh does): it stages the bundle there (bash, npm, git archive of GameModels), then runs itself
// again with Windows' node via cmd.exe for WiX and tar.exe (--staged <dir> = that second half).
//   --node-major  the Node.js line to bundle (default 22, the desktop's): its newest win-x64 release from nodejs.org,
//                 SHA-256 checked against SHASUMS256.txt (cached in dist/windows/cache)
//   --radicle     rad.exe, radicle-node.exe, git-remote-rad.exe to bundle (default: the heartwood-win build, when there)
// Needs WiX v5 on Windows (`dotnet tool install --global wix --version 5.0.2`, the user's step). Version: godot/
// export_presets.cfg version/name; the MSI's own version 1.0.<version/code>. Out: dist/windows/chaosd6-windows-x64.msi +
// version.json (→ /var/www/downloads/version-windows.json: _tools/windows/publish-msi.sh).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes(`--${k}`);
const OUT = path.join(ROOT, 'dist', 'windows');
const preset = fs.readFileSync(path.join(ROOT, 'godot', 'export_presets.cfg'), 'utf8');
const name = /^version\/name="([^"]+)"/m.exec(preset)?.[1], code = Number(/^version\/code=(\d+)/m.exec(preset)?.[1]);
if (!name || !code) { console.error('[msi] no version/name / version/code in godot/export_presets.cfg'); process.exit(1); }

// ---- first half, in WSL: stage the bundle, then the same script with Windows' node ----
if (process.platform !== 'win32') {
  const wsl = (() => { try { return /microsoft/i.test(fs.readFileSync('/proc/version', 'utf8')); } catch { return false; } })();
  if (!wsl) { console.error('build-msi runs in WSL (staging) + Windows (WiX): node _tools/windows/build-msi.mjs from WSL'); process.exit(2); }
  const stage = path.join(OUT, 'stage', 'nodejs-project');
  execFileSync('bash', [path.join(ROOT, '_tools', 'stage-bundle.sh'), stage, 'windows'], { stdio: 'inherit' });
  const w = (p) => execFileSync('wslpath', ['-w', p], { encoding: 'utf8' }).trim();
  console.log(`[msi] staged; now with Windows' node`);
  const r = spawnSync('cmd.exe', ['/d', '/c', 'node', w(fileURLToPath(import.meta.url)), ...argv, '--staged', w(stage)], { stdio: 'inherit', cwd: '/mnt/c' });
  if (r.error) { console.error(`[msi] no Windows node (${r.error.message}): install Node.js on Windows`); process.exit(2); }
  process.exit(r.status ?? 1);
}

// ---- second half, on Windows ----
const staged = opt('staged');
if (!staged || !fs.existsSync(path.join(staged, 'boot-entry.mjs'))) { console.error('[msi] no staged bundle (--staged <dir>): run this from WSL'); process.exit(2); }
const bj = JSON.parse(fs.readFileSync(path.join(staged, 'build.json'), 'utf8'));
if (bj.platform !== 'windows' || bj.name !== name) { console.error(`[msi] the staged bundle is ${bj.platform} ${bj.name}, not windows ${name}`); process.exit(1); }
const CACHE = path.join(OUT, 'cache'), WORK = path.join(os.tmpdir(), 'chaosd6-msi'), STAGE = path.join(WORK, 'stage');
const RAD = opt('radicle', '\\\\wsl.localhost\\Ubuntu\\home\\galt\\build\\heartwood-win\\target\\x86_64-pc-windows-gnu\\release');
const RAD_EXES = ['rad.exe', 'radicle-node.exe', 'git-remote-rad.exe'];
// the MSI's identity: the same UpgradeCode for every version, so a new MSI replaces the old one
const UPGRADE_CODE = '{3C6D0E21-7B4A-4F1E-9D52-C6D6A0D60001}';
const msiVersion = `1.0.${code}`, file = 'chaosd6-windows-x64.msi';
console.log(`[msi] chaosD6 ${name} (code ${code}) → MSI ${msiVersion}`);
fs.mkdirSync(CACHE, { recursive: true });
fs.rmSync(WORK, { recursive: true, force: true });

// the bundle, copied off the WSL share (WiX reads ~10k files: local disk), and the start script
const t0 = Date.now();
fs.cpSync(staged, path.join(STAGE, 'app', 'nodejs-project'), { recursive: true, filter: (s) => !/[\\/](logs|tmp|\.bin)([\\/]|$)/.test(s.slice(staged.length)) });
fs.copyFileSync(path.join(ROOT, '_tools', 'windows', 'desktop-entry.mjs'), path.join(STAGE, 'app', 'desktop-entry.mjs'));
console.log(`[msi] bundle copied in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

// Radicle for Windows (optional: on the PATH for later; the game runs without it, as the phone without its bridge)
let radicle = false;
if (!has('no-radicle') && RAD_EXES.every(x => fs.existsSync(path.join(RAD, x)))) {
  fs.mkdirSync(path.join(STAGE, 'radicle'), { recursive: true });
  for (const x of RAD_EXES) {
    const b = fs.readFileSync(path.join(RAD, x));
    if (b[0] !== 0x4d || b[1] !== 0x5a) { console.error(`[msi] ${x} is not a Windows executable`); process.exit(1); }
    fs.writeFileSync(path.join(STAGE, 'radicle', x), b);
  }
  const radSrc = path.resolve(RAD, '..', '..', '..');
  for (const l of ['LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE']) if (fs.existsSync(path.join(radSrc, l))) fs.copyFileSync(path.join(radSrc, l), path.join(STAGE, 'radicle', l));
  radicle = true;
} else console.log('[msi] no Radicle exes bundled');

// Node.js
fs.mkdirSync(path.join(STAGE, 'node'), { recursive: true });
let nodeV;
if (opt('node')) {
  fs.copyFileSync(opt('node'), path.join(STAGE, 'node', 'node.exe'));
  nodeV = execFileSync(opt('node'), ['--version'], { encoding: 'utf8' }).trim();
} else {
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: http ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
  const major = opt('node-major', '22');
  const rel = JSON.parse(await get('https://nodejs.org/dist/index.json')).find(v => v.version.startsWith(`v${major}.`) && v.files.includes('win-x64-zip'));
  if (!rel) { console.error(`[msi] no Node.js v${major} for win-x64 on nodejs.org`); process.exit(1); }
  nodeV = rel.version;
  const zipName = `node-${nodeV}-win-x64.zip`, zip = path.join(CACHE, zipName);
  const sums = (await get(`https://nodejs.org/dist/${nodeV}/SHASUMS256.txt`)).toString();
  const want = sums.split('\n').find(l => l.endsWith(`  ${zipName}`))?.split(/\s+/)[0];
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  if (!fs.existsSync(zip) || sha(zip) !== want) { console.log(`[msi] downloading Node.js ${nodeV}`); fs.writeFileSync(zip, await get(`https://nodejs.org/dist/${nodeV}/${zipName}`)); }
  if (!want || sha(zip) !== want) { console.error(`[msi] ${zipName}: SHA-256 does not match SHASUMS256.txt`); process.exit(1); }
  const tmp = path.join(WORK, 'node');
  fs.mkdirSync(tmp, { recursive: true });
  // Windows' own bsdtar (it reads zips); a Git for Windows GNU tar earlier on the PATH does not
  execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', tmp, `node-${nodeV}-win-x64/node.exe`, `node-${nodeV}-win-x64/LICENSE`]);
  for (const f of ['node.exe', 'LICENSE']) fs.copyFileSync(path.join(tmp, `node-${nodeV}-win-x64`, f), path.join(STAGE, 'node', f));
}
const count = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).length;
console.log(`[msi] Node.js ${nodeV}${radicle ? `, Radicle from ${RAD}` : ''}; ${count(STAGE)} files in ${STAGE}`);

// ---- the WiX source ----
const icon = path.join(ROOT, '_tools', 'windows', 'chaosd6.ico');
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const start = { Target: '[INSTALLFOLDER]node\\node.exe', Arguments: '"[INSTALLFOLDER]app\\desktop-entry.mjs"', WorkingDirectory: 'INSTALLFOLDER', Icon: 'chaosd6.ico', Show: 'minimized' };
const shortcut = (id, a) => `<Shortcut Id="${id}" Name="chaosD6" Description="Start chaosD6 and open it in the browser" ${Object.entries(a).map(([k, v]) => `${k}="${x(v)}"`).join(' ')} />`;
const wxs = `<?xml version="1.0" encoding="utf-8"?>
<!-- generated by _tools/windows/build-msi.mjs — do not edit -->
<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">
  <Package Name="chaosD6" Manufacturer="chaosD6 Dimensions" Version="${msiVersion}" UpgradeCode="${UPGRADE_CODE}" Scope="perUser" Compressed="yes">
    <SummaryInformation Description="chaosD6 ${x(name)} (code ${code}, commit ${x(bj.commit)}): the P2P hex card game, with Node.js ${x(nodeV)}" />
    <MajorUpgrade DowngradeErrorMessage="A newer chaosD6 is already installed." />
    <MediaTemplate EmbedCab="yes" CompressionLevel="high" />
    <Icon Id="chaosd6.ico" SourceFile="${x(icon)}" />
    <Property Id="ARPPRODUCTICON" Value="chaosd6.ico" />
    <Property Id="ARPURLINFOABOUT" Value="https://dimensions-4e9ae.web.app/" />
    <Property Id="ARPNOMODIFY" Value="1" />

    <StandardDirectory Id="LocalAppDataFolder">
      <Directory Id="ProgramsDir" Name="Programs">
        <Directory Id="INSTALLFOLDER" Name="chaosD6" />
      </Directory>
    </StandardDirectory>
    <StandardDirectory Id="ProgramMenuFolder" />
    <StandardDirectory Id="DesktopFolder" />

    <ComponentGroup Id="AppFiles" Directory="INSTALLFOLDER">
      <Files Include="$(var.Stage)\\**" />
    </ComponentGroup>
    <Component Id="MenuShortcut" Directory="ProgramMenuFolder" Guid="{3C6D0E21-7B4A-4F1E-9D52-C6D6A0D60002}">
      ${shortcut('StartMenu', start)}
      <RegistryValue Root="HKCU" Key="Software\\chaosD6" Name="menu" Type="integer" Value="1" KeyPath="yes" />
    </Component>
    <Component Id="DesktopShortcut" Directory="DesktopFolder" Guid="{3C6D0E21-7B4A-4F1E-9D52-C6D6A0D60003}">
      ${shortcut('StartDesktop', start)}
      <RegistryValue Root="HKCU" Key="Software\\chaosD6" Name="desktop" Type="integer" Value="1" KeyPath="yes" />
    </Component>

    <Feature Id="Main" Title="chaosD6">
      <ComponentGroupRef Id="AppFiles" />
      <ComponentRef Id="MenuShortcut" />
      <ComponentRef Id="DesktopShortcut" />
    </Feature>
  </Package>
</Wix>
`;
const wxsFile = path.join(WORK, 'chaosd6.wxs');
fs.writeFileSync(wxsFile, wxs);
fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(wxsFile, path.join(OUT, 'chaosd6.wxs'));
console.log(`[msi] ${wxsFile}`);
if (has('stage-only')) { console.log(`[msi] --stage-only: the stage is ${STAGE}`); process.exit(0); }

// ---- the MSI ----
const wix = [path.join(os.homedir(), '.dotnet', 'tools', 'wix.exe'), 'wix'].find(w => (w === 'wix' ? spawnSync('cmd.exe', ['/d', '/c', 'wix', '--version'], { encoding: 'utf8' }) : spawnSync(w, ['--version'], { encoding: 'utf8' })).status === 0);
if (!wix) {
  console.error('[msi] WiX v5 is missing — install it once (needs the .NET SDK):\n  dotnet tool install --global wix --version 5.0.2\nthen run this again.');
  process.exit(3);
}
const msi = path.join(WORK, file);
const r = spawnSync(wix, ['build', wxsFile, '-arch', 'x64', '-d', `Stage=${STAGE}`, '-o', msi], { stdio: 'inherit' });
if (r.status !== 0) { console.error(`[msi] wix build failed (${r.status})`); process.exit(1); }
fs.copyFileSync(msi, path.join(OUT, file));
const buf = fs.readFileSync(path.join(OUT, file));
const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify({ name, code, msi: msiVersion, platform: 'windows', file, size: buf.length, sha256, node: nodeV, radicle, commit: bj.commit, dirty: bj.dirty, built_at: bj.built_at }, null, 2) + '\n');
fs.rmSync(WORK, { recursive: true, force: true });
console.log(`[msi] dist/windows/${file} (${(buf.length / 1048576).toFixed(1)} MB, sha256 ${sha256.slice(0, 16)}…)\n      next: bash _tools/windows/publish-msi.sh (dry run), then --apply`);
