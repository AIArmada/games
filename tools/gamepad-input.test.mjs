import assert from 'node:assert/strict';
import { createLocalGamepads } from '../resources/js/features/games/gamepad-input.ts';

export function verifyGamepads() {
    const input = createLocalGamepads();
    const pad = (index, pressed = false, id = 'pad-' + index) => ({
        index,
        id,
        connected: true,
        mapping: 'standard',
        buttons: [{ pressed }],
    });
    assert.deepEqual(input.poll([pad(0), pad(1)], false), []);
    assert.equal(input.assign(0, 0), true);
    assert.equal(input.assign(1, 0), false);
    assert.equal(input.assign(1, 1), true);
    assert.deepEqual(input.poll([pad(0, true), pad(1, true)], true), []);
    assert.deepEqual(input.poll([pad(0), pad(1)], true), []);
    assert.deepEqual(input.poll([pad(0, true), pad(1, true)], true), [0, 1]);
    assert.deepEqual(input.poll([pad(0, true), pad(1, true)], true), []);
    assert.deepEqual(input.poll([pad(0), pad(1, true)], true), []);
    assert.deepEqual(input.poll([pad(0, true), pad(1, true)], true), [0]);
    input.suspend();
    assert.deepEqual(input.poll([pad(0, true), pad(1, true)], true), []);
    assert.deepEqual(input.poll([null, pad(1)], true), []);
    assert.deepEqual(input.view().assigned, [null, 1]);
    assert.deepEqual(input.poll([pad(0, true), pad(1, true)], true), [1]);
    assert.deepEqual(input.view().assigned, [null, 1]);
    assert.equal(input.assign(0, 0), true);
    assert.deepEqual(input.poll([pad(0, true, 'replacement'), pad(1, true)], true), []);
    assert.deepEqual(input.view().assigned, [null, 1]);
    input.disconnect(1);
    assert.deepEqual(input.view().assigned, [null, null]);
    assert.deepEqual(input.poll([{ ...pad(0), mapping: '' }], true), []);
    assert.deepEqual(input.view().available, []);
    console.log('Local gamepad assignment and isolated edge input contract passed');
}
