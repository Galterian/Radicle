// The chaosD6 Windows app's start (user 2026-12-15: "make an windows release"). The MSI (_tools/windows/build-msi.mjs)
// installs, per user, into %LOCALAPPDATA%\Programs\chaosD6:
//   node\node.exe                    the Node.js runtime
//   app\desktop-entry.mjs            this file; the Start menu / desktop shortcut runs `node\node.exe app\desktop-entry.mjs`
//   app\nodejs-project\              the phone's node bundle (_tools/stage-bundle.sh … windows) + boot-entry.mjs
//   radicle\*.exe                    Radicle built for Windows, when it was there at build time (on the PATH; not wired yet)
// It is the phone app on a desktop: boot-entry.mjs copies the bundle to %LOCALAPPDATA%\chaosD6 (saves, profile, logs and
// sprites live there, kept across updates and uninstalls), mobile-entry.mjs serves the start menu and then the game on
// http://127.0.0.1:7401 and the browser opens it. Started again while it runs: only the browser opens. Closing its
// (minimized) window stops the game. CHAOSD6_NO_BROWSER=1: no browser (a test run).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const install = here('..');
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
process.env.CHAOSD6_ROOT ||= path.join(local, 'chaosD6');
fs.mkdirSync(process.env.CHAOSD6_ROOT, { recursive: true });
process.env.CHAOSD6_DEVICE_LABEL ||= 'windows';
process.env.CHAOSD6_PLATFORM ||= 'windows';
const radBin = path.join(install, 'radicle');
if (fs.existsSync(path.join(radBin, 'rad.exe'))) process.env.PATH = `${radBin}${path.delimiter}${process.env.PATH || ''}`;
const port = process.env.PEER_PORT_HTTP ||= '7401';
const base = `http://127.0.0.1:${port}`;
const open = (u) => process.env.CHAOSD6_NO_BROWSER || spawn('explorer.exe', [u], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
const answers = async (p) => { try { return (await fetch(base + p, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };
// the page to open: the start menu, or the game when one already runs
const page = async () => (await answers('/api/dimensions/local')) ? `${base}/?mobile=1&menu=1` : (await answers('/status')) ? `${base}/?peer=${port}&mobile=1` : null;

const running = await page();
if (running) { console.log(`[windows] chaosD6 already runs on ${base}: opening it`); open(running); process.exit(0); }
console.log(`[windows] chaosD6 — node ${process.version}, data ${process.env.CHAOSD6_ROOT} — close this window to stop the game`);
(async () => { for (let i = 0; i < 240; i++) { const u = await page(); if (u) { open(u); return; } await new Promise(r => setTimeout(r, 1000)); } })();
await import(pathToFileURL(here('./nodejs-project/boot-entry.mjs')).href);
