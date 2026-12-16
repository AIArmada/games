import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adaptiveResolution } from '../resources/js/features/games/adaptive-resolution.ts';

await test('resolution drops on sustained load and recovers slowly without overriding low graphics', () => {
    const ratio = adaptiveResolution();
    assert.equal(ratio(0, 3), 1.5);
    assert.equal(ratio(0, 3, true), 1);
    assert.equal(ratio(0, 1), 1);
    for (let i = 0; i < 29; i++) assert.equal(ratio(50, 2), 1.5);
    assert.equal(ratio(50, 2), 1);
    for (let i = 0; i < 60; i++) ratio(50, 2);
    assert.equal(ratio(0, 2, true), 0.75);
    for (let i = 0; i < 399; i++) assert.equal(ratio(15, 2), 0.75);
    assert.equal(ratio(15, 2), 1);
    for (let i = 0; i < 400; i++) assert.equal(ratio(15, 2, true), 1);
    assert.equal(ratio(0, 2), 1.5);
});

await test('idle draws, isolated stalls, pauses and normal 30 Hz cadence do not cause oscillation', () => {
    const ratio = adaptiveResolution();
    for (const dt of [500, 5000, -1, NaN, ...Array(100).fill(16), ...Array(200).fill(33.33)]) {
        assert.equal(ratio(dt, 2), 1.5);
    }
});

await test('a 0.5 minimum stops at 0.5 while the default still stops at 0.75', () => {
    const fallback = adaptiveResolution(0.5);
    assert.equal(fallback(0, 3), 1.5);
    assert.equal(fallback(0, 3, true), 1);
    for (let i = 0; i < 29; i++) assert.equal(fallback(50, 2), 1.5);
    assert.equal(fallback(50, 2), 1);
    for (let i = 0; i < 29; i++) assert.equal(fallback(50, 2), 1);
    assert.equal(fallback(50, 2), 0.75);
    for (let i = 0; i < 29; i++) assert.equal(fallback(50, 2), 0.75);
    assert.equal(fallback(50, 2), 0.5);
    assert.equal(fallback(0, 2, true), 0.5);
    for (let i = 0; i < 29; i++) assert.equal(fallback(50, 2), 0.5);
    assert.equal(fallback(50, 2), 0.5);
    for (const dt of [0, NaN, -1, 5000]) assert.equal(fallback(dt, 2), 0.5);
    for (let i = 0; i < 399; i++) assert.equal(fallback(15, 2), 0.5);
    assert.equal(fallback(15, 2), 0.75);
    for (let i = 0; i < 399; i++) assert.equal(fallback(15, 2), 0.75);
    assert.equal(fallback(15, 2), 1);
    assert.equal(fallback(0, 2, true), 1);

    const standard = adaptiveResolution();
    for (let i = 0; i < 90; i++) standard(50, 2);
    assert.equal(standard(0, 2), 0.75);
    for (let i = 0; i < 30; i++) standard(50, 2);
    assert.equal(standard(0, 2), 0.75);
});
