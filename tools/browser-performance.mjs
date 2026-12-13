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
    const [sample] = await Promise.all([
        page.evaluate(
            ({ duration, minimum, warmup }) =>
                new Promise((resolve, reject) => {
                    let request;
                    const timeout = setTimeout(() => {
                        cancelAnimationFrame(request);
                        reject(new Error('Browser frame sampling stalled'));
                    }, 90000);
                    const intervals = [];
                    let previous;
                    let peakHeapBytes = 0;
                    let warming = 0;
                    let measuredStart;
                    function frame(now) {
                        if (previous !== undefined && now > previous) {
                            if (warming < warmup) {
                                // Discard one-time JIT and raster/shader priming frames so the
                                // measurement reflects sustained frame rate during play.
                                warming++;
                                if (warming === warmup) measuredStart = now;
                            } else intervals.push(now - previous);
                        }
                        previous = now;
                        peakHeapBytes = Math.max(peakHeapBytes, performance.memory.usedJSHeapSize);
                        if (
                            measuredStart === undefined ||
                            now - measuredStart < duration ||
                            intervals.length < minimum
                        ) {
                            request = requestAnimationFrame(frame);
                            return;
                        }
                        clearTimeout(timeout);
                        intervals.sort((a, b) => a - b);
                        resolve({
                            frames: intervals.length,
                            medianFrameMs: intervals[Math.floor(intervals.length / 2)],
                            p95FrameMs: intervals[Math.ceil(intervals.length * 0.95) - 1],
                            peakHeapBytes,
                            width: innerWidth,
                            height: innerHeight,
                        });
                    }
                    request = requestAnimationFrame(frame);
                }),
            {
                duration: capability.timing === 'realtime' ? 3000 : 400,
                minimum: MIN_FRAME_INTERVALS,
                warmup: 60,
            },
        ),
        verify(),
    ]);
    const report = { id: manifest.id, mode, playableMs, ...sample, chromium: page.context().browser().version() };
    await writeFile(
        join(output, manifest.id + '-' + mode + '-performance.json'),
        JSON.stringify(report, null, 2) + '\n',
    );
    console.log('Browser performance', report);
    checkPerformance(report, capability.renderer);
}
