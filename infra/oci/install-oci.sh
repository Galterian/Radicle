#!/usr/bin/env bash
# A whole new chaosD6 OCI seed from one line (user 2026-12-18: "one script that will install a new OCI with the setup
# of all used … The OCI install script should have 8B and 1B setted up as well. I want to set the link to the OCI and
# then the script to do it all via ssh"). From WSL, in the chaosD6 root (a checkout with ../chaosd6-gamemodels-repo):
#
#   bash infra/oci/install-oci.sh ubuntu@<public-ip> [--key ~/.ssh/oci] [--no-big] [--no-comics] [--dry-run]
#                                 [--hostname FQDN] [--alias NAME] [--email ADDR] [--upstream NID@H:P] [--upstream-www URL]
#                                 [--force-caddy] [--from STEP]
#
# The VM: make it in the OCI console first (Ubuntu 24.04 aarch64, VM.Standard.A1.Flex 4 OCPU / 24 GB, your ssh .pub,
# a public IP, ingress TCP 22, 80, 443, 8776). No --terraform here: infra/oci/terraform.tfstate is the RUNNING seed's
# state, and a terraform apply from it could change that VM.
# Everything over ssh (key: --key, else infra/oci/keys/oci_seeder, ~/.ssh/id_ed25519, ~/.ssh/id_rsa), in this order:
#   seed     new-seed.sh --own-profiles: radicle-node :8776 + radicle-httpd + Caddy TLS (<ip-dashed>.sslip.io) +
#            firewall, the 6 repos mirrored from the upstream seed and pinned, /rules/, /pack/ (the manifest's assets)
#            and /downloads/chaosd6-release.apk from --upstream-www, an OWN chaosD6-Profiles repo + /profiles-push
#   files    the other /downloads/ (Windows MSI, iOS simulator zip, version-*.json) from --upstream-www
#   comics   the 2560 comic meetings (game/comics-index.json → /pack/assets/Images/Comic/…, ~1.3 GB; --no-comics: not)
#   llm      llm-setup.sh --public --big: the 1.7B (bots, :8095, /llm) AND the 8B (generation, :8096, /llm-big; needs
#            the A1.Flex 4 OCPU / 24 GB shape — below 20 GB this stops before anything is installed, unless --no-big)
#   gentest  gentest-setup.sh: the draft test service :8097 /gen-test (GameModels from ../chaosd6-gamemodels-repo)
#   gate     llm-gate-setup.sh: the one door :8098 to /llm, /llm-big, /gen-test (master key or a signed team device)
#   bus      game/tools/oci/bus-relay-deploy.sh --apply: the Nostr fast relay wss://<host>/nostr (:7447)
#   pins     gamemodels-setup.sh + resources-setup.sh: chaosD6-GameModels and chaosD6-Resources seeded and pinned
#   then it prints the client settings and the checks. --from STEP resumes at that step (after a failure).
# Refuses the running seed (92.5.138.121). Idempotent: run it again to update. Secrets stay on the VM (the LLM key is
# never printed: read it there with sudo cat /etc/chaosd6-llm/api-key).
set -euo pipefail
cd "$(dirname "$0")/../.."

HOSTSPEC=""; KEY=""; BIG=1; COMICS=1; DRY=0; FROM=seed; PASS=()
UPSTREAM_WWW="https://92-5-138-121.sslip.io"
STEPS="seed files comics llm gentest gate bus pins"
GAMEMODELS_RID="rad:z48usa3nUHDWMc67TYwiFzL8DixbC"
RESOURCES_RID="rad:zZA4j9cK1QF5ThY3KjEoLV4HTd14"
while [ $# -gt 0 ]; do
  case "$1" in
    --key) KEY="$2"; shift ;;
    --no-big) BIG=0 ;;
    --no-comics) COMICS=0 ;;
    --dry-run) DRY=1 ;;
    --terraform) echo "--terraform: not here (infra/oci/terraform.tfstate is the running seed's): make the VM in the console (--help)" >&2; exit 2 ;;
    --force-caddy) PASS+=("$1") ;;
    --upstream-www) UPSTREAM_WWW="${2%/}"; PASS+=("$1" "$2"); shift ;;
    --hostname|--alias|--email|--upstream) PASS+=("$1" "$2"); shift ;;
    --from) FROM="$2"; shift ;;
    --with-llm|--llm-public|--own-profiles|--content|--pack-source) echo "$1: this script sets that itself (--help)" >&2; exit 2 ;;
    -h|--help) sed -n '2,29p' "$0"; exit 0 ;;
    -*) echo "unknown option $1 (--help)" >&2; exit 2 ;;
    *) HOSTSPEC="$1" ;;
  esac
  shift
done
case " $STEPS " in *" $FROM "*) ;; *) echo "--from: one of $STEPS" >&2; exit 2 ;; esac
if [ -n "$HOSTSPEC" ]; then case "$HOSTSPEC" in *@*) ;; *) HOSTSPEC="ubuntu@$HOSTSPEC" ;; esac; fi
case "$HOSTSPEC" in *@92.5.138.121|*@92-5-138-121.sslip.io) echo "refusing: $HOSTSPEC is the running chaosD6 seed" >&2; exit 2 ;; esac
[ -n "$HOSTSPEC" ] || { echo "usage: $0 ubuntu@<public-ip> — --help" >&2; exit 2; }
if [ -z "$KEY" ]; then for k in infra/oci/keys/oci_seeder "$HOME/.ssh/id_ed25519" "$HOME/.ssh/id_rsa"; do [ -f "$k" ] && { KEY="$k"; break; }; done; fi
[ -n "$KEY" ] && [ -f "$KEY" ] || { echo "no ssh key (--key PATH)" >&2; exit 2; }
command -v node >/dev/null || { echo "node (>= 18) is needed here" >&2; exit 2; }
[ -f game/comics-index.json ] || COMICS=0
GM_REPO="${CHAOSD6_GAMEMODELS_REPO:-}"
if [ -z "$GM_REPO" ]; then for d in ../chaosd6-gamemodels-repo ../../chaosd6-gamemodels-repo; do [ -d "$d/.git" ] && { GM_REPO="$(cd "$d" && pwd)"; break; }; done; fi
SSH_OPTS=(-i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
rsh() { ssh "${SSH_OPTS[@]}" "$HOSTSPEC" "$@"; }
# run step $1? (--from skips the ones before it)
at() { local s; for s in $STEPS; do [ "$s" = "$FROM" ] && return 0; [ "$s" = "$1" ] && return 1; done; return 0; }
say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }

say "plan: $HOSTSPEC  key $KEY  from step '$FROM'"
echo "   models: the 1.7B$([ "$BIG" = 1 ] && echo ' + the 8B' || echo ' only (--no-big)')   comics: $([ "$COMICS" = 1 ] && echo yes || echo no)   upstream www: $UPSTREAM_WWW"
echo "   GameModels checkout for gen-test: ${GM_REPO:-NONE (gentest-setup.sh will say what it needs)}"
if [ "$DRY" = 1 ]; then
  at seed && bash infra/oci/new-seed.sh --host "$HOSTSPEC" --key "$KEY" --own-profiles "${PASS[@]}" --dry-run | sed 's/^/   /'
  for s in $STEPS; do at "$s" && echo "[dry-run] step $s"; done
  echo "[dry-run] then: gamemodels-setup.sh $GAMEMODELS_RID, resources-setup.sh $RESOURCES_RID — nothing changed"
  exit 0
fi

# ---- the shape: the 8B needs 20 GB (checked before anything is installed)
MEM_GB="$(rsh "free -g | awk '/Mem:/{print \$2}'")" || { echo "!! cannot ssh to $HOSTSPEC with $KEY" >&2; exit 1; }
if [ "$BIG" = 1 ] && [ "${MEM_GB:-0}" -lt 20 ]; then
  echo "!! $HOSTSPEC has ${MEM_GB} GB: the 8B needs the A1.Flex 4 OCPU / 24 GB shape. Resize it in the OCI console, or run with --no-big (only the 1.7B)" >&2
  exit 1
fi
echo "   $HOSTSPEC: ${MEM_GB} GB"

# ---- seed
if at seed; then
  say "seed (infra/oci/new-seed.sh --own-profiles)"
  bash infra/oci/new-seed.sh --host "$HOSTSPEC" --key "$KEY" --own-profiles "${PASS[@]}"
fi
SEED_JSON="$(rsh 'sudo cat /home/radicle/seeder.json')"
PUB_HOST="$(printf '%s' "$SEED_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["hostname"])')"
NID="$(printf '%s' "$SEED_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["nid"])')"
export SSH_KEY="$KEY" OCI_HOST="$HOSTSPEC"

# ---- files: the rest of /downloads/ (new-seed.sh brings the APK)
if at files; then
  say "files: /downloads/ from $UPSTREAM_WWW"
  rsh "UP='$UPSTREAM_WWW' bash -s" <<'SH'
set -u; sudo mkdir -p /var/www/downloads; sudo chown "$(id -un)" /var/www/downloads
for f in chaosd6-windows-x64.msi chaosd6-ios-simulator.zip version-android.json version-windows.json version-ios.json; do
  if curl -sSfL -m 900 -o "/var/www/downloads/$f.part" "$UP/downloads/$f"; then mv "/var/www/downloads/$f.part" "/var/www/downloads/$f"; echo "   $f $(stat -c %s "/var/www/downloads/$f") bytes"
  else rm -f "/var/www/downloads/$f.part"; echo "   $f: not at $UP (skipped)"; fi
done
SH
fi

# ---- comics: every page the index names, downloaded on the VM
if at comics && [ "$COMICS" = 1 ]; then
  say "comics: /pack/assets/Images/Comic from $UPSTREAM_WWW (resumable; a few minutes)"
  scp "${SSH_OPTS[@]}" game/comics-index.json "$HOSTSPEC:/tmp/comics-index.json" >/dev/null
  scp "${SSH_OPTS[@]}" game/js/comic_portraits.json "$HOSTSPEC:/tmp/comic_portraits.json" >/dev/null 2>&1 || true
  rsh "UP='$UPSTREAM_WWW' python3 - /tmp/comics-index.json /tmp/comic_portraits.json" <<'PY'
import json, os, sys, urllib.parse, urllib.request, concurrent.futures as cf
up = os.environ["UP"].rstrip("/") + "/pack/assets/"
ix = json.load(open(sys.argv[1])); base = ix.get("base", "Images/Comic")
todo = [f"{base}/{row[1]}/page_{p:02d}.{ext}" for rows in ix["comics"].values() for row in rows
        for p in range(1, int(row[5] or 6) + 1) for ext in ("png", "json")]
todo = sorted(set(todo))
# the hero overlay (2026-12-18): page_NN_hero.png masks (only pages that show the player — a 404 is fine) and every
# hero portrait inked for every slot (game/js/comic_portraits.json)
opt = [f"{base}/{row[1]}/page_{p:02d}_hero.png" for rows in ix["comics"].values() for row in rows for p in range(1, int(row[5] or 6) + 1)]
try:
    cp = json.load(open(sys.argv[2])); hb = cp.get("base", "Images/Comic/_hero")
    todo += [f"{hb}/index.json"] + [f"{hb}/{pid}/{n}.webp" for pid in cp["portraits"] for n in cp["slots"]]           + [p["file"] for p in cp["portraits"].values() if p.get("file")]
except (OSError, ValueError, KeyError):
    pass
todo = sorted(set(todo))
def get(rel):
    dst = os.path.join("/var/www/pack/assets", rel)
    if os.path.exists(dst) and os.path.getsize(dst) > 0: return "have"
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    try:
        with urllib.request.urlopen(up + "/".join(urllib.parse.quote(s) for s in rel.split("/")), timeout=60) as r, open(dst + ".part", "wb") as f: f.write(r.read())
        os.replace(dst + ".part", dst); return "got"
    except Exception as ex:
        return "miss " + rel + " (" + str(ex)[:60] + ")"
res = list(cf.ThreadPoolExecutor(8).map(get, todo))
miss = [r for r in res if r.startswith("miss")]
print(f"   {len(todo)} files: {res.count('have')} already there, {res.count('got')} downloaded, {len(miss)} missing")
for m in miss[:10]: print("   " + m)
res = list(cf.ThreadPoolExecutor(8).map(get, opt))
print(f"   {sum(not r.startswith('miss') for r in res)} hero masks of {len(opt)} pages (the rest show no player)")
PY
fi

# ---- llm: the 1.7B and the 8B
if at llm; then
  say "llm (infra/oci/llm-setup.sh --public$([ "$BIG" = 1 ] && echo ' --big'))"
  bash infra/oci/llm-setup.sh --public $([ "$BIG" = 1 ] && echo --big)
fi

# ---- gentest + gate (both need the 8B)
if [ "$BIG" = 1 ]; then
  if at gentest; then say "gentest (infra/oci/gentest-setup.sh)"; CHAOSD6_GAMEMODELS_REPO="$GM_REPO" bash infra/oci/gentest-setup.sh; fi
  if at gate; then say "gate (infra/oci/llm-gate-setup.sh)"; bash infra/oci/llm-gate-setup.sh; fi
else echo "   gentest + gate: skipped (they need the 8B; --no-big)"; fi

# ---- bus: the Nostr fast relay
if at bus; then say "bus (game/tools/oci/bus-relay-deploy.sh --apply)"; SEED_HOST="$PUB_HOST" bash game/tools/oci/bus-relay-deploy.sh --apply; fi

# ---- pins: the two repos seed-provision.sh does not list
if at pins; then
  say "pins: chaosD6-GameModels, chaosD6-Resources"
  bash infra/oci/gamemodels-setup.sh "$GAMEMODELS_RID"
  bash infra/oci/resources-setup.sh "$RESOURCES_RID" || echo "!! Resources is ~800 MB: if it timed out, run again later: $0 $HOSTSPEC --from pins"
fi

# ---- checks + client settings
say "checks (https://$PUB_HOST)"
for p in /api/v1/repos /rules/ /downloads/version-android.json /pack/ /llm/health /llm-big/health /nostr; do
  printf '   %-36s %s\n' "$p" "$(curl -s -m 20 -o /dev/null -w '%{http_code}' "https://$PUB_HOST$p" || echo fail)"
done
PROFILES_RID="$(rsh "sudo -u radicle -H bash -c 'export PATH=\$HOME/.radicle/bin:\$PATH; cd ~/profiles-work 2>/dev/null && rad .'" 2>/dev/null || true)"
cat <<EOF

NEW SEED $NID@$PUB_HOST:8776   (401 on /llm… = the gate wants a key or a signed device: fine)
Desktops:   bash tools/desktop/wsl-install.sh --seed $NID@$PUB_HOST:8776
            or in ~/.config/chaosd6/env:  OCI_SEED_NID=$NID  OCI_SEED_ADDR=$PUB_HOST:8776  RADICLE_SEED=$PUB_HOST
            CHAOSD6_PACK_BASE=https://$PUB_HOST/pack  NOSTR_FAST_RELAYS=wss://$PUB_HOST/nostr
            <profile>/llm.json: remote_url https://$PUB_HOST/llm  big_url https://$PUB_HOST/llm-big  (+ the key from the VM)
Profiles:   RADICLE_PROFILES_RID=${PROFILES_RID:-<see profiles-setup output>}  PROFILES_NAMESPACE=$NID
Phones:     the APK has the seed built in (AssetBootstrap.gd SEED_BASE, DimensionLauncher.gd, NetBridge.gd): a new
            APK is needed to point phones here. The LLM master key: ssh in, sudo cat /etc/chaosd6-llm/api-key
            (rotate it once, as llm-gate-setup.sh says).
EOF
