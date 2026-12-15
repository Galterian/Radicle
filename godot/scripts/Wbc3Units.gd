class_name Wbc3Units
extends RefCounted
## WBC3 hero / unit LOOK picks of new characters (user 2026-12-01) — Godot mirror of game/js/wbc3.js.
## A pick is the ref "wbc3:<Race>/<Unit>" (profile character resources {kind: "wbc3", id}, peer snapshot resources_id).
## Catalog: game/js/wbc3_units.json (game/tools/wbc3-catalog-build.mjs). Unknown ref / no catalog → {} (the caller keeps
## the default look). Sheets are plain assets/… paths (Assets.resolve; mobile: user://assets, filled on demand).

const PREFIX := "wbc3:"
const CATALOG_REL := "game/js/wbc3_units.json"
# Folders of no village race ("Other (no race)" tab, user 2026-12-01) = js/wbc3.js WBC3_OTHER_GROUPS / WBC3_NO_RACE.
const OTHER_GROUPS := ["Fliers", "Dragons", "Siege", "Temples", "Harmless Animals"]
const NO_RACE := "none"
const ANIM_SUFFIX := {"idle": "", "walk": "w", "attack": "a", "cast": "c", "death": "d", "fidget": "f", "special": "s", "info": "i"}

static var _cat: Dictionary = {}
static var _index: Dictionary = {}
static var _loaded := false


static func is_ref(id: String) -> bool:
	return id.begins_with(PREFIX)


## Test hook / reload: use this catalog Dictionary instead of the file.
static func set_catalog(cat: Variant) -> void:
	_cat = cat if typeof(cat) == TYPE_DICTIONARY else {}
	_index = {}
	for u in _cat.get("units", []):
		if typeof(u) == TYPE_DICTIONARY and u.has("id"):
			_index[String(u.id)] = u
	_loaded = true


static func catalog() -> Dictionary:
	if not _loaded:
		set_catalog(Assets.read_json(Assets.repo_root().path_join(CATALOG_REL)))
	return _cat


static func unit(id: String) -> Dictionary:
	if not is_ref(id):
		return {}
	catalog()
	return _index.get(id, {})


static func known(id: String) -> bool:
	return not unit(id).is_empty()


static func race_of(id: String) -> String:
	return String(unit(id).get("race", ""))


## The race written in the ref text (js/wbc3.js wbc3RefRace): "" for no WBC3 ref, "none" for an Other folder.
static func ref_race(id: String) -> String:
	if not is_ref(id):
		return ""
	var rest := id.substr(PREFIX.length())
	var i := rest.find("/")
	if i <= 0 or i == rest.length() - 1 or rest.contains(".."):
		return ""
	var race := rest.substr(0, i)
	return NO_RACE if race in OTHER_GROUPS else race


static func sheet_path(u: Dictionary, anim: String) -> String:
	var anims: Dictionary = u.get("anims", {})
	if not anims.has(anim):
		return ""
	var files: Dictionary = u.get("files", {})
	var file := String(files[anim]) if files.has(anim) else "%s - %s [%s%s].png" % [u.get("name", ""), anim, u.get("code", ""), ANIM_SUFFIX.get(anim, "")]
	return "%s/%s" % [u.get("dir", ""), file]


## Voice file kind -> sound kind (js/wbc3.js WBC3_SOUND_KIND).
const SOUND_KIND := {"Select": "select", "Ready": "ready", "Order": "order", "Deathblow": "deathblow", "Conversion": "conversion", "Spell": "spell", "Mana": "spell"}


## A unit's voice (catalog sdir / snd / spre) as a resources `sounds` block, like js/wbc3.js wbc3Sounds.
static func sounds(u: Dictionary) -> Dictionary:
	var out := {}
	var sdir := String(u.get("sdir", ""))
	var snd = u.get("snd", [])
	if sdir == "" or not (snd is Array):
		return out
	var pre := String(u.get("spre", "")) if u.has("spre") else sdir.substr(sdir.rfind("/") + 1)
	var re := RegEx.new()
	re.compile("^([A-Za-z]+)(?: \\d+)?(?: - (.+?))?\\.[A-Za-z0-9]+$")
	for f in snd:
		var m := re.search(String(f))
		if m == null or not SOUND_KIND.has(m.get_string(1)):
			continue
		var kind: String = SOUND_KIND[m.get_string(1)]
		var e := {"path": "assets/Sounds/%s/%s - %s" % [sdir, pre, String(f)]}
		if m.get_string(2) != "":
			e["quote"] = m.get_string(2)
		if not out.has(kind):
			out[kind] = []
		out[kind].append(e)
	return out


## A resources block (assets/resources_schema.json shape) like js/wbc3.js wbc3Resources, or {}.
static func resources(id: String) -> Dictionary:
	var u := unit(id)
	if u.is_empty():
		return {}
	var sprites := {}
	for anim in u.get("anims", {}).keys():
		var p := sheet_path(u, String(anim))
		if p != "":
			sprites[String(anim)] = {"path": p}
	if not sprites.has("idle") and sprites.has("walk"):
		sprites["idle"] = sprites["walk"]
	return {"source": "warlords3_battlecry", "wbc3_name": u.get("name", ""), "wbc3_code": u.get("code", ""), "wbc3_race": u.get("race", ""),
		"wbc3_ref": id, "hero": bool(u.get("hero", false)), "sprites": sprites, "sounds": sounds(u)}
