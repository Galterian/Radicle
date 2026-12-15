// Rules editor — boot, mode detection, on-demand loading, navigation, entry list / detail, tabs.
// The same page runs on the public site (static files: read-only "visitor") and on a node's local server
// (/rules/api/editor/* answers ⇒ "node"; author.js adds the editing UI through the ctx below — EDITOR_SPEC.md).
// Every URL is relative: data/index.json, data/<file>, defs/<kind>/<id>.json, api/editor/<path>.
import { el, activeVersion, diffJson, download, prettyId, debounce } from './util.js';
import { RENDERERS, genericBody, moreFields, namedRuleBody, prose, pillTag, pillLink, statusPill, pillRow } from './renderers.js';
import { battleLanding, summaryPage, overviewLanding } from './landing.js';

/* ------------------------------------------------------------------ jsonfmt (agent J) with a plain fallback */
const FALLBACK_JSONFMT = {
  formatCompact: (v, { indent = 2 } = {}) => JSON.stringify(v, null, indent),
  renderJson: (v) => el('pre', { class: 'jf' }, JSON.stringify(v, null, 2)),
  parseJsonText: (t) => { try { return { ok: true, value: JSON.parse(t) }; } catch (e) { return { ok: false, error: e.message, line: 0, col: 0 }; } },
};
let jsonfmt = FALLBACK_JSONFMT;
try { jsonfmt = await import('./jsonfmt.js'); } catch (e) { console.warn('editor: jsonfmt.js not loadable, plain JSON view', e); }
if (jsonfmt.JF_CSS && !document.getElementById('jf-css')) document.head.prepend(Object.assign(document.createElement('style'), { id: 'jf-css', textContent: jsonfmt.JF_CSS }));

/* ------------------------------------------------------------------ state */
const S = {
  index: null, session: null,
  cache: new Map(),       // file → Promise<json>
  loaded: new Map(),      // file → json (resolved)
  texts: new Map(),       // file → raw text (Download JSON keeps the file as served)
  defs: new Map(),        // 'kind/id' → Promise<json>
  defsIndex: null,        // Promise<{skill:[], effect:[], class:[]}> | null
  listFor: null, listLimit: 50, filters: {}, global: '',
  headerActions: [], entryActions: [], routes: [],
  prevHash: '', curHash: '', seq: 0,
};
const $ = (s) => document.querySelector(s);
const KIND_OF = { effects: 'effect', skills: 'skill', classes: 'class' };
const ID_PREFIX = [[/^elem_/, 'elements'], [/^rule_/, 'rules'], [/^effect_/, 'effects'], [/^skill_/, 'skills'], [/^class_/, 'classes'],
  [/^mon_/, 'creatures'], [/^char_/, 'characters'], [/^action_/, 'actions'], [/^stat_/, 'stats'], [/^contra_/, 'contradictions'],
  [/^mode_/, 'game_modes'], [/^evt_/, 'hashgraph_events'], [/^sync_/, 'sync_protocol'], [/^governance_/, 'governance'],
  [/^session_/, 'dimension_session'], [/^(item|mine|tower|crystal)_/, 'terrain_items'],
  [/^battle_system/, 'battle_system'], [/^race_/, 'gm_races'], [/^bld_/, 'gm_buildings'], [/^npc_/, 'gm_npcs'], [/^vil_/, 'gm_villages'], [/^quest_/, 'gm_quests'], [/^agenda_/, 'gm_lib']];
const isMobile = () => matchMedia('(max-width: 760px)').matches;
// The link of any entry id: its collection when known (cid), else a guess by prefix, else #/id/ (findById looks it up).
const guessColl = (id) => ID_PREFIX.find(([re]) => re.test(id))?.[1] || null;
function hrefOf(id, cid) {
  const c = collOf(cid || guessColl(id));
  return c ? `#/${routeId(c)}/${encodeURIComponent(id)}` : '#/id/' + encodeURIComponent(id);
}
const collLabelOfId = (id) => { const c = collOf(guessColl(id)); return c ? labelOf(c) : null; };
// Menu (user 2026-11-25): a tree. The URL name of a collection may differ from its id (the id is what proposals send).
const ROUTE_AS = { characters: 'default_characters' };
const LABEL_AS = { characters: 'Default characters', actions: 'Battle System' };
// Paper rules → Additional (user 2026-12-07: Concept too — with Rules, Battle System and Stats inside it; the start page's
// overview explains the concepts instead)
const ADDITIONAL = new Set(['concept', 'characters', 'creatures', 'terrain_items', 'contradictions']);
const OPEN_RULES = new Set(['effects', 'skills', 'classes', 'gm_monsters', 'gm_npcs', 'gm_quests']);
const routeId = (c) => c?.route || c?.id;
const labelOf = (c) => c.label || prettyId(c.id);

/* ------------------------------------------------------------------ loaders */
const collOf = (x) => (S.index?.collections || []).find(c => c.id === x || c.file === x || c.route === x) || null;
const fileOf = (x) => collOf(x)?.file || (String(x).endsWith('.json') ? String(x) : `${x}.json`);
function getCollection(x) {
  const file = fileOf(x);
  if (!S.cache.has(file)) {
    const url = collOf(x)?.url || 'data/' + encodeURIComponent(file);   // GameModels kinds: gamemodels/<folder>.json
    const p = fetch(url, { cache: 'no-cache' }).then(async (r) => {
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      const text = await r.text();
      const json = JSON.parse(text.replace(/^﻿/, ''));
      S.texts.set(file, text); S.loaded.set(file, json);
      renderNav();
      return json;
    });
    p.catch(() => { S.cache.delete(file); });
    S.cache.set(file, p);
  }
  return S.cache.get(file);
}
function getDefinition(kind, id) {
  const key = `${kind}/${id}`;
  if (!S.defs.has(key)) {
    const p = fetch(`defs/${encodeURIComponent(kind)}/${encodeURIComponent(id)}.json`, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error(`defs/${key}.json: HTTP ${r.status}`); return r.json(); });
    p.catch(() => { S.defs.delete(key); });
    S.defs.set(key, p);
  }
  return S.defs.get(key);
}
function getDefsIndex() {
  if (!S.defsIndex) S.defsIndex = fetch('defs/index.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  return S.defsIndex;
}
const isDefinitions = (cid) => !!collOf(cid)?.definitions;
// split A (2026-11-25): creatures = the chaosD6-GameModels monster cards, read from the compiled catalog
const isCatalog = (cid) => !!collOf(cid)?.catalog;
const kindOfCollection = (cid) => KIND_OF[collOf(cid)?.id || cid] || null;
function invalidate(x) {
  const file = fileOf(x);
  S.cache.delete(file); S.loaded.delete(file); S.texts.delete(file);
  if (collOf(file)?.id === S.listFor) S.listFor = null;
  renderNav(); route();
}

/* ------------------------------------------------------------------ api + session */
async function api(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') { headers['Content-Type'] = 'application/json'; if (S.session?.token) headers['X-Editor-Token'] = S.session.token; }
  let r;
  try {
    r = await fetch('api/editor/' + path, { method, headers, cache: 'no-store', credentials: 'same-origin',
      body: method === 'GET' ? undefined : JSON.stringify(body === undefined ? {} : body) });
  } catch (e) { throw { status: 0, error: e?.message || 'network error' }; }
  let json = null;
  try { json = await r.json(); } catch { /* not JSON */ }
  if (!r.ok) throw { status: r.status, error: json?.error || r.statusText || `HTTP ${r.status}`, body: json };
  return json;
}
async function detectSession() {
  try {
    const r = await fetch('api/editor/session', { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) return null;
    const s = await r.json();
    return s && s.mode === 'node' ? s : null;
  } catch { return null; }   // 404, network error, an HTML fallback page … ⇒ visitor
}
const loggedIn = () => !!S.session?.logged_in;
async function refreshSession() {
  try { S.session = await api('login', { method: 'POST', body: {} }); }
  catch (e) { toast('Sign-in check failed: ' + (e.error || e), 'error'); }
  ctx.session = S.session;
  renderMode(); renderHeaderActions();
  if (!onRegisteredRoute()) route();   // an author pane (#/new/…, #/mine) keeps its form state
  return S.session;
}
function renderMode() {
  const b = $('#mode-badge'), banner = $('#banner');
  const s = S.session;
  let text = 'Read-only', cls = 'badge ro', tip = 'Public copy of the rules — read-only. Open the editor from your node to propose changes.';
  if (s && !s.logged_in) { text = 'Read-only — ' + (s.reason || 'not signed in'); tip = 'This node is not signed in with a team identity.'; }
  if (s?.logged_in) {
    const id = s.identity?.id || '';
    text = `${s.team?.name || s.identity?.label || 'Node'} · ${id.length > 10 ? id.slice(0, 4) + '…' + id.slice(-4) : id}`;
    cls = 'badge ok'; tip = `Signed in as ${s.team?.name || '?'} (${id})`;
  }
  b.className = cls; b.textContent = text; b.title = tip;
  document.body.classList.toggle('can-edit', loggedIn());
  banner.replaceChildren();
  banner.hidden = !(s && !s.logged_in);
  if (!banner.hidden) banner.append(el('span', null, el('strong', null, 'Read-only — ' + (s.reason || 'not signed in') + '. '),
    'Sign in from the startup menu: set your team, then '), el('button', { class: 'btn small', onclick: refreshSession }, 'check again'));
}

/* ------------------------------------------------------------------ toast / sheet / confirm */
function toast(msg, kind = 'info') {
  const t = el('div', { class: `toast ${kind === 'error' ? 'err' : kind}`, role: kind === 'error' ? 'alert' : 'status' }, String(msg));
  $('#toasts').appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, kind === 'error' ? 6000 : 3200);
}
const sheets = [];
// Modal on desktop, full-screen sheet on mobile. `onClose` runs however it closes (button, backdrop, Esc, close()).
// `beforeClose` (may be async) is asked before a USER close (×, ←, backdrop, Esc); a falsy answer keeps it open.
function openSheet(title, contentEl, { wide = false, onClose, beforeClose } = {}) {
  let closed = false;
  const userClose = async () => {
    if (beforeClose) { let ok = true; try { ok = await beforeClose(); } catch (e) { console.error(e); } if (!ok) return; }
    close();
  };
  const close = () => {
    if (closed) return; closed = true;
    back.remove(); sheets.splice(sheets.indexOf(handle), 1);
    if (!sheets.length) document.body.classList.remove('sheet-open');
    try { onClose?.(); } catch (e) { console.error(e); }
  };
  const back = el('div', { class: 'sheet-backdrop', onclick: (ev) => { if (ev.target === back) userClose(); } },
    el('div', { class: 'sheet' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('div', { class: 'sheet-head' }, el('button', { class: 'icon-btn sheet-back', 'aria-label': 'Close', onclick: userClose }, '←'),
        el('h3', null, title), el('button', { class: 'icon-btn sheet-x', 'aria-label': 'Close', onclick: userClose }, '×')),
      el('div', { class: 'sheet-body' }, contentEl)));
  const handle = { close, userClose, el: back };
  sheets.push(handle);
  document.body.appendChild(back); document.body.classList.add('sheet-open');
  return { close, el: back };
}
function confirmDialog(title, body) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); s.close(); };
    const content = el('div', { class: 'confirm' }, typeof body === 'string' ? el('p', null, body) : body,
      el('div', { class: 'sheet-actions' }, el('button', { class: 'btn', onclick: () => finish(false) }, 'Cancel'),
        el('button', { class: 'btn primary', onclick: () => finish(true) }, 'OK')));
    // closing by backdrop / × / Esc counts as Cancel
    const s = openSheet(title, content, { onClose: () => finish(false) });
    s.el.querySelector('.btn.primary').focus();
  });
}

/* ------------------------------------------------------------------ extension points for author.js */
function registerHeaderAction(a) {
  S.headerActions = S.headerActions.filter(x => x.id !== a.id).concat(a);
  // a.before = <id>: shown in front of that action (gen.js "Drafts" before author.js "New skill / effect / class")
  if (a.before) { const i = S.headerActions.findIndex(x => x.id === a.before); if (i >= 0) S.headerActions.splice(i, 0, S.headerActions.pop()); }
  renderHeaderActions();
}
function renderHeaderActions() {
  // Edit affordances only when signed in; `always: true` actions (e.g. "How to sign in") show on any node.
  const list = S.session ? S.headerActions.filter(a => loggedIn() || a.always) : [];
  $('#header-actions').replaceChildren(...list.map(a => el('button', { class: 'btn', title: a.title || null, onclick: () => { document.body.classList.remove('menu-open'); a.onClick(); } },
    a.icon ? el('span', { class: 'ico' }, a.icon) : null, a.label)));
  $('#menu-toggle').hidden = !list.length;
}
// Re-render an open entry so a late registration (after refreshSession signs in) shows in its toolbar.
const onRegisteredRoute = () => S.routes.some(r => (location.hash || '').startsWith(r.prefix));
const rerenderEntry = debounce(() => { if (currentEntryId() && !sheets.length && !onRegisteredRoute()) route(); }, 50);
function registerEntryAction(a) { S.entryActions = S.entryActions.filter(x => x.id !== a.id).concat(a); if (S.index) rerenderEntry(); }
function registerRoute(prefix, handler) {
  const p = prefix.startsWith('#') ? prefix : '#' + (prefix.startsWith('/') ? '' : '/') + prefix;
  S.routes = S.routes.filter(r => r.prefix !== p).concat({ prefix: p, handler });
}
function navigate(hash) {
  const h = hash.startsWith('#') ? hash : '#' + hash;
  if (location.hash === h) route(); else location.hash = h;
}

/* ------------------------------------------------------------------ JSON view helper */
function jsonWidth() {
  const w = ($('#detail')?.clientWidth || window.innerWidth) - 56;
  return Math.max(34, Math.min(120, Math.floor(w / 7.4)));
}
function jsonView(value, label) {
  let view;
  try { view = jsonfmt.renderJson(value, { width: jsonWidth() }); } catch (e) { view = FALLBACK_JSONFMT.renderJson(value); }
  return el('div', { class: 'code' }, label ? el('div', { class: 'code-label' }, label) : null, view);
}
const R_HELP = { json: jsonView };

/* ------------------------------------------------------------------ nav (collections) */
// Every fold folds; the fold state is kept per browser. Paper rules (with its Concept) and Game Models start open.
const NAV_KEY = 'rules.nav.open';
const NAV_OPEN_FIRST = new Set(['paper', 'c/concept', 'gm']);
let navOpen = {};
try { navOpen = JSON.parse(localStorage.getItem(NAV_KEY) || '{}') || {}; } catch { navOpen = {}; }
const isOpen = (k) => navOpen[k] ?? NAV_OPEN_FIRST.has(k);
function toggleFold(k) {
  navOpen[k] = !isOpen(k);
  try { localStorage.setItem(NAV_KEY, JSON.stringify(navOpen)); } catch { /* private mode */ }
  renderNav();
}
function sectionOf(c) {
  const p = String(c.purpose || 'other');
  if (/^chaosD6-GameModels/i.test(p)) return ['gm', 'Game Models'];
  const g = p.split(/[;(]/)[0].trim() || 'other';
  if (/^paper rules$/i.test(g)) return ['paper', 'Paper rules'];
  return [g.toLowerCase().replace(/[^a-z0-9]+/g, '_'), g[0].toUpperCase() + g.slice(1)];
}
const openRulesBadge = () => el('span', { class: 'badge-open', title: 'Open rules: definitions a team can change — generate or propose a new version, test it, publish it, then the teams vote' }, 'open_rules');
// A fold row: ▸/▾ + (a link or a plain label) + count. `k` = its fold key.
function foldRow(k, label, { href, count, active, badge, depth = 0, cls = '' } = {}) {
  const open = isOpen(k);
  const caret = el('button', { class: 'nav-caret', 'aria-expanded': String(open), 'aria-label': (open ? 'Collapse ' : 'Expand ') + label,
    onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); toggleFold(k); } }, open ? '▾' : '▸');
  const body = [el('span', { class: 'nav-name' }, label), badge || null, count !== undefined ? el('span', { class: 'nav-count' }, count ?? '') : null];
  return el('div', { class: `nav-row d${depth} ${cls}` + (active ? ' active' : '') }, caret,
    href ? el('a', { class: 'nav-item', href }, ...body) : el('span', { class: 'nav-item nav-label', onclick: () => toggleFold(k) }, ...body));
}
function navLeaf(c, depth, active) {
  const json = S.loaded.get(c.file);
  const n = json ? (json.entries || []).length : c.entries;
  return el('a', { class: `nav-item d${depth}` + (c.id === active ? ' active' : ''), href: '#/' + routeId(c), title: c.purpose || '' },
    el('span', { class: 'nav-name' }, labelOf(c)), OPEN_RULES.has(c.id) ? openRulesBadge() : null,
    el('span', { class: 'nav-count' + (json ? ' loaded' : '') }, n ?? ''));
}
const entryLeaf = (cid, e, depth, activeId) => el('a', { class: `nav-item nav-entry d${depth}` + (e.id === activeId ? ' active' : ''), href: `#/${cid}/${encodeURIComponent(e.id)}`, title: e.id },
  el('span', { class: 'nav-name' }, e.name || e.id));
// The GameModels collections a fold needs, loaded when it opens; null (+ a "Loading…" row) until they are.
function gmLoaded(ids, depth, out) {
  const missing = ids.map(collOf).filter(c => c && !S.loaded.has(c.file));
  if (!missing.length) return (id) => S.loaded.get(collOf(id)?.file)?.entries || [];
  missing.forEach(c => getCollection(c.file).catch(() => {}));
  out.push(el('div', { class: `nav-note d${depth}` }, 'Loading…'));
  return null;
}
const raceOfEntry = (e) => activeVersion(e)?.data?.race || '';
const byName = (a, b) => (a.name || a.id).localeCompare(b.name || b.id);
// Game Models → Races → <race> → its villages.
function raceTree(depth, activeId) {
  const out = [], entries = gmLoaded(['gm_races', 'gm_villages'], depth, out);
  if (!entries) return out;
  for (const r of [...entries('gm_races')].sort(byName)) {
    const vils = entries('gm_villages').filter(e => raceOfEntry(e) === r.id);
    const k = 'gm/race/' + r.id;
    out.push(foldRow(k, r.name || r.id, { href: `#/gm_races/${encodeURIComponent(r.id)}`, count: vils.length, depth, active: r.id === activeId }));
    if (isOpen(k)) for (const v of vils) out.push(entryLeaf('gm_villages', v, depth + 1, activeId));
  }
  return out;
}
// Game Models → NPCs → <race> (folded) → each NPC of that race; the NPCs of no known race last, as Common.
function npcTree(depth, activeId) {
  const out = [], entries = gmLoaded(['gm_races', 'gm_npcs'], depth, out);
  if (!entries) return out;
  const races = [...entries('gm_races')].sort(byName);
  const known = new Set(races.map(r => r.id));
  const groups = races.map(r => [r.id, r.name || r.id, entries('gm_npcs').filter(e => raceOfEntry(e) === r.id)])
    .concat([['common', 'Common', entries('gm_npcs').filter(e => !known.has(raceOfEntry(e)))]]);
  for (const [id, label, npcs] of groups) {
    if (!npcs.length) continue;
    const k = 'gm/npcs/' + id;
    out.push(foldRow(k, label, { count: npcs.length, depth }));
    if (isOpen(k)) for (const n of [...npcs].sort(byName)) out.push(entryLeaf('gm_npcs', n, depth + 1, activeId));
  }
  return out;
}
// The collection tree both menus show (the ☰ nav and the Collections list): sections → collections → nested collections.
// Paper rules (user 2026-11-25): Concept holds Rules, Battle System and Stats; Stats holds Elements; the Core battle system
// (battle_system.json) is the landing page of Battle System (actions.json), so it is no item of its own.
// Battle System (actions) stays a top item of Paper rules (user 2026-12-07: "I see no Battle System in the left menu"
// once Concept moved to Additional); Concept keeps Rules and Stats.
const NEST = { concept: ['rules', 'stats'], stats: ['elements'] };
const LANDING = { actions: 'battle_system' };   // collection → the collection whose first entry is its landing page
const LANDED = Object.fromEntries(Object.entries(LANDING).map(([a, b]) => [b, a]));
const TREES = { gm_races: ['gm/races', raceTree], gm_npcs: ['gm/npcs', npcTree] };   // entry trees, nav only
function buildTree() {
  const sections = new Map();   // key → { key, label, cs }
  for (const c of S.index.collections || []) {
    if (LANDED[c.id] && collOf(LANDED[c.id])) continue;
    const [k, label] = sectionOf(c);
    if (!sections.has(k)) sections.set(k, { key: k, label, cs: [] });
    sections.get(k).cs.push(c);
  }
  const out = [];
  for (const s of sections.values()) {
    const have = new Map(s.cs.map(c => [c.id, c]));
    const nested = new Set(Object.entries(NEST).filter(([p]) => have.has(p)).flatMap(([, ks]) => ks));
    const node = (c) => ({ c, key: TREES[c.id]?.[0] || 'c/' + c.id, tree: TREES[c.id]?.[1] || null,
      kids: (NEST[c.id] || []).map(id => have.get(id)).filter(Boolean).map(node) });
    const nodes = s.cs.filter(c => !nested.has(c.id) && !(s.key === 'paper' && ADDITIONAL.has(c.id))).map(node);
    const extra = s.key === 'paper' ? s.cs.filter(c => ADDITIONAL.has(c.id)) : [];
    if (extra.length) nodes.push({ key: 'paper/extra', label: 'Additional', kids: extra.map(node) });
    out.push({ key: s.key, label: s.label, count: s.cs.length, kids: nodes });
  }
  return out;
}
// Fold keys from the root down to collection `id` (to open them when it is opened elsewhere).
function foldsTo(tree, id) {
  const walk = (ns, path) => {
    for (const n of ns) {
      if (n.c?.id === id) return path;
      const p = walk(n.kids || [], [...path, n.key]);
      if (p) return p;
    }
    return null;
  };
  return walk(tree, []) || [];
}
const countOf = (c) => { const j = S.loaded.get(c.file); return j ? (j.entries || []).length : c.entries; };
function navNode(n, depth, active, activeId, items) {
  if (!n.c) {   // a plain fold (Additional)
    items.push(foldRow(n.key, n.label, { count: n.kids.length, depth, href: sectionHref(n.key), active: S.section === n.key }));
    if (isOpen(n.key)) for (const k of n.kids) navNode(k, depth + 1, active, activeId, items);
    return;
  }
  if (!n.kids.length && !n.tree) { items.push(navLeaf(n.c, depth, active)); return; }
  items.push(foldRow(n.key, labelOf(n.c), { href: '#/' + routeId(n.c), count: countOf(n.c), depth, active: active === n.c.id, badge: OPEN_RULES.has(n.c.id) ? openRulesBadge() : null }));
  if (!isOpen(n.key)) return;
  for (const k of n.kids) navNode(k, depth + 1, active, activeId, items);
  if (n.tree) items.push(...n.tree(depth + 1, activeId));
}
let navActiveWas = null, navEntryWas = null;
function renderNav() {
  if (!S.index) return;
  const active = S.listFor;
  const activeId = currentEntryId();
  const tree = buildTree();
  // Opening a collection opens the folds it sits in (not remembered — only a click on ▸/▾ is).
  if (active && active !== navActiveWas) for (const k of foldsTo(tree, active)) if (!isOpen(k)) navOpen[k] = true;
  navActiveWas = active;
  // … and an open NPC / village opens its race's fold
  if (activeId && activeId !== navEntryWas && (active === 'gm_npcs' || active === 'gm_villages')) {
    const e = (S.loaded.get(collOf(active)?.file)?.entries || []).find(x => x.id === activeId);
    const raceList = S.loaded.get(collOf('gm_races')?.file)?.entries;
    if (!raceList && collOf('gm_races')) getCollection(collOf('gm_races').file).catch(() => {});   // renders again once loaded
    else if (e) {
      const known = (raceList || []).some(r => r.id === raceOfEntry(e));
      const [top, k] = active === 'gm_npcs' ? ['gm/npcs', 'gm/npcs/' + (known ? raceOfEntry(e) : 'common')] : ['gm/races', 'gm/race/' + raceOfEntry(e)];
      if (!isOpen(top)) navOpen[top] = true;
      if (!isOpen(k)) navOpen[k] = true;
      navEntryWas = activeId;
    }
  }
  const items = [];
  for (const s of tree) {
    items.push(foldRow(s.key, s.label, { cls: 'nav-section', count: s.count, href: sectionHref(s.key), active: S.section === s.key }));
    if (isOpen(s.key)) for (const n of s.kids) navNode(n, 1, active, activeId, items);
  }
  $('#nav-list').replaceChildren(...items);
  if (S.onHome) paintHomeList();
}
const closeDrawer = () => document.body.classList.remove('nav-open', 'menu-open');

/* ------------------------------------------------------------------ list */
const hay = new WeakMap();
function haystack(e) {
  if (!hay.has(e)) hay.set(e, `${e.id || ''} ${e.name || ''} ${(e.tags || []).join(' ')}`.toLowerCase());
  return hay.get(e);
}
const matches = (e, q) => !q || q.toLowerCase().split(/\s+/).filter(Boolean).every(t => haystack(e).includes(t));
function listItem(cid, e, showColl) {
  const v = activeVersion(e);
  const nv = (e.versions || []).length;
  const d = v?.data || {};
  const sub = d.kind || (e.tags || []).slice(0, 3).join(' · ');
  return el('a', { class: 'item', href: `#/${routeId(collOf(cid)) || cid}/${encodeURIComponent(e.id)}`, dataset: { id: e.id } },
    el('div', { class: 'item-top' }, el('span', { class: 'item-name' }, e.name || e.id),
      v ? statusPill(v.status) : null, nv > 1 ? el('span', { class: 'vcount', title: nv + ' versions' }, nv + 'v') : null),
    el('div', { class: 'item-sub' }, showColl ? el('span', { class: 'item-coll' }, collOf(cid) ? labelOf(collOf(cid)) : prettyId(cid)) : null, el('span', { class: 'mono' }, e.id), sub ? el('span', { class: 'muted' }, sub) : null));
}
// Chunked list: 50 items, more as the sentinel scrolls into view (creatures and terrain are large).
// `focus` = the index of the open entry: the first chunk reaches it, so it can be marked (a link from another page).
function chunkedList(rows, build, focus = -1) {
  const box = el('div', { class: 'items' });
  let shown = 0;
  const more = el('button', { class: 'btn more' }, 'Show more');
  const step = () => {
    const next = rows.slice(shown, Math.max(shown + S.listLimit, focus + 1));
    box.append(...next.map(build)); shown += next.length;
    more.hidden = shown >= rows.length;
    more.textContent = `Show more (${rows.length - shown} left)`;
  };
  more.onclick = step;
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((xs) => { if (xs.some(x => x.isIntersecting) && shown < rows.length) step(); }, { rootMargin: '300px' }) : null;
  step();
  io?.observe(more);
  return el('div', null, box, more);
}
// The open entry marked in the list (user 2026-12-07: a link followed from the page selects its item too) and scrolled
// into view when the list is shown beside the page.
function markActiveItem(id) {
  let on = null;
  for (const a of document.querySelectorAll('#list .item:not(.pinned)')) { const is = !!id && a.dataset.id === id; a.classList.toggle('active', is); if (is) on = a; }
  if (on && on.offsetParent) {
    const box = $('#list'), r = on.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top + 90 || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3;
  }
}
async function renderList(coll) {
  const list = $('#list');
  S.rendered = true;
  if (S.listFor === coll.id && !S.global) return;
  S.listFor = coll.id; renderNav();
  list.replaceChildren(el('div', { class: 'pane-loading' }, 'Loading ' + coll.file + '…'));
  let json;
  try { json = await getCollection(coll.file); }
  catch (e) { list.replaceChildren(el('div', { class: 'empty err' }, String(e.message || e))); S.listFor = null; return; }
  const landing = LANDING[coll.id] ? collOf(LANDING[coll.id]) : null;   // Battle System: its Core battle system page first
  const pinned = landing ? ((await getCollection(landing.file).catch(() => null))?.entries || []).map(e => listItem(landing.id, e)) : [];
  pinned.forEach(a => { a.classList.add('pinned'); a.setAttribute('href', '#/' + routeId(landing)); a.title = 'The landing page of ' + labelOf(coll); });   // → the flow page
  if (S.listFor !== coll.id || S.global) return;
  const entries = json.entries || [];
  const body = el('div', { class: 'list-body' });
  const filter = el('input', { type: 'search', class: 'filter', placeholder: `Filter ${entries.length} entries by id, name, tag…`, value: S.filters[coll.id] || '', 'aria-label': 'Filter entries' });
  const paint = () => {
    const q = filter.value.trim(); S.filters[coll.id] = q;
    const rows = entries.filter(e => matches(e, q));
    const at = currentEntryId();
    body.replaceChildren(rows.length ? chunkedList(rows, e => listItem(coll.id, e), rows.findIndex(e => e.id === at)) : el('div', { class: 'empty' }, 'No entry matches.'));
    markActiveItem(at);
  };
  filter.addEventListener('input', debounce(paint, 120));
  list.replaceChildren(el('div', { class: 'list-head' }, crumbsOf({ cid: coll.id }),
    el('div', { class: 'list-title' }, el('h2', null, el('a', { href: '#/' + routeId(coll), title: 'The ' + labelOf(coll) + ' page' }, labelOf(coll))), el('span', { class: 'muted' }, `${entries.length} entries`),
      OPEN_RULES.has(coll.id) ? openRulesBadge() : null),
    filter), ...(pinned.length ? [el('div', { class: 'items pinned-items' }, pinned)] : []), body);   // replaceChildren(null) would print "null"
  paint();
}
function currentEntryId() { return decodeURIComponent((location.hash.replace(/^#\/?/, '').split('/')[1]) || ''); }

/* ------------------------------------------------------------------ global search */
function renderSearch() {
  const q = S.global;
  const list = $('#list');
  S.listFor = null; renderNav();
  const notLoaded = (S.index.collections || []).filter(c => !S.loaded.has(c.file));
  const rows = [];
  for (const c of S.index.collections || []) {
    const json = S.loaded.get(c.file);
    for (const e of json?.entries || []) if (matches(e, q)) rows.push([c.id, e]);
  }
  list.replaceChildren(el('div', { class: 'list-head' },
    el('div', { class: 'list-title' }, el('h2', null, 'Search'), el('span', { class: 'muted' }, `${rows.length} match${rows.length === 1 ? '' : 'es'} for “${q}”`)),
    notLoaded.length ? el('div', { class: 'search-note' }, el('span', { class: 'muted' }, `${S.loaded.size} of ${(S.index.collections || []).length} collections loaded.`),
      el('button', { class: 'btn small', onclick: loadAllForSearch }, `Load all for search (${notLoaded.length})`)) : null),
  rows.length ? chunkedList(rows, ([cid, e]) => listItem(cid, e, true)) : el('div', { class: 'empty' }, 'Nothing found in the loaded collections.'));
  markActiveItem(currentEntryId());
}
async function loadAllForSearch(ev) {
  if (ev?.currentTarget) { ev.currentTarget.disabled = true; ev.currentTarget.textContent = 'Loading…'; }
  const res = await Promise.allSettled((S.index.collections || []).map(c => getCollection(c.file)));
  const bad = res.filter(r => r.status === 'rejected').length;
  if (bad) toast(`${bad} collection(s) could not be loaded`, 'error');
  if (S.global) renderSearch();
}

/* ------------------------------------------------------------------ detail */
const detail = () => $('#detail');
function setDetail(...nodes) { detail().replaceChildren(...nodes); detail().scrollTop = 0; }
// One level up (user 2026-12-07 "Back should return me one category up"): entry → its collection → the collection or fold
// it sits in → its section → the rulebook. Only the header's "← Back to chaosD6" leaves for the game.
// `at` = { cid } for an entry or a collection page ({ cid, entry: true } for an entry), { key } for a menu section page.
function trailOf(at) {
  const tree = buildTree();
  const walk = (ns, path, cid) => {
    for (const n of ns) {
      const p = [...path, n];
      if (at.key ? (!n.c && n.key === at.key) : n.c?.id === cid) return p;
      const f = walk(n.kids || [], p, cid);
      if (f) return f;
    }
    return null;
  };
  // battle_system is no menu item: its entry and its landing page sit in Battle System (actions)
  const path = walk(tree, [], at.cid) || (LANDED[at.cid] ? walk(tree, [], LANDED[at.cid]) : null) || [];
  const crumb = (n) => ({ label: n.c ? labelOf(n.c) : n.label, href: n.c ? '#/' + routeId(n.c) : sectionHref(n.key) });
  const crumbs = [{ label: 'Rules', href: '#/' }, ...path.map(crumb)];
  // an entry's way up is its own collection; a page's is the step above it
  if (!at.entry) crumbs.pop();
  return crumbs;
}
function goUp(to) {
  // history.back() only when the page above is where we came from (keeps the list's scroll); else go there.
  if (S.prevHash && S.prevHash === to.href) history.back();
  else location.hash = to.href;
}
function backButton(cid, at) {
  const trail = trailOf(at || (cid ? { cid, entry: true } : { cid: null }));
  const up = trail[trail.length - 1] || { label: 'Rules', href: '#/' };
  return el('button', { class: 'btn small back', title: 'Up to ' + up.label, 'aria-label': 'Up to ' + up.label, onclick: () => goUp(up) }, '← ' + up.label);
}
// "Rules › Paper rules › Effects" above a page's title, every step a link.
function crumbsOf(at) {
  const trail = trailOf(at);
  return el('nav', { class: 'crumbs', 'aria-label': 'Where this page sits' },
    trail.flatMap((c, i) => [i ? el('span', { class: 'crumb-sep' }, '›') : null, el('a', { href: c.href }, c.label)]));
}
// The head of a summary / landing page: the way up + where it sits (the page's own hero carries its title).
function pageHead(at) {
  return el('div', { class: 'detail-head page-head' }, backButton(null, at), crumbsOf(at));
}

// A collection's purpose without its section's name ("paper rules; since …" → "since …"); the section heads say it.
const purposeOf = (c) => String(c.purpose || '').replace(/^(paper rules|chaosD6-GameModels)\s*[;:]?\s*/i, '').trim();
// The Collections list = the nav's tree (same folds, same fold state), each collection as a card with its purpose.
function paintHomeList() {
  const box = $('#list .home-tree');
  if (!box) { S.onHome = false; return; }
  const rows = [];
  const caret = (k, label) => el('button', { class: 'nav-caret', 'aria-expanded': String(isOpen(k)), 'aria-label': (isOpen(k) ? 'Collapse ' : 'Expand ') + label,
    onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); toggleFold(k); } }, isOpen(k) ? '▾' : '▸');
  const card = (n, depth) => {
    const c = n.c, folds = n.kids.length > 0;
    rows.push(el('div', { class: `home-row d${depth}` }, folds ? caret(n.key, labelOf(c)) : el('span', { class: 'nav-caret-gap' }),
      el('a', { class: 'item', href: '#/' + routeId(c) },
        el('div', { class: 'item-top' }, el('span', { class: 'item-name' }, labelOf(c)), OPEN_RULES.has(c.id) ? openRulesBadge() : null, el('span', { class: 'vcount' }, String(countOf(c) ?? ''))),
        purposeOf(c) ? el('div', { class: 'item-sub' }, el('span', { class: 'muted clamp' }, purposeOf(c))) : null)));
    if (folds && isOpen(n.key)) for (const k of n.kids) walk(k, depth + 1);
  };
  const walk = (n, depth) => {
    if (n.c) return card(n, depth);
    rows.push(el('div', { class: `home-fold d${depth}`, onclick: () => toggleFold(n.key) }, caret(n.key, n.label), el('span', { class: 'home-fold-name' }, n.label), el('span', { class: 'vcount' }, String(n.count ?? n.kids.length))));
    if (isOpen(n.key)) for (const k of n.kids) walk(k, depth + 1);
  };
  for (const s of buildTree()) walk(s, 0);
  box.replaceChildren(...rows);
}
function renderHome() {
  S.rendered = true;
  document.body.classList.remove('has-detail');
  S.listFor = null;
  const cs = buildTree().reduce((n, s) => n + s.count, 0);
  $('#list').replaceChildren(el('div', { class: 'list-head' }, el('div', { class: 'list-title' }, el('h2', null, 'Collections'), el('span', { class: 'muted' }, cs + ' collections'))),
    el('div', { class: 'items home-tree' }));
  S.onHome = true;
  renderNav();   // paints the tree too
  const s = S.session;
  setDetail(homeOverview(), el('div', { class: 'welcome card' },
    el('h2', null, S.index.name || 'Dimensions — living rulebook'),
    el('p', null, 'Browse the data layer of Dimensions: rules, effects, skills, classes, creatures, terrain and the P2P contract. ' +
      'Pick a collection; every entry shows its card, its JsonLogic, its version history and — for skills, effects and classes — the definition file.'),
    el('p', { class: 'muted' }, !s ? 'This copy is read-only. Changes are proposed from a node: open the editor from the game’s startup menu.'
      : s.logged_in ? `Signed in as ${s.team?.name}. Use “Propose a change” on an entry, or the header buttons to author a new definition.`
        : 'This node is not signed in, so the editor is read-only. Set your team in the startup menu.'),
    (S.index.notes || []).length ? el('details', { class: 'notes' }, el('summary', null, 'About the data layer'), el('ul', null, S.index.notes.map(n => el('li', null, n)))) : null),
  summaryPage({ title: 'The rulebook', kicker: 'Overview', json: null, kids: kidsOf({ kids: buildTree() }), href: hrefOf, collLabelOfId }));
}

// The start page's overview (landing.js overviewLanding): drawn at once from the index, then again once the small
// collections it shows chips of (and the matrix for its cycle) are loaded — if the start page is still open.
const OVERVIEW_LOAD = ['battle_system', 'actions', 'rules', 'stats', 'elements', 'classes', 'effects', 'skills', 'game_modes', 'gm_races', 'gm_villages', 'governance', 'sync_protocol', 'hashgraph_events', 'contradictions', 'characters'];
function homeOverview() {
  const holder = el('div', { class: 'ov-holder' });
  const paint = () => {
    const ents = (id) => S.loaded.get(collOf(id)?.file)?.entries || [];
    const core = ents('battle_system')[0], d = core ? activeVersion(core)?.data : null;
    const codes = new Set(['A', 'B', 'M', 'P', 'EP', 'EM']);
    const edges = (d?.resolution_matrix?.edges || []).filter(e => codes.has(e.actor) && codes.has(e.defender) && Number(e.bonus_damage_to_actor) > 0)
      .map(e => ({ actor: e.actor, defender: e.defender, bonus: Number(e.bonus_damage_to_actor) }));
    const actByCode = new Map(ents('actions').map(a => [activeVersion(a)?.data?.code, a.id]));
    holder.replaceChildren(overviewLanding({
      info: (id) => { const c = collOf(id); return c ? { label: labelOf(c), href: '#/' + routeId(c), count: countOf(c), purpose: purposeOf(c) } : null; },
      entries: ents, href: hrefOf, edges, hrefOfCode: (code) => (actByCode.has(code) ? hrefOf(actByCode.get(code), 'actions') : null) }));
  };
  paint();
  const need = OVERVIEW_LOAD.map(collOf).filter(c => c && !S.loaded.has(c.file));
  if (need.length) Promise.allSettled(need.map(c => getCollection(c.file))).then(() => { if (holder.isConnected) paint(); });
  return holder;
}

// Summary pages (user 2026-12-07: "a beautiful summary page for any page that contains subitems"): a collection, a
// collection with nested ones (Concept, Stats) and a menu section (#/s/<fold key>) — landing.js summaryPage.
const sectionHref = (key) => '#/s/' + encodeURIComponent(key);
function findNode(pred) {
  const walk = (ns) => { for (const n of ns) { if (pred(n)) return n; const f = walk(n.kids || []); if (f) return f; } return null; };
  return walk(buildTree());
}
// The pages inside a tree node, as summaryPage boxes (a nested collection also lists its own kids as chips).
function kidsOf(n) {
  // entries = the entries of every collection below (a fold's count is its number of collections)
  const kid = (k) => {
    const kids = (k.kids || []).map(kid), below = kids.reduce((n, x) => n + (x.entries || 0), 0);
    return k.c ? { label: labelOf(k.c), href: '#/' + routeId(k.c), count: countOf(k.c), entries: (Number(countOf(k.c)) || 0) + below, purpose: purposeOf(k.c), open: OPEN_RULES.has(k.c.id), kids }
      : { label: k.label, href: sectionHref(k.key), count: k.count ?? kids.length, entries: below, kids };
  };
  return (n?.kids || []).map(kid);
}
async function renderCollectionOverview(coll) {
  document.body.classList.remove('has-detail');
  setDetail(el('div', { class: 'pane-loading' }, 'Loading…'));
  let json;
  try { json = await getCollection(coll.file); } catch (e) { setDetail(el('div', { class: 'empty err' }, String(e.message || e))); return; }
  const top = Object.fromEntries(Object.entries(json).filter(([k]) => !['entries', 'collection', 'notes'].includes(k)));
  const node = findNode(n => n.c?.id === coll.id);
  const [, section] = sectionOf(coll);
  const footer = el('div', { class: 'card overview lp-footer' },
    pillRow(null, el('span', { class: 'mono muted' }, coll.file), coll.writes ? pillTag('writes: ' + coll.writes) : null, coll.definitions ? pillTag('definitions: ' + coll.definitions) : null, coll.catalog ? pillTag('GameModels: monsters/<id>.json (' + coll.catalog + ')') : null),
    typeof json.notes === 'string' ? [el('h4', { class: 'section-h' }, 'Notes'), prose(json.notes)] : null,
    Object.keys(top).length ? el('details', { class: 'lp-more' }, el('summary', null, 'The file’s own fields'), moreFields(top, new Set(), R_HELP)) : null,
    el('div', { class: 'toolbar' }, el('button', { class: 'btn', onclick: () => download(coll.file, S.texts.get(coll.file) ?? json) }, '⤓ Download JSON')));
  setDetail(pageHead({ cid: coll.id }), summaryPage({ title: labelOf(coll), kicker: section, purpose: purposeOf(coll) || null, json, cid: coll.id, kids: kidsOf(node),
    href: hrefOf, collLabelOfId, badge: OPEN_RULES.has(coll.id) ? openRulesBadge() : null, footer }));
}
function renderSection(key) {
  const n = findNode(x => x.key === key && !x.c);
  if (!n) { setDetail(el('div', { class: 'empty err' }, `Unknown menu section “${key}”.`)); return; }
  if (!isOpen(key)) { navOpen[key] = true; }
  S.section = key; S.listFor = null;
  if (!S.rendered || !S.onHome) renderHome();
  document.body.classList.add('has-detail');
  const parent = findNode(x => (x.kids || []).includes(n));
  setDetail(pageHead({ key }),
    summaryPage({ title: n.label, kicker: parent?.label || 'Rules', json: null, kids: kidsOf(n), href: hrefOf, collLabelOfId }));
  renderNav();
  document.title = n.label + ' — Dimensions rules';
}
// Battle System opens on its landing page: the Core battle system as a flow (landing.js battleLanding).
async function renderBattleLanding(coll, landing, seq, withBack = false) {
  document.body.classList.add('has-detail');
  setDetail(el('div', { class: 'pane-loading' }, 'Loading…'));
  const [core, acts, rules, named] = await Promise.all([landing, coll, collOf('rules'), collOf('logic_rules')]
    .map(c => (c ? getCollection(c.file).catch(() => null) : null)));
  if (seq !== S.seq) return;
  const entry = core?.entries?.[0];
  if (!entry) { await renderCollectionOverview(coll); return; }
  setDetail(pageHead({ cid: coll.id }), battleLanding({ core: entry, actions: acts?.entries || [], rules: rules?.entries || [], named: named?.entries || [],
    href: hrefOf, coreHref: `#/${routeId(landing)}/${encodeURIComponent(entry.id)}` }));
}

const TABS = [['card', 'Card'], ['logic', 'Logic'], ['versions', 'Versions'], ['definition', 'Definition']];
async function renderEntry(coll, eid, tab, seq) {
  document.body.classList.add('has-detail');
  let json;
  try { json = await getCollection(coll.file); } catch (e) { setDetail(el('div', { class: 'empty err' }, String(e.message || e))); return; }
  if (seq !== S.seq) return;
  const entry = (json.entries || []).find(e => e.id === eid);
  if (!entry) { setDetail(el('div', { class: 'detail-head' }, backButton(coll.id)), el('div', { class: 'empty err' }, `No entry “${eid}” in ${coll.file}.`)); return; }
  markActiveItem(eid);
  const versioned = Array.isArray(entry.versions);
  const v = versioned ? activeVersion(entry) : null;
  const kind = kindOfCollection(coll.id);
  let hasDef = isDefinitions(coll.id);
  if (!hasDef && kind) hasDef = ((await getDefsIndex())[kind] || []).includes(eid);
  if (seq !== S.seq) return;
  const logic = versioned ? v?.logic : entry.logic;
  const avail = { card: true, logic: logic !== undefined && logic !== null, versions: versioned, definition: hasDef };
  if (!avail[tab]) tab = 'card';
  const base = `#/${routeId(coll)}/${encodeURIComponent(eid)}`;
  const tabs = el('nav', { class: 'tabs', role: 'tablist' }, TABS.filter(([k]) => avail[k]).map(([k, label]) =>
    el('a', { class: 'tab' + (k === tab ? ' active' : ''), role: 'tab', 'aria-selected': String(k === tab), href: k === 'card' ? base : `${base}/${k}`,
      onclick: (ev) => { ev.preventDefault(); location.replace(ev.currentTarget.href); } },
    label, k === 'versions' && entry.versions.length > 1 ? el('span', { class: 'tab-n' }, entry.versions.length) : null)));
  const actions = loggedIn() ? S.entryActions.filter(a => { try { return a.when ? a.when(coll.id, entry) : true; } catch { return false; } }) : [];
  const toolbar = el('div', { class: 'toolbar' },
    actions.map(a => el('button', { class: 'btn primary', onclick: () => a.onClick(coll.id, entry) }, a.label)),
    el('button', { class: 'btn', onclick: () => download(`${eid}.json`, entry), title: 'Download this entry as JSON' }, '⤓ Download JSON'));
  const head = el('div', { class: 'detail-head' }, backButton(coll.id),
    el('div', { class: 'detail-title' }, crumbsOf({ cid: coll.id, entry: true }), el('h2', null, entry.name || entry.id),
      el('div', { class: 'detail-meta' }, el('span', { class: 'mono muted' }, entry.id),
        v ? statusPill(v.status) : null, v?.version ? el('span', { class: 'pill tag mono' }, 'v' + v.version) : null,
        (entry.tags || []).map(t => pillTag(t)))));
  const body = el('div', { class: 'tab-body' }, el('div', { class: 'pane-loading' }, '…'));
  setDetail(head, el('div', { class: 'detail-bar' }, tabs, toolbar), body);
  try {
    const content = tab === 'logic' ? logicTab(logic)
      : tab === 'versions' ? versionsTab(entry, v)
        : tab === 'definition' ? await definitionTab(kind || KIND_OF[coll.id], eid)
          : cardTab(coll, entry, v);
    if (seq === S.seq) body.replaceChildren(content);
  } catch (e) { body.replaceChildren(el('div', { class: 'empty err' }, String(e.message || e))); }
}

function cardTab(coll, entry, v) {
  const used = new Set();
  const r = { ...R_HELP, use: (...ks) => ks.forEach(k => used.add(k)) };
  if (!v) {   // a named rule of logic_rules.json (not versioned)
    ['id', 'name', 'tags', 'description', 'params', 'examples', 'logic'].forEach(k => used.add(k));
    return el('div', { class: 'card' }, namedRuleBody(entry, r), moreFields(entry, used, r),
      entry.logic !== undefined ? el('p', { class: 'muted small' }, 'The rule itself is on the ', el('a', { href: `#/${routeId(coll)}/${encodeURIComponent(entry.id)}/logic` }, 'Logic'), ' tab.') : null);
  }
  const d = v.data || {};
  const fn = RENDERERS[coll.id] || genericBody;
  const nodes = fn(d, r, entry);
  const extras = Object.keys(entry).filter(k => !['id', 'name', 'tags', 'versions'].includes(k) && !k.startsWith('_'));
  const meta = el('dl', { class: 'meta-grid' },
    [['version', v.version], ['status', statusPill(v.status)], ['weight', weightBar(v)], ['origin', v.origin], ['parent', v.parent_version || '(root)'],
      ['created', v.created_at], ['author', v.author_peer_id], ['votes', (v.vote_log || []).length ? `${v.vote_log.length} vote(s)` : null]]
      .filter(([, x]) => x !== undefined && x !== null && x !== '')
      .map(([k, x]) => [el('dt', null, k), el('dd', null, x)]),
    v.notes ? [el('dt', null, 'notes'), el('dd', null, prose(v.notes))] : null,
    (v.rebalance_links || []).length ? [el('dt', null, 'links'), el('dd', null, pillRow(null, ...v.rebalance_links.map(pillLink)))] : null);
  return el('div', { class: 'card-stack' },
    el('div', { class: 'card body-card' }, nodes, moreFields(d, used, r)),
    el('div', { class: 'card meta-card' }, el('h4', { class: 'section-h' }, 'Version'), meta),
    extras.map(k => lazyDetails(prettyId(k), () => jsonView(entry[k]))));
}
function lazyDetails(title, build) {
  const det = el('details', { class: 'card extra' }, el('summary', null, title));
  det.addEventListener('toggle', () => { if (det.open && det.children.length === 1) det.appendChild(build()); });
  return det;
}
function weightBar(v) {
  const w = Number(v.weight) || 0;
  return el('span', { class: `weight-bar ${v.status || ''}` }, el('span', { class: 'bar' }, el('span', { style: { width: Math.max(0, Math.min(1, w)) * 100 + '%' } })), el('span', { class: 'num' }, w.toFixed(2)));
}

const LOGIC_LISTS = [['prerequisites', 'when'], ['effects', 'value'], ['validation', 'assert']];
function logicTab(logic) {
  if (logic === null || typeof logic !== 'object' || Array.isArray(logic) || !('description' in logic || LOGIC_LISTS.some(([k]) => k in logic) || 'references' in logic))
    return el('div', { class: 'card logic' }, el('h4', { class: 'section-h' }, 'Rule'), jsonView(logic));
  const box = el('div', { class: 'card logic' });
  if (logic.description) box.append(prose(logic.description));
  for (const [sec, key] of LOGIC_LISTS) {
    const items = Array.isArray(logic[sec]) ? logic[sec] : [];
    if (!items.length) continue;
    box.append(el('h4', { class: 'section-h' }, `${sec} (${items.length})`));
    for (const it of items) {
      const rest = it && typeof it === 'object' ? Object.fromEntries(Object.entries(it).filter(([k]) => !['id', 'description', 'target', 'unit'].includes(k))) : it;
      const only = rest && typeof rest === 'object' && Object.keys(rest).length === 1 && key in rest;
      box.append(el('div', { class: 'logic-item' },
        el('div', { class: 'l-head' }, el('span', { class: 'l-id mono' }, it?.id || '(no id)'),
          it?.target ? pillTag('→ ' + it.target) : null, it?.unit ? pillTag(it.unit) : null),
        it?.description ? el('div', { class: 'l-desc' }, it.description) : null,
        jsonView(only ? rest[key] : rest, only ? key : null)));
    }
  }
  const refs = Array.isArray(logic.references) ? logic.references : [];
  if (refs.length) {
    const row = el('div', { class: 'pill-row' }, refs.map(ref => el('a', { class: 'pill ref mono', href: '#/logic_rules/' + encodeURIComponent(ref), dataset: { ref } }, ref)));
    box.append(el('h4', { class: 'section-h' }, `references (${refs.length})`), row);
    // Flag dangling ids once the vocabulary is loaded (fetched on demand, 150 kB).
    getCollection('logic_rules.json').then(lib => {
      const ids = new Set((lib.entries || []).map(e => e.id));
      for (const a of row.querySelectorAll('.ref')) if (!ids.has(a.dataset.ref)) { a.classList.add('dangling'); a.title = 'not defined in logic_rules.json'; }
    }).catch(() => {});
  }
  const other = Object.keys(logic).filter(k => !['description', 'references', ...LOGIC_LISTS.map(([k2]) => k2)].includes(k));
  for (const k of other) box.append(el('h4', { class: 'section-h' }, k), jsonView(logic[k]));
  if (!box.childElementCount) box.append(el('div', { class: 'empty' }, 'Empty logic block.'));
  return box;
}

function versionsTab(entry, active) {
  const vs = [...entry.versions].reverse();   // newest first (files append)
  const oneLine = (x) => {
    if (x === undefined) return '—';
    let s; try { s = jsonfmt.formatCompact(x, { width: 10000 }); } catch { s = JSON.stringify(x); }
    s = String(s).replace(/\s*\n\s*/g, ' ');
    return s.length > 220 ? s.slice(0, 220) + '…' : s;
  };
  return el('div', { class: 'versions' }, vs.map(v => {
    const parent = v.parent_version ? entry.versions.find(p => p.version === v.parent_version) : null;
    const rows = parent ? diffJson({ data: parent.data, logic: parent.logic }, { data: v.data, logic: v.logic }) : [];
    return el('div', { class: 'card version' + (v === active ? ' is-active' : '') },
      el('div', { class: 'version-head' }, el('span', { class: 'vlabel mono' }, 'v' + (v.version ?? '?')), statusPill(v.status),
        v === active ? el('span', { class: 'pill active-pill' }, 'active') : null, weightBar(v),
        el('span', { class: 'muted small' }, [v.origin, v.created_at].filter(Boolean).join(' · '))),
      v.notes ? prose(v.notes) : null,
      !v.parent_version ? el('div', { class: 'muted small' }, 'root version')
        : !parent ? el('div', { class: 'muted small' }, `parent v${v.parent_version} not in this file`)
          : !rows.length ? el('div', { class: 'muted small' }, `no change in data / logic vs v${parent.version}`)
            : el('details', { class: 'diff', open: entry.versions.length <= 4 }, el('summary', null, `${rows.length}${rows.length >= 200 ? '+' : ''} change(s) vs v${parent.version}`),
              el('div', { class: 'diff-rows' }, rows.map(d => el('div', { class: 'diff-row ' + d.kind },
                el('div', { class: 'diff-path mono' }, d.kind === 'added' ? '+ ' : d.kind === 'removed' ? '− ' : '~ ', d.path),
                d.kind !== 'added' ? el('div', { class: 'diff-before mono' }, oneLine(d.before)) : null,
                d.kind !== 'removed' ? el('div', { class: 'diff-after mono' }, oneLine(d.after)) : null)))));
  }));
}

async function definitionTab(kind, id) {
  const def = await getDefinition(kind, id);
  const view = jsonView(def);
  const fold = (folded) => () => { const pre = view.querySelector('.jf'); if (pre && jsonfmt.setFolded) jsonfmt.setFolded(pre, folded, 1); };
  return el('div', { class: 'card definition' },
    el('div', { class: 'toolbar' }, el('span', { class: 'mono muted' }, `defs/${kind}/${id}.json`), el('span', { class: 'grow' }),
      def.schema ? pillTag(def.schema) : null, def.version ? pillTag('v' + def.version) : null,
      jsonfmt.setFolded ? [el('button', { class: 'btn small', onclick: fold(true) }, 'Fold all'), el('button', { class: 'btn small', onclick: fold(false) }, 'Unfold all')] : null,
      el('button', { class: 'btn small', onclick: () => download(`${id}.json`, def) }, '⤓ Download')),
    view);
}

/* ------------------------------------------------------------------ routing */
async function findById(id) {
  const guess = ID_PREFIX.find(([re]) => re.test(id))?.[1];
  const order = [guess, 'logic_rules', ...(S.index.collections || []).map(c => c.id)].filter((x, i, a) => x && collOf(x) && a.indexOf(x) === i);
  for (const cid of order) {
    try {
      const json = await getCollection(collOf(cid).file);
      if ((json.entries || []).some(e => e.id === id)) { location.replace(`#/${routeId(collOf(cid))}/${encodeURIComponent(id)}`); return; }
    } catch { /* try the next one */ }
  }
  toast(`No entry “${id}” in any collection`, 'error');
  if (S.prevHash) history.back();
}
async function route() {
  const hash = location.hash || '#/';
  const seq = ++S.seq;
  closeDrawer();
  const reg = S.routes.filter(r => hash.startsWith(r.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0];
  if (reg) {
    // A handler may open a sheet itself (returns nothing) or return an element for the detail pane.
    if (!S.rendered) renderHome();
    try {
      const out = await reg.handler(decodeURIComponent(hash.slice(reg.prefix.length)));
      if (seq === S.seq && out instanceof Node) document.body.classList.add('has-detail'), setDetail(el('div', { class: 'detail-head' }, backButton(S.listFor), el('div', { class: 'detail-title' }, el('h2', null, out.dataset?.title || ''))), out);
    } catch (e) { toast(String(e?.error || e?.message || e), 'error'); }
    return;
  }
  const [cid, eid, tab] = hash.replace(/^#\/?/, '').split('/').map(x => { try { return decodeURIComponent(x); } catch { return x; } });
  if (cid === 'id' && eid) return findById(eid);
  S.section = null;
  if (cid === 's' && eid && !S.global) return renderSection(eid);   // a menu section's summary page
  if (S.global) renderSearch();
  if (!cid) { if (!S.global) renderHome(); else { document.body.classList.remove('has-detail'); setDetail(); } return; }
  const coll = collOf(cid);
  if (!coll) { setDetail(el('div', { class: 'empty err' }, `Unknown collection “${cid}”.`)); return; }
  if (cid !== routeId(coll)) { location.replace('#/' + [routeId(coll), eid, tab].filter(Boolean).map(encodeURIComponent).join('/')); return; }   // #/characters → #/default_characters
  const host = LANDED[coll.id] ? collOf(LANDED[coll.id]) : null;   // battle_system lives in Battle System (actions)
  if (host && !eid) {   // #/battle_system = the landing page itself (the list's pinned row opens it, on the phone too)
    if (!S.global) renderList(host);
    await renderBattleLanding(host, coll, seq, true);
    renderNav(); document.title = labelOf(host) + ' — Dimensions rules';
    return;
  }
  if (!S.global) renderList(host || coll);   // not awaited: the detail loads the same promise
  const landing = !eid && LANDING[coll.id] ? collOf(LANDING[coll.id]) : null;
  if (!eid) markActiveItem('');   // a collection page: no item is open
  if (eid) await renderEntry(coll, eid, tab || 'card', seq);
  else if (landing) {
    await renderBattleLanding(coll, landing, seq);   // its landing page (Core battle system as a flow)
    if (isMobile()) document.body.classList.remove('has-detail');   // the phone opens on the list; the page is pinned at its top
  } else await renderCollectionOverview(coll);
  renderNav();   // the menu marks the open entry too (race tree leaves)
  document.title = (eid ? `${eid} · ` : '') + labelOf(coll) + ' — Dimensions rules';
}

/* ------------------------------------------------------------------ ctx for author.js (EDITOR_SPEC.md) */
const ctx = {
  session: null, api, refreshSession, index: null, getCollection, getDefinition, isDefinitions, isCatalog, kindOfCollection, activeVersion,
  toast, openSheet, confirm: confirmDialog, registerHeaderAction, registerEntryAction, registerRoute, navigate, invalidate, jsonfmt, el,
};

/* ------------------------------------------------------------------ boot */
// "← Back" to the game (user 2026-11-25): the phone's menu opens the editor in place (no tabs), so this page needs its
// own way back. The way back = the game page that opened it (same origin, not /rules/), kept for this tab's session.
function wireBack() {
  const KEY = 'rules.backTo';
  try {
    const ref = document.referrer ? new URL(document.referrer) : null;
    if (ref && ref.origin === location.origin && !ref.pathname.startsWith('/rules')) sessionStorage.setItem(KEY, ref.pathname + ref.search);
  } catch { /* no referrer */ }
  let to = null;
  try { to = sessionStorage.getItem(KEY); } catch { to = null; }
  // Always shown (user 2026-12-07: "the back button should be visible"), whichever way the page was opened: the game
  // page that opened it in this tab → it; a tab the game opened (desktop) → close it, back to the game's tab; another
  // site that linked here (the web app) → that page; else this node's start screen, or the web app on the public copy.
  let from = null;
  try { const ref = document.referrer ? new URL(document.referrer) : null; if (ref && !ref.pathname.startsWith('/rules')) from = ref.href; } catch { /* no referrer */ }
  document.body.classList.add('has-back');
  $('#back-to-game').onclick = () => {
    // the game's own tab first (a tab it opened has a copy of its sessionStorage, so `to` alone would open a 2nd game)
    if (window.opener && !window.opener.closed) { try { window.opener.focus(); } catch { /* other origin */ } window.close(); }
    setTimeout(() => { location.href = to || from || (S.session ? '/' : WEBAPP_URL); }, window.opener ? 150 : 0);   // still here: close() was refused
  };
}
const WEBAPP_URL = 'https://dimensions-4e9ae.web.app';   // profile-ui.js WEBAPP_URL
function wireChrome() {
  wireBack();
  // ☰: the drawer when narrow; on a wide screen it hides / shows the left menu (remembered) to leave more room to read
  const NAV_HIDDEN = 'rules.nav.hidden';
  try { document.body.classList.toggle('nav-hidden', localStorage.getItem(NAV_HIDDEN) === '1'); } catch { /* private mode */ }
  $('#nav-toggle').onclick = () => {
    if (matchMedia('(max-width: 1100px)').matches) { document.body.classList.toggle('nav-open'); return; }
    const hidden = document.body.classList.toggle('nav-hidden');
    try { localStorage.setItem(NAV_HIDDEN, hidden ? '1' : '0'); } catch { /* private mode */ }
  };
  $('#nav-scrim').onclick = closeDrawer;
  $('#menu-toggle').onclick = () => document.body.classList.toggle('menu-open');
  const gs = $('#global-search');
  gs.addEventListener('input', debounce(() => {
    S.global = gs.value.trim();
    if (S.global) { renderSearch(); if (!S.loaded.size) toast('Searching loaded collections only — “Load all for search” to search everything'); }
    else { S.listFor = null; route(); }
  }, 150));
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { if (sheets.length) sheets[sheets.length - 1].userClose(); else closeDrawer(); }
    else if (ev.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') && !document.activeElement?.isContentEditable) { ev.preventDefault(); gs.focus(); }
  });
  // A tab switch (same #/<collection>/<entry>) keeps the previous page, so "back" still returns to the list.
  const base = (h) => String(h || '').split('/').slice(0, 3).join('/');
  window.addEventListener('hashchange', () => { if (base(location.hash) !== base(S.curHash)) S.prevHash = S.curHash; S.curHash = location.hash; route(); });
}

async function boot() {
  wireChrome();
  S.curHash = location.hash;
  const [index, session] = await Promise.all([
    fetch('data/index.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('data/index.json: HTTP ' + r.status); return r.json(); }),
    detectSession(),
  ]).catch(e => { $('#list').replaceChildren(el('div', { class: 'empty err' }, 'Cannot load the rules index: ' + (e.message || e))); return [null, null]; });
  if (!index) return;
  // chaosD6-GameModels (2026-11-25): every kind of the GameModels repo (races, buildings, NPCs, monsters, villages,
  // quests, …) as a read-only collection, listed by the node (game/gamemodels-collections.mjs) or prebuilt on the public site
  // (tools/rules-site-build.mjs, from GameModels main)
  try {
    const gm = await fetch('gamemodels/index.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null));
    for (const c of gm?.collections || []) if (!(index.collections || []).some(x => x.id === c.id)) index.collections.push(c);
  } catch { /* no GameModels on this node */ }
  for (const c of index.collections || []) { if (ROUTE_AS[c.id]) c.route = ROUTE_AS[c.id]; if (LABEL_AS[c.id] && !c.label) c.label = LABEL_AS[c.id]; }
  S.index = ctx.index = index;
  S.session = ctx.session = session;
  renderMode(); renderNav(); renderHeaderActions();
  if (session) {
    try {
      const m = await import('./author.js');
      await m.initAuthoring(ctx);
    } catch (e) {
      console.error('editor: author.js', e);
      toast('Editing tools failed to load — read-only (' + (e?.message || e) + ')', 'error');
    }
    try { (await import('./gen.js')).initGeneration(ctx); } catch (e) { console.error('editor: gen.js', e); }   // b9: #/gen/ (generate from a description)
    renderHeaderActions();
  }
  await route();
}
boot();
