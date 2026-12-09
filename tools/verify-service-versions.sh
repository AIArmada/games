#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# != 2 || ! "$1" =~ ^[a-f0-9]{12,64}$ || ! "$2" =~ ^[a-f0-9]{12,64}$ || "${GITHUB_ACTIONS:-}" != true ]]; then
    echo 'Use the disposable CI PostgreSQL and Redis service container IDs.' >&2
    exit 2
fi

postgres_version=$(docker exec "$1" psql -X -U postgres -d laravel -At -v ON_ERROR_STOP=1 -c 'SHOW server_version_num')
redis_info=$(docker exec "$2" redis-cli --raw INFO server)
redis_version=$(printf '%s\n' "$redis_info" | tr -d '\r' | sed -n 's/^redis_version://p')

if [[ ! "$postgres_version" =~ ^19[0-9]{4}$ ]]; then
    printf 'PostgreSQL 19 required; server_version_num=%s\n' "$postgres_version" >&2
    exit 1
fi
if [[ ! "$redis_version" =~ ^8\.[0-9]+\.[0-9]+$ ]]; then
    printf 'Redis 8 required; redis_version=%s\n' "$redis_version" >&2
    exit 1
fi
printf 'Verified PostgreSQL server_version_num=%s; Redis server=%s\n' "$postgres_version" "$redis_version"
