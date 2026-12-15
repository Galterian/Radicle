extends RefCounted
## Smith charges (phase E, user 2026-11-29) — parity of game/js/main.js: over each Attack / Block / Move / Posture card
## the charged item's picture and its charges left; nothing when that category is uncharged. The peer's hand message
## carries `charges: { weapon|equipment|special|perk: { id, kind, name, n, max, broken, pic, text, drawback } }`.

const CAT_OF := {"A": "weapon", "B": "equipment", "M": "special", "P": "perk"}


## { text, name, pic, broken, tip } for the card `code`, or {} when nothing is charged for it. `name` (2026-12-05): the
## item's name shown over the action (main.js .chg-nm "⚒ Bow / Crossbow").
static func badge(charges: Variant, code: String) -> Dictionary:
	if typeof(charges) != TYPE_DICTIONARY or not CAT_OF.has(code):
		return {}
	var it: Variant = (charges as Dictionary).get(CAT_OF[code], null)
	if typeof(it) != TYPE_DICTIONARY:
		return {}
	var d: Dictionary = it
	var n := int(d.get("n", 0))
	var broken := bool(d.get("broken", false))
	if n <= 0 and not broken:
		return {}
	var name := String(d.get("name", d.get("kind", "")))
	var tip := "%s (%s): %s\nDrawback: %s" % [name, "broken" if broken else "%d/%d charges" % [n, int(d.get("max", 20))], String(d.get("text", "")), String(d.get("drawback", ""))]
	return {"text": "x" if broken else str(n), "name": "⚒ " + name, "pic": String(d.get("pic", "")) if d.get("pic", null) != null else "", "broken": broken, "tip": tip}


## 2026-11-30: why the card `code` is forbidden this action (the peer's hand message `banned: { code: reason }`,
## game/charges.mjs bannedCodes — the resolver's own predicate), "" when it is allowed.
static func ban(banned: Variant, code: String) -> String:
	if typeof(banned) != TYPE_DICTIONARY:
		return ""
	return String((banned as Dictionary).get(code, ""))
