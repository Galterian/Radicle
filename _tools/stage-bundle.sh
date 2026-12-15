#!/usr/bin/env bash
# Stages the phone's node bundle (game/tools/stage-mobile-bundle.mjs) somewhere else — the iOS app's and the Windows
# installer's copy — with a production node_modules of its own and build.json { name, code, platform, commit, built_at }.
#   bash _tools/stage-bundle.sh <dest> <ios|windows|android>
# node_modules: npm install from game/package.json alone against registry.npmjs.org (the committed lock pins tarballs
# to a work registry; same rule as _tools/stage_peer_js.sh), redone only when package.json changed.
# iOS: _tools/ios/patch-jitless.mjs (no WebAssembly under --jitless). Needs the chaosD6-GameModels checkout
# (CHAOSD6_GAMEMODELS_DIR, else gamemodels.mjs's candidates).
set -euo pipefail
cd "$(dirname "$0")/.."
DEST="${1:?usage: stage-bundle.sh <dest> <ios|windows|android>}"; PLATFORM="${2:?platform}"
for d in "$HOME"/.nvm/versions/node/v22.23.4/bin "$HOME"/.nvm/versions/node/v22*/bin; do [ -d "$d" ] && { PATH="$d:$PATH"; break; }; done
node -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' || { echo "[stage] node 18+ needed (have $(node -v))" >&2; exit 1; }
mkdir -p "$DEST"
DEST="$(cd "$DEST" && pwd)"
if ! cmp -s game/package.json "$DEST/package.json" || [ ! -d "$DEST/node_modules" ]; then
  cp game/package.json "$DEST/package.json"
  rm -rf "$DEST/node_modules"
  echo "[stage] npm install (production) in $DEST"
  (cd "$DEST" && npm install --omit=dev --omit=optional --package-lock=false --userconfig /dev/null \
      --registry https://registry.npmjs.org/ --no-bin-links --no-audit --no-fund --loglevel=error)
fi
# the stage script imports game modules itself (gamemodels.mjs → agenda.mjs → json-logic-js): a fresh checkout (the
# GitHub runner) has no game/node_modules — install it the same way (no lock written, nothing saved)
if [ ! -d game/node_modules/json-logic-js ]; then
  echo "[stage] npm install in game/ (a fresh checkout)"
  (cd game && npm install --omit=dev --omit=optional --package-lock=false --no-save --userconfig /dev/null \
      --registry https://registry.npmjs.org/ --no-bin-links --no-audit --no-fund --loglevel=error)
fi
rm -rf "$DEST/node_modules/.bin" "$DEST/logs"   # symlinks (Windows reads none over the WSL share; nothing runs them) / a test run's logs
node game/tools/stage-mobile-bundle.mjs --dest "$DEST"
[ "$PLATFORM" = ios ] && node _tools/ios/patch-jitless.mjs "$DEST"
[ "$PLATFORM" != android ] && cp _tools/native/boot-entry.mjs "$DEST/boot-entry.mjs"
NAME="$(grep -E '^version/name=' godot/export_presets.cfg | head -1 | sed -E 's/.*="([^"]+)".*/\1/')"
CODE="$(grep -E '^version/code=' godot/export_presets.cfg | head -1 | sed -E 's/.*=([0-9]+).*/\1/')"
COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
DIRTY="$(git status --porcelain -- game data 2>/dev/null | head -1)"
cat > "$DEST/build.json" <<JSON
{ "name": "$NAME", "code": $CODE, "platform": "$PLATFORM", "commit": "$COMMIT", "dirty": $([ -n "$DIRTY" ] && echo true || echo false), "built_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)" }
JSON
echo "[stage] $DEST: chaosD6 $NAME ($CODE) for $PLATFORM, $(du -sh "$DEST" | cut -f1)"
