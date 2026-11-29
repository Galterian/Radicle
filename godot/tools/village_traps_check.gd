extends SceneTree
## Headless check of the Godot village trap marks (scripts/VillageTraps.gd, parity of game/js/main.js villageTrapsIn).
##   godot --headless --path godot -s tools/village_traps_check.gd   → "all village trap checks passed (N)" / exit 1

const VT := preload("res://scripts/VillageTraps.gd")

var fails := 0
var n := 0


func ok(cond: bool, msg: String) -> void:
	n += 1
	if not cond:
		fails += 1
		print("FAIL ", msg)


func _init() -> void:
	var vt = VT.new()
	root.add_child(vt)
	var logs: Array = []
	vt.log_line = func(t: String) -> void: logs.append(t)
	ok(VT.accept(null).is_empty(), "no list → nothing")
	ok(VT.accept([{"q": 1}, "x", {"q": 2, "r": 3, "name": "Fireball", "kind": "village"}]).size() == 1, "only entries with q and r")
	vt.on_message({"kind": "village_traps", "traps": [
		{"q": 10, "r": 4, "effect_id": "effect_fireball", "name": "Fireball", "mode": "damage", "kind": "village", "village": "Ashford Village"},
		{"q": 11, "r": 4, "effect_id": "effect_banish", "name": "Banish", "kind": "laying", "by": "Sirian Seer"},
		{"q": 12, "r": 5, "effect_id": "effect_lightning", "name": "Lightning", "kind": "found", "by": "Dancing Sword"},
	]})
	ok(vt.traps.size() == 3, "three marks kept")
	ok(logs.size() == 2 and logs[0].begins_with("✨ Sirian Seer lays a Banish trap") and logs[1].begins_with("🔎 Dancing Sword senses a Lightning trap"), "one log line per laying / find: %s" % [logs])
	vt.on_message({"kind": "village_traps", "traps": [{"q": 11, "r": 4, "effect_id": "effect_banish", "name": "Banish", "kind": "laying", "by": "Sirian Seer"}]})
	ok(logs.size() == 2 and vt.traps.size() == 1, "the same laying is not logged twice; the list is replaced")
	vt.on_message({"kind": "peers", "peers": []})
	ok(vt.traps.size() == 1, "other messages leave it alone")
	ok(VT.colour_of("found") != VT.colour_of("village"), "a found trap and a ward differ in colour")
	print("all village trap checks passed (%d)" % n if fails == 0 else "%d of %d village trap checks FAILED" % [fails, n])
	quit(1 if fails else 0)
