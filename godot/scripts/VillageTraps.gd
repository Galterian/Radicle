extends Node2D
## Phase D village traps (user 2026-11-29) — parity of game/js/main.js villageTrapsIn + renderer.js (the trap marks):
## the peer sends {kind:'village_traps', traps:[{ q, r, effect_id, name, mode, kind: village | found | laying, by?, village? }]}
## (peer.mjs villageTrapsForUI: the wards of villages not hostile to me, what my trap seeker found, a wizard laying one).
## A ward is drawn as a trap mark in a blue ring, a found one in an orange ring, a wizard laying one as a ✨ spark;
## the log gets one line per new laying / find. Game.gd forwards every WS message (on_message).

const COLOURS := {
	"village": Color(0.5, 0.7, 1.0), "found": Color(1.0, 0.6, 0.24), "laying": Color(1.0, 0.92, 0.5),
}

var traps: Array = []           # the last list (headless check reads it)
var logged: Dictionary = {}     # "kind:q,r:effect" → true
var lines: Array = []           # log lines made (headless check)
var log_line: Callable = func(_t: String) -> void: pass


func _ready() -> void:
	z_index = 60


static func colour_of(kind: String) -> Color:
	return COLOURS.get(kind, COLOURS["village"])


## Keep the valid entries of a village_traps message → Array of Dictionaries.
static func accept(list: Variant) -> Array:
	var out: Array = []
	if typeof(list) != TYPE_ARRAY:
		return out
	for t in list:
		if typeof(t) != TYPE_DICTIONARY:
			continue
		var q: Variant = t.get("q", null)
		var r: Variant = t.get("r", null)
		if (typeof(q) == TYPE_INT or typeof(q) == TYPE_FLOAT) and (typeof(r) == TYPE_INT or typeof(r) == TYPE_FLOAT):
			out.append({"q": int(q), "r": int(r), "name": String(t.get("name", "trap")), "kind": String(t.get("kind", "village")), "by": String(t.get("by", "")), "effect_id": String(t.get("effect_id", ""))})
	return out


func on_message(m: Dictionary) -> void:
	if String(m.get("kind", "")) != "village_traps":
		return
	traps = accept(m.get("traps", []))
	for t in traps:
		var k := "%s:%d,%d:%s" % [t.kind, t.q, t.r, t.effect_id]
		if logged.has(k):
			continue
		logged[k] = true
		var line := ""
		if t.kind == "laying":
			line = "✨ %s lays a %s trap at (%d,%d)" % [t.by if t.by != "" else "The wizard", t.name, t.q, t.r]
		elif t.kind == "found":
			line = "🔎 %s senses a %s trap at (%d,%d)" % [t.by if t.by != "" else "Your trap seeker", t.name, t.q, t.r]
		if line != "":
			lines.append(line)
			log_line.call(line)
	queue_redraw()


func _draw() -> void:
	var font := ThemeDB.fallback_font
	for t in traps:
		var p := Hex.hex_to_pixel(t.q, t.r) + Vector2(-14, -12)
		var col := colour_of(t.kind)
		if t.kind == "laying":
			# a four-point spark
			for a in [0.0, PI / 2.0]:
				var d := Vector2(cos(a), sin(a)) * 7.0
				draw_line(p - d, p + d, col, 2.0, true)
			draw_circle(p, 2.5, col)
			continue
		draw_arc(p, 8.0, 0.0, TAU, 20, col, 1.6, true)
		# the trap: jaws (two arcs) over a bar
		draw_arc(p + Vector2(0, 2), 4.5, PI, TAU, 8, Color(0.95, 0.7, 0.35), 1.6, true)
		draw_line(p + Vector2(-5, 3), p + Vector2(5, 3), Color(0.95, 0.7, 0.35), 1.6, true)
		draw_string(font, p + Vector2(10, 4), t.name.substr(0, 14), HORIZONTAL_ALIGNMENT_LEFT, -1, 9, col)
