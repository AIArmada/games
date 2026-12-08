import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

export function latencySummary(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const percentile = (fraction) =>
        sorted.length ? Math.round(sorted[Math.ceil(sorted.length * fraction) - 1] * 100) / 100 : null;
    return { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) };
}

export async function paceInputs({ start, hz, ticks, send, now = () => performance.now(), sleep = delay }) {
    assert.ok(Number.isFinite(start));
    assert.ok(Number.isInteger(hz) && hz >= 1 && hz <= 30);
    assert.ok(Number.isInteger(ticks) && ticks >= 1 && ticks <= 240);
    const period = 1000 / hz;
    const samples = [];
    let attempted = 0;
    let skipped = 0;
    let sequence = 0;
    let latest = null;
    for (let tick = 0; tick < ticks; tick++) {
        const scheduled = start + tick * period;
        const wait = scheduled - now();
        if (wait > 0) await sleep(wait);
        const sent = now();
        if (sent >= scheduled + period) {
            skipped++;
            continue;
        }
        const result = await send(++sequence);
        attempted++;
        samples.push({ status: result.status, latency: now() - sent, lateness: Math.max(0, sent - scheduled) });
        if (result.status === 200) latest = result.score;
    }
    return { attempted, skipped, latest, samples };
}
