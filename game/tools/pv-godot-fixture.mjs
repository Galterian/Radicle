// Oracle for godot/tools/pv_check.gd (proposal votes, Godot HUD parity of js/proposal_vote_ui.js, 2026-11-28):
// runs the browser's pure helpers (normalizeSource, pvKey, pvIsMine, handleSlug, flags, topTags, normalizeTags,
// ratingScore / authorRatingOf / authorLine — the author rating, 2026-11-28) on a
// fixed fixture and writes cases + expected answers as JSON; pv_check.gd recomputes them with ProposalVotes.gd.
//   node tools/pv-godot-fixture.mjs [out.json]   (default: stdout)
import fs from 'node:fs';
import * as UI from '../js/proposal_vote_ui.js';
import * as ES from '../js/effect_source.js';

const SHA = 'a'.repeat(64), COMMIT = 'c'.repeat(40), NS = 'z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK';
const refs = [
  { repo: 'chaosD6-Effects', branch: 'players/ana/fire-whip', id: 'effect_fire_whip', sha256: SHA, commit: COMMIT, name: 'Fire Whip', verdict: 'nerfed' },
  { branch: 'players/ana/quick-dodge', id: 'dodge', kind: 'skill', commit: COMMIT },
  { skill_id: 'skill_dodge', branch: 'players/p-larkin/heavy-swing', sha256: SHA, author: 'P-Larkin', ns: NS },
  { class_id: 'class_seer', branch: 'players/bo/seer', commit: COMMIT, verdict: { verdict: 'boost' }, review: true },
  { id: 'npc_old_tom', kind: 'gamemodels', repo: 'chaosD6-GameModels', branch: 'players/moonguard/old-tom', sha256: SHA, custom: true },
  { id: 'mon_ash_wolf', branch: 'players/ember/ash-wolf', commit: 'abc1234' },
  { id: 'effect_fireball', branch: 'main' },
  { id: 'skill_dodge', branch: 'master', repo: 'chaosD6-Skills' },
  { id: 'skill_dodge', branch: 'main', repo: 'chaosD6-Effects', sha256: SHA },
  { id: 'effect_x', branch: 'players/ana', sha256: SHA },
  { id: 'effect_y', branch: 'players/ana/y', sha256: SHA, ns: 'bogus' },
];
const FIELDS = ['repo', 'branch', 'commit', 'sha256', 'author', 'verdict', 'id', 'kind', 'ns', 'review', 'custom'];
const pick = (n) => (n ? Object.fromEntries(FIELDS.map(f => [f, n[f] ?? null])) : null);
const me = { voter: 'z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH', nid: NS, handles: ['Moon Guard', 'Ána'] };
const cols = [{ n: 9, mean: 3, positive: 9 }, { n: 10, mean: 2, positive: 7 }, { n: 10, mean: 1, positive: 6 }, { n: 10, mean: -3, positive: 7 },
  { n: 12, mean: -4, positive: 0 }, { n: 12, mean: 4.5, positive: 9 }, null];
const tagSets = [{ weak: 2, fun: 5, overpowered: 2, buggy: 1 }, { creative: 1, fun: 1, weak: 0 }, {}];
const tagLists = [[' Weak', 'bogus', 'fun', 'weak'], ['CREATIVE', 'too_simple'], []];
const slugs = ['Ána', 'P-Larkin', 'Moon Guard', '--x__y--', 'Zoë Čapek'];
const scores = [[0, 0], [10, 60], [1, 6], [10, -60], [3, -18], [25, 40], [7, 5], [2, 3]];
const ratingSets = { ana: { author: 'ana', score: 75, n: 10, mean: 6, proposals: 2, versions: 3, publishable: 1, rework: 0 },
  'p-larkin': { author: 'p-larkin', score: 55, n: 1, mean: 6, proposals: 1, versions: 1, publishable: 0, rework: 1 },
  bo: { author: 'bo', score: 23, n: 14, mean: -3.2, proposals: 4, versions: 6, publishable: 0, rework: 2 },
  // verification (2026-11-29): votes on unsigned / foreign-signed versions not counted; no Profiles repo → unverified
  cy: { author: 'cy', score: 58, n: 4, mean: 4, proposals: 1, versions: 1, publishable: 0, rework: 0, verified: true, unverified: 3, unverified_why: { foreign: 2, unsigned: 1 } },
  dee: { author: 'dee', score: 50, n: 0, mean: null, proposals: 0, versions: 0, publishable: 0, rework: 0, verified: true, unverified: 1, unverified_why: { unsigned: 1 } },
  eve: { author: 'eve', score: 63, n: 5, mean: 3.2, proposals: 2, versions: 2, publishable: 0, rework: 0, verified: false } };
const whos = ['ana', 'P-Larkin', 'bo', 'Moon Guard', 'zed', 'cy', 'dee', 'eve'];
const out = {
  sources: refs.map(r => { const n = ES.normalizeSource(r); return { ref: r, norm: pick(n), key: n ? UI.pvKey(n) : null }; }),
  mine: refs.map(r => ES.normalizeSource(r)).filter(Boolean).map(src => ({ src, me, mine: UI.pvIsMine(src, me) })),
  flags: cols.map(c => ({ c, rework: UI.needsRework(c), publishable: UI.publishableFlag(c) })),
  top: tagSets.map(t => ({ tags: t, top: UI.topTags(t) })),
  norm_tags: tagLists.map(l => ({ in: l, out: UI.normalizeTags(l) })),
  slugs: slugs.map(s => ({ in: s, out: UI.handleSlug(s) })),
  ratings: { prior: [UI.RATING_PRIOR_VOTES, UI.RATING_PRIOR_MEAN], star: UI.AUTHOR_STAR, new_author: UI.NEW_AUTHOR_TEXT, unverified: UI.UNVERIFIED_TEXT, sets: ratingSets,
    scores: scores.map(([n, sum]) => ({ n, sum, score: UI.ratingScore(n, sum) })),
    lines: whos.map(who => { const rating = UI.authorRatingOf(who, ratingSets); return { who, rating, line: UI.authorLine(who, rating) }; }) },
  texts: { rework: UI.REWORK_TEXT, publishable: UI.PUBLISHABLE_TEXT, tags: UI.TAGS, tag_labels: UI.TAG_LABELS,
    limits: [UI.VALUE_MIN, UI.VALUE_MAX, UI.COMMENT_MAX, UI.REVIEW_MIN_VOTES, UI.REVIEW_MEAN_MAX, UI.PUBLISH_MIN_VOTES, UI.PUBLISH_POSITIVE_SHARE] },
};
const json = JSON.stringify(out, null, 1);
if (process.argv[2]) fs.writeFileSync(process.argv[2], json + '\n'); else console.log(json);
