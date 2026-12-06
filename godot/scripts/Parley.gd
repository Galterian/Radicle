extends Control
## Talk card + parley popups — parity of game/js/main.js (talkableUnit / openTalk / talkCardOf / parleyAsk) for the
## Phase C talk (user 2026-11-29): a click on a villager, a unit I lead (commands "Hold the line!" / "Full back!" /
## "Follow my lead!") or another player's friendly hero (raid invite / "I am searching for …" / a trade) opens its card;
## the peer (peer.mjs talkMenuMsg / unitTalkMenu) sends the topics, a click sends {kind:'talk', npc, topic}.
## Another hero's question to ME arrives as {kind:'parley_ask', id, ask, text, yes, no}: a popup with the two answers
## → {kind:'parley_reply', id, yes}. Balloons ({kind:'banter', lines}) go to the HUD log. Hud.gd builds it like
## ProposalVotes (providers for the peers / my peer id); Game.gd forwards every WS message and the hex clicks.

signal send_requested(kind: String, payload: Dictionary)
signal log_requested(text: String)

const CARD_W := 360.0
const POP_W := 420.0

var peers_provider: Callable = func() -> Array: return []
var my_peer_id_provider: Callable = func() -> String: return ""

var talk: Dictionary = {}          # the open card's last `talk` message ({} = closed)
var talk_npc := ""                 # the unit whose card is open
var asks: Dictionary = {}          # popup id → its message
var _card: PanelContainer = null
var _card_box: VBoxContainer = null
var _pop: PanelContainer = null
var _pop_box: VBoxContainer = null
var _refresh_t := 0.0
## The village Dragon's stash (2026-11-30, main.js stashPopup): a talk message with `stash` {mode, v, village, dragon,
## cards:[{dep?, kind, id, name, card}]} opens the list; a click sends {kind:'stash_move', npc, op, card | dep}.
var stash: Dictionary = {}         # the open stash popup's list ({} = closed)
var stash_npc := ""
var _stash: PanelContainer = null
var _stash_box: VBoxContainer = null


func _ready() -> void:
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	_card = PanelContainer.new()
	_card.name = "TalkCard"
	_card.set_anchors_preset(Control.PRESET_TOP_LEFT)
	_card.custom_minimum_size = Vector2(CARD_W, 0)
	_card.add_theme_stylebox_override("panel", _box(Color(0.07, 0.09, 0.13, 0.95), Color(0.48, 0.65, 0.85)))
	_card.visible = false
	add_child(_card)
	_card_box = VBoxContainer.new()
	_card.add_child(_card_box)
	_pop = PanelContainer.new()
	_pop.name = "ParleyPopup"
	_pop.set_anchors_preset(Control.PRESET_CENTER_TOP)
	_pop.custom_minimum_size = Vector2(POP_W, 0)
	_pop.add_theme_stylebox_override("panel", _box(Color(0.06, 0.07, 0.12, 0.96), Color(1.0, 0.84, 0.43)))
	_pop.visible = false
	add_child(_pop)
	_pop_box = VBoxContainer.new()
	_pop.add_child(_pop_box)
	_stash = PanelContainer.new()
	_stash.name = "StashPopup"
	_stash.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	_stash.custom_minimum_size = Vector2(CARD_W, 0)
	_stash.add_theme_stylebox_override("panel", _box(Color(0.06, 0.07, 0.12, 0.96), Color(1.0, 0.84, 0.43)))
	_stash.visible = false
	add_child(_stash)
	_stash_box = VBoxContainer.new()
	_stash.add_child(_stash_box)
	relayout(Vector2(1600, 1000), false, 0.0)
	set_process(true)


## Hud._apply_layout: offsets from the anchors (never `.position=`, see the Godot 4 position trap).
func relayout(vp: Vector2, mobile: bool, _safe_bottom: float) -> void:
	var cw := minf(CARD_W, vp.x - 20)
	_card.custom_minimum_size = Vector2(cw, 0)
	_card.offset_left = 10
	_card.offset_top = 110.0 if mobile else 80.0
	var pw := minf(POP_W, vp.x - 20)
	_pop.custom_minimum_size = Vector2(pw, 0)
	_pop.offset_left = -pw * 0.5
	_pop.offset_top = 24.0 if mobile else 64.0
	_stash.custom_minimum_size = Vector2(cw, 0)
	_stash.offset_left = -cw - 10
	_stash.offset_top = 110.0 if mobile else 80.0


func _process(dt: float) -> void:
	_refresh_t += dt
	if _refresh_t >= 2.0:   # main.js: an open card re-asks its unit every 2 s (live)
		_refresh_t = 0.0
		if talk_npc != "" and _card.visible:
			send_requested.emit("talk", {"npc": talk_npc})


# ------------------------------------------------------------------ pure helpers (main.js parity)

static func side_of(a: String) -> String:   # peer.mjs sideOf / swarm-test.mjs sideOf
	if a == "player" or a == "npc_a":
		return "A"
	if a == "npc_b":
		return "B"
	if a == "player_c" or a == "npc_c":
		return "C"
	if a == "player_d" or a == "npc_d":
		return "D"
	return a


static func _s(d: Dictionary, k: String) -> String:
	var v: Variant = d.get(k, "")
	return "" if v == null else str(v)


## main.js talkableUnit: a villager, a unit I lead, or another player's hero on my side.
static func talkable(e: Dictionary, me: String, my_alliance: String) -> bool:
	if me == "" or _s(e, "peer_id") == me or float(e.get("life", 0) if e.get("life", 0) != null else 0) <= 0.0:
		return false
	if _s(e, "npc_id") != "":
		return true
	if _s(e, "owner_peer_id") == me or _s(e, "companion_of") == me or _s(e, "bound_to") == me or (_s(e, "shadow_of") != "" and _s(e, "led_by") == me):
		return true
	return _s(e, "character_id") != "" and _s(e, "owner_peer_id") == "" and _s(e, "shadow_of") == "" and side_of(_s(e, "alliance")) == side_of(my_alliance if my_alliance != "" else "player")


static func _at(e: Dictionary) -> Variant:
	var q: Variant = e.get("tile_q", null)
	var r: Variant = e.get("tile_r", null)
	if (typeof(q) != TYPE_INT and typeof(q) != TYPE_FLOAT) or (typeof(r) != TYPE_INT and typeof(r) != TYPE_FLOAT):
		return null
	return Vector2i(int(q), int(r))


# ------------------------------------------------------------------ input

## A click on a hex (Game._on_hex_clicked): the talkable unit there opens its card. → true when one did.
func talk_at(h: Vector2i) -> bool:
	var ps: Variant = peers_provider.call()
	var me: String = my_peer_id_provider.call()
	if typeof(ps) != TYPE_ARRAY:
		return false
	var mine := ""
	for e in ps:
		if typeof(e) == TYPE_DICTIONARY and _s(e, "peer_id") == me:
			mine = _s(e, "alliance")
	for e in ps:
		if typeof(e) != TYPE_DICTIONARY or _at(e) != h or not talkable(e, me, mine):
			continue
		open_talk(_s(e, "peer_id"), _s(e, "name"))
		return true
	return false


func open_talk(npc: String, name_hint: String = "") -> void:
	if talk_npc != npc:
		talk = {"npc": npc, "name": name_hint, "topics": []}
	talk_npc = npc
	send_requested.emit("talk", {"npc": npc})
	_render_card()


func close_talk() -> void:
	talk_npc = ""
	talk = {}
	_card.visible = false


func ask_topic(topic: String) -> void:
	if talk_npc == "":
		return
	send_requested.emit("talk", {"npc": talk_npc, "topic": topic})
	if topic == "bye":
		close_talk()
		return
	var ask := ""
	for t in talk.get("topics", []):
		if typeof(t) == TYPE_DICTIONARY and _s(t, "id") == topic:
			ask = _s(t, "ask")
	talk["answer"] = {"topic": topic, "ask": ask, "text": "…"}   # optimistic; the peer's answer is the truth
	_render_card()


func reply(id: String, yes: bool) -> void:
	if not asks.has(id):
		return
	var m: Dictionary = asks[id]
	asks.erase(id)
	send_requested.emit("parley_reply", {"id": id, "yes": yes})
	log_requested.emit("you answered %s: %s" % [_s(m, "name"), _s(m, "yes") if yes else _s(m, "no")])
	_render_pop()


## A click on a card of the stash popup: one move; the peer's answer re-draws the list.
func stash_move(i: int) -> void:
	var cards: Array = stash.get("cards", []) if typeof(stash.get("cards", null)) == TYPE_ARRAY else []
	if stash_npc == "" or i < 0 or i >= cards.size() or typeof(cards[i]) != TYPE_DICTIONARY:
		return
	var c: Dictionary = cards[i]
	if _s(stash, "mode") == "withdraw":
		send_requested.emit("stash_move", {"npc": stash_npc, "op": "withdraw", "dep": _s(c, "dep")})
	else:
		send_requested.emit("stash_move", {"npc": stash_npc, "op": "deposit", "card": c.get("card", {})})
	log_requested.emit("dragon stash: %s %s" % ["withdraw" if _s(stash, "mode") == "withdraw" else "deposit", _s(c, "name") if _s(c, "name") != "" else _s(c, "id")])
	stash["busy"] = true
	_render_stash()


func close_stash() -> void:
	stash = {}
	stash_npc = ""
	_stash.visible = false


func on_message(m: Dictionary) -> void:
	match _s(m, "kind"):
		"talk":
			if typeof(m.get("stash", null)) == TYPE_DICTIONARY:
				stash = (m["stash"] as Dictionary).duplicate(true)
				stash_npc = _s(m, "npc")
				var sa: Variant = m.get("answer", null)
				stash["answer"] = _s(sa, "text") if typeof(sa) == TYPE_DICTIONARY and (_s(sa, "topic") == "stash_in" or _s(sa, "topic") == "stash_out") else ""
				_render_stash()
			if _s(m, "npc") != talk_npc or talk_npc == "":
				return
			var keep: Variant = talk.get("answer", null)
			talk = m.duplicate(true)
			if not m.has("answer") and typeof(keep) == TYPE_DICTIONARY and _s(keep, "text") != "…":
				talk["answer"] = keep
			_render_card()
		"parley_ask":
			if _s(m, "id") == "":
				return
			asks[_s(m, "id")] = m
			log_requested.emit(_s(m, "text"))
			_render_pop()
		"parley_done":
			asks.erase(_s(m, "id"))
			_render_pop()
		"banter":
			for l in m.get("lines", []):
				if typeof(l) == TYPE_DICTIONARY and _s(l, "text") != "":
					log_requested.emit("%s: \"%s\"" % [_name_of(_s(l, "peer_id")), _s(l, "text")])


func _name_of(id: String) -> String:
	var ps: Variant = peers_provider.call()
	if typeof(ps) == TYPE_ARRAY:
		for e in ps:
			if typeof(e) == TYPE_DICTIONARY and _s(e, "peer_id") == id and _s(e, "name") != "":
				return _s(e, "name")
	return id.trim_prefix("peer:")


# ------------------------------------------------------------------ UI

func _render_card() -> void:
	for c in _card_box.get_children():
		c.queue_free()
	if talk_npc == "":
		_card.visible = false
		return
	_card.visible = true
	var who := _s(talk, "who")
	var head := _lbl(_s(talk, "name") if _s(talk, "name") != "" else talk_npc.trim_prefix("peer:"), 14, Color(1.0, 0.93, 0.75))
	head.set_meta("parley_head", true)
	_card_box.add_child(head)
	var sub := _s(talk, "title") if who != "" else ("%s%s" % [_s(talk, "role"), (" · %s" % _s(talk.get("village", {}) if typeof(talk.get("village", {})) == TYPE_DICTIONARY else {}, "team")) if typeof(talk.get("village", null)) == TYPE_DICTIONARY else ""])
	if sub != "":
		_card_box.add_child(_lbl(sub, 11, Color(0.7, 0.78, 0.9), true))
	if who == "rival":   # a rival band's hero (2026-12-06, main.js talkCardOf / peer.mjs rivalTopics)
		_card_box.add_child(_lbl("🏴 A rival band of heroes. They leave you be unless your standing with the rival bands falls under 40 % — talk them into your raid, ride with them (+10 % when they win), or challenge them.", 11, Color(0.85, 0.8, 0.7), true))
	var d: Variant = talk.get("dist", null)
	if d != null:
		_card_box.add_child(_lbl("%d hexes away" % int(d), 11, Color(0.7, 0.7, 0.75)))
	var asked := _s(talk.get("answer", {}) if typeof(talk.get("answer", null)) == TYPE_DICTIONARY else {}, "topic")
	for t in talk.get("topics", []):
		if typeof(t) != TYPE_DICTIONARY:
			continue
		var b := Button.new()
		var id := _s(t, "id")
		b.text = ("> " if asked == id else "") + _s(t, "ask")
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.add_theme_font_size_override("font_size", 12)
		b.disabled = _s(t, "disabled") != ""
		if b.disabled:
			b.tooltip_text = _s(t, "disabled")
		if bool(t.get("ready", false)):
			b.add_theme_color_override("font_color", Color(1.0, 0.91, 0.66))
		b.set_meta("parley_topic", id)
		b.pressed.connect(func(): ask_topic(id))
		_card_box.add_child(b)
	var ans: Variant = talk.get("answer", null)
	if typeof(ans) == TYPE_DICTIONARY and _s(ans, "text") != "":
		var a := _lbl("You: \"%s\"\n%s: \"%s\"" % [_s(ans, "ask"), _s(talk, "name") if _s(talk, "name") != "" else "They", _s(ans, "text")], 12, Color(0.88, 0.9, 0.95), true)
		a.set_meta("parley_answer", true)
		_card_box.add_child(a)


func _render_pop() -> void:
	for c in _pop_box.get_children():
		c.queue_free()
	_pop.visible = not asks.is_empty()
	for id in asks.keys():
		var m: Dictionary = asks[id]
		var t := _lbl(_s(m, "text"), 13, Color(0.94, 0.91, 0.82), true)
		t.set_meta("parley_ask", id)
		_pop_box.add_child(t)
		var row := HBoxContainer.new()
		row.alignment = BoxContainer.ALIGNMENT_END
		for pair in [[_s(m, "yes") if _s(m, "yes") != "" else "Yes", true], [_s(m, "no") if _s(m, "no") != "" else "No", false]]:
			var b := Button.new()
			b.text = pair[0]
			b.add_theme_font_size_override("font_size", 12)
			var yes: bool = pair[1]
			b.set_meta("parley_reply", "%s:%s" % [id, "yes" if yes else "no"])
			b.pressed.connect(func(): reply(id, yes))
			row.add_child(b)
		_pop_box.add_child(row)


func _render_stash() -> void:
	for c in _stash_box.get_children():
		c.queue_free()
	_stash.visible = stash_npc != ""
	if stash_npc == "":
		return
	var row := HBoxContainer.new()
	var head := _lbl("%s of %s — %s" % [_s(stash, "dragon") if _s(stash, "dragon") != "" else "The Dragon", _s(stash, "village") if _s(stash, "village") != "" else "the village",
		"Withdraw from dragon stash:" if _s(stash, "mode") == "withdraw" else "Depose to dragon stash:"], 13, Color(1.0, 0.93, 0.75), true)
	head.set_meta("stash_head", true)
	row.add_child(head)
	var x := Button.new()
	x.text = "X"
	x.set_meta("stash_close", true)
	x.pressed.connect(close_stash)
	row.add_child(x)
	_stash_box.add_child(row)
	if _s(stash, "answer") != "":
		var a := _lbl(_s(stash, "answer"), 12, Color(1.0, 0.84, 0.43), true)
		a.set_meta("stash_answer", true)
		_stash_box.add_child(a)
	var cards: Array = stash.get("cards", []) if typeof(stash.get("cards", null)) == TYPE_ARRAY else []
	if cards.is_empty():
		_stash_box.add_child(_lbl("Nothing of yours is kept here." if _s(stash, "mode") == "withdraw" else "No free card in your archive.", 12, Color(0.6, 0.64, 0.72)))
	for i in cards.size():
		var c: Variant = cards[i]
		if typeof(c) != TYPE_DICTIONARY:
			continue
		var b := Button.new()
		b.text = "%s %s" % ["*" if _s(c, "kind") == "skill" else "o", _s(c, "name") if _s(c, "name") != "" else _s(c, "id")]
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.add_theme_font_size_override("font_size", 12)
		b.disabled = bool(stash.get("busy", false))
		b.set_meta("stash_card", i)
		var idx: int = i
		b.pressed.connect(func(): stash_move(idx))
		_stash_box.add_child(b)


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
		l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return l
