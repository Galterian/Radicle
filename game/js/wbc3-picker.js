// The WBC3 hero / unit look picker of "Create a new character" (user 2026-12-01): race tabs → a grid of the race's
// heroes and units (a still idle frame each) → a live preview (idle / walk / attack turning through the 8 facings) →
// pick. Only the LOOK and the RACE come from the pick; stats / class / deck stay the character rules' business.
// Sheets load on demand (sprites.js getSheet → /assets/…; the phone fills user://assets from the OCI /pack/); a tile whose
// sheet cannot load says so and the pick stays possible (the game then shows the default look until it loads).
import { getSheet, drawCell, createUnitAnim, onAssetsChanged, loadWbc3Catalog, resourcesFor, DIR_S } from './sprites.js';
import { wbc3Groups, wbc3Unit, wbc3SheetPath, WBC3_OTHER_TAB } from './wbc3.js';

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

// One still frame (idle, facing the camera) fitted into a canvas; false while the sheet loads.
function drawStill(cv, u) {
  const p = wbc3SheetPath(u, 'idle') || wbc3SheetPath(u, 'walk');
  const s = p ? getSheet(p) : null;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, cv.width, cv.height);
  if (!s || !s.ready || s.failed) return s?.failed ? 'failed' : false;
  const scale = Math.min((cv.width - 4) / s.cw, (cv.height - 2) / s.ch) * 1.25;
  drawCell(g, s, 0, s.rows >= 8 ? DIR_S : 0, cv.width / 2, cv.height - 1, scale, 0.15);
  return true;
}

/** The picker element. opts: { value: current ref or null, onPick(unit|null) }. Returns { el, destroy }. */
export function createWbc3Picker({ value = null, onPick = () => {} } = {}) {
  let cat = null, race = null, sel = value, destroyed = false, raf = 0, anim = null, animFor = null;
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const grid = h('div', { class: 'wp-grid' });
  const pv = h('canvas', { class: 'wp-preview', width: 132, height: 132 });
  const pvName = h('div', { class: 'wp-pv-name' });
  const pvMode = h('div', { class: 'wp-pv-mode' });
  const clearBtn = h('button', { type: 'button', class: 'wp-clear', text: 'use the default unit instead', onclick: () => { sel = null; onPick(null); renderGrid(); showPreview(); } });
  const status = h('div', { class: 'wp-status', text: 'loading the WBC3 heroes and units…' });
  // The grid scrolls (a race has up to ~20 looks): a scrollbar that always shows + a "more below" hint, since a phone
  // WebView hides its overlay scrollbar and the user cannot tell the list goes on (user 2026-12-01).
  const moreHint = h('button', { type: 'button', class: 'wp-more', text: '▼ more — scroll', onclick: () => grid.scrollBy({ top: grid.clientHeight * 0.8, behavior: 'smooth' }) });
  const gridWrap = h('div', { class: 'wp-gridwrap' }, grid, moreHint);
  const updateMore = () => {
    const more = grid.scrollHeight - grid.scrollTop - grid.clientHeight > 4;
    gridWrap.classList.toggle('more', more);
    gridWrap.classList.toggle('scrolls', grid.scrollHeight > grid.clientHeight + 4);
  };
  grid.addEventListener('scroll', updateMore, { passive: true });
  const el = h('div', { class: 'wp' }, status, tabs, h('div', { class: 'wp-main' }, gridWrap, h('div', { class: 'wp-pv' }, pv, pvName, pvMode, clearBtn)));

  const tiles = new Map();   // ref -> { cv, btn, u }
  function renderTabs() {
    tabs.replaceChildren(...wbc3Groups(cat).map(g => h('button', { type: 'button', role: 'tab', class: `wp-tab${g.race === race ? ' on' : ''}`, 'aria-selected': g.race === race ? 'true' : 'false',
      title: g.other ? `${g.units.length} creatures and machines of no race (neutral to every village)` : `${g.units.length} heroes & units`, text: g.race, onclick: () => { race = g.race; renderTabs(); renderGrid(); } })));
  }
  function renderGrid() {
    tiles.clear();
    const g = wbc3Groups(cat).find(x => x.race === race);
    grid.replaceChildren(...(g?.units || []).map(u => {
      const cv = h('canvas', { class: 'wp-still', width: 64, height: 64 });
      const btn = h('button', { type: 'button', class: `wp-tile${u.id === sel ? ' on' : ''}${u.hero ? ' hero' : ''}`, title: `${u.name}${u.hero ? ' — hero' : ''} (${u.race || `${u.group}, no race`})`,
        onclick: () => { sel = u.id; onPick(u); renderGrid(); showPreview(); } },
      cv, h('span', { class: 'wp-tname', text: `${u.hero ? '★ ' : ''}${u.name}` }));
      tiles.set(u.id, { cv, btn, u });
      return btn;
    }));
    paintTiles();
    requestAnimationFrame(updateMore);
  }
  function paintTiles() {
    for (const t of tiles.values()) {
      const r = drawStill(t.cv, t.u);
      t.btn.classList.toggle('failed', r === 'failed');
      if (r === 'failed') t.btn.title = `${t.u.name}: its sprite sheet could not load (offline?) — the game will show the default look until it does`;
    }
  }
  function showPreview() {
    const u = sel ? wbc3Unit(cat, sel) : null;
    pvName.textContent = u ? `${u.hero ? '★ hero · ' : ''}${u.name} — ${u.race || `${u.group || 'other'}, no race`}` : 'no WBC3 look picked (default unit)';
    clearBtn.hidden = !u;
    anim = u ? createUnitAnim(resourcesFor(u.id), {}) : null;
    animFor = u?.id || null;
    if (!u) pv.getContext('2d').clearRect(0, 0, pv.width, pv.height);
  }
  // The preview loop: 2.4 s idle, 2.4 s walking, an attack (or cast), turning one facing per cycle.
  const t0 = performance.now();
  function frame(now) {
    if (destroyed) return;
    if (!el.isConnected && now - t0 > 2000) return destroy();   // the modal closed
    raf = requestAnimationFrame(frame);
    if (!anim) return;
    const cyc = Math.floor((now - t0) / 6000), ph = ((now - t0) % 6000) / 6000;
    const dir = (DIR_S + cyc) % 8;
    const moving = ph > 0.4 && ph < 0.8;
    if (ph >= 0.8 && anim._lastCyc !== cyc) { anim._lastCyc = cyc; anim.trigger(resourcesFor(animFor)?.sprites?.attack ? 'attack' : 'cast'); }
    anim.tick(now, { moving, dirIdx: dir, dead: false });
    pvMode.textContent = anim.name;
    const g = pv.getContext('2d');
    g.clearRect(0, 0, pv.width, pv.height);
    g.save(); g.translate(pv.width / 2, pv.height - 18); g.scale(1.2, 1.2);
    if (!anim.draw(g, 0, 0, now)) pvMode.textContent = 'loading…';
    g.restore();
  }
  const off = onAssetsChanged(() => { if (!destroyed) paintTiles(); });
  function destroy() { destroyed = true; cancelAnimationFrame(raf); off(); }

  loadWbc3Catalog().then(c => {
    if (destroyed) return;
    cat = c;
    if (!cat || !cat.units.length) { status.textContent = 'the WBC3 catalog is not available here — the default units stay'; return; }
    status.textContent = `${cat.units.length} heroes & units in ${cat.races.length} races + other — tap one to preview and take its look and race (stats stay your own)`;
    const su = sel ? wbc3Unit(cat, sel) : null;
    race = su ? (su.race || WBC3_OTHER_TAB) : cat.races[0];
    renderTabs(); renderGrid(); showPreview();
    raf = requestAnimationFrame(frame);
  });
  return { el, destroy };
}
