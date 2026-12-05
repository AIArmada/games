import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const bytes = readFileSync(new URL('./rules.wasm', import.meta.url));
assert.ok(bytes.length <= 100 * 1024, 'Lantern Logic WASM exceeds 100 KiB');
const rules = (await WebAssembly.instantiate(bytes)).instance.exports;
rules.reset(42);
assert.equal(rules.count(), 16);
const read = () => Array.from({ length: rules.count() }, (_, index) => rules.lit(index));
const initial = read();
assert.ok(initial.some(Boolean));
assert.equal(rules.toggle(16), 0);
assert.equal(rules.lit(16), 0);
assert.equal(rules.moves(), 0);
assert.equal(rules.toggle(0), 1);
const changed = read();
assert.deepEqual(
    changed,
    initial.map((lit, index) => ([0, 1, 4].includes(index) ? 1 - lit : lit)),
);
rules.reset(42);
assert.deepEqual(read(), initial);
assert.equal(rules.moves(), 0);
let random = 42;
for (let step = 0; step < 8 && !rules.finished(); step++) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    assert.equal(rules.toggle((random >>> 16) % 16), 1);
}
assert.equal(rules.finished(), 1);
assert.ok(read().every((lit) => lit === 0));
assert.equal(rules.toggle(0), 0);
console.log('Lantern Logic WASM contract passed (' + bytes.length + ' bytes)');
