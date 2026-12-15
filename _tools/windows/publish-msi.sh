#!/usr/bin/env bash
# The Windows installer on OCI's downloads, beside the APK (https://92-5-138-121.sslip.io/downloads/chaosd6-windows-x64.msi
# + version-windows.json). Build it first: node _tools/windows/build-msi.mjs (from WSL)
#   bash _tools/windows/publish-msi.sh            # dry run: the plan
#   bash _tools/windows/publish-msi.sh --apply
set -euo pipefail
cd "$(dirname "$0")/../.."
exec bash _tools/publish-download.sh dist/windows/chaosd6-windows-x64.msi dist/windows/version.json version-windows.json "$@"
