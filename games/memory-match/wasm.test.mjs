import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const memoryBytes = readFileSync(new URL('./rules.wasm', import.meta.url));
assert.ok(memoryBytes.length <= 100 * 1024, 'Memory Match WASM exceeds 100 KiB');
const memory = (await WebAssembly.instantiate(memoryBytes)).instance.exports;
memory.reset(42, 1);
assert.equal(memory.card_count(), 12);
assert.equal(memory.pair_count(), 6);
const cardValues = [];
for (let index = 0; index < memory.card_count(); index++) {
    memory.reset(42, 1);
    assert.equal(memory.visible(index), 0);
    cardValues.push(memory.reveal(index));
    assert.equal(memory.reveal(index), 0);
}
memory.reset(42, 1);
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
memory.reset(42, 1);
const mismatch = cardValues.findIndex((card) => card !== cardValues[0]);
memory.reveal(0);
memory.reveal(mismatch);
assert.equal(memory.has_mismatch(), 1);
assert.equal(memory.reveal(12), 0);
memory.clear_mismatch();
assert.equal(memory.visible(0), 0);
assert.equal(memory.has_mismatch(), 0);
assert.equal(memory.reset(42, 0), 0);
assert.equal(memory.reset(42, 2), 1);
assert.equal(memory.turn(), 0);
const firstPair = cardValues.flatMap((card, index) => (card === 1 ? [index] : []));
memory.reveal(firstPair[0]);
memory.reveal(firstPair[1]);
assert.equal(memory.score(0), 1);
assert.equal(memory.score(1), 0);
const a = cardValues.indexOf(2);
const b = cardValues.indexOf(3);
memory.reveal(a);
memory.reveal(b);
assert.equal(memory.turn(), 0);
memory.clear_mismatch();
assert.equal(memory.turn(), 1);
memory.clear_mismatch();
assert.equal(memory.turn(), 1);
for (let value = 2; value <= 6; value++) {
    const pair = cardValues.flatMap((card, index) => (card === value ? [index] : []));
    memory.reveal(pair[0]);
    memory.reveal(pair[1]);
}
assert.equal(memory.finished(), 1);
assert.equal(memory.score(0), 1);
assert.equal(memory.score(1), 5);
console.log('Memory Match WASM contract passed (' + memoryBytes.length + ' bytes)');
