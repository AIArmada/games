import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const postgres = 'a'.repeat(64);
const redis = 'b'.repeat(64);

await test('service guard accepts only PostgreSQL 19 and Redis 8 and fails closed', () => {
    const bin = mkdtempSync(join(tmpdir(), 'games-service-versions-'));
    try {
        writeFileSync(
            join(bin, 'docker'),
            [
                '#!/usr/bin/env bash',
                'set -eu',
                '[[ "$1" == exec ]]',
                'case "$3" in',
                '    psql) [[ "${FAIL_POSTGRES:-}" != true ]]; printf "%s\\n" "$PG_VERSION" ;;',
                '    redis-cli) [[ "${FAIL_REDIS:-}" != true ]]; printf "# Server\\r\\nredis_version:%s\\r\\n" "$REDIS_VERSION" ;;',
                '    *) exit 2 ;;',
                'esac',
                '',
            ].join('\n'),
            { mode: 0o755 },
        );
        function run(overrides = {}, args = [postgres, redis]) {
            return spawnSync('bash', ['tools/verify-service-versions.sh', ...args], {
                encoding: 'utf8',
                env: {
                    ...process.env,
                    PATH: bin + ':' + process.env.PATH,
                    GITHUB_ACTIONS: 'true',
                    PG_VERSION: '190000',
                    REDIS_VERSION: '8.4.0',
                    ...overrides,
                },
            });
        }

        const valid = run();
        assert.equal(valid.status, 0, valid.stderr);
        assert.match(valid.stdout, /PostgreSQL server_version_num=190000; Redis server=8\.4\.0/);
        assert.equal(run({ PG_VERSION: '190019', REDIS_VERSION: '8.0.1' }).status, 0);
        for (const version of ['180007', '200000', '19', '', '190000\n190000']) {
            assert.equal(run({ PG_VERSION: version }).status, 1, version);
        }
        for (const version of ['7.4.0', '9.0.0', '8', '']) {
            assert.equal(run({ REDIS_VERSION: version }).status, 1, version);
        }
        assert.notEqual(run({ FAIL_POSTGRES: 'true' }).status, 0);
        assert.notEqual(run({ FAIL_REDIS: 'true' }).status, 0);
        assert.equal(run({ GITHUB_ACTIONS: 'false' }).status, 2);
        assert.equal(run({}, ['not-a-container', redis]).status, 2);
        assert.equal(run({ FAIL_REDIS: 'true' }, [postgres, 'none']).status, 0);
        assert.equal(run({ FAIL_POSTGRES: 'true' }, ['none', redis]).status, 0);
        assert.equal(run({}, ['none', 'none']).status, 2);
        assert.equal(run({}, [postgres, '']).status, 2);
    } finally {
        rmSync(bin, { recursive: true, force: true });
    }
});
