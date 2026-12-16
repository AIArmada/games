#!/usr/bin/env bash
# Redeploy the Supervisor-managed staging instance from this checkout.
#
# Staging (`games.masyuk.com`) runs `target/release/games serve` from this
# repo directory behind nginx, so `public/build` and the release binary on
# disk ARE the deployment. The running server caches its asset manifest at
# startup: rebuilding assets without restarting it leaves the HTML pointing
# at hashed files that no longer exist (blank page, asset 404s). This script
# performs the three steps together: build assets, build the release
# binary, restart the Supervisor programs, then verify every asset the
# homepage references. See "Staging redeploy on this host" in
# docs/engineering/operations.md.
#
# Usage:
#   tools/redeploy-staging.sh
#
# Environment:
#   SITE_URL             public URL to verify (default https://games.masyuk.com)
#   ALLOW_DIRTY_REDEPLOY=1   redeploy despite uncommitted changes (operator override)
#   DRY_RUN=1            print the commands without executing them
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

site_url="${SITE_URL:-https://games.masyuk.com}"
web_program="aiarmada-games-staging-web:*"
reverb_program="aiarmada-games-staging-reverb:*"

run() {
    echo "+ $*"
    if [[ "${DRY_RUN:-0}" != "1" ]]; then
        "$@"
    fi
}

supervisorctl_cmd() {
    # The staging Supervisor runs as root; passwordless sudo is allowlisted
    # for supervisorctl itself (not for a bare `sudo true` probe).
    if ! sudo -n supervisorctl "$@"; then
        supervisorctl "$@"
    fi
}

if [[ "${DRY_RUN:-0}" != "1" ]]; then
    if [[ -n "$(git status --porcelain)" && "${ALLOW_DIRTY_REDEPLOY:-0}" != "1" ]]; then
        echo "refusing to redeploy a dirty working tree (commit/stash first, or ALLOW_DIRTY_REDEPLOY=1)" >&2
        git status --short >&2
        exit 2
    fi
    if [[ "${ALLOW_DIRTY_REDEPLOY:-0}" == "1" ]]; then
        echo "warning: redeploying with uncommitted changes (ALLOW_DIRTY_REDEPLOY=1)" >&2
    fi
fi

echo "== building frontend assets =="
run npm run build

echo "== building release binary =="
run cargo build --release --locked

echo "== restarting staging programs =="
run supervisorctl_cmd restart "$web_program"
run supervisorctl_cmd restart "$reverb_program"

if [[ "${DRY_RUN:-0}" == "1" ]]; then
    echo "dry run complete; nothing was built or restarted"
    exit 0
fi

port="$(grep -E '^SERVER_PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2)"
port="${port:-8000}"
echo "== waiting for upstream on port $port =="
for _ in $(seq 1 30); do
    if curl --fail --silent "http://127.0.0.1:$port/up" >/dev/null; then
        break
    fi
    sleep 1
done
curl --fail --silent "http://127.0.0.1:$port/up" >/dev/null

echo "== verifying $site_url assets =="
html="$(curl --fail --silent "$site_url/")"
assets="$(printf '%s' "$html" | grep -oE '(src|href)="/build/[^"]+"' | sed -E 's/(src|href)="//; s/"$//' | sort -u)"
if [[ -z "$assets" ]]; then
    echo "no /build assets referenced by $site_url/" >&2
    exit 1
fi
failed=0
for asset in $assets; do
    code="$(curl -s -o /dev/null -w '%{http_code}' "$site_url$asset")"
    echo "$code $asset"
    if [[ "$code" != "200" ]]; then
        failed=1
    fi
done
if [[ "$failed" != "0" ]]; then
    echo "asset verification failed" >&2
    exit 1
fi

echo "staging redeployed from $(git rev-parse --short HEAD) and verified against $site_url"
