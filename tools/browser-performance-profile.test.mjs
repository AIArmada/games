import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import {
    collectHostProfile,
    collectTestRevision,
    diagnosticDecision,
    isSudokuDomFloorFailure,
    parseCgroupCpuMax,
    parseCpuInfo,
    parseLoadavg,
    parsePerformanceReport,
    resolveProfileSlug,
    runWithBrowserTrace,
    samplePageVisibility,
    sudokuDomFloorFailureFromText,
    summarizeTrace,
    TRACE_CATEGORIES,
} from './browser-performance-profile.mjs';
import { MIN_FRAME_INTERVALS } from './browser-performance.mjs';

const execFileAsync = promisify(execFile);

const passingReport = {
    id: 'sudoku',
    mode: 'solo',
    playableMs: 500,
    frames: MIN_FRAME_INTERVALS,
    medianFrameMs: 17,
    p95FrameMs: 34,
    peakHeapBytes: 2 ** 26,
    chromium: 'fake',
    width: 1280,
    height: 900,
};

function fakeCdp({
    chunks = [],
    startError = null,
    readError = null,
    omitComplete = false,
    completeStream = 'handle-1',
    hangRead = false,
    dataLossOccurred = false,
    closeError = null,
    detachError = null,
    hangClose = false,
} = {}) {
    const handlers = {};
    const calls = [];
    const remaining = [...chunks];
    return {
        calls,
        on(event, callback) {
            (handlers[event] ??= []).push(callback);
            calls.push(['on', event]);
        },
        off(event, callback) {
            const registered = handlers[event] ?? [];
            handlers[event] = registered.filter((candidate) => candidate !== callback);
            calls.push(['off', event]);
        },
        async send(method, params) {
            calls.push(['send', method, params]);
            if (method === 'Tracing.start') {
                if (startError) throw startError;
                return {};
            }
            if (method === 'Tracing.end') {
                for (const callback of handlers['Tracing.dataCollected'] ?? [])
                    callback({ value: [{ name: 'RunTask', pid: 9, tid: 9, dur: 999000 }] });
                if (!omitComplete) {
                    const event = { dataLossOccurred, traceFormat: 'json', streamCompression: 'none' };
                    if (completeStream !== null) event.stream = completeStream;
                    for (const callback of handlers['Tracing.tracingComplete'] ?? []) callback(event);
                }
                return {};
            }
            if (method === 'IO.read') {
                if (hangRead) return new Promise(() => {});
                if (readError) throw readError;
                return remaining.shift() ?? { data: '', eof: true };
            }
            if (method === 'IO.close') {
                if (hangClose) return new Promise(() => {});
                if (closeError) throw closeError;
                return {};
            }
            throw new Error(`Unexpected CDP method: ${method}`);
        },
        async detach() {
            calls.push(['detach']);
            if (detachError) throw detachError;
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

await test('profile slug is opt-in, matches the selected cartridge and stays local', () => {
    assert.equal(resolveProfileSlug(undefined, 'sudoku', 'http://127.0.0.1:8000/play/sudoku'), null);
    assert.equal(resolveProfileSlug('', 'sudoku', 'http://127.0.0.1:8000/play/sudoku'), null);
    assert.equal(resolveProfileSlug('sudoku', 'sudoku', 'http://127.0.0.1:8000/play/sudoku'), 'sudoku');
    assert.equal(resolveProfileSlug('sudoku', 'sudoku', 'http://localhost:8000/play/sudoku'), 'sudoku');
    assert.throws(() => resolveProfileSlug('sudoku', 'treasure-island', 'http://127.0.0.1:8000/play/treasure-island'));
    assert.throws(() => resolveProfileSlug('sudoku', 'sudoku', 'https://example.com/play/sudoku'));
    assert.throws(() => resolveProfileSlug('sudoku', 'sudoku', 'not a url'));
});

await test('visibility sampling times out a hung evaluation and swallows its late rejection', async () => {
    const hung = await samplePageVisibility({ evaluate: () => new Promise(() => {}) }, { timeoutMs: 20 });
    assert.equal(hung.visibilityState, null);
    assert.equal(hung.hidden, null);
    assert.match(hung.error, /Page visibility sampling timed out after 20 ms/);

    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
        const late = await samplePageVisibility(
            {
                evaluate: () =>
                    new Promise((_, reject) => setTimeout(() => reject(new Error('late boom')), 30)),
            },
            { timeoutMs: 5 },
        );
        assert.match(late.error, /Page visibility sampling timed out after 5 ms/);
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.deepEqual(unhandled, []);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }
});

await test('trace summary aggregates only watched events by name and thread', () => {
    const summary = summarizeTrace({
        traceEvents: [
            { name: 'RunTask', pid: 1, tid: 2, dur: 2000 },
            { name: 'RunTask', pid: 1, tid: 2, dur: 1000 },
            { name: 'Paint', pid: 1, tid: 3, dur: 500 },
            { name: 'Layout', pid: 1, tid: 2 },
            { name: 'Other', pid: 1, tid: 2, dur: 9999 },
        ],
    });
    assert.equal(summary.totalEvents, 5);
    assert.deepEqual(
        summary.watched.map((event) => event.name),
        ['Layout', 'Paint', 'RunTask'],
    );
    assert.deepEqual(
        summary.watched.find((event) => event.name === 'RunTask'),
        {
            name: 'RunTask',
            count: 2,
            totalDurationMs: 3,
            threads: { '1:2': { count: 2, totalDurationMs: 3 } },
        },
    );
    assert.deepEqual(
        summary.watched.find((event) => event.name === 'Layout'),
        {
            name: 'Layout',
            count: 1,
            totalDurationMs: 0,
            threads: { '1:2': { count: 1, totalDurationMs: 0 } },
        },
    );
    assert.throws(() => summarizeTrace({}), TypeError);
    assert.equal(
        TRACE_CATEGORIES,
        'devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing,cc,gpu,v8',
    );
});

await test('host profile parsers stay bounded and tolerate unreadable files', async () => {
    assert.deepEqual(parseCpuInfo('processor\t: 0\nmodel name\t: Fake CPU\nprocessor\t: 1\nmodel name\t: Fake CPU\n'), {
        model: 'Fake CPU',
        models: ['Fake CPU'],
        processorCount: 2,
    });
    assert.deepEqual(parseLoadavg('1.00 1.50 2.00 3/400 999'), {
        load1: 1,
        load5: 1.5,
        load15: 2,
        runningTasks: 3,
        totalTasks: 400,
    });
    assert.equal(parseLoadavg('garbage'), null);
    assert.deepEqual(parseCgroupCpuMax('max 100000'), { quota: 'max', periodUs: 100000 });
    assert.deepEqual(parseCgroupCpuMax('50000 100000'), { quota: 50000, periodUs: 100000 });
    const missing = await collectHostProfile(async (path) => {
        throw new Error(`missing ${path}`);
    });
    assert.equal(missing.cpuinfo, null);
    assert.equal(missing.loadavg, null);
    assert.equal(missing.cgroupCpu, null);
    assert.equal(missing.errors.length, 5);
    const host = await collectHostProfile(async (path) => {
        const files = {
            '/proc/cpuinfo': 'processor\t: 0\nmodel name\t: Fake CPU\n',
            '/proc/loadavg': '0.50 0.25 0.10 1/100 42\n',
            '/sys/fs/cgroup/cpu.max': 'max 100000\n',
        };
        if (path in files) return files[path];
        throw new Error(`missing ${path}`);
    });
    assert.equal(host.cpuinfo.model, 'Fake CPU');
    assert.equal(host.loadavg.load1, 0.5);
    assert.deepEqual(host.cgroupCpu, { quota: 'max', periodUs: 100000 });
});

await test('test revision prefers the diagnostic env, then CI, then git', async () => {
    assert.deepEqual(
        await collectTestRevision({ env: { BROWSER_PROFILE_SHA: 'a'.repeat(40), GITHUB_SHA: 'b'.repeat(40) } }),
        {
            sha: 'a'.repeat(40),
            source: 'BROWSER_PROFILE_SHA',
            error: null,
        },
    );
    assert.deepEqual(await collectTestRevision({ env: { GITHUB_SHA: 'b'.repeat(40) } }), {
        sha: 'b'.repeat(40),
        source: 'GITHUB_SHA',
        error: null,
    });
    assert.deepEqual(await collectTestRevision({ env: {}, execGit: async () => `${'c'.repeat(40)}\n` }), {
        sha: 'c'.repeat(40),
        source: 'git rev-parse HEAD',
        error: null,
    });
    const failed = await collectTestRevision({
        env: {},
        execGit: async () => {
            throw new Error('no git');
        },
    });
    assert.equal(failed.sha, null);
    assert.match(failed.error, /no git/);
    const invalidProfile = await collectTestRevision({
        env: { BROWSER_PROFILE_SHA: 'not-a-sha; rm -rf /', GITHUB_SHA: 'b'.repeat(40) },
    });
    assert.equal(invalidProfile.sha, 'b'.repeat(40));
    assert.equal(invalidProfile.source, 'GITHUB_SHA');
    assert.match(invalidProfile.error, /Ignored invalid BROWSER_PROFILE_SHA/);
    const invalidBoth = await collectTestRevision({
        env: { BROWSER_PROFILE_SHA: 'xyz', GITHUB_SHA: 'also-not-a-sha' },
        execGit: async () => `${'d'.repeat(40)}\n`,
    });
    assert.equal(invalidBoth.sha, 'd'.repeat(40));
    assert.equal(invalidBoth.source, 'git rev-parse HEAD');
    assert.match(invalidBoth.error, /Ignored invalid BROWSER_PROFILE_SHA/);
    assert.match(invalidBoth.error, /Ignored invalid GITHUB_SHA/);
});

await test('Sudoku DOM floor detection requires the median to be the sole gate failure', () => {
    assert.equal(isSudokuDomFloorFailure(passingReport), false);
    assert.equal(isSudokuDomFloorFailure({ ...passingReport, medianFrameMs: 50 }), true);
    assert.equal(isSudokuDomFloorFailure({ ...passingReport, medianFrameMs: 35 }), true);
    for (const medianFrameMs of [NaN, undefined, -1, 0, 1000 / 30 + 1])
        assert.equal(isSudokuDomFloorFailure({ ...passingReport, medianFrameMs }), false);
    const reportWithoutMedian = { ...passingReport };
    delete reportWithoutMedian.medianFrameMs;
    assert.equal(isSudokuDomFloorFailure(reportWithoutMedian), false);
    assert.equal(isSudokuDomFloorFailure({ ...passingReport, medianFrameMs: 50, playableMs: 30001 }), false);
    assert.equal(isSudokuDomFloorFailure({ ...passingReport, id: 'treasure-island', medianFrameMs: 50 }), false);
    assert.equal(isSudokuDomFloorFailure({ ...passingReport, mode: 'local-duel', medianFrameMs: 50 }), false);
    assert.equal(isSudokuDomFloorFailure(null), false);
    assert.equal(parsePerformanceReport('not json'), null);
    assert.equal(parsePerformanceReport('[]'), null);
    assert.equal(sudokuDomFloorFailureFromText(JSON.stringify({ ...passingReport, medianFrameMs: 50 })), true);
    assert.equal(sudokuDomFloorFailureFromText('not json'), false);
    assert.equal(sudokuDomFloorFailureFromText(undefined), false);
});

await test('diagnostic decision preserves the original outcome and never runs on success', () => {
    const floorText = JSON.stringify({ ...passingReport, medianFrameMs: 50 });
    assert.deepEqual(diagnosticDecision({ originalExitCode: 0, reportText: floorText }), {
        runDiagnostic: false,
        reason: 'original-success',
    });
    assert.deepEqual(diagnosticDecision({ originalExitCode: 1, reportText: floorText }), {
        runDiagnostic: true,
        reason: 'sudoku-dom-floor',
    });
    assert.deepEqual(diagnosticDecision({ originalExitCode: 1, reportText: JSON.stringify(passingReport) }), {
        runDiagnostic: false,
        reason: 'not-sudoku-dom-floor',
    });
    assert.deepEqual(diagnosticDecision({ originalExitCode: 1, reportText: undefined }), {
        runDiagnostic: false,
        reason: 'not-sudoku-dom-floor',
    });
});

await test('floor-check CLI exits zero only for a Sudoku DOM floor failure', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'browser-profile-'));
    t.after(async () => {
        await rm(directory, { recursive: true, force: true });
    });
    const script = join(process.cwd(), 'tools/browser-performance-profile.mjs');
    const floorPath = join(directory, 'sudoku-solo-performance.json');
    await writeFile(floorPath, JSON.stringify({ ...passingReport, medianFrameMs: 50 }));
    const detected = await execFileAsync(process.execPath, [script, 'check-sudoku-dom-floor', floorPath]);
    assert.match(detected.stdout, /"diagnostic":true/);
    const passingPath = join(directory, 'passing.json');
    await writeFile(passingPath, JSON.stringify(passingReport));
    await assert.rejects(execFileAsync(process.execPath, [script, 'check-sudoku-dom-floor', passingPath]), (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stdout, /"diagnostic":false/);
        assert.match(error.stdout, /not-sudoku-dom-floor/);
        return true;
    });
    await assert.rejects(
        execFileAsync(process.execPath, [script, 'check-sudoku-dom-floor', join(directory, 'missing.json')]),
        (error) => {
            assert.equal(error.code, 1);
            assert.match(error.stdout, /missing-artifact/);
            return true;
        },
    );
});

await test('trace runner drains a bounded stream and always closes handles and detaches', async () => {
    const trace = {
        traceEvents: [
            { name: 'RunTask', pid: 1, tid: 2, dur: 1500 },
            { name: 'Paint', pid: 1, tid: 3, dur: 500 },
        ],
    };
    const cdp = fakeCdp({ chunks: traceChunks(trace) });
    const outcome = await runWithBrowserTrace({ page: {}, run: async () => 'journey', createSession: async () => cdp });
    assert.equal(outcome.result, 'journey');
    assert.equal(outcome.failed, false);
    assert.equal(outcome.error, null);
    assert.deepEqual(outcome.errors, []);
    assert.equal(outcome.trace.rawText, JSON.stringify(trace));
    assert.deepEqual(outcome.trace.rawBytes, Buffer.from(JSON.stringify(trace), 'utf8'));
    assert.equal(outcome.trace.status, 'complete');
    assert.equal(outcome.trace.streamCount, 1);
    assert.equal(outcome.trace.retainedBytes, Buffer.byteLength(JSON.stringify(trace)));
    assert.deepEqual(outcome.trace.complete, {
        dataLossOccurred: false,
        hasStream: true,
        traceFormat: 'json',
        streamCompression: 'none',
    });
    assert.equal(outcome.trace.truncated, false);
    assert.deepEqual(
        outcome.trace.summary.watched.find((event) => event.name === 'RunTask'),
        {
            name: 'RunTask',
            count: 1,
            totalDurationMs: 1.5,
            threads: { '1:2': { count: 1, totalDurationMs: 1.5 } },
        },
    );
    const start = cdp.calls.find((call) => call[1] === 'Tracing.start');
    assert.equal(start[2].transferMode, 'ReturnAsStream');
    assert.equal(start[2].categories, TRACE_CATEGORIES);
    const closeIndex = cdp.calls.findIndex(
        (call) => call[0] === 'send' && call[1] === 'IO.close' && call[2].handle === 'handle-1',
    );
    const detachIndex = cdp.calls.findIndex((call) => call[0] === 'detach');
    const offIndex = cdp.calls.findIndex((call) => call[0] === 'off' && call[1] === 'Tracing.tracingComplete');
    const tracingEndIndex = cdp.calls.findIndex((call) => call[0] === 'send' && call[1] === 'Tracing.end');
    assert.ok(closeIndex >= 0 && detachIndex > closeIndex);
    assert.ok(offIndex >= 0 && offIndex < detachIndex);
    assert.equal(cdp.calls.filter((call) => call[0] === 'detach').length, 1);
    assert.ok(tracingEndIndex >= 0 && detachIndex > tracingEndIndex);
});

await test('trace runner preserves the journey error and detaches after a journey failure', async () => {
    const failure = new Error('journey failed');
    const cdp = fakeCdp({ chunks: traceChunks({ traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] }) });
    const outcome = await runWithBrowserTrace({
        page: {},
        run: async () => {
            throw failure;
        },
        createSession: async () => cdp,
    });
    assert.equal(outcome.failed, true);
    assert.equal(outcome.error, failure);
    assert.equal(outcome.result, null);
    assert.equal(outcome.trace.status, 'complete');
    assert.equal(outcome.trace.summary.watched[0].name, 'RunTask');
    assert.ok(cdp.calls.some((call) => call[0] === 'detach'));
    assert.ok(cdp.calls.some((call) => call[1] === 'IO.close'));
});

await test('trace runner reports start, truncation and drain failures without inventing a summary', async () => {
    const startCdp = fakeCdp({ startError: new Error('cannot start') });
    const started = await runWithBrowserTrace({ page: {}, run: async () => 42, createSession: async () => startCdp });
    assert.equal(started.result, 42);
    assert.equal(started.error, null);
    assert.match(started.errors[0], /Tracing start failed/);
    assert.equal(started.trace.status, 'not-started');
    assert.equal(started.trace.summary, null);
    assert.equal(started.trace.rawText, null);
    assert.equal(started.trace.rawBytes, null);
    assert.ok(startCdp.calls.some((call) => call[0] === 'detach'));
    assert.ok(!startCdp.calls.some((call) => call[1] === 'Tracing.end'));

    const truncatedCdp = fakeCdp({
        chunks: [
            { data: '12345678901', eof: false },
            { data: '', eof: true },
        ],
    });
    const truncated = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => truncatedCdp,
        maxTraceBytes: 10,
    });
    assert.equal(truncated.trace.status, 'truncated');
    assert.equal(truncated.trace.truncated, true);
    assert.equal(truncated.trace.streamedBytes, 11);
    assert.equal(truncated.trace.retainedBytes, 10);
    assert.equal(truncated.trace.rawText, null);
    assert.deepEqual(truncated.trace.rawBytes, Buffer.from('1234567890', 'utf8'));
    assert.equal(truncated.trace.summary, null);
    assert.equal(truncated.trace.parseError, null);
    assert.ok(truncatedCdp.calls.some((call) => call[0] === 'detach'));

    const readCdp = fakeCdp({ readError: new Error('stream broke') });
    const drained = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => readCdp,
    });
    assert.match(drained.errors.join('\n'), /IO\.read failed: stream broke/);
    assert.equal(drained.trace.status, 'incomplete');
    assert.equal(drained.trace.summary, null);
    assert.equal(drained.trace.rawText, null);
    assert.equal(drained.trace.rawBytes, null);
    assert.ok(readCdp.calls.some((call) => call[0] === 'detach'));
});

await test('trace runner retains only the bounded prefix when a chunk straddles or exceeds the cap', async () => {
    const straddleCdp = fakeCdp({
        chunks: [
            { data: '123456', eof: false },
            { data: '7890ABCDEF', eof: false },
            { data: 'must-not-be-read', eof: true },
        ],
    });
    const straddled = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => straddleCdp,
        maxTraceBytes: 10,
    });
    assert.equal(straddled.trace.status, 'truncated');
    assert.equal(straddled.trace.truncated, true);
    assert.equal(straddled.trace.streamedBytes, 16);
    assert.equal(straddled.trace.retainedBytes, 10);
    assert.equal(straddled.trace.rawText, null);
    assert.deepEqual(straddled.trace.rawBytes, Buffer.from('1234567890', 'utf8'));
    assert.equal(straddled.trace.summary, null);
    assert.equal(straddled.trace.parseError, null);
    assert.equal(straddleCdp.calls.filter((call) => call[1] === 'IO.read').length, 2);
    assert.ok(straddleCdp.calls.some((call) => call[0] === 'detach'));

    const overCapCdp = fakeCdp({ chunks: [{ data: '0123456789XYZ', eof: true }] });
    const overCap = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => overCapCdp,
        maxTraceBytes: 10,
    });
    assert.equal(overCap.trace.status, 'truncated');
    assert.equal(overCap.trace.streamedBytes, 13);
    assert.equal(overCap.trace.retainedBytes, 10);
    assert.equal(overCap.trace.rawText, null);
    assert.deepEqual(overCap.trace.rawBytes, Buffer.from('0123456789', 'utf8'));
    assert.equal(overCap.trace.summary, null);
    assert.ok(overCapCdp.calls.some((call) => call[0] === 'detach'));

    const trace = { traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] };
    const exactBytes = Buffer.byteLength(JSON.stringify(trace));
    const exactCdp = fakeCdp({ chunks: traceChunks(trace) });
    const exact = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => exactCdp,
        maxTraceBytes: exactBytes,
    });
    assert.equal(exact.trace.status, 'complete');
    assert.equal(exact.trace.truncated, false);
    assert.equal(exact.trace.retainedBytes, exactBytes);
    assert.equal(exact.trace.streamedBytes, exactBytes);
    assert.equal(exact.trace.rawText, JSON.stringify(trace));
    assert.deepEqual(exact.trace.rawBytes, Buffer.from(JSON.stringify(trace), 'utf8'));
    assert.equal(exact.trace.summary.watched[0].name, 'RunTask');
});

await test('trace runner keeps exact bytes when the cap splits a multi-byte character in a base64 chunk', async () => {
    const fullBytes = Buffer.concat([
        Buffer.from('{"x":"', 'utf8'),
        Buffer.from([0xe2, 0x82, 0xac]),
        Buffer.from('"}', 'utf8'),
    ]);
    const cdp = fakeCdp({
        chunks: [{ data: fullBytes.toString('base64'), base64Encoded: true, eof: false }],
    });
    const outcome = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => cdp,
        maxTraceBytes: 8,
    });
    assert.equal(outcome.trace.status, 'truncated');
    assert.equal(outcome.trace.streamedBytes, fullBytes.length);
    assert.equal(outcome.trace.retainedBytes, 8);
    assert.equal(outcome.trace.rawBytes.length, 8);
    assert.deepEqual(outcome.trace.rawBytes, fullBytes.subarray(0, 8));
    assert.equal(outcome.trace.rawBytes[6], 0xe2);
    assert.equal(outcome.trace.rawBytes[7], 0x82);
    assert.equal(outcome.trace.rawText, null);
    assert.equal(outcome.trace.summary, null);
    assert.equal(outcome.trace.parseError, null);
});

await test('trace runner tags a falsy journey rejection as failed with the exact reason', async () => {
    const cdp = fakeCdp({ chunks: traceChunks({ traceEvents: [] }) });
    const outcome = await runWithBrowserTrace({
        page: {},
        run: () => Promise.reject(0),
        createSession: async () => cdp,
    });
    assert.equal(outcome.failed, true);
    assert.equal(outcome.error, 0);
    assert.equal(outcome.result, null);
});

await test('trace runner bounds stream reads and still closes the handle and detaches', async () => {
    const cdp = fakeCdp({
        chunks: Array.from({ length: 1030 }, () => ({ data: 'x', eof: false })),
    });
    const outcome = await runWithBrowserTrace({ page: {}, run: async () => 'journey', createSession: async () => cdp });
    assert.equal(outcome.trace.status, 'truncated');
    assert.equal(outcome.trace.truncated, true);
    assert.match(outcome.errors.join('\n'), /bounded read count/);
    assert.equal(outcome.trace.retainedBytes, 1024);
    assert.equal(outcome.trace.rawBytes.length, 1024);
    assert.equal(outcome.trace.summary, null);
    assert.ok(cdp.calls.some((call) => call[1] === 'IO.close'));
    assert.ok(cdp.calls.some((call) => call[0] === 'detach'));
});

await test('trace runner reports a complete invalid UTF-8 stream as unparseable with exact bytes', async () => {
    const bytes = Buffer.from([0xff, 0xfe, 0x41, 0x42]);
    const cdp = fakeCdp({
        chunks: [
            { data: bytes.toString('base64'), base64Encoded: true, eof: false },
            { data: '', eof: true },
        ],
    });
    const outcome = await runWithBrowserTrace({ page: {}, run: async () => 'journey', createSession: async () => cdp });
    assert.equal(outcome.trace.status, 'unparseable');
    assert.equal(outcome.trace.truncated, false);
    assert.equal(outcome.trace.retainedBytes, bytes.length);
    assert.deepEqual(outcome.trace.rawBytes, bytes);
    assert.equal(outcome.trace.rawText, null);
    assert.equal(outcome.trace.summary, null);
    assert.ok(outcome.trace.parseError);
});

await test('trace runner distinguishes empty and incomplete traces and bounds hung operations', async () => {
    const emptyCdp = fakeCdp({ chunks: [{ data: '', eof: true }] });
    const empty = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => emptyCdp,
    });
    assert.equal(empty.trace.status, 'empty');
    assert.equal(empty.trace.rawText, null);
    assert.equal(empty.trace.rawBytes, null);
    assert.equal(empty.trace.summary, null);
    assert.deepEqual(empty.errors, []);

    const noStreamCdp = fakeCdp({
        chunks: traceChunks({ traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] }),
        completeStream: null,
    });
    const noStream = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => noStreamCdp,
    });
    assert.equal(noStream.trace.status, 'incomplete');
    assert.match(noStream.errors.join('\n'), /did not provide a stream handle/);
    assert.equal(noStream.trace.summary, null);
    assert.equal(noStream.trace.rawText, null);
    assert.equal(noStream.trace.rawBytes, null);
    assert.ok(noStreamCdp.calls.some((call) => call[0] === 'detach'));

    const hungCompleteCdp = fakeCdp({ omitComplete: true });
    const hungComplete = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => hungCompleteCdp,
        timeoutMs: 20,
    });
    assert.equal(hungComplete.trace.status, 'incomplete');
    assert.match(hungComplete.trace.stopError, /Tracing completion timed out/);
    assert.equal(hungComplete.trace.summary, null);
    assert.ok(hungCompleteCdp.calls.some((call) => call[0] === 'detach'));

    const hungReadCdp = fakeCdp({ hangRead: true });
    const hungRead = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: async () => hungReadCdp,
        timeoutMs: 30000,
        deadlineMs: 20,
    });
    assert.equal(hungRead.trace.status, 'incomplete');
    assert.match(hungRead.errors.join('\n'), /IO\.read timed out/);
    assert.equal(hungRead.trace.summary, null);
    assert.ok(hungReadCdp.calls.some((call) => call[0] === 'detach'));
});

await test('data loss keeps partial raw labelled incomplete with no complete summary', async () => {
    const trace = { traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] };
    const cdp = fakeCdp({ chunks: traceChunks(trace), dataLossOccurred: true });
    const outcome = await runWithBrowserTrace({ page: {}, run: async () => 'journey', createSession: async () => cdp });
    assert.equal(outcome.trace.status, 'incomplete');
    assert.equal(outcome.trace.complete.dataLossOccurred, true);
    assert.equal(outcome.trace.summary, null);
    assert.equal(outcome.trace.rawText, null);
    assert.deepEqual(outcome.trace.rawBytes, Buffer.from(JSON.stringify(trace), 'utf8'));
    assert.match(outcome.errors.join('\n'), /data loss/);
    assert.ok(cdp.calls.some((call) => call[0] === 'detach'));
});

await test('an abandoned late CDP session is detached when it eventually arrives', async () => {
    let resolveSession;
    const sessionPromise = new Promise((resolve) => {
        resolveSession = resolve;
    });
    const lateSession = {
        detachCalls: 0,
        async detach() {
            this.detachCalls++;
        },
    };
    const outcome = await runWithBrowserTrace({
        page: {},
        run: async () => 'journey',
        createSession: () => sessionPromise,
        timeoutMs: 20,
    });
    assert.equal(outcome.result, 'journey');
    assert.equal(outcome.trace.status, 'not-started');
    assert.equal(lateSession.detachCalls, 0);
    resolveSession(lateSession);
    for (let attempt = 0; attempt < 5; attempt++) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(lateSession.detachCalls, 1);
});

await test('run-preserved CLI preserves the original exit across diagnostic outcomes', async (t) => {
    const directories = [];
    t.after(async () => {
        for (const directory of directories) await rm(directory, { recursive: true, force: true });
    });
    const script = join(process.cwd(), 'tools/browser-performance-profile.mjs');
    const fakeSmoke = [
        "import { mkdir, writeFile } from 'node:fs/promises';",
        'if (process.env.BROWSER_PROFILE_GAME) {',
        "    await writeFile('diagnostic-ran.txt', 'ran');",
        '    process.exit(Number(process.env.FAKE_DIAGNOSTIC_EXIT || 0));',
        '}',
        "if (process.env.FAKE_REPORT !== 'missing') {",
        "    await mkdir('browser-artifacts', { recursive: true });",
        "    const medianFrameMs = process.env.FAKE_REPORT === 'floor' ? 50 : 17;",
        "    const report = { id: 'sudoku', mode: 'solo', playableMs: 500, frames: 24, medianFrameMs,",
        "        p95FrameMs: 34, peakHeapBytes: 67108864, chromium: 'fake', width: 1280, height: 900 };",
        "    await writeFile('browser-artifacts/sudoku-solo-performance.json', JSON.stringify(report));",
        '}',
        'process.exit(Number(process.env.FAKE_ORIGINAL_EXIT || 0));',
    ].join('\n');
    async function workspace() {
        const directory = await mkdtemp(join(tmpdir(), 'browser-profile-flow-'));
        directories.push(directory);
        await mkdir(join(directory, 'tools'), { recursive: true });
        await writeFile(join(directory, 'tools/browser-smoke.mjs'), fakeSmoke);
        return directory;
    }
    async function runFlow(directory, env) {
        try {
            const { stdout } = await execFileAsync(process.execPath, [script, 'run-preserved'], {
                cwd: directory,
                env: { ...process.env, ...env },
            });
            return { code: 0, stdout };
        } catch (error) {
            return { code: error.code, stdout: error.stdout ?? '' };
        }
    }
    async function diagnosticRan(directory) {
        try {
            await readFile(join(directory, 'diagnostic-ran.txt'), 'utf8');
            return true;
        } catch {
            return false;
        }
    }

    const floorDir = await workspace();
    const floor = await runFlow(floorDir, { FAKE_ORIGINAL_EXIT: '7', FAKE_REPORT: 'floor', FAKE_DIAGNOSTIC_EXIT: '0' });
    assert.equal(floor.code, 7);
    assert.equal(await diagnosticRan(floorDir), true);
    assert.match(floor.stdout, /preserving original status 7/);

    const floorFailDir = await workspace();
    const floorFail = await runFlow(floorFailDir, {
        FAKE_ORIGINAL_EXIT: '7',
        FAKE_REPORT: 'floor',
        FAKE_DIAGNOSTIC_EXIT: '3',
    });
    assert.equal(floorFail.code, 7);
    assert.equal(await diagnosticRan(floorFailDir), true);

    const passingDir = await workspace();
    const passing = await runFlow(passingDir, { FAKE_ORIGINAL_EXIT: '7', FAKE_REPORT: 'passing' });
    assert.equal(passing.code, 7);
    assert.equal(await diagnosticRan(passingDir), false);

    const missingDir = await workspace();
    const missing = await runFlow(missingDir, { FAKE_ORIGINAL_EXIT: '9', FAKE_REPORT: 'missing' });
    assert.equal(missing.code, 9);
    assert.equal(await diagnosticRan(missingDir), false);

    const successDir = await workspace();
    const success = await runFlow(successDir, { FAKE_ORIGINAL_EXIT: '0', FAKE_REPORT: 'floor' });
    assert.equal(success.code, 0);
    assert.equal(await diagnosticRan(successDir), false);
});

await test('exhausted drain handles rejecting cleanup and never starts expired operations', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
        const cdp = fakeCdp({
            hangRead: true,
            closeError: new Error('close broke'),
            detachError: new Error('detach broke'),
        });
        const outcome = await runWithBrowserTrace({
            page: {},
            run: async () => 'journey',
            createSession: async () => cdp,
            timeoutMs: 30000,
            deadlineMs: 20,
        });
        assert.equal(outcome.trace.status, 'incomplete');
        assert.match(outcome.errors.join('\n'), /IO\.read timed out/);
        assert.match(outcome.errors.join('\n'), /IO\.close failed: close broke/);
        assert.match(outcome.errors.join('\n'), /CDP detach failed: detach broke/);

        const expiredCdp = fakeCdp({});
        const expired = await runWithBrowserTrace({
            page: {},
            run: async () => 'journey',
            createSession: async () => expiredCdp,
            timeoutMs: 1000,
            deadlineMs: 0,
        });
        assert.equal(expired.trace.status, 'incomplete');
        assert.match(expired.errors.join('\n'), /exceeded the global trace deadline/);
        assert.ok(!expiredCdp.calls.some((call) => call[1] === 'Tracing.end'));
        assert.ok(!expiredCdp.calls.some((call) => call[0] === 'detach'));

        for (let attempt = 0; attempt < 5; attempt++) await new Promise((resolve) => setTimeout(resolve, 0));
        assert.deepEqual(unhandled, []);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }
});

await test('hung IO.close is capped at half the remaining cleanup budget and detach still runs once', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
        const trace = { traceEvents: [{ name: 'RunTask', pid: 1, tid: 2, dur: 1000 }] };
        const cdp = fakeCdp({ chunks: traceChunks(trace), hangClose: true });
        const outcome = await runWithBrowserTrace({
            page: {},
            run: async () => 'journey',
            createSession: async () => cdp,
            timeoutMs: 30000,
            deadlineMs: 1000,
        });
        assert.equal(outcome.result, 'journey');
        assert.equal(outcome.error, null);
        assert.match(outcome.errors.join('\n'), /IO\.close timed out/);
        assert.equal(
            cdp.calls.filter((call) => call[0] === 'send' && call[1] === 'IO.close' && call[2].handle === 'handle-1')
                .length,
            1,
        );
        assert.equal(cdp.calls.filter((call) => call[0] === 'detach').length, 1);
        assert.equal(outcome.trace.summary.watched[0].name, 'RunTask');
        for (let attempt = 0; attempt < 5; attempt++) await new Promise((resolve) => setTimeout(resolve, 0));
        assert.deepEqual(unhandled, []);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }
});
