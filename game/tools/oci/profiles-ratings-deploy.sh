#!/usr/bin/env bash
# profiles-ratings-deploy.sh — set the OCI seed up so the author ratings can be checked against ITS copy of
# chaosD6-Profiles (user decision 3, 2026-11-29). WRITTEN FOR THE FUTURE: it has not been run. DRY RUN by default.
#
# Why: an author rating counts only votes on proposals signed by a device listed in `owners` of the team's
# branch teams/<Team> (game/proposal-votes-publish.mjs verifiedVersions). Today every node reads those owners
# from its OWN Radicle storage of chaosD6-Profiles (many nodes have none -> "unverified"). With the game flag
# CHAOSD6_RATINGS_OWNERS=oci (off by default) a node instead reads them from the OCI seed over HTTPS
# (game/profile-sync.mjs teamOwnersFromSeed -> <votes dir>/team_owners.seed.json, refreshed by the votes
# publisher run; collectAll uses it while it is younger than 6 h, else falls back to the local storage).
# That only makes sense when the seed's copy is the authority, so this script makes it one:
#   1. the push rule: infra/oci/profiles-push.mjs + game/profile-auth.mjs of this checkout (one team per
#      canonical key: a NEW teams/<Team> that differs from an existing team only in capitals / separators is
#      refused, for HTTPS pushes and for the P2P promoter; fast-forward only, owners-only, no deletes — as before)
#      installed to /opt/chaosd6-profiles (the old files kept as *.bak-<time>), profiles-push.service restarted;
#   2. the repo config the rule relies on (receive.denyNonFastForwards, receive.denyDeletes) on
#      /home/radicle/profiles-work;
#   3. the seeding policy of chaosD6-Profiles on the OCI node: scope all (the promoter needs the device
#      namespaces fetched), so `rad seed <RID> --scope all`;
#   4. an AUDIT of existing case twins among refs/heads/teams/* (printed only — nothing is renamed or
#      deleted; a contested key counts no votes until the user resolves it by hand);
#   5. checks: the service /health on the VM, and the read path the game uses — `git ls-remote` of the
#      public read URL for refs/namespaces/<delegate>/refs/heads/teams/* (what teamOwnersFromSeed lists).
# Then, on the game side, set CHAOSD6_RATINGS_OWNERS=oci for the votes publisher (desktop ui-server /
# phone) — nothing else changes; unset it to go back.
#
# OCI seed ONLY: refuses any other host, and aborts when the remote node's NID is not the Profiles delegate.
# Never touches the game, the other repos, Caddy, or any key; never prints a secret.
#
# Usage (from WSL, any directory):
#   bash game/tools/oci/profiles-ratings-deploy.sh            # dry run: prints the plan + the remote script
#   bash game/tools/oci/profiles-ratings-deploy.sh --apply    # does it (the user runs this; SSH key needed)
# Env: SSH_KEY (~/.ssh/id_rsa), OCI_HOST (ubuntu@92.5.138.121), SEED_HOST (92-5-138-121.sslip.io),
#      RADICLE_PROFILES_RID (rad:z4Y11mZyhHRbkHMGN98w5gPwTWTFH), PROFILES_DELEGATE
#      (z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT), SKIP_LOCAL_CHECK=1 (skip the local profile-sync check)
# Rollback (on the VM): sudo cp /opt/chaosd6-profiles/<file>.bak-<time> /opt/chaosd6-profiles/<file> for both
#   files, then sudo systemctl restart profiles-push.service.
set -euo pipefail

APPLY=0
for a in "$@"; do
  case "$a" in
    --apply) APPLY=1 ;;
    -h|--help) sed -n '2,40p' "$0"; exit 0 ;;
    *) echo "unknown argument: $a (use --apply, or nothing for a dry run)" >&2; exit 2 ;;
  esac
done

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
OCI_HOST="${OCI_HOST:-ubuntu@92.5.138.121}"
SEED_HOST="${SEED_HOST:-92-5-138-121.sslip.io}"
RID="${RADICLE_PROFILES_RID:-rad:z4Y11mZyhHRbkHMGN98w5gPwTWTFH}"
DELEGATE="${PROFILES_DELEGATE:-z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT}"
NODE="${NODE:-$(command -v node || echo /home/galt/.nvm/versions/node/v22.23.4/bin/node)}"
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)

# --- OCI seed only ---------------------------------------------------------------------------------------------------
case "$OCI_HOST" in
  ubuntu@92.5.138.121|ubuntu@92-5-138-121.sslip.io) ;;
  *) echo "refusing: OCI_HOST=$OCI_HOST is not the OCI seed (ubuntu@92.5.138.121)" >&2; exit 2 ;;
esac
[ "$SEED_HOST" = "92-5-138-121.sslip.io" ] || { echo "refusing: SEED_HOST=$SEED_HOST is not the OCI seed" >&2; exit 2; }
[[ "$RID" =~ ^rad:z[1-9A-HJ-NP-Za-km-z]{20,}$ ]] || { echo "bad RADICLE_PROFILES_RID: $RID" >&2; exit 2; }
[[ "$DELEGATE" =~ ^z6Mk[1-9A-HJ-NP-Za-km-z]{40,50}$ ]] || { echo "bad PROFILES_DELEGATE: $DELEGATE" >&2; exit 2; }

PUSH="$ROOT/infra/oci/profiles-push.mjs"
AUTH="$ROOT/game/profile-auth.mjs"
for f in "$PUSH" "$AUTH"; do [ -f "$f" ] || { echo "missing $f" >&2; exit 1; }; done

# --- local preflight (no network) ------------------------------------------------------------------------------------
echo "== preflight (local)"
"$NODE" --check "$PUSH" && "$NODE" --check "$AUTH" && echo "   syntax ok: profiles-push.mjs, profile-auth.mjs"
grep -q 'export const caseTwins' "$AUTH" || { echo "   profile-auth.mjs has no caseTwins: this checkout predates the case-twin rule" >&2; exit 1; }
grep -q 'caseTwinOf' "$PUSH" || { echo "   profiles-push.mjs has no case-twin check" >&2; exit 1; }
if [ "${SKIP_LOCAL_CHECK:-0}" != 1 ]; then
  # runs a private profiles-push on a local port against a temp repo (tools/profile-sync-check.mjs)
  (cd "$ROOT/game" && "$NODE" tools/profile-sync-check.mjs 2>&1 | tail -1) | grep -q 'all profile checks passed' \
    && echo "   tools/profile-sync-check.mjs: all passed" || { echo "   tools/profile-sync-check.mjs FAILED — not deploying" >&2; exit 1; }
fi
SHA_PUSH=$(sha256sum "$PUSH" | cut -c1-12); SHA_AUTH=$(sha256sum "$AUTH" | cut -c1-12)
echo "   files: profiles-push.mjs $SHA_PUSH, profile-auth.mjs $SHA_AUTH"

# --- the remote part -------------------------------------------------------------------------------------------------
read -r -d '' REMOTE <<REMOTE_EOF || true
set -euo pipefail
RID='$RID'; DELEGATE='$DELEGATE'; SEED_HOST='$SEED_HOST'
TS=\$(date -u +%Y%m%dT%H%M%SZ)
NID=\$(sudo -u radicle -H env PATH=/home/radicle/.radicle/bin:/usr/bin:/bin rad self --nid)
[ "\$NID" = "\$DELEGATE" ] || { echo "abort: this node is \$NID, not the Profiles delegate \$DELEGATE" >&2; exit 3; }
echo "== 1. push rule (case twins refused)"
sudo install -d -m 755 /opt/chaosd6-profiles
for f in profiles-push.mjs profile-auth.mjs; do
  [ -f /opt/chaosd6-profiles/\$f ] && sudo cp -p /opt/chaosd6-profiles/\$f /opt/chaosd6-profiles/\$f.bak-\$TS
  sudo install -m 644 /tmp/chaosd6-ratings-\$f /opt/chaosd6-profiles/\$f
done
echo "   installed (old files: *.bak-\$TS)"
echo "== 2. repo config"
sudo -u radicle -H git -C /home/radicle/profiles-work config receive.denyNonFastForwards true
sudo -u radicle -H git -C /home/radicle/profiles-work config receive.denyDeletes true
echo "   denyNonFastForwards + denyDeletes set"
echo "== 3. seeding policy"
sudo -u radicle -H env PATH=/home/radicle/.radicle/bin:/usr/bin:/bin rad seed "\$RID" --scope all --no-fetch 2>&1 | tail -1 || echo "   rad seed failed (left as it was)"
echo "== 4. audit: case twins among refs/heads/teams/* (nothing changed)"
sudo -u radicle -H git -C /home/radicle/profiles-work for-each-ref --format='%(refname:lstrip=3)' refs/heads/teams/ \\
  | awk '{ k=tolower(\$0); gsub(/[^a-z0-9]+/, "-", k); gsub(/^-+|-+\$/, "", k); n[k]++; v[k]=v[k] " " \$0 } END { c=0; for (k in n) if (n[k] > 1) { print "   CONTESTED " k ":" v[k]; c++ } if (!c) print "   none" }'
echo "== 5. restart + checks"
sudo systemctl restart profiles-push.service
sleep 2
systemctl is-active --quiet profiles-push.service && echo "   profiles-push.service active" || { echo "   profiles-push.service NOT active — roll back (see the script header)" >&2; exit 4; }
curl -fsS http://127.0.0.1:8090/profiles-push/health >/dev/null && echo "   /health ok"
N=\$(git ls-remote "https://\$SEED_HOST/\${RID#rad:}.git" "refs/namespaces/\$DELEGATE/refs/heads/teams/*" 2>/dev/null | wc -l)
echo "   public read path: \$N team branch(es) under the delegate namespace (what the game's teamOwnersFromSeed lists)"
rm -f /tmp/chaosd6-ratings-profiles-push.mjs /tmp/chaosd6-ratings-profile-auth.mjs
REMOTE_EOF

if [ "$APPLY" != 1 ]; then
  echo
  echo "== DRY RUN — nothing sent. With --apply this would:"
  echo "   scp $PUSH, $AUTH -> $OCI_HOST:/tmp/chaosd6-ratings-*"
  echo "   ssh $OCI_HOST 'bash -s' with:"
  echo "----------------------------------------------------------------------"
  printf '%s\n' "$REMOTE"
  echo "----------------------------------------------------------------------"
  echo "   then on the game side: CHAOSD6_RATINGS_OWNERS=oci for the votes publisher (off by default)."
  exit 0
fi

echo "== applying to $OCI_HOST"
scp "${SSH_OPTS[@]}" "$PUSH" "$OCI_HOST:/tmp/chaosd6-ratings-profiles-push.mjs"
scp "${SSH_OPTS[@]}" "$AUTH" "$OCI_HOST:/tmp/chaosd6-ratings-profile-auth.mjs"
printf '%s\n' "$REMOTE" | ssh "${SSH_OPTS[@]}" "$OCI_HOST" 'bash -s'
echo "== done. Game side: set CHAOSD6_RATINGS_OWNERS=oci for the votes publisher to read the owners from this copy."
