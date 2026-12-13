import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPerformance, MIN_FRAME_INTERVALS } from './browser-performance.mjs';

await test('browser gates reject missing measurements, slow startup, stalls and excess heap', () => {
    const sample = {
        playableMs: 500,
        frames: MIN_FRAME_INTERVALS,
        medianFrameMs: 17,
        p95FrameMs: 34,
        peakHeapBytes: 2 ** 26,
    };
    checkPerformance(sample, 'dom');
    for (const invalid of [
        { playableMs: 30001 },
        { frames: 3 },
        { frames: MIN_FRAME_INTERVALS - 1 },
        { frames: NaN },
        { frames: 24.5 },
        { medianFrameMs: 50 },
        { peakHeapBytes: 2 ** 30 },
        { p95FrameMs: NaN },
    ]) {
        assert.throws(() => checkPerformance({ ...sample, ...invalid }, 'dom'));
    }
    assert.throws(() => checkPerformance({ ...sample, medianFrameMs: 201 }, 'webgl2'));
});
