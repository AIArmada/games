import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const bytes = readFileSync(new URL('./rules.wasm', import.meta.url));
assert.ok(bytes.length <= 100 * 1024, 'Treasure Island rules exceed 100 KiB');
const rules = (await WebAssembly.instantiate(bytes)).instance.exports;
rules.reset();
assert.equal(rules.target_count(), 6);
assert.equal(rules.seconds_left(), 60);
for (let index = 0; index < rules.target_count(); index++) {
    const x = rules.target_x(index);
    const z = rules.target_z(index);
    for (let step = 0; step < 150; step++) {
        const dx = x - rules.x();
        const dz = z - rules.z();
        const distance = Math.hypot(dx, dz);
        if (distance < 0.3) break;
        rules.advance(dx / distance, dz / distance, 0.05);
    }
    assert.equal(rules.collected() & (1 << index), 1 << index);
}
assert.equal(rules.won(), 1);
assert.equal(rules.finished(), 1);
rules.reset();
for (let index = 0; index < 601; index++) rules.advance(0, 0, 0.1);
assert.equal(rules.finished(), 1);
assert.equal(rules.won(), 0);
assert.equal(rules.seconds_left(), 0);
console.log('Treasure Island WASM contract passed (' + bytes.length + ' bytes)');
