extends RefCounted
## Player towers (2026-11-30, a hired Builder's — game/js/player-towers.js): the object card for a tower hex, from the
## hand message's `ptowers` list (peer.mjs ptowersForUI) — parity of game/js/main.js objectAt's tower note / pills.
## (no class_name: preloaded by Game.gd, like VillageTraps.gd)


## The card dict ({label, kind, desc, path, ptower}) for hex (q, r), or {} when no player tower stands there.
static func card(ptowers: Variant, q: int, r: int) -> Dictionary:
	if typeof(ptowers) != TYPE_ARRAY:
		return {}
	for t in ptowers:
		if typeof(t) != TYPE_DICTIONARY or int(t.get("q", 1 << 30)) != q or int(t.get("r", 1 << 30)) != r:
			continue
		var mine := bool(t.get("mine", false))
		var who := "yours" if mine else str(t.get("owner_name", "a hero's"))
		var note := "Tower of %s · %s · %d/%d HP · shoots range %d" % [str(t.get("elem_name", "?")), who, int(t.get("hp", 0)), int(t.get("hp_max", 4)), int(t.get("range", 4))]
		if mine:
			note += " · your towers %d/%d" % [int(t.get("my_count", 0)), int(t.get("max", 3))]
		var desc := str(t.get("desc", ""))
		return {
			"label": str(t.get("label", "Tower")),
			"kind": "tower · %s · %s" % [str(t.get("elem_name", "?")), who],
			"desc": (desc + "\n\n" if desc != "" else "") + note + ".",
			"path": str(t.get("path", "")),
			"id": "made:%d,%d" % [q, r],
			"ptower": t,
		}
	return {}
