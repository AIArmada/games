import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { runWithBrowserTrace } from './browser-performance-profile.mjs';
import { createTracedJourney } from './browser-performance.mjs';

// CI-only real-CDP protocol check for the diagnostic trace path. This is a
// protocol assertion on an about:blank page, not a performance measurement:
// it proves the tracingComplete stream handle, drain, parse and summary work
// against actual Chromium so the diagnostic trace can be trusted as evidence.
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const browser = await chromium.launch({
    args: ['--enable-precise-memory-info', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
try {
    const page = await context.newPage();
    await page.goto('about:blank');
    let releaseVerify;
    const verifyGate = new Promise((resolve) => {
        releaseVerify = resolve;
    });
    const journey = createTracedJourney({
        verify: () => verifyGate,
        sampleFrames: async () =>
            page.evaluate(
                () =>
                    new Promise((resolve) => {
                        const element = document.createElement('div');
                        element.textContent = 'profile smoke';
                        document.body.append(element);
                        let frames = 0;
                        function step(now) {
                            frames++;
                            element.dataset.frame = String(now);
                            element.textContent = `frame ${frames}`;
                            if (frames < 45) requestAnimationFrame(step);
                            else resolve({ frames, text: element.textContent });
                        }
                        requestAnimationFrame(step);
                    }),
            ),
    });
    const outcome = await runWithBrowserTrace({ page, timeoutMs: 15000, deadlineMs: 20000, run: journey.runTraced });
    assert.equal(journey.peekVerifyOutcome(), null);
    assert.equal(journey.firstFailure(), null);
    releaseVerify();
    const verifyOutcome = await journey.completeVerify();
    assert.equal(verifyOutcome.ok, true);
    assert.equal(journey.firstFailure(), null);
    assert.equal(outcome.failed, false);
    assert.equal(outcome.error, null);
    assert.ok(outcome.result.frames >= 45, `Expected requestAnimationFrame activity, got ${outcome.result.frames}`);
    assert.equal(outcome.trace.started, true);
    assert.equal(outcome.trace.status, 'complete');
    assert.equal(outcome.trace.streamCount, 1);
    assert.equal(outcome.trace.complete.dataLossOccurred, false);
    assert.equal(outcome.trace.complete.hasStream, true);
    assert.ok(outcome.trace.summary, 'Expected a trace summary');
    assert.ok(outcome.trace.summary.totalEvents > 0, 'Expected trace events in the real CDP trace');
    assert.equal(outcome.trace.rawBytes.length, outcome.trace.retainedBytes);
    const parsed = JSON.parse(outcome.trace.rawBytes.toString('utf8'));
    assert.ok(parsed && typeof parsed === 'object', 'Expected the retained raw trace to parse as JSON');
    console.log('Browser performance profile protocol smoke passed', {
        status: outcome.trace.status,
        totalEvents: outcome.trace.summary.totalEvents,
        streamedBytes: outcome.trace.streamedBytes,
    });
} finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
}
