import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SERVICE_IMAGE_NAMES = ['postgres', 'redis'];

const EXPECTED_IMAGES = {
    postgres: {
        tagPattern: /^19\.[0-9]+-bookworm$/,
        sources: ['public.ecr.aws/docker/library/postgres', 'docker.io/library/postgres'],
        destination: 'ghcr.io/aiarmada/games-ci-postgres',
    },
    redis: {
        tagPattern: /^8(?:\.[0-9]+)*-alpine$/,
        sources: ['public.ecr.aws/docker/library/redis', 'docker.io/library/redis'],
        destination: 'ghcr.io/aiarmada/games-ci-redis',
    },
};

const ENTRY_FIELDS = ['tag', 'digest', 'sources', 'destination'];
const INDEX_MEDIA_TYPES = new Set([
    'application/vnd.oci.image.index.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
]);
const MANIFEST_MEDIA_TYPES = new Set([
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.v2+json',
]);
const SHA256_DIGEST = /^sha256:[0-9a-f]{64}$/;
const TEMP_PREFIX = 'games-ci-service-mirror-';
export const SEED_BUDGET_MS = 13 * 60 * 1000;
export const SEED_BUDGET_RESERVE_MS = 60 * 1000;

function stringCompare(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}

function exactKeys(value, keys, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(label + ' must be an object');
    }
    const actual = Object.keys(value).sort(stringCompare);
    const expected = [...keys].sort(stringCompare);
    if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
        throw new Error(label + ' must contain exactly: ' + expected.join(', '));
    }
}

export function validateLock(lock) {
    exactKeys(lock, ['images'], 'service image lock');
    exactKeys(lock.images, SERVICE_IMAGE_NAMES, 'service image lock images');
    return SERVICE_IMAGE_NAMES.map((name) => {
        const expected = EXPECTED_IMAGES[name];
        const entry = lock.images[name];
        exactKeys(entry, ENTRY_FIELDS, 'service image ' + name);
        if (typeof entry.tag !== 'string' || !expected.tagPattern.test(entry.tag)) {
            throw new Error('invalid tag for ' + name + ': ' + String(entry.tag));
        }
        if (typeof entry.digest !== 'string' || !SHA256_DIGEST.test(entry.digest)) {
            throw new Error('invalid digest for ' + name);
        }
        if (
            !Array.isArray(entry.sources) ||
            entry.sources.length !== expected.sources.length ||
            entry.sources.some((source, index) => source !== expected.sources[index])
        ) {
            throw new Error('invalid sources for ' + name);
        }
        if (entry.destination !== expected.destination) {
            throw new Error('invalid destination for ' + name + ': ' + String(entry.destination));
        }
        return {
            name,
            tag: entry.tag,
            digest: entry.digest,
            sources: [...expected.sources],
            destination: expected.destination,
        };
    });
}

export function digestRef(repository, digest) {
    return repository + '@' + digest;
}

export function tagRef(repository, tag) {
    return repository + ':' + tag;
}

export function sourceDigestRef(entry, repository) {
    return digestRef(repository, entry.digest);
}

export function destinationDigestRef(entry) {
    return digestRef(entry.destination, entry.digest);
}

export function destinationTagRef(entry) {
    return tagRef(entry.destination, entry.tag);
}

export function sha256Digest(bytes) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? '');
    return 'sha256:' + createHash('sha256').update(buffer).digest('hex');
}

export function parseImageIndex(bytes, expectedDigest) {
    if (typeof expectedDigest !== 'string' || !SHA256_DIGEST.test(expectedDigest)) {
        throw new Error('invalid expected manifest digest');
    }
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? '');
    const digest = sha256Digest(buffer);
    if (digest !== expectedDigest) {
        throw new Error('manifest digest mismatch: expected ' + expectedDigest + ', got ' + digest);
    }
    let parsed;
    try {
        parsed = JSON.parse(buffer.toString('utf8'));
    } catch {
        throw new Error('malformed image index: invalid JSON');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('malformed image index: expected an object');
    }
    if (parsed.schemaVersion !== 2) {
        throw new Error('malformed image index: invalid schemaVersion');
    }
    if (!INDEX_MEDIA_TYPES.has(parsed.mediaType)) {
        throw new Error('malformed image index: unsupported mediaType');
    }
    if (!Array.isArray(parsed.manifests) || parsed.manifests.length === 0) {
        throw new Error('malformed image index: missing manifests');
    }
    const descriptor = parsed.manifests.find(
        (manifest) =>
            manifest &&
            typeof manifest === 'object' &&
            manifest.platform?.os === 'linux' &&
            manifest.platform?.architecture === 'amd64',
    );
    if (!descriptor) {
        throw new Error('malformed image index: missing linux/amd64 manifest');
    }
    if (typeof descriptor.digest !== 'string' || !SHA256_DIGEST.test(descriptor.digest)) {
        throw new Error('malformed image index: invalid linux/amd64 descriptor digest');
    }
    if (!MANIFEST_MEDIA_TYPES.has(descriptor.mediaType)) {
        throw new Error('malformed image index: unsupported linux/amd64 mediaType');
    }
    if (!Number.isSafeInteger(descriptor.size) || descriptor.size <= 0) {
        throw new Error('malformed image index: invalid linux/amd64 descriptor size');
    }
    return { digest, mediaType: parsed.mediaType ?? null, manifests: parsed.manifests, linuxAmd64: descriptor };
}

export function assertSeedGuard(env) {
    if (env?.GITHUB_ACTIONS !== 'true') {
        throw new Error('seed requires GITHUB_ACTIONS=true');
    }
    if (String(env?.GITHUB_REPOSITORY ?? '').toLowerCase() !== 'aiarmada/games') {
        throw new Error('seed requires GITHUB_REPOSITORY=AIArmada/games');
    }
    if (env?.GITHUB_EVENT_NAME !== 'workflow_dispatch') {
        throw new Error('seed requires GITHUB_EVENT_NAME=workflow_dispatch');
    }
    if (env?.GITHUB_REF !== 'refs/heads/main') {
        throw new Error('seed requires GITHUB_REF=refs/heads/main');
    }
}

export function sanitizedChildEnv(env) {
    const sanitized = { ...env };
    delete sanitized.GITHUB_TOKEN;
    delete sanitized.GH_TOKEN;
    return sanitized;
}

function commandText(result) {
    const stdout = Buffer.isBuffer(result?.stdout) ? result.stdout.toString('utf8') : String(result?.stdout ?? '');
    return stdout + '\n' + String(result?.stderr ?? '') + '\n' + String(result?.error ?? '');
}

const AUTH_FAILURE = /denied|unauthorized|forbidden|\b401\b|\b403\b/i;

export function isExplicitManifestMissing(result) {
    if (!result || result.code === 0) return false;
    if (result.timedOut || result.overflow || result.error) return false;
    const text = commandText(result);
    if (AUTH_FAILURE.test(text)) return false;
    if (
        /manifest unknown|manifest_unknown|name unknown|name_unknown|repository name not known|name not known to registry/i.test(
            text,
        )
    )
        return true;
    return /\b404\b/i.test(text) && /manifest|repository|registry|name unknown|docker|fetch|inspect|pull/i.test(text);
}

export function isSourceUnavailable(result) {
    if (!result || result.code === 0) return false;
    if (result.timedOut || result.overflow || result.error) return true;
    if (isExplicitManifestMissing(result)) return true;
    return /toomanyrequests|too many requests|rate.?limit|429|timeout|timed out|connection|network|502|503|504|temporary|econnreset|etimedout|enotfound|eai_again|server misbehaving|tls handshake/i.test(
        commandText(result),
    );
}

function describeResult(result) {
    if (result?.timedOut) return 'timed out';
    if (result?.overflow) return 'output limit exceeded';
    if (result?.error) return 'command could not start';
    return 'exit ' + String(result?.code ?? 'unknown');
}

export function createBoundedRunner() {
    return (command, args, options = {}) =>
        new Promise((resolve) => {
            const timeoutMs = options.timeoutMs ?? 120000;
            const maxOutputBytes = options.maxOutputBytes ?? 1024 * 1024;
            let child;
            try {
                child = spawn(command, args, {
                    env: options.env ?? sanitizedChildEnv(process.env),
                    stdio: ['pipe', 'pipe', 'pipe'],
                });
            } catch {
                resolve({ code: null, stdout: Buffer.alloc(0), stderr: '', error: 'spawn failed' });
                return;
            }
            const stdoutChunks = [];
            const stderrChunks = [];
            let outputBytes = 0;
            let timedOut = false;
            let overflow = false;
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(value);
            };
            const timer = setTimeout(() => {
                timedOut = true;
                child.kill('SIGKILL');
            }, timeoutMs);
            const collect = (chunks) => (chunk) => {
                outputBytes += chunk.length;
                if (outputBytes > maxOutputBytes) {
                    overflow = true;
                    child.kill('SIGKILL');
                    return;
                }
                chunks.push(chunk);
            };
            child.stdout.on('data', collect(stdoutChunks));
            child.stderr.on('data', collect(stderrChunks));
            child.stdin.on('error', () => {});
            child.on('error', () => {
                finish({
                    code: null,
                    stdout: Buffer.concat(stdoutChunks),
                    stderr: Buffer.concat(stderrChunks).toString('utf8'),
                    error: 'spawn failed',
                    timedOut,
                    overflow,
                });
            });
            child.on('close', (code) => {
                finish({
                    code: timedOut || overflow ? null : code,
                    stdout: Buffer.concat(stdoutChunks),
                    stderr: Buffer.concat(stderrChunks).toString('utf8'),
                    timedOut,
                    overflow,
                });
            });
            if (options.input !== undefined) {
                child.stdin.end(options.input);
            } else {
                child.stdin.end();
            }
        });
}

export async function fetchGitHubPackageMetadata({ organization, packageName, token, fetchImpl = fetch }) {
    const response = await fetchImpl(
        'https://api.github.com/orgs/' + organization + '/packages/container/' + encodeURIComponent(packageName),
        {
            headers: {
                Accept: 'application/vnd.github+json',
                Authorization: 'Bearer ' + token,
                'X-GitHub-Api-Version': '2022-11-28',
            },
            signal: AbortSignal.timeout(30000),
        },
    );
    if (response.status === 404) return null;
    if (!response.ok) {
        throw new Error('package metadata unavailable (HTTP ' + response.status + ')');
    }
    const body = await response.json();
    return { visibility: typeof body?.visibility === 'string' ? body.visibility : null };
}

export async function seedMirror({
    lock,
    env = process.env,
    runCommand = createBoundedRunner(),
    packageMetadata,
    log = () => {},
    budgetMs = SEED_BUDGET_MS,
    now = Date.now,
}) {
    const entries = validateLock(lock);
    assertSeedGuard(env);
    const token = env.GITHUB_TOKEN ?? env.GH_TOKEN;
    if (typeof token !== 'string' || token.trim() === '') {
        throw new Error('seed requires a registry token in the environment');
    }
    const actor = env.GITHUB_ACTOR;
    if (typeof actor !== 'string' || actor.trim() === '' || /\s/.test(actor)) {
        throw new Error('seed requires GITHUB_ACTOR');
    }
    const runnerTemp = env.RUNNER_TEMP;
    if (typeof runnerTemp !== 'string' || runnerTemp.trim() === '') {
        throw new Error('seed requires RUNNER_TEMP');
    }
    const childEnv = sanitizedChildEnv(env);
    const deadlineMs = now() + budgetMs;
    const remainingMs = () => deadlineMs - now();
    const assertBudget = () => {
        if (remainingMs() <= SEED_BUDGET_RESERVE_MS) {
            throw new Error('seed time budget exceeded; blocked');
        }
    };
    const run = (args, options = {}) => {
        const remaining = remainingMs();
        if (remaining <= SEED_BUDGET_RESERVE_MS) {
            throw new Error('seed time budget exceeded; blocked');
        }
        const { timeoutMs: requestedTimeoutMs, ...rest } = options;
        const timeoutMs = Math.min(requestedTimeoutMs ?? 120000, remaining - SEED_BUDGET_RESERVE_MS);
        return runCommand('skopeo', args, { env: childEnv, maxOutputBytes: 1024 * 1024, ...rest, timeoutMs });
    };

    const version = await run(['--version'], { timeoutMs: 30000 });
    if (version.code !== 0) {
        throw new Error('skopeo is not available on this runner (' + describeResult(version) + ')');
    }

    const tempDir = mkdtempSync(join(runnerTemp, TEMP_PREFIX));
    try {
        chmodSync(tempDir, 0o700);
        const authfile = join(tempDir, 'auth.json');
        const login = await run(['login', '--authfile', authfile, '--username', actor, '--password-stdin', 'ghcr.io'], {
            input: token,
            timeoutMs: 60000,
        });
        if (login.code !== 0) {
            throw new Error('ghcr.io login failed (' + describeResult(login) + ')');
        }
        if (existsSync(authfile)) {
            chmodSync(authfile, 0o600);
        }

        const inspectRaw = async (ref, authenticated) =>
            run(
                ['inspect', '--raw', ...(authenticated ? ['--authfile', authfile] : ['--no-creds']), 'docker://' + ref],
                { timeoutMs: 120000, maxOutputBytes: 4 * 1024 * 1024 },
            );

        const checkPackageMetadata = async (entry, allowAbsent) => {
            assertBudget();
            const parts = entry.destination.split('/');
            const organization = parts[1];
            const packageName = parts[2];
            let metadata;
            try {
                if (packageMetadata) {
                    metadata = await packageMetadata({ name: entry.name, organization, packageName, token });
                } else {
                    metadata = await fetchGitHubPackageMetadata({ organization, packageName, token });
                }
            } catch {
                throw new Error('package metadata check failed for ' + entry.name + '; blocked');
            }
            if (metadata === null) {
                if (allowAbsent) return;
                throw new Error('package metadata missing for ' + entry.name + '; blocked');
            }
            if (!metadata || typeof metadata.visibility !== 'string') {
                throw new Error('package metadata unreadable for ' + entry.name + '; blocked');
            }
            if (metadata.visibility !== 'private') {
                throw new Error('refusing non-private package ' + entry.destination + ' (' + metadata.visibility + ')');
            }
        };

        const seedEntry = async (entry) => {
            const digestRef = destinationDigestRef(entry);
            const tagRef = destinationTagRef(entry);
            const destinationDigest = await inspectRaw(digestRef, true);
            let needsCopy = false;
            let genuinelyAbsent = false;
            let presentResult = null;
            if (destinationDigest.code === 0) {
                parseImageIndex(destinationDigest.stdout, entry.digest);
                const destinationTag = await inspectRaw(tagRef, true);
                if (destinationTag.code === 0) {
                    let byTag;
                    try {
                        byTag = parseImageIndex(destinationTag.stdout, entry.digest);
                    } catch {
                        throw new Error('destination tag conflict for ' + entry.name + ': ' + tagRef);
                    }
                    presentResult = {
                        name: entry.name,
                        status: 'present',
                        destination: entry.destination,
                        digest: entry.digest,
                        linuxAmd64: byTag.linuxAmd64.digest,
                    };
                } else if (!isExplicitManifestMissing(destinationTag)) {
                    throw new Error(
                        'destination tag inspection failed for ' +
                            entry.name +
                            ' (' +
                            describeResult(destinationTag) +
                            ')',
                    );
                } else {
                    needsCopy = true;
                }
            } else if (isExplicitManifestMissing(destinationDigest)) {
                const destinationTag = await inspectRaw(tagRef, true);
                if (destinationTag.code === 0) {
                    if (sha256Digest(destinationTag.stdout) === entry.digest) {
                        throw new Error(
                            'destination verification inconsistent for ' +
                                entry.name +
                                ': tag matches but digest inspection is missing',
                        );
                    }
                    throw new Error('destination tag conflict for ' + entry.name + ': ' + tagRef);
                }
                if (!isExplicitManifestMissing(destinationTag)) {
                    throw new Error(
                        'destination tag inspection failed for ' +
                            entry.name +
                            ' (' +
                            describeResult(destinationTag) +
                            ')',
                    );
                }
                needsCopy = true;
                genuinelyAbsent = true;
            } else {
                throw new Error(
                    'destination inspection failed for ' + entry.name + ' (' + describeResult(destinationDigest) + ')',
                );
            }
            if (presentResult) {
                await checkPackageMetadata(entry, false);
                return presentResult;
            }
            if (!needsCopy) {
                throw new Error('destination state is unresolved for ' + entry.name);
            }

            await checkPackageMetadata(entry, genuinelyAbsent);
            log('seeding ' + entry.name + ' ' + digestRef);

            let copiedFrom = null;
            let sourceIndex = null;
            for (let index = 0; index < entry.sources.length; index += 1) {
                const repository = entry.sources[index];
                const sourceRef = sourceDigestRef(entry, repository);
                const source = await inspectRaw(sourceRef, false);
                if (source.code !== 0) {
                    if (index === 0 && isSourceUnavailable(source)) continue;
                    throw new Error('source inspection failed for ' + entry.name + ' (' + describeResult(source) + ')');
                }
                const verifiedSource = parseImageIndex(source.stdout, entry.digest);
                const copy = await run(
                    [
                        'copy',
                        '--quiet',
                        '--all',
                        '--preserve-digests',
                        '--retry-times',
                        '2',
                        '--src-no-creds',
                        '--dest-authfile',
                        authfile,
                        'docker://' + sourceRef,
                        'docker://' + tagRef,
                    ],
                    { timeoutMs: 600000 },
                );
                if (copy.code === 0) {
                    copiedFrom = repository;
                    sourceIndex = verifiedSource;
                    break;
                }
                throw new Error('copy failed for ' + entry.name + ' (' + describeResult(copy) + ')');
            }
            if (!copiedFrom || !sourceIndex) {
                throw new Error('no source could seed ' + entry.name + ' at digest ' + entry.digest);
            }

            const verifyRef = async (ref, label) => {
                const inspected = await inspectRaw(ref, true);
                if (inspected.code !== 0) {
                    throw new Error(
                        'destination verification failed for ' +
                            entry.name +
                            ' ' +
                            label +
                            ' (' +
                            describeResult(inspected) +
                            ')',
                    );
                }
                const parsed = parseImageIndex(inspected.stdout, entry.digest);
                if (parsed.linuxAmd64.digest !== sourceIndex.linuxAmd64.digest) {
                    throw new Error('destination linux/amd64 descriptor mismatch for ' + entry.name + ' ' + label);
                }
                return parsed;
            };
            await verifyRef(digestRef, 'by digest');
            const byTag = await verifyRef(tagRef, 'by tag');
            await checkPackageMetadata(entry, false);
            const result = {
                name: entry.name,
                status: 'copied',
                source: copiedFrom,
                destination: entry.destination,
                digest: entry.digest,
                linuxAmd64: byTag.linuxAmd64.digest,
            };
            log('seeded ' + entry.name + ' from ' + copiedFrom + ' to ' + digestRef);
            return result;
        };

        const results = [];
        for (const entry of entries) {
            results.push(await seedEntry(entry));
            log(results[results.length - 1].status + ' ' + entry.name + ' ' + destinationDigestRef(entry));
        }
        return results;
    } finally {
        if (tempDir.startsWith(runnerTemp) && tempDir.split('/').pop().startsWith(TEMP_PREFIX)) {
            rmSync(tempDir, { recursive: true, force: true });
        }
    }
}

function readLock(path) {
    const location = path ? path : new URL('../.github/ci-service-images.json', import.meta.url);
    return JSON.parse(readFileSync(location, 'utf8'));
}

export async function main(argv = process.argv.slice(2), dependencies = {}) {
    if (argv.length !== 1 || (argv[0] !== 'validate' && argv[0] !== 'seed')) {
        throw new Error('Usage: node tools/ci-service-mirror.mjs validate|seed');
    }
    const lock = readLock(dependencies.lockPath);
    const entries = validateLock(lock);
    if (argv[0] === 'validate') {
        for (const entry of entries) {
            console.log('valid ' + entry.name + ' ' + destinationDigestRef(entry));
        }
        return entries;
    }
    const results = await seedMirror({
        lock,
        env: dependencies.env ?? process.env,
        runCommand: dependencies.runCommand ?? createBoundedRunner(),
        packageMetadata: dependencies.packageMetadata,
        log: dependencies.log ?? ((message) => console.log(message)),
    });
    return results;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    try {
        await main();
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
