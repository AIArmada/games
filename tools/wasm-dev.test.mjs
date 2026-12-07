import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { changedCartridge } from './wasm-dev.mjs';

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
