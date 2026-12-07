#!/usr/bin/env bash
# Publish only the public read-only rules site (https://92-5-138-121.sslip.io/rules/) — the "content: rules" step of
# infra/oci/new-seed.sh on its own, so a rules-page change does not need a full seed provision (2026-12-07).
# Builds with game/tools/rules-site-build.mjs, uploads the tarball and swaps /var/www/rules atomically (caddy serves it
# as static files; no restart). The user's step: it needs the SSH key for the seed.
#
#   bash game/tools/oci/rules-publish.sh            (from the chaosD6 checkout, WSL)
#   SSH_KEY=~/.ssh/id_rsa OCI_HOST=92-5-138-121.sslip.io bash game/tools/oci/rules-publish.sh
#   --build-only                                    build /tmp/rules-site + /tmp/rules.tgz, upload nothing
set -euo pipefail
cd "$(dirname "$0")/../../.."
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
OCI_HOST="${OCI_HOST:-92-5-138-121.sslip.io}"
B="$(mktemp -d)"; trap 'rm -rf "$B"' EXIT
echo "== build"
(cd game && node tools/rules-site-build.mjs --out "$B/site") | tail -3
tar -C "$B/site" -czf "$B/rules.tgz" .
echo "   $(find "$B/site" -type f | wc -l) files, $(du -h "$B/rules.tgz" | cut -f1)"
if [ "${1:-}" = "--build-only" ]; then rm -rf /tmp/rules-site; cp -r "$B/site" /tmp/rules-site; cp "$B/rules.tgz" /tmp/rules.tgz; echo "   built: /tmp/rules-site, /tmp/rules.tgz"; exit 0; fi
[ -f "$SSH_KEY" ] || { echo "no ssh key at $SSH_KEY — set SSH_KEY=…" >&2; exit 2; }
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
echo "== upload to ubuntu@$OCI_HOST"
scp "${SSH_OPTS[@]}" "$B/rules.tgz" "ubuntu@$OCI_HOST:/tmp/rules.tgz" >/dev/null
ssh "${SSH_OPTS[@]}" "ubuntu@$OCI_HOST" 'set -e; sudo rm -rf /var/www/rules.new; sudo mkdir -p /var/www/rules.new; sudo tar -C /var/www/rules.new -xzf /tmp/rules.tgz
  sudo rm -rf /var/www/rules; sudo mv /var/www/rules.new /var/www/rules; sudo chown -R "$(id -un)":"$(id -gn)" /var/www/rules; rm -f /tmp/rules.tgz
  echo "   $(find /var/www/rules -type f | wc -l) files live in /var/www/rules"'
echo "== done: https://$OCI_HOST/rules/ (reload; the editor files are served no-cache by caddy's file_server defaults)"
