// Text to speech for the speech balloons (user 2026-12-07: "Integrate edge-tts, based on the NPC personality").
// A small Node client of the Edge "read aloud" service, the protocol the edge-tts Python package speaks (one WebSocket a
// line: speech.config, then the SSML; binary frames carry the mp3). Needs only `ws`, so it runs on the desktop and in the
// phone's nodejs-mobile alike. The voice comes from the speaker (team-talk.mjs voiceOf: gender, age, temper → a neural
// voice, rate and pitch). ttsCached keeps every mp3 on disk by the hash of (voice, rate, pitch, text): a line is fetched
// once, then served from the file. Cosmetic only: nothing here touches the game state.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import WebSocket from 'ws';

const TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM = '143.0.3650.75';   // edge-tts 7.4.2 (constants.py); the service answers 403 to an older pair
const WSS = 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';
const FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

// ---- Sec-MS-GEC v2 (edge-tts 7.4.2 drm.py, ported line by line; tools/tts-check.mjs compares it with the Python):
// "<cs64 16 hex>-<sha256 64 hex>" of the Windows file time (100 ns since 1601, rounded down to 5 minutes) + the token.
// All arithmetic is mod 2^32 (>>> 0, Math.imul), which is what the Python's masks give.
const u = (x) => x >>> 0;
const rol16 = (v) => u((v << 16) | (v >>> 16));
const rotr = (v, n) => u((v >>> n) | (v << (32 - n)));
const sig0 = (v) => u((v >>> 7) ^ (v << 25) ^ (v >>> 18) ^ (v << 14) ^ (v >>> 3));
const sig1 = (v) => u((v >>> 17) ^ (v << 15) ^ (v >>> 19) ^ (v << 13) ^ (v >>> 10));
const SHA_INITIAL = [0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19];
const SHA_STATE = [0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2];
const SHA_SCHEDULE = [0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6, 0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564];
const K = [0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5, 0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
  0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA, 0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
  0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85, 0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
  0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3, 0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2];
const SHA_ADJ = 0xC9DC06A7;
const K_BLOCK = [...K.slice(0, 14), SHA_ADJ, ...K.slice(15)];
const SIG0_ADJ = 0x059C0B80, SIG1_ADJ = 0x000B92C0;
const CS64_CO = [[0xE82E91B1, 0xB32700D0], [0x44DE24C6, 0x88DFF51D], [0x3BEB65BC, 0x29514038], [0xC89C5933, 0xB328CBDF], [0x8D1EC211, 0xD405B4D5], [0x314EF5D5, 0x26E55F3C], [0xE92491B1, 0x607801C6],
  [0xF0A5B9D5, 0x82B2C1FB], [0x06064CF3, 0xFA51A3DA], [0xDA79FA60, 0x207CC464], [0xBED20560, 0x3C3C74F3], [0x89F9C9F8, 0xD2D14B61], [0x35FA38C6, 0xBB04A2C1], [0xCB49E3C6, 0xC5626167]];
const CS64_FACTOR = 0x82893933, CS64_ADJ0 = 0xF2F90B1A, CS64_ADJ1 = 0x0B1A0000;

// SHA-256 rounds (plain order; the Python's unrolled form computes the same), from round `first`
function shaRounds(state, w, first = 0) {
  let [a, b, c, d, e, f, g, h] = state;
  const k = first === 14 ? K_BLOCK : K;
  for (let i = first; i < 64; i++) {
    const t1 = u(h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + u(g ^ (e & (f ^ g))) + k[i] + w[i]);
    const t2 = u(u(rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + u((a & b) | (c & (a | b))));
    h = g; g = f; f = e; e = u(d + t1); d = c; c = b; b = a; a = u(t1 + t2);
  }
  return [a, b, c, d, e, f, g, h];
}
function expand(w, first = 16) {
  for (let i = first; i < 64; i++) w.push(u(sig1(w[i - 2]) + w[i - 7] + sig0(w[i - 15]) + w[i - 16]));
}
function shaInit(d7) {
  const w = [...Array(14).fill(0), (d7[0] << 16 | d7[1] << 8 | d7[2]) >>> 0, d7.readUInt32BE(3)];
  for (let i = 16; i < 30; i++) {
    let v = SHA_SCHEDULE[i - 16];
    if (i - 2 >= 14) v += i === 16 ? u(sig1(w[i - 2]) ^ SIG1_ADJ) : sig1(w[i - 2]);
    if (i - 7 >= 14) v += w[i - 7];
    if (i - 15 >= 14) v += i === 29 ? u(sig0(w[i - 15]) ^ SIG0_ADJ) : sig0(w[i - 15]);
    w.push(u(v));
  }
  w.push(u(sig1(w[28]) + w[23] + sig0(w[15]) + w[14] + SHA_ADJ - K[14]));
  expand(w, 31);
  const work = shaRounds(SHA_STATE, w, 14);
  return SHA_INITIAL.map((x, i) => u(x + work[i]));
}
function shaDigest(data) {
  const length = 57 + data.length, tail = data.subarray(7);
  const padLen = (((55 - length) % 64) + 64) % 64;
  const padded = Buffer.alloc(tail.length + 1 + padLen + 8);
  tail.copy(padded, 0); padded[tail.length] = 0x80;
  padded.writeBigUInt64BE(BigInt(length * 8), padded.length - 8);
  let state = shaInit(data.subarray(0, 7));
  for (let off = 0; off < padded.length; off += 64) {
    const w = Array.from({ length: 16 }, (_, i) => padded.readUInt32BE(off + 4 * i));
    expand(w);
    const work = shaRounds(state, w);
    state = state.map((x, i) => u(x + work[i]));
  }
  const out = Buffer.alloc(32);
  state.forEach((x, i) => out.writeUInt32BE(x, 4 * i));
  return out;
}
function cs64(data, digest) {
  let ka = digest.readUInt32LE(0) | 1, kb = digest.readUInt32LE(4) | 1;
  ka = u(ka); kb = u(kb);
  const fac = [u(Math.imul(ka, CS64_FACTOR)), u(Math.imul(kb, CS64_FACTOR))];
  const terms = CS64_CO.map(([c], i) => u(Math.imul(c, fac[i % 2]))), offs = CS64_CO.map(([, o]) => o);
  const bytes = Buffer.concat([Buffer.from([0]), data]);
  const padded = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
  const words = Array.from({ length: padded.length / 4 }, (_, i) => padded.readUInt32LE(4 * i));
  if (words.length % 2) words.push(0);
  words.forEach((wd, i) => {
    let term = Math.imul(wd, i % 2 === 0 ? ka : kb), off = Math.imul(rol16(wd), i % 2 === 0 ? 0xEF0569FB : 0xC31713DB);
    if (i === 0) { term = u(term) + u(Math.imul(CS64_ADJ0, fac[0])); off = u(off) + CS64_ADJ1; }
    terms.push(u(term)); offs.push(u(off));
  });
  let swapAcc = 0, swapLast = 0, st = 0, acc = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i], y = terms[i + 1];
    let t = rol16(u(offs[i] + x)), q = u(Math.imul(t, 0x76F50F34));
    swapAcc = u(swapAcc + u(u(Math.imul(rol16(q), 0xC3EFEA97)) + q));
    t = rol16(u(offs[i + 1] + y)); q = u(Math.imul(t, 0x1881CE3C));
    swapLast = u(u(Math.imul(rol16(q), 0x35BD1EC9)) + q);
    swapAcc = u(swapAcc + swapLast);
    st = u(u(Math.imul(st, ka)) + x);
    st = u(Math.imul(rol16(st), 0xCF98B111));
    st = u(Math.imul(rol16(st), 0x87085B9F));
    st = u(Math.imul(rol16(st), 0x12CEB96D));
    st = u(Math.imul(rol16(st), 0x257E1D83));
    acc = u(acc + st);
    t = u(u(Math.imul(st, kb)) + y);
    t = u(Math.imul(rol16(t), 0xA27416F5));
    t = u(Math.imul(rol16(t), 0xD38396FF));
    st = u(Math.imul(rol16(u(Math.imul(rol16(t), 0x7C932B89))), 0xBFA49F69));
    acc = u(acc + st);
  }
  return [u(swapLast ^ st), u(swapAcc ^ acc)];
}
let clockSkewS = 0;   // the server's Date minus ours, learnt from a 403 (drm.py handle_client_response_error)
export function secMsGec(unixS = Date.now() / 1000 + clockSkewS) {
  let t = unixS + 11644473600;
  t -= t % 300;
  const data = Buffer.from(`${BigInt(t * 1e7)}${TOKEN}`, 'ascii');   // the double product, printed exactly (Python's :.0f)
  const dg = shaDigest(data), [c0, c1] = cs64(data, dg), cb = Buffer.alloc(8);
  cb.writeUInt32LE(c0, 0); cb.writeUInt32LE(c1, 4);
  return `${cb.toString('hex').toUpperCase()}-${dg.toString('hex').toUpperCase()}`;
}
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
// the words only: no emoji or pictographs (explicit ranges — the phone's nodejs-mobile has no \p{...}), no stage marks
export function speakable(text) {
  return String(text || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\([^)]*\)/g, ' ').replace(/[*_~`#<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}
const sgn = (n, unit) => `${n >= 0 ? '+' : ''}${Math.round(n)}${unit}`;
export function ssml(text, { voice = 'en-US-GuyNeural', rate = 0, pitch = 0, volume = 0 } = {}) {   // volume: b1's voiceFor (a sneak speaks softly)
  const lang = /^([a-z]{2}-[A-Z]{2})-/.exec(voice)?.[1] || 'en-US';
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'><voice name='${voice}'><prosody pitch='${sgn(pitch, 'Hz')}' rate='${sgn(rate, '%')}' volume='${sgn(Math.max(-50, Math.min(50, Number(volume) || 0)), '%')}'>${xmlEsc(text)}</prosody></voice></speak>`;
}

// text → mp3 Buffer (rejects on an error or after timeoutMs)
export function synth(text, voice = {}, { timeoutMs = 15_000 } = {}) {
  const words = speakable(text);
  if (!words) return Promise.reject(new Error('nothing to say'));
  const id = crypto.randomUUID().replace(/-/g, '');
  const url = `${WSS}?TrustedClientToken=${TOKEN}&ConnectionId=${id}&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=2-${CHROMIUM}`;
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: {
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM.split('.')[0]}.0.0.0 Safari/537.36 Edg/${CHROMIUM.split('.')[0]}.0.0.0`,
        Pragma: 'no-cache', 'Cache-Control': 'no-cache', 'Accept-Language': 'en-US,en;q=0.9',
        Cookie: `muid=${crypto.randomBytes(16).toString('hex').toUpperCase()};`,
      },
    });
    const parts = [];
    let done = false;
    const end = (err, buf) => { if (done) return; done = true; clearTimeout(timer); try { ws.close(); } catch {} err ? reject(err) : resolve(buf); };
    const timer = setTimeout(() => end(new Error('tts: no answer in time')), timeoutMs);
    ws.on('open', () => {
      const ts = new Date().toUTCString();
      ws.send(`X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n`
        + `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"${FORMAT}"}}}}`);
      ws.send(`X-RequestId:${id}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n${ssml(words, voice)}`);
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const b = Buffer.from(data), n = b.readUInt16BE(0), head = b.subarray(2, 2 + n).toString('utf8');
        if (/Path:audio/.test(head)) parts.push(b.subarray(2 + n));
      } else if (/Path:turn\.end/.test(String(data))) end(parts.length ? null : new Error('tts: no audio'), Buffer.concat(parts));
    });
    ws.on('unexpected-response', (_q, res) => {
      const sd = Date.parse(res.headers?.date || '');
      if (res.statusCode === 403 && Number.isFinite(sd)) clockSkewS += sd / 1000 - (Date.now() / 1000 + clockSkewS);   // the next try uses the server's clock
      end(new Error(`tts: HTTP ${res.statusCode}`));
    });
    ws.on('error', (e) => end(e));
    ws.on('close', () => end(parts.length ? null : new Error('tts: closed'), Buffer.concat(parts)));
  });
}

// ---- being a polite client of an unofficial service (user 2026-12-07: "do 1. and 2. and 3.") --------------------------
// 1. at most TTS_PARALLEL synths at once on this device; the rest wait in line (a team-talk scene queues several)
// 2. HTTP 429, or TTS_FAILS_REST failures in a row → rest TTS_REST_MS[0] (60 s), then [1] (5 min) each further time,
//    until one synth succeeds; resting, a line not in the cache is refused at once ('tts: resting' → /tts stays silent)
// 3. the disk cache stays under TTS_CACHE_BYTES (ttsPrune, the oldest first), checked at most once a minute
export const TTS_PARALLEL = 2, TTS_FAILS_REST = 3, TTS_REST_MS = [60_000, 300_000], TTS_CACHE_BYTES = 10 * 1024 * 1024;
let active = 0, fails = 0, rests = 0, restUntil = 0, synthImpl = null;
const waiting = [];
// tests only (tools/tts-polite-check.mjs): a stand-in for synth, and a clean slate
export function _ttsTest({ impl = null, reset = false, endRest = false } = {}) { synthImpl = impl; if (endRest) restUntil = 0; if (reset) { active = 0; fails = 0; rests = 0; restUntil = 0; waiting.length = 0; prunedAt.clear(); } }
const resting = () => Date.now() < restUntil;
function rest(why) {
  restUntil = Date.now() + TTS_REST_MS[Math.min(rests, TTS_REST_MS.length - 1)];
  rests++;
  console.warn(`tts: resting ${Math.round((restUntil - Date.now()) / 1000)} s (${why}) — the balloons stay silent meanwhile`);
}
async function politeSynth(text, voice) {
  if (resting()) throw new Error('tts: resting');
  if (active >= TTS_PARALLEL) await new Promise((r) => waiting.push(r));
  active++;
  try {
    if (resting()) throw new Error('tts: resting');   // the rest began while this line waited
    const buf = await (synthImpl || synth)(text, voice);
    fails = 0; rests = 0;
    return buf;
  } catch (e) {
    if (e?.message !== 'nothing to say' && e?.message !== 'tts: resting') {
      fails++;
      if (/HTTP 429/.test(e?.message || '')) rest('HTTP 429: too many requests');
      else if (fails >= TTS_FAILS_REST) { rest(`${fails} failures in a row, last: ${e?.message}`); fails = 0; }
    }
    throw e;
  } finally {
    active--;
    waiting.shift()?.();
  }
}
const prunedAt = new Map();
function prunePolitely(dir) {
  if (Date.now() - (prunedAt.get(dir) || 0) < 60_000) return;
  prunedAt.set(dir, Date.now());
  ttsPrune(dir, TTS_CACHE_BYTES);
}
export const ttsStatus = () => ({ active, queued: waiting.length, fails, resting_s: resting() ? Math.ceil((restUntil - Date.now()) / 1000) : 0 });

// The cached mp3 of a line: { file, hit } — dir = the profile's tts cache. One fetch per key at a time.
const inflight = new Map();
export const ttsKey = (text, v = {}) => crypto.createHash('sha256').update(`${v.voice || ''}|${v.rate || 0}|${v.pitch || 0}${v.volume ? `|v${v.volume}` : ''}|${speakable(text)}`).digest('hex').slice(0, 32);
export async function ttsCached(dir, text, voice = {}) {
  const key = ttsKey(text, voice), file = path.join(dir, `${key}.mp3`);
  if (fs.existsSync(file)) { try { const t = new Date(); fs.utimesSync(file, t, t); } catch {} return { file, hit: true }; }   // a hit is fresh again (ttsPrune drops the oldest)
  if (!inflight.has(key)) inflight.set(key, (async () => {
    const buf = await politeSynth(text, voice);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file);
    prunePolitely(dir);
    return { file, hit: false };
  })().finally(() => inflight.delete(key)));
  return inflight.get(key);
}
// A line said in pieces (user 2026-12-08: "speed talking and slow it down with variable Hz like a threatening"): the
// free voice takes one prosody per request, so arc = [[share of the words %, rate %, pitch Hz, volume %] …] (js/
// tts-voices.js voiceFxOf) splits the words, each piece is its own synth on top of the voice's prosody, and the mp3s
// (one format, frame by frame) are joined into one cached file. One piece, or under 5 words → ttsCached as before.
const cl = (x, m) => Math.max(-m, Math.min(m, Math.round(Number(x) || 0)));
export async function ttsCachedArc(dir, text, voice = {}, arc = null) {
  const words = speakable(text).split(' ').filter(Boolean);
  const rows = (Array.isArray(arc) ? arc : []).filter(a => Array.isArray(a) && a[0] > 0);
  if (rows.length < 2 || words.length < 5) return ttsCached(dir, text, voice);
  const key = ttsKey(text, { ...voice, voice: `${voice.voice || ''}|arc${JSON.stringify(rows)}` }), file = path.join(dir, `${key}.mp3`);
  if (fs.existsSync(file)) { try { const t = new Date(); fs.utimesSync(file, t, t); } catch {} return { file, hit: true }; }
  if (!inflight.has(key)) inflight.set(key, (async () => {
    const total = rows.reduce((s, a) => s + a[0], 0), pieces = [];
    let at = 0;
    rows.forEach((a, i) => {
      const left = words.length - at, after = rows.length - 1 - i;
      const n = i === rows.length - 1 ? left : Math.max(2, Math.min(left - 2 * after, Math.round((words.length * a[0]) / total)));
      if (n > 0) { pieces.push([words.slice(at, at + n).join(' '), a]); at += n; }
    });
    const parts = await Promise.all(pieces.map(([t, a]) => ttsCached(dir, t, { voice: voice.voice, rate: cl((voice.rate || 0) + a[1], 50), pitch: cl((voice.pitch || 0) + a[2], 50), volume: cl((voice.volume || 0) + a[3], 50) })));
    const buf = Buffer.concat(parts.map(p => fs.readFileSync(p.file)));
    for (const p of parts) if (!p.hit) { try { fs.unlinkSync(p.file); } catch {} }   // the pieces are never asked for alone
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file);
    prunePolitely(dir);
    return { file, hit: false };
  })().finally(() => inflight.delete(key)));
  return inflight.get(key);
}
// Keep the cache under capBytes (b1's measure 2026-12-07: ~30 KB a line → 10 MB ≈ 300 lines): the oldest go first.
export function ttsPrune(dir, capBytes = 10 * 1024 * 1024) {
  let files;
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.mp3')).map(f => { const p = path.join(dir, f), st = fs.statSync(p); return { p, size: st.size, t: st.mtimeMs }; }); } catch { return 0; }
  let total = files.reduce((s, f) => s + f.size, 0), n = 0;
  for (const f of files.sort((a, b) => a.t - b.t)) { if (total <= capBytes) break; try { fs.unlinkSync(f.p); total -= f.size; n++; } catch {} }
  return n;
}
