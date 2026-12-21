#!/usr/bin/env bash
# chaosD6-Resources (~1.9 GB) as one git bundle on OCI's download folder, for first installs (2026-12-21: a fresh
# machine's p2p clone of it timed out every try — the seed's slow CPU, as with the 670 MB pack before; rsync only
# works one way, from this PC). wsl-install.sh downloads the bundle over HTTPS (resumable, sha256-checked), clones
# from it and makes the working copy a Radicle one; small updates later can still come p2p.
#   bash game/tools/oci/resources-bundle.sh            # build dist/resources/ + plan (dry run)
#   bash game/tools/oci/resources-bundle.sh --apply    # build and publish → https://92-5-138-121.sslip.io/downloads/chaosd6-resources.bundle
# RUN --apply YOURSELF (OCI key infra/oci/keys/oci_seeder). Re-run after each media publish (the bundle is a snapshot of main).
set -euo pipefail
cd "$(dirname "$0")/../../.."
REPO="${CHAOSD6_RESOURCES_REPO:-$(cd .. && pwd)/../chaosd6-resources-repo}"
[ -d "$REPO/.git" ] || REPO="$HOME/chaosd6-resources-repo"
[ -d "$REPO/.git" ] || { echo "no chaosd6-resources-repo (\$CHAOSD6_RESOURCES_REPO)" >&2; exit 1; }
RID="rad:zZA4j9cK1QF5ThY3KjEoLV4HTd14"
OUT=dist/resources; FILE="$OUT/chaosd6-resources.bundle"; VJ="$OUT/version-resources.json"
mkdir -p "$OUT"
COMMIT="$(git -C "$REPO" rev-parse main)"
[ -z "$(git -C "$REPO" status --porcelain)" ] || echo "note: $REPO has uncommitted changes — the bundle holds main @ ${COMMIT:0:9} only"
if [ -f "$VJ" ] && grep -q "\"commit\": \"$COMMIT\"" "$VJ" && [ -f "$FILE" ]; then
  echo "bundle of main @ ${COMMIT:0:9} already built ($FILE)"
else
  echo "bundling $REPO main @ ${COMMIT:0:9} …"
  git -C "$REPO" bundle create "$PWD/$FILE.part" main
  mv "$FILE.part" "$FILE"
  git bundle verify "$FILE" >/dev/null 2>&1 || git -C "$REPO" bundle verify "$PWD/$FILE" >/dev/null
  SIZE="$(stat -c %s "$FILE")"; SHA="$(sha256sum "$FILE" | cut -d' ' -f1)"
  cat > "$VJ" <<EOF
{
  "name": "${COMMIT:0:9}",
  "code": $(git -C "$REPO" log -1 --format=%ct main),
  "platform": "resources",
  "file": "chaosd6-resources.bundle",
  "size": $SIZE,
  "sha256": "$SHA",
  "commit": "$COMMIT",
  "rid": "$RID",
  "built_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
fi
echo "  $(du -h "$FILE" | cut -f1)  $FILE"
bash _tools/publish-download.sh "$FILE" "$VJ" version-resources.json ${1:-}
