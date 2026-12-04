import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const bytes = readFileSync('games/fast-tap/rules.wasm');
assert.ok(bytes.length <= 100 * 1024, 'Fast Tap WASM exceeds 100 KiB');
const { instance } = await WebAssembly.instantiate(bytes);
const { duration_ms, reset, tap, score } = instance.exports;
assert.equal(duration_ms(), 10000);
reset();
assert.equal(score(), 0);
assert.equal(tap(0), 1);
assert.equal(tap(34), 1);
assert.equal(tap(35), 2);
assert.equal(tap(12), 2);
assert.equal(tap(9999), 3);
assert.equal(tap(10000), 3);
assert.equal(score(), 3);
reset();
assert.equal(score(), 0);
assert.equal(tap(0), 1);
console.log('Fast Tap WASM contract passed (' + bytes.length + ' bytes)');

const memoryBytes = readFileSync('games/memory-match/rules.wasm');
assert.ok(memoryBytes.length <= 100 * 1024, 'Memory Match WASM exceeds 100 KiB');
const memory = (await WebAssembly.instantiate(memoryBytes)).instance.exports;
memory.reset(42);
assert.equal(memory.card_count(), 12);
assert.equal(memory.pair_count(), 6);
const cardValues = [];
for (let index = 0; index < memory.card_count(); index++) {
    memory.reset(42);
    assert.equal(memory.visible(index), 0);
    cardValues.push(memory.reveal(index));
    assert.equal(memory.reveal(index), 0);
}
memory.reset(42);
for (let value = 1; value <= memory.pair_count(); value++) {
    const positions = cardValues.flatMap((card, index) => (card === value ? [index] : []));
    assert.equal(positions.length, 2);
    memory.reveal(positions[0]);
    memory.reveal(positions[1]);
    assert.equal(memory.matched(positions[0]), 1);
    assert.equal(memory.pairs(), value);
}
assert.equal(memory.finished(), 1);
assert.equal(memory.attempts(), 6);
memory.reset(42);
const mismatch = cardValues.findIndex((card) => card !== cardValues[0]);
memory.reveal(0);
memory.reveal(mismatch);
assert.equal(memory.has_mismatch(), 1);
assert.equal(memory.reveal(12), 0);
memory.clear_mismatch();
assert.equal(memory.visible(0), 0);
assert.equal(memory.has_mismatch(), 0);
console.log('Memory Match WASM contract passed (' + memoryBytes.length + ' bytes)');
