// Landing and summary pages of the rules editor (user 2026-12-07: "a landing page that shows the already listed logic and
// relations with boxes, diagrams and links. Shows the flow … a beautiful summary page for any page that contains subitems").
// battleLanding: Battle System opens on its Core battle system as a flow — the round, the declaration steps, who beats whom,
// the maths, the logic (prerequisites → effects → validation) and the rules / actions that share its named rules.
// summaryPage: any collection with entries, any collection with nested collections and any menu section — tiles, the pages
// inside it as boxes, groups, a gallery and the logic relations. Read-only views of what the data already says.
import { el, activeVersion, prettyId } from './util.js';
import { prose, pillTag, pillEl, pillAction, statusPill, rpsGrid } from './renderers.js';

/* ------------------------------------------------------------------ data helpers */
const dataOf = (e) => (Array.isArray(e?.versions) ? activeVersion(e)?.data || {} : e || {});
const logicOf = (e) => (Array.isArray(e?.versions) ? activeVersion(e)?.logic : e?.logic) || null;
// Named rules ({"rule": [id, …]}) and entry reads ({"entry": [id, path]}) anywhere in a logic block, plus its references.
export function logicRefs(logic) {
  const rules = new Set(), entries = new Set();
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    for (const [k, v] of Object.entries(x)) {
      if (k === 'rule' && Array.isArray(v) && typeof v[0] === 'string') rules.add(v[0]);
      else if (k === 'entry' && Array.isArray(v) && typeof v[0] === 'string') entries.add(v[0]);
      walk(v);
    }
  };
  for (const k of ['prerequisites', 'effects', 'validation']) walk(logic?.[k]);
  for (const r of Array.isArray(logic?.references) ? logic.references : []) if (typeof r === 'string') rules.add(r);
  return { rules, entries };
}
// Ids an entry points at outside its logic: cross refs, rebalance links, superseded_by, sources, innate effect.
function dataLinks(e) {
  const d = dataOf(e), v = Array.isArray(e?.versions) ? activeVersion(e) : null, out = new Set();
  for (const k of ['cross_refs', 'source_entries']) for (const x of Array.isArray(d[k]) ? d[k] : []) if (typeof x === 'string') out.add(x);
  for (const k of ['superseded_by', 'innate_effect']) if (typeof d[k] === 'string') out.add(d[k]);
  for (const x of v?.rebalance_links || []) if (typeof x === 'string') out.add(x);
  return out;
}
const textOfData = (d, logic) => [d.text, d.description, d.premise, d.behavior, d.summary, d.purpose, logic?.description].find(x => typeof x === 'string' && x.trim()) || '';
function firstSentence(text, n = 150) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  const m = /^(.{20,}?[.!?])(\s|$)/.exec(s);
  const one = m ? m[1] : s;
  return one.length > n ? one.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : one;
}
const ACT_CODES = new Set(['A', 'B', 'M', 'P', 'EP', 'EM']);

/* ------------------------------------------------------------------ building blocks */
const tile = (value, label, cls = '') => el('div', { class: 'lp-tile ' + cls }, el('div', { class: 'lp-tile-v' }, String(value)), el('div', { class: 'lp-tile-l' }, label));
const tiles = (...ts) => el('div', { class: 'lp-tiles' }, ts.filter(Boolean));
const section = (title, sub, ...body) => el('section', { class: 'lp-section' }, el('h3', { class: 'lp-h' }, title), sub ? el('p', { class: 'lp-sub muted' }, sub) : null, ...body);
// A box: a link when href is set. kind = colour stripe (step / resolve / end / rule / logic / kid …).
function box({ title, href, sub, kind = '', badge, children, step }) {
  const inner = [el('div', { class: 'lp-box-top' }, step !== undefined ? el('span', { class: 'lp-step' }, String(step)) : null, el('span', { class: 'lp-box-t' }, title), badge || null),
    sub ? el('div', { class: 'lp-box-sub' }, sub) : null, children || null];
  return href ? el('a', { class: `lp-box ${kind}`, href }, inner) : el('div', { class: `lp-box ${kind}` }, inner);
}
// Boxes in a row with arrows between them; wraps on a narrow screen (the arrows turn down).
const flow = (boxes, cls = '') => el('div', { class: 'lp-flow ' + cls }, boxes.filter(Boolean).flatMap((b, i) => (i ? [el('span', { class: 'lp-arrow', 'aria-hidden': 'true' }, '→'), b] : [b])));
const chip = (label, href, cls = '') => (href ? el('a', { class: 'pill link lp-chip ' + cls, href }, label) : el('span', { class: 'pill tag lp-chip ' + cls }, label));
const chips = (xs, max = 12) => el('div', { class: 'lp-chips' }, xs.slice(0, max), xs.length > max ? el('span', { class: 'muted small' }, `+${xs.length - max} more`) : null);

/* ------------------------------------------------------------------ svg: the action cycle */
const SVGNS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs = {}, ...kids) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  for (const c of kids.flat()) if (c !== null && c !== undefined) n.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
}
// A > P > M > B > A on a diamond: an arrow from the winner to the loser, labelled with the edge's damage. The empty
// actions sit outside it (user 2026-12-07 "I see no EP/EM in the scheme"), right of Posture: Attack and Posture hit
// both (an empty is read as the action it loses to; Block does not beat EM — user 2026-12-07). Dashed arrows, bent
// round any circle they would cross.
const CORE = new Set(['A', 'B', 'M', 'P']);
function cycleDiagram(edges, hrefOfCode) {
  const POS = { A: [170, 48], P: [288, 136], M: [170, 224], B: [52, 136], EP: [346, 40], EM: [346, 232] };
  const NAME = { A: 'Attack', P: 'Posture', M: 'Move', B: 'Block', EP: 'Empty Posture', EM: 'Empty Move' };
  const LABEL = { ...NAME, EP: 'EP', EM: 'EM' };
  const rOf = (c) => (CORE.has(c) ? 30 : 21);
  const codes = Object.keys(POS).filter(c => CORE.has(c) || edges.some(e => e.actor === c || e.defender === c));
  // the bend of an empty edge: none, else the smallest that keeps the curve clear of every other circle
  const clearBow = (a, b, x1, y1, x2, y2, ux, uy) => {
    const others = codes.filter(c => c !== a && c !== b).map(c => [...POS[c], rOf(c) + 8]);
    const clear = (bow) => {
      const mx = (x1 + x2) / 2 + uy * bow, my = (y1 + y2) / 2 - ux * bow;
      for (let t = 0.08; t < 0.95; t += 0.04) {
        const x = (1 - t) ** 2 * x1 + 2 * (1 - t) * t * mx + t * t * x2, y = (1 - t) ** 2 * y1 + 2 * (1 - t) * t * my + t * t * y2;
        if (others.some(([cx, cy, r]) => Math.hypot(x - cx, y - cy) < r)) return false;
      }
      return true;
    };
    for (const k of [0, 30, 50, 70, 90, 110]) for (const s of [1, -1]) if (clear(k * s)) return k * s;
    return 0;
  };
  const svg = sv('svg', { viewBox: '0 0 380 270', class: 'lp-cycle', role: 'img', 'aria-label': 'Who beats whom: ' + edges.map(e => `${NAME[e.actor]} beats ${NAME[e.defender]}`).join(', ') });
  svg.appendChild(sv('defs', {}, sv('marker', { id: 'lp-head', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
    sv('path', { d: 'M0,0 L10,5 L0,10 z', class: 'lp-cycle-head' }))));
  for (const e of edges) {
    if (!POS[e.actor] || !POS[e.defender]) continue;
    const [x1, y1] = POS[e.actor], [x2, y2] = POS[e.defender];
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
    const core = CORE.has(e.actor) && CORE.has(e.defender);
    const bow = core ? 24 : clearBow(e.actor, e.defender, x1, y1, x2, y2, ux, uy);   // the cycle bows outward; empty edges run straight unless blocked
    const mx = (x1 + x2) / 2 + uy * bow, my = (y1 + y2) / 2 - ux * bow;
    const sx = x1 + ux * rOf(e.actor), sy = y1 + uy * rOf(e.actor), ex = x2 - ux * (rOf(e.defender) + 4), ey = y2 - uy * (rOf(e.defender) + 4);
    svg.appendChild(sv('path', { d: `M${sx},${sy} Q${mx},${my} ${ex},${ey}`, class: 'lp-cycle-edge' + (core ? '' : ' empty'), 'marker-end': 'url(#lp-head)' }));
    const off = core ? 10 : 11;   // the label beside the arrow, on its outer side
    svg.appendChild(sv('text', { x: mx + uy * off, y: my - ux * off + 4, class: 'lp-cycle-lbl', 'text-anchor': 'middle' }, `+${e.bonus}`));
  }
  for (const code of codes) {
    const [x, y] = POS[code];
    const g = sv('g', { class: `lp-cycle-node act-${code}` + (CORE.has(code) ? '' : ' empty') }, sv('circle', { cx: x, cy: y, r: rOf(code) }), sv('text', { x, y: y + 4.5, 'text-anchor': 'middle' }, LABEL[code]));
    const href = hrefOfCode(code);
    svg.appendChild(href ? sv('a', { href }, sv('title', {}, `${NAME[code]} — open the action card`), g) : g);
  }
  svg.appendChild(sv('text', { x: 170, y: 140, class: 'lp-cycle-mid', 'text-anchor': 'middle' }, '↻ beats'));
  if (codes.some(c => !CORE.has(c))) svg.appendChild(sv('text', { x: 6, y: 266, class: 'lp-cycle-note', 'text-anchor': 'start' }, 'EP / EM: read as the action they lose to (rule 6)'));
  return svg;
}

/* ------------------------------------------------------------------ the Battle System landing */
// Which rules explain a declaration step / a phase (only ids present in rules.json are shown).
const STEP_RULES = {
  plan: ['rule_1_actions_per_round', 'rule_7_turn_round_sequence', 'rule_5_monster_dice'],
  empty_move_announce: ['rule_6_empty_posture_move'],
  flip_action_card: ['rule_8_card_declare_sequence', 'rule_15_target_follow', 'rule_16_combo'],
  effects: ['rule_18_element_emit', 'rule_19_effect_cast', 'rule_20_effect_types', 'rule_22_multicast', 'rule_23_double_cast'],
  skills_and_instants_and_class_abilities_or_point_buy: ['rule_17_skills', 'rule_9_class_card', 'rule_24_destroy_permanent_token'],
  resolve: ['rule_13_evaluation', 'rule_21_effect_damage', 'rule_14'],
  end: ['rule_10_draw', 'rule_11_archive', 'rule_12_permanent_types'],
};
const STEP_ACTIONS = { empty_move_announce: ['EM'], flip_action_card: ['A', 'B', 'M', 'P'], effects: ['P', 'EP'] };
const STEP_LABEL = { empty_move_announce: 'Empty Move announced', flip_action_card: 'Action cards flip', effects: 'Effects emit and cast',
  skills_and_instants_and_class_abilities_or_point_buy: 'Skills, instants, class abilities, point-buy' };
const MATH = [['effect_damage_formula', 'Effect damage', 'effect_damage', ['rule_21_effect_damage']], ['life', 'Life', 'life_from_stats', ['rule_14']],
  ['point_buy', 'Point-buy', 'point_buy_dice', ['rule_24_destroy_permanent_token']], ['stat_buy', 'Stat buy', null, ['rule_building_fortress']]];

/**
 * @param o.core        the battle_system_core entry          @param o.actions  actions.json entries
 * @param o.rules       rules.json entries (may be [])        @param o.named    logic_rules.json entries (may be [])
 * @param o.href(id)    → '#/…' for any entry id               @param o.coreHref '#/battle_system/battle_system_core'
 */
export function battleLanding({ core, actions = [], rules = [], named = [], href, coreHref, json }) {
  const d = dataOf(core), logic = logicOf(core) || {};
  const ts = d.turn_structure || {}, mm = d.resolution_matrix || {}, math = d.resolution_math || {};
  const ruleById = new Map(rules.map(r => [r.id, r])), namedById = new Map(named.map(r => [r.id, r]));
  const ruleChips = (ids) => ids.filter(id => ruleById.has(id)).map(id => chip(ruleById.get(id).name || id, href(id), 'lp-rule'));
  const actByCode = new Map(actions.map(a => [dataOf(a).code, a]));
  const actChips = (codes) => codes.filter(c => actByCode.has(c)).map(c => el('a', { class: 'lp-act-link', href: href(actByCode.get(c).id) }, pillAction(c)));
  const namedChip = (id) => chip(namedById.get(id)?.name || id, href(id, 'logic_rules'), 'lp-named');
  const refs = logicRefs(logic);
  const monsters = Array.isArray(ts.actions_per_round_monster_range) ? ts.actions_per_round_monster_range.join('–') : '?';
  const nLogic = ['prerequisites', 'effects', 'validation'].reduce((n, k) => n + (logic[k] || []).length, 0);

  // 1. hero
  const hero = el('div', { class: 'lp-hero' },
    el('div', { class: 'lp-kicker' }, 'Paper rules · Concept'),
    el('h2', null, 'Battle System'),
    el('div', { class: 'lp-hero-sub' }, el('a', { href: coreHref }, core.name || 'Core battle system'), ' — the combat contract every unit plays by'),
    logic.description ? prose(logic.description) : null,
    tiles(tile(ts.actions_per_round_pc ?? '?', 'actions a round'), tile(monsters, 'monster actions'), tile(ts.simultaneous ? 'yes' : 'no', 'simultaneous'),
      tile(actions.filter(a => ACT_CODES.has(dataOf(a).code)).length, 'action cards'), tile(nLogic, 'logic items'), tile(refs.rules.size, 'named rules')));

  // 2. the flow of a round
  const steps = Array.isArray(ts.declaration_sequence) ? ts.declaration_sequence : [];
  const plan = box({ title: 'Plan, face down', kind: 'lp-k-plan', step: 1,
    sub: `${ts.actions_per_round_pc ?? 3} actions a round (monsters ${monsters}), ${ts.simultaneous ? 'all at once' : 'in turn'}`,
    children: chips(ruleChips(STEP_RULES.plan)) });
  const stepBoxes = steps.map((s, i) => box({ title: STEP_LABEL[s] || prettyId(s), kind: 'lp-k-step', step: i + 2,
    children: [actChips(STEP_ACTIONS[s] || []).length ? el('div', { class: 'lp-acts' }, actChips(STEP_ACTIONS[s] || [])) : null, chips(ruleChips(STEP_RULES[s] || []))] }));
  const resolve = box({ title: 'Resolve', kind: 'lp-k-resolve', step: steps.length + 2, sub: mm.cycle ? `matrix: ${mm.cycle}` : 'the resolution matrix and the damage maths',
    children: chips(ruleChips(STEP_RULES.resolve)) });
  const end = box({ title: 'End of round', kind: 'lp-k-end', step: steps.length + 3, sub: ts.end_of_round || null, children: chips(ruleChips(STEP_RULES.end)) });
  const flowSec = section('The flow of a round', 'Every action of a round walks these steps; the boxes link the rules that explain each one.',
    flow([plan, ...stepBoxes, resolve, end], 'lp-flow-round'),
    el('div', { class: 'lp-loop' }, el('span', { class: 'lp-loop-arrow' }, '↺'),
      ` repeat for each of the ${ts.actions_per_round_pc ?? 3} actions, then the next round`, ts.handshake_scope ? el('span', { class: 'muted' }, ' · ' + ts.handshake_scope) : null),
    d.initiative?.narrative_order_rules?.length ? el('details', { class: 'lp-more' }, el('summary', null, `Initiative: ${d.initiative.mode || '—'}`),
      el('ul', null, d.initiative.narrative_order_rules.map(x => el('li', null, x)))) : null);

  // 3. who beats whom
  // an edge with a positive bonus = the actor wins (renderers.js rpsGrid reads it the same way)
  const edges = (mm.edges || []).filter(e => ACT_CODES.has(e.actor) && ACT_CODES.has(e.defender) && Number(e.bonus_damage_to_actor) > 0)
    .map(e => ({ actor: e.actor, defender: e.defender, bonus: Number(e.bonus_damage_to_actor) }));
  // beats / loses to off the same matrix edges as the diagram (the empties included), else the card's own lists
  const wins = (c) => edges.filter(e => e.actor === c).map(e => e.defender), losses = (c) => edges.filter(e => e.defender === c).map(e => e.actor);
  const actionBox = (a) => {
    const ad = dataOf(a);
    const won = edges.length && ACT_CODES.has(ad.code) ? wins(ad.code) : ad.rps_wins_against || [];
    const lost = edges.length && ACT_CODES.has(ad.code) ? losses(ad.code) : ad.rps_loses_against || [];
    return box({ title: ACT_CODES.has(ad.code) ? pillAction(ad.code) : a.name || a.id, href: href(a.id), kind: 'lp-k-action', badge: ad.code ? el('span', { class: 'mono muted' }, ad.code) : null,
      sub: firstSentence(ad.text, 110),
      children: el('div', { class: 'lp-chips' },
        won.length ? pillTag('beats ' + won.join(', '), 'good') : null,
        lost.length ? pillTag('loses to ' + lost.join(', '), 'bad') : null,
        ad.can_cast_non_instant_effects ? pillTag('emits') : null) });
  };
  const cards = actions.filter(a => ACT_CODES.has(dataOf(a).code)), meta = actions.filter(a => !ACT_CODES.has(dataOf(a).code));
  const beats = section('Who beats whom', 'The 4-cycle of the action cards, and the empty actions the winners still hit (1 damage each). Every other pairing is neutral — Attack vs Move and Attack vs Attack too. Click a circle or a card for its rules; the full grid below shows every pairing.',
    el('div', { class: 'lp-split' },
      edges.length ? el('div', { class: 'lp-cycle-wrap' }, cycleDiagram(edges, (c) => (actByCode.has(c) ? href(actByCode.get(c).id) : null))) : null,
      el('div', { class: 'lp-grid' }, cards.map(actionBox))),
    meta.length ? [el('h4', { class: 'section-h' }, 'Meta actions'), el('div', { class: 'lp-grid small' }, meta.map(actionBox))] : null);

  // 4. the maths
  const effById = new Map((logic.effects || []).map(x => [x.id, x]));
  const mathSec = section('The maths', 'How a hit, a life, a point-buy and a stat buy are computed.',
    el('div', { class: 'lp-grid' }, MATH.filter(([k]) => math[k]).map(([k, label, effId, ruleIds]) => {
      const [formula, note] = String(math[k]).split(/\s*\/\/\s*/);
      const eff = effId ? effById.get(effId) : null, used = eff ? [...logicRefs({ effects: [eff] }).rules] : [];
      return box({ title: label, kind: 'lp-k-math', children: [el('code', { class: 'lp-formula' }, formula), note ? el('div', { class: 'lp-box-sub' }, note) : null,
        chips([...ruleChips(ruleIds), ...used.map(namedChip)])] });
    })),
    el('div', { class: 'lp-grid' },
      d.movement_and_range ? box({ title: 'Movement and range', kind: 'lp-k-info', children: kvList(d.movement_and_range) }) : null,
      d.status_handling ? box({ title: 'Tokens and locks', kind: 'lp-k-info', children: kvList(d.status_handling) }) : null));

  // 5. the logic: prerequisites → effects → validation
  const logicCol = (k, title, what) => el('div', { class: 'lp-col' }, el('div', { class: 'lp-col-h' }, title, el('span', { class: 'muted' }, ` ${(logic[k] || []).length}`)),
    el('div', { class: 'lp-col-sub muted' }, what),
    (logic[k] || []).map(it => {
      const used = [...logicRefs({ effects: [it] }).rules];
      return el('div', { class: 'lp-logic' }, el('div', { class: 'lp-logic-id mono' }, it.id || '—'), it.description ? el('div', { class: 'lp-logic-d' }, it.description) : null,
        used.length ? chips(used.map(namedChip), 6) : null);
    }));
  const logicSec = section('Its logic', 'The JsonLogic of the core contract: what must hold, what it computes, and what every proposal must keep.',
    el('div', { class: 'lp-cols' }, logicCol('prerequisites', 'Prerequisites', 'checked before an action'),
      el('span', { class: 'lp-arrow lp-col-arrow', 'aria-hidden': 'true' }, '→'), logicCol('effects', 'Effects', 'what it computes'),
      el('span', { class: 'lp-arrow lp-col-arrow', 'aria-hidden': 'true' }, '→'), logicCol('validation', 'Validation', 'every proposal must pass')),
    el('div', { class: 'lp-foot' }, el('a', { class: 'btn small', href: coreHref + '/logic' }, 'Open the Logic tab'), ' ',
      el('a', { class: 'btn small', href: coreHref + '/versions' }, 'Versions'), ' ', el('a', { class: 'btn small', href: coreHref }, 'The full card')));

  // 6. relations: who else uses the same named rules, who reads the contract
  const users = new Map([...refs.rules].map(id => [id, []]));
  const readers = [];
  for (const e of [...rules, ...actions]) {
    const r = logicRefs(logicOf(e));
    for (const id of r.rules) users.get(id)?.push(e);
    if (r.entries.has(core.id)) readers.push(e);
  }
  const relSec = section('Relations', 'The named rules the core contract uses, and the rules and actions that use them too.',
    el('div', { class: 'lp-rel' }, [...users].sort((a, b) => b[1].length - a[1].length).map(([id, es]) => el('div', { class: 'lp-rel-row' },
      el('div', { class: 'lp-rel-from' }, namedChip(id), namedById.get(id)?.description ? el('div', { class: 'lp-box-sub' }, firstSentence(namedById.get(id).description, 110)) : null),
      el('span', { class: 'lp-arrow', 'aria-hidden': 'true' }, '→'),
      el('div', { class: 'lp-rel-to' }, es.length ? chips(es.map(e => chip(e.name || e.id, href(e.id))), 10) : el('span', { class: 'muted small' }, 'only the core contract'))))),
    readers.length ? el('div', { class: 'lp-readers' }, el('span', { class: 'lbl' }, 'read its numbers: '), chips(readers.map(e => chip(e.name || e.id, href(e.id))), 20)) : null);

  // 7. the full grid + the rest
  const grid = mm.edges ? section('The resolution matrix', null, rpsGrid(mm)) : null;
  const rt = d.mmorpg_realtime_overrides ? el('details', { class: 'lp-more' }, el('summary', null, 'Real-time (MMORPG) overrides'), kvList(d.mmorpg_realtime_overrides)) : null;
  return el('div', { class: 'lp lp-battle' }, hero, flowSec, beats, mathSec, logicSec, relSec, grid, rt);
}
function kvList(o) {
  return el('dl', { class: 'lp-kv' }, Object.entries(o || {}).map(([k, v]) => [el('dt', null, prettyId(k)),
    el('dd', null, Array.isArray(v) ? (v.every(x => typeof x !== 'object') ? el('ul', null, v.map(x => el('li', null, String(x)))) : JSON.stringify(v)) : typeof v === 'object' && v ? JSON.stringify(v) : String(v))]));
}

/* ------------------------------------------------------------------ the summary page */
const GROUP_KEYS = ['action_type', 'ability_kind', 'kind', 'scope', 'effect_types', 'race', 'role', 'type', 'category', 'tier', 'origin'];
function pickGroups(entries) {
  const n = entries.length;
  if (n < 4) return null;
  const tryKey = (get) => {
    const m = new Map();
    let covered = 0;
    for (const e of entries) {
      const vs = [].concat(get(e) ?? []).filter(x => x !== null && x !== undefined && x !== '' && typeof x !== 'object');
      if (vs.length) covered++;
      for (const x of vs) { const k = String(x); if (!m.has(k)) m.set(k, []); m.get(k).push(e); }
    }
    return covered >= n * 0.5 && m.size >= 2 && m.size <= 14 ? m : null;
  };
  for (const k of GROUP_KEYS) { const m = tryKey(e => dataOf(e)[k]); if (m) return [prettyId(k), m]; }
  const m = tryKey(e => (e.tags || [])[0]);
  return m ? ['Tag', m] : null;
}
/**
 * @param o.title, o.kicker, o.purpose     the page head
 * @param o.json                           the collection file (null for a menu section)
 * @param o.cid                            its collection id (for hrefs)
 * @param o.kids  [{label, href, count, purpose, open, kids}]   the pages inside it
 * @param o.href(id, cid?)                 → '#/…'
 * @param o.collLabelOfId(id)              → the label of the collection an id belongs to (a guess by prefix), or null
 * @param o.badge                          an extra head node (open_rules)
 * @param o.footer                         nodes at the end (Download, the top-level fields)
 */
export function summaryPage({ title, kicker, purpose, json, cid, kids = [], href, collLabelOfId, badge, footer }) {
  const entries = json?.entries || [];
  const versioned = entries.some(e => Array.isArray(e.versions));
  const tally = {};
  let versions = 0, items = 0;
  const namedUse = new Map(), outBy = new Map();
  for (const e of entries) {
    if (versioned) { const v = activeVersion(e); if (v) tally[v.status] = (tally[v.status] || 0) + 1; versions += (e.versions || []).length; }
    const logic = logicOf(e);
    items += ['prerequisites', 'effects', 'validation'].reduce((n, k) => n + (Array.isArray(logic?.[k]) ? logic[k].length : 0), 0);
    const r = logicRefs(logic);
    for (const id of r.rules) { if (!namedUse.has(id)) namedUse.set(id, new Set()); namedUse.get(id).add(e); }
    for (const id of new Set([...r.entries, ...dataLinks(e)])) {
      const to = collLabelOfId(id) || 'Other';
      if (!outBy.has(to)) outBy.set(to, new Map());
      outBy.get(to).set(id, (outBy.get(to).get(id) || 0) + 1);
    }
  }
  const kidEntries = kids.reduce((n, k) => n + (Number(k.entries ?? k.count) || 0), 0);
  const hero = el('div', { class: 'lp-hero' }, kicker ? el('div', { class: 'lp-kicker' }, kicker) : null,
    el('h2', null, title, badge ? [' ', badge] : null), purpose ? el('div', { class: 'lp-hero-sub' }, purpose) : null,
    tiles(json ? tile(entries.length, 'entries') : null, kids.length ? tile(kids.length, 'pages inside') : null, !json && kidEntries ? tile(kidEntries, 'entries inside') : null,
      ...Object.entries(tally).map(([st, n]) => tile(n, st, 'st-' + st)), versioned && versions > entries.length ? tile(versions, 'versions') : null,
      items ? tile(items, 'logic items') : null, namedUse.size ? tile(namedUse.size, 'named rules used') : null));

  const kidBox = (k) => box({ title: k.label, href: k.href, kind: 'lp-k-kid', badge: el('span', { class: 'vcount' }, String(k.count ?? '')),
    sub: k.purpose ? firstSentence(k.purpose, 120) : null,
    children: [k.open ? el('span', { class: 'badge-open' }, 'open_rules') : null,
      (k.kids || []).length ? chips(k.kids.map(g => chip(`${g.label} · ${g.count ?? ''}`, g.href))) : null] });
  // a few pages: a tree from this page to each; many: a grid of boxes
  const inside = !kids.length ? null : kids.length <= 5
    ? section('Inside', null, el('div', { class: 'lp-tree' }, el('div', { class: 'lp-root' }, title),
      el('div', { class: 'lp-branches' }, kids.map(k => el('div', { class: 'lp-branch' }, kidBox(k))))))
    : section('Inside', `${kids.length} pages`, el('div', { class: 'lp-grid' }, kids.map(kidBox)));

  const groups = pickGroups(entries);
  const groupSec = groups ? section(`By ${groups[0].toLowerCase()}`, null, el('div', { class: 'lp-grid groups' },
    [...groups[1]].sort((a, b) => b[1].length - a[1].length).map(([g, es]) => box({ title: ACT_CODES.has(g) ? pillAction(g) : prettyId(g), kind: 'lp-k-group',
      badge: el('span', { class: 'vcount' }, String(es.length)),
      children: [el('div', { class: 'lp-bar' }, el('span', { style: { width: Math.round(100 * es.length / entries.length) + '%' } })),
        chips(es.map(e => chip(e.name || e.id, href(e.id, cid))), 10)] })))) : null;

  const elemCount = new Map();
  for (const e of entries) for (const x of [].concat(dataOf(e).element_cost || dataOf(e).colors || dataOf(e).elements || [])) if (typeof x === 'string' && x.startsWith('elem_')) elemCount.set(x, (elemCount.get(x) || 0) + 1);
  const elemSec = elemCount.size ? section('Elements', 'How often each element appears in these entries.', el('div', { class: 'lp-elems' },
    [...elemCount].sort((a, b) => b[1] - a[1]).map(([x, n]) => el('div', { class: 'lp-elem' }, pillEl(x), el('div', { class: 'lp-bar' }, el('span', { class: 'el-' + x.replace(/^elem_/, ''), style: { width: Math.round(100 * n / Math.max(...elemCount.values())) + '%' } })), el('span', { class: 'vcount' }, String(n)))))) : null;

  const nameOf = new Map(entries.map(e => [e.id, e.name]));
  const topNamed = [...namedUse].sort((a, b) => b[1].size - a[1].size).slice(0, 12);
  const maxUse = topNamed[0]?.[1].size || 1;
  const outs = [...outBy].sort((a, b) => b[1].size - a[1].size);
  const relSec = topNamed.length || outs.length ? section('Relations', 'The shared logic these entries call, and the other pages they point at.', el('div', { class: 'lp-split even' },
    topNamed.length ? el('div', null, el('h4', { class: 'section-h' }, 'Named rules used'), el('div', { class: 'lp-bars' }, topNamed.map(([id, es]) => el('div', { class: 'lp-barrow' },
      chip(id, href(id, 'logic_rules'), 'lp-named'), el('div', { class: 'lp-bar' }, el('span', { style: { width: Math.round(100 * es.size / maxUse) + '%' } })), el('span', { class: 'vcount', title: [...es].map(e => e.name || e.id).join(', ') }, String(es.size)))))) : null,
    outs.length ? el('div', null, el('h4', { class: 'section-h' }, 'Points at'), outs.map(([to, ids]) => el('div', { class: 'lp-rel-row' },
      el('div', { class: 'lp-rel-from' }, el('span', { class: 'lp-box-t' }, to === title ? `${to} (within)` : to), el('span', { class: 'vcount' }, String(ids.size))),
      el('span', { class: 'lp-arrow', 'aria-hidden': 'true' }, '→'),
      el('div', { class: 'lp-rel-to' }, chips([...ids.keys()].map(id => chip(nameOf.get(id) || id, href(id))), 8))))) : null)) : null;

  const shown = entries.slice(0, 60);
  const gallery = entries.length ? section('Entries', entries.length > shown.length ? `The first ${shown.length} of ${entries.length}; the list has them all.` : null,
    el('div', { class: 'lp-grid gallery' }, shown.map(e => {
      const d = dataOf(e), v = Array.isArray(e.versions) ? activeVersion(e) : null;
      const pills = [ACT_CODES.has(d.action_type) ? pillAction(d.action_type) : null, ACT_CODES.has(d.code) ? pillAction(d.code) : null,
        ...[].concat(d.element_cost || d.colors || []).filter(x => typeof x === 'string' && x.startsWith('elem_')).slice(0, 5).map(pillEl),
        d.is_permanent ? pillTag('permanent') : null, typeof d.kind === 'string' ? pillTag(d.kind) : null];
      return box({ title: e.name || e.id, href: href(e.id, cid), kind: 'lp-k-entry', badge: v && v.status !== 'canonical' ? statusPill(v.status) : null,
        sub: firstSentence(textOfData(d, logicOf(e))) || null, children: pills.some(Boolean) ? el('div', { class: 'lp-chips' }, pills) : null });
    }))) : null;

  return el('div', { class: 'lp lp-summary' }, hero, inside, groupSec, elemSec, relSec, gallery, footer || null);
}

/* ------------------------------------------------------------------ the rulebook's start page (overviewLanding) */
// User 2026-12-07: "As the landing page use more descriptive page with flows diagram of boxes containing boxes … a
// visual overall summary". One flow, world → unit → round → after the fight → underneath, every stage a box holding the
// collections it is made of (each a box of its own, with its key entries as chips), the Battle System's cycle inline.
/**
 * @param o.info(id)  → { label, href, count, purpose } of a collection (by id), or null when absent
 * @param o.entries(id) → the loaded entries of a collection ([] when not loaded) — chips of its key entries
 * @param o.href(id, cid?) → '#/…' of one entry
 * @param o.edges     the matrix edges with a positive bonus [{actor, defender, bonus}] (the cycle mini-diagram)
 * @param o.hrefOfCode(code) → '#/…' of an action card
 */
export function overviewLanding({ info, entries = () => [], href, edges = [], hrefOfCode = () => null }) {
  // a collection as a box: title + count, its purpose, up to `n` of its entries as chips (boxes inside the box)
  const coll = (id, sub, n = 6) => {
    const c = info(id);
    if (!c) return null;
    const es = entries(id).slice(0, n);
    return el('div', { class: 'ov-coll' },
      el('a', { class: 'ov-coll-h', href: c.href }, el('span', { class: 'ov-coll-t' }, c.label), c.count !== undefined && c.count !== null ? el('span', { class: 'ov-n' }, c.count) : null),
      sub ? el('div', { class: 'ov-coll-sub' }, sub) : null,
      es.length ? el('div', { class: 'lp-chips' }, es.map(e => chip(e.name || e.id, href(e.id, id)))) : null);
  };
  // a stage: numbered, titled, a line of what happens there, and its boxes (some of them groups of boxes)
  const stage = (n, title, what, kind, ...kids) => el('div', { class: `ov-stage ${kind}` },
    el('div', { class: 'ov-stage-h' }, el('span', { class: 'lp-step' }, String(n)), el('span', { class: 'ov-stage-t' }, title)),
    el('div', { class: 'ov-stage-sub' }, what),
    el('div', { class: 'ov-stage-body' }, kids.flat().filter(Boolean)));
  const group = (title, what, ...kids) => {
    const k = kids.flat().filter(Boolean);
    return k.length ? el('div', { class: 'ov-group' }, el('div', { class: 'ov-group-t' }, title), what ? el('div', { class: 'ov-coll-sub' }, what) : null, el('div', { class: 'ov-group-body' }, k)) : null;
  };
  const arrow = (label) => el('div', { class: 'ov-arrow', 'aria-hidden': 'true' }, el('span', null, '↓'), label ? el('span', { class: 'ov-arrow-l' }, label) : null);
  const STEPS = [['Plan', '3 cards face down'], ['Reveal', 'all flip together'], ['Resolve', 'who beats whom + effects'], ['End', 'discard, draw up to 5']];
  const round = el('div', { class: 'ov-round' },
    STEPS.map(([s, what], i) => [i ? el('span', { class: 'lp-arrow' }, '→') : null, el('div', { class: 'ov-step' }, el('b', null, s), el('span', { class: 'muted small' }, what))]),
    el('span', { class: 'ov-loop muted small' }, '↺ 3 actions = 1 round'));
  const count = (id) => Number(info(id)?.count) || 0;
  const total = ['rules', 'actions', 'effects', 'skills', 'classes', 'stats', 'elements', 'game_modes', 'gm_races', 'gm_villages', 'gm_npcs', 'gm_monsters', 'gm_buildings', 'gm_quests']
    .reduce((s, id) => s + count(id), 0);

  const hero = el('div', { class: 'lp-hero ov-hero' }, el('div', { class: 'lp-kicker' }, 'Dimensions — the living rulebook'),
    el('h2', null, 'How the game fits together'),
    el('div', { class: 'lp-hero-sub' }, 'A world of dimensions full of villages and monsters. Your unit brings stats, a class and a deck. Every encounter is played in rounds of three face-down actions. What is won is archived, and every rule here can be changed by a vote. Each box below is a page: click it to open it.'),
    tiles(tile(total, 'rules, cards and models'), count('effects') ? tile(count('effects'), 'effects') : null, count('classes') ? tile(count('classes'), 'classes') : null, count('gm_npcs') ? tile(count('gm_npcs'), 'NPCs') : null));

  const flowBox = el('div', { class: 'ov-flow' },
    stage(1, 'The world', 'Dimensions are maps; each holds villages of a race, buildings, monster dens and quests. Doors link dimensions.', 'ov-k-world',
      group('Dimensions', null, coll('game_modes', 'How a dimension is played'), coll('dimension_session', 'One live session of a dimension')),
      group('Peoples', 'A race settles villages; their NPCs talk, trade, hire and raid.', coll('gm_races', 'Values, temper, speech'), coll('gm_villages'), coll('gm_npcs', null, 4)),
      group('Dangers and goals', null, coll('gm_monsters'), coll('gm_buildings', 'Every building does something; some hide traps', 4), coll('gm_quests', null, 4), coll('terrain_items', null, 4))),
    arrow('you enter it with'),
    stage(2, 'Your unit', 'A hero or a creature: four stats made of elements, life from their sum, one class and a deck of cards.', 'ov-k-unit',
      group('Body', 'Life = round(sum of stats / 10).', coll('stats', 'Vitality, World, Matter, Will', 4), coll('elements', 'Each stat is a group of elements', 10)),
      group('Calling', null, coll('classes', 'Every unit has one; destroyable colour by colour', 6), coll('characters', 'Ready-made heroes', 4), coll('creatures', null, 3)),
      group('Deck', '15+ cards: action cards to play, effects to cast (one element per emission), skills that ride on actions.', coll('actions', 'A, B, M, P and the empty EP / EM', 6), coll('effects', null, 6), coll('skills', null, 6))),
    arrow('in contact, you play'),
    stage(3, 'A round', 'Everybody in contact plays three actions; each action resolves at once for all of them.', 'ov-k-round',
      round,
      el('div', { class: 'ov-two' },
        edges.length ? el('div', { class: 'ov-mini' }, el('div', { class: 'ov-group-t' }, 'Who beats whom'), cycleDiagram(edges, hrefOfCode)) : null,
        group('The rules of it', null, coll('rules', 'The numbered paper rules', 8), coll('battle_system', 'The round, the matrix and the damage maths', 2)))),
    arrow('and afterwards'),
    stage(4, 'After the fight', 'Cards are won into the archive; a fallen unit drops a card to its killer. Teams propose new versions of any rule, test them and vote.', 'ov-k-after',
      group('Change the rules', 'Every entry keeps its versions; a proposal is scored against the rebalance limit, then voted.', coll('governance', null, 4), coll('contradictions', 'Where the paper rules disagree with themselves', 4))),
    arrow('all of it runs on'),
    stage(5, 'Underneath', 'Every peer runs the same deterministic resolver and gossips its reveals; the maths of every entry is JsonLogic.', 'ov-k-under',
      group('Peer to peer', null, coll('sync_protocol', null, 4), coll('hashgraph_events', null, 4)),
      group('The logic', null, coll('logic_rules', 'Named rules shared by every collection', 6))));

  return el('div', { class: 'lp lp-overview' }, hero,
    section('The whole game on one page', 'Read it top to bottom: the world, the unit you bring into it, the round you play, what happens after it, and what it all runs on.', flowBox));
}
