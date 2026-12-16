#!/usr/bin/env bash
# Idempotently create the framework's numbered PostgreSQL test-slot
# databases so parallel `cargo test` never needs CREATE DATABASE at
# boot time (the connecting role may lack CREATEDB).
#
# Usage:
#   ADMIN_DATABASE_URL=postgres://postgres:password@127.0.0.1:5432/postgres \
#     tools/precreate-test-databases.sh <base-database> [count]
#
# TEST_DATABASE_OWNER overrides the owner of created slots; it defaults
# to the ADMIN_DATABASE_URL user.
set -euo pipefail

base="${1:-}"
count="${2:-32}"
if [[ ! "$base" =~ ^[A-Za-z_][A-Za-z0-9_]*$ || ! "$count" =~ ^[0-9]+$ ]]; then
    echo "usage: $0 <base-database> [count]" >&2
    exit 2
fi
if [[ -z "${ADMIN_DATABASE_URL:-}" ]]; then
    echo "ADMIN_DATABASE_URL is required (maintenance database connection)" >&2
    exit 2
fi
owner="${TEST_DATABASE_OWNER:-$(psql "$ADMIN_DATABASE_URL" -Atqc 'SELECT current_user')}"
if [[ ! "$owner" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
    echo "invalid database owner: $owner" >&2
    exit 2
fi

for i in $(seq 1 "$count"); do
    for suffix in "_unit_" "_"; do
        db="${base}${suffix}${i}"
        exists="$(psql "$ADMIN_DATABASE_URL" -Atqc "SELECT 1 FROM pg_database WHERE datname = '$db'")"
        if [[ "$exists" != "1" ]]; then
            psql "$ADMIN_DATABASE_URL" -qc "CREATE DATABASE \"$db\" OWNER \"$owner\""
            echo "created $db (owner $owner)"
        fi
    done
done
echo "test slot databases ready for base $base (owner $owner, count $count)"
