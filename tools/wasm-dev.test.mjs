import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { changedCartridge, wasmDev } from './wasm-dev.mjs';
import { buildWasm } from './wasm-dependencies.mjs';

await test('development rebuilds are scoped to the owning cartridge and ignore generated output', () => {
    const root = resolve('project');
    for (const file of ['rules.rs', 'wasm.rs', 'data.json', 'assets/pulse.txt', 'game.json', 'Game.tsx']) {
        assert.equal(changedCartridge(root, join(root, 'games', 'fast-tap', file)), 'fast-tap');
    }
    for (const file of ['rules.wasm', '.wasm-cache.json', '.wasm-build-test/rules.d']) {
        assert.equal(changedCartridge(root, join(root, 'games', 'fast-tap', file)), null);
    }
    assert.equal(changedCartridge(root, join(root, 'src', 'app.rs')), null);
    assert.equal(changedCartridge(root, join(root, 'games', 'invalid slug', 'wasm.rs')), null);
});

await test(
    'real Vite watcher rebuilds only the changed WASM and preserves UI-only artifacts',
    { timeout: 30000 },
    async () => {
        const root = mkdtempSync(join(tmpdir(), 'vite-cartridge-watch-'));
        const games = join(root, 'games');
        mkdirSync(games);
        const first = join(games, 'fast-tap');
        const second = join(games, 'memory-match');
        cpSync('games/fast-tap', first, { recursive: true });
        cpSync('games/memory-match', second, { recursive: true });
        let server;
        try {
            buildWasm(first);
            buildWasm(second);
            const source = join(first, 'wasm.rs');
            const output = join(first, 'rules.wasm');
            const stamp = join(first, '.wasm-cache.json');
            const other = readFileSync(join(second, '.wasm-cache.json'));
            const original = readFileSync(output);
            const previous = readFileSync(stamp);
            server = await createServer({
                root,
                configFile: false,
                plugins: [wasmDev()],
                server: { middlewareMode: true, watch: { ignored: ['**/.wasm-build-*/**', '**/.wasm-cache.json'] } },
            });
            await delay(500);
            writeFileSync(join(first, 'Game.tsx'), readFileSync(join(first, 'Game.tsx'), 'utf8') + '\n');
            await delay(600);
            assert.deepEqual(readFileSync(stamp), previous);
            writeFileSync(
                source,
                readFileSync(source, 'utf8') + '\n#[unsafe(no_mangle)] pub extern "C" fn dev_probe() -> u32 { 42 }\n',
            );
            const deadline = Date.now() + 10000;
            while (readFileSync(output).equals(original) && Date.now() < deadline) await delay(100);
            assert.notDeepEqual(readFileSync(output), original);
            const instance = await WebAssembly.instantiate(readFileSync(output));
            assert.equal(instance.instance.exports.dev_probe(), 42);
            assert.deepEqual(readFileSync(join(second, '.wasm-cache.json')), other);
        } finally {
            if (server) await server.close();
            rmSync(root, { recursive: true, force: true });
        }
    },
);
