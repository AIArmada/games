import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { selectedCartridges, unitTests } from './ci-cartridge-checks.mjs';

await test('discovers cartridge-owned units without rerunning specialized journeys', () => {
    const root = mkdtempSync(join(tmpdir(), 'cartridge-units-'));
    try {
        mkdirSync(join(root, 'nested'));
        for (const name of [
            'wasm.test.mjs',
            'rules.test.mjs',
            'party.test.mjs',
            'offline.test.mjs',
            'motion.test.mjs',
            'nested/extra.test.mjs',
            'asset.svg',
        ]) {
            writeFileSync(join(root, name), '');
        }
        assert.deepEqual(unitTests(root), [
            join(root, 'motion.test.mjs'),
            join(root, 'nested/extra.test.mjs'),
            join(root, 'rules.test.mjs'),
        ]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

await test('selection rejects unknown, duplicate and non-array input', () => {
    const catalog = [{ manifest: { id: 'one' } }, { manifest: { id: 'two' } }];
    assert.deepEqual(selectedCartridges(['two'], catalog), [catalog[1]]);
    assert.throws(() => selectedCartridges(['one', 'one'], catalog), /Duplicate/);
    assert.throws(() => selectedCartridges(['--help'], catalog), /Unknown/);
    assert.throws(() => selectedCartridges('one', catalog));
});
