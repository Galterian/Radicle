extends SceneTree
## Headless check of the Godot Smith charge badge (scripts/ChargeBadge.gd, parity of game/js/main.js CHARGE_CAT overlay).
##   godot --headless --path godot -s tools/charges_check.gd   → "all charge badge checks passed (N)" / exit 1

const CB := preload("res://scripts/ChargeBadge.gd")

var fails := 0
var n := 0


func ok(cond: bool, msg: String) -> void:
	n += 1
	if not cond:
		fails += 1
		print("FAIL ", msg)


func _init() -> void:
	var ch := {
		"weapon": {"id": "chg_bow", "kind": "bow", "name": "Bow / Crossbow", "n": 19, "max": 20, "broken": false, "pic": "assets/Sprites/Units/Dwarves/Dwarf Crossbow/Dwarf Crossbow - info [ADMXi].png", "text": "+1 range", "drawback": "no Attack in contact"},
		"special": {"id": "chg_spears", "kind": "spears", "name": "Spears", "n": 0, "max": 10, "broken": true, "pic": null, "text": "", "drawback": ""},
		"perk": {"id": "chg_steal", "kind": "steal", "name": "Steal", "n": 0, "max": 20, "broken": false},
	}
	var a: Dictionary = CB.badge(ch, "A")
	ok(a.get("text") == "19" and String(a.get("pic")).ends_with("[ADMXi].png") and not a.get("broken"), "Attack shows the bow's picture and 19: %s" % [a])
	ok(String(a.get("tip")).begins_with("Bow / Crossbow (19/20 charges)"), "the tooltip names it: %s" % [a.get("tip")])
	ok(a.get("name") == "⚒ Bow / Crossbow", "the card shows the item's name: %s" % [a.get("name")])
	ok(CB.badge(ch, "B").is_empty(), "nothing charged for Block → no badge")
	var m: Dictionary = CB.badge(ch, "M")
	ok(m.get("text") == "x" and m.get("broken") == true and m.get("pic") == "", "a broken item shows x without a picture: %s" % [m])
	ok(CB.badge(ch, "P").is_empty(), "an item with 0 charges (not broken) shows nothing")
	ok(CB.badge(ch, "EP").is_empty() and CB.badge(ch, "EM").is_empty(), "Empty actions never show a charge")
	ok(CB.badge(null, "A").is_empty() and CB.badge({}, "A").is_empty(), "no charges message → nothing")
	var bn := {"EP": "Martial arts: no Empty action while an enemy is near or chasing", "A": "Bow: no Attack while an enemy is next to you"}
	ok(CB.ban(bn, "A").begins_with("Bow") and CB.ban(bn, "EP").begins_with("Martial"), "a banned card names its reason")
	ok(CB.ban(bn, "B") == "" and CB.ban(null, "A") == "" and CB.ban({}, "A") == "", "an allowed card / no list → no ban")
	print("all charge badge checks passed (%d)" % n if fails == 0 else "%d of %d charge badge checks FAILED" % [fails, n])
	quit(1 if fails else 0)
