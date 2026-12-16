import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance } from './rules.ts';

await test('only legal moves advance and both outcomes freeze', () => {
    assert.equal(advance(0, 5), 0);
    assert.equal(advance(advance(0, 2), 3), 5);
    assert.equal(advance(advance(0, 3), 3), 6);
    assert.equal(advance(5, 2), 5);
    assert.equal(advance(6, 3), 6);
});
