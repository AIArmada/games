import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { verifyHostBundle } from './lan-bundle.mjs';

await test('bundle inventory rejects changed, unlisted, missing and unsafe files', () => {
    const root = mkdtempSync(join(tmpdir(), 'lan-bundle-'));
    try {
        const binary = process.platform === 'win32' ? 'games.exe' : 'games';
        const contents = {
            [binary]: 'binary',
            '.env.example': 'APP_KEY=',
            'public/favicon.svg': '<svg/>',
            'resources/views/app.html': '<html/>',
            'tools/lan-run.mjs': 'supervisor',
            'tools/lan-network.mjs': 'network validation',
            'public/build/manifest.json': JSON.stringify({ wasm: { file: 'assets/game.wasm' } }),
            'public/build/assets/game.wasm': 'wasm',
        };
        const files = {};
        for (const [path, text] of Object.entries(contents)) {
            const target = join(root, path);
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, text);
            files[path] = createHash('sha256').update(text).digest('hex');
        }
        for (const directory of ['storage/app', 'storage/logs']) mkdirSync(join(root, directory), { recursive: true });
        const inventory = { platform: process.platform, arch: process.arch, files };
        const index = join(root, 'bundle.json');
        writeFileSync(index, JSON.stringify(inventory));
        assert.deepEqual(verifyHostBundle(root), inventory);
        const asset = join(root, 'public/build/assets/game.wasm');
        writeFileSync(asset, 'changed');
        assert.throws(() => verifyHostBundle(root), /content mismatch/);
        writeFileSync(asset, contents['public/build/assets/game.wasm']);
        const secret = join(root, '.env');
        writeFileSync(secret, 'APP_KEY=do-not-ship');
        assert.throws(() => verifyHostBundle(root), /Unexpected or missing bundle file/);
        rmSync(secret);
        rmSync(asset);
        assert.throws(() => verifyHostBundle(root));
        if (process.platform !== 'win32') {
            symlinkSync(join(root, binary), asset);
            assert.throws(() => verifyHostBundle(root));
            rmSync(asset);
        }
        writeFileSync(asset, contents['public/build/assets/game.wasm']);
        writeFileSync(index, JSON.stringify({ ...inventory, arch: 'wrong' }));
        assert.throws(() => verifyHostBundle(root), /architecture mismatch/);
        writeFileSync(index, JSON.stringify(inventory));
        assert.equal(readFileSync(asset, 'utf8'), 'wasm');
        assert.deepEqual(verifyHostBundle(root), inventory);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
