// Phase C of the village redesign (user 2026-11-29): talking to MY units and to other players' heroes.
//
// 1. Ally commands. A hero's talk card on any unit it leads (hired villagers / mercenaries, summons, bound creatures,
//    team allies that follow it) offers "Hold the line!" / "Full back!" / "Follow my lead!" (user 2026-11-29: the label is
//    "Full back!"; the internal id stays 'fallback'). The command is the hero's, it holds for EVERY follower until
//    changed and is SAVED: the hero's in its profile character (`follow_cmd`, else an order file), each follower keeps
//    the last order it received in its own order file (saveOrder / loadOrder) — so a unit stays in the state last
//    ordered across restarts; "Follow my lead!" only when nothing was ever ordered. Planning only: the hero publishes it as the snapshot string
//    `follow_cmd` (+ the loopback /summon-hold heartbeat to its own companions) and each follower's own npcPlan reads
//    it. Never in the state hash (regionState hashes id / tile / life of the revealers only), never in a reveal.
//
// 2. Parley between two heroes on the same side (non-hostile). One request frame, one reply frame over a DIRECT libp2p
//    stream /chaos/<dim>/parley/1 (map-sync.mjs framing) — never the nostr bus. No LLM prompt goes over the wire: the
//    asker's own model phrases the FACTS the other hero's peer answers with (and the question it guesses from the
//    asker's own context). Ops:
//      {op:'hello', from}                                   → {op:'hello', name, archive:[card], raid}
//      {op:'search', from, subject, question}               → {op:'answer', facts, text}      (automatic, no consent)
//      {op:'raid_invite', from, name, vid, n, target}       → {op:'pending', id} | {op:'refused', why}
//      {op:'raid_answer', from, id, yes, facts, text}       → {op:'ok'}                       (the invited hero → me)
//      {op:'trade_offer', from, name, tid, give, take}      → {op:'pending'} | {op:'refused', why}
//      {op:'trade_accept', from, tid, give, take}           → {op:'trade_commit', tid} | {op:'trade_cancel', tid, why}
//      {op:'trade_decline', from, tid}                      → {op:'ok'}
//      {op:'trade_status', from, tid, state}                → {op:'status', state}          (reconcile, see tradeNext)
//    A trade (any archive card: built-in, won, met proposal cards — with their refs): the offerer proposes the EXACT
//    pair; the other side's player says "That is a deal" → it re-sends the pair mirrored (trade_accept); the offerer
//    checks it is the same pair, applies its side ONCE (trade id kept in the profile: `trades`) and answers
//    trade_commit; only then the accepter applies its side (same id, same idempotence). A repeated accept of a done
//    trade is answered trade_commit again, so the accepter's retries never double anything.
//    Half-done trades (user 2026-11-29: "an unfinished trade either COMPLETES or GIVES THE CARD BACK when both players are
//    next in a game together"): each side WRITES AHEAD a pending record in its profile (trade id, both sides, the exact
//    pair with refs, which half is done) before any card moves — the offerer when the offer is pending ('offered'), the
//    accepter before it accepts ('reserved'); applying a half moves the cards and marks it 'applied' in ONE profile
//    write. A card in a pending trade is held: not tradeable, not playable, not movable to the deck. Whenever the
//    counterpart is seen (boot included) the two exchange trade_status; tradeNext(mine, theirs) says what each does —
//    finish when both can, the side that gave its card gets it back when the other never applied (or cannot), clear
//    the record when both applied. A counterpart never seen again leaves the record pending (logged, retried).
//
// Pure helpers + the RPC attach + one short-line LLM call. Node 18 compatible.
import fs from 'node:fs';
import path from 'node:path';
import { encodeFrame, createFrameDecoder } from './map-sync.mjs';
import { authHeaders } from './oci-auth.mjs';

export const PARLEY_PROTO = (dimId) => `/chaos/${dimId}/parley/1`;

// ---- ally commands ---------------------------------------------------------------------------------------------
// 'kill' (user 2026-12-05, "Kill 'em all"): attack the nearest enemy inside the leader's threat area (peer.mjs THREAT_AREA)
// 'patrol' (user 2026-12-06, "patrol around"): attack the nearest enemy within PATROL_RADIUS of the follower itself
export const FOLLOW_CMDS = Object.freeze(['follow', 'hold', 'fallback', 'kill', 'patrol']);
export const PATROL_RADIUS = 10;
export const FOLLOW_CMD_ASK = Object.freeze({ hold: 'Hold the line!', fallback: 'Full back!', follow: 'Follow my lead!', kill: "Kill 'em all!", patrol: 'Patrol around!' });
export const FOLLOW_CMD_SAY = Object.freeze({
  hold: ['We hold here!', 'Not one step back.', 'Holding the line!'],
  fallback: ['Full back!', 'Back behind you — on your word.', 'We give ground when they come.'],
  follow: ['Lead on!', 'At your side.', 'Where you go, we go.'],
  kill: ['No mercy!', 'They will not get near you.', 'Blood and steel!'],
  patrol: ['On the prowl.', 'Nothing gets past us.', 'We sweep the ground around.'],
});
export const normFollowCmd = (x) => (FOLLOW_CMDS.includes(x) ? x : 'follow');
// The saved order (one small JSON file per unit, written atomically): → 'follow' | 'hold' | 'fallback' | 'kill' | 'patrol' | '' (never ordered).
export function loadOrder(file) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return FOLLOW_CMDS.includes(j?.cmd) ? j.cmd : ''; } catch { return ''; }
}
export function saveOrder(file, cmd, extra = {}) {
  if (!file || !FOLLOW_CMDS.includes(cmd)) return false;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ cmd, at: new Date().toISOString(), ...extra }));
    fs.renameSync(tmp, file);
    return true;
  } catch { return false; }
}
export const orderFileName = (key) => `${String(key).replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 80) || 'unit'}.json`;
export const FALLBACK_RADIUS = 5;   // "when enemies are near": an enemy within this many hexes of the follower

export const hexDist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
export function hexesWithin(c, R) {
  const out = [];
  for (let dq = -R; dq <= R; dq++) for (let dr = Math.max(-R, -dq - R); dr <= Math.min(R, -dq + R); dr++) out.push({ q: c.q + dq, r: c.r + dr });
  return out;
}
// "Full back!" — a safer hex: within `within` of my hero, free (or mine), FARTHER from the nearest enemy than my hero
// is (at least behind the hero relative to that enemy); the one farthest from every threat, then the nearest to me.
// → { q, r } | null (no such hex: the caller steps straight away from the enemy).
export function fallbackSpot({ me, hero, threats, free, within = 2 }) {
  if (!hero || !threats?.length) return null;
  const foe = [...threats].sort((a, b) => hexDist(me, a) - hexDist(me, b) || a.q - b.q || a.r - b.r)[0];
  const behind = hexDist(hero, foe);
  const minD = (t) => Math.min(...threats.map(x => hexDist(t, x)));
  const c = hexesWithin(hero, within).filter(t => !(t.q === hero.q && t.r === hero.r) && ((t.q === me.q && t.r === me.r) || free(t.q, t.r)) && hexDist(t, foe) > behind)
    .map(t => ({ ...t, safe: minD(t), near: hexDist(t, me) }))
    .sort((a, b) => b.safe - a.safe || a.near - b.near || a.q - b.q || a.r - b.r);
  return c[0] ? { q: c[0].q, r: c[0].r } : null;
}
// The neighbour of `me` farthest from the threats (the last resort of a fall back). → { q, r } | null
export function stepAway({ me, threats, free }) {
  const minD = (t) => Math.min(...threats.map(x => hexDist(t, x)));
  const here = minD(me);
  const c = hexesWithin(me, 1).filter(t => hexDist(t, me) === 1 && free(t.q, t.r) && minD(t) > here).sort((a, b) => minD(b) - minD(a) || a.q - b.q || a.r - b.r);
  return c[0] || null;
}

// ---- cards (trades) ----------------------------------------------------------------------------------------------
const SHA64 = /^[0-9a-f]{64}$/;
const CARD_ID = /^(skill|effect)_[a-z0-9_]+$/;
// A card as it travels: { kind, id, name?, ref? (a foreign card's ref, kept whole), met?, custom? } — or null.
export function cleanCard(c) {
  if (!c || (c.kind !== 'skill' && c.kind !== 'effect') || !CARD_ID.test(String(c.id || '')) || !String(c.id).startsWith(c.kind)) return null;
  const o = { kind: c.kind, id: c.id };
  if (typeof c.name === 'string' && c.name) o.name = c.name.replace(/[\u0000-\u001f<>`]/g, ' ').slice(0, 60);
  if (c.ref && typeof c.ref === 'object' && SHA64.test(String(c.ref.sha256 || '')) && c.ref.id === c.id) o.ref = JSON.parse(JSON.stringify(c.ref));
  if (c.met) o.met = true;
  if (c.custom) o.custom = true;
  return o;
}
export const cardKey = (c) => `${c?.kind}:${c?.id}:${c?.ref?.sha256 || ''}`;
export const sameCard = (a, b) => !!a && !!b && cardKey(a) === cardKey(b);
export const cardName = (c) => c?.name || String(c?.id || '').replace(/^(effect|skill)_/, '').replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
// A random pair (their card, my card) — never the same card on both sides. → { give: mine, take: theirs } | null
export function pickTradePair(mine, theirs, rnd = Math.random) {
  const m = (mine || []).map(cleanCard).filter(Boolean), t = (theirs || []).map(cleanCard).filter(Boolean);
  const pairs = [];
  for (const a of m) for (const b of t) if (!sameCard(a, b)) pairs.push([a, b]);
  if (!pairs.length) return null;
  const [give, take] = pairs[Math.floor(rnd() * pairs.length) % pairs.length];
  return { give, take };
}
export const newTradeId = (selfId, rnd = Math.random) => `tr_${String(selfId).replace(/^peer:/, '').replace(/[^a-z0-9]+/gi, '').slice(-10)}_${Date.now().toString(36)}${Math.floor(rnd() * 1e6).toString(36)}`;
export const TRADE_ID = /^tr_[a-z0-9]{0,10}_[a-z0-9]{6,20}$/i;

// ---- "I am searching for …" -------------------------------------------------------------------------------------
// What I could be searching for, from MY context: the effect cards I play (their elements: places of that power,
// schools) and the open quests of the villages near me (a monster card of some kind → where such a beast was met; an
// effect → where its power lies). subject = { kind: 'monster' | 'card' | 'any', name, tags?, id?, elems?, quest? }.
export function questSubject(q, effectName = (id) => id) {
  if (!q?.need) return null;
  const s = JSON.stringify(q.need);
  if (/"creature"/.test(s)) {
    const tags = (/"in":\[\{"var":""\},\[([^\]]*)\]\]/.exec(s)?.[1] || '').split(',').map(x => x.replace(/"/g, '').trim()).filter(Boolean);
    return { kind: 'monster', name: tags.length ? `a ${tags.join(' or ')}` : 'any monster worth its card', tags, quest: q.name };
  }
  const eff = /"(effect_[a-z0-9_]+)"/.exec(s)?.[1];
  if (eff) return { kind: 'card', id: eff, name: effectName(eff), quest: q.name };
  return null;
}
export function searchCandidates({ cards = [], quests = [], elemsOf = () => [] }) {
  const out = [], seen = new Set();
  for (const s of quests) {
    const k = `${s.kind}:${s.id || s.tags?.join('+') || s.name}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push({ ...s, elems: s.kind === 'card' ? elemsOf(s.id) : undefined });
  }
  for (const c of cards) {
    const k = `card:${c.id}`;
    if (!c?.id || seen.has(k)) continue;
    seen.add(k); out.push({ kind: 'card', id: c.id, name: c.name || c.id, elems: elemsOf(c.id) });
  }
  if (!out.length) out.push({ kind: 'any', name: 'news of the land' });
  return out;
}
const elemWords = (elems, nameOf) => (elems || []).map(nameOf).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i);
export function questionTemplate(s, nameOfElem = (e) => e, n = 0) {
  if (s.kind === 'monster') return [`I am searching for ${s.name} — ${s.quest ? `${s.quest} needs one` : 'a beast worth its card'}. Seen any?`, `I hunt ${s.name}. Where did you meet one?`][n % 2];
  if (s.kind === 'card') {
    const el = elemWords(s.elems, nameOfElem);
    return s.quest ? `I am searching for the power of ${s.name}${el.length ? ` (${el.join(' and ')})` : ''} — ${s.quest} asks for it. Where does it lie?`
      : el.length ? `I am searching for a place of ${el.join(' and ')} power — for my ${s.name}.` : `I am searching for someone who knows ${s.name}.`;
  }
  return 'I am searching for news — what have you seen out there?';
}
// The answering hero's facts (its own knowledge: its sightings, the dens and places on ITS explored map), nearest /
// newest first, at most 3. know = { me, turn, sightings: [{ creature_id, name, tags, q, r, turn }], dens: [{ name, q, r,
// broken }], places: [{ kind: 'item' | 'school', name, elem, q, r }] }.
export function answerFacts(s, know) {
  const me = know.me, turn = know.turn ?? 0;
  const sight = (know.sightings || []).map(x => ({ kind: 'monster', name: x.name, q: x.q, r: x.r, hexes: Math.round(hexDist(me, x)), ago: Math.max(0, turn - (x.turn ?? turn)), tags: x.tags || [], creature_id: x.creature_id }))
    .sort((a, b) => a.ago - b.ago || a.hexes - b.hexes);
  const dens = (know.dens || []).filter(d => !d.broken).map(d => ({ kind: 'den', name: d.name, q: d.q, r: d.r, hexes: Math.round(hexDist(me, d)) })).sort((a, b) => a.hexes - b.hexes);
  const places = (know.places || []).map(p => ({ ...p, hexes: Math.round(hexDist(me, p)) })).sort((a, b) => a.hexes - b.hexes);
  let f = [];
  if (s.kind === 'monster') {
    const want = (s.tags || []).map(t => String(t).toLowerCase());
    f = sight.filter(x => !want.length || x.tags.some(t => want.includes(String(t).toLowerCase())) || want.some(w => String(x.name).toLowerCase().includes(w)));
    if (!want.length && f.length < 3) f = [...f, ...dens].slice(0, 3);
  } else if (s.kind === 'card') {
    // every element ASKED about gets its nearest place, or an honest "not seen" — never a place of another element
    const nameOf = know.elemName || ((e) => String(e || '').replace(/^elem_/, '').replace(/^./, c => c.toUpperCase()));
    for (const e of [...new Set(s.elems || [])].slice(0, 3)) {
      const p = places.find(x => x.kind === 'item' && x.elem_id === e);
      f.push(p ? { ...p, for_elem: e } : { kind: 'none', name: nameOf(e), elem_id: e });
    }
    f.push(...places.filter(p => p.kind === 'school').slice(0, 1));
    return f.slice(0, 4).map(({ tags, ...x }) => x);
  } else f = [...sight.slice(0, 2), ...dens.slice(0, 1), ...places.slice(0, 1)];
  const uniq = [];
  for (const x of f) if (!uniq.some(y => y.kind === x.kind && y.name === x.name)) uniq.push(x);
  return uniq.slice(0, 3).map(({ tags, ...x }) => x);
}
// A fact as words, from the answerer's place (compass / walk words: js/villages.js, village-life.mjs).
export function factWords(f, from, { compass, walkWords }) {
  const where = Number.isInteger(f.q) && Number.isInteger(f.r) ? `${compass(from, f)} of here, ${walkWords(f.hexes)} (${f.q},${f.r})` : '';
  if (f.kind === 'monster') return `I met ${/^[aeiou]/i.test(f.name) ? 'an' : 'a'} ${f.name} ${f.ago <= 1 ? 'just now' : `${f.ago} turns ago`} — ${where}.`;
  if (f.kind === 'den') return `There is a ${f.name} ${where}; beasts lair there.`;
  if (f.kind === 'item') return `${f.name} holds ${f.elem} power — ${where}.`;
  if (f.kind === 'school') return `The ${f.name} teaches — ${where}.`;
  if (f.kind === 'none') return `I have not seen a place of ${f.name} power.`;
  if (f.kind === 'target') return `${f.name} lies ${where}.`;
  if (f.kind === 'guards') return `${f.count} guardians still lair there${f.fallen ? `, ${f.fallen} fallen already` : ''}.`;
  return '';
}
export function answerTemplate(s, facts, from, words) {
  if (!facts.length) return s.kind === 'monster' ? `No — I have not met ${s.name} on my road.` : s.kind === 'card' ? 'I know of no such place on the land I walked.' : 'Quiet roads, so far.';
  if (s.kind === 'card') {   // about the card's own element(s): which they are, a place (or "not seen") for each, then a school
    const els = facts.filter(f => f.kind === 'item' || f.kind === 'none');
    const names = els.map(f => (f.kind === 'none' ? f.name : f.elem)).filter(Boolean);
    const head = s.name && names.length && !/power/i.test(s.name) ? `${s.name} draws on ${names.join(' and ')}.` : '';
    const school = facts.find(f => f.kind === 'school');
    const all = els.every(f => f.kind === 'none');
    return [head, ...els.map(f => factWords(f, from, words)), ...(school && (all || els.length < 2) ? [factWords(school, from, words)] : [])].filter(Boolean).join(' ');
  }
  return facts.slice(0, 2).map(f => factWords(f, from, words)).filter(Boolean).join(' ');
}
// A balloon holds ~90 characters (main.js cleanSayUI): a longer line becomes several, cut at a word.
export function splitBalloon(text, max = 90, maxParts = 4) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const out = [];
  let cur = '';
  for (const w of words) {
    if ((cur ? `${cur} ${w}` : w).length > max && cur) { out.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
    if (out.length >= maxParts) break;
  }
  if (cur && out.length < maxParts) out.push(cur.length > max ? cur.slice(0, max) : cur);   // one over-long word: cut, no '…' (2026-12-05)
  return out;
}

// ---- the short-line model call (the asker's own model: llama-server /v1/chat/completions) -------------------------
// → { line, choice? , ms } | { error, ms } | null (no url). choices: n > 0 adds a `choice` enum 1..n (the model picks one
// of the offered subjects). Never throws. The prompt never leaves this machine except to the configured model host.
// The server's own words on an error (the OCI gate answers {"ok":false,"error":"no such service"}, llama-server its
// own JSON): tells a gate route problem from a model one. Short, one line; never holds a key (we sent it, it is not echoed).
async function httpWhy(r) {
  let body = '';
  try { body = typeof r.text === 'function' ? String(await r.text()) : ''; } catch { body = ''; }
  const h = (k) => { try { return r.headers?.get?.(k) || ''; } catch { return ''; } };
  const ct = h('content-type').split(';')[0], server = h('server');
  const b = body.replace(/\s+/g, ' ').trim().slice(0, 120);
  const meta = [ct && `content-type ${ct}`, server && `server ${server}`].filter(Boolean).join(', ');
  return ` (${b ? `body: ${b}` : 'empty body'}${meta ? `; ${meta}` : ''})`;
}
export async function askLine(cfg, { system, user, choices = 0, maxChars = 160, timeoutMs = 30_000, fetchImpl = globalThis.fetch }) {
  if (!cfg?.url || typeof fetchImpl !== 'function') return null;
  const t0 = Date.now();
  const props = { line: { type: 'string', maxLength: maxChars } };
  if (choices > 0) props.choice = { type: 'integer', enum: Array.from({ length: choices }, (_, i) => i + 1) };
  const body = {
    model: cfg.model || 'qwen3-8b',
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    temperature: 0.8, max_tokens: 120, cache_prompt: true,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: 'json_schema', json_schema: { name: 'line', strict: true, schema: { type: 'object', properties: props, required: Object.keys(props), additionalProperties: false } } },
  };
  const url = `${cfg.url}/v1/chat/completions`;
  try {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(cfg, 'POST', url, JSON.stringify(body)) }, body: JSON.stringify(body), signal: AbortSignal.timeout(Math.max(500, timeoutMs)) });
    if (!r.ok) return { error: `http ${r.status}${await httpWhy(r)}`, ms: Date.now() - t0 };
    const j = await r.json();
    const m = String(j?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
    let o = null;
    try { o = m ? JSON.parse(m[0]) : null; } catch { o = null; }
    const line = String(o?.line || '').replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxChars);
    const choice = Number(o?.choice);
    if (!line || (choices > 0 && !(Number.isInteger(choice) && choice >= 1 && choice <= choices))) return { error: 'malformed answer', ms: Date.now() - t0 };
    return { line, ...(choices > 0 ? { choice } : {}), ms: Date.now() - t0 };
  } catch (e) {
    return { error: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : (e?.cause?.code || e?.message || 'error'), ms: Date.now() - t0 };
  }
}
// The prompts (asker side). `me` = my hero; `them` = the hero I talk to.
export const PARLEY_SYSTEM = 'You voice heroes in a fantasy hex-map card game. Answer with JSON only. One or two short sentences, in character, plain words, no emojis.';
export function searchQuestionPrompt({ me, them, candidates }) {
  return `I am ${me.name}${me.what ? `, a ${me.what}` : ''}. I meet ${them.name}, a friendly hero, and ask what I am searching for. `
    + `Pick the ONE thing below I most likely search for and write my question to ${them.name} (start with "I am searching for").\n`
    + candidates.map((c, i) => `${i + 1}. ${c.kind === 'monster' ? `a monster: ${c.name}` : c.kind === 'card' ? `the power for my card ${c.name}${c.elems?.length ? ` (elements ${c.elems.join(', ')})` : ''}` : c.name}${c.quest ? ` — for the quest "${c.quest}"` : ''}`).join('\n')
    + '\nJSON: {"choice": <number>, "line": "<my question>"}';
}
export function factsAnswerPrompt({ speaker, question, factsText, mood = '' }) {
  return `You are ${speaker}, a hero. A friendly hero asked you: "${question}". Answer in one or two short sentences, in character${mood ? `, ${mood}` : ''}, `
    + `using ONLY these facts (keep the directions and the coordinates): ${factsText || 'you know nothing about it'}\nJSON: {"line": "<your answer>"}`;
}

// ---- the RPC (direct libp2p only) ---------------------------------------------------------------------------------
// handle(req, remotePid) → reply object; the remote libp2p peer id lets the handler check `from` against the
// connection. request(peerId, msg, timeoutMs) → reply | throws ({code: 'NO_ROUTE'} without a direct link).
export async function attachParleyRpc({ libp2p, proto, openConnTo, handle, maxInbound = 6 }) {
  await libp2p.handle(proto, async (s, conn) => {   // libp2p 3: handler(stream, connection)
    const remote = conn?.remotePeer?.toString?.() || '';
    const timer = setTimeout(() => s.abort(new Error('parley rpc timeout')), 15_000);
    try {
      const dec = createFrameDecoder(64 * 1024);
      let req = null;
      for await (const chunk of s) for (const m of dec.push(chunk instanceof Uint8Array ? chunk : chunk.subarray())) req ??= m;
      if (!req) throw new Error('empty parley request');
      const reply = await handle(req, remote);
      if (!s.send(encodeFrame(reply || { op: 'error', error: 'no reply' }))) await s.onDrain();
      await s.close();
    } catch (e) { try { s.abort(e); } catch {} }
    finally { clearTimeout(timer); }
  }, { maxInboundStreams: maxInbound });
  return async function request(peerId, msg, timeoutMs = 8000) {
    const conn = openConnTo(peerId);
    if (!conn) throw Object.assign(new Error('no direct link'), { code: 'NO_ROUTE' });
    const ms = Math.max(500, timeoutMs | 0);
    const stream = await conn.newStream(proto, { signal: AbortSignal.timeout(ms) });
    const timer = setTimeout(() => stream.abort(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })), ms);
    try {
      if (!stream.send(encodeFrame(msg))) await stream.onDrain();
      await stream.close();
      const dec = createFrameDecoder(64 * 1024);
      for await (const chunk of stream) for (const m of dec.push(chunk instanceof Uint8Array ? chunk : chunk.subarray())) return m;
      throw new Error('no reply');
    } finally { clearTimeout(timer); }
  };
}
// At most `n` asks per sender per `ms` (a popup flood guard).
export function createRateGate(n = 3, ms = 60_000, now = () => Date.now()) {
  const hits = new Map();
  return (key) => {
    const t = now(), a = (hits.get(key) || []).filter(x => t - x < ms);
    if (a.length >= n) { hits.set(key, a); return false; }
    a.push(t); hits.set(key, a);
    return true;
  };
}

// Which models a parley may call (user 2026-11-29): one a BOT started (the swarm driver's talk {bot:true}) — none, the
// deterministic templates only, so bot parleys never compete with the bots' llm-brain planning calls; one a human player
// started — the configured order (8B local, 8B remote, then the 1.7B), templates when none answers.
export const parleyModels = (configs, { bot = false } = {}) => (bot ? [] : Array.isArray(configs) ? configs : []);

// ---- half-done trades: what to do with MY pending record given the counterpart's state ------------------------------
// States: my record 'offered' (offerer, nothing moved) | 'reserved' (accepter, nothing moved) | 'applied' (my half done).
// Theirs (trade_status reply): the same, or 'asked' (their popup is still open), 'settled' (their record cleared after
// both applied), 'void' (cancelled / reverted / never known — they will never apply it), 'none' (unknown to them:
// they tombstone it as void when they answer), 'unreachable'.
// → 'wait' | 'void' (drop my record, release my card) | 'apply' (do my half) | 'drive' (accepter: re-send trade_accept
//   so the offerer applies first) | 'revert' (undo my half: my card back, theirs out) | 'settle' (both applied: clear).
export const TRADE_PRE = Object.freeze(['offered', 'reserved']);
export function tradeNext(mine, theirs) {
  if (theirs === 'unreachable' || theirs === 'asked' || theirs === 'busy' || !theirs) return 'wait';
  if (TRADE_PRE.includes(mine)) {
    if (theirs === 'none' || theirs === 'void') return 'void';
    if (theirs === 'applied' || theirs === 'settled') return 'apply';
    if (mine === 'reserved' && theirs === 'offered') return 'drive';
    return 'wait';   // I offered, they reserved: the accepter drives
  }
  if (mine === 'applied') {
    if (theirs === 'none' || theirs === 'void') return 'revert';
    if (theirs === 'applied' || theirs === 'settled') return 'settle';
    return 'wait';   // they have not applied yet: they apply when they see mine
  }
  return 'wait';
}

// ---- bot talks a human overhears (user 2026-11-29): a talk two BOTS have uses the templates; when a human player's hero
// is within OVERHEAR_RADIUS of it, the asking bot's node sends its finished lines (template text + who says it, never a
// prompt) to that human's node (parley op 'overhear', direct libp2p). The HUMAN's node gathers the lines of every such
// talk arriving within a short window and phrases them in ONE model request (its own model order: 8B local → remote →
// 1.7B), a JSON array with one entry per line id; whatever the model does not return stays the template.
export const OVERHEAR_RADIUS = 5;
// The humans who see a talk between `a` and `b`: heroes with a player watching (snapshot `watcher`), within R of either.
export function watchersNear(peers, a, b, R = OVERHEAR_RADIUS, dist = hexDist) {
  const at = [a, b].filter(x => x && Number.isInteger(x.q) && Number.isInteger(x.r));
  return (peers || []).filter(p => p && p.watcher && !p.owner_peer_id && !p.shadow_of && (p.life ?? 0) > 0 && Number.isInteger(p.tile_q)
    && p.peer_id !== a?.peer_id && p.peer_id !== b?.peer_id && at.some(x => dist({ q: p.tile_q, r: p.tile_r }, x) <= R)).map(p => p.peer_id);
}
// One overheard line: { id, who (peer id), name, kind: 'question'|'answer'|'raid'|'raid_answer'|'trade'|'trade_answer', text }.
export function cleanOverheard(l) {
  if (!l || typeof l !== 'object') return null;
  const id = String(l.id || '').replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 40), text = String(l.text || '').replace(/[\u0000-\u001f\u007f<>`]/g, ' ').trim().slice(0, 200);
  if (!id || !text || typeof l.who !== 'string') return null;
  return { id, who: l.who.slice(0, 80), name: String(l.name || '').slice(0, 40), kind: String(l.kind || 'line').slice(0, 16), text };
}
export function bulkLinesPrompt(lines) {
  return 'Rewrite each line below in character (fantasy heroes talking on a hex map). Keep every fact, name, direction and coordinate; '
    + 'one or two short sentences each, plain words, no emojis. Keep the same speaker and meaning (a "no" stays a no).\n'
    + lines.map(l => `${l.id} — ${l.name || 'a hero'} (${l.kind}): ${l.text}`).join('\n')
    + '\nJSON: {"lines": [{"id": "<line id>", "text": "<the line>"}, …] — one entry for every id above.';
}
// ONE request for all the lines. → { texts: Map(id → text), ms } | { error, ms } | null (no model)
export async function askLines(cfg, { system, lines, maxChars = 170, timeoutMs = 30_000, fetchImpl = globalThis.fetch }) {
  if (!cfg?.url || typeof fetchImpl !== 'function' || !lines?.length) return null;
  const t0 = Date.now(), ids = lines.map(l => l.id);
  const item = { type: 'object', properties: { id: { type: 'string', enum: ids }, text: { type: 'string', maxLength: maxChars } }, required: ['id', 'text'], additionalProperties: false };
  const body = {
    model: cfg.model || 'qwen3-8b',
    messages: [{ role: 'system', content: system }, { role: 'user', content: bulkLinesPrompt(lines) }],
    temperature: 0.8, max_tokens: 60 + 70 * lines.length, cache_prompt: true,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: 'json_schema', json_schema: { name: 'lines', strict: true, schema: { type: 'object', properties: { lines: { type: 'array', items: item, minItems: ids.length, maxItems: ids.length } }, required: ['lines'], additionalProperties: false } } },
  };
  const url = `${cfg.url}/v1/chat/completions`;
  try {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(cfg, 'POST', url, JSON.stringify(body)) }, body: JSON.stringify(body), signal: AbortSignal.timeout(Math.max(500, timeoutMs)) });
    if (!r.ok) return { error: `http ${r.status}${await httpWhy(r)}`, ms: Date.now() - t0 };
    const j = await r.json();
    const m = String(j?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
    let o = null;
    try { o = m ? JSON.parse(m[0]) : null; } catch { o = null; }
    const texts = new Map();
    for (const x of Array.isArray(o?.lines) ? o.lines : []) {
      const t = String(x?.text || '').replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim()
        .replace(/^(\S+ — )?[^:"]{1,60}\((question|answer|raid|raid_answer|trade|trade_answer|line)\):\s*/i, '').slice(0, maxChars);   // the prompt's "Name (kind):" echoed back
      if (ids.includes(x?.id) && t && !texts.has(x.id)) texts.set(x.id, t);
    }
    if (!texts.size) return { error: 'malformed answer', ms: Date.now() - t0 };
    return { texts, ms: Date.now() - t0 };
  } catch (e) {
    return { error: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : (e?.cause?.code || e?.message || 'error'), ms: Date.now() - t0 };
  }
}
// The human node's window: lines in → after `windowMs` (or `maxLines`) ONE phrase(lines) call → emit(lines with text).
// phrase → Map(id → text) | null; a line it misses (or a failed call) keeps its template text. → { add(lines), flush() }
export function createLineBatcher({ windowMs = 1500, maxLines = 12, phrase, emit, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let pending = [], timer = null, busy = Promise.resolve();
  async function flush() {
    if (timer) { clearTimer(timer); timer = null; }
    const batch = pending; pending = [];
    if (!batch.length) return;
    busy = busy.then(async () => {
      let texts = null;
      try { texts = await phrase(batch); } catch { texts = null; }
      emit(batch.map(l => ({ ...l, template: l.text, text: texts?.get?.(l.id) || l.text, phrased: !!texts?.get?.(l.id) })));
    });
    return busy;
  }
  return {
    add(lines) {
      for (const l of lines) pending.push(l);
      if (pending.length >= maxLines) return flush();
      if (!timer) { timer = setTimer(() => { timer = null; flush(); }, windowMs); timer?.unref?.(); }
      return null;
    },
    flush,
    size: () => pending.length,
  };
}
