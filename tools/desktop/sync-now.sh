#!/usr/bin/env bash
# One shortcut for a second desktop (user 2026-12-23, BLACKPINK: "some script to do it all"): update the install,
# make sure the game runs, press the profile's Sync, and say whether it worked. Run it inside that machine's Ubuntu:
#
#   curl -fsSL https://dimensions-4e9ae.web.app/install/chaosd6-sync-now.txt | bash
#   bash tools/desktop/sync-now.sh [--dir ~/chaosD6] [--no-update] [--wait SECONDS]
#
#   1. update: tools/desktop/wsl-install.sh --no-start (pulls the code + definition repos, npm, the model's hash);
#      --no-update skips it
#   2. the game: if nothing answers on :7357…7360, chaosd6-play starts in the background and keeps running
#      (log /tmp/chaosd6-sync-now.log) — you can open http://127.0.0.1:7357 right after
#   3. Sync: POST /api/profile/sync (the profile page's Sync button), then the status is polled until it settles
#   4. the answer: "synced" exits 0; anything else prints the state, its message and the last sync log lines, exits 1
set -o pipefail

DIR="$HOME/chaosD6"; UPDATE=1; WAIT=90
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift ;;
    --no-update) UPDATE=0 ;;
    --wait) WAIT="$2"; shift ;;
    -h|--help) sed -n '2,13p' "$0" 2>/dev/null | grep '^#' || echo "see https://dimensions-4e9ae.web.app/install"; exit 0 ;;
    *) echo "unknown argument $1 (--help)" >&2; exit 2 ;;
  esac
  shift
done
say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
BASE="${CHAOSD6_INSTALL_BASE:-https://dimensions-4e9ae.web.app/install}"
export PATH="$HOME/.local/bin:$PATH"
[ -f "$HOME/.config/chaosd6/env" ] && . "$HOME/.config/chaosd6/env"
command -v node >/dev/null || { export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"; }

# ---- 1. update
if [ "$UPDATE" = 1 ]; then
  say "1/3 update"
  # run from a checkout: its wsl-install.sh; piped from curl: the published one (an old --dir copy cannot update itself)
  HERE=""; [ -f "${BASH_SOURCE[0]:-}" ] && HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || true)"   # empty when piped from curl
  if [ -n "$HERE" ] && [ -f "$HERE/wsl-install.sh" ]; then
    bash "$HERE/wsl-install.sh" --dir "$DIR" --no-start || echo "!! the update failed (above) — syncing with what is installed"
  else
    curl -fsSL "$BASE/chaosd6-wsl-install.txt" | bash -s -- --dir "$DIR" --no-start || echo "!! the install failed (above)"
  fi
  [ -f "$HOME/.config/chaosd6/env" ] && . "$HOME/.config/chaosd6/env"
fi
[ -d "$DIR/game" ] || { echo "no game in $DIR (use --dir)" >&2; exit 2; }
echo "game: $(git -C "$DIR" rev-parse --abbrev-ref HEAD 2>/dev/null) @ $(git -C "$DIR" log -1 --format='%h %cd' --date=short 2>/dev/null)"

# ---- 2. the game's server (the profile API lives in ui-server.mjs)
say "2/3 the game"
find_ui() { for p in 7357 7358 7359 7360; do curl -fsS -m 3 "http://127.0.0.1:$p/api/profile/sync" 2>/dev/null | grep -q '"state"' && { echo "$p"; return 0; }; done; return 1; }
PORT="$(find_ui)"
# a game that answers without the profile API is an old one (it would hold :7357, the new one lands on :7359 and is
# just as old if the update failed) — say so instead of starting another
if [ -z "$PORT" ]; then
  for p in 7357 7358 7359 7360; do
    curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$p/" 2>/dev/null || continue
    echo "!! an old game runs on :$p (no profile Sync there). Stop it, then run this again:"
    echo "   pkill -f start-all.mjs; pkill -f ui-server.mjs"
    exit 1
  done
fi
if [ -z "$PORT" ]; then
  if command -v chaosd6-play >/dev/null; then setsid chaosd6-play > /tmp/chaosd6-sync-now.log 2>&1 < /dev/null &
  else setsid bash -c 'cd "$1/game" && exec node start-all.mjs' _ "$DIR" > /tmp/chaosd6-sync-now.log 2>&1 < /dev/null &
  fi
  for _ in $(seq 1 40); do sleep 1; PORT="$(find_ui)" && break; done
  if [ -z "$PORT" ]; then
    if grep -q '^\[ui-server\] http' /tmp/chaosd6-sync-now.log 2>/dev/null && [ ! -f "$DIR/game/tools/defs-build.mjs" ]; then
      echo "!! the game started but is too old for Sync ($(git -C "$DIR" log -1 --format='%h %cd' --date=short)) — the update above did not reach it"
    else echo "!! the game did not start — /tmp/chaosd6-sync-now.log:"; fi
    tail -20 /tmp/chaosd6-sync-now.log; exit 1
  fi
  echo "started the game (keeps running): http://127.0.0.1:$PORT"
else
  echo "the game already runs: http://127.0.0.1:$PORT"
fi
API="http://127.0.0.1:$PORT/api/profile/sync"

# ---- 3. Sync
say "3/3 Sync"
field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const o=JSON.parse(s);console.log(o[process.argv[1]]??"")}catch{console.log("")}})' "$1"; }
J="$(curl -fsS -m 120 -X POST "$API" 2>&1)" || { echo "!! Sync request failed: $J"; exit 1; }
STATE="$(echo "$J" | field state)"
end=$((SECONDS + WAIT))
while [ "$STATE" = starting ] || [ "$STATE" = syncing ] || [ -z "$STATE" ]; do
  [ $SECONDS -ge $end ] && break
  sleep 3; J="$(curl -fsS -m 10 "$API" 2>/dev/null)"; STATE="$(echo "$J" | field state)"
done
MSG="$(echo "$J" | field message)"; TEAM="$(echo "$J" | field team)"; LAST="$(echo "$J" | field last_sync)"
echo "state:   $STATE"
echo "message: $MSG"
[ -n "$TEAM" ] && echo "team:    $TEAM"
[ -n "$LAST" ] && echo "last:    $LAST"
if [ "$STATE" = synced ]; then printf '\n\033[1;32mOK — the profile is on Radicle.\033[0m\n'; exit 0; fi
printf '\n\033[1;31mNot synced (%s).\033[0m\n' "$STATE"
case "$STATE" in
  awaiting-approval) echo "Approve this device on a device that already owns the team (profile page → Sync → approve)." ;;
  offline) echo "The seed did not answer — check the network, then run this again with --no-update." ;;
  no-team) echo "Set a team name on the profile page, then run this again with --no-update." ;;
esac
for f in /tmp/chaosd6-sync-now.log /tmp/chaos-A.log; do
  [ -f "$f" ] && grep -i 'profile\|sync\|radicle' "$f" | tail -8 && break
done
exit 1
