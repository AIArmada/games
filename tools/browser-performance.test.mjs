import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
    checkPerformance,
    createTracedJourney,
    diagnosticTraceFile,
    MIN_FRAME_INTERVALS,
    verifyPerformance,
} from './browser-performance.mjs';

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

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

async function flushTicks() {
    for (let attempt = 0; attempt < 5; attempt++) await new Promise((resolve) => setTimeout(resolve, 0));
}

await test('traced journey returns at sample completion while verify still runs, then preserves its late failure', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
        const sampleGate = deferred();
        const verifyGate = deferred();
        let verifyStarted = false;
        const journey = createTracedJourney({
            sampleFrames: () => sampleGate.promise,
            verify: () => {
                verifyStarted = true;
                return verifyGate.promise;
            },
        });
        const tracedRun = journey.runTraced();
        assert.equal(verifyStarted, true);
        sampleGate.resolve({ frames: MIN_FRAME_INTERVALS });
        assert.deepEqual(await tracedRun, { frames: MIN_FRAME_INTERVALS });
        const failure = new Error('late verify failure');
        verifyGate.reject(failure);
        await flushTicks();
        assert.deepEqual(unhandled, []);
        const outcome = await journey.completeVerify();
        assert.equal(outcome.ok, false);
        assert.equal(outcome.error, failure);
        assert.equal(journey.firstFailure().error, failure);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }
});

await test('traced journey keeps the first chronological failure and succeeds only when both succeed', async () => {
    const sampleGate = deferred();
    const verifyGate = deferred();
    const journey = createTracedJourney({
        sampleFrames: () => sampleGate.promise,
        verify: () => verifyGate.promise,
    });
    const tracedRun = journey.runTraced();
    const verifyError = new Error('verify failed first');
    const sampleError = new Error('sample failed second');
    verifyGate.reject(verifyError);
    await assert.rejects(tracedRun, (error) => {
        assert.equal(error, verifyError);
        return true;
    });
    sampleGate.reject(sampleError);
    await flushTicks();
    const outcome = await journey.completeVerify();
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, verifyError);
    assert.equal(journey.firstFailure().error, verifyError);

    const succeeded = createTracedJourney({ sampleFrames: async () => 'sampled', verify: async () => 'verified' });
    assert.equal(await succeeded.runTraced(), 'sampled');
    const successOutcome = await succeeded.completeVerify();
    assert.equal(successOutcome.ok, true);
    assert.equal(successOutcome.value, 'verified');
    assert.equal(succeeded.firstFailure(), null);
});

await test('traced journey preserves a sampling failure when verify later succeeds', async () => {
    const sampleGate = deferred();
    const verifyGate = deferred();
    const journey = createTracedJourney({
        sampleFrames: () => sampleGate.promise,
        verify: () => verifyGate.promise,
    });
    const tracedRun = journey.runTraced();
    const sampleError = new Error('sampling failed');
    sampleGate.reject(sampleError);
    await assert.rejects(tracedRun, (error) => {
        assert.equal(error, sampleError);
        return true;
    });
    verifyGate.resolve('verified');
    const outcome = await journey.completeVerify();
    assert.equal(outcome.ok, true);
    assert.equal(outcome.value, 'verified');
    assert.equal(journey.firstFailure().error, sampleError);
});

await test('traced journey preserves falsy rejection reasons as failures', async () => {
    for (const reason of [0, '', false, null, undefined]) {
        const sampleGate = deferred();
        const verifyGate = deferred();
        const journey = createTracedJourney({
            sampleFrames: () => sampleGate.promise,
            verify: () => verifyGate.promise,
        });
        const tracedRun = journey.runTraced();
        sampleGate.resolve('sampled');
        assert.equal(await tracedRun, 'sampled');
        verifyGate.reject(reason);
        const outcome = await journey.completeVerify();
        assert.equal(outcome.ok, false);
        assert.equal(outcome.error, reason);
        assert.notEqual(journey.firstFailure(), null);
        assert.equal(journey.firstFailure().error, reason);
    }
});

await test('traced journey stops at the earliest failure without awaiting a never-settling peer', async () => {
    const sampleGate = deferred();
    const verifyGate = deferred();
    const verifyFirst = createTracedJourney({
        sampleFrames: () => sampleGate.promise,
        verify: () => verifyGate.promise,
    });
    const verifyFirstRun = verifyFirst.runTraced();
    verifyGate.reject(0);
    await assert.rejects(verifyFirstRun, (error) => {
        assert.equal(error, 0);
        return true;
    });
    assert.equal(verifyFirst.peekSampleOutcome(), null);
    assert.equal(verifyFirst.firstFailure().error, 0);

    const sampleGate2 = deferred();
    const verifyGate2 = deferred();
    const sampleFirst = createTracedJourney({
        sampleFrames: () => sampleGate2.promise,
        verify: () => verifyGate2.promise,
    });
    const sampleError = new Error('sampling failed first');
    const sampleFirstRun = sampleFirst.runTraced();
    sampleGate2.reject(sampleError);
    await assert.rejects(sampleFirstRun, (error) => {
        assert.equal(error, sampleError);
        return true;
    });
    assert.equal(sampleFirst.peekVerifyOutcome(), null);
    assert.equal(sampleFirst.firstFailure().error, sampleError);

    const sampleGate3 = deferred();
    const pendingVerify = createTracedJourney({
        sampleFrames: () => sampleGate3.promise,
        verify: () => new Promise(() => {}),
    });
    const pendingRun = pendingVerify.runTraced();
    sampleGate3.resolve('sampled');
    assert.equal(await pendingRun, 'sampled');
    assert.equal(pendingVerify.peekVerifyOutcome(), null);
    assert.equal(pendingVerify.firstFailure(), null);
});

await test('traced journey does not stop on verify success while sampling still runs', async () => {
    const sampleGate = deferred();
    const verifyGate = deferred();
    const journey = createTracedJourney({
        sampleFrames: () => sampleGate.promise,
        verify: () => verifyGate.promise,
    });
    let settled = false;
    const tracedRun = journey.runTraced();
    tracedRun.then(
        () => {
            settled = true;
        },
        () => {
            settled = true;
        },
    );
    verifyGate.resolve('verified');
    await flushTicks();
    assert.equal(settled, false);
    sampleGate.resolve('sampled');
    assert.equal(await tracedRun, 'sampled');
    assert.equal(settled, true);
});

await test('diagnostic trace file naming labels only non-complete retained bytes partial', () => {
    assert.deepEqual(
        diagnosticTraceFile('sudoku-solo', { status: 'truncated', rawBytes: Buffer.from('{"traceEvents":[') }),
        {
            fileName: 'sudoku-solo-profile-trace-partial.json',
            partial: true,
        },
    );
    assert.deepEqual(
        diagnosticTraceFile('sudoku-solo', { status: 'incomplete', rawBytes: Buffer.from('{"traceEvents":[') }),
        {
            fileName: 'sudoku-solo-profile-trace-partial.json',
            partial: true,
        },
    );
    assert.deepEqual(
        diagnosticTraceFile('sudoku-solo', { status: 'complete', rawBytes: Buffer.from('{"traceEvents":[]}') }),
        {
            fileName: 'sudoku-solo-profile-trace.json',
            partial: false,
        },
    );
    assert.deepEqual(diagnosticTraceFile('sudoku-solo', { status: 'unparseable', rawBytes: Buffer.from('not json') }), {
        fileName: 'sudoku-solo-profile-trace.json',
        partial: false,
    });
    assert.equal(diagnosticTraceFile('sudoku-solo', { status: 'truncated', rawBytes: null }), null);
    assert.equal(diagnosticTraceFile('sudoku-solo', { status: 'complete', rawBytes: null }), null);
});

function fakeTraceSession(chunks) {
    const handlers = {};
    const calls = [];
    const remaining = [...chunks];
    return {
        calls,
        on(event, callback) {
            (handlers[event] ??= []).push(callback);
        },
        off(event, callback) {
            handlers[event] = (handlers[event] ?? []).filter((candidate) => candidate !== callback);
        },
        async send(method) {
            calls.push(method);
            if (method === 'Tracing.start') return {};
            if (method === 'Tracing.end') {
                const event = {
                    dataLossOccurred: false,
                    traceFormat: 'json',
                    streamCompression: 'none',
                    stream: 'handle-1',
                };
                for (const callback of handlers['Tracing.tracingComplete'] ?? []) callback(event);
                return {};
            }
            if (method === 'IO.read') return remaining.shift() ?? { data: '', eof: true };
            if (method === 'IO.close') return {};
            throw new Error(`Unexpected CDP method: ${method}`);
        },
        async detach() {
            calls.push('detach');
        },
    };
}

function traceChunks(trace) {
    const text = JSON.stringify(trace);
    const midpoint = Math.ceil(text.length / 2);
    return [
        { data: text.slice(0, midpoint), eof: false },
        { data: text.slice(midpoint), eof: false },
        { data: '', eof: true },
    ];
}

function endlessMultibyteTraceSession() {
    const handlers = {};
    const calls = [];
    const unit = Buffer.from([0xe2, 0x82, 0xac]);
    let offset = 0;
    return {
        calls,
        on(event, callback) {
            (handlers[event] ??= []).push(callback);
        },
        off(event, callback) {
            handlers[event] = (handlers[event] ?? []).filter((candidate) => candidate !== callback);
        },
        async send(method) {
            calls.push(method);
            if (method === 'Tracing.start') return {};
            if (method === 'Tracing.end') {
                const event = {
                    dataLossOccurred: false,
                    traceFormat: 'json',
                    streamCompression: 'none',
                    stream: 'handle-1',
                };
                for (const callback of handlers['Tracing.tracingComplete'] ?? []) callback(event);
                return {};
            }
            if (method === 'IO.read') {
                const bytes = Buffer.from([unit[offset % 3], unit[(offset + 1) % 3]]);
                offset += 2;
                return { data: bytes.toString('base64'), base64Encoded: true, eof: false };
            }
            if (method === 'IO.close') return {};
            throw new Error(`Unexpected CDP method: ${method}`);
        },
        async detach() {
            calls.push('detach');
        },
    };
}

function fakePerformancePage(session, { failSampling = false, hangEndVisibility = false } = {}) {
    let sampleChunks = 0;
    let completedSampleChunks = 0;
    let visibilityEvaluates = 0;
    return {
        get completedSampleChunks() {
            return completedSampleChunks;
        },
        get startedSampleChunks() {
            return sampleChunks;
        },
        get visibilityEvaluateCount() {
            return visibilityEvaluates;
        },
        url: () => 'http://127.0.0.1:8000/play/sudoku',
        context: () => ({
            browser: () => ({ version: () => 'fake-chromium' }),
            newCDPSession: async () => session,
        }),
        evaluate: async (...args) => {
            if (args.length === 2) {
                if (failSampling) throw new Error('sampling broke');
                sampleChunks++;
                const delays = [10, 150, 150, 150];
                await new Promise((resolve) =>
                    setTimeout(resolve, delays[Math.min(sampleChunks - 1, delays.length - 1)]),
                );
                completedSampleChunks++;
                const frameCount = sampleChunks === 1 ? 75 : 20;
                return {
                    times: Array.from({ length: frameCount }, (_, index) => index * 16.7),
                    peakHeapBytes: 2 ** 26,
                    width: 1280,
                    height: 900,
                };
            }
            visibilityEvaluates++;
            if (hangEndVisibility && visibilityEvaluates > 1) return new Promise(() => {});
            return {
                visibilityState: 'visible',
                hidden: false,
                hasFocus: true,
                innerWidth: 1280,
                innerHeight: 900,
            };
        },
    };
}

function performanceArgs(page, output, verify) {
    return {
        page,
        output,
        manifest: { id: 'sudoku', modes: { solo: { timing: 'turn-based', renderer: 'dom' } } },
        mode: 'solo',
        started: performance.now(),
        playable: () => ({ click: async () => {} }),
        verify,
    };
}

async function waitFor(predicate, label) {
    for (let attempt = 0; attempt < 600; attempt++) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Timed out waiting for ${label}`);
}

async function waitForPendingProfile(directory) {
    for (let attempt = 0; attempt < 600; attempt++) {
        try {
            const pending = JSON.parse(await readFile(join(directory, 'sudoku-solo-profile.json'), 'utf8'));
            if (pending.journeyStatus === 'pending') return pending;
        } catch {
            // Profile not written yet.
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('Timed out waiting for pending profile');
}

await test('non-profile journey preserves concurrent sampling and verification', async () => {
    const previousProfileGame = process.env.BROWSER_PROFILE_GAME;
    delete process.env.BROWSER_PROFILE_GAME;
    const directories = [];
    try {
        const directory = await mkdtemp(join(tmpdir(), 'browser-performance-plain-'));
        directories.push(directory);
        let verifyCalls = 0;
        await verifyPerformance(
            performanceArgs(fakePerformancePage(fakeTraceSession([])), directory, async () => {
                verifyCalls++;
            }),
        );
        assert.equal(verifyCalls, 1);
        const report = JSON.parse(await readFile(join(directory, 'sudoku-solo-performance.json'), 'utf8'));
        assert.equal('diagnosticOnly' in report, false);
        assert.ok(report.frames >= MIN_FRAME_INTERVALS);
        assert.equal(existsSync(join(directory, 'sudoku-solo-profile.json')), false);

        const failureDirectory = await mkdtemp(join(tmpdir(), 'browser-performance-plain-fail-'));
        directories.push(failureDirectory);
        const failingPage = fakePerformancePage(fakeTraceSession([]));
        await assert.rejects(
            verifyPerformance(
                performanceArgs(failingPage, failureDirectory, async () => {
                    throw new Error('verify failed');
                }),
            ),
            /verify failed/,
        );
        await waitFor(() => failingPage.completedSampleChunks >= 4, 'background sampling to finish');
        await flushTicks();
    } finally {
        if (previousProfileGame === undefined) delete process.env.BROWSER_PROFILE_GAME;
        else process.env.BROWSER_PROFILE_GAME = previousProfileGame;
        for (const directory of directories) await rm(directory, { recursive: true, force: true });
    }
});

await test('profile journey traces only sampling and waits for verify before reporting', async () => {
    const previousProfileGame = process.env.BROWSER_PROFILE_GAME;
    process.env.BROWSER_PROFILE_GAME = 'sudoku';
    const directory = await mkdtemp(join(tmpdir(), 'browser-performance-profile-'));
    const gate = deferred();
    let verifyStarted = false;
    const session = fakeTraceSession(traceChunks({ traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] }));
    const run = verifyPerformance(
        performanceArgs(fakePerformancePage(session), directory, () => {
            verifyStarted = true;
            return gate.promise;
        }),
    );
    run.catch(() => {});
    try {
        await waitFor(() => session.calls.includes('Tracing.end'), 'trace stop');
        assert.equal(verifyStarted, true);
        assert.equal(existsSync(join(directory, 'sudoku-solo-performance.json')), false);
        const pending = await waitForPendingProfile(directory);
        assert.equal(pending.journeyStatus, 'pending');
        assert.equal(pending.trace.rawTraceFile, 'sudoku-solo-profile-trace.json');
        assert.ok(pending.sample.frames >= MIN_FRAME_INTERVALS);
        gate.resolve();
        await run;
        const report = JSON.parse(await readFile(join(directory, 'sudoku-solo-performance.json'), 'utf8'));
        assert.equal(report.diagnosticOnly, true);
        assert.equal(report.qualifying, false);
        assert.ok(report.frames >= MIN_FRAME_INTERVALS);
        const profile = JSON.parse(await readFile(join(directory, 'sudoku-solo-profile.json'), 'utf8'));
        assert.equal(profile.journeyStatus, 'complete');
        assert.equal(profile.trace.status, 'complete');
        assert.equal(profile.trace.rawTraceFile, 'sudoku-solo-profile-trace.json');
        assert.equal(profile.trace.partial, false);
        assert.deepEqual(profile.errors, []);
        assert.ok(profile.frameIntervalsMs.length >= MIN_FRAME_INTERVALS);
        assert.ok(session.calls.includes('detach'));
    } finally {
        gate.resolve();
        if (previousProfileGame === undefined) delete process.env.BROWSER_PROFILE_GAME;
        else process.env.BROWSER_PROFILE_GAME = previousProfileGame;
        await run.catch(() => {});
        await rm(directory, { recursive: true, force: true });
    }
});

await test('profile journey preserves sampled evidence when verify fails after sampling', async () => {
    const previousProfileGame = process.env.BROWSER_PROFILE_GAME;
    process.env.BROWSER_PROFILE_GAME = 'sudoku';
    const directory = await mkdtemp(join(tmpdir(), 'browser-performance-profile-fail-'));
    const gate = deferred();
    let verifyStarted = false;
    const session = fakeTraceSession(traceChunks({ traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] }));
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const run = verifyPerformance(
        performanceArgs(fakePerformancePage(session), directory, () => {
            verifyStarted = true;
            return gate.promise;
        }),
    );
    run.catch(() => {});
    try {
        await waitFor(() => session.calls.includes('Tracing.end'), 'trace stop');
        assert.equal(verifyStarted, true);
        const pending = await waitForPendingProfile(directory);
        assert.equal(pending.journeyStatus, 'pending');
        const failure = new Error('late verify failure');
        gate.reject(failure);
        await assert.rejects(run, (error) => {
            assert.equal(error, failure);
            return true;
        });
        await flushTicks();
        assert.deepEqual(unhandled, []);
        assert.equal(existsSync(join(directory, 'sudoku-solo-performance.json')), false);
        const profile = JSON.parse(await readFile(join(directory, 'sudoku-solo-profile.json'), 'utf8'));
        assert.equal(profile.journeyStatus, 'failed');
        assert.equal(profile.trace.status, 'complete');
        assert.equal(profile.trace.rawTraceFile, 'sudoku-solo-profile-trace.json');
        assert.ok(profile.sample.frames >= MIN_FRAME_INTERVALS);
        assert.ok(profile.frameIntervalsMs.length >= MIN_FRAME_INTERVALS);
        assert.match(profile.errors.join('\n'), /late verify failure/);
    } finally {
        gate.reject(new Error('test cleanup'));
        process.off('unhandledRejection', onUnhandled);
        if (previousProfileGame === undefined) delete process.env.BROWSER_PROFILE_GAME;
        else process.env.BROWSER_PROFILE_GAME = previousProfileGame;
        await run.catch(() => {});
        await rm(directory, { recursive: true, force: true });
    }
});

await test('profile journey reports a falsy late verify rejection as failure with no success report', async () => {
    const previousProfileGame = process.env.BROWSER_PROFILE_GAME;
    process.env.BROWSER_PROFILE_GAME = 'sudoku';
    const directory = await mkdtemp(join(tmpdir(), 'browser-performance-profile-falsy-'));
    const gate = deferred();
    const session = fakeTraceSession(traceChunks({ traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] }));
    const run = verifyPerformance(performanceArgs(fakePerformancePage(session), directory, () => gate.promise));
    run.catch(() => {});
    try {
        await waitFor(() => session.calls.includes('Tracing.end'), 'trace stop');
        gate.reject(0);
        await assert.rejects(run, (error) => {
            assert.equal(error, 0);
            return true;
        });
        assert.equal(existsSync(join(directory, 'sudoku-solo-performance.json')), false);
        const profile = JSON.parse(await readFile(join(directory, 'sudoku-solo-profile.json'), 'utf8'));
        assert.equal(profile.journeyStatus, 'failed');
        assert.ok(profile.sample.frames >= MIN_FRAME_INTERVALS);
        assert.match(profile.errors.join('\n'), /Journey failed: 0/);
    } finally {
        gate.reject(new Error('test cleanup'));
        if (previousProfileGame === undefined) delete process.env.BROWSER_PROFILE_GAME;
        else process.env.BROWSER_PROFILE_GAME = previousProfileGame;
        await run.catch(() => {});
        await rm(directory, { recursive: true, force: true });
    }
});

await test('profile journey writes byte-exact retained bytes when truncation splits a multi-byte character', async () => {
    const previousProfileGame = process.env.BROWSER_PROFILE_GAME;
    process.env.BROWSER_PROFILE_GAME = 'sudoku';
    const directory = await mkdtemp(join(tmpdir(), 'browser-performance-profile-bytes-'));
    const session = endlessMultibyteTraceSession();
    try {
        await verifyPerformance(performanceArgs(fakePerformancePage(session), directory, async () => {}));
        const expected = Buffer.alloc(2048);
        for (let index = 0; index < expected.length; index++) expected[index] = [0xe2, 0x82, 0xac][index % 3];
        const artifact = await readFile(join(directory, 'sudoku-solo-profile-trace-partial.json'));
        assert.equal(artifact.length, 2048);
        assert.deepEqual(artifact, expected);
        assert.equal(artifact[2046], 0xe2);
        assert.equal(artifact[2047], 0x82);
        const profile = JSON.parse(await readFile(join(directory, 'sudoku-solo-profile.json'), 'utf8'));
        assert.equal(profile.journeyStatus, 'complete');
        assert.equal(profile.trace.status, 'truncated');
        assert.equal(profile.trace.partial, true);
        assert.equal(profile.trace.retainedBytes, 2048);
        assert.equal(profile.trace.rawTraceFile, 'sudoku-solo-profile-trace-partial.json');
        assert.equal(profile.trace.summary, null);
    } finally {
        if (previousProfileGame === undefined) delete process.env.BROWSER_PROFILE_GAME;
        else process.env.BROWSER_PROFILE_GAME = previousProfileGame;
        await rm(directory, { recursive: true, force: true });
    }
});

await test('failed profile rewrite preserves the pending profile and leaves no temp file', async () => {
    const previousProfileGame = process.env.BROWSER_PROFILE_GAME;
    process.env.BROWSER_PROFILE_GAME = 'sudoku';
    let directory = null;
    let run = null;
    const gate = deferred();
    try {
        directory = await mkdtemp(join(tmpdir(), 'browser-performance-profile-atomic-'));
        const session = fakeTraceSession(
            traceChunks({ traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] }),
        );
        run = verifyPerformance(performanceArgs(fakePerformancePage(session), directory, () => gate.promise));
        run.catch(() => {});
        const pending = await waitForPendingProfile(directory);
        assert.equal(pending.journeyStatus, 'pending');
        await chmod(directory, 0o500);
        const failure = new Error('verify failed after pending');
        gate.reject(failure);
        await assert.rejects(run, (error) => {
            assert.equal(error, failure);
            return true;
        });
        await chmod(directory, 0o700);
        const preserved = JSON.parse(await readFile(join(directory, 'sudoku-solo-profile.json'), 'utf8'));
        assert.equal(preserved.journeyStatus, 'pending');
        assert.ok(existsSync(join(directory, 'sudoku-solo-profile-trace.json')));
        const entries = await readdir(directory);
        assert.ok(!entries.some((entry) => entry.includes('.tmp-')));
    } finally {
        gate.reject(new Error('test cleanup'));
        if (previousProfileGame === undefined) delete process.env.BROWSER_PROFILE_GAME;
        else process.env.BROWSER_PROFILE_GAME = previousProfileGame;
        if (directory !== null) {
            await chmod(directory, 0o700).catch(() => {});
            await rm(directory, { recursive: true, force: true });
        }
        if (run !== null) await run.catch(() => {});
    }
});

await test('profile journey writes failed diagnostics promptly when sampling fails and verify never settles', async () => {
    const previousProfileGame = process.env.BROWSER_PROFILE_GAME;
    process.env.BROWSER_PROFILE_GAME = 'sudoku';
    let directory = null;
    try {
        directory = await mkdtemp(join(tmpdir(), 'browser-performance-profile-samplefail-'));
        const session = fakeTraceSession(
            traceChunks({ traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] }),
        );
        await assert.rejects(
            verifyPerformance(
                performanceArgs(
                    fakePerformancePage(session, { failSampling: true }),
                    directory,
                    () => new Promise(() => {}),
                ),
            ),
            /sampling broke/,
        );
        assert.equal(existsSync(join(directory, 'sudoku-solo-performance.json')), false);
        const profile = JSON.parse(await readFile(join(directory, 'sudoku-solo-profile.json'), 'utf8'));
        assert.equal(profile.journeyStatus, 'failed');
        assert.equal(profile.sample, null);
        assert.equal(profile.trace.status, 'complete');
        assert.match(profile.errors.join('\n'), /sampling broke/);
    } finally {
        if (previousProfileGame === undefined) delete process.env.BROWSER_PROFILE_GAME;
        else process.env.BROWSER_PROFILE_GAME = previousProfileGame;
        if (directory !== null) await rm(directory, { recursive: true, force: true });
    }
});

await test('profile journey stops sampling promptly on an early falsy verify failure', async () => {
    const previousProfileGame = process.env.BROWSER_PROFILE_GAME;
    process.env.BROWSER_PROFILE_GAME = 'sudoku';
    let directory = null;
    try {
        directory = await mkdtemp(join(tmpdir(), 'browser-performance-profile-earlyfail-'));
        const session = fakeTraceSession(
            traceChunks({ traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] }),
        );
        const page = fakePerformancePage(session);
        await assert.rejects(verifyPerformance(performanceArgs(page, directory, () => Promise.reject(0))), (error) => {
            assert.equal(error, 0);
            return true;
        });
        await waitFor(() => page.completedSampleChunks >= 1, 'first sampling chunk to complete');
        await flushTicks();
        assert.equal(page.startedSampleChunks, 1);
        assert.equal(page.completedSampleChunks, 1);
        assert.equal(existsSync(join(directory, 'sudoku-solo-performance.json')), false);
        const profile = JSON.parse(await readFile(join(directory, 'sudoku-solo-profile.json'), 'utf8'));
        assert.equal(profile.journeyStatus, 'failed');
        assert.equal(profile.sample, null);
        assert.match(profile.errors.join('\n'), /Journey failed: 0/);
    } finally {
        if (previousProfileGame === undefined) delete process.env.BROWSER_PROFILE_GAME;
        else process.env.BROWSER_PROFILE_GAME = previousProfileGame;
        if (directory !== null) await rm(directory, { recursive: true, force: true });
    }
});

await test('profile journey writes early-failure diagnostics without sampling end visibility', async () => {
    const previousProfileGame = process.env.BROWSER_PROFILE_GAME;
    process.env.BROWSER_PROFILE_GAME = 'sudoku';
    let directory = null;
    try {
        directory = await mkdtemp(join(tmpdir(), 'browser-performance-profile-hungvis-'));
        const session = fakeTraceSession(
            traceChunks({ traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] }),
        );
        const page = fakePerformancePage(session, { hangEndVisibility: true });
        await assert.rejects(
            verifyPerformance(
                performanceArgs(page, directory, async () => {
                    throw new Error('verify failed early');
                }),
            ),
            /verify failed early/,
        );
        await waitFor(() => page.completedSampleChunks >= 1, 'first sampling chunk to complete');
        await flushTicks();
        assert.equal(page.startedSampleChunks, 1);
        assert.equal(page.completedSampleChunks, 1);
        assert.equal(page.visibilityEvaluateCount, 1);
        assert.equal(existsSync(join(directory, 'sudoku-solo-performance.json')), false);
        const profile = JSON.parse(await readFile(join(directory, 'sudoku-solo-profile.json'), 'utf8'));
        assert.equal(profile.journeyStatus, 'failed');
        assert.equal(profile.sample, null);
        assert.equal(profile.visibility.end, null);
        assert.match(profile.errors.join('\n'), /verify failed early/);
    } finally {
        if (previousProfileGame === undefined) delete process.env.BROWSER_PROFILE_GAME;
        else process.env.BROWSER_PROFILE_GAME = previousProfileGame;
        if (directory !== null) await rm(directory, { recursive: true, force: true });
    }
});
