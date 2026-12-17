import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    chmodSync,
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';
import { offlineWorker } from './offline-worker.mjs';
import { releaseAssetFiles, verifyBuiltWasm, verifyFixtureIsolation } from './release-preflight.mjs';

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
        verifyPackage(destination, metadata.revision);
    } catch (error) {
        rmSync(destination, { recursive: true, force: true });
        throw error;
    }
}

export function verifyPackage(root, expectedRevision) {
    assert.ok(lstatSync(root).isDirectory() && !lstatSync(root).isSymbolicLink());
    const metadata = JSON.parse(readFileSync(checkedFile(root, manifestName), 'utf8'));
    assert.match(metadata.revision, /^[a-f0-9]{40}$/);
    assert.ok(
        typeof expectedRevision === 'string' && /^[a-f0-9]{40}$/.test(expectedRevision),
        'Invalid expected release revision',
    );
    assert.equal(metadata.revision, expectedRevision, 'Release revision mismatch');
    assert.equal(metadata.platform, process.platform);
    assert.equal(metadata.arch, process.arch);
    assert.match(metadata.cargoLock, /^[a-f0-9]{64}$/);
    assert.match(metadata.npmLock, /^[a-f0-9]{64}$/);
    assert.ok(typeof metadata.compiler === 'string' && metadata.compiler.length > 0);
    const expected = [...runtimeFiles(root), binaryName].sort(comparePaths);
    assert.deepEqual(
        metadata.files.map(({ path }) => path),
        expected,
    );
    assert.deepEqual(
        inventory(root),
        [...expected, manifestName].sort(comparePaths),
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [action, source, destination, expectedRevision] = process.argv.slice(2);
    if (action === 'build' && source && destination && process.argv.length === 5) {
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
        createPackage(root, source, destination, {
            revision: command('git', ['rev-parse', 'HEAD']),
            platform: process.platform,
            arch: process.arch,
            compiler: command('rustc', ['-vV']),
            node: process.version,
            cargoLock: digest(readFileSync('Cargo.lock')),
            npmLock: digest(readFileSync('package-lock.json')),
        });
        console.log('Created verified release package: ' + destination);
    } else if (action === 'verify' && source && expectedRevision && process.argv.length === 5) {
        const metadata = verifyPackage(resolve(source), expectedRevision);
        console.log('Verified release ' + metadata.revision + ': ' + metadata.files.length + ' payload files');
    } else {
        throw new Error(
            'Usage: release:package -- build <binary> <new release-artifacts/directory> | verify <directory> <expected-revision>',
        );
    }
}
