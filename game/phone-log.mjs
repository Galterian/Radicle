// Phone log (2026-12-14, user: "keep a small log file on the phone, so the next game can be analysed after the fact").
// The main thread's stdout/stderr carry every unit of the phone (mobile-entry.mjs pipes each worker's output there), but
// logcat rotates within hours. This keeps a copy in <dir>/game.log: each line stamped with the time, the noisiest
// per-message lines left out, appended asynchronously once a second (never a sync write on the hero's thread), rotated
// at MAX_BYTES into game.1.log … game.<KEEP>.log (≤ ~64 MB in all). PHONE_LOG=0 (mobile-entry.mjs): off.
// No \p{…} regex here (nodejs-mobile has no ICU).
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = Number(process.env.PHONE_LOG_MAX_BYTES || 16 * 1024 * 1024);
const KEEP = 3;
// one line per received message / per rejected copy: thousands an hour, nothing a later analysis needs
const NOISE = /libp2p rx #\d|bus rx #\d|stale snapshot #\d|gossip state: topics=/;

export function startPhoneLog(dir) {
  if (globalThis.__chaosPhoneLog) return globalThis.__chaosPhoneLog;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'game.log');
  let size = 0;
  try { size = fs.statSync(file).size; } catch {}
  let buf = [], partial = '', writing = false, dropped = 0;
  const stamp = () => new Date().toISOString().slice(5, 23).replace('T', ' ');   // MM-DD HH:MM:SS.mmm (UTC)
  const take = (chunk) => {
    const s = partial + (typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    const lines = s.split('\n');
    partial = lines.pop();
    if (partial.length > 8192) { lines.push(partial); partial = ''; }
    const t = stamp();
    for (const l of lines) { if (!l || NOISE.test(l)) continue; buf.push(`${t} ${l}\n`); }
    if (buf.length > 20000) { dropped += buf.length - 20000; buf = buf.slice(-20000); }   // the disk stalled: keep the newest
  };
  const rotate = () => {
    for (let i = KEEP; i >= 1; i--) {
      const from = i === 1 ? file : path.join(dir, `game.${i - 1}.log`), to = path.join(dir, `game.${i}.log`);
      try { fs.renameSync(from, to); } catch {}
    }
    size = 0;
  };
  const flush = () => {
    if (writing || !buf.length) return;
    if (dropped) { buf.unshift(`${stamp()} [phone-log] ${dropped} line(s) dropped (the disk was slow)\n`); dropped = 0; }
    const out = buf.join(''); buf = [];
    if (size + out.length > MAX_BYTES) rotate();
    writing = true;
    fs.appendFile(file, out, (e) => { writing = false; if (!e) size += Buffer.byteLength(out); });
  };
  const hook = (stream) => {
    const orig = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => { try { take(chunk); } catch {} return orig(chunk, ...rest); };
  };
  hook(process.stdout); hook(process.stderr);
  const timer = setInterval(flush, 1000); timer.unref?.();
  process.on('exit', () => { try { if (partial) buf.push(`${stamp()} ${partial}\n`); if (buf.length) fs.appendFileSync(file, buf.join('')); } catch {} });
  buf.push(`${stamp()} [phone-log] ---- started (pid ${process.pid}, ${process.env.CHAOSD6_APP_VERSION || 'version ?'}) → ${file}\n`);
  return (globalThis.__chaosPhoneLog = { file, flush });
}
