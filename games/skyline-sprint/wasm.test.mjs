import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const bytes = readFileSync(new URL('./rules.wasm', import.meta.url));
assert.ok(bytes.length <= 100 * 1024, 'Skyline Sprint rules exceed 100 KiB');
const race = (await WebAssembly.instantiate(bytes)).instance.exports;
race.reset();
assert.equal(race.gate_count(), 6);
assert.equal(race.hazard_count(), 6);
assert.equal(race.length(), 620);
assert.equal(race.duration(), 55);
race.advance(NaN, 0, 0, 0.1);
assert.equal(race.elapsed(), 0);
while (race.distance() < 49) race.advance(0, 0, 0, 0.05);
assert.equal(race.gates(), 1);
assert.equal(race.energy(), 85);
for (let i = 0; i < 20; i++) race.advance(0, 0, 1, 0.05);
assert.ok(race.speed() > 31);
assert.ok(race.energy() < 85);
for (let i = 0; i < 1200 && !race.finished(); i++) race.advance(0, 0, 1, 0.05);
assert.equal(race.completed(), 1);
assert.equal(race.distance(), race.length());
assert.ok(race.position() >= 1 && race.position() <= 4);
const elapsed = race.elapsed();
race.advance(1, 0, 1, 0.25);
assert.equal(race.elapsed(), elapsed);

race.reset();
for (let i = 0; i < 1200 && !race.finished(); i++) race.advance(1, 1, 1, 0.05);
assert.equal(race.finished(), 1);
assert.equal(race.completed(), 0);
assert.equal(race.elapsed(), race.duration());
assert.equal(race.energy(), 60);
assert.ok(race.lateral() <= 5.11);
race.reset();
assert.equal(race.gates(), 0);
assert.equal(race.hits(), 0);
const rival = (await WebAssembly.instantiate(bytes)).instance.exports;
rival.reset();
for (let i = 0; i < 120; i++) {
    race.advance(-1, 0, 1, 1 / 60);
    rival.advance(1, 1, 0, 1 / 60);
}
assert.ok(race.lateral() < -2 && rival.lateral() > 2);
assert.ok(race.distance() > rival.distance());
for (let i = 0; i < 3600; i++) {
    race.advance(0, 0, 1, 1 / 60);
    rival.advance(0, 0, 0, 1 / 60);
}
assert.equal(race.completed(), 1);
assert.equal(rival.completed(), 1);
assert.equal(race.split_winner(race.distance(), race.elapsed(), rival.distance(), rival.elapsed()), 1);
assert.equal(race.split_winner(620, 20, 620, 20), 0);
assert.equal(race.split_winner(500, 55, 550, 55), 2);
console.log('Skyline Sprint WASM contract passed (' + bytes.length + ' bytes)');
