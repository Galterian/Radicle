// NPC minds (user 2026-12-06, "a real RPG"): what a hero can tell a village's people (true or a lie), what they make of
// it, the contradictions between heroes, the GateKeeper's intel, the legend quizzes and "what would you do?" questions,
// and each NPC's own profile (interests, goods, its question) — the 8B (chaosd6-llm-big) writes the profile and the
// quiz from the GameModels behaviours (js/behaviour.js: the team's pattern + the NPC's personality); without it the
// same come from the behaviour data itself. Pure except askJson (one HTTP call).
//
// Ledger records (a hero's world edits — every peer reads them, villageRep / diplomacyLedger sum them):
//   vinf:<vid>:<subject>            { v, d, claim, lie: 0|1, ver: 0|1, turn }  I told village vid something (once per subject)
//   vintel:<pair>:<vid>:<period>    { v (told), v2 (about), d ±5 }              the GateKeeper's intel — between the two villages
//   vquiz:<vid>:<npc>:<period>      { v, d ±5 | 0 }                             a quiz's result
// Contradictions (informAdjust): two heroes told one village opposite claims on one subject — a verifiable one (the
// truth is in the shared data: a den, a raid, two villages' relation) costs the LIAR its gain + MIND.contra_penalty;
// an unverifiable one costs BOTH their gains.
import { authHeaders } from './oci-auth.mjs';

export const MIND = {
  inform_gain: 1, inform_interest: 3,   // a true / believed tale: +1, +3 when it is what the NPC wants to hear
  inform_doubt: -2,                     // a lie they see through
  intel_step: 5, intel_every: 50,       // the GateKeeper: ±5 between the two villages, once per pair per 50 turns per hero
  quiz_win: 5, quiz_lose: -5, quiz_every: 50,
  facts_max: 6,
};
const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0.5));
const pick = (list, n) => list.length ? list[((n % list.length) + list.length) % list.length] : null;
// a tiny seeded PRNG (mulberry32) from a string
export function seeded(str) {
  let h = 1779033703 ^ String(str).length;
  for (let i = 0; i < String(str).length; i++) { h = Math.imul(h ^ String(str).charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- what an NPC wants to hear -----------------------------------------------------------------------------------
// Its race model's `asks`, its personality's `asks`, its pattern's `dialogue_hooks` → fact kinds, most wanted first.
const KIND_WORDS = [
  ['den', /lair|den|hive|nest|treasure|loot|plunder|hoard|beast|monster|hunt|prey/i],
  ['monster', /monster|beast|danger|threat|road|hunt|prey|predator/i],
  ['raid', /raid|war|attack|fight|battle|army|enem|strong/i],
  ['village', /village|town|neighbo|folk|weak|trade|market|stranger|traveller|news|gossip|rumou?r/i],
  ['intent', /enem|ally|allies|friend|trade|war|plot|scheme|secret|who|loyal|treach/i],
  ['quest', /quest|deed|help|task|job|work|money|coin/i],
];
export function interestKinds(b) {
  const lines = [...(b?.race?.asks || []), ...(b?.persona?.asks || []), ...(b?.pattern?.dialogue_hooks || [])];
  const score = new Map();
  lines.forEach((l, i) => { for (const [k, re] of KIND_WORDS) if (re.test(l)) score.set(k, (score.get(k) || 0) + (lines.length - i)); });
  return [...score.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k]) => k);
}
// how easily it believes: the mean of its pattern's and its personality's gullibility
export const gullibilityOf = (b) => (clamp01(b?.pattern?.gullibility) + clamp01(b?.persona?.gullibility)) / 2;

// ---- the hero's facts -------------------------------------------------------------------------------------------
// `k` = the hero's knowledge (peer.mjs knowledgeNow): { villages: [{ id, team, race_name, dir, hexes }], dens: [{ id,
// name, dir, hexes, broken }], monsters: [{ name, dir, hexes }], raids: [{ id, team, target, phase }], quests: [{ id,
// name, giver }] }. `told` = the village the hero talks to. → [{ subject, kind, ver, truth: {claim, text}, lie: {claim,
// text} | null }], at most MIND.facts_max, what the NPC wants first (interestKinds), the ones it was told already out.
export function heroFacts(k, told, { b = null, already = new Set() } = {}) {
  const out = [];
  for (const d of k?.dens || []) out.push({ subject: `den:${d.id}`, kind: 'den', ver: 1,
    truth: { claim: d.broken ? 'broken' : 'standing', text: d.broken ? `The ${d.name} ${d.dir} of here (${d.hexes} hexes) is broken — nothing left in it.` : `There is a ${d.name} ${d.dir} of here, ${d.hexes} hexes — still full of its brood.` },
    lie: { claim: d.broken ? 'standing' : 'broken', text: d.broken ? `The ${d.name} ${d.dir} of here is full again — and full of loot.` : `The ${d.name} ${d.dir} of here is broken. Nothing there.` } });
  for (const m of k?.monsters || []) out.push({ subject: `mon:${m.name}`, kind: 'monster', ver: 0,
    truth: { claim: 'near', text: `${m.name} roams ${m.dir} of here, ${m.hexes} hexes.` },
    lie: { claim: 'gone', text: `The road ${m.dir} is safe — no beast walks there.` } });
  for (const r of k?.raids || []) out.push({ subject: `raid:${r.id}`, kind: 'raid', ver: 1,
    truth: { claim: `on:${r.target}`, text: `${r.team} is raiding ${r.target}.` },
    lie: told && r.team !== told.team ? { claim: `on:${told.team}`, text: `${r.team} is coming to raid YOU.` } : null });
  for (const v of k?.villages || []) if (!told || v.id !== told.id) out.push({ subject: `vil:${v.id}`, kind: 'village', ver: 0,
    truth: { claim: 'there', text: `${v.team} of the ${v.race_name} lives ${v.dir} of here, ${v.hexes} hexes.` },
    lie: { claim: 'burned', text: `${v.team} burned down — nobody lives there now.` } });
  for (const q of k?.quests || []) out.push({ subject: `quest:${q.id}`, kind: 'quest', ver: 0,
    truth: { claim: 'doing', text: `I am on a quest: ${q.name}${q.giver ? ` for ${q.giver}` : ''}.` }, lie: null });
  const want = interestKinds(b), rank = (f) => { const i = want.indexOf(f.kind); return i < 0 ? 99 : i; };
  return out.filter(f => !already.has(f.subject)).sort((a, b) => rank(a) - rank(b) || (a.subject < b.subject ? -1 : 1)).slice(0, MIND.facts_max);
}

// What the NPC makes of it. rnd ∈ [0,1) (seeded by the caller: the same tale, the same answer). → { believed, d, mood }
export function informOutcome({ b, fact, lie, rnd }) {
  const interested = interestKinds(b).slice(0, 3).includes(fact.kind);
  const gain = interested ? MIND.inform_interest : MIND.inform_gain;
  if (!lie) return { believed: true, d: gain, mood: interested ? 'eager' : 'polite' };
  const believed = rnd < gullibilityOf(b);
  return believed ? { believed, d: gain, mood: interested ? 'eager' : 'polite' } : { believed, d: MIND.inform_doubt, mood: 'doubt' };
}
// The edit a tale leaves (the teller's world edits).
export const informEdit = ({ vid, fact, lie, d, turn }) => ({ id: `vinf:${vid}:${fact.subject}`, v: vid, d, claim: (lie ? fact.lie : fact.truth).claim, lie: lie ? 1 : 0, ver: fact.ver, turn });

// ---- contradictions: js/villages.js informAdjust (villageRep sums it) ------------------------------------------
export { informAdjust, INFORM_CONTRA } from './js/villages.js';
// the contradictions a village has found (for its words): [{ subject, liars: [heroId], both: bool }]
export function informContradictions(ledger, vid) {
  const adj = informAdjust(ledger, vid);
  return [...adj.entries()].filter(([, d]) => d < 0).map(([hero, d]) => ({ hero, d }));
}

// ---- the GateKeeper's intel ---------------------------------------------------------------------------------------
// "B wants to attack you" (−5 between told and B) / "B wants to trade with you" (+5); the truth is their relation now
// (under 50: attack). → the two options for one village B
export function intelOptions(told, B, relation) {
  const truth = relation < 50 ? 'attack' : 'trade';
  return ['attack', 'trade'].map(claim => ({ claim, lie: claim !== truth, d: claim === 'attack' ? -MIND.intel_step : MIND.intel_step,
    text: claim === 'attack' ? `⚔️ ${B.team} wants to attack you.` : `🤝 ${B.team} wants to trade with you.` }));
}
export const intelPeriod = (turn) => Math.floor((Number(turn) || 0) / MIND.intel_every);
export const intelEditId = (pair, vid, turn) => `vintel:${pair}:${vid}:${intelPeriod(turn)}`;

// ---- quizzes (2 questions × 4 answers): a legend of the race, then "what would you do?" ------------------------------
// ALL-OR-NOTHING (user ruling 2026-12-06): both right +5, both wrong −5, one right 0.
export function quizScore(quiz, picks) {
  const right = (quiz?.questions || []).filter((q, i) => Number(picks?.[i]) === q.correct).length;
  return right === 2 ? MIND.quiz_win : right === 0 ? MIND.quiz_lose : 0;
}
export const quizPeriod = (turn) => Math.floor((Number(turn) || 0) / MIND.quiz_every);
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
// Without the 8B: Q1 from the race model (what it values / fears), Q2 an interview question answered by the team's
// pattern (its first priority) — the wrong answers from other races' models. `others`: the other race models.
// `otherWays`: other villages' patterns — Q2's wrong answers are their first priorities (the same kind of phrase).
export function quizFallback(b, others, seedStr, otherWays = []) {
  const rnd = seeded(seedStr), R = b?.race || {}, P = b?.pattern || {};
  const pool = (k) => others.flatMap(o => o?.[k] || []).filter(Boolean);
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const build = (q, right, wrongPool) => {
    const wrong = shuffle([...new Set(wrongPool.filter(w => w && w !== right))]).slice(0, 3);
    while (wrong.length < 3) wrong.push(['nothing at all', 'the moon', 'silence'][wrong.length]);
    const answers = shuffle([right, ...wrong]).map(cap);
    return { q, answers, correct: answers.indexOf(cap(right)) + 1 };
  };
  const useFear = rnd() < 0.4 && R.fears?.length;
  const theme = pick(R.quiz_themes || [], Math.floor(rnd() * 97)) || 'our ways';
  const q1 = useFear ? build(`🧩 A legend of ${theme}. What do we fear most?`, pick(R.fears, Math.floor(rnd() * 97)), pool('fears'))
    : build(`🧩 A legend of ${theme}. What do we hold dearest?`, pick(R.values || [], Math.floor(rnd() * 97)) || 'honour', pool('values'));
  const iq = pick(R.interview || [], Math.floor(rnd() * 97)) || 'A stranger asks for help. What do you do?';
  const ways = otherWays.map(o => o?.priorities?.[0]).filter(w => w && w !== P.priorities?.[0]);
  const q2 = build(`🎭 ${iq}`, `${cap(P.priorities?.[0] || 'stand by my people')}.`, ways.length >= 3 ? ways.map(w => `${cap(w)}.`) : others.flatMap(o => (o?.values || []).map(v => `For ${v}.`)));
  return { questions: [q1, q2], by: 'rules' };
}
export const QUIZ_SYSTEM = 'You write short quizzes for NPCs of a fantasy hex-map game. Answer with JSON only. Plain words; one fitting emoji per question.';
export function quizPrompt(b, { npc = 'the villager', team = 'the village' } = {}) {
  const R = b?.race || {}, P = b?.pattern || {}, S = b?.persona || {};
  return [`${npc} of ${team} shares a legend and tests a hero.`,
    `The people: ${R.summary || ''} They value ${(R.values || []).join(', ')}; fear ${(R.fears || []).join(', ')}. Legend themes: ${(R.quiz_themes || []).join('; ')}.`,
    `This village (${P.name || 'its way'}): ${P.summary || ''} Priorities: ${(P.priorities || []).join(', ')}.`,
    `The speaker (${S.name || 'a villager'}): ${S.summary || ''}`,
    'Write 2 questions, 4 answers each, exactly one right: (1) about a legend of these people — the answer follows from the facts above;',
    '(2) a "what would you do?" situation — the right answer is what THIS village would do (its priorities).',
    'Keep every question under 110 characters and every answer under 60.',
    'JSON: {"questions": [{"q": "...", "answers": ["...", "...", "...", "..."], "correct": 1..4}, {...}]}'].join('\n');
}
export const quizSchema = () => ({ type: 'object', additionalProperties: false, required: ['questions'], properties: { questions: { type: 'array', minItems: 2, maxItems: 2, items: {
  type: 'object', additionalProperties: false, required: ['q', 'answers', 'correct'],
  properties: { q: { type: 'string', maxLength: 140 }, answers: { type: 'array', minItems: 4, maxItems: 4, items: { type: 'string', maxLength: 80 } }, correct: { type: 'integer', enum: [1, 2, 3, 4] } } } } } });
const cleanText = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
export function parseQuiz(o) {
  const qs = Array.isArray(o?.questions) ? o.questions.slice(0, 2) : [];
  const out = qs.map(q => ({ q: cleanText(q?.q, 140), answers: (Array.isArray(q?.answers) ? q.answers : []).slice(0, 4).map(a => cleanText(a, 80)), correct: Number(q?.correct) }))
    .filter(q => q.q && q.answers.length === 4 && q.answers.every(Boolean) && new Set(q.answers).size === 4 && Number.isInteger(q.correct) && q.correct >= 1 && q.correct <= 4);
  return out.length === 2 ? { questions: out, by: '8B' } : null;
}

// ---- an NPC's own profile (8B, lazily, once per NPC) ----------------------------------------------------------------
export const PROFILE_SYSTEM = 'You give NPCs of a fantasy hex-map game a personality. Answer with JSON only. Short plain phrases.';
export function profilePrompt(b, { npc = 'a villager', role = '', team = '' } = {}) {
  const R = b?.race || {}, P = b?.pattern || {}, S = b?.persona || {};
  return [`NPC: ${npc}${role ? `, the ${role}` : ''} of ${team}.`,
    `Its people: ${R.summary || ''} Speech: ${R.speech?.tone || ''} They trade ${(R.trade?.offers || []).join(', ')}; want ${(R.wants || []).join(', ')}.`,
    `Its village's way (${P.name || ''}): ${P.summary || ''} Goods it favours: ${(P.goods_bias || []).join(', ')}. Quirk: ${P.quirk || ''}`,
    `Its personality (${S.name || ''}): ${S.summary || ''} Traits: ${(S.traits || []).join(', ')}; asks about ${(S.asks || []).join(', ')}.`,
    'Give: a greeting (under 90 characters, in its voice, one emoji), 3 interests, 3 goods it offers, and ONE question it asks heroes (under 80 characters).',
    'JSON: {"greeting": "...", "interests": ["...","...","..."], "goods": ["...","...","..."], "ask": "..."}'].join('\n');
}
export const profileSchema = () => ({ type: 'object', additionalProperties: false, required: ['greeting', 'interests', 'goods', 'ask'], properties: {
  greeting: { type: 'string', maxLength: 110 }, ask: { type: 'string', maxLength: 100 },
  interests: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string', maxLength: 50 } }, goods: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string', maxLength: 50 } } } });
export function parseProfile(o) {
  const L = (x) => (Array.isArray(x) ? x : []).map(s => cleanText(s, 50)).filter(Boolean).slice(0, 3);
  const p = { greeting: cleanText(o?.greeting, 110), ask: cleanText(o?.ask, 100), interests: L(o?.interests), goods: L(o?.goods), by: '8B' };
  return p.greeting && p.ask && p.interests.length === 3 && p.goods.length === 3 ? p : null;
}
export function profileFallback(b, n = 0) {
  const R = b?.race || {}, P = b?.pattern || {}, S = b?.persona || {};
  const ph = R.speech?.phrases || [], em = S.speech?.emoji || R.speech?.emoji || [];
  const g = pick(ph, n) || 'Well met.';
  return { greeting: /\p{Extended_Pictographic}/u.test(g) || !em.length ? g : `${g} ${pick(em, n)}`,
    interests: [...new Set([...(S.asks || []), ...(R.wants || [])])].slice(0, 3),
    goods: [...new Set([...(P.goods_bias || []), ...(R.trade?.offers || [])])].slice(0, 3),
    ask: `What do you know of ${pick([...(R.asks || []), ...(S.asks || [])], n) || 'the roads'}? ❓`, by: 'rules' };
}

// ---- the call (llama-server / OCI gate, OpenAI-compatible) ----------------------------------------------------------
export async function askJson(cfg, { system, user, schema, name = 'out', maxTokens = 400, timeoutMs = 45_000, fetchImpl = globalThis.fetch }) {
  if (!cfg?.url || typeof fetchImpl !== 'function') return null;
  const t0 = Date.now();
  const body = { model: cfg.model || 'qwen3-8b', messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    temperature: 0.8, max_tokens: maxTokens, cache_prompt: true, chat_template_kwargs: { enable_thinking: false },
    response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } } };
  const url = `${cfg.url}/v1/chat/completions`;
  try {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(cfg, 'POST', url, JSON.stringify(body)) }, body: JSON.stringify(body), signal: AbortSignal.timeout(Math.max(500, timeoutMs)) });
    if (!r.ok) return { error: `http ${r.status}`, ms: Date.now() - t0 };
    const j = await r.json();
    const m = String(j?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
    let o = null; try { o = m ? JSON.parse(m[0]) : null; } catch { o = null; }
    return o ? { json: o, ms: Date.now() - t0 } : { error: 'malformed answer', ms: Date.now() - t0 };
  } catch (e) {
    return { error: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : (e?.cause?.code || e?.message || 'error'), ms: Date.now() - t0 };
  }
}
