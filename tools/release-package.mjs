import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    chmodSync,
    copyFileSync,
    createReadStream,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';
import { offlineWorker } from './offline-worker.mjs';
import { releaseAssetFiles, releaseOrigin, verifyBuiltWasm, verifyFixtureIsolation } from './release-preflight.mjs';

const manifestName = 'release.json';
const binaryName = process.platform === 'win32' ? 'games.exe' : 'games';
const fixedFiles = [
    'public/favicon.svg',
    'resources/views/app.html',
    'public/build/manifest.json',
    'public/offline/sw.js',
];

function comparePaths(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}

function digest(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

function safePath(path) {
    return (
        typeof path === 'string' &&
        /^[A-Za-z0-9_./-]+$/.test(path) &&
        path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !part.startsWith('.'))
    );
}

function checkedFile(root, path) {
    assert.ok(safePath(path), 'Invalid release file: ' + path);
    let current = root;
    for (const part of path.split('/')) {
        current = join(current, part);
        assert.ok(!lstatSync(current).isSymbolicLink(), 'Symlink in release payload: ' + path);
    }
    assert.ok(lstatSync(current).isFile(), 'Not a regular release file: ' + path);
    return current;
}

function inventory(root, directory = root) {
    return readdirSync(directory, { withFileTypes: true })
        .flatMap((entry) => {
            const path = join(directory, entry.name);
            assert.ok(!entry.isSymbolicLink(), 'Symlink in release: ' + path);
            if (entry.isDirectory()) return inventory(root, path);
            assert.ok(entry.isFile(), 'Unexpected release entry: ' + path);
            return [relative(root, path).split(sep).join('/')];
        })
        .sort(comparePaths);
}

export function offlineFiles(root) {
    const worker = readFileSync(checkedFile(root, 'public/offline/sw.js'), 'utf8');
    const match = worker.match(/^const assets = new Map\(([^\n]+)\);\n/);
    assert.ok(match, 'Missing offline worker integrity manifest');
    const entries = JSON.parse(match[1]);
    assert.ok(Array.isArray(entries) && entries.length > 0);
    const paths = new Set();
    for (const [url, asset] of entries) {
        assert.ok(typeof url === 'string' && url.startsWith('/offline/'));
        const path = 'public' + url;
        assert.ok(
            /^public\/offline\/(?:index\.html|notices\.txt|icon\.svg|manifest\.webmanifest|assets\/[A-Za-z0-9_./-]+)$/.test(
                path,
            ),
            'Unexpected offline path: ' + path,
        );
        assert.ok(!paths.has(path), 'Duplicate offline path: ' + path);
        const bytes = readFileSync(checkedFile(root, path));
        assert.equal(bytes.length, asset.bytes);
        assert.ok(
            Array.isArray(asset.games) &&
                asset.games.every((id) => typeof id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)),
        );
        assert.ok(path.startsWith('public/offline/assets/') || !asset.games.length);
        assert.equal(digest(bytes), asset.digest, 'Offline asset integrity mismatch: ' + path);
        paths.add(path);
    }
    for (const name of ['index.html', 'notices.txt', 'icon.svg', 'manifest.webmanifest']) {
        assert.ok(paths.has('public/offline/' + name), 'Missing offline entry: ' + name);
    }
    const revision = digest(offlineWorker(entries, 'revision'));
    assert.equal(worker, offlineWorker(entries, revision), 'Unexpected offline worker source');
    return [...paths].sort(comparePaths);
}

export function runtimeFiles(root) {
    const manifest = JSON.parse(readFileSync(checkedFile(root, 'public/build/manifest.json'), 'utf8'));
    const files = [...releaseAssetFiles(manifest)].map((path) => 'public/build/' + path);
    return [...fixedFiles, ...files, ...offlineFiles(root)].sort(comparePaths);
}

function command(name, args) {
    return execFileSync(name, args, { encoding: 'utf8' }).trim();
}

function validateExpectedProvenance(expected) {
    assert.ok(
        expected && typeof expected === 'object' && !Array.isArray(expected),
        'Invalid expected release provenance',
    );
    assert.ok(
        typeof expected.revision === 'string' && /^[a-f0-9]{40}$/.test(expected.revision),
        'Invalid expected release revision',
    );
    assert.ok(
        typeof expected.cargoLock === 'string' && /^[a-f0-9]{64}$/.test(expected.cargoLock),
        'Invalid expected Cargo.lock hash',
    );
    assert.ok(
        typeof expected.npmLock === 'string' && /^[a-f0-9]{64}$/.test(expected.npmLock),
        'Invalid expected package-lock.json hash',
    );
    assert.ok(
        typeof expected.compiler === 'string' && expected.compiler.length > 0,
        'Invalid expected compiler',
    );
    assert.ok(
        typeof expected.node === 'string' && /^v\d+\.\d+\.\d+(?:[-+].+)?$/.test(expected.node),
        'Invalid expected Node version',
    );
}

function trustedCheckoutMetadata(expectedRevision) {
    assert.ok(
        typeof expectedRevision === 'string' && /^[a-f0-9]{40}$/.test(expectedRevision),
        'Invalid expected release revision',
    );
    assert.equal(
        command('git', ['rev-parse', 'HEAD']),
        expectedRevision,
        'Trusted checkout revision mismatch',
    );
    const cargoLock = digest(execFileSync('git', ['show', 'HEAD:Cargo.lock'], { maxBuffer: 64 * 1024 * 1024 }));
    assert.equal(
        digest(readFileSync('Cargo.lock')),
        cargoLock,
        'Working Cargo.lock differs from trusted checkout',
    );
    const npmLock = digest(
        execFileSync('git', ['show', 'HEAD:package-lock.json'], { maxBuffer: 64 * 1024 * 1024 }),
    );
    assert.equal(
        digest(readFileSync('package-lock.json')),
        npmLock,
        'Working package-lock.json differs from trusted checkout',
    );
    return {
        revision: expectedRevision,
        cargoLock,
        npmLock,
        compiler: command('rustc', ['-vV']),
        node: process.version,
    };
}

async function streamDigest(path) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) {
        hash.update(chunk);
    }
    return hash.digest('hex');
}

export function createPackage(root, binary, destination, metadata) {
    root = resolve(root);
    destination = resolve(destination);
    assert.ok(!existsSync(destination), 'Release destination must be new');
    const inside = relative(root, destination);
    assert.ok(inside !== '' && !isAbsolute(inside) && inside.split(sep)[0] === 'release-artifacts');
    let parent = root;
    for (const part of inside.split(sep).slice(0, -1)) {
        parent = join(parent, part);
        if (existsSync(parent)) assert.ok(!lstatSync(parent).isSymbolicLink(), 'Symlink in release destination');
    }
    assert.ok(lstatSync(binary).isFile() && !lstatSync(binary).isSymbolicLink(), 'Expected a native executable file');
    const manifest = JSON.parse(readFileSync(checkedFile(root, 'public/build/manifest.json'), 'utf8'));
    verifyFixtureIsolation([], manifest);
    const sources = runtimeFiles(root);
    const expected = [...sources, binaryName].sort(comparePaths);
    mkdirSync(destination, { recursive: true });
    try {
        for (const path of sources) {
            const output = join(destination, path);
            mkdirSync(dirname(output), { recursive: true });
            copyFileSync(checkedFile(root, path), output);
            chmodSync(output, 0o644);
        }
        copyFileSync(binary, join(destination, binaryName));
        chmodSync(join(destination, binaryName), 0o755);
        mkdirSync(join(destination, 'storage/app'), { recursive: true });
        mkdirSync(join(destination, 'storage/logs'), { recursive: true });
        const files = expected.map((path) => ({ path, sha256: digest(readFileSync(checkedFile(destination, path))) }));
        writeFileSync(join(destination, manifestName), JSON.stringify({ ...metadata, files }, null, 2) + '\n');
        verifyPackage(destination, metadata);
    } catch (error) {
        rmSync(destination, { recursive: true, force: true });
        throw error;
    }
}

export function verifyPackage(root, expected) {
    assert.ok(lstatSync(root).isDirectory() && !lstatSync(root).isSymbolicLink());
    validateExpectedProvenance(expected);
    const metadata = JSON.parse(readFileSync(checkedFile(root, manifestName), 'utf8'));
    assert.ok(
        metadata && typeof metadata === 'object' && !Array.isArray(metadata) && Array.isArray(metadata.files),
        'Invalid release manifest',
    );
    assert.equal(metadata.revision, expected.revision, 'Release revision mismatch');
    assert.equal(metadata.cargoLock, expected.cargoLock, 'Release Cargo.lock mismatch');
    assert.equal(metadata.npmLock, expected.npmLock, 'Release package-lock.json mismatch');
    assert.equal(metadata.compiler, expected.compiler, 'Release compiler mismatch');
    assert.equal(metadata.node, expected.node, 'Release Node version mismatch');
    assert.equal(metadata.platform, process.platform);
    assert.equal(metadata.arch, process.arch);
    const payload = [...runtimeFiles(root), binaryName].sort(comparePaths);
    assert.deepEqual(
        metadata.files.map(({ path }) => path),
        payload,
    );
    assert.deepEqual(
        inventory(root),
        [...payload, manifestName].sort(comparePaths),
        'Unexpected or missing release payload',
    );
    for (const { path, sha256 } of metadata.files) {
        assert.equal(digest(readFileSync(checkedFile(root, path))), sha256, 'Release integrity mismatch: ' + path);
    }
    for (const path of ['storage/app', 'storage/logs']) {
        assert.ok(lstatSync(join(root, path)).isDirectory());
        assert.equal(readdirSync(join(root, path)).length, 0, 'Runtime storage must be empty in release artifact');
    }
    return metadata;
}

export async function createReleaseEvidence(stage, archive, preflightJson, expected) {
    stage = resolve(stage);
    archive = resolve(archive);
    const verified = verifyPackage(stage, expected);
    const archiveName = basename(archive);
    assert.ok(archiveName.endsWith('.tar.gz'), 'Release archive must be named *.tar.gz');
    const archiveInfo = lstatSync(archive);
    assert.ok(archiveInfo.isFile() && !archiveInfo.isSymbolicLink(), 'Release archive must be a regular file');
    const archiveSha256 = await streamDigest(archive);
    const checksumPath = archive + '.sha256';
    const checksumInfo = lstatSync(checksumPath);
    assert.ok(checksumInfo.isFile() && !checksumInfo.isSymbolicLink(), 'Release checksum must be a regular file');
    const checksumText = readFileSync(checksumPath, 'utf8');
    const checksum = checksumText.endsWith('\n') ? checksumText.slice(0, -1) : checksumText;
    assert.equal(checksum, archiveSha256 + '  ' + archiveName, 'Release archive checksum mismatch');
    const report = JSON.parse(readFileSync(resolve(preflightJson), 'utf8'));
    assert.ok(
        report && typeof report === 'object' && !Array.isArray(report),
        'Preflight report must be a JSON object',
    );
    assert.equal(report.local, true, 'Release evidence requires a local preflight report');
    assert.equal(report.integration, false, 'Release evidence requires a non-fixture preflight report');
    assert.equal(report.withoutRooms, false, 'Release evidence requires a preflight report with rooms');
    releaseOrigin(report.origin, true);
    assert.ok(
        Array.isArray(report.routes) && report.routes.length > 0,
        'Preflight report requires nonempty routes',
    );
    assert.ok(
        Array.isArray(report.inertia) && report.inertia.length > 0,
        'Preflight report requires nonempty inertia entries',
    );
    assert.ok(
        Array.isArray(report.assets) && report.assets.length > 0,
        'Preflight report requires nonempty assets',
    );
    for (const route of report.routes) {
        assert.ok(
            route &&
                typeof route === 'object' &&
                !Array.isArray(route) &&
                typeof route.path === 'string' &&
                route.path.startsWith('/') &&
                Number.isInteger(route.status),
            'Malformed preflight route entry',
        );
    }
    assert.ok(
        report.routes.some((route) => route.path === '/up' && route.status === 200),
        'Preflight report missing successful /up check',
    );
    for (const entry of report.inertia) {
        assert.ok(
            entry &&
                typeof entry === 'object' &&
                !Array.isArray(entry) &&
                typeof entry.path === 'string' &&
                entry.path.startsWith('/'),
            'Malformed preflight inertia entry',
        );
        if (entry.status === 200) {
            assert.ok(
                typeof entry.component === 'string' && entry.component.length > 0 && entry.staleVersion === undefined,
                'Malformed preflight inertia entry',
            );
        } else {
            assert.ok(
                entry.status === 409 &&
                    entry.path === '/' &&
                    entry.staleVersion === true &&
                    entry.component === undefined,
                'Malformed preflight inertia entry',
            );
        }
    }
    const manifest = JSON.parse(readFileSync(checkedFile(stage, 'public/build/manifest.json'), 'utf8'));
    const expectedAssets = [...releaseAssetFiles(manifest)].sort(comparePaths);
    const seen = new Set();
    for (const asset of report.assets) {
        assert.ok(
            asset &&
                typeof asset === 'object' &&
                !Array.isArray(asset) &&
                typeof asset.file === 'string' &&
                /^assets\/[A-Za-z0-9_./-]+$/.test(asset.file) &&
                !asset.file.split('/').includes('..') &&
                typeof asset.sha256 === 'string' &&
                /^[a-f0-9]{64}$/.test(asset.sha256) &&
                Number.isInteger(asset.bytes) &&
                asset.bytes >= 0,
            'Malformed preflight asset entry',
        );
        assert.ok(!seen.has(asset.file), 'Duplicate preflight asset: ' + asset.file);
        seen.add(asset.file);
    }
    assert.deepEqual(
        [...seen].sort(comparePaths),
        expectedAssets,
        'Preflight assets do not match release assets',
    );
    const hashes = new Map(verified.files.map(({ path, sha256 }) => [path, sha256]));
    for (const asset of report.assets) {
        assert.equal(
            asset.sha256,
            hashes.get('public/build/' + asset.file),
            'Preflight asset hash mismatch: ' + asset.file,
        );
        assert.equal(
            asset.bytes,
            lstatSync(checkedFile(stage, 'public/build/' + asset.file)).size,
            'Preflight asset size mismatch: ' + asset.file,
        );
    }
    const evidence = {
        revision: verified.revision,
        archive: archiveName,
        archiveSha256,
        preflight: report,
    };
    writeFileSync(
        join(dirname(archive), archiveName.slice(0, -'.tar.gz'.length) + '.preflight.json'),
        JSON.stringify(evidence, null, 2) + '\n',
        { flag: 'wx' },
    );
    return evidence;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [action, source, target, third, fourth] = process.argv.slice(2);
    if (action === 'build' && source && target && process.argv.length === 5) {
        const root = process.cwd();
        assert.equal(
            command('git', ['status', '--porcelain', '--untracked-files=all']),
            '',
            'Release requires a clean checkout',
        );
        const games = cartridges().map(({ manifest }) => manifest);
        const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
        verifyFixtureIsolation(games, manifest);
        verifyBuiltWasm(
            games,
            manifest,
            (path) => readFileSync(path),
            (path) => readFileSync(join('public/build', path)),
        );
        createPackage(root, source, target, {
            ...trustedCheckoutMetadata(command('git', ['rev-parse', 'HEAD'])),
            platform: process.platform,
            arch: process.arch,
        });
        console.log('Created verified release package: ' + target);
    } else if (action === 'verify' && source && target && process.argv.length === 5) {
        const metadata = verifyPackage(resolve(source), trustedCheckoutMetadata(target));
        console.log('Verified release ' + metadata.revision + ': ' + metadata.files.length + ' payload files');
    } else if (action === 'evidence' && source && target && third && fourth && process.argv.length === 7) {
        const evidence = await createReleaseEvidence(
            resolve(source),
            resolve(target),
            resolve(third),
            trustedCheckoutMetadata(fourth),
        );
        console.log('Created release evidence for ' + evidence.archive + ': ' + evidence.revision);
    } else {
        throw new Error(
            'Usage: release:package -- build <binary> <new release-artifacts/directory> | verify <directory> <expected-revision> | evidence <stage> <archive> <preflight-json> <expected-revision>',
        );
    }
}
