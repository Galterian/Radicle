// Hero portrait picker (user 2026-12-18: "At the start menu is creating a character propose the default portraits (all
// of them) … Use the table (list like the unit selection). So your hero will look like the portrait on the comic and in
// the unit list and will look like the unit you have chosen."). The comic MCP's hero portraits (js/comic_portraits.json,
// tools/comic-index.mjs): tabs All + one per race (my race first), a grid of every portrait, the pick is the
// character's comic_portrait — its face in the comics (drawn over the comic's own), the roster and the hero card.
import { heroPortraitFor, comicRace } from './comics.js';

export const COMIC_PORTRAITS_URL = '/js/comic_portraits.json';
let catLoading = null;
export function loadComicPortraits() {
  if (!catLoading) catLoading = fetch(COMIC_PORTRAITS_URL).then(r => (r.ok ? r.json() : null)).catch(() => null)
    .then(j => (j && j.portraits && Object.keys(j.portraits).length ? j : null));
  return catLoading;
}
// assets/… path of a portrait id ('' when unknown)
export const portraitPath = (cat, id) => (cat?.portraits?.[id]?.file ? `assets/${cat.portraits[id].file}` : '');
export { heroPortraitFor };

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) el.append(c);
  return el;
}
const raceName = (r) => (r === 'other' ? 'Other' : String(r).split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' '));

// cat = comic_portraits.json · value = the current id · race = my hero's race (any form) · url(path) → img src
export function createPortraitPicker({ cat, value = '', race = '', url = (p) => p, onPick = () => {} } = {}) {
  let sel = value, tab = 'all';
  const mine = comicRace(race);
  const races = Object.keys(cat?.races || {}).sort((a, b) => (a === mine ? -1 : b === mine ? 1 : a === 'other' ? 1 : b === 'other' ? -1 : a.localeCompare(b)));
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const grid = h('div', { class: 'wp-grid pp-grid' });
  const el = h('div', { class: 'wp pp' }, tabs, h('div', { class: 'wp-gridwrap' }, grid));
  const idsOf = (t) => (t === 'all' ? races.flatMap(r => cat.races[r]) : cat.races[t] || []);
  function renderTabs() {
    const all = Object.keys(cat?.portraits || {}).length;
    tabs.replaceChildren(...[['all', `All (${all})`], ...races.map(r => [r, `${raceName(r)}${r === mine ? ' ★' : ''}`])].map(([t, label]) =>
      h('button', { type: 'button', role: 'tab', class: `wp-tab${t === tab ? ' on' : ''}`, 'aria-selected': t === tab ? 'true' : 'false', text: label,
        onclick: () => { tab = t; renderTabs(); renderGrid(); } })));
  }
  function renderGrid() {
    grid.replaceChildren(...idsOf(tab).map((id) => {
      const p = cat.portraits[id];
      return h('button', { type: 'button', class: `wp-tile pp-tile${id === sel ? ' on' : ''}`, title: `${p.name} (${raceName(p.race || 'other')})`,
        onclick: () => { sel = id; onPick(id); renderGrid(); } },
        h('img', { class: 'pp-img', src: url(portraitPath(cat, id)), alt: '', loading: 'lazy', draggable: 'false' }),
        h('span', { class: 'wp-tname', text: p.name }));
    }));
  }
  renderTabs(); renderGrid();
  return { el, set(v) { sel = v; renderGrid(); } };
}
