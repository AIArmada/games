#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 || ! "$1" =~ ^[a-f0-9]{12,64}$ || "$2" != laravel ]]; then
    echo 'Usage: postgres-restore-drill.sh <disposable CI postgres container ID> laravel' >&2
    exit 2
fi

if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
    echo 'Restore drill requires the disposable GitHub Actions PostgreSQL service.' >&2
    exit 2
fi

container=$1
source_database=$2
suffix=$(openssl rand -hex 8)
scratch="restore_source_$suffix"
restored="restore_target_$suffix"
work=$(mktemp -d)

pg() {
    docker exec -i "$container" "$@"
}

cleanup() {
    pg dropdb -U postgres --if-exists "$restored" >/dev/null 2>&1 || true
    pg dropdb -U postgres --if-exists "$scratch" >/dev/null 2>&1 || true
    rm -rf "$work"
}
trap cleanup EXIT

# Copy the real migrated CI schema and its migration history, not a hand-written substitute.
pg pg_dump -U postgres -Fc --no-owner --no-privileges "$source_database" > "$work/baseline.dump"
pg createdb -U postgres "$scratch"
pg pg_restore -U postgres --exit-on-error --no-owner --no-privileges -d "$scratch" < "$work/baseline.dump"

email="restore-$suffix@example.invalid"
user_id=$(pg psql -X -U postgres -d "$scratch" -At -v ON_ERROR_STOP=1 -v email="$email" <<'SQL'
INSERT INTO users (id, name, email, password, created_at, updated_at)
VALUES (uuidv7(), 'Synthetic restore verification', :'email', 'not-a-real-password', now(), now())
RETURNING id \gset
\echo :id
SQL
)
[[ "$user_id" =~ ^[a-f0-9-]{36}$ ]]

pg pg_dump -U postgres -Fc --no-owner --no-privileges "$scratch" > "$work/restore.dump"
test -s "$work/restore.dump"
pg createdb -U postgres "$restored"
pg pg_restore -U postgres --exit-on-error --single-transaction --no-owner --no-privileges -d "$restored" < "$work/restore.dump"

for database in "$scratch" "$restored"; do
    pg pg_dump -U postgres --schema-only --no-owner --no-privileges "$database" |
        sed '/^\\restrict /d; /^\\unrestrict /d' > "$work/$database.schema"
    pg psql -X -U postgres -d "$database" -At -v ON_ERROR_STOP=1 -v email="$email" <<'SQL' > "$work/$database.row"
SELECT row_to_json(users) FROM users WHERE email = :'email';
SQL
    pg psql -X -U postgres -d "$database" -At -v ON_ERROR_STOP=1 <<'SQL' > "$work/$database.tables"
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name;
SQL
done

diff -u "$work/$scratch.schema" "$work/$restored.schema"
diff -u "$work/$scratch.row" "$work/$restored.row"
diff -u "$work/$scratch.tables" "$work/$restored.tables"
test -s "$work/$restored.row"
grep -Fq "$user_id" "$work/$restored.row"

# A restore must recover constraints as well as row content.
pg psql -X -U postgres -d "$restored" -v ON_ERROR_STOP=1 -v email="$email" <<'SQL'
SELECT set_config('restore_drill.email', :'email', false);
DO $$
BEGIN
    BEGIN
        INSERT INTO users (id, name, email, password, created_at, updated_at)
        VALUES (uuidv7(), 'Duplicate verification', current_setting('restore_drill.email'), 'synthetic', now(), now());
        RAISE EXCEPTION 'Restored unique email constraint did not reject duplicate';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;
END
$$;
SQL

mkdir -p browser-artifacts
printf '{"schemaIdentical":true,"syntheticRowIdentical":true,"tableListIdentical":true,"uniqueConstraintVerified":true,"archiveBytes":%s}\n' \
    "$(wc -c < "$work/restore.dump" | tr -d '[:space:]')" > browser-artifacts/postgres-restore.json
echo 'PostgreSQL backup and isolated restore rehearsal passed'
