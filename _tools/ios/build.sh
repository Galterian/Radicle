#!/usr/bin/env bash
# Builds the chaosD6 iOS app on a Mac (the GitHub macOS runner: .github/workflows/ios.yml): NodeMobile.xcframework, the
# staged node bundle (_tools/stage-bundle.sh … ios), the Xcode project from ios/project.yml (XcodeGen), then xcodebuild.
#
#   bash _tools/ios/build.sh                       the simulator app, unsigned → dist/ios/chaosD6-simulator.app
#   bash _tools/ios/build.sh --run                 … and boots a simulator, installs and starts it
#   bash _tools/ios/build.sh --release --team ABCDE12345 [--export development|ad-hoc|app-store]
#                                                  a signed .ipa → dist/ios/chaosD6.ipa (needs an Apple developer team)
#   bash _tools/ios/build.sh --project-only        only the Xcode project (open ios/chaosD6.xcodeproj in Xcode)
#
# Needs macOS with Xcode 15+, Node 18+, Homebrew for XcodeGen (installed when missing) and the chaosD6-GameModels
# checkout (CHAOSD6_GAMEMODELS_DIR; the runner clones it from the seed). Version: godot/export_presets.cfg version/name;
# build number: CHAOSD6_IOS_BUILD (else version/code).
set -euo pipefail
cd "$(dirname "$0")/../.."
RUN=0; RELEASE=0; TEAM="${CHAOSD6_IOS_TEAM:-}"; EXPORT=development; ONLY=0; DEVNAME="${CHAOSD6_IOS_SIM:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --run) RUN=1; shift ;;
    --device-name) DEVNAME="$2"; shift 2 ;;
    --release) RELEASE=1; shift ;;
    --team) TEAM="$2"; shift 2 ;;
    --export) EXPORT="$2"; shift 2 ;;
    --project-only) ONLY=1; shift ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "unknown argument $1 (--help)" >&2; exit 2 ;;
  esac
done
[ "$(uname)" = Darwin ] || { echo "[ios] the Swift app is compiled only on macOS with Xcode (here: the GitHub iOS workflow)" >&2; exit 1; }
command -v xcodebuild >/dev/null || { echo "Xcode is missing (sudo xcode-select -s /Applications/Xcode.app)" >&2; exit 1; }
command -v xcodegen >/dev/null || { echo "[ios] installing XcodeGen"; brew install xcodegen; }
[ "$RELEASE" = 1 ] && [ -z "$TEAM" ] && { echo "--release needs --team <Apple developer team id>" >&2; exit 2; }

export CHAOSD6_IOS_VERSION="$(grep -E '^version/name=' godot/export_presets.cfg | head -1 | sed -E 's/.*="([^"]+)".*/\1/')"
export CHAOSD6_IOS_BUILD="${CHAOSD6_IOS_BUILD:-$(grep -E '^version/code=' godot/export_presets.cfg | head -1 | sed -E 's/.*=([0-9]+).*/\1/')}"
export CHAOSD6_IOS_TEAM="$TEAM"
echo "[ios] chaosD6 $CHAOSD6_IOS_VERSION ($CHAOSD6_IOS_BUILD, $([ "$RELEASE" = 1 ] && echo release || echo simulator))"
bash _tools/ios/fetch-nodemobile.sh
bash _tools/stage-bundle.sh ios/nodejs-project ios
(cd ios && xcodegen generate --quiet)
echo "[ios] ios/chaosD6.xcodeproj"
[ "$ONLY" = 1 ] && exit 0
mkdir -p dist/ios ios/build
# xcodebuild's whole log in ios/build/xcodebuild.log; on a failure its errors are shown
xb() { xcodebuild "$@" > ios/build/xcodebuild.log 2>&1 || { echo "[ios] xcodebuild failed (ios/build/xcodebuild.log):" >&2; grep -E '(error|fatal):' -A3 ios/build/xcodebuild.log | head -80 >&2; tail -n 25 ios/build/xcodebuild.log >&2; exit 1; }; tail -n 2 ios/build/xcodebuild.log; }
if [ "$RELEASE" = 0 ]; then
  xb -project ios/chaosD6.xcodeproj -scheme chaosD6 -configuration Debug -sdk iphonesimulator \
    -derivedDataPath ios/build CODE_SIGNING_ALLOWED=NO build
  APP=ios/build/Build/Products/Debug-iphonesimulator/chaosD6.app
  rm -rf dist/ios/chaosD6-simulator.app && cp -R "$APP" dist/ios/chaosD6-simulator.app
  echo "[ios] dist/ios/chaosD6-simulator.app ($(du -sh dist/ios/chaosD6-simulator.app | cut -f1))"
  if [ "$RUN" = 1 ]; then
    UDID=$(xcrun simctl list devices available | grep -E "${DEVNAME:-iPhone}" | grep -oE '[0-9A-F-]{36}' | head -1)
    [ -n "$UDID" ] || { echo "no simulator matching ${DEVNAME:-iPhone}" >&2; exit 1; }
    xcrun simctl boot "$UDID" 2>/dev/null || true
    open -a Simulator
    xcrun simctl install "$UDID" dist/ios/chaosD6-simulator.app
    xcrun simctl launch "$UDID" net.dimensions.radicle
  fi
else
  ARCHIVE=ios/build/chaosD6.xcarchive
  xb -project ios/chaosD6.xcodeproj -scheme chaosD6 -configuration Release -sdk iphoneos \
    -archivePath "$ARCHIVE" -allowProvisioningUpdates DEVELOPMENT_TEAM="$TEAM" archive
  cat > ios/build/ExportOptions.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>$EXPORT</string>
  <key>teamID</key><string>$TEAM</string>
  <key>signingStyle</key><string>automatic</string>
</dict></plist>
PLIST
  xb -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist ios/build/ExportOptions.plist -exportPath ios/build/export -allowProvisioningUpdates
  cp ios/build/export/*.ipa dist/ios/chaosD6.ipa
  echo "[ios] dist/ios/chaosD6.ipa ($EXPORT)"
fi
