// Spoken lines in the player's language (user 2026-12-07: "use the text to speech <language> … Bulgarian, Japanese,
// Spanish"; "all the players … should sync the generated … not to ask the 8B to generate it each time"). The game's
// lines are English; a player who picked another language hears (and reads) them translated by the 8B, ONCE per
// (line, language) across everybody:
//   1. this device's cache  (<dir>/tr-<locale>.json, by trKey = sha256(locale | line))
//   2. the other players    (askPeers: a record another device already made — results only, never a prompt)
//   3. the 8B               (the caller's LLM route: local llama-server → own-team node → OCI; askJson of npc-mind.mjs)
// and every new translation is handed to `publish` so the others store it too. Cosmetic only: nothing here touches
// the game state, so a missing or different translation can never make peers diverge.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { normLang, langBase, LOCALES } from './js/tts-voices.js';

export const TR_MAX = 400;               // characters of one line
export const TR_CACHE_MAX = 5000;        // lines per language on one device (oldest dropped)
export const trKey = (text, lang) => crypto.createHash('sha256').update(`${normLang(lang)}|${String(text || '').trim()}`).digest('hex').slice(0, 24);
export const needsTranslation = (lang) => langBase(lang) !== 'en';
export const TR_SYSTEM = 'You translate short lines spoken by characters of a fantasy hex-map game. Keep the meaning, tone, names, numbers and emoji. Answer with JSON only.';
export const trPrompt = (text, lang) => `Translate into ${LOCALES[normLang(lang)]?.[0] || normLang(lang)}. Only the translation, nothing added.\nLine: ${String(text).slice(0, TR_MAX)}\nJSON: {"text": "..."}`;
export const trSchema = () => ({ type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string', maxLength: TR_MAX * 3 } } });
const clean = (s) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, TR_MAX * 3);

// a record from another device: { key, lang, src, text } — kept only when the key really is (src, lang)
export function parseTrRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const lang = normLang(r.lang), src = String(r.src || '').trim().slice(0, TR_MAX), text = clean(r.text);
  if (!src || !text || !needsTranslation(lang) || r.key !== trKey(src, lang)) return null;
  return { key: r.key, lang, src, text };
}

/**
 * createTranslator({ dir, configs, askJson, slotsFree?, askPeers?, publish?, log? })
 *  configs()          → the 8B configs in route order (peer.mjs parleyLlmConfigs filtered to tag ^8B; [] = only cache + peers)
 *  askJson(cfg, opts) → { json } | { error }           (npc-mind.mjs askJson)
 *  slotsFree(cfg)     → bool  (optional: a busy local 8B is skipped, the next route is tried)
 *  askPeers(rec)      → Promise<record|null>  (optional; rec = { key, lang, src }; resolve within ~4 s)
 *  publish(rec)       → void  (optional; a fresh translation for the others)
 * → { translate(text, lang) → Promise<string|null>, receive(rec) → bool, lookup(key, lang) → record|null, stats() }
 */
export function createTranslator({ dir, configs = () => [], askJson, slotsFree = null, askPeers = null, publish = null, log = () => {} } = {}) {
  const books = new Map();          // locale → Map(key → { src, text })
  const inflight = new Map();
  let made = 0, fromPeers = 0, hits = 0, failed = 0;
  const fileOf = (lang) => path.join(dir, `tr-${lang}.json`);
  const book = (lang) => {
    if (books.has(lang)) return books.get(lang);
    const m = new Map();
    try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(fileOf(lang), 'utf8')))) if (v?.src && v?.text) m.set(k, v); } catch { /* none yet */ }
    books.set(lang, m);
    return m;
  };
  const timers = new Map();
  const save = (lang) => {
    if (timers.has(lang)) return;
    timers.set(lang, setTimeout(() => {
      timers.delete(lang);
      try {
        const m = book(lang);
        while (m.size > TR_CACHE_MAX) m.delete(m.keys().next().value);
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${fileOf(lang)}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(m))); fs.renameSync(tmp, fileOf(lang));
      } catch (e) { log(`tts-translate: could not save ${lang}: ${e.message}`); }
    }, 2000));
    timers.get(lang).unref?.();
  };
  const store = (rec) => { const m = book(rec.lang); m.delete(rec.key); m.set(rec.key, { src: rec.src, text: rec.text }); save(rec.lang); };
  const lookup = (key, lang) => { const l = normLang(lang), v = book(l).get(key); return v ? { key, lang: l, src: v.src, text: v.text } : null; };
  const receive = (r) => { const rec = parseTrRecord(r); if (!rec || lookup(rec.key, rec.lang)) return false; store(rec); fromPeers++; return true; };

  async function viaLlm(src, lang) {
    for (const cfg of configs() || []) {
      if (slotsFree && cfg?.tag === '8B' && !(await slotsFree(cfg))) continue;   // the local 8B busy → the next route
      const r = await askJson(cfg, { system: TR_SYSTEM, user: trPrompt(src, lang), schema: trSchema(), name: 'translation', maxTokens: 300, timeoutMs: 30_000 });
      const text = clean(r?.json?.text);
      if (text) return text;
      log(`tts-translate: ${cfg?.name || cfg?.url || 'llm'} → ${r?.error || 'empty'}`);
    }
    return null;
  }
  async function translate(text, lang) {
    const src = String(text || '').trim().slice(0, TR_MAX), l = normLang(lang);
    if (!src || !needsTranslation(l)) return src || null;
    const key = trKey(src, l), have = lookup(key, l);
    if (have) { hits++; return have.text; }
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
      if (askPeers) {
        try { const got = parseTrRecord(await askPeers({ key, lang: l, src })); if (got) { store(got); fromPeers++; return got.text; } } catch { /* nobody has it */ }
      }
      const out = await viaLlm(src, l);
      if (!out) { failed++; return null; }
      const rec = { key, lang: l, src, text: out };
      store(rec); made++;
      try { publish?.(rec); } catch { /* best effort */ }
      return out;
    })().finally(() => inflight.delete(key));
    inflight.set(key, job);
    return job;
  }
  return { translate, receive, lookup, stats: () => ({ made, fromPeers, hits, failed, langs: [...books.keys()] }) };
}

// ---- this process's translator (peer.mjs configureTranslator at boot; /tts calls translateLine) ---------------------
// One per process, so /tts (a dynamic import of this module) and the peer's envelope handlers share the same cache.
let _tr = null;
export function configureTranslator(opts) { _tr = createTranslator(opts); return _tr; }
export const translator = () => _tr;
// → Promise<string|null>: the line in `lang` (the English line itself for English), null when nobody can translate it
// yet. Cached: a second call for the same (line, lang) — the playback after the prefetch — answers from memory.
export function translateLine(text, lang) {
  if (!needsTranslation(lang)) return Promise.resolve(String(text || '').trim() || null);
  return _tr ? _tr.translate(text, lang) : Promise.resolve(null);
}
