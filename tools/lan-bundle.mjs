import assert from 'node:assert/strict';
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
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';
import { releaseAssetFiles, verifyBuiltWasm, verifyFixtureIsolation } from './release-preflight.mjs';

const executable = process.platform === 'win32' ? 'games.exe' : 'games';
const fixed = [
    '.env.example',
    'public/favicon.svg',
    'resources/views/app.html',
    'public/build/manifest.json',
    'tools/lan-run.mjs',
    'tools/lan-network.mjs',
];

function digest(file) {
    return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function regular(root, path) {
    let current = root;
    for (const part of path.split('/')) {
        current = join(current, part);
        assert.ok(!lstatSync(current).isSymbolicLink(), 'Symlink in bundle input: ' + path);
    }
    assert.ok(lstatSync(current).isFile(), 'Not a regular file: ' + path);
    return current;
}

function filesUnder(root, prefix = '') {
    return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
        const path = prefix + entry.name;
        if (entry.isDirectory()) return filesUnder(root, path + '/');
        assert.ok(entry.isFile(), 'Unexpected bundle entry: ' + path);
        return [path];
    });
}

function payload(manifest) {
    return [executable, ...fixed, ...releaseAssetFiles(manifest).map((file) => 'public/build/' + file)].sort();
}

export function verifyHostBundle(root) {
    const manifest = JSON.parse(readFileSync(regular(root, 'public/build/manifest.json'), 'utf8'));
    verifyFixtureIsolation([], manifest);
    const inventory = JSON.parse(readFileSync(regular(root, 'bundle.json'), 'utf8'));
    assert.deepEqual(Object.keys(inventory).sort(), ['arch', 'files', 'platform']);
    assert.equal(inventory.platform, process.platform, 'Bundle platform mismatch');
    assert.equal(inventory.arch, process.arch, 'Bundle architecture mismatch');
    const expected = payload(manifest);
    assert.deepEqual(Object.keys(inventory.files).sort(), expected, 'Invalid bundle inventory');
    assert.deepEqual(filesUnder(root).sort(), [...expected, 'bundle.json'].sort(), 'Unexpected or missing bundle file');
    for (const path of expected) {
        assert.equal(digest(regular(root, path)), inventory.files[path], 'Bundle content mismatch: ' + path);
    }
    for (const directory of ['storage/app', 'storage/logs']) {
        assert.ok(lstatSync(join(root, directory)).isDirectory(), 'Missing runtime storage directory');
    }
    return inventory;
}

export function buildHostBundle(binary, destination) {
    const root = resolve('.');
    const output = resolve(destination);
    assert.ok(!existsSync(output), 'Bundle output already exists');
    assert.ok(!existsSync(join(root, 'public/hot')), 'Remove the Vite hot marker before packaging');
    const games = cartridges().map(({ manifest }) => manifest);
    const manifest = JSON.parse(readFileSync(regular(root, 'public/build/manifest.json'), 'utf8'));
    verifyFixtureIsolation(games, manifest);
    verifyBuiltWasm(
        games,
        manifest,
        (source) => readFileSync(regular(root, source)),
        (file) => readFileSync(regular(root, 'public/build/' + file)),
    );
    assert.ok(lstatSync(binary).isFile(), 'Expected a regular native executable');
    mkdirSync(output);
    try {
        const files = {};
        for (const path of payload(manifest)) {
            const source = path === executable ? binary : regular(root, path);
            const target = join(output, path);
            mkdirSync(dirname(target), { recursive: true });
            copyFileSync(source, target);
            if (path === executable && process.platform !== 'win32') chmodSync(target, 0o755);
            files[path] = digest(target);
        }
        for (const directory of ['storage/app', 'storage/logs']) {
            mkdirSync(join(output, directory), { recursive: true });
        }
        writeFileSync(
            join(output, 'bundle.json'),
            JSON.stringify({ platform: process.platform, arch: process.arch, files }, null, 2) + '\n',
        );
        return verifyHostBundle(output);
    } catch (error) {
        rmSync(output, { recursive: true, force: true });
        throw error;
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [command, first, second, ...extra] = process.argv.slice(2);
    assert.ok(
        !extra.length && first && ((command === 'build' && second) || (command === 'verify' && !second)),
        'Usage: node tools/lan-bundle.mjs build <native-binary> <new-directory> | verify <directory>',
    );
    const inventory = command === 'build' ? buildHostBundle(first, second) : verifyHostBundle(first);
    console.log('Verified LAN host bundle: ' + Object.keys(inventory.files).length + ' files');
}
