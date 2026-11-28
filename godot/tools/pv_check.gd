extends SceneTree
## Headless check of the Godot proposal-vote panel (scripts/ProposalVotes.gd, parity of game/js/proposal_vote_ui.js).
##   1. pure helpers vs the browser's answers (fixture from game/tools/pv-godot-fixture.mjs, optional arg);
##   2. behaviour: wait for the hello, first-time popup + "+N more", Later, minus vote needs a comment, tags, the WS
##      messages sent, saved / author refusal, own cards, collection header texts, source notices, reopen from an
##      inspect view, GameModels proposals from the peers payload (monster within 2, NPC click, gm_met).
## Run (no display needed):
##   godot --headless --path godot -s tools/pv_check.gd -- [fixture.json]
## → "all pv checks passed (N)" / exit 1 on a failure.

const PV := preload("res://scripts/ProposalVotes.gd")
const SHA := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const SHA2 := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
const COMMIT := "cccccccccccccccccccccccccccccccccccccccc"

var fails := 0
var n := 0
# providers read members (a lambda captures a local by value: reassigning it would not reach ProposalVotes)
var hand := {}
var peers: Array = []


func ok(cond: bool, msg: String) -> void:
	n += 1
	if not cond:
		fails += 1
		print("FAIL ", msg)


static func _canon(x: Variant) -> Variant:
	# JSON numbers come back as floats: whole floats → ints, recursively
	if typeof(x) == TYPE_FLOAT and x == floorf(x):
		return int(x)
	if typeof(x) == TYPE_ARRAY:
		return (x as Array).map(func(e): return _canon(e))
	if typeof(x) == TYPE_DICTIONARY:
		var o := {}
		for k in (x as Dictionary).keys():
			o[k] = _canon(x[k])
		return o
	return x


static func _norm_eq(a: Variant, b: Variant) -> bool:
	return JSON.stringify(_canon(a), "", true) == JSON.stringify(_canon(b), "", true)


func _find(node: Node, nm: String) -> Node:
	if node.name == nm or String(node.name).begins_with(nm + "@") or String(node.name).begins_with("@" + nm):
		return node
	for c in node.get_children():
		var f := _find(c, nm)
		if f != null:
			return f
	return null


## Every node under `node` carrying meta `meta` (sibling names get renamed by Godot, metas do not).
func _with_meta(node: Node, meta: String, out: Array) -> Array:
	if node.has_meta(meta):
		out.append(node)
	for c in node.get_children():
		_with_meta(c, meta, out)
	return out


func _texts(node: Node, out: Array) -> Array:
	if node is Label:
		out.append((node as Label).text)
	if node is Button:
		out.append((node as Button).text)
	for c in node.get_children():
		_texts(c, out)
	return out


func _fixture(path: String) -> void:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		ok(false, "fixture %s unreadable" % path)
		return
	var fx: Dictionary = JSON.parse_string(f.get_as_text())
	for c in fx["sources"]:
		var nrm := PV.normalize_source(c["ref"])
		var got: Variant = null
		if not nrm.is_empty():
			got = {}
			for k in ["repo", "branch", "commit", "sha256", "author", "verdict", "id", "kind", "ns", "review", "custom"]:
				got[k] = nrm.get(k, null)
		ok(_norm_eq(got, c["norm"]), "normalize_source %s\n  gd %s\n  js %s" % [JSON.stringify(c["ref"]), JSON.stringify(got), JSON.stringify(c["norm"])])
		var key := PV.pv_key(nrm)
		ok((key if key != "" else null) == c["key"], "pv_key %s: gd %s js %s" % [JSON.stringify(c["ref"]), key, c["key"]])
	for c in fx["mine"]:
		ok(PV.is_mine(c["src"], c["me"]) == c["mine"], "is_mine %s = %s" % [JSON.stringify(c["src"]), c["mine"]])
	for c in fx["flags"]:
		ok(PV.review_flag(c["c"]) == c["rework"] and PV.publishable_flag(c["c"]) == c["publishable"], "flags %s" % JSON.stringify(c))
	for c in fx["top"]:
		ok(_norm_eq(PV.top_tags(c["tags"]), c["top"]), "top_tags %s: gd %s js %s" % [JSON.stringify(c["tags"]), JSON.stringify(PV.top_tags(c["tags"])), JSON.stringify(c["top"])])
	for c in fx["norm_tags"]:
		ok(_norm_eq(PV.normalize_tags(c["in"]), c["out"]), "normalize_tags %s" % JSON.stringify(c["in"]))
	for c in fx["slugs"]:
		ok(PV.handle_slug(c["in"]) == c["out"], "handle_slug %s: gd %s js %s" % [c["in"], PV.handle_slug(c["in"]), c["out"]])
	var t: Dictionary = fx["texts"]
	ok("⚑ " + PV.REWORK_TEXT == t["rework"] and "✓ " + PV.PUBLISHABLE_TEXT == t["publishable"], "flag texts = browser minus the glyph")
	ok(_norm_eq(PV.TAGS, t["tags"]) and _norm_eq(PV.TAG_LABELS, t["tag_labels"]), "tag list + labels = browser")
	ok(_norm_eq([PV.VALUE_MIN, PV.VALUE_MAX, PV.COMMENT_MAX, PV.REVIEW_MIN_VOTES, PV.REVIEW_MEAN_MAX, PV.PUBLISH_MIN_VOTES, PV.PUBLISH_POSITIVE_SHARE], t["limits"]), "limits = browser")


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() > 0:
		_fixture(args[0])
	else:
		print("(no fixture: run game/tools/pv-godot-fixture.mjs for the browser parity part)")

	var sent: Array = []
	var pv = PV.new()
	pv.hand_provider = func() -> Dictionary: return hand
	pv.peers_provider = func() -> Array: return peers
	pv.my_peer_id_provider = func() -> String: return "me"
	pv.send_requested.connect(func(kind: String, payload: Dictionary): sent.append([kind, payload]))
	var host := Control.new()
	host.size = Vector2(1600, 1000)
	get_root().add_child(host)
	host.add_child(pv)
	await process_frame

	var fire := {"repo": "chaosD6-Effects", "branch": "players/ana/fire-whip", "id": "effect_fire_whip", "sha256": SHA, "commit": COMMIT, "name": "Fire Whip"}
	var frost := {"repo": "chaosD6-Effects", "branch": "players/bo/frost", "id": "effect_frost", "sha256": SHA, "name": "Frost"}
	var k_fire := PV.pv_key(PV.normalize_source(fire))
	var k_frost := PV.pv_key(PV.normalize_source(frost))
	ok(k_fire == "chaosD6-Effects|players/ana/fire-whip|effect_fire_whip|" + SHA, "key " + k_fire)

	# built-ins / unknown versions are ignored
	ok(not pv.seen({"id": "effect_fireball", "branch": "main"}), "built-in ignored")
	ok(not pv.seen({"id": "effect_q", "branch": "players/ana/q", "commit": "abc1234"}), "short commit = unknown version ignored")
	# a hand card carrying its source; the popup waits for the hello (my votes) first
	hand = {"hand": [{"card_id": "c1", "effect_id": "effect_fire_whip", "name": "Fire Whip", "source": fire}], "archive": []}
	pv.scan_cards()
	ok(pv.button_node().visible and pv.button_text() == "Test votes (1)", "button after a foreign hand card: " + pv.button_text())
	pv._popup_tick()
	ok(not pv.popup_node().visible, "popup waits for the hello")
	# hello: my votes on another card, me, collections, tags
	var cols := {}
	cols[k_fire] = {"n": 12, "mean": 2.5, "positive": 9, "tags": {"fun": 5, "overpowered": 2, "weak": 2, "buggy": 1}}
	cols[k_frost] = {"n": 11, "mean": -4, "positive": 1, "tags": {}}
	pv.on_message({"kind": "proposal_votes", "mine": {}, "me": {"voter": "z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH", "handles": ["Moonblade", "MoonGuard"]}, "collections": cols,
		"tags": PV.TAGS.map(func(id): return {"id": id, "label": PV.TAG_LABELS[id]})})
	ok(pv.popup_node().visible and pv.popup_key() == k_fire, "popup for the first foreign card after the hello")
	var pt := " | ".join(PackedStringArray(_texts(pv.popup_node(), [])))
	ok(pt.contains("New player-made effect in testing — your vote −6 … +6"), "popup title: " + pt.left(200))
	ok(pt.contains("publishable (12 votes, 75 % positive)"), "publishable header: " + pt.left(400))
	ok(pt.contains("tags: Fun ×5 · Overpowered ×2 · Weak ×2"), "top 3 tags (ties in tag order)")
	ok(pt.contains("players +2.5 (12)"), "players mean (n)")
	ok(pt.contains("branch ana/fire-whip"), "source badge as words")
	# a second card queues: "+1 more" only when the popup is rebuilt; the queue order is first-seen
	pv.on_message({"kind": "effect_source", "event": "learned", "ref": frost})
	ok(pv.can_vote("effect_frost"), "learned notice registers the source (inspect view Vote button)")
	ok(pv.popup_candidates() == [k_fire, k_frost], "queue oldest first")
	# minus vote needs a comment
	var pop := pv.popup_node()
	var slider: HSlider = _find(pop, "PvSlider")
	var save: Button = _find(pop, "PvSave")
	var ta: TextEdit = _find(pop, "PvComment")
	var msg: Label = _find(pop, "PvMsg")
	ok(slider != null and save != null and ta != null and msg != null, "vote control parts")
	slider.value = -2
	ok(save.disabled and msg.text == "A minus vote needs a comment.", "minus without comment: Vote disabled + message")
	ok(ta.placeholder_text == "Required for a minus vote: what is wrong with it?", "placeholder for a minus vote")
	ta.text = "  damage too high  "
	ta.text_changed.emit()
	ok(not save.disabled and msg.text == "", "comment given: Vote enabled")
	var chips := _with_meta(pop, "pv_tag", [])
	ok(chips.size() == PV.TAGS.size(), "one chip per tag (%d)" % chips.size())
	for c in chips:
		if String(c.get_meta("pv_tag", "")) in ["overpowered", "buggy"]:
			(c as Button).button_pressed = true
	save.pressed.emit()
	ok(sent.size() == 1 and sent[0][0] == "proposal_vote", "proposal_vote sent")
	if sent.size() == 1:
		var p: Dictionary = sent[0][1]
		ok(int(p["value"]) == -2 and p["comment"] == "damage too high" and _norm_eq(p["tags"], ["buggy", "overpowered"]) and PV.pv_key(PV.normalize_source(p["ref"])) == k_fire,
			"vote payload %s" % JSON.stringify(p))
	ok(msg.text == "saving…", "saving… status")
	# saved → popup closes, next one opens with my vote counted
	var mine := {}
	mine[k_fire] = {"value": -2, "comment": "damage too high", "tags": ["buggy", "overpowered"], "at": "2026-11-28T10:00:00.000Z", "pub": "saved"}
	pv.on_message({"kind": "proposal_vote_saved", "ok": true, "key": k_fire, "mine": mine})
	ok(pv.popup_key() == k_frost, "after the vote the next card's popup opens (%s)" % pv.popup_key())
	pt = " | ".join(PackedStringArray(_texts(pv.popup_node(), [])))
	ok(pt.contains("needs rework — not playable"), "needs rework header for mean ≤ −3, n ≥ 10")
	ok(pv.button_text() == "Test votes (1)", "pending count after a vote: " + pv.button_text())
	# Later: not asked again this session
	var later: Button = _find(pv.popup_node(), "PvLater")
	ok(later != null and later.text == "Later", "Later button")
	later.pressed.emit()
	ok(not pv.popup_node().visible and pv.popup_candidates().is_empty(), "Later closes; not asked again")
	# the panel lists both, unvoted first; my vote line
	pv.button_node().pressed.emit()
	ok(pv.panel_node().visible, "panel opens from the button")
	var items := _with_meta(pv.panel_node(), "pv_key", [])
	ok(items.size() == 2 and String(items[0].get_meta("pv_key")) == k_frost, "panel: unvoted first (%d)" % items.size())
	var panel_t := " | ".join(PackedStringArray(_texts(pv.panel_node(), [])))
	ok(panel_t.contains("your vote -2 [Buggy / does not work, Overpowered]") and panel_t.contains("saved — publishing in the background"), "my vote line: " + panel_t.left(600))
	ok(panel_t.contains("Change vote"), "voted card: Change vote")
	# reopen from an inspect view
	ok(pv.open_for("effect_frost", "Frost") and pv.popup_node().visible and _find(pv.popup_node(), "PvLater").text == "Close", "open_for: popup with Close")
	_find(pv.popup_node(), "PvLater").pressed.emit()
	ok(not pv.popup_node().visible, "Close closes")
	# my own card: no control; the author refusal hides it too
	ok(not pv.seen({"repo": "chaosD6-Skills", "branch": "players/moonguard/dodge2", "id": "skill_dodge2", "sha256": SHA}) or pv.button_text() == "Test votes (1)", "own card (team handle) not counted")
	ok(not pv.can_vote({"skill_id": "skill_dodge2", "source": {"branch": "players/moonguard/dodge2", "sha256": SHA}}), "own card: no inspect Vote button")
	var odd := {"repo": "chaosD6-Classes", "branch": "players/zed/seer", "id": "class_seer", "commit": COMMIT}
	var k_odd := PV.pv_key(PV.normalize_source(odd))
	hand = {"hand": [], "class_state": {"class_id": "class_seer", "name": "Seer", "source": odd}}
	pv.scan_cards()
	ok(pv.button_text() == "Test votes (2)", "class_state source seen: " + pv.button_text())
	pv.on_message({"kind": "proposal_vote_saved", "ok": false, "key": k_odd, "code": "author", "error": "you published this class"})
	ok(pv.button_text() == "Test votes (1)", "author refusal: hidden (%s)" % pv.button_text())
	# GameModels proposals from the peers payload
	var mon := {"id": "mon_ash_wolf", "branch": "players/ember/ash-wolf", "sha256": SHA2, "ns": "z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK"}
	var npc := {"id": "npc_old_tom", "branch": "players/ember/old-tom", "sha256": SHA2}
	peers = [{"peer_id": "me", "tile_q": 0, "tile_r": 0, "gm_proposals_json": JSON.stringify([mon, npc])},
		{"peer_id": "w1", "name": "Ash Wolf", "creature_id": "mon_ash_wolf", "tile_q": 3, "tile_r": 0, "life": 3},
		{"peer_id": "t1", "name": "Old Tom", "npc_id": "npc_old_tom", "tile_q": 1, "tile_r": 1, "proposal_ref_json": JSON.stringify(npc)}]
	sent.clear()
	pv.gm_tick()
	ok(sent.size() == 2 and sent.all(func(s): return s[0] == "gm_met"), "in sight: gm_met for both (%s)" % JSON.stringify(sent))
	ok(pv.button_text() == "Test votes (1)", "monster at 3 hexes: no vote yet")
	peers[1]["tile_q"] = 2
	pv.gm_tick()
	ok(pv.button_text() == "Test votes (2)" and sent.size() == 2, "monster within 2: asked once, gm_met once (%s)" % pv.button_text())
	ok(pv.met_at(Vector2i(1, 1)) and pv.button_text() == "Test votes (3)", "click on the NPC's hex = talk: asked")
	ok(not pv.met_at(Vector2i(5, 5)), "empty hex: nothing")
	var gm_key := PV.pv_key(PV.normalize_source(PV.gm_vote_ref(mon)))
	ok(gm_key == "chaosD6-GameModels|players/ember/ash-wolf|mon_ash_wolf|" + SHA2, "GameModels vote key " + gm_key)

	print("%d of %d pv check(s) FAILED" % [fails, n] if fails > 0 else "all pv checks passed (%d)" % n)
	quit(1 if fails > 0 else 0)
