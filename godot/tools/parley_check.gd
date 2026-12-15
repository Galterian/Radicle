extends SceneTree
## Headless check of the Godot talk card + parley popups (scripts/Parley.gd, parity of game/js/main.js Phase C).
##   godot --headless --path godot -s tools/parley_check.gd   → "all parley checks passed (N)" / exit 1

const P := preload("res://scripts/Parley.gd")
const TM := preload("res://scripts/TradeMarks.gd")

var fails := 0
var n := 0
var peers: Array = []
var me := "peer:player-1"
var sent: Array = []
var logs: Array = []


func ok(cond: bool, msg: String) -> void:
	n += 1
	if not cond:
		fails += 1
		print("FAIL ", msg)


func _with_meta(node: Node, meta: String, out: Array) -> Array:
	if node.has_meta(meta) and not node.is_queued_for_deletion():
		out.append(node)
	for c in node.get_children():
		_with_meta(c, meta, out)
	return out


func _init() -> void:
	await process_frame
	# ---- talkable (main.js talkableUnit)
	var hero := {"peer_id": me, "alliance": "player", "character_id": "c1", "life": 5, "tile_q": 0, "tile_r": 0}
	var vil := {"peer_id": "peer:v1", "npc_id": "npc_x", "life": 3, "tile_q": 1, "tile_r": 0, "name": "Odo"}
	var merc := {"peer_id": "peer:m1", "owner_peer_id": me, "life": 3, "tile_q": 2, "tile_r": 0, "name": "Merc"}
	var shadow := {"peer_id": "peer:s1", "shadow_of": "peer:x", "led_by": me, "life": 3, "tile_q": 3, "tile_r": 0}
	var ally := {"peer_id": "peer:ally-1", "alliance": "npc_a", "character_id": "c2", "life": 4, "tile_q": 0, "tile_r": 1, "name": "Anna"}
	var foe := {"peer_id": "peer:foe-1", "alliance": "npc_b", "character_id": "c3", "life": 4, "tile_q": 0, "tile_r": 2}
	var dead := {"peer_id": "peer:ally-2", "alliance": "player", "character_id": "c4", "life": 0, "tile_q": 0, "tile_r": 3}
	var other_merc := {"peer_id": "peer:m2", "owner_peer_id": "peer:other", "character_id": "", "life": 3, "tile_q": 0, "tile_r": 4}
	ok(not P.talkable(hero, me, "player"), "not myself")
	ok(P.talkable(vil, me, "player"), "a villager")
	ok(P.talkable(merc, me, "player") and P.talkable(shadow, me, "player"), "units I lead")
	ok(P.talkable(ally, me, "player"), "an ally hero (npc_a = side A)")
	ok(not P.talkable(foe, me, "player"), "no parley with a hostile hero")
	ok(not P.talkable(dead, me, "player"), "not the dead")
	ok(not P.talkable(other_merc, me, "player"), "not another player's follower")
	ok(P.side_of("player_c") == "C" and P.side_of("npc_a") == "A", "sides")

	# ---- the node
	var pl: Control = P.new()
	pl.peers_provider = func() -> Array: return peers
	pl.my_peer_id_provider = func() -> String: return me
	pl.send_requested.connect(func(k: String, p: Dictionary): sent.append([k, p]))
	pl.log_requested.connect(func(t: String): logs.append(t))
	root.add_child(pl)
	await process_frame
	peers = [hero, vil, merc, ally, foe]
	ok(not pl.talk_at(Vector2i(0, 2)), "a click on the hostile hero opens nothing")
	ok(pl.talk_at(Vector2i(0, 1)), "a click on the ally hero opens its card")
	ok(sent.size() == 1 and sent[0][0] == "talk" and sent[0][1].get("npc") == "peer:ally-1" and not sent[0][1].has("topic"), "asks its menu")
	pl.on_message({"kind": "talk", "npc": "peer:ally-1", "who": "hero", "name": "Anna", "title": "Pride Guardian", "dist": 1,
		"topics": [{"id": "p_raid", "ask": "Come with us on our Raid"}, {"id": "p_search", "ask": "I am searching for …"},
			{"id": "p_trade", "ask": "Trade me Haste for Fireball"}, {"id": "bye", "ask": "Farewell."}]})
	await process_frame
	var btns := _with_meta(pl, "parley_topic", [])
	ok(btns.size() == 4, "four topics shown (%d)" % btns.size())
	ok(pl.get_node("TalkCard").visible, "card visible")
	(btns[2] as Button).pressed.emit()
	ok(sent.back()[0] == "talk" and sent.back()[1].get("topic") == "p_trade", "a topic click sends it")
	pl.on_message({"kind": "talk", "npc": "peer:ally-1", "who": "hero", "name": "Anna", "topics": [], "answer": {"topic": "p_trade", "ask": "Trade me Haste for Fireball", "text": "That is a deal"}})
	await process_frame
	var ans := _with_meta(pl, "parley_answer", [])
	ok(ans.size() == 1 and "That is a deal" in (ans[0] as Label).text, "the answer shows")
	pl.on_message({"kind": "talk", "npc": "peer:other", "topics": [{"id": "x", "ask": "x"}]})
	ok(_with_meta(pl, "parley_topic", []).size() == 0, "another unit's menu is ignored")
	pl.ask_topic("bye")
	ok(not pl.get_node("TalkCard").visible and pl.talk_npc == "", "bye closes")
	# follower commands
	ok(pl.talk_at(Vector2i(2, 0)), "my follower opens")
	pl.on_message({"kind": "talk", "npc": "peer:m1", "who": "follower", "name": "Merc", "followers": 1,
		"topics": [{"id": "cmd:hold", "ask": "Hold the line!"}, {"id": "cmd:fallback", "ask": "Full back!"}, {"id": "cmd:follow", "ask": "Follow my lead!", "disabled": "already"}]})
	await process_frame
	var cb := _with_meta(pl, "parley_topic", [])
	ok(cb.size() == 3 and (cb[2] as Button).disabled, "commands, the current one disabled")
	(cb[0] as Button).pressed.emit()
	ok(sent.back()[1].get("topic") == "cmd:hold", "Hold the line! sent")

	# ---- popups
	pl.on_message({"kind": "parley_ask", "id": "pa1", "ask": "raid", "name": "Kestrel", "text": "Kestrel: Come with us on our Raid!", "yes": "Yes, I'll help", "no": "No, not interested"})
	pl.on_message({"kind": "parley_ask", "id": "pa2", "ask": "trade", "name": "Kestrel", "text": "Trade me X for Y", "yes": "That is a deal", "no": "No"})
	await process_frame
	ok(pl.get_node("ParleyPopup").visible and _with_meta(pl, "parley_ask", []).size() == 2, "two popups")
	var rb := _with_meta(pl, "parley_reply", [])
	ok(rb.size() == 4 and (rb[0] as Button).text == "Yes, I'll help" and (rb[3] as Button).text == "No", "their answers")
	(rb[3] as Button).pressed.emit()
	await process_frame
	ok(sent.back()[0] == "parley_reply" and sent.back()[1].get("id") == "pa2" and sent.back()[1].get("yes") == false, "No sent")
	ok(_with_meta(pl, "parley_ask", []).size() == 1, "that popup gone")
	pl.reply("pa2", true)
	ok(sent.back()[1].get("id") == "pa2" and sent.back()[0] == "parley_reply" and sent.back()[1].get("yes") == false, "answered once only")
	pl.on_message({"kind": "parley_done", "id": "pa1"})
	await process_frame
	ok(not pl.get_node("ParleyPopup").visible, "parley_done (timeout) closes it")
	pl.on_message({"kind": "banter", "lines": [{"peer_id": "peer:ally-1", "text": "Not interested"}]})
	ok(logs.back() == "Anna: \"Not interested\"", "balloon logged with the name (%s)" % logs.back())

	# ---- the village Dragon's stash (2026-11-30, main.js stashPopup)
	pl.on_message({"kind": "talk", "npc": "peer:dragon-1", "topics": [], "answer": {"topic": "stash_in", "ask": "Depose to dragon stash:", "text": "Show me what you would leave with me."},
		"stash": {"mode": "deposit", "v": "vil:1,2", "village": "Highbridge", "dragon": "Ember", "cards": [{"kind": "skill", "id": "haste", "name": "Haste", "card": {"kind": "skill", "id": "haste"}}, {"kind": "effect", "id": "fireball", "name": "Fireball", "card": {"kind": "effect", "id": "fireball"}}]}})
	await process_frame
	var sc := _with_meta(pl, "stash_card", [])
	ok(pl.get_node("StashPopup").visible and sc.size() == 2 and "Fireball" in (sc[1] as Button).text, "the deposit popup lists my free cards")
	ok(_with_meta(pl, "stash_answer", []).size() == 1, "the Dragon's answer shows")
	(sc[1] as Button).pressed.emit()
	await process_frame
	ok(sent.back()[0] == "stash_move" and sent.back()[1].get("op") == "deposit" and sent.back()[1].get("npc") == "peer:dragon-1" and sent.back()[1].get("card", {}).get("id") == "fireball", "a click deposits that card")
	ok((_with_meta(pl, "stash_card", [])[0] as Button).disabled, "one move per click until the answer")
	pl.on_message({"kind": "talk", "npc": "peer:dragon-1", "topics": [], "answer": {"topic": "stash_out", "ask": "Withdraw from dragon stash:", "text": "Which one?"},
		"stash": {"mode": "withdraw", "v": "vil:1,2", "village": "Highbridge", "dragon": "Ember", "cards": [{"dep": "0123456789abcdef", "kind": "effect", "id": "fireball", "name": "Fireball", "card": {"kind": "effect", "id": "fireball"}}]}})
	await process_frame
	sc = _with_meta(pl, "stash_card", [])
	ok(sc.size() == 1 and not (sc[0] as Button).disabled, "the withdraw popup lists my stash here")
	(sc[0] as Button).pressed.emit()
	ok(sent.back()[0] == "stash_move" and sent.back()[1].get("op") == "withdraw" and sent.back()[1].get("dep") == "0123456789abcdef", "a click withdraws by deposit id")
	(_with_meta(pl, "stash_close", [])[0] as Button).pressed.emit()
	ok(not pl.get_node("StashPopup").visible and pl.stash_npc == "", "X closes the stash popup")

	# ---- trade marks (TradeMarks.gd, parity of renderer.js drawTradeMarks)
	var tm: Node2D = TM.new()
	var clock := [1_000_000.0]
	tm.now_ms = func() -> float: return clock[0]
	root.add_child(tm)
	await process_frame
	var mark := {"s": "pending", "t": "⇄ pending: Fireball for Frost Nova", "w": "peer:ally-1", "at": 999_000.0}
	tm.on_message({"kind": "peers", "peers": [{"peer_id": me, "tile_q": 2, "tile_r": 3, "trade_mark_json": JSON.stringify(mark)}]})
	ok(tm.shown.size() == 1 and tm.shown[0].text == "pending: Fireball for Frost Nova" and tm.shown[0].kind == "pending", "a snapshot mark shows (icon drawn, text without the glyph)")
	ok(tm.get_child_count() == 1, "one floating label over the hero's hex")
	tm.on_message({"kind": "peers", "peers": [{"peer_id": me, "tile_q": 2, "tile_r": 3, "trade_mark_json": JSON.stringify(mark)}]})
	ok(tm.shown.size() == 1, "the same mark again: not shown twice")
	tm.on_message({"kind": "trade_mark", "peer_id": me, "mark": {"s": "returned", "t": "⇄ card returned: Fireball", "at": 1_000_500.0}})
	ok(tm.shown.size() == 2 and tm.shown[1].kind == "returned", "my own peer's mark at once")
	tm.on_message({"kind": "trade_mark", "peer_id": "peer:ally-1", "mark": {"s": "done", "t": "⇄ done", "at": 100.0}})
	ok(tm.shown.size() == 2, "an old mark is no news")
	ok(TM.colour_of("done") != TM.colour_of("pending") and TM.colour_of("bogus") == TM.colour_of("pending"), "colour by outcome")

	if fails > 0:
		print("%d of %d parley checks FAILED" % [fails, n])
	else:
		print("all parley checks passed (%d)" % n)
	quit(1 if fails > 0 else 0)
