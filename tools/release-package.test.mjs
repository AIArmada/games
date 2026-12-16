import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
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
        const verified = verifyPackage(stage);
        assert.equal(verified.revision, metadata.revision);
        assert.ok(verified.files.every(({ path }) => !/\.env|hot|extra\.js/.test(path)));
        assert.throws(() => createPackage(root, join(root, 'games'), stage, metadata), /must be new/);
        const asset = join(stage, 'public/build/assets/rules.wasm');
        const bytes = readFileSync(asset);
        writeFileSync(asset, 'tampered');
        assert.throws(() => verifyPackage(stage), /integrity mismatch/);
        writeFileSync(asset, bytes);
        writeFileSync(join(stage, '.env'), 'secret');
        assert.throws(() => verifyPackage(stage), /Unexpected or missing/);
        rmSync(join(stage, '.env'));
        rmSync(asset);
        symlinkSync(join(root, 'public/build/assets/rules.wasm'), asset);
        assert.throws(() => verifyPackage(stage), /Symlink/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
