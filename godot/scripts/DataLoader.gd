class_name DataLoader
extends RefCounted
## Loads ../data/*.json (VersionedEntry files) in index.json load order and exposes the
## active version of each entry plus its non-versioned `resources` block (asset mapping).

const WBC3 := preload("res://scripts/Wbc3Units.gd")   # WBC3 look picks (user 2026-12-01)

var files: Dictionary = {}      # "characters" -> parsed file (Dictionary or Array)
var entries: Dictionary = {}    # kind -> { id -> entry }
var load_order: Array = []


func load_all() -> void:
	var root := Assets.repo_root()
	var index = Assets.read_json(root.path_join("data/index.json"))
	load_order = []
	if typeof(index) == TYPE_DICTIONARY:
		var lo = index.get("load_order_for_engine", [])
		if typeof(lo) == TYPE_ARRAY:
			load_order = lo
	if load_order.is_empty():
		load_order = ["concept", "stats", "elements", "rules", "battle_system", "actions", "effects", "skills",
			"classes", "terrain_items", "characters", "creatures", "game_modes"]
	for kind in load_order:
		# Effect isolation F9: a collection whose index entry names `definitions` (effects) is built from the
		# definitions' card blocks, like game/defs-collection.mjs; its data file (a frozen record) is the fallback.
		var parsed = _from_definitions(root, _definitions_dir(index, kind), kind)
		# Split A (2026-11-25): a collection whose index entry names `catalog` (creatures) is read from the compiled
		# chaosD6-GameModels catalog (assets/gamemodels/catalog.json, key `catalog_key`) — the monster/2 cards.
		if parsed == null:
			parsed = _from_catalog(root, index, kind)
		if parsed == null:
			parsed = Assets.read_json(root.path_join("data/%s.json" % kind))
		if parsed == null:
			continue
		files[kind] = parsed
		entries[kind] = {}
		for e in _entry_list(parsed, kind):
			if typeof(e) == TYPE_DICTIONARY and e.has("id"):
				entries[kind][e.id] = e


static func _definitions_dir(index: Variant, kind: String) -> String:
	if typeof(index) != TYPE_DICTIONARY:
		return ""
	for c in index.get("collections", []):
		if typeof(c) == TYPE_DICTIONARY and str(c.get("id", "")) == kind and c.has("definitions"):
			return str(c["definitions"])
	return ""


## The catalog's collection ({"collection", "entries"}) for a kind whose index entry names `catalog`, or null.
static func _from_catalog(root: String, index: Variant, kind: String) -> Variant:
	if typeof(index) != TYPE_DICTIONARY:
		return null
	for c in index.get("collections", []):
		if typeof(c) == TYPE_DICTIONARY and str(c.get("id", "")) == kind and c.has("catalog"):
			var cat = Assets.read_json(root.path_join("assets").path_join(str(c["catalog"])))
			if typeof(cat) != TYPE_DICTIONARY:
				return null
			var coll = cat.get(str(c.get("catalog_key", kind)), null)
			if typeof(coll) == TYPE_DICTIONARY and typeof(coll.get("entries", null)) == TYPE_ARRAY:
				return coll
			return null
	return null


## {"entries": [...]} from <root>/<rel>/*.json `card` blocks (one canonical version each), or null when the
## directory is missing / holds no card (the data file is read instead).
static func _from_definitions(root: String, rel: String, kind: String) -> Variant:
	if rel == "":
		return null
	var dir_path := root.path_join(rel)
	var dir := DirAccess.open(dir_path)
	if dir == null:
		return null
	var names := Array(dir.get_files())
	names.sort()
	var out: Array = []
	for f in names:
		if not str(f).ends_with(".json"):
			continue
		var d = Assets.read_json(dir_path.path_join(f))
		if typeof(d) != TYPE_DICTIONARY or typeof(d.get("card", null)) != TYPE_DICTIONARY:
			continue
		var card: Dictionary = d["card"]
		var e := {"id": d.get("id", ""), "name": card.get("name", ""), "tags": card.get("tags", []),
			"versions": [{"version": d.get("version", ""), "status": "canonical", "weight": 1.0, "data": card.get("data", {})}]}
		if card.has("resources"):
			e["resources"] = card["resources"]
		out.append(e)
	if out.is_empty():
		return null
	return {"collection": kind, "entries": out}


## Files are either {"<kind>": [...]} / {"entries": [...]} or a bare array.
static func _entry_list(parsed: Variant, kind: String) -> Array:
	if typeof(parsed) == TYPE_ARRAY:
		return parsed
	if typeof(parsed) == TYPE_DICTIONARY:
		for k in [kind, "entries", "items"]:
			if parsed.has(k) and typeof(parsed[k]) == TYPE_ARRAY:
				return parsed[k]
		for v in parsed.values():
			if typeof(v) == TYPE_ARRAY and not v.is_empty() and typeof(v[0]) == TYPE_DICTIONARY and v[0].has("versions"):
				return v
	return []


## Same rule as game/js/data.js pickActive: highest weight among versions whose status is
## neither rejected nor superseded; ties -> later version string.
static func pick_active(entry: Dictionary) -> Dictionary:
	var best: Dictionary = {}
	var best_w := -1e18
	for v in entry.get("versions", []):
		if typeof(v) != TYPE_DICTIONARY:
			continue
		var st := str(v.get("status", "")).to_lower()
		if st == "rejected" or st == "superseded":
			continue
		var w := float(v.get("weight", 0))
		if w > best_w or (w == best_w and str(v.get("version", "")) > str(best.get("version", ""))):
			best_w = w
			best = v
	return best


func get_entry(kind: String, id: String) -> Dictionary:
	return entries.get(kind, {}).get(id, {})


func data_of(kind: String, id: String) -> Dictionary:
	var e := get_entry(kind, id)
	if e.is_empty():
		return {}
	return pick_active(e).get("data", {})


func resources_of(kind: String, id: String) -> Dictionary:
	# a WBC3 look pick "wbc3:<Race>/<Unit>" (user 2026-12-01, Wbc3Units.gd = js/wbc3.js): any kind, {} when unknown
	if WBC3.is_ref(id):
		return WBC3.resources(id)
	var e := get_entry(kind, id)
	var r = e.get("resources", {})
	return r if typeof(r) == TYPE_DICTIONARY else {}


func ids(kind: String) -> Array:
	return entries.get(kind, {}).keys()


func name_of(kind: String, id: String) -> String:
	if WBC3.is_ref(id):
		return String(WBC3.unit(id).get("name", id))
	var e := get_entry(kind, id)
	return str(e.get("name", id))


## Resolution matrix from battle_system.json -> {"A|P": 1, "A|B": -1, ...}
func resolution_edges() -> Dictionary:
	var out := {"A|P": 1, "A|B": -1, "P|M": -1, "M|B": 1, "M|P": -1, "B|A": 1}
	var d := data_of("battle_system", "battle_system_core")
	var rm = d.get("resolution_matrix", {})
	if typeof(rm) == TYPE_DICTIONARY:
		var edges = rm.get("edges", [])
		if typeof(edges) == TYPE_ARRAY and not edges.is_empty():
			out = {}
			for e in edges:
				if typeof(e) == TYPE_DICTIONARY:
					out["%s|%s" % [e.get("actor", ""), e.get("defender", "")]] = int(e.get("bonus_damage_to_actor", 0))
	return out
