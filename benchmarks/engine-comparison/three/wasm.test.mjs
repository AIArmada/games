import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { instance } = await WebAssembly.instantiate(readFileSync(new URL('./rules.wasm', import.meta.url)));
const rules = instance.exports;
rules.reset();
assert.equal(rules.target_count(), 4);
for (let index = 0; index < rules.target_count(); index++) {
    for (let step = 0; step < 100; step++) {
        const dx = rules.target_x(index) - rules.x();
        const dz = rules.target_z(index) - rules.z();
        const distance = Math.hypot(dx, dz);
        if (distance < 0.4 || rules.count() === 4) break;
        rules.advance(dx / distance, dz / distance, 0.05);
    }
    assert.ok(rules.collected() & (1 << index));
}
assert.equal(rules.count(), 4);
const previous = [rules.x(), rules.z()];
rules.advance(1, 1, 0.1);
assert.deepEqual([rules.x(), rules.z()], previous);
rules.reset();
assert.equal(rules.count(), 0);
assert.equal(rules.x(), 0);
assert.equal(rules.z(), 0);
console.log('Shared challenge WASM contract passed');
