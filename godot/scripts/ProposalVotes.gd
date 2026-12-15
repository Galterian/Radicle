class_name ProposalVotes
extends Control
## Proposal votes — Godot HUD parity of game/js/proposal_vote_ui.js (browser first, 2026-11-28).
##
## Every foreign card (an effect / skill / class from a player branch players/<who>/<slug>) and every GameModels
## proposal (npc_ / bld_ / mon_) met in a game takes a vote −6…+6 from everyone but its author; a minus vote needs a
## comment; any vote may carry tags. The peer stores it in the profile (game/proposal-votes.mjs) and publishes it.
##
## WS (same messages as the browser, NetBridge.message_received → on_message / send_requested → NetBridge.send_cmd):
##   → { kind: 'proposal_vote', ref, value, comment, tags }
##   ← { kind: 'proposal_vote_saved', ok, key, mine?, error?, code? }
##   ← { kind: 'proposal_votes', mine, me, collections, ratings, my_author, limits, publish, tags: [{id,label}] }  (hello / after a publish)
## Author rating (user 2026-11-28): every vote control names its author "by <team> ★<score>" like the browser — the
## bundled font has no ★, so the panel DRAWS the star (author_row: "by <team> " + a drawn star icon + "<score>", 2026-11-29)
## — score 0..100 over every test vote on all that team's proposals (proposal-votes.mjs authorRatings), unrated
## "★50 new author", " unverified" when the signatures could not be checked; tooltip "<n> votes on <p> proposals, …"
## (+ the verification note: only proposals signed by the team's own devices count, user 2026-11-29).
##   ← { kind: 'effect_source' | 'skill_source' | 'class_source', event, ref }   (a foreign def learned / shared)
##   → { kind: 'gm_met', id, name, ref }   (a GameModels proposal in sight: kept in my profile)
##
## Surfaces (as in the browser): a "Test votes (N)" button (pulses while a seen foreign card still needs my vote)
## opening a panel with one vote control per foreign def seen this session; a POPUP the first time a player-made card
## version is seen (once per version per session, never after a vote / "Later"; several queue, "+N more"; Escape =
## Later); my own cards get no vote control; per vote saved / published / pending; the collection header
## "needs rework — not playable" / "publishable (N votes, P % positive)" / top 3 tags. Reopen from a card's inspect
## view: Hud._make_perm_card shows a "Vote" button for a foreign card (open_for()).
## User-visible strings are the browser's verbatim, icons dropped (the bundled Godot font has no emoji — RulesText.gd).
##
## Where the foreign cards come from (the same fields the browser reads): card `source` objects on the hello / hand
## payload (hand, archive, class_state), the effect_source / skill_source / class_source notices (learned → the id's
## source, like effect_source.js setEffectSource), my snapshot's gm_proposals_json + a unit's own proposal_ref_json on
## the peers payload (a monster within 2 hexes of me, an NPC when I click its hex = the browser's talk). Proposed
## BUILDINGS are not asked here: this HUD has no village layouts (the browser's villageTemplate).

signal send_requested(kind: String, payload: Dictionary)

const VALUE_MIN := -6
const VALUE_MAX := 6
const COMMENT_MAX := 500
const REVIEW_MIN_VOTES := 10
const REVIEW_MEAN_MAX := -3
const PUBLISH_MIN_VOTES := 10
const PUBLISH_POSITIVE_SHARE := 0.6
const HELLO_WAIT_MS := 3000
const HERO_SIGHT_RADIUS := 10        # game/js/map.js
const MONSTER_VOTE_RADIUS := 2       # main.js gmProposalTick: a monster at its first fight (within 2 of me)
const TAGS := ["overpowered", "weak", "too_simple", "out_of_theme", "duplicate", "confusing", "buggy", "fun", "well_themed", "creative"]
const TAG_LABELS := {"overpowered": "Overpowered", "weak": "Weak", "too_simple": "Too simple", "out_of_theme": "Too out of theme",
	"duplicate": "Duplicating another", "confusing": "Confusing", "buggy": "Buggy / does not work", "fun": "Fun", "well_themed": "Fits the theme", "creative": "Creative"}
# browser: '⚑ needs rework — not playable' / '✓ publishable' (glyphs dropped)
const REWORK_TEXT := "needs rework — not playable"
const PUBLISHABLE_TEXT := "publishable"
# browser PUB_TEXT: '💾 saved — …' / '✓ published (OCI seed)' / '⏳ pending — …' (glyphs dropped)
const PUB_TEXT := {"saved": "saved — publishing in the background", "published": "published (OCI seed)", "pending": "pending — kept on this device, will retry"}
const REPOS := {"effect": "chaosD6-Effects", "skill": "chaosD6-Skills", "class": "chaosD6-Classes", "gamemodels": "chaosD6-GameModels"}
const KINDS := ["effect", "skill", "class", "gamemodels"]
const VERDICT_ALIAS := {"ok": "ok", "pass": "ok", "nerf": "nerf", "nerfed": "nerf", "boost": "boost", "boosted": "boost", "buff": "boost", "reject": "reject", "rejected": "reject"}
const VERDICT_LABEL := {"ok": "ok", "nerf": "nerfed", "boost": "boosted", "reject": "rejected"}
# author rating: mirror of proposal-votes.mjs / proposal_vote_ui.js (RATING_PRIOR_*, ratingScore, authorLine)
const RATING_PRIOR_VOTES := 10
const RATING_PRIOR_MEAN := 0
const AUTHOR_STAR := "★"             # browser '★' — never shown as text (the font has none): author_row draws it
const UNVERIFIED_TEXT := "unverified"
const STAR_COLOR := Color(1.0, 0.84, 0.48)
const NEW_AUTHOR_TEXT := "new author"
const PANEL_W := 340.0
const POP_W := 360.0

# Shown-popup memory: this session (the Godot process), kept across a HUD rebuild.
static var _shown: Dictionary = {}

## Providers set by Hud: the last hello / hand payload, the last peers list, my peer id.
var hand_provider: Callable = func() -> Dictionary: return {}
var peers_provider: Callable = func() -> Array: return []
var my_peer_id_provider: Callable = func() -> String: return ""

var _seen: Dictionary = {}           # key -> { src, name, first_at, order }
var _order := 0
var _mine: Dictionary = {}           # key -> { value, comment, tags, at, pub, pub_error? }
var _me: Dictionary = {}             # { voter, nid, handles } from the hello
var _collections: Dictionary = {}    # key -> { n, mean, positive, review, publishable, tags }
var _ratings: Dictionary = {}        # author slug -> { author, score, n, mean, proposals, versions, publishable, rework }
var _my_author := ""                 # my team's slug (hello my_author)
var _own: Dictionary = {}            # keys the peer refused as my own (code 'author')
var _status: Dictionary = {}         # key -> { ok, text }
var _registry: Dictionary = {}       # catalog id -> normalized source (learned notices; effect_source.js registry)
var _tag_list: Array = []            # [{id, label}] — replaced by the hello's `tags`
var _hello_at := 0
var _init_at := 0
var _gm_met_sent: Dictionary = {}
var _pop_key := ""
var _pop_reopen := false             # opened from an inspect view (Close instead of Later; not a first-time ask)
var _sig := ""
var _card_t := 0.0
var _gm_t := 0.0

var _btn: Button = null
var _btn_tween: Tween = null
var _panel: PanelContainer = null
var _panel_box: VBoxContainer = null
var _pop: PanelContainer = null
var _pop_box: VBoxContainer = null


func _ready() -> void:
	# fill the HUD root (set_anchors_preset alone would keep this Control's 0×0 rect: offsets are recomputed)
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	_init_at = Time.get_ticks_msec()
	for id in TAGS:
		_tag_list.append({"id": id, "label": TAG_LABELS[id]})
	_btn = Button.new()
	_btn.name = "PvButton"
	_btn.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
	_btn.add_theme_font_size_override("font_size", 12)
	_btn.add_theme_stylebox_override("normal", _box(Color(0.11, 0.11, 0.18, 0.95), Color(0.42, 0.35, 0.8)))
	_btn.add_theme_stylebox_override("hover", _box(Color(0.16, 0.15, 0.26, 0.98), Color(0.54, 0.49, 1.0)))
	_btn.add_theme_color_override("font_color", Color(0.91, 0.89, 1.0))
	_btn.visible = false
	_btn.pressed.connect(func():
		_panel.visible = not _panel.visible
		_render(true))
	add_child(_btn)
	_panel = PanelContainer.new()
	_panel.name = "PvPanel"
	_panel.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
	_panel.add_theme_stylebox_override("panel", _box(Color(0.08, 0.07, 0.12, 0.93), Color(0.42, 0.35, 0.8)))
	_panel.visible = false
	add_child(_panel)
	var sc := ScrollContainer.new()
	sc.name = "Scroll"
	sc.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	sc.custom_minimum_size = Vector2(PANEL_W, 360)
	_panel.add_child(sc)
	_panel_box = VBoxContainer.new()
	_panel_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sc.add_child(_panel_box)
	_pop = PanelContainer.new()
	_pop.name = "PvPopup"
	_pop.set_anchors_preset(Control.PRESET_CENTER_TOP)
	_pop.custom_minimum_size = Vector2(POP_W, 0)
	_pop.add_theme_stylebox_override("panel", _box(Color(0.08, 0.07, 0.12, 0.95), Color(0.54, 0.49, 1.0)))
	_pop.visible = false
	add_child(_pop)
	_pop_box = VBoxContainer.new()
	_pop.add_child(_pop_box)
	relayout(Vector2(1600, 1000), false, 0.0)
	_render()
	set_process(true)


## Called from Hud._apply_layout (offsets from the anchor: Hud._anchored semantics, never `.position=`).
func relayout(vp: Vector2, mobile: bool, safe_bottom: float) -> void:
	# bottom-left: the button 10 px over the bottom edge (+ the Android safe area), the panel right above it; both grow
	# upward from their bottom offset, so their real height never pushes them over the edge.
	var bottom := 10.0 + safe_bottom
	_btn.grow_vertical = Control.GROW_DIRECTION_BEGIN
	_btn.offset_left = 10
	_btn.offset_bottom = -bottom
	_btn.offset_top = -bottom
	var pw := minf(PANEL_W, vp.x - 20)
	var ph := clampf(vp.y * 0.6, 160.0, 520.0)
	var sc: Control = _panel.get_child(0)
	sc.custom_minimum_size = Vector2(pw, ph)
	_panel.grow_vertical = Control.GROW_DIRECTION_BEGIN
	_panel.offset_left = 10
	_panel.offset_bottom = -(bottom + 40)
	_panel.offset_top = -(bottom + 40)
	var popw := minf(POP_W, vp.x - 20)
	_pop.custom_minimum_size = Vector2(popw, 0)
	_pop.offset_left = -popw * 0.5
	_pop.offset_top = 24.0 if mobile else 64.0


func _process(dt: float) -> void:
	_card_t += dt
	_gm_t += dt
	if _card_t >= 1.5:   # browser: setInterval 1500 over the cards on screen
		_card_t = 0.0
		scan_cards()
		_popup_tick()
	if _gm_t >= 2.0:     # browser: gmProposalTick every 2 s
		_gm_t = 0.0
		gm_tick()


func _input(event: InputEvent) -> void:
	# Escape inside the popup = Later (keys typed in it never reach the game: the focused TextEdit takes them).
	if _pop == null or not _pop.visible or _pop_key == "":
		return
	if event is InputEventKey and event.pressed and (event as InputEventKey).keycode == KEY_ESCAPE:
		var f := get_viewport().gui_get_focus_owner()
		if f != null and _pop.is_ancestor_of(f):
			f.release_focus()
			_later(_pop_key)
			get_viewport().set_input_as_handled()


# ------------------------------------------------------------------ pure helpers (mirrors of proposal_vote_ui.js / effect_source.js)

static func kind_of_id(id: String) -> String:
	if id.begins_with("effect_"): return "effect"
	if id.begins_with("skill_"): return "skill"
	if id.begins_with("class_"): return "class"
	if id.begins_with("npc_") or id.begins_with("bld_") or id.begins_with("mon_"): return "gamemodels"
	return ""


static func _kind_of_repo(r: String) -> String:
	for k in REPOS.keys():
		if REPOS[k] == r:
			return k
	return ""


static func _s(d: Dictionary, k: String) -> String:
	var v: Variant = d.get(k, null)
	return "" if v == null else str(v)


## effect_source.js refId: 'skill_dodge' for { kind: 'skill', id: 'dodge' }.
static func ref_id(ref: Dictionary) -> String:
	var raw := ""
	for k in ["id", "effect_id", "skill_id", "class_id"]:
		raw = _s(ref, k)
		if raw != "":
			break
	if raw == "":
		return ""
	if kind_of_id(raw) != "":
		return raw
	var k := _s(ref, "kind")
	if not KINDS.has(k):
		k = "skill" if _s(ref, "skill_id") != "" else "class" if _s(ref, "class_id") != "" else _kind_of_repo(_s(ref, "repo"))
	return "%s_%s" % [k, raw] if k != "" else raw


## effect_source.js normalizeSource: {} for the built-in main branch of the matching repo.
static func normalize_source(s: Variant, kind: String = "") -> Dictionary:
	if typeof(s) != TYPE_DICTIONARY:
		return {}
	var d: Dictionary = s
	var id := ref_id(d)
	var k := kind
	if k == "":
		k = _s(d, "kind") if KINDS.has(_s(d, "kind")) else ""
	if k == "":
		k = kind_of_id(id)
	if k == "":
		k = _kind_of_repo(_s(d, "repo"))
	if k == "":
		k = "effect"
	var home: String = REPOS.get(k, REPOS["effect"])
	var branch := _s(d, "branch").strip_edges()
	var repo := _s(d, "repo").strip_edges()
	if repo == "":
		repo = home
	if (branch == "" or branch == "main" or branch == "master") and (repo == home or _s(d, "repo") == ""):
		return {}
	var who := _branch_who(branch)
	var out := {
		"repo": repo, "branch": branch if branch != "" else "main",
		"commit": _s(d, "commit") if _s(d, "commit") != "" else null,
		"sha256": _s(d, "sha256") if _s(d, "sha256") != "" else null,
		"author": _s(d, "author") if _s(d, "author") != "" else (who if who != "" else null),
		"verdict": _verdict(d.get("verdict", null)),
		"id": id if id != "" else null,
		"name": _s(d, "name") if _s(d, "name") != "" else null,
		"kind": k,
	}
	if RegEx.create_from_string("^z6Mk[1-9A-HJ-NP-Za-km-z]{40,50}$").search(_s(d, "ns")) != null:
		out["ns"] = _s(d, "ns")
	if d.get("review", false) == true:
		out["review"] = true
	if d.get("custom", false) == true:
		out["custom"] = true
	return out


static func _verdict(v: Variant) -> Variant:
	var raw: Variant = v
	if typeof(v) == TYPE_DICTIONARY:
		var vd: Dictionary = v
		raw = vd.get("verdict", vd.get("kind", vd.get("result", null)))
	return VERDICT_ALIAS.get(str(raw if raw != null else "").to_lower(), null)


static func _branch_who(b: String) -> String:
	var m := RegEx.create_from_string("^players/([^/]+)/").search(b)
	return m.get_string(1) if m != null else ""


## Same key as proposal-votes.mjs voteKey(): repo|branch|id|sha256-or-commit; "" when the version is unknown.
static func pv_key(src: Dictionary) -> String:
	if src.is_empty() or RegEx.create_from_string("^players/[^/]+/.").search(_s(src, "branch")) == null:
		return ""
	var ver := ""
	if RegEx.create_from_string("^[0-9a-f]{64}$").search(_s(src, "sha256")) != null:
		ver = _s(src, "sha256")
	elif RegEx.create_from_string("^[0-9a-f]{40}$").search(_s(src, "commit")) != null:
		ver = _s(src, "commit")
	if ver == "" or _s(src, "id") == "":
		return ""
	return "%s|%s|%s|%s" % [_s(src, "repo"), _s(src, "branch"), _s(src, "id"), ver]


static func comment_needed(value: int, comment: String) -> bool:
	return value < 0 and comment.strip_edges() == ""


static func fmt_val(v: int) -> String:
	return "+%d" % v if v > 0 else str(v)


const _FOLD := {"à": "a", "á": "a", "â": "a", "ã": "a", "ä": "a", "å": "a", "ā": "a", "ç": "c", "č": "c", "ć": "c", "è": "e", "é": "e",
	"ê": "e", "ë": "e", "ē": "e", "ì": "i", "í": "i", "î": "i", "ï": "i", "ñ": "n", "ò": "o", "ó": "o", "ô": "o", "õ": "o", "ö": "o",
	"ø": "o", "ō": "o", "š": "s", "ù": "u", "ú": "u", "û": "u", "ü": "u", "ū": "u", "ý": "y", "ÿ": "y", "ž": "z"}
## Mirror of proposal-votes.mjs handleSlug (NFKD accent fold approximated by a Latin-1/-2 table; the peer re-checks).
static func handle_slug(s: String) -> String:
	var low := s.to_lower()
	var folded := ""
	for i in low.length():
		var c := low.substr(i, 1)
		folded += _FOLD.get(c, c)
	var out := RegEx.create_from_string("[^a-z0-9]+").sub(folded, "-", true)
	return RegEx.create_from_string("^-+|-+$").sub(out, "", true)


## proposal_vote_ui.js pvIsMine: my own card (publisher namespace / branch <who> / author is me) — no vote control.
static func is_mine(src: Dictionary, me: Dictionary) -> bool:
	if src.is_empty() or me.is_empty():
		return false
	var ids := {}
	for k in ["voter", "nid"]:
		if _s(me, k) != "":
			ids[_s(me, k)] = true
	if _s(src, "ns") != "" and ids.has(_s(src, "ns")):
		return true
	var hs := {}
	var handles: Variant = me.get("handles", [])
	if typeof(handles) == TYPE_ARRAY:
		for h in handles:
			var sl := handle_slug(str(h))
			if sl != "":
				hs[sl] = true
	for a in [_branch_who(_s(src, "branch")), _s(src, "author")]:
		if a != "" and (ids.has(a) or hs.has(handle_slug(a))):
			return true
	return false


static func _num(c: Dictionary, k: String) -> float:
	var v: Variant = c.get(k, null)
	return float(v) if (typeof(v) == TYPE_INT or typeof(v) == TYPE_FLOAT) else NAN


static func review_flag(c: Variant) -> bool:
	if typeof(c) != TYPE_DICTIONARY:
		return false
	var d: Dictionary = c
	var mean := _num(d, "mean")
	return int(_num(d, "n") if not is_nan(_num(d, "n")) else 0.0) >= REVIEW_MIN_VOTES and not is_nan(mean) and mean <= REVIEW_MEAN_MAX


static func publishable_flag(c: Variant) -> bool:
	if typeof(c) != TYPE_DICTIONARY:
		return false
	var d: Dictionary = c
	var n := int(_num(d, "n") if not is_nan(_num(d, "n")) else 0.0)
	var pos := _num(d, "positive")
	return n >= PUBLISH_MIN_VOTES and not is_nan(pos) and pos / n > PUBLISH_POSITIVE_SHARE and not review_flag(c)


## proposal_vote_ui.js ratingScore: the Bayesian mean (RATING_PRIOR_VOTES votes of RATING_PRIOR_MEAN added) as 0..100.
static func rating_score(n: int, sum: float) -> int:
	var m := (sum + RATING_PRIOR_MEAN * RATING_PRIOR_VOTES) / float(n + RATING_PRIOR_VOTES)
	return int(floor((m - VALUE_MIN) / float(VALUE_MAX - VALUE_MIN) * 100.0 + 0.5))   # Math.round


## proposal_vote_ui.js authorRatingOf: `who`'s rating in `ratings` ({ slug: rating }), else the unrated prior; {} for no author.
static func author_rating_of(who: String, ratings: Dictionary) -> Dictionary:
	var a := handle_slug(who)
	if a == "":
		return {}
	var r: Variant = ratings.get(a, null)
	if typeof(r) == TYPE_DICTIONARY:
		return r
	return {"author": a, "score": rating_score(0, 0.0), "n": 0, "mean": null, "proposals": 0, "versions": 0, "publishable": 0, "rework": 0}


static func _plural(n: int, w: String) -> String:
	return "%d %s%s" % [n, w, "" if n == 1 else "s"]


static func _int_of(d: Dictionary, k: String) -> int:
	var v := _num(d, k)
	return 0 if is_nan(v) else int(v)


## verified: false = the ratings could not be checked against the team's devices (no chaosD6-Profiles copy).
static func _unverified(r: Dictionary) -> bool:
	var v: Variant = r.get("verified", null)
	return typeof(v) == TYPE_BOOL and v == false


## proposal_vote_ui.js ratingVerifyNote: the verification part of the tooltip, "" when there is nothing to say.
static func rating_verify_note(r: Dictionary) -> String:
	var parts: Array[String] = []
	if _unverified(r):
		parts.append("unverified: this device has no copy of the chaosD6-Profiles team list yet, so the proposals' signatures could not be checked")
	var u := _int_of(r, "unverified")
	if u > 0:
		parts.append("%s on unsigned/foreign-signed proposals not counted" % _plural(u, "vote"))
	return (" — " + "; ".join(parts)) if parts.size() > 0 else ""


## proposal_vote_ui.js authorLine: { text: "by <who> ★<score>[ new author][ unverified]", title } ({} without an author).
static func author_line(who: String, rating: Dictionary = {}) -> Dictionary:
	if who == "":
		return {}
	var r: Dictionary = rating if not rating.is_empty() else author_rating_of(who, {})
	var n := _int_of(r, "n")
	var sc := _num(r, "score")
	var score := rating_score(0, 0.0) if is_nan(sc) else int(sc)
	var text := "by %s %s%d%s%s" % [who, AUTHOR_STAR, score, "" if n > 0 else " " + NEW_AUTHOR_TEXT, " " + UNVERIFIED_TEXT if _unverified(r) else ""]
	var title := ""
	if n > 0:
		title = "%s on %s, %d publishable, %d needing rework — the author rating (0..100) comes from every player's test votes on this team's proposals" % [
			_plural(n, "vote"), _plural(_int_of(r, "proposals"), "proposal"), _int_of(r, "publishable"), _int_of(r, "rework")]
	else:
		title = "no test votes on %s's proposals yet — every author starts at %d" % [who, rating_score(0, 0.0)]
	return {"text": text, "title": title + rating_verify_note(r)}


## The author line as a row: Label "by <who> " + a DRAWN star (the font has no ★) + Label "<score>[ new author]…",
## one tooltip. Node "PvAuthor" (HBoxContainer) > "PvAuthorBy", "PvStar" (Control), "PvAuthorScore".
static func author_row(al: Dictionary, size: int = 11, col: Color = STAR_COLOR) -> HBoxContainer:
	var text := _s(al, "text")
	var at := text.find(AUTHOR_STAR)
	var row := HBoxContainer.new()
	row.name = "PvAuthor"
	row.add_theme_constant_override("separation", 1)
	row.mouse_filter = Control.MOUSE_FILTER_STOP
	row.tooltip_text = _s(al, "title")
	var before := text if at < 0 else text.substr(0, at)
	var after := "" if at < 0 else text.substr(at + AUTHOR_STAR.length())
	var by := _lbl(before, size, col)
	by.name = "PvAuthorBy"
	row.add_child(by)
	if at >= 0:
		row.add_child(star_icon(float(size), col))
		var sc := _lbl(after, size, col)
		sc.name = "PvAuthorScore"
		row.add_child(sc)
	return row


## A five-pointed star drawn with draw_colored_polygon (no glyph, no texture file), `px` wide, centred on the text line.
static func star_icon(px: float = 11.0, col: Color = STAR_COLOR) -> Control:
	var c := Control.new()
	c.name = "PvStar"
	c.custom_minimum_size = Vector2(px + 1.0, px)
	c.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	c.mouse_filter = Control.MOUSE_FILTER_IGNORE
	c.set_meta("pv_star", true)
	c.draw.connect(func() -> void:
		var ctr := c.size * 0.5
		var ro := minf(c.size.x, c.size.y) * 0.5
		var pts := PackedVector2Array()
		for i in 10:
			var a := -PI / 2.0 + i * PI / 5.0
			pts.append(ctr + Vector2(cos(a), sin(a)) * (ro if i % 2 == 0 else ro * 0.42))
		c.draw_colored_polygon(pts, col))
	return c


## The author line of a normalized source (from the hello's ratings), {} for a built-in.
func author_line_of(src: Dictionary) -> Dictionary:
	var who := _branch_who(_s(src, "branch"))
	return author_line(who, author_rating_of(who, _ratings)) if who != "" else {}


## My own author rating (hello my_author + ratings), {} before the hello / without a team.
func my_rating() -> Dictionary:
	return author_rating_of(_my_author, _ratings) if _my_author != "" else {}


## The `n` most frequent tags of a collection: [[tag, count], …] (count desc, then tag order).
static func top_tags(tags: Variant, n: int = 3, tag_ids: Array = TAGS) -> Array:
	var out: Array = []
	if typeof(tags) != TYPE_DICTIONARY:
		return out
	for t in (tags as Dictionary).keys():
		var c := int((tags as Dictionary)[t])
		if c > 0:
			out.append([str(t), c])
	out.sort_custom(func(a, b):
		if a[1] != b[1]:
			return a[1] > b[1]
		return tag_ids.find(a[0]) < tag_ids.find(b[0]))
	return out.slice(0, n)


## Mirror of proposal-votes.mjs normalizeTags against `tag_ids` (unique, known, sorted).
static func normalize_tags(x: Variant, tag_ids: Array = TAGS) -> Array:
	var seen := {}
	if typeof(x) == TYPE_ARRAY:
		for s in x:
			var t := str(s if s != null else "").strip_edges().to_lower()
			if tag_ids.has(t):
				seen[t] = true
	var out := seen.keys()
	out.sort()
	return out


## effect_source.js sourceLabel ('⎇ ' → 'branch ').
static func source_label(src: Dictionary, compact: bool = false) -> String:
	var b := _s(src, "branch")
	return "branch %s" % (b.trim_prefix("players/") if compact else b)


# ------------------------------------------------------------------ sources

## The provenance of a card (effect_source.js effectSource): a wire card ({effect_id | skill_id | class_id, source}), a
## catalog id, or a ref itself. {} = built-in.
func effect_source(x: Variant) -> Dictionary:
	if x == null:
		return {}
	var id := ""
	if typeof(x) == TYPE_DICTIONARY:
		var d: Dictionary = x
		if d.has("branch") and not d.has("effect_id") and not d.has("skill_id") and not d.has("class_id"):
			return normalize_source(d)
		for k in ["effect_id", "skill_id", "class_id", "id"]:
			id = _s(d, k)
			if id != "":
				break
		if typeof(d.get("source", null)) == TYPE_DICTIONARY:
			var n := normalize_source(d["source"], kind_of_id(id))
			if not n.is_empty():
				return n
	else:
		id = str(x)
	if id == "" or kind_of_id(id) == "":
		return {}
	return _registry.get(id, {})


func set_source(id: String, src: Variant) -> void:
	var n := normalize_source(src, kind_of_id(id))
	if n.is_empty():
		_registry.erase(id)
	else:
		_registry[id] = n


func _tag_ids() -> Array:
	return _tag_list.map(func(t): return str(t["id"]))


func _tag_label(id: String) -> String:
	for t in _tag_list:
		if str(t["id"]) == id:
			return str(t.get("label", id))
	return TAG_LABELS.get(id, id)


func _is_own(key: String, src: Dictionary) -> bool:
	return _own.has(key) or is_mine(src, _me)


## A foreign def became visible (a card, a learned / shared notice, a proposal in sight). Built-ins are ignored.
## → true when it is new this session.
func seen(x: Variant, title: String = "") -> bool:
	var src := {}
	if typeof(x) == TYPE_DICTIONARY and (x as Dictionary).has("branch") and _s(x, "effect_id") == "" and _s(x, "skill_id") == "" and _s(x, "class_id") == "":
		src = normalize_source(x)
	else:
		src = effect_source(x)
	var key := pv_key(src)
	if key == "" or _seen.has(key):
		return false
	var nm := title
	if nm == "" and typeof(x) == TYPE_DICTIONARY:
		nm = _s(x, "name")
	if nm == "":
		nm = _s(src, "name") if _s(src, "name") != "" else _s(src, "id")
	_order += 1
	_seen[key] = {"src": src, "name": nm, "first_at": Time.get_ticks_msec(), "order": _order}
	_render()
	_popup_tick()
	return true


## Keys that still deserve the first-time popup, oldest first.
func popup_candidates() -> Array:
	var ks: Array = []
	for k in _seen.keys():
		if not _mine.has(k) and not _shown.has(k) and not _is_own(k, _seen[k]["src"]):
			ks.append(k)
	ks.sort_custom(func(a, b): return _seen[a]["order"] < _seen[b]["order"])
	return ks


## "Later" (or a vote) for the popup of `key`: not shown again this session; the button keeps pulsing.
func popup_dismiss(key: String) -> void:
	if key != "":
		_shown[key] = true
	if _pop_key == key:
		_close_popup()


func _later(key: String) -> void:
	popup_dismiss(key)
	_render(true)
	_popup_tick()


## Reopen the vote control of a card from its inspect view (a catalog id, a wire card or a ref). → false when that
## card is built-in / mine / of unknown version.
func open_for(x: Variant, title: String = "") -> bool:
	var src := effect_source(x) if not (typeof(x) == TYPE_DICTIONARY and (x as Dictionary).has("branch")) else normalize_source(x)
	var key := pv_key(src)
	if key == "" or _is_own(key, src):
		return false
	if not _seen.has(key):
		_shown[key] = true   # opened by hand: no first-time popup for it afterwards
		seen(src, title)
	_close_popup()
	_show_popup(key, true)
	return true


## True when `x` (catalog id / wire card) is a foreign card I may vote on — the inspect view shows a Vote button.
func can_vote(x: Variant) -> bool:
	var src := effect_source(x)
	var key := pv_key(src)
	return key != "" and not _is_own(key, src)


func my_vote(x: Variant) -> Variant:
	var key := pv_key(effect_source(x))
	return _mine.get(key, null) if key != "" else null


# ------------------------------------------------------------------ WS

## Messages from the peer (NetBridge.message_received): proposal_votes / proposal_vote_saved / *_source notices.
func on_message(m: Dictionary) -> void:
	var kind := _s(m, "kind")
	if kind == "effect_source" or kind == "skill_source" or kind == "class_source":
		var ref0: Variant = m.get("ref", {})
		if typeof(ref0) != TYPE_DICTIONARY:
			return
		var ref: Dictionary = (ref0 as Dictionary).duplicate()
		if kind != "effect_source" and _s(ref, "kind") == "":
			ref["kind"] = "class" if kind == "class_source" else "skill"
		var ev := _s(m, "event")
		var id := ref_id(ref)
		if ev == "learned" and id != "":
			set_source(id, ref)
		if ev != "" and ev != "missing":
			seen(ref)
		return
	if kind == "proposal_votes":
		_mine = m.get("mine", {}) if typeof(m.get("mine", null)) == TYPE_DICTIONARY else {}
		if typeof(m.get("me", null)) == TYPE_DICTIONARY:
			_me = m["me"]
		if typeof(m.get("collections", null)) == TYPE_DICTIONARY:
			_collections = m["collections"]
		if typeof(m.get("ratings", null)) == TYPE_DICTIONARY:
			_ratings = m["ratings"]
		if m.has("my_author"):
			_my_author = _s(m, "my_author")
		_hello_at = Time.get_ticks_msec()
		var tl: Variant = m.get("tags", null)
		if typeof(tl) == TYPE_ARRAY and (tl as Array).size() > 0:
			var out: Array = []
			var re := RegEx.create_from_string("^[a-z0-9_]{1,40}$")
			for t in tl:
				var td: Dictionary = {"id": t} if typeof(t) == TYPE_STRING else (t if typeof(t) == TYPE_DICTIONARY else {})
				var tid := _s(td, "id")
				if re.search(tid) == null:
					continue
				var lab := _s(td, "label")
				out.append({"id": tid, "label": (lab if lab != "" else TAG_LABELS.get(tid, tid)).left(60)})
			if out.size() > 0:
				_tag_list = out
		_apply_review()
		_render(true)
		_popup_tick()
	elif kind == "proposal_vote_saved":
		var key := _s(m, "key")
		if m.get("ok", false) == true:
			if typeof(m.get("mine", null)) == TYPE_DICTIONARY:
				_mine = m["mine"]
			var mv: Variant = _mine.get(key, {})
			var p := _s(mv, "pub") if typeof(mv) == TYPE_DICTIONARY else ""
			_status[key] = {"ok": true, "text": "vote saved to your profile%s" % (" · published" if p == "published" else " · publishing…")}
			if key != "":
				popup_dismiss(key)
		elif key != "":
			if _s(m, "code") == "author":
				_own[key] = true
				popup_dismiss(key)
			_status[key] = {"ok": false, "text": _s(m, "error") if _s(m, "error") != "" else "vote not saved"}
		_render(true)
		_popup_tick()


func _apply_review() -> void:
	for k in _seen.keys():
		var it: Dictionary = _seen[k]
		if not review_flag(_collections.get(k, null)) or it["src"].get("review", false) == true:
			continue
		var s2: Dictionary = (it["src"] as Dictionary).duplicate()
		s2["review"] = true
		it["src"] = s2
		var id := _s(s2, "id")
		if id != "":
			_registry[id] = s2


# ------------------------------------------------------------------ what is on screen

## Every card-like object of the hello / hand payload (hand, archive, class state) — main.js pvInit cards().
func scan_cards() -> void:
	var h: Variant = hand_provider.call()
	if typeof(h) != TYPE_DICTIONARY:
		return
	var hd: Dictionary = h
	for pile in ["hand", "archive"]:
		var arr: Variant = hd.get(pile, [])
		if typeof(arr) == TYPE_ARRAY:
			for c in arr:
				if typeof(c) == TYPE_DICTIONARY:
					seen(c, _s(c, "name"))
	var cs: Variant = hd.get("class_state", null)
	if typeof(cs) == TYPE_DICTIONARY:
		seen(cs, _s(cs, "name"))


static func _json_or(v: Variant, fallback: Variant) -> Variant:
	if typeof(v) != TYPE_STRING or str(v) == "":
		return fallback
	var p: Variant = JSON.parse_string(str(v))
	return p if p != null else fallback


func _me_peer() -> Dictionary:
	var me_id: String = my_peer_id_provider.call()
	var ps: Variant = peers_provider.call()
	if me_id == "" or typeof(ps) != TYPE_ARRAY:
		return {}
	for p in ps:
		if typeof(p) == TYPE_DICTIONARY and _s(p, "peer_id") == me_id:
			return p
	return {}


## My hero's snapshot lists the other teams' GameModels proposals (gm_proposals_json) — main.js gmProposalRefs.
func gm_refs() -> Array:
	var a: Variant = _json_or(_me_peer().get("gm_proposals_json", ""), [])
	return a if typeof(a) == TYPE_ARRAY else []


static func gm_vote_ref(r: Dictionary) -> Dictionary:
	var o := r.duplicate()
	o["kind"] = "gamemodels"
	if _s(r, "repo") == "":
		o["repo"] = REPOS["gamemodels"]
	return o


func _ref_of_unit(e: Dictionary, refs: Array, ids: Array) -> Dictionary:
	var own: Variant = _json_or(e.get("proposal_ref_json", ""), null)
	if typeof(own) == TYPE_DICTIONARY:
		return own
	for k in ids:
		var v := _s(e, k)
		if v == "":
			continue
		for r in refs:
			if typeof(r) == TYPE_DICTIONARY and _s(r, "id") == v:
				return r
		return {}
	return {}


## Seeing a proposal entry keeps it in my profile: one gm_met per proposal version per session (main.js gmMet).
func gm_met(r: Dictionary, title: String) -> void:
	var id := _s(r, "id")
	if id == "":
		return
	var b := _s(r, "branch")
	if b == "": b = _s(r, "commit")
	if b == "": b = _s(r, "sha256")
	var key := "%s:%s" % [id, b]
	if _gm_met_sent.has(key):
		return
	_gm_met_sent[key] = true
	var ref := {}
	for k in ["repo", "branch", "commit", "sha256", "ns", "author", "bundle"]:
		if r.has(k):
			ref[k] = r[k]
	send_requested.emit("gm_met", {"id": id, "name": title if title != "" else id, "ref": ref})


static func _at(e: Dictionary) -> Variant:
	var q: Variant = e.get("tile_q", null)
	var r: Variant = e.get("tile_r", null)
	if (typeof(q) != TYPE_INT and typeof(q) != TYPE_FLOAT) or (typeof(r) != TYPE_INT and typeof(r) != TYPE_FLOAT):
		return null
	if float(q) != floorf(float(q)) or float(r) != floorf(float(r)):
		return null
	return Vector2i(int(q), int(r))


## main.js gmProposalTick: in sight = met; a monster within 2 of me with life > 0 = its vote.
func gm_tick() -> void:
	var refs := gm_refs()
	if refs.is_empty():
		return
	var me_at: Variant = _at(_me_peer())
	if me_at == null:
		return
	var ps: Variant = peers_provider.call()
	if typeof(ps) != TYPE_ARRAY:
		return
	for e in ps:
		if typeof(e) != TYPE_DICTIONARY:
			continue
		var r := _ref_of_unit(e, refs, ["npc_id", "creature_id"])
		var at: Variant = _at(e)
		if not r.is_empty() and at != null and Hex.distance(me_at, at) <= HERO_SIGHT_RADIUS:
			gm_met(r, _s(e, "name"))
	for e in ps:
		if typeof(e) != TYPE_DICTIONARY or _s(e, "npc_id") != "":
			continue
		var r := {}
		for x in refs:
			if typeof(x) == TYPE_DICTIONARY and _s(e, "creature_id") != "" and _s(x, "id") == _s(e, "creature_id"):
				r = x
				break
		var at: Variant = _at(e)
		var life: Variant = e.get("life", 0)
		if not r.is_empty() and float(life if life != null else 0) > 0 and at != null and Hex.distance(me_at, at) <= MONSTER_VOTE_RADIUS:
			seen(gm_vote_ref(r), _s(e, "name"))


## A click on a unit's hex = the browser's talk (main.js gmProposalMet): a proposed NPC asks for a vote.
func met_at(h: Vector2i) -> bool:
	var ps: Variant = peers_provider.call()
	if typeof(ps) != TYPE_ARRAY:
		return false
	var refs := gm_refs()
	for e in ps:
		if typeof(e) != TYPE_DICTIONARY:
			continue
		var at: Variant = _at(e)
		if at == null or at != h:
			continue
		var r := _ref_of_unit(e, refs, ["npc_id"])
		if not r.is_empty():
			gm_met(r, _s(e, "name"))
			seen(gm_vote_ref(r), _s(e, "name"))
			return true
	return false


# ------------------------------------------------------------------ UI

static func _box(bg: Color, border: Color) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.set_corner_radius_all(8)
	sb.set_content_margin_all(8)
	sb.border_color = border
	sb.set_border_width_all(1)
	return sb


static func _lbl(text: String, size: int = 12, col: Color = Color(0.91, 0.89, 1.0), wrap: bool = false) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", col)
	if wrap:
		# an autowrapped Label has no minimum width: let it fill its row (VBox / expanding HBox child)
		l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return l


static func _local_time(iso: String) -> String:
	if iso == "":
		return ""
	var t := Time.get_unix_time_from_datetime_string(iso)
	if t <= 0:
		return iso
	var bias := int(Time.get_time_zone_from_system().get("bias", 0))
	return Time.get_datetime_string_from_unix_time(t + bias * 60, true)


## One vote control for a normalized foreign source. `extra`: buttons appended to the slider row (popup: Later).
func vote_control(src: Dictionary, title: String = "", extra: Array = []) -> VBoxContainer:
	var key := pv_key(src)
	var box := VBoxContainer.new()
	box.name = "PvItem"
	box.set_meta("pv_key", key)
	box.add_theme_constant_override("separation", 3)
	var mine: Variant = _mine.get(key, null) if key != "" else null
	var head := HFlowContainer.new()
	head.add_child(_lbl(title if title != "" else (_s(src, "name") if _s(src, "name") != "" else _s(src, "id")), 12, Color(1, 1, 1)))
	var badge := source_label(src, true)
	if src.get("custom", false) == true: badge += " · custom"
	var vd := _s(src, "verdict")
	if vd != "": badge += " · " + str(VERDICT_LABEL.get(vd, vd))
	if src.get("review", false) == true: badge += " · needs rework — not playable"
	var bl := _lbl(badge, 11, Color(0.62, 0.82, 1.0))
	bl.tooltip_text = "Player %s — from %s branch %s%s" % [_s(src, "kind"), _s(src, "repo"), _s(src, "branch"), ("\nauthor: " + _s(src, "author")) if _s(src, "author") != "" else ""]
	head.add_child(bl)
	var al := author_line_of(src)
	if not al.is_empty():
		head.add_child(author_row(al))
	var col: Variant = _collections.get(key, null) if key != "" else null
	if typeof(col) == TYPE_DICTIONARY and int(_num(col, "n") if not is_nan(_num(col, "n")) else 0.0) > 0:
		var cd: Dictionary = col
		var n := int(_num(cd, "n"))
		var mean: Variant = cd.get("mean", null)
		var mean_s := ""
		if mean != null:
			var mf := float(mean)
			mean_s = str(int(mf)) if mf == floorf(mf) else str(snappedf(mf, 0.01))
			if mf > 0: mean_s = "+" + mean_s
		head.add_child(_lbl(" · players %s (%d)" % [mean_s, n], 11, Color(0.74, 0.71, 1.0)))
		if review_flag(cd):
			var r := _lbl(REWORK_TEXT, 11, Color(1.0, 0.61, 0.36))
			r.name = "PvRework"
			r.tooltip_text = "%d test votes, mean %s (≤ %d): this version needs rework and is not played until its author pushes a new version (which starts at 0 votes)" % [n, mean_s, REVIEW_MEAN_MAX]
			head.add_child(r)
		elif publishable_flag(cd):
			var pos := int(_num(cd, "positive"))
			var pct := int(round(float(pos) / n * 100.0))
			var r := _lbl("%s (%d votes, %d %% positive)" % [PUBLISHABLE_TEXT, n, pct], 11, Color(0.48, 1.0, 0.61))
			r.name = "PvPublishable"
			r.tooltip_text = "%d of %d test votes positive (> %d %%): the author may merge it to main (or open a patch)" % [pos, n, int(round(PUBLISH_POSITIVE_SHARE * 100))]
			head.add_child(r)
		var top := top_tags(cd.get("tags", {}), 3, _tag_ids())
		if top.size() > 0:
			var parts: Array = top.map(func(gc): return "%s ×%d" % [_tag_label(gc[0]), gc[1]])
			var tl := _lbl("tags: " + " · ".join(PackedStringArray(parts)), 11, Color(0.85, 0.83, 0.95))
			tl.name = "PvTopTags"
			head.add_child(tl)
	box.add_child(head)
	if key == "":
		box.add_child(_lbl("version unknown (no sha256 / commit) — cannot vote yet", 11, Color(0.8, 0.8, 0.85), true))
		return box
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 6)
	row.add_child(_lbl(str(VALUE_MIN), 11))
	var slider := HSlider.new()
	slider.name = "PvSlider"
	slider.min_value = VALUE_MIN
	slider.max_value = VALUE_MAX
	slider.step = 1
	slider.value = float(mine.get("value", 0)) if typeof(mine) == TYPE_DICTIONARY else 0.0
	slider.tooltip_text = "%d … +%d" % [VALUE_MIN, VALUE_MAX]
	slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	slider.custom_minimum_size = Vector2(110, 20)
	row.add_child(slider)
	row.add_child(_lbl("+%d" % VALUE_MAX, 11))
	var val := _lbl("0", 12)
	val.name = "PvValue"
	val.autowrap_mode = TextServer.AUTOWRAP_OFF
	val.custom_minimum_size = Vector2(24, 0)
	val.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	row.add_child(val)
	var save := Button.new()
	save.name = "PvSave"
	save.text = "Change vote" if typeof(mine) == TYPE_DICTIONARY else "Vote"
	row.add_child(save)
	for b in extra:
		row.add_child(b)
	var ta := TextEdit.new()
	ta.name = "PvComment"
	ta.custom_minimum_size = Vector2(0, 40)
	ta.add_theme_font_size_override("font_size", 12)
	ta.wrap_mode = TextEdit.LINE_WRAPPING_BOUNDARY
	ta.text = _s(mine, "comment") if typeof(mine) == TYPE_DICTIONARY else ""
	# tags (ruling 6): toggle chips, my saved tags pre-selected
	var picked := {}
	for t in normalize_tags(mine.get("tags", []) if typeof(mine) == TYPE_DICTIONARY else [], _tag_ids()):
		picked[t] = true
	var tag_row := HFlowContainer.new()
	tag_row.name = "PvTags"
	for t in _tag_list:
		var tb := Button.new()
		var tid := str(t["id"])
		tb.text = str(t.get("label", tid))
		tb.toggle_mode = true
		tb.button_pressed = picked.has(tid)
		tb.set_meta("pv_tag", tid)
		tb.add_theme_font_size_override("font_size", 11)
		tb.toggled.connect(func(on: bool): _toggle_tag(picked, tid, on))
		tag_row.add_child(tb)
	var msg := _lbl("", 11, Color(0.85, 0.85, 0.9), true)
	msg.name = "PvMsg"
	var refresh := func():
		var v := int(round(slider.value))
		val.text = fmt_val(v)
		val.add_theme_color_override("font_color", Color(1, 0.48, 0.48) if v < 0 else Color(0.48, 1, 0.61) if v > 0 else Color(0.91, 0.89, 1.0))
		var need := comment_needed(v, ta.text)
		ta.placeholder_text = "Required for a minus vote: what is wrong with it?" if v < 0 else "Comment (optional)"
		ta.add_theme_color_override("background_color", Color(0.25, 0.08, 0.08) if need else Color(0.05, 0.05, 0.09))
		save.disabled = need
		var st: Variant = _status.get(key, null)
		var err: bool = typeof(st) == TYPE_DICTIONARY and st.get("ok", true) == false
		msg.add_theme_color_override("font_color", Color(1, 0.48, 0.48) if err else Color(0.85, 0.85, 0.9))
		msg.text = "A minus vote needs a comment." if need else (str(st.get("text", "")) if typeof(st) == TYPE_DICTIONARY else "")
	slider.value_changed.connect(func(_v): refresh.call())
	ta.text_changed.connect(func():
		if ta.text.length() > COMMENT_MAX:
			ta.text = ta.text.left(COMMENT_MAX)
			ta.set_caret_column(ta.get_line(ta.get_line_count() - 1).length())
		refresh.call())
	save.pressed.connect(func():
		var v := int(round(slider.value))
		if comment_needed(v, ta.text):
			refresh.call()
			return
		_status[key] = {"ok": true, "text": "saving…"}
		send_requested.emit("proposal_vote", {"ref": src, "value": v, "comment": ta.text.strip_edges().left(COMMENT_MAX), "tags": normalize_tags(picked.keys(), _tag_ids())})
		refresh.call())
	box.add_child(row)
	box.add_child(tag_row)
	box.add_child(ta)
	box.add_child(msg)
	if typeof(mine) == TYPE_DICTIONARY:
		var md: Dictionary = mine
		var my_tags := normalize_tags(md.get("tags", []), _tag_ids())
		var tag_txt := (" [%s]" % ", ".join(PackedStringArray(my_tags.map(func(g): return _tag_label(g))))) if my_tags.size() > 0 else ""
		var pub := _s(md, "pub") if _s(md, "pub") != "" else "saved"
		var ml := _lbl("your vote %s%s · %s · %s" % [fmt_val(int(md.get("value", 0))), tag_txt, _local_time(_s(md, "at")), PUB_TEXT.get(pub, PUB_TEXT["saved"])], 11,
			Color(0.48, 1, 0.61) if pub == "published" else Color(1, 0.77, 0.42) if pub == "pending" else Color(0.74, 0.71, 1.0), true)
		ml.name = "PvMine"
		if _s(md, "pub_error") != "":
			ml.tooltip_text = _s(md, "pub_error")
		box.add_child(ml)
	refresh.call()
	return box


static func _toggle_tag(picked: Dictionary, tid: String, on: bool) -> void:
	if on:
		picked[tid] = true
	else:
		picked.erase(tid)


func _close_popup() -> void:
	if _pop != null:
		_pop.visible = false
		for c in _pop_box.get_children():
			_pop_box.remove_child(c)
			c.queue_free()
	_pop_key = ""
	_pop_reopen = false


func _popup_tick() -> void:
	if _pop == null:
		return
	if _pop_key != "" and not _pop_reopen and (_mine.has(_pop_key) or (_seen.has(_pop_key) and _is_own(_pop_key, _seen[_pop_key]["src"]))):
		_shown[_pop_key] = true
		_close_popup()
	if _pop_key != "":
		return
	if _hello_at == 0 and Time.get_ticks_msec() - _init_at < HELLO_WAIT_MS:
		return   # wait for my votes first
	var q := popup_candidates()
	if q.is_empty():
		return
	_show_popup(q[0], false)


func _show_popup(key: String, reopen: bool) -> void:
	var it: Dictionary = _seen[key]
	_pop_key = key
	_pop_reopen = reopen
	var q := popup_candidates()
	var h := HBoxContainer.new()
	var k := _s(it["src"], "kind")
	h.add_child(_lbl(("New player-made %s in testing — your vote −6 … +6" % (k if k != "" else "card")) if not reopen else ("Player-made %s in testing — vote −6 … +6" % (k if k != "" else "card")), 13, Color(1, 1, 1), true))
	var more := q.size() - (0 if reopen or not q.has(key) else 1)
	if more > 0 and not reopen:
		var ml := _lbl("+%d more" % more, 11, Color(0.8, 0.8, 0.85))
		ml.name = "PvMore"
		h.add_child(ml)
	_pop_box.add_child(h)
	var later := Button.new()
	later.name = "PvLater"
	later.text = "Close" if reopen else "Later"
	later.tooltip_text = "Vote later from the Test votes button"
	later.pressed.connect(func():
		if reopen:
			_close_popup()
			_popup_tick()
		else:
			_later(key))
	_pop_box.add_child(vote_control(it["src"], str(it["name"]), [later]))
	_pop.visible = true   # NOT focused: the planning hotkeys stay with the game until the player clicks in
	_pop.reset_size()
	_fit_popup()


## Autowrapped labels know their height only after a layout pass: shrink the popup again then (Hud._fit_object_card).
func _fit_popup() -> void:
	if not is_inside_tree():
		return
	for i in range(2):
		await get_tree().process_frame
	if _pop != null and _pop.visible:
		_pop.reset_size()


func _visible_keys() -> Array:
	var ks: Array = []
	for k in _seen.keys():
		if not _is_own(k, _seen[k]["src"]):
			ks.append(k)
	return ks


func pending_count() -> int:
	return _visible_keys().filter(func(k): return not _mine.has(k)).size()


func button_text() -> String:
	var p := pending_count()
	return "Test votes%s" % (" (%d)" % p if p > 0 else "")


func _render(force: bool = false) -> void:
	if _btn == null:
		return
	var keys := _visible_keys()
	var pending := pending_count()
	_btn.visible = keys.size() > 0
	_btn.text = button_text()
	_btn.tooltip_text = ("%d player-made card(s) you are testing still need your vote" % pending) if pending > 0 else "player-made cards you tested — your votes"
	_pulse(pending > 0)
	if not _panel.visible:
		return
	# Rebuild only when the list / my votes / statuses change (keeps slider + comment edits alive).
	var sig := JSON.stringify([keys, _mine, _status, _collections, _ratings])
	if not force and sig == _sig:
		return
	var f := get_viewport().gui_get_focus_owner() if is_inside_tree() else null
	if not force and f != null and _panel.is_ancestor_of(f):
		return   # do not yank a control the player is using
	_sig = sig
	for c in _panel_box.get_children():
		_panel_box.remove_child(c)
		c.queue_free()
	_panel_box.add_child(_lbl("Player-made cards in testing — vote −6 … +6", 13, Color(1, 1, 1), true))
	var items := keys.duplicate()
	items.sort_custom(func(a, b):
		var ma := 1 if _mine.has(a) else 0
		var mb := 1 if _mine.has(b) else 0
		if ma != mb:
			return ma < mb
		return _seen[a]["order"] < _seen[b]["order"])
	for k in items:
		_panel_box.add_child(HSeparator.new())
		_panel_box.add_child(vote_control(_seen[k]["src"], str(_seen[k]["name"])))


func _pulse(on: bool) -> void:
	if on and _btn_tween == null and is_inside_tree():
		_btn_tween = create_tween().set_loops()
		_btn_tween.tween_property(_btn, "modulate", Color(1.35, 1.25, 1.6), 0.8)
		_btn_tween.tween_property(_btn, "modulate", Color(1, 1, 1), 0.8)
	elif not on and _btn_tween != null:
		_btn_tween.kill()
		_btn_tween = null
		_btn.modulate = Color(1, 1, 1)


## State for checks (godot/tools/pv_check.gd).
func popup_key() -> String:
	return _pop_key


func popup_node() -> PanelContainer:
	return _pop


func panel_node() -> PanelContainer:
	return _panel


func button_node() -> Button:
	return _btn
