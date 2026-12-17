import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
    assertSeedGuard,
    createBoundedRunner,
    fetchGitHubPackageMetadata,
    isExplicitManifestMissing,
    isSourceUnavailable,
    parseImageIndex,
    sanitizedChildEnv,
    seedMirror,
    sha256Digest,
    validateLock,
} from './ci-service-mirror.mjs';

const TOKEN = 'test-token-value-must-not-leak';
const realLock = JSON.parse(readFileSync(new URL('../.github/ci-service-images.json', import.meta.url), 'utf8'));

function indexBytes(descriptorCharacter, overrides = {}) {
    return Buffer.from(
        JSON.stringify({
            schemaVersion: 2,
            mediaType: 'application/vnd.oci.image.index.v1+json',
            manifests: [
                {
                    mediaType: 'application/vnd.oci.image.manifest.v1+json',
                    digest: 'sha256:' + descriptorCharacter.repeat(64),
                    size: 123,
                    platform: { architecture: 'amd64', os: 'linux' },
                },
            ],
            ...overrides,
        }),
    );
}

function syntheticLock(indexes) {
    const lock = structuredClone(realLock);
    for (const name of ['postgres', 'redis']) {
        lock.images[name].digest = sha256Digest(indexes[name]);
    }
    return lock;
}

function ok(stdout = '') {
    return { code: 0, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout), stderr: '' };
}

function fail(stderr) {
    return { code: 1, stdout: Buffer.alloc(0), stderr };
}

function missing() {
    return fail('manifest unknown: 404 Not Found');
}

function hasTagAndDigest(ref) {
    const bare = ref.replace(/^docker:\/\//, '');
    const at = bare.indexOf('@');
    if (at < 0) return false;
    const beforeDigest = bare.slice(0, at);
    return beforeDigest.slice(beforeDigest.lastIndexOf('/') + 1).includes(':');
}

function createHarness(options = {}) {
    const runnerTemp = mkdtempSync(join(tmpdir(), 'games-ci-service-mirror-test-'));
    const indexes = {
        postgres: options.postgresBytes ?? indexBytes('c'),
        redis: options.redisBytes ?? indexBytes('d'),
    };
    const otherIndex = indexBytes('e');
    const state = { copied: new Set(), metadataCalls: 0 };
    const calls = [];
    const logs = [];

    async function runCommand(command, args, runOptions = {}) {
        calls.push({
            command,
            args: [...args],
            input: runOptions.input,
            env: runOptions.env,
            timeoutMs: runOptions.timeoutMs,
        });
        if (args.some((arg) => typeof arg === 'string' && arg.startsWith('docker://') && hasTagAndDigest(arg))) {
            return fail('parsing image name: Docker references with both a tag and digest are currently not supported');
        }
        if (args[0] === '--version') return ok('skopeo version 1.0.0');
        if (args[0] === 'login') {
            const authfileIndex = args.indexOf('--authfile');
            if (authfileIndex >= 0) {
                state.authfilePath = args[authfileIndex + 1];
                writeFileSync(state.authfilePath, '{"auth":{}}', { mode: 0o644 });
            }
            if (options.loginFails) return fail('login denied');
            return ok('Login Succeeded!');
        }
        if (args[0] === 'inspect') {
            const authfileIndex = args.indexOf('--authfile');
            if (authfileIndex >= 0) {
                const authfilePath = args[authfileIndex + 1];
                state.authfileMode = statSync(authfilePath).mode & 0o777;
                state.tempDirMode = statSync(dirname(authfilePath)).mode & 0o777;
            }
            const ref = args.at(-1).replace(/^docker:\/\//, '');
            if (ref.startsWith('ghcr.io/')) {
                const name = ref.includes('games-ci-postgres') ? 'postgres' : 'redis';
                if (state.copied.has(name)) {
                    if (ref.includes('@') && options.postCopyDigest === 'missing') return missing();
                    if (ref.includes('@') && options.postCopyDigest === 'other') return ok(otherIndex);
                    if (!ref.includes('@') && options.postCopyTag === 'missing') return missing();
                    if (!ref.includes('@') && options.postCopyTag === 'other') return ok(otherIndex);
                    return ok(indexes[name]);
                }
                if (options.destination === 'authError') return fail('401 Unauthorized');
                if (options.destination === 'present') return ok(indexes[name]);
                if (options.destination === 'digestOnly') return ref.includes('@') ? ok(indexes[name]) : missing();
                if (options.destination === 'digestOther')
                    return ref.includes('@') ? ok(otherIndex) : ok(indexes[name]);
                if (options.destination === 'tagConflict') return ref.includes('@') ? missing() : ok(otherIndex);
                if (options.destination === 'tagExact') return ref.includes('@') ? missing() : ok(indexes[name]);
                if (options.destination === 'genericNotFound') return fail('image not found');
                return missing();
            }
            const repository = ref.includes('@') ? ref.slice(0, ref.indexOf('@')) : ref.slice(0, ref.lastIndexOf(':'));
            const name = repository.endsWith('/postgres') ? 'postgres' : 'redis';
            if (repository.startsWith('public.ecr.aws') && options.primarySourceUnavailable) {
                return fail('toomanyrequests: Data limit exceeded');
            }
            if (repository.startsWith('public.ecr.aws') && options.primarySourceOther) {
                return ok(otherIndex);
            }
            return ok(indexes[name]);
        }
        if (args[0] === 'copy') {
            const source = args.at(-2);
            if (source.startsWith('docker://public.ecr.aws') && options.primaryCopyUnavailable) {
                return fail('toomanyrequests: Data limit exceeded');
            }
            if (options.copyAlwaysFails) return fail('copy boom');
            state.copied.add(args.at(-1).includes('games-ci-postgres') ? 'postgres' : 'redis');
            return ok('');
        }
        return fail('unexpected command');
    }

    const env = {
        GITHUB_ACTIONS: 'true',
        GITHUB_REPOSITORY: 'AIArmada/games',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_ACTOR: 'test-actor',
        GITHUB_TOKEN: TOKEN,
        RUNNER_TEMP: runnerTemp,
        PATH: process.env.PATH,
    };
    const metadataCounts = new Map();
    const packageMetadata = async (args) => {
        state.metadataCalls += 1;
        if (options.packageMetadata) return options.packageMetadata(args);
        const count = (metadataCounts.get(args.packageName) ?? 0) + 1;
        metadataCounts.set(args.packageName, count);
        return count === 1 ? null : { visibility: 'private' };
    };

    return {
        calls,
        env,
        lock: syntheticLock(indexes),
        logs,
        packageMetadata,
        runCommand,
        state,
        remainingTempEntries: () => readdirSync(runnerTemp),
        cleanup: () => rmSync(runnerTemp, { recursive: true, force: true }),
    };
}

async function seed(harness, envOverrides = {}, seedOptions = {}) {
    return seedMirror({
        lock: harness.lock,
        env: { ...harness.env, ...envOverrides },
        runCommand: harness.runCommand,
        packageMetadata: harness.packageMetadata,
        log: (message) => harness.logs.push(message),
        ...seedOptions,
    });
}

await test('lock file is the exact pinned postgres and redis object', () => {
    assert.deepEqual(realLock, {
        images: {
            postgres: {
                tag: '19.0-bookworm',
                digest: 'sha256:6ce69b5c941d3b4216a299a612b9b823547ac47e947190e5541ea4be9ff9dab7',
                sources: ['public.ecr.aws/docker/library/postgres', 'docker.io/library/postgres'],
                destination: 'ghcr.io/aiarmada/games-ci-postgres',
            },
            redis: {
                tag: '8-alpine',
                digest: 'sha256:7c001f908c1ff6b7cb87fabf75dce17abea4de0f4a4a1e26d94a43a7c2a4ddb2',
                sources: ['public.ecr.aws/docker/library/redis', 'docker.io/library/redis'],
                destination: 'ghcr.io/aiarmada/games-ci-redis',
            },
        },
    });
    assert.deepEqual(
        validateLock(realLock).map((entry) => entry.name),
        ['postgres', 'redis'],
    );
});

await test('lock validation rejects unknown names, fields, tags, digests, sources and destinations', () => {
    const mutations = [
        [
            'unknown top-level field',
            (lock) => {
                lock.extra = {};
            },
        ],
        [
            'missing image',
            (lock) => {
                delete lock.images.redis;
            },
        ],
        [
            'unknown image',
            (lock) => {
                lock.images.mysql = lock.images.redis;
            },
        ],
        [
            'extra image',
            (lock) => {
                lock.images.extra = lock.images.redis;
            },
        ],
        [
            'unknown entry field',
            (lock) => {
                lock.images.postgres.extra = 'x';
            },
        ],
        [
            'missing entry field',
            (lock) => {
                delete lock.images.postgres.tag;
            },
        ],
        [
            'digest without prefix',
            (lock) => {
                lock.images.postgres.digest = 'a'.repeat(64);
            },
        ],
        [
            'uppercase digest',
            (lock) => {
                lock.images.redis.digest = 'sha256:' + 'A'.repeat(64);
            },
        ],
        [
            'short digest',
            (lock) => {
                lock.images.postgres.digest = 'sha256:' + 'a'.repeat(63);
            },
        ],
        [
            'postgres wrong major',
            (lock) => {
                lock.images.postgres.tag = '18.0-bookworm';
            },
        ],
        [
            'postgres wrong variant',
            (lock) => {
                lock.images.postgres.tag = '19.0-alpine';
            },
        ],
        [
            'redis wrong major',
            (lock) => {
                lock.images.redis.tag = '7-alpine';
            },
        ],
        [
            'redis wrong variant',
            (lock) => {
                lock.images.redis.tag = '8-bookworm';
            },
        ],
        [
            'unknown source',
            (lock) => {
                lock.images.postgres.sources[0] = 'evil.example/library/postgres';
            },
        ],
        [
            'swapped sources',
            (lock) => {
                lock.images.redis.sources.reverse();
            },
        ],
        [
            'wrong destination',
            (lock) => {
                lock.images.redis.destination = 'ghcr.io/evil/games-ci-redis';
            },
        ],
        [
            'sources not an array',
            (lock) => {
                lock.images.postgres.sources = 'public.ecr.aws/docker/library/postgres';
            },
        ],
    ];
    for (const [label, mutate] of mutations) {
        const lock = structuredClone(realLock);
        mutate(lock);
        assert.throws(() => validateLock(lock), Error, label);
    }
});

await test('image index parsing verifies raw hash, media type and linux/amd64 descriptor', () => {
    const bytes = indexBytes('c');
    const parsed = parseImageIndex(bytes, sha256Digest(bytes));
    assert.equal(parsed.linuxAmd64.digest, 'sha256:' + 'c'.repeat(64));
    assert.throws(() => parseImageIndex(bytes, sha256Digest(indexBytes('e'))), /digest mismatch/);

    const notJson = Buffer.from('not json');
    assert.throws(() => parseImageIndex(notJson, sha256Digest(notJson)), /malformed image index/);

    const wrongMediaType = indexBytes('c', { mediaType: 'application/vnd.example.index+json' });
    assert.throws(() => parseImageIndex(wrongMediaType, sha256Digest(wrongMediaType)), /unsupported mediaType/);

    const armOnly = indexBytes('c', {
        manifests: [
            {
                mediaType: 'application/vnd.oci.image.manifest.v1+json',
                digest: 'sha256:' + 'c'.repeat(64),
                platform: { architecture: 'arm64', os: 'linux' },
            },
        ],
    });
    assert.throws(() => parseImageIndex(armOnly, sha256Digest(armOnly)), /missing linux\/amd64/);

    for (const [label, bytes] of [
        ['missing schemaVersion', indexBytes('c', { schemaVersion: undefined })],
        ['schemaVersion 1', indexBytes('c', { schemaVersion: 1 })],
        ['missing index mediaType', indexBytes('c', { mediaType: undefined })],
    ]) {
        assert.throws(() => parseImageIndex(bytes, sha256Digest(bytes)), /malformed image index/, label);
    }

    const descriptorBytes = (descriptor) =>
        indexBytes('c', {
            manifests: [{ platform: { architecture: 'amd64', os: 'linux' }, ...descriptor }],
        });
    const validDigest = 'sha256:' + 'c'.repeat(64);
    for (const [label, descriptor] of [
        ['missing descriptor mediaType', { digest: validDigest, size: 1 }],
        [
            'v1 prettyjws descriptor mediaType',
            { mediaType: 'application/vnd.docker.distribution.manifest.v1+prettyjws', digest: validDigest, size: 1 },
        ],
        [
            'oci descriptor mediaType with zero size',
            { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: validDigest, size: 0 },
        ],
        [
            'docker descriptor mediaType with negative size',
            { mediaType: 'application/vnd.docker.distribution.manifest.v2+json', digest: validDigest, size: -1 },
        ],
        [
            'fractional size',
            { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: validDigest, size: 1.5 },
        ],
        ['string size', { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: validDigest, size: '123' }],
        [
            'unsafe size',
            { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: validDigest, size: 9007199254740992 },
        ],
        ['missing size', { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: validDigest }],
    ]) {
        const bytes = descriptorBytes(descriptor);
        assert.throws(() => parseImageIndex(bytes, sha256Digest(bytes)), /malformed image index/, label);
    }
});

await test('seed guard accepts only workflow_dispatch on main for this repository', () => {
    const base = {
        GITHUB_ACTIONS: 'true',
        GITHUB_REPOSITORY: 'AIArmada/games',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: 'refs/heads/main',
    };
    assertSeedGuard(base);
    assertSeedGuard({ ...base, GITHUB_REPOSITORY: 'aiarmada/GAMES' });
    for (const overrides of [
        { GITHUB_ACTIONS: 'false' },
        { GITHUB_REPOSITORY: 'someone/games' },
        { GITHUB_EVENT_NAME: 'pull_request' },
        { GITHUB_EVENT_NAME: 'push' },
        { GITHUB_REF: 'refs/heads/master/ci-service-mirror-bootstrap' },
        { GITHUB_REF: 'refs/pull/1/merge' },
    ]) {
        assert.throws(() => assertSeedGuard({ ...base, ...overrides }), Error, JSON.stringify(overrides));
    }
});

await test('missing classifications distinguish manifest absence from auth and quota failures', () => {
    assert.equal(isExplicitManifestMissing(fail('manifest unknown')), true);
    assert.equal(isExplicitManifestMissing(fail('NAME_UNKNOWN')), true);
    assert.equal(
        isExplicitManifestMissing(
            fail(
                'retrieving manifest for image: reading manifest sha256:abc in ghcr.io/aiarmada/games-ci-postgres: manifest unknown',
            ),
        ),
        true,
    );
    assert.equal(
        isExplicitManifestMissing(
            fail(
                'retrieving manifest for image: reading manifest sha256:abc in ghcr.io/aiarmada/games-ci-postgres: repository name not known to registry',
            ),
        ),
        true,
    );
    assert.equal(
        isExplicitManifestMissing(
            fail(
                'retrieving manifest for image: reading manifest 19.0-bookworm in ghcr.io/aiarmada/games-ci-postgres: StatusCode: 404, "not json"',
            ),
        ),
        true,
    );
    assert.equal(isExplicitManifestMissing(fail('Error fetching manifest: 404 Not Found')), true);
    assert.equal(isExplicitManifestMissing(fail('401 Unauthorized')), false);
    assert.equal(isExplicitManifestMissing(fail('401 manifest unknown')), false);
    assert.equal(isExplicitManifestMissing(fail('403 Forbidden: name unknown')), false);
    assert.equal(isExplicitManifestMissing(fail('permission denied')), false);
    assert.equal(isExplicitManifestMissing(fail('404')), false);
    assert.equal(isExplicitManifestMissing(fail('image not found')), false);
    assert.equal(isExplicitManifestMissing(fail('repository not found')), false);
    assert.equal(
        isExplicitManifestMissing({ code: 1, stdout: Buffer.alloc(0), stderr: 'manifest unknown', timedOut: true }),
        false,
    );
    assert.equal(
        isExplicitManifestMissing({ code: 1, stdout: Buffer.alloc(0), stderr: 'manifest unknown', overflow: true }),
        false,
    );
    assert.equal(
        isExplicitManifestMissing({
            code: null,
            stdout: Buffer.alloc(0),
            stderr: 'manifest unknown',
            error: 'spawn failed',
        }),
        false,
    );
    assert.equal(isSourceUnavailable(fail('toomanyrequests: Data limit exceeded')), true);
    assert.equal(isSourceUnavailable(fail('401 Unauthorized')), false);
    assert.equal(isSourceUnavailable({ code: 1, stdout: Buffer.alloc(0), stderr: '', timedOut: true }), true);
});

await test('package metadata API treats only explicit 404 as absent and hides error bodies', async () => {
    const base = { organization: 'AIArmada', packageName: 'games-ci-redis', token: TOKEN };
    assert.equal(
        await fetchGitHubPackageMetadata({ ...base, fetchImpl: async () => ({ status: 404, ok: false }) }),
        null,
    );
    assert.deepEqual(
        await fetchGitHubPackageMetadata({
            ...base,
            fetchImpl: async () => ({ status: 200, ok: true, json: async () => ({ visibility: 'private' }) }),
        }),
        { visibility: 'private' },
    );
    await assert.rejects(
        fetchGitHubPackageMetadata({
            ...base,
            fetchImpl: async () => ({ status: 403, ok: false, json: async () => ({ message: 'secret-body' }) }),
        }),
        (error) => {
            assert.match(error.message, /HTTP 403/);
            assert.equal(error.message.includes('secret-body'), false);
            return true;
        },
    );
});

await test('child environment strips registry tokens', () => {
    const sanitized = sanitizedChildEnv({ GITHUB_TOKEN: TOKEN, GH_TOKEN: TOKEN, PATH: '/usr/bin' });
    assert.equal(sanitized.GITHUB_TOKEN, undefined);
    assert.equal(sanitized.GH_TOKEN, undefined);
    assert.equal(sanitized.PATH, '/usr/bin');
});

await test('seed refuses PR, fork and branch contexts before running any command', async () => {
    const harness = createHarness();
    try {
        await assert.rejects(seed(harness, { GITHUB_EVENT_NAME: 'pull_request' }), /workflow_dispatch/);
        await assert.rejects(seed(harness, { GITHUB_REPOSITORY: 'someone/games' }), /AIArmada\/games/);
        await assert.rejects(seed(harness, { GITHUB_REF: 'refs/heads/feature' }), /refs\/heads\/main/);
        assert.equal(harness.calls.length, 0);
    } finally {
        harness.cleanup();
    }
});

await test('seed requires a token before running any command', async () => {
    const harness = createHarness();
    try {
        await assert.rejects(seed(harness, { GITHUB_TOKEN: '' }), /token/);
        assert.equal(harness.calls.length, 0);
    } finally {
        harness.cleanup();
    }
});

await test('existing exact destination is idempotent and needs no copy or source inspection', async () => {
    const harness = createHarness({ destination: 'present', packageMetadata: async () => ({ visibility: 'private' }) });
    try {
        const results = await seed(harness);
        assert.deepEqual(
            results.map((result) => result.status),
            ['present', 'present'],
        );
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'inspect' && !call.args.at(-1).includes('ghcr.io')),
            false,
        );
        assert.equal(harness.state.metadataCalls, 2);
        assert.deepEqual(harness.remainingTempEntries(), []);
    } finally {
        harness.cleanup();
    }
});

await test('existing exact destination refuses a non-private package on the present path', async () => {
    const harness = createHarness({ destination: 'present', packageMetadata: async () => ({ visibility: 'public' }) });
    try {
        await assert.rejects(seed(harness), /non-private package/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('existing exact destination is blocked when package metadata is missing', async () => {
    const harness = createHarness({ destination: 'present', packageMetadata: async () => null });
    try {
        await assert.rejects(seed(harness), /package metadata missing/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('digest present but tag absent copies the same digest after proving the tag absent', async () => {
    const harness = createHarness({
        destination: 'digestOnly',
        packageMetadata: async () => ({ visibility: 'private' }),
    });
    try {
        const results = await seed(harness);
        assert.deepEqual(
            results.map((result) => result.status),
            ['copied', 'copied'],
        );
        assert.equal(harness.calls.filter((call) => call.args[0] === 'copy').length, 2);
    } finally {
        harness.cleanup();
    }
});

await test('digest present but tag absent is blocked when package metadata is missing', async () => {
    const harness = createHarness({ destination: 'digestOnly' });
    try {
        await assert.rejects(seed(harness), /package metadata missing/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('tag alone matching the digest is not present success without digest verification', async () => {
    const harness = createHarness({ destination: 'tagExact' });
    try {
        await assert.rejects(seed(harness), /inconsistent/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('generic not found destination output fails closed instead of counting as absence', async () => {
    const harness = createHarness({ destination: 'genericNotFound' });
    try {
        await assert.rejects(seed(harness), /destination inspection failed/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('tag pointing at another digest is a conflict and is never overwritten', async () => {
    const harness = createHarness({ destination: 'tagConflict' });
    try {
        await assert.rejects(seed(harness), /tag conflict/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('destination raw hash mismatch fails closed without copying', async () => {
    const harness = createHarness({ destination: 'digestOther' });
    try {
        await assert.rejects(seed(harness), /digest mismatch/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('destination auth failure is not interpreted as a missing package', async () => {
    const harness = createHarness({ destination: 'authError' });
    try {
        await assert.rejects(seed(harness), /destination inspection failed/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('primary source quota failure falls back to Docker Hub at the same digest', async () => {
    const harness = createHarness({ primarySourceUnavailable: true });
    try {
        const results = await seed(harness);
        assert.equal(results[0].source, 'docker.io/library/postgres');
        assert.equal(results[0].digest, harness.lock.images.postgres.digest);
        assert.ok(
            harness.calls.some(
                (call) => call.args[0] === 'copy' && call.args.at(-2).includes('docker.io/library/postgres@sha256:'),
            ),
        );
    } finally {
        harness.cleanup();
    }
});

await test('copy failure never falls back to another source', async () => {
    const harness = createHarness({ primaryCopyUnavailable: true });
    try {
        await assert.rejects(seed(harness), /copy failed/);
        assert.equal(harness.calls.filter((call) => call.args[0] === 'copy').length, 1);
        assert.equal(
            harness.calls.some((call) => call.args.at(-1).includes('docker.io/library/postgres')),
            false,
        );
        assert.deepEqual(harness.remainingTempEntries(), []);
    } finally {
        harness.cleanup();
    }
});

await test('malformed source index is a hard failure with no fallback', async () => {
    const malformed = indexBytes('c', {
        manifests: [
            {
                mediaType: 'application/vnd.oci.image.manifest.v1+json',
                digest: 'sha256:' + 'c'.repeat(64),
                platform: { architecture: 'arm64', os: 'linux' },
            },
        ],
    });
    const harness = createHarness({ postgresBytes: malformed });
    try {
        await assert.rejects(seed(harness), /missing linux\/amd64/);
        assert.equal(
            harness.calls.some((call) => call.args.at(-1).includes('docker.io/library/postgres')),
            false,
        );
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('source hash mismatch is a hard failure with no fallback', async () => {
    const harness = createHarness({ primarySourceOther: true });
    try {
        await assert.rejects(seed(harness), /digest mismatch/);
        assert.equal(
            harness.calls.some((call) => call.args.at(-1).includes('docker.io/library/postgres')),
            false,
        );
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('copy preserves digests, authenticates only the destination and never receives the token as an argument', async () => {
    const harness = createHarness();
    try {
        const results = await seed(harness);
        const login = harness.calls.find((call) => call.args[0] === 'login');
        assert.deepEqual(login.args.slice(0, 2), ['login', '--authfile']);
        assert.ok(login.args.includes('--password-stdin'));
        assert.equal(login.input, TOKEN);
        assert.ok(login.args.includes('ghcr.io'));

        const copy = harness.calls.find((call) => call.args[0] === 'copy');
        assert.ok(copy.args.includes('--all'));
        assert.ok(copy.args.includes('--quiet'));
        assert.ok(copy.args.includes('--preserve-digests'));
        assert.ok(copy.args.includes('--src-no-creds'));
        assert.equal(copy.args[copy.args.indexOf('--retry-times') + 1], '2');
        assert.ok(copy.args.includes('--dest-authfile'));
        assert.equal(
            copy.args.at(-2),
            'docker://public.ecr.aws/docker/library/postgres@' + harness.lock.images.postgres.digest,
        );
        assert.equal(copy.args.at(-1), 'docker://ghcr.io/aiarmada/games-ci-postgres:19.0-bookworm');

        const serializedCalls = JSON.stringify(harness.calls.map((call) => call.args));
        assert.equal(serializedCalls.includes(TOKEN), false);
        assert.equal(
            harness.calls.every((call) => call.env?.GITHUB_TOKEN === undefined),
            true,
        );
        assert.equal(harness.logs.join('\n').includes(TOKEN), false);
        assert.equal(JSON.stringify(results).includes(TOKEN), false);
        assert.deepEqual(harness.remainingTempEntries(), []);
    } finally {
        harness.cleanup();
    }
});

await test('no emitted docker reference combines a tag and a digest', async () => {
    const harness = createHarness();
    try {
        await seed(harness);
        const refs = harness.calls.flatMap((call) =>
            call.args.filter((arg) => typeof arg === 'string' && arg.startsWith('docker://')),
        );
        assert.ok(refs.length > 0);
        assert.equal(refs.some(hasTagAndDigest), false);
        assert.ok(refs.some((ref) => ref.includes('@sha256:')));
        assert.ok(refs.includes('docker://ghcr.io/aiarmada/games-ci-postgres:19.0-bookworm'));
        assert.ok(refs.includes('docker://ghcr.io/aiarmada/games-ci-redis:8-alpine'));
    } finally {
        harness.cleanup();
    }
});

await test('temporary auth directory is removed after a copy failure', async () => {
    const harness = createHarness({ copyAlwaysFails: true });
    try {
        await assert.rejects(seed(harness), /copy failed/);
        assert.deepEqual(harness.remainingTempEntries(), []);
    } finally {
        harness.cleanup();
    }
});

await test('existing non-private package is refused before copying', async () => {
    const harness = createHarness({ packageMetadata: async () => ({ visibility: 'public' }) });
    try {
        await assert.rejects(seed(harness), /non-private package/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('existing private package metadata allows copying', async () => {
    const harness = createHarness({ packageMetadata: async () => ({ visibility: 'private' }) });
    try {
        const results = await seed(harness);
        assert.deepEqual(
            results.map((result) => result.status),
            ['copied', 'copied'],
        );
        assert.equal(harness.state.metadataCalls, 4);
    } finally {
        harness.cleanup();
    }
});

await test('package metadata errors other than explicit absence fail closed before copying', async () => {
    const harness = createHarness({
        packageMetadata: async () => {
            throw new Error('HTTP 500');
        },
    });
    try {
        await assert.rejects(seed(harness), /package metadata check failed/);
        assert.equal(
            harness.calls.some((call) => call.args[0] === 'copy'),
            false,
        );
    } finally {
        harness.cleanup();
    }
});

await test('unreadable package metadata after copying is blocked', async () => {
    let sequence = 0;
    const harness = createHarness({
        packageMetadata: async () => (++sequence === 1 ? { visibility: 'private' } : null),
    });
    try {
        await assert.rejects(seed(harness), /package metadata missing/);
        assert.equal(harness.calls.filter((call) => call.args[0] === 'copy').length, 1);
    } finally {
        harness.cleanup();
    }
});

await test('non-private package metadata after copying is blocked', async () => {
    let sequence = 0;
    const harness = createHarness({
        packageMetadata: async () => (++sequence === 1 ? { visibility: 'private' } : { visibility: 'public' }),
    });
    try {
        await assert.rejects(seed(harness), /non-private package/);
        assert.equal(harness.calls.filter((call) => call.args[0] === 'copy').length, 1);
    } finally {
        harness.cleanup();
    }
});

await test('explicit metadata 404 permits first creation only when digest and tag are both absent', async () => {
    const responses = [null, { visibility: 'private' }, null, { visibility: 'private' }];
    let sequence = 0;
    const harness = createHarness({ packageMetadata: async () => responses[sequence++] ?? { visibility: 'private' } });
    try {
        const results = await seed(harness);
        assert.deepEqual(
            results.map((result) => result.status),
            ['copied', 'copied'],
        );
        assert.equal(sequence, 4);
        assert.equal(harness.calls.filter((call) => call.args[0] === 'copy').length, 2);
    } finally {
        harness.cleanup();
    }
});

await test('post-copy destination verification fails closed on mismatched or missing digest and tag', async () => {
    const cases = [
        ['digest other', { postCopyDigest: 'other' }, /digest mismatch/],
        ['digest missing', { postCopyDigest: 'missing' }, /destination verification failed/],
        ['tag other', { postCopyTag: 'other' }, /digest mismatch/],
        ['tag missing', { postCopyTag: 'missing' }, /destination verification failed/],
    ];
    for (const [label, options, pattern] of cases) {
        const harness = createHarness(options);
        try {
            await assert.rejects(seed(harness), pattern, label);
            assert.equal(harness.calls.filter((call) => call.args[0] === 'copy').length, 1, label);
            assert.deepEqual(harness.remainingTempEntries(), [], label);
        } finally {
            harness.cleanup();
        }
    }
});

await test('seed budget exhausted before the first command fails closed without running anything', async () => {
    const harness = createHarness();
    try {
        await assert.rejects(seed(harness, {}, { budgetMs: 1000, now: () => 0 }), /time budget exceeded/);
        assert.equal(harness.calls.length, 0);
        assert.deepEqual(harness.remainingTempEntries(), []);
    } finally {
        harness.cleanup();
    }
});

await test('seed budget exhaustion after startup fails closed and cleans up the temp directory', async () => {
    const harness = createHarness();
    let nowCalls = 0;
    try {
        await assert.rejects(
            seed(harness, {}, { budgetMs: 130000, now: () => (++nowCalls <= 2 ? 0 : 9999999) }),
            /time budget exceeded/,
        );
        assert.equal(harness.calls.length, 1);
        assert.deepEqual(harness.remainingTempEntries(), []);
    } finally {
        harness.cleanup();
    }
});

await test('per-command timeouts are capped by the remaining seed budget', async () => {
    const harness = createHarness();
    try {
        await seed(harness, {}, { budgetMs: 130000 });
        const copy = harness.calls.find((call) => call.args[0] === 'copy');
        assert.ok(copy.timeoutMs > 0 && copy.timeoutMs <= 70000, String(copy.timeoutMs));
        const inspect = harness.calls.find((call) => call.args[0] === 'inspect');
        assert.ok(inspect.timeoutMs > 0 && inspect.timeoutMs <= 70000, String(inspect.timeoutMs));
    } finally {
        harness.cleanup();
    }
});

await test('bounded runner terminates children on timeout and output overflow', async () => {
    const run = createBoundedRunner();

    const okResult = await run(process.execPath, ['-e', "process.stdout.write('ok')"], {
        timeoutMs: 10000,
        maxOutputBytes: 1024,
        env: process.env,
    });
    assert.equal(okResult.code, 0);
    assert.equal(okResult.stdout.toString(), 'ok');

    const timeoutStarted = Date.now();
    const timeoutResult = await run(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], {
        timeoutMs: 100,
        maxOutputBytes: 1024,
        env: process.env,
    });
    assert.equal(timeoutResult.timedOut, true);
    assert.equal(timeoutResult.code, null);
    assert.ok(Date.now() - timeoutStarted < 10000);

    const overflowStarted = Date.now();
    const overflowResult = await run(
        process.execPath,
        ['-e', "process.stdout.write('x'.repeat(100000)); setTimeout(() => {}, 30000)"],
        { timeoutMs: 10000, maxOutputBytes: 4096, env: process.env },
    );
    assert.equal(overflowResult.overflow, true);
    assert.equal(overflowResult.code, null);
    assert.ok(Date.now() - overflowStarted < 10000);
});

await test('login authfile and temp directory modes are restricted during seeding', async () => {
    const harness = createHarness();
    try {
        await seed(harness);
        assert.equal(harness.state.tempDirMode, 0o700);
        assert.equal(harness.state.authfileMode, 0o600);
        assert.deepEqual(harness.remainingTempEntries(), []);
    } finally {
        harness.cleanup();
    }
});

await test('failed login removes the temporary auth directory and runs no further commands', async () => {
    const harness = createHarness({ loginFails: true });
    try {
        await assert.rejects(seed(harness), /ghcr\.io login failed/);
        assert.equal(harness.calls.length, 2);
        assert.equal(harness.calls[1].args[0], 'login');
        assert.ok(harness.state.authfilePath);
        assert.deepEqual(harness.remainingTempEntries(), []);
    } finally {
        harness.cleanup();
    }
});
