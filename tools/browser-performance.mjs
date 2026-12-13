import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function checkPerformance({ playableMs, medianFrameMs, p95FrameMs, peakHeapBytes }, renderer) {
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
            (duration) =>
                new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => reject(new Error('Browser frame sampling stalled')), 15000);
                    const start = performance.now();
                    const intervals = [];
                    let previous;
                    let peakHeapBytes = 0;
                    function frame(now) {
                        if (previous !== undefined && now > previous) intervals.push(now - previous);
                        previous = now;
                        peakHeapBytes = Math.max(peakHeapBytes, performance.memory.usedJSHeapSize);
                        if (now - start < duration || intervals.length < 3) return requestAnimationFrame(frame);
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
                    requestAnimationFrame(frame);
                }),
            capability.timing === 'realtime' ? 3000 : 400,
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
