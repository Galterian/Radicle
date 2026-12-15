#!/usr/bin/env bash
# The iOS simulator build on OCI's downloads, beside the APK (https://92-5-138-121.sslip.io/downloads/chaosd6-ios-simulator.zip
# + version-ios.json). Package it first: node _tools/ios/package-ios.mjs [chaosD6-ios-<run>.zip]
#   bash _tools/ios/publish-ios.sh            # dry run: the plan
#   bash _tools/ios/publish-ios.sh --apply
set -euo pipefail
cd "$(dirname "$0")/../.."
exec bash _tools/publish-download.sh dist/ios/chaosd6-ios-simulator.zip dist/ios/version.json version-ios.json "$@"
