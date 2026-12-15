// NPC behaviour (user 2026-12-06): which GameModels behaviour a village team and each of its NPCs follow. Pure and
// seeded, the same on every peer and in the browser. The catalog's `behaviours` (gamemodels.mjs compileCatalog):
//   races[race]     — the race model (values, fears, wants, speech, trade, intrigue, asks, quiz themes, interview)
//   patterns[race]  — 4 patterns; a village team follows one (teamPattern)
//   personas        — 16 personalities, one per alignment step; step k is anchored at the k-th race alignment, so a race's
//                     step is its rank and its NPCs draw one from steps k−2..k+2 (5 candidates, 3 at the ends)
// The 8B combines the team's pattern with the NPC's personality (llm-brain.mjs behaviourPrompt); without it the lines
// come straight from these (behaviourLine).
import { hash32 } from './map.js';
import { villageCatalog } from './villages.js';

const B = () => villageCatalog()?.behaviours || null;
export const behaviourReady = () => !!B()?.personas?.length;
export const raceModel = (race) => B()?.races?.[race] || null;
// a race's alignment step (1..16): the persona whose anchor is its alignment, else the nearest
export function raceStep(race) {
  const cat = villageCatalog(), P = B()?.personas || [], a = cat?.races?.[race]?.alignment_pct;
  if (!P.length || !Number.isFinite(a)) return null;
  let best = P[0];
  for (const p of P) if (Math.abs(p.alignment_pct - a) < Math.abs(best.alignment_pct - a)) best = p;
  return best.step;
}
// the steps an NPC of this race may take: k−2..k+2 within 1..16
export function personaCandidates(race) {
  const k = raceStep(race), P = B()?.personas || [];
  return k == null ? [] : P.filter(p => Math.abs(p.step - k) <= 2);
}
// the village team's pattern: one of the race's 4, by the map seed and the village
export function teamPattern(seed, v) {
  const L = v && B()?.patterns?.[v.race];
  return L?.length ? L[hash32(`${seed}:behpat:${v.id}`) % L.length] : null;
}
// one NPC's personality: by the seed, its village and its label (a reborn NPC keeps its label's base, so the same one)
export function npcPersona(seed, v, label) {
  const C = v ? personaCandidates(v.race) : [];
  const base = String(label || '').replace(/_g\d+$/, '');
  return C.length ? C[hash32(`${seed}:behper:${v.id}:${base}`) % C.length] : null;
}
// everything an NPC's talk needs, in one object (null when the catalog has no behaviours)
export function npcBehaviour(seed, v, label) {
  if (!v || !behaviourReady()) return null;
  return { race: raceModel(v.race), pattern: teamPattern(seed, v), persona: npcPersona(seed, v, label) };
}
// A line without the 8B: one of the race's phrases (seeded by n) with the personality's emoji.
export function behaviourLine(b, n = 0) {
  const ph = b?.race?.speech?.phrases || [], em = b?.persona?.speech?.emoji || [];
  if (!ph.length) return '';
  const line = ph[((n % ph.length) + ph.length) % ph.length];
  // explicit emoji ranges: the phone's nodejs-mobile has no \p{Extended_Pictographic} (SyntaxError at load, 2026-12-07)
  return /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u.test(line) || !em.length ? line : `${line} ${em[((n % em.length) + em.length) % em.length]}`;
}
