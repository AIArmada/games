import assert from 'node:assert/strict';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readSudokuRasterExperimentVariant } from './sudoku-raster-experiment.mjs';

let profileWriteSequence = 0;

export const MIN_FRAME_INTERVALS = 24;

export function checkPerformance({ playableMs, frames, medianFrameMs, p95FrameMs, peakHeapBytes }, renderer) {
    assert.ok(Number.isInteger(frames) && frames >= MIN_FRAME_INTERVALS, 'Insufficient browser frame measurements');
    for (const value of [playableMs, medianFrameMs, p95FrameMs, peakHeapBytes])
        assert.ok(Number.isFinite(value) && value > 0, 'Missing browser measurement');
    assert.ok(playableMs <= 30000, 'Time to playable exceeded 30 seconds');
    assert.ok(medianFrameMs <= (renderer === 'webgl2' ? 200 : 1000 / 30 + 1), 'Frame rate below Chromium test floor');
    assert.ok(peakHeapBytes <= 512 * 1024 ** 2, 'JavaScript heap exceeded 512 MiB');
}

// Diagnostic-only #132 experiment marks. The token guard keeps a mark in the
// exact document that produced the sampling chunk; a journey reload landing
// first records applied=false below instead of marking the wrong document.
async function applySudokuRasterMark(page, { token, startTime, kind }) {
    if (!token || !Number.isFinite(startTime))
        return {
            name: null,
            applied: false,
            startTime: Number.isFinite(startTime) ? startTime : null,
            documentToken: token ?? null,
            error: 'missing-document-token-or-frame-time',
        };
    const name = 'sudoku-raster:' + token + ':' + kind;
    try {
        const applied = await page.evaluate(
            ({ name, startTime, token }) => {
                if (window.__sudokuRasterExperimentDocToken !== token) return false;
                performance.clearMarks(name);
                performance.mark(name, { startTime });
                return true;
            },
            { name, startTime, token },
        );
        return {
            name,
            applied: applied === true,
            startTime,
            documentToken: token,
            error: applied === true ? null : 'document-changed-before-mark',
        };
    } catch (error) {
        return {
            name,
            applied: false,
            startTime,
            documentToken: token,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

export function createTracedJourney({ sampleFrames, verify }) {
    let sequence = 0;
    let sampleOutcome = null;
    let verifyOutcome = null;
    let verifyCompletion = null;
    let sampleCompletion = null;
    let firstFailureSignal = null;
    let signalFirstFailure = null;
    const noteFailure = () => {
        if (signalFirstFailure !== null) {
            const signal = signalFirstFailure;
            signalFirstFailure = null;
            signal();
        }
    };
    const firstFailure = () => {
        const failures = [sampleOutcome, verifyOutcome]
            .filter((outcome) => outcome !== null && !outcome.ok)
            .sort((left, right) => left.order - right.order);
        return failures[0] ?? null;
    };
    const runTraced = async () => {
        if (verifyCompletion === null) {
            firstFailureSignal = new Promise((resolve) => {
                signalFirstFailure = resolve;
            });
            let verifyPromise;
            try {
                verifyPromise = Promise.resolve(verify());
            } catch (error) {
                verifyPromise = Promise.reject(error);
            }
            // Attach handlers now so a verify failure landing after sampling
            // (while the trace stops and drains) cannot become unhandled.
            verifyCompletion = verifyPromise.then(
                (value) => {
                    verifyOutcome = { ok: true, value, order: ++sequence };
                    return verifyOutcome;
                },
                (error) => {
                    verifyOutcome = { ok: false, error, order: ++sequence };
                    noteFailure();
                    return verifyOutcome;
                },
            );
            let samplePromise;
            try {
                samplePromise = Promise.resolve(sampleFrames());
            } catch (error) {
                samplePromise = Promise.reject(error);
            }
            sampleCompletion = samplePromise.then(
                (value) => {
                    sampleOutcome = { ok: true, value, order: ++sequence };
                    return sampleOutcome;
                },
                (error) => {
                    sampleOutcome = { ok: false, error, order: ++sequence };
                    noteFailure();
                    return sampleOutcome;
                },
            );
        }
        return Promise.race([
            sampleCompletion.then((outcome) => {
                if (!outcome.ok) throw outcome.error;
                return outcome.value;
            }),
            firstFailureSignal.then(() => {
                throw firstFailure().error;
            }),
        ]);
    };
    const completeVerify = async () => verifyCompletion ?? { ok: true, value: undefined };
    const peekVerifyOutcome = () => verifyOutcome;
    const peekSampleOutcome = () => sampleOutcome;
    return { runTraced, completeVerify, firstFailure, peekVerifyOutcome, peekSampleOutcome };
}

export function diagnosticTraceFile(stem, trace) {
    if (trace.rawBytes === null || trace.rawBytes === undefined) return null;
    const partial = trace.status !== 'complete' && trace.status !== 'unparseable';
    return {
        fileName: stem + (partial ? '-profile-trace-partial.json' : '-profile-trace.json'),
        partial,
    };
}

async function writeDiagnosticProfile({
    profile,
    page,
    output,
    manifest,
    mode,
    report,
    rawIntervals,
    visibilityStart,
    visibilityEnd,
    outcome,
    journeyError,
    journeyFailed = false,
    journeyStatus = null,
    reuseRawArtifact = false,
}) {
    const stem = manifest.id + '-' + mode;
    const trace = outcome.trace;
    const traceArtifact = diagnosticTraceFile(stem, trace);
    const partialTrace = traceArtifact?.partial ?? false;
    let rawTraceFile = null;
    if (traceArtifact !== null) {
        rawTraceFile = traceArtifact.fileName;
        if (!reuseRawArtifact) await writeFile(join(output, rawTraceFile), trace.rawBytes);
    }
    let chromium = report?.chromium ?? null;
    if (chromium === null) {
        try {
            chromium = page.context().browser().version();
        } catch {
            chromium = null;
        }
    }
    const profileDocument = {
        diagnosticOnly: true,
        qualifying: false,
        journeyStatus,
        id: manifest.id,
        mode,
        profileGame: process.env.BROWSER_PROFILE_GAME,
        ...(report?.rasterExperiment ? { rasterExperiment: report.rasterExperiment } : {}),
        testRevision: await profile.collectTestRevision(),
        chromium,
        host: await profile.collectHostProfile(),
        viewport: {
            width: report?.width ?? visibilityEnd?.innerWidth ?? null,
            height: report?.height ?? visibilityEnd?.innerHeight ?? null,
        },
        visibility: { start: visibilityStart, end: visibilityEnd },
        frameIntervalsMs: rawIntervals,
        sample: report
            ? {
                  playableMs: report.playableMs,
                  frames: report.frames,
                  medianFrameMs: report.medianFrameMs,
                  p95FrameMs: report.p95FrameMs,
                  peakHeapBytes: report.peakHeapBytes,
                  width: report.width,
                  height: report.height,
              }
            : null,
        trace: {
            categories: trace.categories,
            transferMode: trace.transferMode,
            started: trace.started,
            status: trace.status,
            partial: partialTrace,
            streamCount: trace.streamCount,
            retainedBytes: trace.retainedBytes,
            streamedBytes: trace.streamedBytes,
            maxBytes: trace.maxBytes,
            truncated: trace.truncated,
            complete: trace.complete,
            summary: trace.summary,
            parseError: trace.parseError,
            stopError: trace.stopError,
            rawTraceFile,
        },
        errors: [
            ...outcome.errors,
            ...(journeyFailed
                ? [`Journey failed: ${journeyError instanceof Error ? journeyError.message : String(journeyError)}`]
                : []),
        ],
    };
    const profilePath = join(output, stem + '-profile.json');
    const tempProfilePath = join(output, `${stem}-profile.json.tmp-${process.pid}-${++profileWriteSequence}`);
    try {
        await writeFile(tempProfilePath, JSON.stringify(profileDocument, null, 2) + '\n');
        await rename(tempProfilePath, profilePath);
    } catch (error) {
        await rm(tempProfilePath, { force: true }).catch(() => {});
        throw error;
    }
}

export async function verifyPerformance({ page, output, manifest, mode, started, playable, verify }) {
    const capability = manifest.modes[mode];
    await playable(page, mode).click({ trial: true, timeout: 30000 });
    const playableMs = performance.now() - started;
    const duration = capability.timing === 'realtime' ? 3000 : 400;
    const profileEnv = process.env.BROWSER_PROFILE_GAME;
    const profile = profileEnv ? await import('./browser-performance-profile.mjs') : null;
    const profileSlug = profile
        ? profile.resolveProfileSlug(profileEnv, manifest.id, typeof page.url === 'function' ? page.url() : undefined)
        : null;
    const rasterVariant =
        manifest.id === 'sudoku' && mode === 'solo' ? readSudokuRasterExperimentVariant(process.env) : null;
    let rawIntervals = null;
    let tracedJourney = null;
    // Sample in short chunks accumulated here: some journeys reload the page
    // mid-verify, which destroys a single long-lived evaluate context. The
    // first warmup intervals are discarded so one-time JIT and raster/shader
    // priming do not masquerade as the sustained frame rate during play.
    const sampleFrames = async (isCancelled = null) => {
        const intervals = [];
        let peakHeapBytes = 0;
        let width = 0;
        let height = 0;
        let warmed = 0;
        let measuredStart;
        let measuredFrameTime = null;
        let lastRasterChunk = null;
        let rasterStartMark = null;
        let rasterEndMark = null;
        const deadline = performance.now() + 90000;
        while (performance.now() < deadline) {
            if (isCancelled?.()) throw new Error('Browser frame sampling stopped after the traced journey failed');
            let chunk;
            try {
                chunk = await page.evaluate(
                    (input) =>
                        new Promise((resolve) => {
                            const chunkMs = typeof input === 'number' ? input : input.chunkMs;
                            const times = [];
                            let peak = 0;
                            const start = performance.now();
                            function frame(now) {
                                times.push(now);
                                peak = Math.max(peak, performance.memory.usedJSHeapSize);
                                if (now - start < chunkMs) requestAnimationFrame(frame);
                                else
                                    resolve({
                                        times,
                                        peakHeapBytes: peak,
                                        width: innerWidth,
                                        height: innerHeight,
                                        ...(typeof input === 'object'
                                            ? { sudokuRasterDocToken: window.__sudokuRasterExperimentDocToken ?? null }
                                            : {}),
                                    });
                            }
                            requestAnimationFrame(frame);
                        }),
                    rasterVariant ? { chunkMs: 250 } : 250,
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
                    if (warmed === 60) {
                        measuredStart = performance.now();
                        measuredFrameTime = chunk.times[index];
                    }
                    continue;
                }
                intervals.push(interval);
            }
            if (rasterVariant) {
                lastRasterChunk = { token: chunk.sudokuRasterDocToken ?? null, times: chunk.times };
                if (rasterStartMark === null && measuredStart !== undefined)
                    rasterStartMark = await applySudokuRasterMark(page, {
                        token: lastRasterChunk.token,
                        startTime: measuredFrameTime,
                        kind: 'measured-start',
                    });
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
        if (rasterVariant && lastRasterChunk)
            rasterEndMark = await applySudokuRasterMark(page, {
                token: lastRasterChunk.token,
                startTime: lastRasterChunk.times.at(-1),
                kind: 'measured-end',
            });
        const chronologicalIntervals = intervals.slice();
        intervals.sort((a, b) => a - b);
        return {
            frames: intervals.length,
            medianFrameMs: intervals[Math.floor(intervals.length / 2)],
            p95FrameMs: intervals[Math.ceil(intervals.length * 0.95) - 1],
            peakHeapBytes,
            width,
            height,
            chronologicalIntervals,
            ...(rasterVariant
                ? {
                      rasterExperiment: {
                          variant: rasterVariant,
                          measuredStartMark: rasterStartMark,
                          measuredEndMark: rasterEndMark,
                      },
                  }
                : {}),
        };
    };
    const runJourney = async () => {
        const [sampled] = await Promise.all([sampleFrames(), verify()]);
        const { chronologicalIntervals, ...sample } = sampled;
        rawIntervals = chronologicalIntervals;
        return sample;
    };
    let sample = null;
    let journeyError = null;
    let journeyFailed = false;
    let journeyStatus = null;
    let diagnosticRawWritten = false;
    let traceOutcome = null;
    let visibilityStart = null;
    let visibilityEnd = null;
    let profileWriteError = null;
    if (profileSlug) {
        visibilityStart = await profile.samplePageVisibility(page);
        // Scope the trace to frame sampling: verify starts inside the traced
        // run, sampling completion or the earliest failure stops it without
        // awaiting the pending peer, and no report or gate check runs until
        // both operations have succeeded.
        tracedJourney = createTracedJourney({
            sampleFrames: async () => {
                const sampled = await sampleFrames(() => tracedJourney?.firstFailure() !== null);
                const { chronologicalIntervals, ...tracedSample } = sampled;
                rawIntervals = chronologicalIntervals;
                return tracedSample;
            },
            verify,
        });
        traceOutcome = await profile.runWithBrowserTrace({ page, run: tracedJourney.runTraced });
        sample = traceOutcome.result;
        if (sample === null) {
            const sampleOutcome = tracedJourney.peekSampleOutcome();
            if (sampleOutcome !== null && sampleOutcome.ok) sample = sampleOutcome.value;
        }
        const firstFailure = tracedJourney.firstFailure();
        journeyFailed = firstFailure !== null || traceOutcome.failed === true;
        journeyError = firstFailure ? firstFailure.error : traceOutcome.error;
        if (!journeyFailed && tracedJourney.peekVerifyOutcome() === null) {
            // Sampling succeeded but verify is still running: persist the
            // bounded trace and a pending profile before any further browser
            // operation or awaiting it, so an outer timeout cannot lose the
            // already-captured trace.
            journeyStatus = 'pending';
            try {
                await writeDiagnosticProfile({
                    profile,
                    page,
                    output,
                    manifest,
                    mode,
                    report: sample ? { id: manifest.id, mode, playableMs, ...sample } : null,
                    rawIntervals,
                    visibilityStart,
                    visibilityEnd,
                    outcome: traceOutcome,
                    journeyError,
                    journeyFailed: false,
                    journeyStatus,
                });
                diagnosticRawWritten = traceOutcome.trace.rawBytes !== null;
            } catch (error) {
                console.error('Browser profile diagnostics failed', error);
            }
            const verifyOutcome = await tracedJourney.completeVerify();
            if (!verifyOutcome.ok) {
                journeyFailed = true;
                journeyError = verifyOutcome.error;
                journeyStatus = 'failed';
            } else {
                journeyStatus = 'complete';
                visibilityEnd = await profile.samplePageVisibility(page);
            }
        } else {
            journeyStatus = journeyFailed ? 'failed' : 'complete';
            // Known failures write diagnostics immediately with a null end
            // snapshot; sampling a failed journey again could stall.
            if (!journeyFailed) visibilityEnd = await profile.samplePageVisibility(page);
        }
    } else {
        sample = await runJourney();
    }
    if (!sample || journeyFailed) {
        if (profileSlug) {
            try {
                await writeDiagnosticProfile({
                    profile,
                    page,
                    output,
                    manifest,
                    mode,
                    report: sample ? { id: manifest.id, mode, playableMs, ...sample } : null,
                    rawIntervals,
                    visibilityStart,
                    visibilityEnd,
                    outcome: traceOutcome,
                    journeyError,
                    journeyFailed,
                    journeyStatus: journeyStatus ?? 'failed',
                    reuseRawArtifact: diagnosticRawWritten,
                });
            } catch (error) {
                console.error('Browser profile diagnostics failed', error);
            }
        }
        throw journeyError;
    }
    const report = { id: manifest.id, mode, playableMs, ...sample, chromium: page.context().browser().version() };
    if (profileSlug) {
        report.diagnosticOnly = true;
        report.qualifying = false;
        report.frameIntervalsMs = rawIntervals;
        report.visibility = { start: visibilityStart, end: visibilityEnd };
    }
    await writeFile(
        join(output, manifest.id + '-' + mode + '-performance.json'),
        JSON.stringify(report, null, 2) + '\n',
    );
    if (profileSlug) {
        try {
            await writeDiagnosticProfile({
                profile,
                page,
                output,
                manifest,
                mode,
                report,
                rawIntervals,
                visibilityStart,
                visibilityEnd,
                outcome: traceOutcome,
                journeyError,
                journeyFailed,
                journeyStatus,
                reuseRawArtifact: diagnosticRawWritten,
            });
        } catch (error) {
            profileWriteError = error;
            console.error('Browser profile diagnostics failed', error);
        }
    }
    console.log('Browser performance', report);
    checkPerformance(report, capability.renderer);
    if (profileWriteError) throw profileWriteError;
}
