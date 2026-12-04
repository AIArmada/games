import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const bytes = readFileSync(new URL('./rules.wasm', import.meta.url));
assert.ok(bytes.length <= 100 * 1024, 'Number Trail WASM exceeds 100 KiB');
const rules = (await WebAssembly.instantiate(bytes)).instance.exports;
rules.reset(42);
assert.equal(rules.count(), 16);
const numbers = Array.from({ length: rules.count() }, (_, index) => rules.number_at(index));
assert.deepEqual(
    [...numbers].sort((a, b) => a - b),
    Array.from({ length: 16 }, (_, index) => index + 1),
);
assert.equal(rules.number_at(16), 0);
assert.equal(rules.select(16), 0);
assert.equal(rules.select(numbers.indexOf(2)), 2);
assert.equal(rules.mistakes(), 1);
assert.equal(rules.next_number(), 1);
for (let value = 1; value <= 16; value++) {
    const index = numbers.indexOf(value);
    assert.equal(rules.select(index), 1);
    assert.equal(rules.select(index), 0);
    assert.equal(rules.next_number(), value + 1);
}
assert.equal(rules.finished(), 1);
assert.equal(rules.mistakes(), 1);
rules.reset(42);
assert.equal(rules.finished(), 0);
assert.equal(rules.mistakes(), 0);
assert.equal(rules.next_number(), 1);
assert.deepEqual(
    Array.from({ length: rules.count() }, (_, index) => rules.number_at(index)),
    numbers,
);
console.log('Number Trail WASM contract passed (' + bytes.length + ' bytes)');
