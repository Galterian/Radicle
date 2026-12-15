extends SceneTree
## Headless check of the Godot player-tower card (scripts/PTowerCard.gd, parity of game/js/main.js objectAt's tower note).
##   godot --headless --path godot -s tools/ptowers_check.gd   → "all player tower card checks passed (N)" / exit 1

const PT := preload("res://scripts/PTowerCard.gd")

var fails := 0
var n := 0


func ok(cond: bool, msg: String) -> void:
	n += 1
	if not cond:
		fails += 1
		print("FAIL ", msg)


func _init() -> void:
	var list := [
		{"q": 3, "r": -2, "label": "Watchtower (Fire)", "path": "assets/x.png", "desc": "A tall tower.", "owner_name": "Oran", "mine": true, "elem": "elem_fire", "elem_name": "Fire", "stat": "matter", "value": 40, "hp": 3, "hp_max": 4, "range": 4, "my_count": 2, "max": 3},
		{"q": 5, "r": 0, "label": "Watchtower (Souls)", "owner_name": "Vela", "mine": false, "elem_name": "Souls", "hp": 4, "hp_max": 4, "range": 4},
	]
	var c: Dictionary = PT.card(list, 3, -2)
	ok(c.get("label") == "Watchtower (Fire)" and c.get("path") == "assets/x.png", "the tower's name and picture: %s" % [c])
	ok(String(c.get("kind")).contains("Fire") and String(c.get("kind")).contains("yours"), "kind line: element and owner: %s" % [c.get("kind")])
	ok(String(c.get("desc")).contains("3/4 HP") and String(c.get("desc")).contains("your towers 2/3"), "desc: HP and my slots: %s" % [c.get("desc")])
	var o: Dictionary = PT.card(list, 5, 0)
	ok(String(o.get("kind")).contains("Vela") and not String(o.get("desc")).contains("your towers"), "another hero's tower: %s" % [o])
	ok(PT.card(list, 0, 0).is_empty() and PT.card(null, 3, -2).is_empty() and PT.card([], 3, -2).is_empty(), "no tower there / no list → nothing")
	print("all player tower card checks passed (%d)" % n if fails == 0 else "%d of %d player tower card checks FAILED" % [fails, n])
	quit(1 if fails else 0)
