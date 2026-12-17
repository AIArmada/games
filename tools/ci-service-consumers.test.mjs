import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const lock = JSON.parse(readFileSync(new URL('../.github/ci-service-images.json', import.meta.url), 'utf8'));
const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const pull = readFileSync(new URL('../.github/workflows/ci-service-mirror-pull.yml', import.meta.url), 'utf8');

const postgresRef =
    lock.images.postgres.destination + ':' + lock.images.postgres.tag + '@' + lock.images.postgres.digest;
const redisRef = lock.images.redis.destination + ':' + lock.images.redis.tag + '@' + lock.images.redis.digest;

const consumers = ['dune', 'rust_native', 'rust_feature', 'rust_browser', 'rust_scoped_browser', 'release'];

function count(text, needle) {
    return text.split(needle).length - 1;
}

function expectedImage(condition, ref) {
    if (!condition) return 'image: ' + ref;
    return 'image: ${{ ' + condition + " && '" + ref + "' || '' }}";
}

function jobSections(text) {
    const jobsText = text.slice(text.indexOf('\njobs:\n'));
    const matches = [...jobsText.matchAll(/^    ([a-z_]+):$/gm)];
    const sections = new Map();
    matches.forEach((match, index) => {
        const end = index + 1 < matches.length ? matches[index + 1].index : jobsText.length;
        sections.set(match[1], jobsText.slice(match.index, end));
    });
    return sections;
}

function serviceBlocks(text) {
    const blocks = { postgres: '', redis: '' };
    let current = null;
    for (const line of text.split('\n')) {
        const heading = /^ {12}(postgres|redis):$/.exec(line);
        if (heading) {
            current = heading[1];
        } else if (/^ {8}\S/.test(line)) {
            current = null;
        }
        if (current) blocks[current] += line + '\n';
    }
    return blocks;
}

function assertServiceAuth(block, label) {
    assert.equal(
        count(
            block,
            '                credentials:\n                    username: ${{ github.actor }}\n                    password: ${{ secrets.GITHUB_TOKEN }}\n',
        ),
        1,
        label,
    );
}

await test('lock pins the exact GHCR references used by all six consumers and the proof workflow', () => {
    assert.equal(lock.images.postgres.tag, '19.0-bookworm');
    assert.equal(
        lock.images.postgres.digest,
        'sha256:6ce69b5c941d3b4216a299a612b9b823547ac47e947190e5541ea4be9ff9dab7',
    );
    assert.equal(lock.images.postgres.destination, 'ghcr.io/aiarmada/games-ci-postgres');
    assert.equal(lock.images.redis.tag, '8-alpine');
    assert.equal(lock.images.redis.digest, 'sha256:7c001f908c1ff6b7cb87fabf75dce17abea4de0f4a4a1e26d94a43a7c2a4ddb2');
    assert.equal(lock.images.redis.destination, 'ghcr.io/aiarmada/games-ci-redis');
    assert.equal(
        postgresRef,
        'ghcr.io/aiarmada/games-ci-postgres:19.0-bookworm@sha256:6ce69b5c941d3b4216a299a612b9b823547ac47e947190e5541ea4be9ff9dab7',
    );
    assert.equal(
        redisRef,
        'ghcr.io/aiarmada/games-ci-redis:8-alpine@sha256:7c001f908c1ff6b7cb87fabf75dce17abea4de0f4a4a1e26d94a43a7c2a4ddb2',
    );

    assert.equal(count(ci, postgresRef), 6);
    assert.equal(count(ci, redisRef), 6);
    assert.equal(count(pull, postgresRef), 1);
    assert.equal(count(pull, redisRef), 1);

    assert.equal(ci.includes('public.ecr.aws/docker/library/postgres'), false);
    assert.equal(ci.includes('public.ecr.aws/docker/library/redis'), false);
    assert.equal(ci.includes('docker.io/library/postgres'), false);
    assert.equal(ci.includes('docker.io/library/redis'), false);
    assert.equal(ci.includes('packages: write'), false);

    assert.ok(
        ci.includes(
            'node --test tools/ci-impact.test.mjs tools/ci-native.test.mjs tools/ci-receipts.test.mjs tools/ci-cartridge-checks.test.mjs tools/ci-service-consumers.test.mjs',
        ),
    );
});

await test('six consumer jobs preserve conditionals, env, ports and health with native credentials', () => {
    const sections = jobSections(ci);
    const conditions = {
        dune: {
            postgres: "needs.impact.outputs.full == 'true'",
            redis: "needs.impact.outputs.full == 'true'",
        },
        rust_native: { postgres: null, redis: null },
        rust_feature: {
            postgres: "matrix.feature != 'rooms'",
            redis: "matrix.feature == 'rooms'",
        },
        rust_browser: {
            postgres: null,
            redis: "matrix.suite != 'browser-solo-local' && matrix.suite != 'offline'",
        },
        rust_scoped_browser: { postgres: null, redis: 'matrix.target.party' },
        release: { postgres: null, redis: null },
    };

    for (const job of consumers) {
        const section = sections.get(job);
        assert.ok(section, job);

        const imageLines = section
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line.startsWith('image:'));
        assert.equal(imageLines.length, 2, job);
        const postgresLine = imageLines.find((line) => line.includes('games-ci-postgres'));
        const redisLine = imageLines.find((line) => line.includes('games-ci-redis'));
        assert.equal(postgresLine, expectedImage(conditions[job].postgres, postgresRef), job + ' postgres');
        assert.equal(redisLine, expectedImage(conditions[job].redis, redisRef), job + ' redis');

        const blocks = serviceBlocks(section);
        assertServiceAuth(blocks.postgres, job + ' postgres');
        assertServiceAuth(blocks.redis, job + ' redis');

        assert.equal(count(section, 'POSTGRES_PASSWORD: password'), 1, job);
        assert.equal(count(section, 'POSTGRES_DB: laravel'), 1, job);
        assert.equal(count(section, '- 5432:5432'), 1, job);
        assert.equal(count(section, '- 6379:6379'), 1, job);
        assert.equal(count(section, '--health-cmd "pg_isready -U postgres"'), 1, job);
        assert.equal(count(section, '--health-cmd "redis-cli ping"'), 1, job);
        assert.equal(count(section, '--health-interval 5s'), 2, job);
        assert.equal(count(section, '--health-timeout 5s'), 2, job);
        assert.equal(count(section, '--health-retries 10'), 2, job);
    }
});

await test('packages read is job-scoped to exactly the six consumers with no workflow-wide grant', () => {
    const workflowHead = ci.slice(0, ci.indexOf('\njobs:\n'));
    assert.ok(workflowHead.includes('permissions:\n    contents: read\n'));
    assert.equal(workflowHead.includes('packages:'), false);

    assert.equal(count(ci, 'packages:'), 6);
    assert.equal(count(ci, 'packages: read'), 6);

    const sections = jobSections(ci);
    for (const job of consumers) {
        assert.equal(
            count(sections.get(job), '        permissions:\n            contents: read\n            packages: read\n'),
            1,
            job,
        );
    }
    for (const [job, section] of sections) {
        if (!consumers.includes(job)) {
            assert.equal(section.includes('packages:'), false, job);
        }
        assert.equal(section.includes('packages: write'), false, job);
    }
});

await test('proof workflow keeps its same-repo guard, pins and read-only native services', () => {
    assert.equal(pull.includes('pull_request_target'), false);
    assert.equal(count(pull, '- .github/workflows/'), 1);
    assert.ok(
        pull.includes(
            '        paths:\n            - .github/workflows/ci-service-mirror-pull.yml\n    workflow_dispatch:',
        ),
    );
    assert.ok(
        pull.includes(
            "(github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository) || (github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main')",
        ),
    );

    assert.ok(pull.includes('permissions:\n    contents: read\n'));
    assert.equal(count(pull, '        permissions:\n            contents: read\n            packages: read\n'), 1);
    assert.equal(pull.includes('packages: write'), false);
    assert.ok(pull.includes('runs-on: ubuntu-24.04'));
    assert.ok(pull.includes('timeout-minutes: 10'));

    const pullBlocks = serviceBlocks(pull);
    assertServiceAuth(pullBlocks.postgres, 'proof postgres');
    assertServiceAuth(pullBlocks.redis, 'proof redis');
    assert.equal(count(pull, 'POSTGRES_PASSWORD: password'), 1);
    assert.equal(count(pull, 'POSTGRES_DB: laravel'), 1);
    assert.equal(count(pull, '- 5432:5432'), 1);
    assert.equal(count(pull, '- 6379:6379'), 1);
    assert.equal(count(pull, '--health-cmd "pg_isready -U postgres"'), 1);
    assert.equal(count(pull, '--health-cmd "redis-cli ping"'), 1);
    assert.equal(count(pull, '--health-interval 5s'), 2);
    assert.equal(count(pull, '--health-timeout 5s'), 2);
    assert.equal(count(pull, '--health-retries 10'), 2);

    assert.ok(pull.includes('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1'));
    assert.ok(pull.includes('persist-credentials: false'));
    assert.ok(pull.includes('CI_POSTGRES_CONTAINER: ${{ job.services.postgres.id }}'));
    assert.ok(pull.includes('CI_REDIS_CONTAINER: ${{ job.services.redis.id }}'));
    assert.ok(pull.includes('bash tools/verify-service-versions.sh "$CI_POSTGRES_CONTAINER" "$CI_REDIS_CONTAINER"'));
});
