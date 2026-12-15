#!/usr/bin/env bash
# The Android, iOS and Windows releases for the web app's download buttons (user 2026-12-15: "create me a script that
# will make the android build, iOS build and Windows build so I can deploy it to the web app"). Modelled on
# cryptoAnarchy's tools/release.sh. Run it in WSL.
#
#   bash _tools/release.sh                    # the plan only: versions, tools, what would run
#   bash _tools/release.sh --build            # build all three, no upload
#   bash _tools/release.sh --apply            # build, then publish all three to https://92-5-138-121.sslip.io/downloads/
#        [--no-build]                         # with --apply: publish what dist/ holds
#        [--only android,ios,windows]         # some of them
#        [--no-bump]                          # keep godot/export_presets.cfg's version (default: minor +1, code +1, once for all)
#        [--parallel]                         # Android and Windows at the same time (default one after the other: the
#                                             # machine overloaded on 2026-12-14)
#        [--ios-zip <chaosD6-ios-N.zip> | --ios-run <run id> | --ios-build [--ios-ref <branch>]]
#                                             # iOS is built on GitHub (.github/workflows/ios.yml, macOS runner): the
#                                             # newest successful run's artifact (gh), else the newest zip in
#                                             # dist/ios/artifacts/; --ios-build starts the workflow and waits (the
#                                             # branch must carry this version and the code: commit + push first)
#
#   android: NO_BUMP=1 NO_OCI_UPLOAD=1 build_and_deploy.sh --release --no-install → dist/android/ + publish-download.sh
#   windows: _tools/windows/build-msi.mjs (stages in WSL, WiX on Windows)        → _tools/windows/publish-msi.sh --apply
#   ios:     the workflow's artifact → _tools/ios/package-ios.mjs                → _tools/ios/publish-ios.sh --apply
# Logs: dist/release/<platform>.log. Afterwards: firebase deploy --only hosting --project dimensions-4e9ae (the buttons
# read version-*.json from the downloads folder, so a new release needs no new deploy once the buttons are there).
set -uo pipefail
cd "$(dirname "$0")/.."
MODE=plan; BUILD=1; ONLY="android,ios,windows"; BUMP=1; PAR=0; IOS_ZIP=""; IOS_RUN=""; IOS_BUILD=0; IOS_REF="$(git branch --show-current 2>/dev/null || echo main)"
while [ $# -gt 0 ]; do case "$1" in
  --build) MODE=build ;; --apply) MODE=apply ;; --no-build) BUILD=0 ;;
  --only) ONLY="$2"; shift ;; --no-bump) BUMP=0 ;; --parallel) PAR=1 ;;
  --ios-zip) IOS_ZIP="$2"; shift ;; --ios-run) IOS_RUN="$2"; shift ;; --ios-build) IOS_BUILD=1 ;; --ios-ref) IOS_REF="$2"; shift ;;
  -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
  *) echo "unknown argument $1" >&2; exit 2 ;;
esac; shift; done
on() { [[ ",$ONLY," == *",$1,"* ]]; }
for d in "$HOME"/.nvm/versions/node/v22.23.4/bin "$HOME"/.nvm/versions/node/v22*/bin; do [ -d "$d" ] && { PATH="$d:$PATH"; break; }; done
REPO="${CHAOSD6_GITHUB_REPO:-Galterian/Radicle}"
URL=https://92-5-138-121.sslip.io/downloads
PRESETS=godot/export_presets.cfg
LOGS=dist/release; mkdir -p "$LOGS" dist/android dist/ios/artifacts dist/windows
GH="$(command -v gh || command -v gh.exe || true)"
field() { node -e 'try { const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]; console.log(v ?? "") } catch { console.log("") }' "$1" "$2"; }

# ---- the version, once for all ----
CUR_NAME="$(grep -E '^version/name=' "$PRESETS" | head -1 | sed -E 's/.*="([^"]+)".*/\1/')"
CUR_CODE="$(grep -E '^version/code=' "$PRESETS" | head -1 | sed -E 's/.*=([0-9]+).*/\1/')"
NEXT_NAME="$CUR_NAME"; NEXT_CODE="$CUR_CODE"
if [ "$BUILD" = 1 ] && [ "$BUMP" = 1 ]; then IFS=. read -r MAJ MIN _ <<< "$CUR_NAME"; NEXT_NAME="${MAJ}.$((MIN + 1)).0"; NEXT_CODE=$((CUR_CODE + 1)); fi
echo "[release] chaosD6 $CUR_NAME ($CUR_CODE) → $NEXT_NAME ($NEXT_CODE)$([ "$MODE" = plan ] && echo ' on --build / --apply')  (platforms: $ONLY; $MODE$([ "$BUILD" = 0 ] && echo ', no build'))"
DIRTY="$(git status --porcelain -- game data ios _tools 2>/dev/null | wc -l)"
[ "$DIRTY" -gt 0 ] && echo "[release] note: $DIRTY uncommitted change(s) under game/ data/ ios/ _tools/ — Android and Windows build them, iOS builds only what is pushed"

if [ "$MODE" = plan ]; then
  on android && echo "  android: build_and_deploy.sh --release --no-install (NO_BUMP, NO_OCI_UPLOAD), then → $URL/chaosd6-release.apk  (now: $(field dist/android/version.json name))"
  on windows && echo "  windows: build-msi.mjs — Windows node $(cmd.exe /d /c 'node --version' 2>/dev/null | tr -d '\r' || echo '(none!)'), WiX $(cmd.exe /d /c 'wix --version' 2>/dev/null | tr -d '\r' || echo 'missing: dotnet tool install --global wix --version 5.0.2'), then → $URL/chaosd6-windows-x64.msi  (now: $(field dist/windows/version.json name))"
  on ios && echo "  ios:     $REPO iOS workflow artifact ($([ -n "$GH" ] && echo "gh: $("$GH" auth status -h github.com >/dev/null 2>&1 && echo 'logged in to github.com' || echo 'NOT logged in to github.com: gh auth login -h github.com')" || echo 'no gh: put chaosD6-ios-N.zip in dist/ios/artifacts/')), package-ios.mjs, then → $URL/chaosd6-ios-simulator.zip  (now: $(field dist/ios/version.json name))"
  echo "(plan only: --build to build, --apply to build and publish)"; exit 0
fi

if [ "$BUILD" = 1 ] && [ "$NEXT_CODE" != "$CUR_CODE" ]; then
  sed -i -E "s|^version/code=.*|version/code=${NEXT_CODE}|g; s|^version/name=.*|version/name=\"${NEXT_NAME}\"|g" "$PRESETS"
  echo "[release] $PRESETS → $NEXT_NAME ($NEXT_CODE)"
fi

# ---- the builds ----
build_android() {
  NO_BUMP=1 NO_OCI_UPLOAD=1 bash _tools/build_and_deploy.sh --release --no-install || return 1
  [ -f game/tools/out/_gradle_stop.sh ] && bash game/tools/out/_gradle_stop.sh || true
  cp _tools/chaosd6-release.apk dist/android/chaosd6-release.apk
  local sha size; sha="$(sha256sum dist/android/chaosd6-release.apk | cut -d' ' -f1)"; size="$(stat -c %s dist/android/chaosd6-release.apk)"
  printf '{\n  "name": "%s",\n  "code": %s,\n  "platform": "android",\n  "file": "chaosd6-release.apk",\n  "size": %s,\n  "sha256": "%s",\n  "commit": "%s",\n  "built_at": "%s"\n}\n' \
    "$NEXT_NAME" "$NEXT_CODE" "$size" "$sha" "$(git rev-parse --short HEAD)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > dist/android/version.json
  echo "[android] dist/android/chaosd6-release.apk ($((size / 1048576)) MB)"
}
build_windows() { node _tools/windows/build-msi.mjs; }
build_ios() {
  local zip="$IOS_ZIP" run="$IOS_RUN"
  if [ -z "$zip" ] && [ -n "$GH" ]; then
    if [ "$IOS_BUILD" = 1 ]; then
      "$GH" workflow run ios.yml -R "$REPO" --ref "$IOS_REF" || return 1
      sleep 15
      run="$("$GH" run list -R "$REPO" --workflow ios.yml --branch "$IOS_REF" --limit 1 --json databaseId -q '.[0].databaseId')"
      echo "[ios] run $run started on $IOS_REF: waiting for it (~20 min)"
      "$GH" run watch "$run" -R "$REPO" --exit-status --interval 60 || return 1
    fi
    [ -n "$run" ] || run="$("$GH" run list -R "$REPO" --workflow ios.yml --status success --limit 1 --json databaseId -q '.[0].databaseId')"
    [ -n "$run" ] || { echo "[ios] no successful iOS run on $REPO (push the workflow, then --ios-build)"; return 1; }
    local num aid
    num="$("$GH" run view "$run" -R "$REPO" --json number -q .number)"
    aid="$("$GH" api "repos/$REPO/actions/runs/$run/artifacts" -q '.artifacts[] | select(.name | startswith("chaosD6-ios-")) | .id' | head -1)"
    [ -n "$aid" ] || { echo "[ios] run $run has no chaosD6-ios artifact (expired after 14 days?)"; return 1; }
    zip="dist/ios/artifacts/chaosD6-ios-$num.zip"
    echo "[ios] run $run (#$num): artifact $aid → $zip"
    "$GH" api "repos/$REPO/actions/artifacts/$aid/zip" > "$zip.part" && mv "$zip.part" "$zip" || return 1
  fi
  node _tools/ios/package-ios.mjs ${zip:+"$zip"}
}
declare -A PID STATUS
if [ "$BUILD" = 1 ]; then
  # iOS only downloads: always beside the others
  on ios && { ( build_ios ) > "$LOGS/ios.log" 2>&1 & PID[ios]=$!; echo "[release] ios: fetching the GitHub build (log $LOGS/ios.log)"; }
  for p in android windows; do on "$p" || continue
    if [ "$PAR" = 1 ]; then ( "build_$p" ) > "$LOGS/$p.log" 2>&1 & PID[$p]=$!; echo "[release] building $p (log $LOGS/$p.log)"
    else echo "[release] building $p (log $LOGS/$p.log)"; if ( "build_$p" ) > "$LOGS/$p.log" 2>&1; then STATUS[$p]=built; else STATUS[$p]=failed; fi; fi
  done
  for p in "${!PID[@]}"; do if wait "${PID[$p]}"; then STATUS[$p]=built; else STATUS[$p]=failed; fi; done
  for p in android windows ios; do on "$p" || continue
    [ "${STATUS[$p]:-}" = built ] || { echo "[release] !! $p failed — the end of $LOGS/$p.log:"; tail -15 "$LOGS/$p.log" | sed 's/^/    /'; }
  done
else
  for p in android windows ios; do on "$p" && STATUS[$p]=built; done
fi

# ---- each one's version ----
VJ_android=dist/android/version.json; VJ_windows=dist/windows/version.json; VJ_ios=dist/ios/version.json
for p in android windows ios; do on "$p" || continue
  [ "${STATUS[$p]:-}" = built ] || continue
  v="VJ_$p"; name="$(field "${!v}" name)"
  [ -n "$name" ] || { echo "[release] !! $p: no ${!v}"; STATUS[$p]=failed; continue; }
  [ "$name" = "$NEXT_NAME" ] || echo "[release] note: $p is v$name, not v$NEXT_NAME$([ "$p" = ios ] && echo " (built on GitHub from commit $(field "${!v}" commit): commit + push, then --ios-build)")"
  echo "[release] $p: v$name code $(field "${!v}" code)$([ "$p" = ios ] && echo ", $(field "${!v}" tested | sed 's/true/simulator-tested/; s/false/NOT simulator-tested/')")"
done
if [ "$MODE" != apply ]; then
  for p in android windows ios; do on "$p" && [ "${STATUS[$p]:-}" != built ] && { echo "[release] !! $p: not built"; exit 1; }; done
  echo "[release] built (no upload: --apply to publish)"; exit 0
fi

# ---- publish ----
pub_android() { bash _tools/publish-download.sh dist/android/chaosd6-release.apk dist/android/version.json version-android.json --apply; }
pub_windows() { bash _tools/windows/publish-msi.sh --apply; }
pub_ios() { bash _tools/ios/publish-ios.sh --apply; }
for p in android windows ios; do on "$p" || continue
  [ "${STATUS[$p]:-}" = built ] || continue
  echo "[release] publishing $p (log $LOGS/$p-publish.log)"
  if ( "pub_$p" ) > "$LOGS/$p-publish.log" 2>&1; then STATUS[$p]=published; else STATUS[$p]=failed; echo "[release] !! $p publish failed:"; tail -10 "$LOGS/$p-publish.log" | sed 's/^/    /'; fi
done
echo "[release] —"
FAILED=0
for p in android windows ios; do on "$p" || continue; echo "  $p: ${STATUS[$p]:-skipped}"; [ "${STATUS[$p]:-}" = published ] || FAILED=1; done
echo "  → $URL/   (web app: firebase deploy --only hosting --project dimensions-4e9ae, once for the new buttons)"
exit "$FAILED"
