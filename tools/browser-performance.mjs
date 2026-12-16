import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const MIN_FRAME_INTERVALS = 24;

export function checkPerformance({ playableMs, frames, medianFrameMs, p95FrameMs, peakHeapBytes }, renderer) {
    assert.ok(Number.isInteger(frames) && frames >= MIN_FRAME_INTERVALS, 'Insufficient browser frame measurements');
    for (const value of [playableMs, medianFrameMs, p95FrameMs, peakHeapBytes])
        assert.ok(Number.isFinite(value) && value > 0, 'Missing browser measurement');
    assert.ok(playableMs <= 30000, 'Time to playable exceeded 30 seconds');
    assert.ok(medianFrameMs <= (renderer === 'webgl2' ? 200 : 1000 / 30 + 1), 'Frame rate below Chromium test floor');
    assert.ok(peakHeapBytes <= 512 * 1024 ** 2, 'JavaScript heap exceeded 512 MiB');
}

export async function verifyPerformance({ page, output, manifest, mode, started, playable, verify }) {
    const capability = manifest.modes[mode];
    await playable(page, mode).click({ trial: true, timeout: 30000 });
    const playableMs = performance.now() - started;
    const duration = capability.timing === 'realtime' ? 3000 : 400;
    // Sample in short chunks accumulated here: some journeys reload the page
    // mid-verify, which destroys a single long-lived evaluate context. The
    // first warmup intervals are discarded so one-time JIT and raster/shader
    // priming do not masquerade as the sustained frame rate during play.
    const sampleFrames = (async () => {
        const intervals = [];
        let peakHeapBytes = 0;
        let width = 0;
        let height = 0;
        let warmed = 0;
        let measuredStart;
        const deadline = performance.now() + 90000;
        while (performance.now() < deadline) {
            let chunk;
            try {
                chunk = await page.evaluate(
                    (chunkMs) =>
                        new Promise((resolve) => {
                            const times = [];
                            let peak = 0;
                            const start = performance.now();
                            function frame(now) {
                                times.push(now);
                                peak = Math.max(peak, performance.memory.usedJSHeapSize);
                                if (now - start < chunkMs) requestAnimationFrame(frame);
                                else resolve({ times, peakHeapBytes: peak, width: innerWidth, height: innerHeight });
                            }
                            requestAnimationFrame(frame);
                        }),
                    250,
                );
            } catch (error) {
                if (!/Execution context was destroyed/.test(error.message)) throw error;
                await page.waitForTimeout(100).catch(() => {});
                continue;
            }
            peakHeapBytes = Math.max(peakHeapBytes, chunk.peakHeapBytes);
            width = chunk.width;
            height = chunk.height;
            for (let index = 1; index < chunk.times.length; index++) {
                const interval = chunk.times[index] - chunk.times[index - 1];
                if (!(interval > 0)) continue;
                if (warmed < 60) {
                    warmed++;
                    if (warmed === 60) measuredStart = performance.now();
                    continue;
                }
                intervals.push(interval);
            }
            if (
                measuredStart !== undefined &&
                intervals.length >= MIN_FRAME_INTERVALS &&
                performance.now() - measuredStart >= duration
            )
                break;
        }
        if (measuredStart === undefined || intervals.length < MIN_FRAME_INTERVALS)
            throw new Error('Browser frame sampling stalled');
        intervals.sort((a, b) => a - b);
        return {
            frames: intervals.length,
            medianFrameMs: intervals[Math.floor(intervals.length / 2)],
            p95FrameMs: intervals[Math.ceil(intervals.length * 0.95) - 1],
            peakHeapBytes,
            width,
            height,
        };
    })();
    const [sample] = await Promise.all([sampleFrames, verify()]);
    const report = { id: manifest.id, mode, playableMs, ...sample, chromium: page.context().browser().version() };
    await writeFile(
        join(output, manifest.id + '-' + mode + '-performance.json'),
        JSON.stringify(report, null, 2) + '\n',
    );
    console.log('Browser performance', report);
    checkPerformance(report, capability.renderer);
}
