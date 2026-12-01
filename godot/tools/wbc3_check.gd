extends SceneTree
## Headless check of the WBC3 look picks in Godot (scripts/Wbc3Units.gd, parity of game/js/wbc3.js):
##   godot --headless --path godot -s tools/wbc3_check.gd   → "all wbc3 checks passed (N)" / exit 1

const W := preload("res://scripts/Wbc3Units.gd")

var fails := 0
var n := 0


func ok(cond: bool, msg: String) -> void:
	n += 1
	if not cond:
		fails += 1
		print("FAIL ", msg)


func _init() -> void:
	var cat := W.catalog()
	var units: Array = cat.get("units", [])
	ok(units.size() >= 100, "the catalog lists the WBC3 heroes and units: %d" % units.size())
	ok(Array(cat.get("races", [])).size() == 16, "16 races: %s" % [cat.get("races", [])])
	ok(Array(cat.get("other_groups", [])).size() == 5, "5 Other (no race) groups: %s" % [cat.get("other_groups", [])])
	var r := W.resources("wbc3:Knights/Knight Hero")
	ok(String(r.get("wbc3_race", "")) == "Knights" and bool(r.get("hero", false)), "Knight Hero: race Knights, a hero: %s" % [r.get("wbc3_race")])
	var sp: Dictionary = r.get("sprites", {})
	ok(String(sp.get("walk", {}).get("path", "")) == "assets/Sprites/Units/Knights/Knight Hero/Knight Hero - walk [AKHXw].png" or String(sp.get("walk", {}).get("path", "")).ends_with("w].png"), "walk sheet path: %s" % [sp.get("walk")])
	# every unit: idle + walk paths are frames.json keys (same derivation as js/wbc3.js wbc3SheetPath)
	var bad := []
	for u in units:
		for anim in ["idle", "walk"]:
			var p := W.sheet_path(u, anim)
			if p != "" and Assets.frame_info(p).is_empty():
				bad.append(p)
	ok(bad.is_empty(), "every idle/walk sheet is in frames.json: %s" % [bad.slice(0, 5)])
	var media_ok := 0
	for u in units.slice(0, 20):
		if Assets.exists(W.sheet_path(u, "walk")):
			media_ok += 1
	ok(media_ok == 20 or not DirAccess.dir_exists_absolute(Assets.media_root().path_join("Sprites/Units")), "the first 20 walk sheets exist in the media root (%d/20)" % media_ok)
	var so: Dictionary = W.resources("wbc3:Dark Elves/Sorceror").get("sounds", {})
	ok(so.has("select") and so.has("ready") and so.has("order") and (so["select"] as Array).any(func(x): return x.get("quote", "") == "Beware!" and x["path"] == "assets/Sounds/Units/Dark Elves/Sorceror/Sorceror - Select 1 - Beware!.wav"), "a pick speaks with its own voice (same paths as js/wbc3.js wbc3Sounds)")
	ok(W.resources("wbc3:Knights/No Such Unit").is_empty(), "an unknown ref → {} (default look)")
	ok(W.resources("char_pride_guardian").is_empty() and not W.is_ref("char_pride_guardian"), "a normal id is not a WBC3 ref")
	ok(W.race_of("wbc3:Undead/Liche") == "Undead", "race of a unit")
	ok(W.ref_race("wbc3:Undead/Liche") == "Undead" and W.ref_race("wbc3:Fliers/Griffon") == "none" and W.ref_race("char_x") == "" and W.ref_race("wbc3:bad") == "", "ref_race = js wbc3RefRace")
	var g := W.resources("wbc3:Fliers/Griffon")
	ok(String(g.get("wbc3_race", "x")) == "" and not g.get("sprites", {}).is_empty(), "an Other (no race) pick resolves with no race: %s" % [g.get("wbc3_race")])
	var dl := DataLoader.new()
	dl.load_all()
	ok(String(dl.resources_of("characters", "wbc3:Orcs/Orc Hero").get("wbc3_code", "")) != "", "DataLoader.resources_of resolves a WBC3 ref")
	ok(dl.name_of("characters", "wbc3:Orcs/Orc Hero") == "Orc Hero", "DataLoader.name_of of a WBC3 ref")
	ok(not dl.resources_of("characters", "char_pride_guardian").is_empty(), "a normal character still resolves")
	if fails == 0:
		print("all wbc3 checks passed (%d)" % n)
	quit(1 if fails > 0 else 0)
