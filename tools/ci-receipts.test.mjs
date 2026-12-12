import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyJobResults, verifyReceipts } from './ci-receipts.mjs';

const head = 'a'.repeat(40);
const expected = ['cartridge-sudoku', 'portable-sudoku'];
const complete = expected.map((job) => ({ filename: job + '.json', receipt: { job, head } }));

await test('receipt reconciliation rejects absent, duplicate, extra and stale work', () => {
    assert.doesNotThrow(() => verifyReceipts(expected, complete, head));
    assert.throws(() => verifyReceipts(expected, complete.slice(1), head), /Missing/);
    assert.throws(() => verifyReceipts(expected, [complete[0], complete[0]], head), /duplicate/);
    assert.throws(() => verifyReceipts(expected, [...complete, complete[0]], head), /unexpected/);
    assert.throws(() => verifyReceipts(expected, complete, 'b'.repeat(40)), /revision mismatch/);
    assert.doesNotThrow(() => verifyReceipts([], [], head));
});

await test('expected matrices cannot succeed through skips, failures or cancellation', () => {
    const needs = {
        impact: { result: 'success' },
        rust_native: { result: 'skipped' },
        rust_browser: { result: 'skipped' },
        rust_portable: { result: 'success' },
        rust_feature: { result: 'skipped' },
        rust_cartridge: { result: 'success' },
        rust_scoped_browser: { result: 'skipped' },
    };
    assert.doesNotThrow(() => verifyJobResults(expected, needs));
    for (const result of ['skipped', 'failure', 'cancelled']) {
        assert.throws(() => verifyJobResults(expected, { ...needs, rust_cartridge: { result } }), /rust_cartridge/);
    }
    assert.throws(() => verifyJobResults(expected, { ...needs, impact: { result: 'failure' } }), /planning/);
});
