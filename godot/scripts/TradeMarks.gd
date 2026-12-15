extends Node2D
## Phase C trade marks (user 2026-11-29) — parity of game/js/main.js tradeMarkShow + renderer.js drawTradeMarks:
## "⇄ pending: X for Y" / "⇄ done" / "⇄ card returned" / "⇄ no trade" over a trading hero's hex, rising and fading
## after a few seconds. From the hero's snapshot (peers / hello payload: trade_mark_json { s, t, w, at }) and my own
## peer's {kind:'trade_mark', peer_id, mark}. The ⇄ icon is drawn (two arrows), not a font glyph. Game.gd forwards
## every WS message (on_message); positions come from the same payloads (tile_q / tile_r).

const DURATION := 5.2
const COLOURS := {
	"pending": Color(1.0, 0.83, 0.43), "done": Color(0.5, 0.88, 0.54),
	"returned": Color(1.0, 0.65, 0.43), "cancelled": Color(0.72, 0.72, 0.72),
}

var seen: Dictionary = {}      # peer id → the mark's `at` already shown
var tiles: Dictionary = {}     # peer id → Vector2i
var shown: Array = []          # [{ peer, text, kind }] for the headless check
var now_ms: Callable = func() -> float: return Time.get_unix_time_from_system() * 1000.0


func _ready() -> void:
	z_index = 120


static func colour_of(kind: String) -> Color:
	return COLOURS.get(kind, COLOURS["pending"])


## A mark worth showing: not seen yet and not older than 60 s. → its Dictionary or {}.
func accept(peer: String, mark: Variant) -> Dictionary:
	if peer == "" or typeof(mark) != TYPE_DICTIONARY or typeof(mark.get("t", null)) != TYPE_STRING:
		return {}
	var at := float(mark.get("at", 0))
	if seen.get(peer, -1.0) == at:
		return {}
	seen[peer] = at
	if absf(float(now_ms.call()) - at) > 60_000.0:
		return {}
	var kind := String(mark.get("s", "pending"))
	if not COLOURS.has(kind):
		kind = "pending"
	return {"peer": peer, "text": String(mark["t"]).trim_prefix("⇄").strip_edges().substr(0, 70), "kind": kind}


func on_message(m: Dictionary) -> void:
	var k := String(m.get("kind", ""))
	if k == "trade_mark":
		_show(accept(String(m.get("peer_id", "")), m.get("mark", null)))
	elif k == "peers" or k == "hello":
		for p in m.get("peers", []):
			if typeof(p) != TYPE_DICTIONARY:
				continue
			var id := String(p.get("peer_id", ""))
			var q: Variant = p.get("tile_q", null)
			var r: Variant = p.get("tile_r", null)
			if id != "" and (typeof(q) == TYPE_INT or typeof(q) == TYPE_FLOAT) and (typeof(r) == TYPE_INT or typeof(r) == TYPE_FLOAT):
				tiles[id] = Vector2i(int(q), int(r))
			var js: Variant = p.get("trade_mark_json", "")
			if typeof(js) == TYPE_STRING and js != "":
				_show(accept(id, JSON.parse_string(js)))


func _show(mk: Dictionary) -> void:
	if mk.is_empty():
		return
	shown.append(mk)
	if not tiles.has(mk.peer):
		return
	var t: Vector2i = tiles[mk.peer]
	var n := Node2D.new()
	n.position = Hex.hex_to_pixel(t.x, t.y) + Vector2(0, -86)
	n.set_meta("trade_mark", mk)
	var col := colour_of(mk.kind)
	var font := ThemeDB.fallback_font
	var fs := 12
	var w := font.get_string_size(mk.text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	n.draw.connect(func():
		var iw := 14.0
		var pad := 5.0
		var h := 18.0
		var tw := w + iw + pad * 3.0
		var rect := Rect2(-tw / 2.0, -h / 2.0, tw, h)
		n.draw_rect(rect, Color(0.04, 0.05, 0.07, 0.82), true)
		n.draw_rect(rect, col, false, 1.0)
		var ix := rect.position.x + pad
		# the ⇄ icon: an arrow right on top, an arrow left below
		n.draw_polyline(PackedVector2Array([Vector2(ix, -3), Vector2(ix + iw, -3), Vector2(ix + iw - 3.5, -6.5)]), col, 1.6, true)
		n.draw_polyline(PackedVector2Array([Vector2(ix + iw, 3), Vector2(ix, 3), Vector2(ix + 3.5, 6.5)]), col, 1.6, true)
		n.draw_string(font, Vector2(ix + iw + pad, 4.5), mk.text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, col))
	add_child(n)
	var tw2 := create_tween()
	tw2.tween_property(n, "position:y", n.position.y - 22, DURATION)
	tw2.parallel().tween_property(n, "modulate:a", 0.0, DURATION * 0.3).set_delay(DURATION * 0.7)
	tw2.finished.connect(n.queue_free)
