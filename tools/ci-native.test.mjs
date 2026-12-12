import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyNativeExecution } from './ci-native.mjs';

const inventory = 'a: test\nb: test\n\n2 tests, 0 benchmarks\n';
const output =
    'running 2 tests\ntest b ... ok\ntest a ... ok\n\ntest result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 3 filtered out; finished in 0.01s\n';

await test('native selection requires exactly the discovered successful tests', () => {
    assert.doesNotThrow(() => verifyNativeExecution(inventory, output));
    assert.throws(() => verifyNativeExecution('', output), /at least one/);
    assert.throws(() => verifyNativeExecution(inventory, output.replace('test b ... ok\n', '')), /exactly once/);
    assert.throws(
        () => verifyNativeExecution(inventory, output.replace('test b ... ok', 'test a ... ok')),
        /exactly once/,
    );
    assert.throws(() => verifyNativeExecution(inventory, output.replace('0 ignored', '1 ignored')), /without ignored/);
    assert.throws(() => verifyNativeExecution(inventory, output.replace('2 passed', '1 passed')), /differs/);
    assert.throws(() => verifyNativeExecution(inventory, output + output), /exactly once/);
});
