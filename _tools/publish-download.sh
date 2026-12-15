#!/usr/bin/env bash
# Puts a release file and its version json on OCI's download folder, beside the APK:
# /var/www/downloads/<file> → https://92-5-138-121.sslip.io/downloads/<file>. Firebase's Spark plan refuses
# executables, so the web app's buttons link there. Only /var/www/downloads is touched.
#   bash _tools/publish-download.sh <file> <version.json> <remote version name> [--apply]   # dry run without --apply
# The file must be the one the version json describes (size + sha256). Key: infra/oci/keys/oci_seeder (never committed).
# Wrappers: _tools/ios/publish-ios.sh, _tools/windows/publish-msi.sh; _tools/release.sh runs them all.
set -euo pipefail
cd "$(dirname "$0")/.."
FILE="${1:?file}"; VJ="${2:?version json}"; RV="${3:?remote version json name}"; APPLY=0
[ "${4:-}" = --apply ] && APPLY=1
OCI_KEY="${OCI_KEY:-infra/oci/keys/oci_seeder}"; OCI_HOST="${OCI_HOST:-ubuntu@92.5.138.121}"; DIR=/var/www/downloads
URL="https://92-5-138-121.sslip.io/downloads"
NAME="$(basename "$FILE")"
[ -f "$FILE" ] || { echo "no $FILE" >&2; exit 1; }
[ -f "$VJ" ] || { echo "no $VJ" >&2; exit 1; }
SHA="$(sha256sum "$FILE" | cut -d' ' -f1)"
grep -q "\"file\": \"$NAME\"" "$VJ" || { echo "$VJ is not $NAME's" >&2; exit 1; }
grep -q "\"sha256\": \"$SHA\"" "$VJ" || { echo "$FILE does not match $VJ's sha256 (rebuild / repackage)" >&2; exit 1; }
echo "plan on $OCI_HOST:"
echo "  $FILE ($(du -h "$FILE" | cut -f1), sha256 ${SHA:0:16}…) → $DIR/$NAME"
echo "  $VJ ($(grep -o '"name": "[^"]*"' "$VJ" | head -1), $(grep -o '"code": [0-9]*' "$VJ" | head -1)) → $DIR/$RV"
echo "  → $URL/$NAME"
[ "$APPLY" = 1 ] || { echo "(dry run: --apply to do it)"; exit 0; }
[ -f "$OCI_KEY" ] || { echo "no OCI key $OCI_KEY" >&2; exit 1; }
SSH_OPTS=(-i "$OCI_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
scp "${SSH_OPTS[@]}" -q "$FILE" "$OCI_HOST:/tmp/$NAME.part"
scp "${SSH_OPTS[@]}" -q "$VJ" "$OCI_HOST:/tmp/$RV.part"
ssh "${SSH_OPTS[@]}" "$OCI_HOST" "sudo install -m 644 /tmp/$NAME.part $DIR/$NAME && sudo install -m 644 /tmp/$RV.part $DIR/$RV && rm -f /tmp/$NAME.part /tmp/$RV.part && ls -l $DIR/$NAME $DIR/$RV"
curl -sSI -m 15 "$URL/$NAME" | grep -iE '^(HTTP|content-length)' || true
