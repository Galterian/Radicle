#!/usr/bin/env bash
# Set up a chaosD6 DESKTOP node from scratch so this machine can play: tools, a Radicle identity wired to the chaosD6
# seed, all 6 repos, the game checkout with its npm packages, a launcher. Linux or Windows WSL2 (Ubuntu 22.04/24.04);
# macOS works with --no-apt if git, curl, jq, python3 are installed.
#
#   curl -fsSLO <this file> && bash setup-desktop.sh            # fresh machine (no checkout yet)
#   tools/setup-desktop.sh [options]                            # from an existing checkout (re-run = update)
#
# Steps (each idempotent):
#   1. apt packages: git curl jq python3 python3-venv build-essential screen xz-utils ca-certificates (sudo)
#   2. Node 22 via nvm (the game needs >= 18; system Node 16 on old Ubuntu is too old)
#   3. Radicle CLI + node 1.10.3 (radicle.dev/install) into ~/.radicle/bin, PATH line in ~/.bashrc
#   4. `rad auth` — creates YOUR identity if missing (asks for a passphrase; empty = no prompt later, weaker)
#   5. ~/.radicle/config.json: the seed is the ONLY preferred seed and node.connect (one seed is enough), peers dynamic,
#      seedingPolicy block + explicit seeds below; the public-guard (tools/radicle-public-guard.mjs) `rad block`s every
#      public seed the node hears of (no iris / rosa / public networks — user 2026-12-21), then `rad node start`
#   6. repos: `rad clone` chaosD6 (Code) into --dir; seed + fetch Dimensions, Effects, Skills, Classes (scope all)
#      and Profiles (scope followed) from the seed only
#   7. game/: npm install (public registry, ignores any ~/.npmrc token)
#   8. optional: --with-llm  llama-server + Qwen3-1.7B for AI bots (tools/llm/llm-desktop.sh install, ~1.2 GB)
#               --dev       python venv with tools/requirements.txt (asset tools)
#   9. ~/.config/chaosd6/env (seed variables) + ~/.local/bin/chaosd6-play (starts the launcher on :7357)
#
# Options
#   --dir PATH          checkout location (default ~/chaosD6, or the checkout this script lives in)
#   --seed NID@HOST:PORT  the seed node (default the live chaosD6 OCI seed)
#   --alias NAME        Radicle alias for a new identity (default $USER)
#   --branch NAME       git branch to check out (default $CHAOSD6_BRANCH or feature/godot-use — the branch the game
#                       is developed on; the repo's default branch master is old)
#   --with-llm  --dev  --no-apt  --no-start (do not start the rad node / launcher test)
set -euo pipefail
# WSL appends Windows' PATH (/mnt/c/…): a Windows node / npm there breaks nvm ("npm error … C:\Users\…\AppData\Roaming\npm")
# — this script uses only the Linux ones (field test 2026-12-19)
PATH="$(printf '%s' "$PATH" | tr ':' '\n' | grep -v '^/mnt/' | paste -sd: -)"; export PATH
# the Radicle the network runs: 1.10.3 = heartwood commit 7e1cb406, the same as the seed (seed-provision.sh), the desktop
# rad / radicle-node, the Windows build and the Android FFI (godot/android/radicle-node/build.sh RADICLE_TAG) — bump together
RAD_VERSION="${CHAOSD6_RAD_VERSION:-1.10.3}"
# questions (rad auth, the node's passphrase) go to the terminal: this script may come through a pipe (curl | bash)
TTY=/dev/stdin; [ -t 0 ] || { [ -r /dev/tty ] && TTY=/dev/tty; }

SEED="z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT@92-5-138-121.sslip.io:8776"
CODE_RID="rad:zqZmP6itceBMqYwi1K1n8phQqCaj"
CODE_DELEGATE="z6Mkrh3gkVD8E4cJgibm1NDmStUCJuVASwmtq9C1Juvag6yy"   # galt — fallback when rad inspect cannot list the delegates
# name rid scope
OTHER_REPOS="Dimensions:rad:z2xbfJfwT3kukR73m8LXmmuvchEwr:all Effects:rad:z9X3fYPnz8QZnBmfnCaoY73zeKRZ:all Skills:rad:z2L7U9KeYdiynSmeg9gNoE84BP3i5:all Classes:rad:zBCekM1pp1DM1WcVZFFXWH3FGXsi:all Profiles:rad:z4Y11mZyhHRbkHMGN98w5gPwTWTFH:followed"
NODE_MAJOR=22
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$HERE/../game/peer.mjs" ]; then DIR="$(cd "$HERE/.." && pwd)"; else DIR="$HOME/chaosD6"; fi
ALIAS="${USER:-player}"; BRANCH="${CHAOSD6_BRANCH:-feature/godot-use}"; WITH_LLM=0; DEV=0; APT=1; START=1
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift ;;
    --seed) SEED="$2"; shift ;;
    --alias) ALIAS="$2"; shift ;;
    --branch) BRANCH="$2"; shift ;;
    --with-llm) WITH_LLM=1 ;;
    --dev) DEV=1 ;;
    --no-apt) APT=0 ;;
    --no-start) START=0 ;;
    -h|--help) sed -n '2,32p' "$0"; exit 0 ;;
    *) echo "unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done
case "$SEED" in z6Mk*@*:*) ;; *) echo "--seed must look like z6Mk…@host:8776" >&2; exit 2 ;; esac
SEED_NID="${SEED%%@*}"; SEED_ADDR="${SEED#*@}"; SEED_HOST="${SEED_ADDR%:*}"
BASE="${CHAOSD6_INSTALL_BASE:-https://dimensions-4e9ae.web.app/install}"
say() { printf '\n== %s\n' "$*"; }

# ------------------------------------------------------------------ 1. packages
if [ "$APT" = 1 ]; then
  say "apt packages (sudo)"
  command -v apt-get >/dev/null || { echo "no apt-get — install git curl jq python3 build tools yourself and re-run with --no-apt" >&2; exit 2; }
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git curl jq python3 python3-venv build-essential screen xz-utils ca-certificates >/dev/null
fi
for c in git curl jq python3; do command -v $c >/dev/null || { echo "missing $c" >&2; exit 2; }; done

# ------------------------------------------------------------------ 2. node
say "Node $NODE_MAJOR (nvm)"
export NVM_DIR="$HOME/.nvm"
if [ ! -s "$NVM_DIR/nvm.sh" ]; then
  curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | PROFILE=/dev/null bash >/dev/null
fi
# nvm is not written for `set -eu`: loaded and used without it. A Node 22 already there is kept, and so is your nvm
# default (only set when there is none)
set +eu; . "$NVM_DIR/nvm.sh"
nvm ls "$NODE_MAJOR" >/dev/null 2>&1 || nvm install "$NODE_MAJOR" >/dev/null
nvm use "$NODE_MAJOR" >/dev/null
[ -s "$NVM_DIR/alias/default" ] || nvm alias default "$NODE_MAJOR" >/dev/null
set -eu
command -v node >/dev/null || { echo "!! Node $NODE_MAJOR did not install (nvm): open a new terminal and run this again" >&2; exit 1; }
NODE_BIN="$(dirname "$(command -v node)")"
echo "node $(node -v) at $NODE_BIN"
grep -q 'NVM_DIR' "$HOME/.bashrc" 2>/dev/null || printf '\nexport NVM_DIR="$HOME/.nvm"\n[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"\n' >> "$HOME/.bashrc"

# ------------------------------------------------------------------ 3. radicle
say "Radicle"
export PATH="$HOME/.radicle/bin:$PATH"
# radicle.xyz/install now redirects to radicle.dev/install (so straight there, and -L); the version the network runs
if ! command -v radicle-node >/dev/null || [ "$(rad --version 2>/dev/null | cut -d' ' -f2)" != "$RAD_VERSION" ]; then
  echo "installing Radicle $RAD_VERSION (the version the network runs)"
  curl -sSfL https://radicle.dev/install | sh -s -- --version="$RAD_VERSION" | tail -3
fi
grep -q '.radicle/bin' "$HOME/.bashrc" 2>/dev/null || printf '\n# Radicle (chaosD6 setup-desktop.sh)\nexport PATH="$HOME/.radicle/bin:$PATH"\n' >> "$HOME/.bashrc"
rad --version

# ------------------------------------------------------------------ 4. identity
if ! rad self --did >/dev/null 2>&1; then
  say "rad auth — your Radicle identity (alias $ALIAS)"
  echo "   Choose a passphrase (or leave it empty). With a passphrase run 'rad auth' once per session before playing."
  rad auth --alias "$ALIAS" < "$TTY"
fi
# (rad self --nid is deprecated: the NID is the did:key without its prefix)
MY_NID="$(rad self --did | sed 's/^did:key://')"
echo "your NID: $MY_NID"
# `rad node status` exits 0 for a stopped node too: --only nid answers only while it runs (exit 2 when stopped)
node_up() { rad node status --only nid >/dev/null 2>&1; }
seed_up() { rad node status 2>/dev/null | grep -q "$SEED_NID.*✓"; }

# ------------------------------------------------------------------ 5. node config
say "node config: seed $SEED_NID@$SEED_ADDR"
CFG="$HOME/.radicle/config.json"
[ -f "$CFG" ] || rad config init --alias "$ALIAS" >/dev/null 2>&1 || echo '{}' > "$CFG"
cp "$CFG" "$CFG.bak-$(date +%Y%m%dT%H%M%S)"
# the public-guard: from the checkout, beside this script, or the install site (a fresh machine has no checkout yet)
GUARD="$HOME/.radicle/chaosd6-public-guard.mjs"
for g in "$DIR/tools/radicle-public-guard.mjs" "$HERE/radicle-public-guard.mjs"; do [ -f "$g" ] && { cp "$g" "$GUARD"; break; }; done
[ -f "$GUARD" ] || curl -fsSL "$BASE/chaosd6-radicle-public-guard.txt" -o "$GUARD" 2>/dev/null || rm -f "$GUARD"
# dynamic peers only behind the guard; without it static (connect to the seed only) — the no-public-networks rule wins
PEERS=dynamic
{ [ -f "$GUARD" ] && node --no-warnings -e "require('node:sqlite')" 2>/dev/null; } || { PEERS=static; echo "   !! no public-guard (needs its file and Node ≥ 22.13 for node:sqlite): peers stay static"; }
jq --arg s "$SEED_NID@$SEED_ADDR" --arg p "$PEERS" '
    .preferredSeeds = [$s]
  | .node = (.node // {})
  | .node.connect = [$s]
  | .node.peers = {type: $p}
  | .node.seedingPolicy = {default: "block", scope: "followed"}
' "$CFG" > "$CFG.new" && jq -e . "$CFG.new" >/dev/null && mv "$CFG.new" "$CFG"
jq -c '{preferredSeeds, node: (.node | {connect, peers, seedingPolicy})}' "$CFG"
rad follow "$SEED_NID" --alias chaos-oci-seed >/dev/null 2>&1 || true
guard_loop() {   # one per machine (pid file); stops by itself when the node stops
  [ "$PEERS" = dynamic ] || return 0
  setsid nohup node --no-warnings "$GUARD" --loop 30 --seed "$SEED_NID" >> "$HOME/.radicle/public-guard.log" 2>&1 < /dev/null &
}
if [ "$START" = 1 ]; then
  rad node stop >/dev/null 2>&1 || true; sleep 1
  if [ "$PEERS" = dynamic ]; then node --no-warnings "$GUARD" --seed "$SEED_NID" | sed 's/^/   /' || true; fi   # before the node dials anyone
  echo "   starting your Radicle node (your passphrase, if it asks)"
  rad node start < "$TTY" || true
  for _ in $(seq 1 30); do node_up && break; sleep 1; done
  node_up || { echo "!! the Radicle node did not start: rad node start, then run this again (rad node logs shows why)" >&2; exit 1; }
  guard_loop
  rad node connect "$SEED_NID@$SEED_ADDR" --timeout 20s 2>&1 | tail -1 || echo "   (could not reach the seed yet — check your network; continuing)"
  # the syncs below wait for the seed's session: without it rad reaches for routing-table seeds (all blocked);
  # a fresh node can take over 40 s (BLACKPINK 2026-12-30: every fetch "could not reach 1 seed", connected later)
  seed_up || { for i in $(seq 1 60); do seed_up && break; [ $((i % 20)) = 0 ] && rad node connect "$SEED_NID@$SEED_ADDR" --timeout 15s >/dev/null 2>&1; sleep 1; done; }
  seed_up && echo "   seed connected" || echo "   (no seed session after ~80 s — the fetches below retry)"
fi
# rad sync --fetch from the seed only, up to 3 tries (reconnects in between); prints the last result line
seed_fetch() {
  local out try
  for try in 1 2 3; do
    out="$(rad sync --fetch "$1" --seed "$SEED_NID" --replicas 1 --timeout 120sec 2>&1 | grep -E 'Fetched from|Target met|Target not met|Error: no seeds|Error:' | tail -1)"
    case "$out" in *"could not reach"*|*"Target not met"*|*"Error"*|"") ;; *) echo "$out"; return 0 ;; esac
    [ "$try" = 3 ] || { rad node connect "$SEED_NID@$SEED_ADDR" --timeout 15s >/dev/null 2>&1; for _ in $(seq 1 15); do seed_up && break; sleep 1; done; }
  done
  echo "${out:-fetch failed} (after 3 tries — re-run later)"; return 1
}

# ------------------------------------------------------------------ 6. repos
say "repos (fetched from the seed only)"
if [ -d "$DIR/.git" ]; then
  echo "checkout $DIR exists — fetching"
  rad seed "$CODE_RID" --scope all --no-fetch >/dev/null 2>&1 || true
  seed_fetch "$CODE_RID" | sed 's/^/   /' || true
  git -C "$DIR" fetch --all -q 2>/dev/null || true
else
  mkdir -p "$(dirname "$DIR")"
  rad clone "$CODE_RID" "$DIR" --scope all --seed "$SEED_NID" --timeout 10min
fi
# local changes must not freeze a desktop on an old game (BLACKPINK sat on 2026-11-02 for weeks): files the game
# rewrites while it runs (logs, pids, npm's lock) are put back; anything else is stashed (git stash list / pop)
DIRTY="$(git -C "$DIR" diff --name-only HEAD 2>/dev/null || true)"
if [ -n "$DIRTY" ]; then
  RUNTIME="$(printf '%s\n' "$DIRTY" | grep -E '(\.log|\.pid|(^|/)package-lock\.json)$' || true)"
  if [ -n "$RUNTIME" ]; then
    printf '%s\n' "$RUNTIME" | (cd "$DIR" && xargs -d '\n' git checkout -q --) \
      && echo "   put back $(printf '%s\n' "$RUNTIME" | wc -l) runtime file(s) (logs / pids / lock) so the update can pull"
  fi
  if ! git -C "$DIR" diff --quiet HEAD; then
    git -C "$DIR" stash push -q -m "chaosd6 update $(date +%F)" \
      && echo "   !! your own edits are stashed (git -C $DIR stash list; stash pop to get them back): $(git -C "$DIR" diff --name-only 'stash@{0}^' 'stash@{0}' | head -5 | paste -sd' ')"
  fi
fi
# the rad remote carries only the canonical refs (= master, the default branch, 2026-11-02): the game's branch lives in
# the delegate's namespace — fetch it from there into rad/<branch> (BLACKPINK 2026-12-30 sat on master's commit)
if [ -n "$BRANCH" ]; then
  RID_ID="${CODE_RID#rad:}"
  for dlg in $(rad inspect "$CODE_RID" --delegates 2>/dev/null | grep -o 'z6Mk[1-9A-HJ-NP-Za-km-z]*') $CODE_DELEGATE; do
    git -C "$DIR" fetch -q "rad://$RID_ID/$dlg" "+refs/heads/$BRANCH:refs/remotes/rad/$BRANCH" 2>/dev/null && break
  done
fi
# switch first, then pull — a re-run on a checkout left on master moves to the branch and updates it
if [ -n "$BRANCH" ] && [ "$(git -C "$DIR" rev-parse --abbrev-ref HEAD 2>/dev/null)" != "$BRANCH" ]; then
  if git -C "$DIR" rev-parse -q --verify "refs/remotes/rad/$BRANCH" >/dev/null || git -C "$DIR" rev-parse -q --verify "refs/heads/$BRANCH" >/dev/null; then
    git -C "$DIR" checkout -q "$BRANCH" && echo "on branch $BRANCH" || echo "   !! could not switch to $BRANCH (untracked files in the way?) — staying on $(git -C "$DIR" rev-parse --abbrev-ref HEAD)"
  else echo "   !! the seed has no branch $BRANCH — staying on $(git -C "$DIR" rev-parse --abbrev-ref HEAD)"; fi
fi
# fast-forward to the seed's copy of the branch (works without an upstream set, as on old checkouts)
CUR="$(git -C "$DIR" rev-parse --abbrev-ref HEAD)"
if git -C "$DIR" rev-parse -q --verify "refs/remotes/rad/$CUR" >/dev/null; then
  if ! git -C "$DIR" merge --ff-only -q "rad/$CUR" 2>/dev/null; then
    # no fast-forward: when HEAD is a published commit (e.g. an old setup left the branch on master's commit, which
    # is not in its history) nothing of the player's is lost — edits were stashed above — so take the seed's branch
    if [ -n "$(git -C "$DIR" branch -r --contains HEAD 2>/dev/null)" ]; then
      git -C "$DIR" reset -q --hard "rad/$CUR" && echo "   $CUR had no commits of its own — now the seed's rad/$CUR"
    else echo "   !! $CUR has local commits, not updating it (git -C $DIR log rad/$CUR..$CUR)"; fi
  fi
else git -C "$DIR" pull --ff-only -q 2>/dev/null || echo "   (no upstream for $CUR — not pulling)"; fi
echo "   game: $CUR @ $(git -C "$DIR" log -1 --format='%h %cd' --date=short)"
for spec in $OTHER_REPOS; do
  name="${spec%%:*}"; rest="${spec#*:}"; scope="${rest##*:}"; rid="${rest%:*}"
  rad seed "$rid" --scope "$scope" --no-fetch >/dev/null 2>&1 || true
  printf '   %-11s %s  ' "$name" "$rid"
  seed_fetch "$rid" || true
done

# ------------------------------------------------------------------ 7. npm
say "npm install (game/)"
# every package from the public registry (2026-12-21: a developer's company mirror in the lock file made the install
# hang; npm's --replace-registry-host keeps the mirror's path → 404). Since 2026-12-30 no lock is committed (npm writes
# a local, ignored one); a lock left over from an old checkout is still rewritten by tools/npm-public-lock.mjs, and put
# back only while it is tracked (so the next run still pulls); a stalled fetch fails after 60 s instead of waiting
LOCK_REWRITTEN=0
if [ -f "$DIR/tools/npm-public-lock.mjs" ] && [ -f "$DIR/game/package-lock.json" ] && ! node "$DIR/tools/npm-public-lock.mjs" "$DIR/game/package-lock.json" --check >/dev/null; then
  node "$DIR/tools/npm-public-lock.mjs" "$DIR/game/package-lock.json" && LOCK_REWRITTEN=1
fi
(cd "$DIR/game" && npm install --userconfig /dev/null --registry https://registry.npmjs.org/ \
  --fetch-timeout=60000 --fetch-retries=2 --no-audit --no-fund); NPM_RC=$?
if [ "$LOCK_REWRITTEN" = 1 ] && git -C "$DIR" ls-files --error-unmatch game/package-lock.json >/dev/null 2>&1; then
  git -C "$DIR" checkout -q -- game/package-lock.json
fi
[ "$NPM_RC" = 0 ] || { echo "npm install failed — re-run this script (it resumes)"; exit 1; }
node --check "$DIR/game/peer.mjs" && echo "peer.mjs parses"

# ------------------------------------------------------------------ 8. optional
if [ "$DEV" = 1 ]; then
  say "python venv for the asset tools ($DIR/.venv)"
  python3 -m venv "$DIR/.venv" && "$DIR/.venv/bin/pip" install -q -r "$DIR/tools/requirements.txt" && echo "activate: . $DIR/.venv/bin/activate"
fi
if [ "$WITH_LLM" = 1 ]; then
  say "llama-server for AI bots (tools/llm/llm-desktop.sh install)"
  if [ -f "$DIR/tools/llm/llm-desktop.sh" ]; then bash "$DIR/tools/llm/llm-desktop.sh" install
  else echo "   this checkout has no tools/llm/llm-desktop.sh — skipped (bots then play by rules only, LLM_URL=0)"; fi
fi

# ------------------------------------------------------------------ 9. env + launcher
say "launcher"
mkdir -p "$HOME/.config/chaosd6" "$HOME/.local/bin"
cat > "$HOME/.config/chaosd6/env" <<EOF
# chaosD6 desktop node — written by tools/setup-desktop.sh ($(date -u +%F))
export PATH="$NODE_BIN:\$HOME/.radicle/bin:\$PATH"
export OCI_SEED_NID=$SEED_NID
export OCI_SEED_ADDR=$SEED_ADDR
export CHAOSD6_OCI_SEED_NID=$SEED_NID
export RADICLE_SEED=$SEED_HOST
EOF
cat > "$HOME/.local/bin/chaosd6-play" <<EOF
#!/usr/bin/env bash
# Start the chaosD6 launcher (http://127.0.0.1:7357). Extra args go to start-all.mjs (e.g. --list).
. "\$HOME/.config/chaosd6/env"
if [ -f "\$HOME/.radicle/chaosd6-public-guard.mjs" ] && [ "\$(jq -r '.node.peers.type' "\$HOME/.radicle/config.json" 2>/dev/null)" = dynamic ]; then
  rad node status --only nid >/dev/null 2>&1 || node --no-warnings "\$HOME/.radicle/chaosd6-public-guard.mjs" --seed $SEED_NID
  rad node status --only nid >/dev/null 2>&1 || rad node start
  setsid nohup node --no-warnings "\$HOME/.radicle/chaosd6-public-guard.mjs" --loop 30 --seed $SEED_NID >> "\$HOME/.radicle/public-guard.log" 2>&1 < /dev/null &
else
  rad node status --only nid >/dev/null 2>&1 || rad node start
fi
cd "$DIR/game" && exec node start-all.mjs "\$@"
EOF
chmod +x "$HOME/.local/bin/chaosd6-play"
[ -f "$DIR/tools/radicle-public-guard.mjs" ] && cp "$DIR/tools/radicle-public-guard.mjs" "$HOME/.radicle/chaosd6-public-guard.mjs"   # the checkout's (newest)
grep -q '.local/bin' "$HOME/.bashrc" 2>/dev/null || printf '\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$HOME/.bashrc"

cat <<EOF

============================================================================
chaosD6 desktop node ready.
  checkout   $DIR
  identity   $MY_NID   (alias $(rad self --alias 2>/dev/null || echo "$ALIAS"))
  seed       $SEED_NID@$SEED_ADDR
Play:        chaosd6-play          → open http://127.0.0.1:7357   (new shell, or: . ~/.bashrc)
             chaosd6-play --list   → every Dimension on Radicle and who is live
If your key has a passphrase: run 'rad auth' once per session first (publishing doors / votes signs with it).
Team identity: in the launcher's startup menu set your team name (the rules editor and proposals need it).
Status:      rad node status ; rad sync status $CODE_RID
============================================================================
EOF
