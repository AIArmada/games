#!/usr/bin/env bash
# Redeploy the Supervisor-managed staging instance from this checkout.
#
# Staging (`games.masyuk.com`) runs `target/release/games serve` from this
# repo directory behind nginx, so `public/build` and the release binary on
# disk ARE the deployment. The running server caches its asset manifest at
# startup: rebuilding assets without restarting it leaves the HTML pointing
# at hashed files that no longer exist (blank page, asset 404s).
#
# This is an explicit maintenance transaction, not zero-downtime deployment.
# Both Supervisor programs are stopped before either build can change the
# served assets or binary. A build failure leaves both stopped. Starts happen
# only after both builds pass; a start, health or asset failure (or interrupt
# after the stop) best-effort stops both again. Recovery from a failed deploy
# is to check out the previous known-good commit and rerun this script. No
# automatic rollback is attempted: tracked runtime files such as
# resources/views/app.html and the favicon are part of the served version, so
# restoring only generated assets could falsely imply version consistency.
# See "Staging redeploy on this host" in docs/engineering/operations.md.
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

maintenance_stopped=0
stop_attempted=0
failure_mode="restop"

print_cmd() {
    printf '+ %s\n' "$*"
}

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

stop_both_programs() {
    local failed=0 program
    for program in "$web_program" "$reverb_program"; do
        printf '+ sudo -n supervisorctl stop %s || supervisorctl stop %s\n' "$program" "$program"
        if [[ "${DRY_RUN:-0}" == "1" ]]; then
            continue
        fi
        if ! supervisorctl_cmd stop "$program"; then
            echo "failed to stop $program" >&2
            failed=1
        fi
    done
    return "$failed"
}

start_both_programs() {
    local failed=0 program
    for program in "$web_program" "$reverb_program"; do
        printf '+ sudo -n supervisorctl start %s || supervisorctl start %s\n' "$program" "$program"
        if [[ "${DRY_RUN:-0}" == "1" ]]; then
            continue
        fi
        if ! supervisorctl_cmd start "$program"; then
            echo "failed to start $program" >&2
            failed=1
        fi
    done
    return "$failed"
}

on_exit() {
    local status=$?
    trap - EXIT INT TERM
    if [[ "$status" -ne 0 && "$maintenance_stopped" -eq 1 ]]; then
        if [[ "$failure_mode" == "build" ]]; then
            echo "redeploy failed; both staging programs remain stopped and mixed output was not restarted" >&2
        else
            echo "redeploy failed after maintenance stop; stopping both staging programs again (best effort)" >&2
            if ! stop_both_programs; then
                echo "one or more Supervisor stops failed after failure; staging state is unknown, check Supervisor status manually" >&2
            fi
        fi
        echo "recovery: check out the previous known-good commit in a clean tree and rerun tools/redeploy-staging.sh to rebuild and verify; no automatic rollback was performed" >&2
    fi
    exit "$status"
}
trap on_exit EXIT

on_signal() {
    local signal_name=$1
    local status=$2
    trap - INT TERM
    echo "interrupted by SIG$signal_name during staging redeploy" >&2
    if [[ "$maintenance_stopped" -eq 1 ]]; then
        failure_mode="restop"
    elif [[ "$stop_attempted" -eq 1 ]]; then
        echo "interrupted during initial stop; possible partial maintenance, check Supervisor status manually" >&2
    fi
    exit "$status"
}
trap 'on_signal INT 130' INT
trap 'on_signal TERM 143' TERM

port="8000"
# -f follows symlinks, so a symlink to a regular file is accepted; -L below also rejects dangling links.
if [[ -f .env ]]; then
    grep_status=0
    port_line="$(grep -E '^SERVER_PORT=' .env | tail -n 1)" || grep_status=$?
    if [[ "$grep_status" -gt 1 ]]; then
        echo "failed to read SERVER_PORT from .env (grep exit $grep_status)" >&2
        exit 2
    fi
    if [[ "$grep_status" -eq 0 ]]; then
        port="${port_line#SERVER_PORT=}"
    fi
elif [[ -e .env || -L .env ]]; then
    echo ".env exists but does not resolve to a regular file; refusing to guess SERVER_PORT" >&2
    exit 2
fi
normalized_port="$port"
while [[ "$normalized_port" == 0* && ${#normalized_port} -gt 1 ]]; do
    normalized_port="${normalized_port#0}"
done
if ! [[ "$port" =~ ^[0-9]+$ ]] || [[ ${#normalized_port} -gt 5 ]] || ((10#$normalized_port < 1 || 10#$normalized_port > 65535)); then
    echo "invalid SERVER_PORT '$port' in .env (expected numeric 1..65535)" >&2
    exit 2
fi
port="$normalized_port"

if [[ "${DRY_RUN:-0}" == "1" ]]; then
    print_cmd "git status --porcelain (refuse a dirty tree unless ALLOW_DIRTY_REDEPLOY=1)"
    echo "== stopping staging programs for maintenance =="
    stop_both_programs
    echo "== building frontend assets =="
    run npm run build
    echo "== building release binary =="
    run cargo build --release --locked
    echo "== starting staging programs =="
    start_both_programs
    echo "== waiting for upstream on port $port =="
    print_cmd "curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:$port/up (bounded retries; sleep 1 between attempts)"
    print_cmd "curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:$port/up"
    echo "== verifying $site_url assets =="
    print_cmd "curl --fail --silent --connect-timeout 5 --max-time 15 $site_url/"
    print_cmd "curl -s --connect-timeout 5 --max-time 15 -o /dev/null -w '%{http_code}' $site_url/build/<each asset referenced by the homepage>"
    print_cmd "git rev-parse --short HEAD"
    echo "dry run complete; nothing was built, stopped, started or verified over the network"
    exit 0
fi

dirty=""
if ! dirty="$(git status --porcelain)"; then
    echo "failed to read working-tree state (git status --porcelain); refusing to redeploy" >&2
    exit 2
fi
if [[ -n "$dirty" && "${ALLOW_DIRTY_REDEPLOY:-0}" != "1" ]]; then
    echo "refusing to redeploy a dirty working tree (commit/stash first, or ALLOW_DIRTY_REDEPLOY=1)" >&2
    git status --short >&2
    exit 2
fi
if [[ "${ALLOW_DIRTY_REDEPLOY:-0}" == "1" ]]; then
    echo "warning: redeploying with uncommitted changes (ALLOW_DIRTY_REDEPLOY=1)" >&2
fi

echo "== stopping staging programs for maintenance =="
stop_attempted=1
if ! stop_both_programs; then
    echo "refusing to build after a failed stop; possible partial maintenance, check Supervisor status manually" >&2
    exit 1
fi
maintenance_stopped=1
failure_mode="build"

echo "== building frontend assets =="
run npm run build

echo "== building release binary =="
run cargo build --release --locked

failure_mode="restop"
echo "== starting staging programs =="
start_both_programs

echo "== waiting for upstream on port $port =="
for _ in $(seq 1 30); do
    if curl --fail --silent --connect-timeout 2 --max-time 5 "http://127.0.0.1:$port/up" >/dev/null; then
        break
    fi
    sleep 1
done
curl --fail --silent --connect-timeout 2 --max-time 5 "http://127.0.0.1:$port/up" >/dev/null

echo "== verifying $site_url assets =="
html="$(curl --fail --silent --connect-timeout 5 --max-time 15 "$site_url/")"
assets_status=0
assets="$(printf '%s' "$html" | grep -oE '(src|href)="/build/[^"]+"' | sed -E 's/(src|href)="//; s/"$//' | sort -u)" || assets_status=$?
if [[ "$assets_status" -gt 1 ]]; then
    echo "failed to extract /build assets referenced by $site_url/" >&2
    exit 1
fi
if [[ -z "$assets" ]]; then
    echo "no /build assets referenced by $site_url/" >&2
    exit 1
fi
failed=0
for asset in $assets; do
    curl_status=0
    code="$(curl -s --connect-timeout 5 --max-time 15 -o /dev/null -w '%{http_code}' "$site_url$asset")" || curl_status=$?
    if [[ "$curl_status" -ne 0 ]]; then
        echo "curl transport failed for $asset (exit $curl_status)" >&2
        failed=1
        continue
    fi
    echo "$code $asset"
    if [[ "$code" != "200" ]]; then
        failed=1
    fi
done
if [[ "$failed" != "0" ]]; then
    echo "asset verification failed" >&2
    exit 1
fi

revision_status=0
revision="$(git rev-parse --short HEAD)" || revision_status=$?
if [[ "$revision_status" -ne 0 ]]; then
    echo "failed to read deployed revision (git rev-parse --short HEAD exit $revision_status)" >&2
    exit "$revision_status"
fi
if [[ -z "$revision" ]]; then
    echo "failed to read deployed revision (git rev-parse --short HEAD returned empty)" >&2
    exit 1
fi
maintenance_stopped=0
echo "staging redeployed from $revision and verified against $site_url"
