// node tools/tts-polite-check.mjs — tts.mjs as a polite client of the Edge voice service (user 2026-12-07 "do 1. and 2. and 3."):
// 1. at most TTS_PARALLEL synths at once  2. rest after HTTP 429 / repeated failures, 60 s then 5 min, a success ends it
// 3. the disk cache pruned under TTS_CACHE_BYTES. No network: a stand-in synth (_ttsTest).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ttsCached, ttsStatus, ttsPrune, _ttsTest, TTS_PARALLEL, TTS_REST_MS } from '../tts.mjs';

let failsN = 0;
const ok = (label, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? ` ${extra}` : ''}`); if (!cond) failsN++; };
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tts-polite-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const origWarn = console.warn; const warns = []; console.warn = (m) => warns.push(String(m));

// 1. parallel cap
let now = 0, peak = 0;
_ttsTest({ reset: true, impl: async () => { now++; peak = Math.max(peak, now); await sleep(60); now--; return Buffer.alloc(1000); } });
const d1 = dir();
await Promise.all(Array.from({ length: 7 }, (_, i) => ttsCached(d1, `line ${i}`, { voice: 'v' })));
ok(`7 lines at once → at most ${TTS_PARALLEL} synths in flight`, peak === TTS_PARALLEL, `(peak ${peak})`);
ok('all 7 written', fs.readdirSync(d1).filter(f => f.endsWith('.mp3')).length === 7);
let calls = 0;
_ttsTest({ impl: async () => { calls++; return Buffer.alloc(10); } });
const hit = await ttsCached(d1, 'line 3', { voice: 'v' });
ok('a cached line needs no synth', hit.hit && calls === 0);

// 2. back-off
_ttsTest({ reset: true, impl: async () => { calls++; throw new Error('tts: HTTP 429'); } });
calls = 0;
const d2 = dir();
const r1 = await ttsCached(d2, 'first', {}).then(() => 'ok', (e) => e.message);
ok('HTTP 429 → rejected', r1 === 'tts: HTTP 429');
const s1 = ttsStatus();
ok(`… and resting ~${TTS_REST_MS[0] / 1000} s`, s1.resting_s > TTS_REST_MS[0] / 1000 - 3 && s1.resting_s <= TTS_REST_MS[0] / 1000, `(${s1.resting_s} s)`);
const r2 = await ttsCached(d2, 'second', {}).then(() => 'ok', (e) => e.message);
ok('resting: a new line is refused at once, no call', r2 === 'tts: resting' && calls === 1);
await ttsCached(d1, 'line 1', { voice: 'v' }).then((r) => ok('resting: cached lines still play', r.hit), () => ok('resting: cached lines still play', false));
ok('the rest is logged once', warns.filter(w => /resting/.test(w)).length === 1, `(${warns.length})`);
// the rest ends, the next line hits a 429 again -> 5 min; then a success clears the escalation
_ttsTest({ endRest: true, impl: async () => { throw new Error('tts: HTTP 429'); } });
await ttsCached(d2, 'third', {}).catch(() => {});
const s2 = ttsStatus().resting_s;
ok('the next 429 after a rest -> 5 min', s2 > 295 && s2 <= 300, '(' + s2 + ' s)');
_ttsTest({ endRest: true, impl: async () => Buffer.alloc(5) });
await ttsCached(d2, 'fourth', {});
_ttsTest({ impl: async () => { throw new Error('tts: HTTP 429'); } });
await ttsCached(d2, 'fifth', {}).catch(() => {});
const s3 = ttsStatus().resting_s;
ok('a success in between -> back to 60 s', s3 > 55 && s3 <= 60, '(' + s3 + ' s)');
// repeated failures (not 429)
_ttsTest({ reset: true, impl: async () => { throw new Error('tts: closed'); } });
const d3 = dir();
for (let i = 0; i < 3; i++) await ttsCached(d3, `f${i}`, {}).catch(() => {});
ok('3 failures in a row → resting', ttsStatus().resting_s > 0);
_ttsTest({ reset: true, impl: async () => { throw new Error('tts: closed'); } });
for (let i = 0; i < 2; i++) await ttsCached(d3, `g${i}`, {}).catch(() => {});
_ttsTest({ impl: async () => Buffer.alloc(5) });
await ttsCached(d3, 'g-ok', {});
_ttsTest({ impl: async () => { throw new Error('tts: closed'); } });
for (let i = 0; i < 2; i++) await ttsCached(d3, `h${i}`, {}).catch(() => {});
ok('a success in between resets the count (2 + ok + 2 → not resting)', ttsStatus().resting_s === 0);
// 3. cache cap
const d4 = dir();
for (let i = 0; i < 12; i++) { const f = path.join(d4, `${i}.mp3`); fs.writeFileSync(f, Buffer.alloc(100_000)); const t = new Date(Date.now() - (12 - i) * 1000); fs.utimesSync(f, t, t); }
const n = ttsPrune(d4, 500_000);
const left = fs.readdirSync(d4).sort((a, b) => parseInt(a) - parseInt(b));
ok('prune: 1.2 MB → under 0.5 MB, the oldest go first', n === 7 && left.join() === '7.mp3,8.mp3,9.mp3,10.mp3,11.mp3', `(${n} dropped, left ${left.join(' ')})`);
_ttsTest({ reset: true, impl: async () => Buffer.alloc(2_000_000) });
const d5 = dir();
for (let i = 0; i < 7; i++) await ttsCached(d5, `big ${i}`, {});   // 14 MB written; the first write prunes (then once a minute)
const sz = fs.readdirSync(d5).reduce((s, f) => s + fs.statSync(path.join(d5, f)).size, 0);
ok('ttsCached prunes by itself, at most once a minute', sz === 14_000_000, `(${(sz / 1e6).toFixed(0)} MB — the first prune ran at 2 MB, the next is due in a minute)`);

_ttsTest({ reset: true });
console.warn = origWarn;
console.log(failsN ? `${failsN} check(s) FAILED` : 'all tts-polite checks passed');
process.exit(failsN ? 1 : 0);
