// NPC minds (user 2026-12-06, "a real RPG"): what a hero can tell a village's people (true or a lie), what they make of
// it, the contradictions between heroes, the GateKeeper's intel, the legend quizzes and "what would you do?" questions,
// and each NPC's own profile (interests, goods, its question, its lines) — the 8B (chaosd6-llm-big, OCI) writes the
// profile, the lines and MIND_QUIZZES quizzes ONCE, when the NPC is created (its peer, peer.mjs writeMyMind; user
// 2026-12-07), from the GameModels behaviours (js/behaviour.js: the team's pattern + the NPC's personality); until it
// has, the same come from the behaviour data itself. Pure except askJson (one HTTP call).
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
  intel_step: 5, intel_war: 10, intel_every: 50,   // the GateKeeper, once per pair per 50 turns per hero: "B wants to trade" +5 between the
                                        // two villages, "B is about to attack you" −10 (user 2026-12-09: "to trigger a War"; war under WAR_BELOW 40)
  quiz_win: 5, quiz_lose: 0, quiz_every: 50,   // 2026-12-23 (user): no penalty for a failed quiz (was −5)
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
// name, dir, hexes, broken }], monsters: [{ name, dir, hexes }], raids: [{ id, v, team, target, phase }] (never its own raid), quests: [{ id,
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
  for (const r of k?.raids || []) if (!told || r.v !== told.id) out.push({ subject: `raid:${r.id}`, kind: 'raid', ver: 1,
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
// "B is about to attack you" (−10 between told and B — a war under 40) / "B wants to trade with you" (+5); the truth is their relation now
// (under 50: attack). → the two options for one village B
export function intelOptions(told, B, relation) {
  const truth = relation < 50 ? 'attack' : 'trade';
  return ['attack', 'trade'].map(claim => ({ claim, lie: claim !== truth, d: claim === 'attack' ? -MIND.intel_war : MIND.intel_step,
    text: claim === 'attack' ? `⚔️ ${B.team} is about to attack you!` : `🤝 ${B.team} wants to trade with you.` }));
}
export const intelPeriod = (turn) => Math.floor((Number(turn) || 0) / MIND.intel_every);
export const intelEditId = (pair, vid, turn) => `vintel:${pair}:${vid}:${intelPeriod(turn)}`;

// ---- quizzes (2 questions × QUIZ_ANSWERS answers): a legend of the race, then "what would you do?" ---------------------
// ALL-OR-NOTHING (user ruling 2026-12-06): both right +5, otherwise 0 (2026-12-23: no penalty for both wrong; 3 answers,
// not 4 — a quiz written with 4 loses one wrong answer when it is read, parseQuiz).
export const QUIZ_ANSWERS = 3;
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
    const wrong = shuffle([...new Set(wrongPool.filter(w => w && w !== right))]).slice(0, QUIZ_ANSWERS - 1);
    while (wrong.length < QUIZ_ANSWERS - 1) wrong.push(['nothing at all', 'the moon', 'silence'][wrong.length]);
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
// `theme`: the legend this quiz tells (an NPC writes MIND_QUIZZES of them at its creation, each on another theme).
export function quizPrompt(b, { npc = 'the villager', team = 'the village', theme = '' } = {}) {
  const R = b?.race || {}, P = b?.pattern || {}, S = b?.persona || {};
  return [`${npc} of ${team} shares a legend and tests a hero.`,
    `The people: ${R.summary || ''} They value ${(R.values || []).join(', ')}; fear ${(R.fears || []).join(', ')}. ${theme ? `The legend: ${theme}.` : `Legend themes: ${(R.quiz_themes || []).join('; ')}.`}`,
    `This village (${P.name || 'its way'}): ${P.summary || ''} Priorities: ${(P.priorities || []).join(', ')}.`,
    `The speaker (${S.name || 'a villager'}): ${S.summary || ''}`,
    'Write 2 questions, 3 answers each, exactly one right: (1) about a legend of these people — the answer follows from the facts above;',
    '(2) a "what would you do?" situation — the right answer is what THIS village would do (its priorities).',
    'Keep every question under 110 characters and every answer under 60.',
    'JSON: {"questions": [{"q": "...", "answers": ["...", "...", "..."], "correct": 1..3}, {...}]}'].join('\n');
}
export const quizSchema = () => ({ type: 'object', additionalProperties: false, required: ['questions'], properties: { questions: { type: 'array', minItems: 2, maxItems: 2, items: {
  type: 'object', additionalProperties: false, required: ['q', 'answers', 'correct'],
  properties: { q: { type: 'string', maxLength: 140 }, answers: { type: 'array', minItems: QUIZ_ANSWERS, maxItems: QUIZ_ANSWERS, items: { type: 'string', maxLength: 80 } }, correct: { type: 'integer', enum: [1, 2, 3] } } } } } });
const cleanText = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
export function parseQuiz(o) {
  const qs = Array.isArray(o?.questions) ? o.questions.slice(0, 2) : [];
  const out = qs.map(q => ({ q: cleanText(q?.q, 140), answers: (Array.isArray(q?.answers) ? q.answers : []).slice(0, 4).map(a => cleanText(a, 80)), correct: Number(q?.correct) }))
    .filter(q => q.q && (q.answers.length === 4 || q.answers.length === QUIZ_ANSWERS) && q.answers.every(Boolean) && new Set(q.answers).size === q.answers.length && Number.isInteger(q.correct) && q.correct >= 1 && q.correct <= q.answers.length)
    .map(q => {   // an older 4-answer quiz: its last wrong answer goes
      if (q.answers.length <= QUIZ_ANSWERS) return q;
      const drop = q.answers.map((_, i) => i).filter(i => i !== q.correct - 1).pop();
      const answers = q.answers.filter((_, i) => i !== drop);
      return { ...q, answers, correct: answers.indexOf(q.answers[q.correct - 1]) + 1 };
    });
  return out.length === 2 ? { questions: out, by: '8B' } : null;
}

// ---- new quests (user 2026-12-09: finished quests do not come back — "8B should generate new ones after 50 turns") ----
// A quest giver's peer writes one MIND_QUEST_TURNS (50) turns after a hero finished one of its quests (a catalog one or
// one it wrote), at most MIND_QUESTS_MAX standing. The 8B writes the words and PICKS the mechanics from lists its peer
// offers (the schema's enums): the card wanted (effect / skill / monster), whether it is given up, the reward card
// (effect / skill) and the relationship reward (+2..+8 %) — so every quest it writes is one the rules already play
// (catalog shape, genQuestCatalog). Never repeatable. The reward % rides in the hero's own vq: edit as for any quest.
export const MIND_QUESTS_MAX = 2, MIND_QUEST_TURNS = 50;
export const QUEST_SYSTEM = 'You write short quests for NPCs of a fantasy hex-map game. Answer with JSON only. Plain words; pick ONLY ids from the lists given.';
// needs / rewards: [{ id, kind: 'effect'|'skill'|'creature', name }]; examples: names of this NPC's catalog quests.
export function questPrompt(b, { npc = 'the villager', team = 'the village', role = '', examples = [], needs = [], rewards = [], done = [] } = {}) {
  const R = b?.race || {}, P = b?.pattern || {}, S = b?.persona || {};
  const list = (xs) => xs.map(x => `${x.id} — ${x.name} (${x.kind === 'creature' ? 'monster' : x.kind})`).join('; ');
  return [`${npc}${role ? `, the ${role},` : ''} of ${team} gives a hero a new task.`,
    `The people: ${R.summary || ''} They value ${(R.values || []).join(', ')}; fear ${(R.fears || []).join(', ')}.`,
    `This village (${P.name || 'its way'}): ${P.summary || ''} Priorities: ${(P.priorities || []).join(', ')}.`,
    `The speaker (${S.name || 'a villager'}): ${S.summary || ''}`,
    examples.length ? `Its older quests (write a NEW one, not these): ${examples.join('; ')}.` : '',
    done.length ? `Already asked before: ${done.join('; ')}.` : '',
    `The card the hero must bring — pick "need" from: ${list(needs)}.`,
    `"consume": true if the hero gives the card up (a trade), false if showing it is enough (proof of a deed).`,
    `The card the hero gets — pick "reward" from: ${list(rewards)}. "reputation": 2 to 8 (more for a harder or costlier task).`,
    'A quest name under 50 characters; a story of 1–2 sentences (under 200 characters) in the speaker\'s voice: why they want it.',
    'JSON: {"name": "...", "story": "...", "need": "<id>", "consume": true|false, "reward": "<id>", "reputation": 2..8}'].filter(Boolean).join('\n');
}
export const questSchema = (needIds, rewardIds) => ({ type: 'object', additionalProperties: false, required: ['name', 'story', 'need', 'consume', 'reward', 'reputation'], properties: {
  name: { type: 'string', maxLength: 60 }, story: { type: 'string', maxLength: 220 }, need: { type: 'string', enum: needIds }, consume: { type: 'boolean' },
  reward: { type: 'string', enum: rewardIds }, reputation: { type: 'integer', minimum: 2, maximum: 8 } } });
const QKINDS = new Set(['effect', 'skill', 'creature']);
function genQuestHash(g) { let h = 2166136261; for (const ch of `${g.name}|${g.need.id}|${g.reward.id}|${g.turn}`) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); }
// The 8B's answer → a stored quest { id: gq:<label>:<hash>, name, story, need {kind,id,name}, consume, reward {kind,id,name}, rep, turn, by }
export function parseGenQuest(o, { label, needs = [], rewards = [], turn = 0 } = {}) {
  const need = needs.find(x => x.id === o?.need), reward = rewards.find(x => x.id === o?.reward);
  const name = cleanText(o?.name, 60), story = cleanText(o?.story, 220), rep = Number(o?.reputation);
  if (!need || !reward || !name || !story || typeof o?.consume !== 'boolean' || !Number.isInteger(rep)) return null;
  const g = { name, story, need: { kind: need.kind, id: need.id, name: cleanText(need.name, 60) }, consume: o.consume, reward: { kind: reward.kind, id: reward.id, name: cleanText(reward.name, 60) }, rep: Math.max(2, Math.min(8, rep)), turn: Number(turn) || 0, by: '8B' };
  return { id: `gq:${label}:${genQuestHash(g)}`, ...g };
}
// A stored quest as it travels in a mind (checked again on every receipt).
function parseStoredQuest(q) {
  if (!q || typeof q.id !== 'string' || !/^gq:[A-Za-z0-9_.:-]{1,80}$/.test(q.id)) return null;
  const card = (c, kinds) => c && kinds.has(c.kind) && typeof c.id === 'string' && /^[a-z0-9_]{1,60}$/.test(c.id) ? { kind: c.kind, id: c.id, name: cleanText(c.name, 60) || c.id } : null;
  const need = card(q.need, QKINDS), reward = card(q.reward, new Set(['effect', 'skill']));
  const name = cleanText(q.name, 60), story = cleanText(q.story, 220), rep = Number(q.rep);
  if (!need || !reward || !name || typeof q.consume !== 'boolean' || !Number.isInteger(rep) || rep < 2 || rep > 8) return null;
  return { id: q.id, name, story, need, consume: q.consume, reward, rep, turn: Number.isInteger(q.turn) ? q.turn : 0, by: q.by === '8B' ? '8B' : 'rules' };
}
// The catalog shape the quest rules read (questMet / completeQuest / rewardWords).
export function genQuestCatalog(g, { race = '', giver = '' } = {}) {
  const what = g.need.kind === 'creature' ? 'monster' : g.need.kind;
  return { name: g.name, race, giver, need_text: `a ${g.need.name} ${what} card`, story: g.story, gen: true,
    need: { some: [{ var: 'player.archive' }, { and: [{ '==': [{ var: 'kind' }, g.need.kind] }, { '==': [{ var: 'id' }, g.need.id] }] }] },
    consume: g.consume, rewards: [{ kind: 'reputation', value: g.rep }, { kind: g.reward.kind, id: g.reward.id }], repeatable: false };
}
export const genQuestLabel = (id) => (/^gq:(.+):[a-z0-9]+$/.exec(String(id || '')) || [])[1] || '';

// ---- an NPC's own profile + its lines (8B, once, at the NPC's creation — user 2026-12-07) ----------------------------
// The lines are what it says in the dialogues above, in its own voice (the % / the answers are added by the caller).
export const MIND_LINES = ['eager', 'polite', 'doubt', 'thanks', 'quiz_start', 'quiz_win', 'quiz_lose', 'quiz_half'];
export const DEFAULT_LINES = { eager: '😮 That is worth knowing!', polite: '🙂 Hm. Good to know.', doubt: '😒 You take me for a fool?', thanks: 'Thank you, traveller. 🙏',
  quiz_start: 'Listen well, and tell me what you understood…', quiz_win: '🎉 You understand us!', quiz_lose: '😞 You know nothing of our ways.', quiz_half: '😐 Half of it…' };
const LINE_ASKS = { eager: 'news it wanted to hear', polite: 'news it does not care much about', doubt: 'a lie it sees through', thanks: 'the hero has no more news',
  quiz_start: 'it starts telling a legend', quiz_win: 'the hero understood both answers', quiz_lose: 'the hero got both wrong (no penalty)', quiz_half: 'one right, one wrong' };
export const PROFILE_SYSTEM = 'You give NPCs of a fantasy hex-map game a personality. Answer with JSON only. Short plain phrases.';
export function profilePrompt(b, { npc = 'a villager', role = '', team = '' } = {}) {
  const R = b?.race || {}, P = b?.pattern || {}, S = b?.persona || {};
  return [`NPC: ${npc}${role ? `, the ${role}` : ''} of ${team}.`,
    `Its people: ${R.summary || ''} Speech: ${R.speech?.tone || ''} They trade ${(R.trade?.offers || []).join(', ')}; want ${(R.wants || []).join(', ')}.`,
    `Its village's way (${P.name || ''}): ${P.summary || ''} Goods it favours: ${(P.goods_bias || []).join(', ')}. Quirk: ${P.quirk || ''}`,
    `Its personality (${S.name || ''}): ${S.summary || ''} Traits: ${(S.traits || []).join(', ')}; asks about ${(S.asks || []).join(', ')}.`,
    'Give: a greeting (under 90 characters, in its voice, one emoji), 3 interests, 3 goods it offers, ONE question it asks heroes (under 80 characters),',
    `and its lines (each under 80 characters, in its voice, one emoji) for: ${MIND_LINES.map(k => `${k} = ${LINE_ASKS[k]}`).join('; ')}.`,
    `and how its voice sounds: gender (male / female), age (young / adult / old) and the style that fits its personality best (${VOICE_STYLES.join(' / ')}).`,   // the text to speech voice (js/tts-voices.js voiceFor hint)
    `JSON: {"greeting": "...", "interests": ["...","...","..."], "goods": ["...","...","..."], "ask": "...", "lines": {${MIND_LINES.map(k => `"${k}": "..."`).join(', ')}}, "voice": {"gender": "...", "age": "...", "style": "..."}}`].join('\n');
}
export const VOICE_GENDERS = ['male', 'female'], VOICE_AGES = ['young', 'adult', 'old'];
// the voice's style (js/tts-voices.js VOICE_STYLES, without the unit-type ones beast / plain): the 8B picks it from the personality
export const VOICE_STYLES = ['angry', 'coward', 'sneaky', 'wise', 'young', 'old', 'sexy', 'funny', 'noble', 'dim'];   // dim: 2026-12-08 (a step behind)
export const profileSchema = () => ({ type: 'object', additionalProperties: false, required: ['greeting', 'interests', 'goods', 'ask', 'lines', 'voice'], properties: {
  voice: { type: 'object', additionalProperties: false, required: ['gender', 'age', 'style'], properties: { gender: { type: 'string', enum: VOICE_GENDERS }, age: { type: 'string', enum: VOICE_AGES }, style: { type: 'string', enum: VOICE_STYLES } } },
  greeting: { type: 'string', maxLength: 110 }, ask: { type: 'string', maxLength: 100 },
  interests: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string', maxLength: 50 } }, goods: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string', maxLength: 50 } },
  lines: { type: 'object', additionalProperties: false, required: MIND_LINES, properties: Object.fromEntries(MIND_LINES.map(k => [k, { type: 'string', maxLength: 100 }])) } } });
// A line missing or empty → the default one (an 8B profile without lines still counts).
const parseLines = (o) => Object.fromEntries(MIND_LINES.map(k => [k, cleanText(o?.[k], 100) || DEFAULT_LINES[k]]));
export function parseProfile(o, by = '8B') {
  const L = (x) => (Array.isArray(x) ? x : []).map(s => cleanText(s, 50)).filter(Boolean).slice(0, 3);
  const p = { greeting: cleanText(o?.greeting, 110), ask: cleanText(o?.ask, 100), interests: L(o?.interests), goods: L(o?.goods), lines: parseLines(o?.lines), by: by === 'rules' ? 'rules' : '8B' };
  // optional (2026-12-07): minds saved before the voice hint stay valid; a bad value is dropped, not the profile
  const vg = VOICE_GENDERS.includes(o?.voice?.gender) ? o.voice.gender : null, va = VOICE_AGES.includes(o?.voice?.age) ? o.voice.age : null, vs = VOICE_STYLES.includes(o?.voice?.style) ? o.voice.style : null;
  if (vg || va || vs) p.voice = { ...(vg ? { gender: vg } : {}), ...(va ? { age: va } : {}), ...(vs ? { style: vs } : {}) };
  return p.greeting && p.ask && p.interests.length === 3 && p.goods.length === 3 ? p : null;
}
export function profileFallback(b, n = 0) {
  const R = b?.race || {}, P = b?.pattern || {}, S = b?.persona || {};
  const ph = R.speech?.phrases || [], em = S.speech?.emoji || R.speech?.emoji || [];
  const g = pick(ph, n) || 'Well met.';
  // explicit emoji ranges, not \p{Extended_Pictographic}: the phone's nodejs-mobile rejects it at load (2026-12-07)
  return { greeting: /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u.test(g) || !em.length ? g : `${g} ${pick(em, n)}`,
    interests: [...new Set([...(S.asks || []), ...(R.wants || [])])].slice(0, 3),
    goods: [...new Set([...(P.goods_bias || []), ...(R.trade?.offers || [])])].slice(0, 3),
    ask: `What do you know of ${pick([...(R.asks || []), ...(S.asks || [])], n) || 'the roads'}? ❓`, lines: { ...DEFAULT_LINES }, by: 'rules' };
}
// ---- what the NPC tells (user 2026-12-07): 3 items in its voice, from what it really knows ----------------------------
// `facts`: [{ text, hearsay }] — its village's dens / raids / neighbours, and what heroes told it (hearsay: maybe a lie).
export const INFO_SYSTEM = 'You voice NPCs of a fantasy hex-map game. Answer with JSON only. Use ONLY the facts given; invent no places or names.';
export function infoPrompt(b, { npc = 'a villager', team = 'the village', facts = [] } = {}) {
  const R = b?.race || {}, S = b?.persona || {};
  return [`${npc} of ${team} tells a hero what it has heard lately. Its people: ${R.speech?.tone || R.summary || ''} Its personality (${S.name || ''}): ${S.summary || ''}`,
    'What it knows:', ...facts.map((f, i) => `${i + 1}. ${f.text}${f.hearsay ? ' (a traveller told us — maybe untrue)' : ''}`),
    'Write 3 items, each under 120 characters, in its voice, one emoji each; each from one of the facts (say "they say" for a traveller\'s tale).',
    'JSON: {"items": ["...", "...", "..."]}'].join('\n');
}
export const infoSchema = () => ({ type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', maxLength: 160 } } } });
export function parseInfo(o) {
  const items = (Array.isArray(o?.items) ? o.items : []).map(s => cleanText(s, 160)).filter(Boolean).slice(0, 3);
  return items.length ? items : null;
}
// ---- its answers to the news heroes near it could tell (user 2026-12-07: heroes within MIND_NEAR share their facts) ----
// facts: [{ subject, truth, lie }] (heroFacts texts) → per subject: truth (it is told the truth), believed (a lie it
// believes), doubt (a lie it sees through).
export const REACT_SYSTEM = 'You voice NPCs of a fantasy hex-map game. Answer with JSON only. Short replies in the NPC\'s voice.';
export function reactPrompt(b, { npc = 'a villager', team = 'the village', facts = [] } = {}) {
  const R = b?.race || {}, P = b?.pattern || {}, S = b?.persona || {};
  return [`${npc} of ${team} hears news from a hero. Its people: ${R.speech?.tone || ''} Its village's way: ${P.summary || ''} Its personality (${S.name || ''}): ${S.summary || ''}`,
    'For each piece of news give 3 replies (each under 90 characters, one emoji): "truth" = it hears this true news; "believed" = it believes the false version; "doubt" = it sees through the false version.',
    ...facts.map(f => `- ${f.subject}: true: "${f.truth}"${f.lie ? ` | false: "${f.lie}"` : ''}`),
    'JSON: {"reactions": [{"subject": "...", "truth": "...", "believed": "...", "doubt": "..."}]}'].join('\n');
}
export const reactSchema = (n = MIND_FACTS_BATCH) => ({ type: 'object', additionalProperties: false, required: ['reactions'], properties: { reactions: { type: 'array', minItems: 1, maxItems: n, items: {
  type: 'object', additionalProperties: false, required: ['subject', 'truth', 'believed', 'doubt'],
  properties: { subject: { type: 'string', maxLength: 80 }, truth: { type: 'string', maxLength: 120 }, believed: { type: 'string', maxLength: 120 }, doubt: { type: 'string', maxLength: 120 } } } } } });
// only the asked subjects, all three replies present
export function parseReactions(o, subjects) {
  const want = new Set(subjects || []), out = {};
  for (const r of Array.isArray(o?.reactions) ? o.reactions : []) {
    const s = cleanText(r?.subject, 80), x = { truth: cleanText(r?.truth, 120), believed: cleanText(r?.believed, 120), doubt: cleanText(r?.doubt, 120) };
    if (want.has(s) && x.truth && x.believed && x.doubt) out[s] = x;
  }
  return out;
}
// A quiz's id: a short hash of its words (the hero's vquiz edit carries it — the NPC sees it was completed, the hero
// never gets it twice).
export function quizId(q) {
  let h = 2166136261;
  for (const ch of (q?.questions || []).map(x => x.q).join('|')) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return `q${h.toString(36)}`;
}
// An NPC's whole mind (what its peer wrote and sends heroes): { v: 1, ver, profile, quizzes, info, reactions, quests }.
// Checked whole on every receipt (a bad profile → null; bad parts dropped).
export const MIND_QUIZZES = 2;
export const MIND_REGEN_TURNS = 200;   // a completed quiz / heard info is written anew 200 turns later, when the 8B is free
export const MIND_NEAR = 15;           // heroes within 15 hexes share the news they could tell it
export const MIND_FACTS_BATCH = 6, MIND_REACTIONS_MAX = 30;
export function parseMind(o) {
  const profile = o?.profile ? parseProfile(o.profile, o.profile.by) : null;
  if (!profile) return null;
  const quizzes = (Array.isArray(o.quizzes) ? o.quizzes : []).slice(0, 8).map(q => parseQuiz(q)).filter(Boolean).slice(0, MIND_QUIZZES).map(q => ({ ...q, id: quizId(q) }));
  const quests = (Array.isArray(o.quests) ? o.quests : []).slice(0, 8).map(parseStoredQuest).filter(Boolean).slice(0, MIND_QUESTS_MAX);   // 2026-12-09
  const info = parseInfo({ items: o.info }) || [];
  const reactions = {};
  for (const [s, r] of Object.entries(o.reactions && typeof o.reactions === 'object' ? o.reactions : {}).slice(0, MIND_REACTIONS_MAX)) Object.assign(reactions, parseReactions({ reactions: [{ subject: s, ...r }] }, [cleanText(s, 80)]));
  return { v: 1, ver: Number.isInteger(o.ver) ? o.ver : 1, profile, quizzes, info, reactions, quests };
}

// Is the 8B free (user 2026-12-07: "lazy and non intrusive … whenever the 8B is free")? llama-server's /slots: every
// slot idle. A server without /slots (404 / 501) counts as free; no answer as busy.
export async function slotsFree(cfg, { fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  if (!cfg?.url || typeof fetchImpl !== 'function') return false;
  const url = `${cfg.url}/slots`;
  try {
    const r = await fetchImpl(url, { headers: authHeaders(cfg, 'GET', url, ''), signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return r.status === 404 || r.status === 501;
    const s = await r.json();
    return Array.isArray(s) ? s.every(x => !x?.is_processing) : true;
  } catch { return false; }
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

// ---- a unit's own personality (user 2026-12-08: "all the units that may be part of the conversation, except monsters") --
// A hero, an ally, a summoned unit, a wanderer, a rival party member has no village mind: the 8B gives it one personality
// ONCE, from its unit type (a Troll), its people and its class — one of the GameModels personalities (so its voice comes
// from that behaviour's voice block, beh_voice_std), its temper, and how its voice sounds. The unit publishes it in its
// voice_who_json; every device hears the same voice and keeps a copy (no second 8B call for the same unit).
export const SOUL_SYSTEM = 'You give the units of a fantasy hex-map game a personality and a voice. Answer with JSON only. Short plain phrases.';
export const SOUL_TEMPERS = ['calm', 'touchy', 'volatile'];
// candidates: [{ id, name, summary, traits }] — the GameModels personalities it may take (its people's, else all 16)
export function soulPrompt({ name = '', unit = '', kind = 'unit', race = null, cls = '', candidates = [] } = {}) {
  const R = race || {};
  return [`Unit: ${name || 'unnamed'}${unit ? `, a ${unit}` : ''}${cls ? ` (class ${cls})` : ''} — ${kind}.`,
    R.summary ? `Its people: ${R.summary} Speech: ${R.speech?.tone || ''}` : 'It belongs to no people of the world.',
    'Pick the personality that fits this unit best (think of what such a creature or person is like):',
    ...candidates.map(c => `- ${c.id}: ${c.name} — ${c.summary} (${(c.traits || []).join(', ')})`),
    `Then its temper (${SOUL_TEMPERS.join(' / ')}), how its voice sounds: gender (${VOICE_GENDERS.join(' / ')}), age (${VOICE_AGES.join(' / ')}),`,
    `the style that fits it best (${VOICE_STYLES.join(' / ')}), and one line about who it is (under 100 characters).`,
    'JSON: {"persona": "<id>", "temper": "...", "gender": "...", "age": "...", "style": "...", "about": "..."}'].join('\n');
}
export const soulSchema = (ids) => ({ type: 'object', additionalProperties: false, required: ['persona', 'temper', 'gender', 'age', 'style', 'about'], properties: {
  persona: { type: 'string', enum: ids }, temper: { type: 'string', enum: SOUL_TEMPERS }, gender: { type: 'string', enum: VOICE_GENDERS },
  age: { type: 'string', enum: VOICE_AGES }, style: { type: 'string', enum: VOICE_STYLES }, about: { type: 'string', maxLength: 120 } } });
// → { persona, temper, voice: { gender, age, style }, about, by } or null (a persona outside `ids` is refused)
export function parseSoul(o, ids = []) {
  if (!o || typeof o !== 'object' || !ids.includes(o.persona) || !SOUL_TEMPERS.includes(o.temper)) return null;
  const vg = VOICE_GENDERS.includes(o.gender) ? o.gender : null, va = VOICE_AGES.includes(o.age) ? o.age : null, vs = VOICE_STYLES.includes(o.style) ? o.style : null;
  return { persona: o.persona, temper: o.temper, voice: { ...(vg ? { gender: vg } : {}), ...(va ? { age: va } : {}), ...(vs ? { style: vs } : {}) }, about: cleanText(o.about, 120), by: '8B' };
}
