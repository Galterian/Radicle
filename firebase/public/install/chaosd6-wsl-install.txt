#!/usr/bin/env bash
# A brand-new WSL Ubuntu → a whole chaosD6 desktop (user 2026-12-18: "a script that will clone and install everything
# on a new WSL ubuntu instance + 1.7B"). Run it as your normal user inside the new Ubuntu; sudo is asked for the
# packages only:
#
#   curl -fsSL https://dimensions-4e9ae.web.app/install/chaosd6-wsl-install.txt | bash
#   bash tools/desktop/wsl-install.sh [--dir ~/chaosD6] [--seed NID@HOST:8776] [--alias NAME] [--branch NAME]
#                                     [--no-llm] [--big] [--no-defs] [--no-resources] [--dev] [--no-start]
#
#   1. tools/setup-desktop.sh (this checkout's, or downloaded next to this file): apt packages, Node 22 (nvm), the
#      Radicle CLI, YOUR identity (`rad auth` asks for an alias and a passphrase the first time; the key stays in
#      ~/.radicle), the node wired to the seed only (static peers), the Code repo cloned into --dir, Dimensions /
#      Effects / Skills / Classes / Profiles seeded, `npm install` in game/, ~/.config/chaosd6/env and chaosd6-play
#   2. the 1.7B: llama-server + Qwen3-1.7B Q4_K_M (sha256-pinned, ~1.2 GB) in ~/.local/share/chaosd6-llm, the user
#      unit chaosd6-llm on 127.0.0.1:8095 (the AI bots look there first); --big also the 8B on :8096 (5 GB download,
#      give WSL ≥ 12 GB of RAM: .wslconfig memory=); --no-llm: none (the bots then use the seed's)
#   3. working copies of the definition repos next to the checkout — where the game looks for them:
#      ../chaosd6-effects-repo, ../chaosd6-skills-repo, ../chaosd6-classes-repo, ../chaosd6-gamemodels-repo
#      (--no-defs: not), and the media ../chaosd6-resources-repo (~1 GB; --no-resources: not — the game then takes
#      its pictures from the seed's /pack)
#   4. a check: node --check game/peer.mjs, the launcher answers on http://127.0.0.1:7357 (--no-start: not run)
#
# WSL without systemd: the 1.7B then runs in a screen session (start it again after a reboot with
# tools/llm/llm-desktop.sh start), or add "[boot] systemd=true" to /etc/wsl.conf and run `wsl --shutdown` once.
# Idempotent: run it again to update (pulls the repos, re-checks the model's hash).
set -euo pipefail

DIR="$HOME/chaosD6"; LLM=1; BIG=0; DEFS=1; RES=1; START=1; SD=()
SEED="${CHAOSD6_SEED:-z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT@92-5-138-121.sslip.io:8776}"
BASE="${CHAOSD6_INSTALL_BASE:-https://dimensions-4e9ae.web.app/install}"
DL="${CHAOSD6_DOWNLOADS:-https://92-5-138-121.sslip.io/downloads}"   # big files (the media bundle)
# name rid — working copies the tools read (defs-build.mjs, gamemodels.mjs, asset-root.mjs)
DEF_REPOS=(
  "chaosd6-effects-repo rad:z9X3fYPnz8QZnBmfnCaoY73zeKRZ"
  "chaosd6-skills-repo rad:z2L7U9KeYdiynSmeg9gNoE84BP3i5"
  "chaosd6-classes-repo rad:zBCekM1pp1DM1WcVZFFXWH3FGXsi"
  "chaosd6-gamemodels-repo rad:z48usa3nUHDWMc67TYwiFzL8DixbC"
)
RES_REPO="chaosd6-resources-repo rad:zZA4j9cK1QF5ThY3KjEoLV4HTd14"
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift ;;
    --seed) SEED="$2"; shift ;;
    --alias|--branch) SD+=("$1" "$2"); shift ;;
    --no-llm) LLM=0 ;;
    --big) BIG=1 ;;
    --no-defs) DEFS=0 ;;
    --no-resources) RES=0 ;;
    --dev|--no-apt) SD+=("$1") ;;
    --no-start) START=0 ;;
    -h|--help) sed -n '2,25p' "$0" 2>/dev/null | grep '^#' || echo "see https://dimensions-4e9ae.web.app/install"; exit 0 ;;
    *) echo "unknown argument $1 (--help)" >&2; exit 2 ;;
  esac
  shift
done
case "$SEED" in z6Mk*@*:*) ;; *) echo "--seed must look like z6Mk…@host:8776" >&2; exit 2 ;; esac
SEED_NID="${SEED%%@*}"
say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
[ "$(id -u)" != 0 ] || { echo "run this as your normal user, not root (sudo is asked for when needed)" >&2; exit 1; }
grep -qi microsoft /proc/version 2>/dev/null || echo "(this is not WSL — it works on any Ubuntu / Debian too)"
# WSL appends Windows' PATH (/mnt/c/…): a Windows node / npm there breaks nvm — only the Linux ones (field test 2026-12-19)
PATH="$(printf '%s' "$PATH" | tr ':' '\n' | grep -v '^/mnt/' | paste -sd: -)"; export PATH
DIR="${DIR/#\~/$HOME}"; PARENT="$(dirname "$DIR")"
# piped from curl, stdin is the script: questions (rad auth) go to the terminal
TTY=/dev/stdin; [ -t 0 ] || { [ -r /dev/tty ] && TTY=/dev/tty; }

# ---- 1. the desktop node (setup-desktop.sh)
say "1/4 the desktop node (tools/setup-desktop.sh) in $DIR"
HERE=""; [ -f "${BASH_SOURCE[0]:-}" ] && HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || true)"   # empty when piped from curl
# run from a checkout: that checkout's copy; piped from curl: the published one — --dir's copy can be from an old
# game that cannot update itself (BLACKPINK 2026-12-30), it is only the fallback when the download fails
if [ -n "$HERE" ] && [ -f "$HERE/../setup-desktop.sh" ]; then SETUP="$HERE/../setup-desktop.sh"
else
  command -v curl >/dev/null || { sudo apt-get update -qq && sudo apt-get install -y -qq curl ca-certificates; }
  SETUP="$(mktemp --suffix=-setup-desktop.sh)"
  curl -fsSL "$BASE/chaosd6-setup-desktop.txt" -o "$SETUP" \
    || { [ -f "$DIR/tools/setup-desktop.sh" ] && SETUP="$DIR/tools/setup-desktop.sh" && echo "(download failed — using $SETUP)"; } \
    || { echo "!! could not download $BASE/chaosd6-setup-desktop.txt" >&2; exit 1; }
fi
LLM_FLAG=(); [ "$LLM" = 1 ] && LLM_FLAG=(--with-llm)
bash "$SETUP" --dir "$DIR" --seed "$SEED" "${LLM_FLAG[@]}" "${SD[@]}" < "$TTY"
export NVM_DIR="$HOME/.nvm"; set +eu; . "$NVM_DIR/nvm.sh"; nvm use 22 >/dev/null; set -eu   # nvm is not written for set -eu
export PATH="$HOME/.radicle/bin:$HOME/.local/bin:$PATH"

# ---- 2. the 1.7B (setup-desktop.sh --with-llm installed it) and the 8B
if [ "$LLM" = 1 ]; then
  say "2/4 the 1.7B$([ "$BIG" = 1 ] && echo ' and the 8B') (llama.cpp)"
  [ "$BIG" = 1 ] && LLM_TIER=big bash "$DIR/tools/llm/llm-desktop.sh" install
  for _ in $(seq 1 60); do curl -fsS http://127.0.0.1:8095/health >/dev/null 2>&1 && break; sleep 2; done
  curl -fsS http://127.0.0.1:8095/health >/dev/null 2>&1 && echo "the 1.7B answers on http://127.0.0.1:8095" \
    || echo "(the 1.7B is still loading: bash $DIR/tools/llm/llm-desktop.sh status)"
  systemctl --user show-environment >/dev/null 2>&1 \
    || echo "no systemd in this WSL: after a reboot start it with  bash $DIR/tools/llm/llm-desktop.sh start$([ "$BIG" = 1 ] && echo "  (and LLM_TIER=big … start)")"
else say "2/4 the 1.7B: skipped (--no-llm)"; fi

# ---- 3. the definition repos and the media, next to the checkout
clone() {   # name rid [tries] → 0 when the working copy is there
  local name=$1 rid=$2 tries=${3:-1} i
  if [ -d "$PARENT/$name/.git" ]; then
    echo "-- $name: there, updating"
    (cd "$PARENT/$name" && { rad sync --fetch --seed "$SEED_NID" --replicas 1 >/dev/null 2>&1 || true; } && git pull --ff-only --quiet 2>/dev/null || true)
    return 0
  fi
  echo "-- $name ($rid)"
  rad seed "$rid" --scope all --no-fetch >/dev/null 2>&1 || true
  for i in $(seq 1 "$tries"); do
    # a big repo: the fetch into ~/.radicle/storage first (a timed-out try keeps what it got), then the working copy
    [ "$tries" -gt 1 ] && { rad sync --fetch "$rid" --seed "$SEED_NID" --replicas 1 --timeout 30min >/dev/null 2>&1 || true; }
    (cd "$PARENT" && rad clone "$rid" "$name" --scope all --seed "$SEED_NID" --timeout 30min) && return 0
    rm -rf "${PARENT:?}/$name.partial"; [ -d "$PARENT/$name" ] && [ ! -d "$PARENT/$name/.git" ] && mv "$PARENT/$name" "$PARENT/$name.partial"
    [ "$i" -lt "$tries" ] && { echo "   try $i/$tries failed (the seed timed out) — again in 30 s"; sleep 30; }
  done
  echo "!! $name did not clone now (the seed may be busy): run this script again"
  return 1
}
say "3/4 the definition repos$([ "$RES" = 1 ] && echo ' and the media') in $PARENT"
if [ "$DEFS" = 1 ]; then for r in "${DEF_REPOS[@]}"; do clone ${r%% *} ${r##* }; done; else echo "definitions: skipped (--no-defs)"; fi
# the media (~1.9 GB) over HTTPS: a git bundle on OCI's download folder (game/tools/oci/resources-bundle.sh) —
# the seed times out on a p2p fetch that big (2026-12-21); resumable, sha256-checked; a newer bundle updates the copy
res_bundle() {   # → 0 when the working copy is there and at the published commit
  local name=${RES_REPO%% *} rid=${RES_REPO##* } vj sha commit size b
  b="$PARENT/.$name.bundle"
  vj="$(curl -fsSL -m 20 "$DL/version-resources.json" 2>/dev/null)" || { echo "-- $name: no bundle on $DL"; return 1; }
  sha="$(printf '%s' "$vj" | grep -o '"sha256": "[0-9a-f]*"' | grep -o '[0-9a-f]\{64\}' || true)"
  commit="$(printf '%s' "$vj" | grep -o '"commit": "[0-9a-f]*"' | grep -o '[0-9a-f]\{40\}' || true)"
  size="$(printf '%s' "$vj" | grep -o '"size": [0-9]*' | grep -o '[0-9]*$' || echo 0)"
  [ -n "$sha" ] && [ -n "$commit" ] || { echo "-- $name: $DL/version-resources.json is not readable"; return 1; }
  if [ -d "$PARENT/$name/.git" ] && git -C "$PARENT/$name" merge-base --is-ancestor "$commit" HEAD 2>/dev/null; then
    echo "-- $name: there, at the published media (${commit:0:9})"; return 0
  fi
  echo "-- $name: over HTTPS, $(awk -v s="$size" 'BEGIN { printf "%.1f GB", s / 1e9 }') ($DL)"
  if [ ! -f "$b" ] || [ "$(sha256sum "$b" | cut -d' ' -f1)" != "$sha" ]; then
    local rc=0
    curl -fL -C - --retry 5 --retry-delay 10 --progress-bar -o "$b" "$DL/chaosd6-resources.bundle" || rc=$?
    if [ "$rc" = 33 ]; then   # the server will not resume: from the start
      rm -f "$b"; rc=0; curl -fL --retry 5 --retry-delay 10 --progress-bar -o "$b" "$DL/chaosd6-resources.bundle" || rc=$?
    fi
    [ "$rc" = 0 ] || { echo "   the download stopped — run this script again (it resumes where it stopped)"; return 1; }
    [ "$(sha256sum "$b" | cut -d' ' -f1)" = "$sha" ] || { echo "   the download does not match its sha256 — removed; run this script again"; rm -f "$b"; return 1; }
  fi
  if [ -d "$PARENT/$name/.git" ]; then   # an older copy: fast-forward it from the bundle
    git -C "$PARENT/$name" fetch -q "$b" "main:refs/remotes/bundle/main" && git -C "$PARENT/$name" merge -q --ff-only bundle/main \
      || { echo "   !! $name has local changes or another history — not updated"; return 1; }
  else
    echo "   unpacking …"
    git clone -q --branch main "$b" "$PARENT/$name" || { rm -rf "${PARENT:?}/$name"; return 1; }
    # a Radicle working copy like rad clone's: later (small) updates can come p2p
    git -C "$PARENT/$name" remote remove origin
    git -C "$PARENT/$name" remote add rad "rad://${rid#rad:}"
    git -C "$PARENT/$name" config branch.main.remote rad; git -C "$PARENT/$name" config branch.main.merge refs/heads/main
  fi
  rm -f "$b"
  echo "   $name @ $(git -C "$PARENT/$name" log -1 --format='%h %cd' --date=short)"
}
if [ "$RES" = 1 ]; then
  # without it the game still runs — the pictures come from the seed's /pack (as --no-resources)
  res_bundle || clone ${RES_REPO%% *} ${RES_REPO##* } 3 \
    || echo "   media: for now the pictures come from the seed's /pack — re-run this script later to get the local copy"
else echo "media: skipped (--no-resources: pictures from the seed's /pack)"; fi
if [ "$DEFS" = 1 ]; then
  if [ ! -f "$DIR/game/tools/defs-build.mjs" ]; then
    echo "!! $DIR is on an old game ($(git -C "$DIR" rev-parse --abbrev-ref HEAD) @ $(git -C "$DIR" log -1 --format=%cd --date=short)) without tools/defs-build.mjs — re-run with --branch feature/godot-use"
  else
    DEFS_OUT="$(cd "$DIR/game" && node tools/defs-build.mjs all --check 2>&1)" && echo "$DEFS_OUT" | tail -1 \
      || { echo "!! the definitions check failed:"; echo "$DEFS_OUT"; }
  fi
fi

# ---- 4. check
say "4/4 check"
(cd "$DIR/game" && node --check peer.mjs && echo "peer.mjs ok")
if [ "$START" = 1 ]; then
  if curl -fsS -o /dev/null http://127.0.0.1:7357/ 2>/dev/null; then echo "a launcher already runs on :7357 (not started again)"; START=0; fi
fi
if [ "$START" = 1 ]; then
  setsid bash -c '. "$HOME/.config/chaosd6/env"; cd "$1/game" && exec node start-all.mjs' _ "$DIR" > /tmp/chaosd6-install-check.log 2>&1 &
  PID=$!
  ok=0; for _ in $(seq 1 30); do curl -fsS -o /dev/null http://127.0.0.1:7357/ 2>/dev/null && { ok=1; break; }; sleep 1; done
  kill -- -"$PID" 2>/dev/null || kill "$PID" 2>/dev/null || true
  [ "$ok" = 1 ] && echo "the launcher answers on http://127.0.0.1:7357" || echo "!! the launcher did not answer: see /tmp/chaosd6-install-check.log"
fi
cat <<EOF

Done. Play:   chaosd6-play        → open http://127.0.0.1:7357   (a new shell, or: . ~/.bashrc)
Update:       bash $DIR/tools/desktop/wsl-install.sh --dir $DIR$([ "$BIG" = 1 ] && echo ' --big')
Your node:    rad self --did      (seed $SEED_NID)
EOF
