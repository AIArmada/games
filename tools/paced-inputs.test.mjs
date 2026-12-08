import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latencySummary, paceInputs } from './paced-inputs.mjs';

await test('paced inputs never build a backlog or replay a rejected command', async () => {
    let clock = 0;
    const sent = [];
    const report = await paceInputs({
        start: 100,
        hz: 20,
        ticks: 6,
        now: () => clock,
        sleep: async (ms) => {
            clock += ms;
        },
        send: async (sequence) => {
            sent.push({ sequence, at: clock });
            clock += sequence === 1 ? 125 : 5;
            return sequence === 2 ? { status: 429 } : { status: 200, score: sequence };
        },
    });
    assert.deepEqual(sent, [
        { sequence: 1, at: 100 },
        { sequence: 2, at: 225 },
        { sequence: 3, at: 250 },
        { sequence: 4, at: 300 },
        { sequence: 5, at: 350 },
    ]);
    assert.equal(report.attempted, 5);
    assert.equal(report.skipped, 1);
    assert.equal(report.latest, 5);
    assert.deepEqual(
        report.samples.map((sample) => sample.status),
        [200, 429, 200, 200, 200],
    );
    assert.deepEqual(latencySummary(report.samples.map((sample) => sample.latency)), { p50: 5, p95: 125, max: 125 });
});

await test('invalid or unbounded schedules are rejected before any input', async () => {
    for (const [hz, ticks] of [
        [31, 1],
        [20, 241],
        [0, 1],
    ]) {
        await assert.rejects(paceInputs({ start: 0, hz, ticks, send: () => assert.fail('Unexpected input') }));
    }
    assert.deepEqual(latencySummary([]), { p50: null, p95: null, max: null });
});
