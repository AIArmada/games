import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { offlineWorker } from './offline-worker.mjs';
import { createPackage, verifyPackage } from './release-package.mjs';

function digest(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

await test('release package has only verified runtime files and rejects tampering', () => {
    const root = mkdtempSync(join(tmpdir(), 'release-package-'));
    const stage = join(root, 'release-artifacts/stage');
    const write = (path, content) => {
        const file = join(root, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
    };
    try {
        write('games', 'native executable fixture');
        write('.env', 'secret');
        write('public/hot', 'development');
        write('public/favicon.svg', 'icon');
        write('resources/views/app.html', 'root view');
        write('public/build/assets/rules.wasm', 'wasm fixture');
        write('public/build/assets/extra.js', 'not in manifest');
        write('public/build/manifest.json', JSON.stringify({ rules: { file: 'assets/rules.wasm' } }));
        const entries = ['index.html', 'notices.txt', 'icon.svg', 'manifest.webmanifest'].map((path) => {
            write('public/offline/' + path, path);
            return ['/offline/' + path, { digest: digest(path), bytes: Buffer.byteLength(path), games: [] }];
        });
        write('public/offline/sw.js', offlineWorker(entries, digest(offlineWorker(entries, 'revision'))));
        const metadata = {
            revision: 'a'.repeat(40),
            platform: process.platform,
            arch: process.arch,
            compiler: 'fixture',
            cargoLock: 'b'.repeat(64),
            npmLock: 'c'.repeat(64),
        };
        createPackage(root, join(root, 'games'), stage, metadata);
        const verified = verifyPackage(stage, metadata.revision);
        assert.equal(verified.revision, metadata.revision);
        assert.ok(verified.files.every(({ path }) => !/\.env|hot|extra\.js/.test(path)));
        assert.throws(() => createPackage(root, join(root, 'games'), stage, metadata), /must be new/);
        assert.throws(() => verifyPackage(stage, 'd'.repeat(40)), /Release revision mismatch/);
        assert.throws(() => verifyPackage(stage), /Invalid expected release revision/);
        assert.throws(() => verifyPackage(stage, 'A'.repeat(40)), /Invalid expected release revision/);
        assert.throws(() => verifyPackage(stage, 'a'.repeat(39)), /Invalid expected release revision/);
        assert.throws(() => verifyPackage(stage, 'not-a-revision'), /Invalid expected release revision/);
        const script = fileURLToPath(new URL('./release-package.mjs', import.meta.url));
        const runCli = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
        const cliVerified = runCli('verify', stage, metadata.revision);
        assert.equal(cliVerified.status, 0, cliVerified.stderr);
        assert.match(cliVerified.stdout, /Verified release a{40}/);
        const cliMissing = runCli('verify', stage);
        assert.notEqual(cliMissing.status, 0);
        assert.match(cliMissing.stderr, /Usage: release:package/);
        const cliExtra = runCli('verify', stage, metadata.revision, 'extra');
        assert.notEqual(cliExtra.status, 0);
        assert.match(cliExtra.stderr, /Usage: release:package/);
        const manifestPath = join(stage, 'release.json');
        const manifestText = readFileSync(manifestPath, 'utf8');
        writeFileSync(manifestPath, manifestText.replace(metadata.revision, 'd'.repeat(40)));
        assert.throws(() => verifyPackage(stage, metadata.revision), /Release revision mismatch/);
        writeFileSync(manifestPath, manifestText);
        assert.equal(verifyPackage(stage, metadata.revision).revision, metadata.revision);
        const asset = join(stage, 'public/build/assets/rules.wasm');
        const bytes = readFileSync(asset);
        writeFileSync(asset, 'tampered');
        assert.throws(() => verifyPackage(stage, metadata.revision), /integrity mismatch/);
        writeFileSync(asset, bytes);
        writeFileSync(join(stage, '.env'), 'secret');
        assert.throws(() => verifyPackage(stage, metadata.revision), /Unexpected or missing/);
        rmSync(join(stage, '.env'));
        rmSync(asset);
        symlinkSync(join(root, 'public/build/assets/rules.wasm'), asset);
        assert.throws(() => verifyPackage(stage, metadata.revision), /Symlink/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
