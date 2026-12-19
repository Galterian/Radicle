// chaosD6 seeds — Firebase client. Reads the registry collections and renders
// a GitHub-ish explorer with two views (user 2026-12-19: no Active Dimensions here — only the known seeds and the
// peers, 3 shown + "Show 10 more (N remaining)"):
//   /explore               known seeds + peers (Firestore)
//   /peers/<nid>           per-peer profile: their rad clone/sync hints + published definition branches
//
// Firestore shape read here (see firestore.rules): peers/<nid> { nid, alias, rid, radicleAddr, uiHref, lastSeen }.
// The peer page also lists the node's `players/<team>/<slug>` branches in the
// Skills / Effects / Classes repos via the seed's radicle-httpd
// (GET /api/v1/repos/<rid>/remotes/<nid> → { heads: { <branch>: <oid> } }).
//
// Test fixture hook: if globalThis.__CHAOSD6_FIXTURE is set BEFORE this module
// loads (only a local test page does that), Firebase is never initialised and
// the data functions read from it instead of Firestore / httpd:
//   { peers: [doc…],                                 // docs carry `id`
//     http:  { <absolute url>: <json> | { __error: "msg", __status?: 404 } } }
// Unknown URLs in fixture mode throw "fixture: no response" (never hit the net).

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, query, orderBy, limit
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// ---- CONFIG ---------------------------------------------------------------
// Paste the web-app config from Firebase console → Project settings → Your
// apps → SDK setup. Leaving placeholders triggers the "not configured" view.
const FIREBASE_CONFIG = {
  apiKey:            "AIzaSyBhdSRv94CpmE7rOYjupz0MfEzBR1YyqZg",
  authDomain:        "dimensions-4e9ae.firebaseapp.com",
  projectId:         "dimensions-4e9ae",
  storageBucket:     "dimensions-4e9ae.firebasestorage.app",
  messagingSenderId: "1084963762264",
  appId:             "1:1084963762264:web:aa280ace504cd8c00cda2d",
  measurementId:     "G-DV935M3SZV"
};

// Soft default for the peer page's clone box (the game CODE repo, RADICLE_RID) — a peer's own `rid` wins.
const DEFAULT_RID = "rad:zqZmP6itceBMqYwi1K1n8phQqCaj";

// --- liveness window used for the LIVE badge + stale greys. 3 minutes mirrors
// game/ui-server.mjs's DOOR_LIVE_MS default.
const LIVE_MS = 3 * 60 * 1000;

// --- utilities -------------------------------------------------------------
const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const short = s => { const t = String(s || ""); return t.length > 14 ? t.slice(0, 6) + "…" + t.slice(-5) : t; };
const toMs = v => v?.toMillis ? v.toMillis() : (typeof v === "number" ? v : (v ? Date.parse(v) || 0 : 0));
const ago = ms => {
  if (!ms) return "—";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};
const isLive = ms => ms && (Date.now() - ms < LIVE_MS);
const cloneCmd = (rid, addr, nid) => {
  const seedPart = addr && nid ? ` --seed ${addr} --from ${nid}` : "";
  return `rad clone ${rid}${seedPart}`;
};

// --- bootstrap -------------------------------------------------------------
const isConfigured = () => FIREBASE_CONFIG.apiKey !== "REPLACE_ME" && FIREBASE_CONFIG.projectId !== "YOUR-PROJECT";
const FX = globalThis.__CHAOSD6_FIXTURE || null;   // see header: test-only
let db = null;
if (isConfigured() && !FX) {
  const app = initializeApp(FIREBASE_CONFIG);
  db = getFirestore(app);
}

// --- data access -----------------------------------------------------------
const byDesc = key => (a, b) => toMs(b[key]) - toMs(a[key]);
const fxList = (name, sub) => (sub ? FX[name]?.[sub] : FX[name]) || [];

// Cross-origin JSON GET (radicle-httpd). Errors carry `.status` so callers can
// tell "this peer has no remote in that repo" (404) from a real failure.
async function getJson(url) {
  if (FX) {
    if (!(url in (FX.http || {}))) throw new Error("fixture: no response");
    const v = FX.http[url];
    if (v && v.__error) { const e = new Error(v.__error); e.status = v.__status; throw e; }
    return v;
  }
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) { const e = new Error(`http ${r.status}`); e.status = r.status; throw e; }
  return r.json();
}

async function fetchPeers() {
  if (FX) return [...fxList("peers")].sort(byDesc("lastSeen")).slice(0, 100);
  const snap = await getDocs(query(collection(db, "peers"), orderBy("lastSeen", "desc"), limit(100)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function fetchPeer(nid) {
  if (FX) return fxList("peers").find(p => p.id === nid) || null;
  const s = await getDoc(doc(db, "peers", nid));
  return s.exists() ? { id: s.id, ...s.data() } : null;
}
// Definition repos a node authors into from the rules editor. Each authored
// skill/effect/class lands on branch players/<team>/<slug> in the author's
// namespace of the matching repo (fetched by the seed).
const DEF_REPOS = [
  { kind: "skill",  name: "chaosD6-Skills",  rid: "rad:z2L7U9KeYdiynSmeg9gNoE84BP3i5" },
  { kind: "effect", name: "chaosD6-Effects", rid: "rad:z9X3fYPnz8QZnBmfnCaoY73zeKRZ" },
  { kind: "class",  name: "chaosD6-Classes", rid: "rad:zBCekM1pp1DM1WcVZFFXWH3FGXsi" },
];
// → { repo, branches: [{ branch, team, slug, oid }] } or { repo, error }.
// A 404 means the seed holds no refs for this node in that repo: not an error.
async function fetchPeerBranches(seed, repo, nid) {
  try {
    const r = await getJson(`${seed.apiBase}/api/v1/repos/${repo.rid}/remotes/${encodeURIComponent(nid)}`);
    const branches = Object.entries(r?.heads || {})
      .filter(([b]) => b.startsWith("players/"))
      .map(([branch, oid]) => {
        const [, team = "", ...rest] = branch.split("/");
        return { branch, team, slug: rest.join("/") || team, oid: String(oid || "") };
      })
      .sort((a, b) => (a.team + "/" + a.slug).localeCompare(b.team + "/" + b.slug));
    return { repo, branches };
  } catch (e) {
    if (e.status === 404) return { repo, branches: [] };
    return { repo, error: String(e && e.message || e) };
  }
}

// --- rendering -------------------------------------------------------------
function mount(tplId) {
  const view = $("#view");
  view.innerHTML = "";
  const t = $(`#${tplId}`);
  if (!t) { view.innerHTML = `<p class="empty">missing template ${tplId}</p>`; return null; }
  view.appendChild(t.content.cloneNode(true));
  return view;
}

function wireCopy(scope) {
  $$("[data-copy]", scope).forEach(btn => {
    btn.addEventListener("click", () => {
      const box = btn.previousElementSibling;
      if (!box) return;
      navigator.clipboard.writeText(box.textContent.trim()).then(() => {
        const old = btn.textContent; btn.textContent = "copied"; setTimeout(() => btn.textContent = old, 1200);
      });
    });
  });
}

function renderPeerListItem(p) {
  const seen = toMs(p.lastSeen);
  const live = isLive(seen);
  const li = document.createElement("li");
  li.innerHTML = `
    <a class="ri-name" href="/peers/${encodeURIComponent(p.id)}">${esc(p.alias || short(p.id))}</a>
    <span class="ri-meta">
      <span class="badge ${live ? "live" : "stale"}">${live ? "LIVE" : "stale"}</span>
      <span>${esc(ago(seen))}</span>
    </span>
    <div class="ri-sub">
      <span class="mono">${esc(p.id)}</span>
      ${p.radicleAddr ? ` · seed <code>${esc(p.radicleAddr)}</code>` : " · no public addr"}
      ${p.rid ? ` · <code>${esc(p.rid)}</code>` : ""}
    </div>`;
  return li;
}

// Render `items` into `ul` a page at a time: `first` rows up front, then a
// "Show more" button below the list that reveals `step` more per click.
function renderPaged(ul, items, renderItem, { first = 3, step = 10 } = {}) {
  let shown = 0;
  const more = document.createElement("div");
  more.className = "more-row";
  more.innerHTML = `<button class="btn more" type="button"></button>`;
  const btn = more.firstElementChild;
  const reveal = n => {
    items.slice(shown, shown + n).forEach(it => ul.appendChild(renderItem(it)));
    shown = Math.min(items.length, shown + n);
    const left = items.length - shown;
    more.hidden = left <= 0;
    btn.textContent = `Show ${Math.min(step, left)} more (${left} remaining)`;
  };
  btn.addEventListener("click", () => reveal(step));
  ul.after(more);
  reveal(first);
}

function renderBranchItem(seed, nid, repo, b) {
  const host = seed.hostname;
  const seg = s => s.split("/").map(encodeURIComponent).join("/");
  const treeHref = `/nodes/${host}/${repo.rid}/remotes/${encodeURIComponent(nid)}/tree/${seg(b.branch)}`;
  const commitHref = `/nodes/${host}/${repo.rid}/commits/${encodeURIComponent(b.oid)}`;
  const li = document.createElement("li");
  li.innerHTML = `
    <a class="ri-name" href="${esc(treeHref)}">${esc(b.slug)}</a>
    <span class="ri-meta">
      <span class="chip kind-${esc(repo.kind)}">${esc(repo.kind)}</span>
      ${b.oid ? `<a class="mono" href="${esc(commitHref)}" title="${esc(b.oid)}">${esc(b.oid.slice(0, 7))}</a>` : ""}
    </span>
    <div class="ri-sub">
      team <b>${esc(b.team || "—")}</b> · <code>${esc(b.branch)}</code> · ${esc(repo.name)}
    </div>`;
  return li;
}

// Hard-coded always-on seeders. Static source of truth lives in
// infra/oci/seeder.json; keep this list in lockstep when the IP changes.
const KNOWN_SEEDS = [
  {
    label: "OCI Frankfurt (chaos-oci-seed)",
    hostname: "92-5-138-121.sslip.io",
    gossipPort: 8776,
    apiBase: "https://92-5-138-121.sslip.io",
    nidHint: "z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT",
  },
];

async function probeKnownSeed(s) {
  try {
    const info = await getJson(`${s.apiBase}/api/v1/node`);
    return { ...s, info, ok: true };
  } catch (e) {
    return { ...s, ok: false, error: String(e && e.message || e) };
  }
}

function renderKnownSeedItem(s) {
  const li = document.createElement("li");
  const nid = (s.info && s.info.id) || s.nidHint || "";
  const alias = (s.info && s.info.config && s.info.config.alias) || "";
  const addr = `${nid}@${s.hostname}:${s.gossipPort}`;
  li.innerHTML = `
    <a class="ri-name" href="${esc(s.apiBase)}/api/v1/node" target="_blank" rel="noreferrer">${esc(s.label)}</a>
    <span class="ri-meta">
      <span class="badge ${s.ok ? "live" : "stale"}">${s.ok ? "LIVE" : "unreachable"}</span>
      ${s.info && s.info.agent ? `<span>${esc(s.info.agent)}</span>` : ""}
    </span>
    <div class="ri-sub">
      ${alias ? `<span>${esc(alias)}</span> · ` : ""}
      <span class="mono">${esc(nid)}</span>
      · dial <code>${esc(addr)}</code>
      ${s.ok ? "" : ` · <span class="muted">${esc(s.error || "")}</span>`}
    </div>`;
  return li;
}

async function viewExplore() {
  mount("tpl-explore");
  const [known, peers] = await Promise.all([
    Promise.all(KNOWN_SEEDS.map(probeKnownSeed)),
    fetchPeers().catch(() => []),
  ]);
  const kl = $("#known-list"), pl = $("#peer-list");
  if (!known.length) kl.innerHTML = `<li class="empty">No known seeders configured.</li>`;
  else known.forEach(s => kl.appendChild(renderKnownSeedItem(s)));
  if (!peers.length) pl.innerHTML = `<li class="empty">No peers have published yet. Run <code>game/local-seeds.mjs</code> on a peer to register one.</li>`;
  else renderPaged(pl, peers, renderPeerListItem);
}

async function viewPeer(nid) {
  mount("tpl-peer");
  const peer = await fetchPeer(nid).catch(() => null);
  if (!peer) return viewNotFound();
  $(".crumb-peer").textContent = peer.alias || short(nid);
  $(".alias").textContent = peer.alias || "(no alias)";
  $(".nid").textContent = nid;
  const seen = toMs(peer.lastSeen);
  $(".profile-sub").innerHTML = `
    ${isLive(seen) ? `<span class="badge live">LIVE</span>` : `<span class="badge stale">stale</span>`}
    last seen ${esc(ago(seen))}
    ${peer.radicleAddr ? ` · seed <code>${esc(peer.radicleAddr)}</code>` : ""}
    ${peer.rid ? ` · <code>${esc(peer.rid)}</code>` : ""}
  `;
  $(".clone-box").textContent = cloneCmd(peer.rid || DEFAULT_RID, peer.radicleAddr, nid);
  wireCopy($("#view"));

  await renderPeerBranches(nid);
}

async function renderPeerBranches(nid) {
  const seed = KNOWN_SEEDS[0];
  const results = await Promise.all(DEF_REPOS.map(repo => fetchPeerBranches(seed, repo, nid)));
  const list = $(".branch-list");
  list.innerHTML = "";
  for (const r of results) {
    if (r.error) continue;
    r.branches.forEach(b => list.appendChild(renderBranchItem(seed, nid, r.repo, b)));
  }
  if (!list.children.length && results.some(r => !r.error)) list.innerHTML = `<li class="empty">No skills, effects or classes published from this node yet — author them in the rules editor on your node.</li>`;
  for (const r of results) {
    if (!r.error) continue;
    const li = document.createElement("li");
    li.className = "quiet-error";
    li.innerHTML = `<span class="muted">${esc(r.repo.name)}: could not read from the seed (${esc(r.error)})</span>`;
    list.appendChild(li);
  }
}

function viewNotFound() { mount("tpl-404"); }
function viewConfig()   { mount("tpl-config"); }

// --- router ---------------------------------------------------------------
async function route() {
  if (!isConfigured()) return viewConfig();
  const path = location.pathname;
  try {
    if (path === "/" || path === "/explore" || path === "/index.html") return await viewExplore();
    let m;
    if ((m = path.match(/^\/peers\/([^/]+)\/?$/)))      return await viewPeer(decodeURIComponent(m[1]));
    return viewNotFound();
  } catch (e) {
    console.error(e);
    $("#view").innerHTML = `<p class="empty">error: ${esc(e.message)}</p>`;
  }
}

// Intercept same-origin link clicks only for paths THIS SPA handles. Anything
// else (e.g. the top-nav link into /nodes/<seed>/rad:<rid>/..., which belongs
// to the Radicle Explorer SPA served from /radicle/ via Firebase's catchall
// rewrite) must fall through to a real navigation — otherwise pushState keeps
// us on this page and the router shows viewNotFound.
const SPA_ROUTE = /^\/(?:$|explore(?:$|\/)|index\.html$|peers\/)/;
document.addEventListener("click", (ev) => {
  const a = ev.target.closest("a");
  if (!a) return;
  const href = a.getAttribute("href");
  if (!href || href.startsWith("http") || href.startsWith("mailto:") || a.target === "_blank") return;
  if (!SPA_ROUTE.test(href)) return;
  ev.preventDefault();
  history.pushState({}, "", href);
  route();
});
window.addEventListener("popstate", route);

// Opened from the game (user 2026-12-07: "the page should know that I am logged in and should allow me to do edits and
// the back button should be visible"): the game frames this app with ?from=<its own loopback origin>, and the Rules link
// then opens that node's /rules/ in the same tab (signed in with the team identity, its ← Back returns to the game)
// instead of the read-only public copy. Loopback origins only; kept for the tab so in-app navigation keeps it.
{
  let from = new URLSearchParams(location.search).get("from") || "";
  try { from = from || sessionStorage.getItem("chaosd6.from") || ""; } catch { /* storage blocked in a frame */ }
  const a = document.getElementById("rules-link");
  if (a && /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(from)) {
    try { sessionStorage.setItem("chaosd6.from", from); } catch { /* storage blocked in a frame */ }
    a.href = `${from}/rules/`;
    a.target = "_top";
    a.removeAttribute("rel");
    a.title = "the rules editor on your node — signed in with your team";
  }
}

// Minimal client-side search — jumps to a peer by its NID.
$("#q")?.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter") return;
  const v = ev.target.value.trim();
  if (!v) return;
  history.pushState({}, "", `/peers/${encodeURIComponent(v)}`); route();
});

route();

// The download buttons' versions (2026-12-15): each release button names its version json (data-version, written by
// _tools/release.sh beside the file); a missing json or a blocked cross-origin read keeps the static text.
for (const a of document.querySelectorAll(".btn-app[data-version]")) {
  fetch(a.dataset.version, { cache: "no-store" }).then(r => (r.ok ? r.json() : null)).then(v => {
    if (!v?.name) return;
    const sub = a.querySelector(".btn-sub"), mb = v.size ? ` · ${(v.size / 1048576).toFixed(0)} MB` : "";
    sub.textContent = ` ${mb}${v.built_at ? ` · ${String(v.built_at).slice(0, 10)}` : ""}`;
    const ver = document.createElement("span"); ver.className = "ver"; ver.textContent = `v${v.name}`;
    sub.prepend(ver);
  }).catch(() => {});
}
