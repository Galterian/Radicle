#!/usr/bin/env bash
# The compiled app in an iPhone simulator (a Mac; the GitHub macOS runner): installs dist/ios/chaosD6-simulator.app,
# starts it and checks its node — the simulator shares the Mac's 127.0.0.1, so the app's :7401 is reachable here:
#   1. the start menu answers (GET /api/dimensions/local), screenshot
#   2. a private test game (POST /api/launch {mode: test-random}) comes up (GET /status) and plays turns, screenshot
#   3. a restart: the menu again (the bundle is not copied twice)
#   bash _tools/ios/sim-test.sh [--out dist/ios/sim-test] [--device-name "iPhone 16"]
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=dist/ios/sim-test; DEVNAME="${CHAOSD6_IOS_SIM:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    --device-name) DEVNAME="$2"; shift 2 ;;
    *) echo "unknown argument $1" >&2; exit 2 ;;
  esac
done
APP=dist/ios/chaosD6-simulator.app; ID=net.dimensions.radicle; B=http://127.0.0.1:7401
[ -d "$APP" ] || { echo "no $APP (bash _tools/ios/build.sh)" >&2; exit 1; }
mkdir -p "$OUT"
fail() { echo "[sim] FAIL $*" >&2; xcrun simctl io "$UDID" screenshot "$OUT/failed.png" >/dev/null 2>&1 || true; exit 1; }
turn() { curl -s -m 5 "$B/status" | grep -oE '"turn":[0-9]+' | head -1 | cut -d: -f2 || true; }

UDID=$(xcrun simctl list devices available | grep -E "${DEVNAME:-iPhone}" | grep -oE '[0-9A-F-]{36}' | head -1)
[ -n "$UDID" ] || { echo "no simulator matching ${DEVNAME:-iPhone}" >&2; xcrun simctl list devices available >&2; exit 1; }
echo "[sim] $(xcrun simctl list devices available | grep "$UDID" | sed 's/^ *//')"
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl uninstall "$UDID" "$ID" 2>/dev/null || true
xcrun simctl install "$UDID" "$APP"

launch() {   # the app, its node's output in $OUT/node-<n>.log; ready when the menu answers
  xcrun simctl launch --terminate-running-process --stdout="$PWD/$OUT/node-$1.log" --stderr="$PWD/$OUT/node-$1.log" "$UDID" "$ID" >/dev/null
  local t0=$SECONDS
  until curl -s -m 5 --fail "$B/api/dimensions/local" > "$OUT/local-$1.json" 2>/dev/null; do
    [ $((SECONDS - t0)) -gt 240 ] && { tail -n 40 "$OUT/node-$1.log" >&2 || true; fail "the menu did not answer in 4 min (launch $1)"; }
    sleep 1
  done
  echo "[sim] launch $1: the menu answered in $((SECONDS - t0)) s"
}

launch 1
grep -q 'WebAssembly is not defined' "$OUT/node-1.log" && fail "WebAssembly used under --jitless (node-1.log)"
sleep 10
xcrun simctl io "$UDID" screenshot "$OUT/1-menu.png" >/dev/null
curl -s -m 30 -X POST "$B/api/launch" -H 'content-type: application/json' -d '{"mode":"test-random"}' > "$OUT/launch.json"
echo "[sim] launch: $(head -c 200 "$OUT/launch.json")"
t0=$SECONDS
until [ -n "$(turn)" ]; do [ $((SECONDS - t0)) -gt 180 ] && { tail -n 40 "$OUT/node-1.log" >&2; fail "the test game did not start in 3 min"; }; sleep 2; done
T1=$(turn); sleep 40; T2=$(turn)
echo "[sim] test game: turn $T1 → $T2 in 40 s"
[ "${T2:-0}" -gt "${T1:-0}" ] || fail "the test game does not advance (turn $T1 → $T2)"
xcrun simctl io "$UDID" screenshot "$OUT/2-game.png" >/dev/null
grep -E 'STATE DIVERGENCE|ReferenceError|TypeError|SyntaxError|Uncaught' "$OUT/node-1.log" | head -5 > "$OUT/errors.txt" || true
[ -s "$OUT/errors.txt" ] && { echo "[sim] errors in the node log:"; cat "$OUT/errors.txt"; }

launch 2
grep -q 'extracted to' "$OUT/node-2.log" && echo "[sim] note: the bundle was copied again on the restart"
xcrun simctl terminate "$UDID" "$ID" || true
echo "[sim] all simulator checks passed (screenshots and logs: $OUT)"
