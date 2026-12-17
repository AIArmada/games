import assert from 'node:assert/strict';
import test from 'node:test';
import { offlinePackAction } from './pack-action.ts';

await test('offline pack action installs only fully supported packs and always removes installed packs', () => {
    assert.equal(offlinePackAction(false, [true, true]), 'install');
    assert.equal(offlinePackAction(false, [false, false]), null);
    assert.equal(offlinePackAction(false, [true, false]), null);
    assert.equal(offlinePackAction(true, [false, false]), 'remove');
    assert.equal(offlinePackAction(false, []), null);
});
