import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { checkPerformance } from './browser-performance.mjs';

export const PROFILE_GAME_ENV = 'BROWSER_PROFILE_GAME';
export const MAX_TRACE_BYTES = 32 * 1024 ** 2;
export const TRACE_CATEGORIES =
    'devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing,cc,gpu,v8';
export const WATCHED_TRACE_EVENTS = [
    'Script',
    'FunctionCall',
    'EvaluateScript',
    'Layout',
    'UpdateLayoutTree',
    'Paint',
    'RasterTask',
    'CompositeLayers',
    'RunTask',
];

// Same expression as the DOM median floor in checkPerformance. Floor
// detection below also re-runs checkPerformance with the median clamped to
// this value, so a failure counts as a floor failure only when every other
// gate passes.
const DOM_MEDIAN_FLOOR_MS = 1000 / 30 + 1;
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const IO_READ_SIZE = 1024 ** 2;
const MAX_IO_READS_PER_STREAM = 1024;
const CLEANUP_RESERVE_MS = 5000;

function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}

export function resolveProfileSlug(envValue, manifestId, pageUrl) {
    if (envValue === undefined || envValue === null || envValue === '') return null;
    if (typeof envValue !== 'string' || envValue !== manifestId)
        throw new Error(`${PROFILE_GAME_ENV} must match the selected cartridge slug: ${String(manifestId)}`);
    if (pageUrl !== undefined && pageUrl !== null && pageUrl !== '') {
        let hostname;
        try {
            hostname = new URL(pageUrl).hostname;
        } catch {
            throw new Error('Browser profiling is limited to a local CI page');
        }
        if (!LOCAL_HOSTNAMES.has(hostname)) throw new Error('Browser profiling is limited to a local CI page');
    }
    return envValue;
}

export function summarizeTrace(trace) {
    const events = Array.isArray(trace) ? trace : trace?.traceEvents;
    if (!Array.isArray(events)) throw new TypeError('Trace events are missing');
    const watched = new Set(WATCHED_TRACE_EVENTS);
    const byName = new Map();
    for (const event of events) {
        if (!event || typeof event.name !== 'string' || !watched.has(event.name)) continue;
        const durationMs = Number.isFinite(event.dur) ? Math.max(0, event.dur) / 1000 : 0;
        const thread = `${event.pid ?? 'unknown'}:${event.tid ?? 'unknown'}`;
        let aggregate = byName.get(event.name);
        if (!aggregate) {
            aggregate = { name: event.name, count: 0, totalDurationMs: 0, threads: {} };
            byName.set(event.name, aggregate);
        }
        aggregate.count++;
        aggregate.totalDurationMs += durationMs;
        let threadAggregate = aggregate.threads[thread];
        if (!threadAggregate) {
            threadAggregate = { count: 0, totalDurationMs: 0 };
            aggregate.threads[thread] = threadAggregate;
        }
        threadAggregate.count++;
        threadAggregate.totalDurationMs += durationMs;
    }
    return {
        totalEvents: events.length,
        watched: WATCHED_TRACE_EVENTS.filter((name) => byName.has(name)).map((name) => {
            const aggregate = byName.get(name);
            const threads = {};
            for (const thread of Object.keys(aggregate.threads).sort()) threads[thread] = aggregate.threads[thread];
            return {
                name: aggregate.name,
                count: aggregate.count,
                totalDurationMs: aggregate.totalDurationMs,
                threads,
            };
        }),
    };
}

export function parseCpuInfo(text) {
    if (typeof text !== 'string') return null;
    const models = [];
    let processorCount = 0;
    for (const line of text.split(/\r?\n/)) {
        if (/^processor\s*:/.test(line)) processorCount++;
        const model = line.match(/^model name\s*:\s*(.+)$/);
        if (model && !models.includes(model[1].trim())) models.push(model[1].trim());
    }
    return { model: models[0] ?? null, models: models.slice(0, 4), processorCount };
}

export function parseLoadavg(text) {
    if (typeof text !== 'string') return null;
    const parts = text.trim().split(/\s+/);
    if (parts.length < 3) return null;
    const [load1, load5, load15] = parts.slice(0, 3).map(Number);
    if (![load1, load5, load15].every(Number.isFinite)) return null;
    const tasks = parts[3]?.split('/').map(Number) ?? [];
    return {
        load1,
        load5,
        load15,
        runningTasks: Number.isFinite(tasks[0]) ? tasks[0] : null,
        totalTasks: Number.isFinite(tasks[1]) ? tasks[1] : null,
    };
}

export function parseCgroupCpuMax(text) {
    if (typeof text !== 'string') return null;
    const [quotaRaw, periodRaw] = text.trim().split(/\s+/);
    const periodUs = Number(periodRaw);
    if (!Number.isFinite(periodUs) || periodUs <= 0) return null;
    const quota = quotaRaw === 'max' ? 'max' : Number.isFinite(Number(quotaRaw)) ? Number(quotaRaw) : null;
    if (quota === null) return null;
    return { quota, periodUs };
}

export function parseCgroupV1(quotaText, periodText) {
    const quota = Number(quotaText);
    const periodUs = Number(periodText);
    if (!Number.isFinite(quota) || !Number.isFinite(periodUs) || periodUs <= 0) return null;
    return { quota, periodUs };
}

async function defaultReadText(path) {
    return readFile(path, 'utf8');
}

export async function collectHostProfile(readText = defaultReadText) {
    const errors = [];
    const tryRead = async (path) => {
        try {
            return await readText(path);
        } catch (error) {
            errors.push(`${path}: ${errorMessage(error)}`);
            return null;
        }
    };
    const cpuinfoText = await tryRead('/proc/cpuinfo');
    const loadavgText = await tryRead('/proc/loadavg');
    let cgroupCpu = parseCgroupCpuMax(await tryRead('/sys/fs/cgroup/cpu.max'));
    if (!cgroupCpu) {
        const quotaText = await tryRead('/sys/fs/cgroup/cpu/cpu.cfs_quota_us');
        const periodText = await tryRead('/sys/fs/cgroup/cpu/cpu.cfs_period_us');
        cgroupCpu = quotaText !== null && periodText !== null ? parseCgroupV1(quotaText, periodText) : null;
    }
    return {
        cpuinfo: cpuinfoText !== null ? parseCpuInfo(cpuinfoText) : null,
        loadavg: loadavgText !== null ? parseLoadavg(loadavgText) : null,
        cgroupCpu,
        errors,
    };
}

const execFileAsync = promisify(execFile);

async function defaultExecGit() {
    const { stdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], { timeout: 5000 });
    return stdout;
}

const SHA_PATTERN = /^[0-9a-f]{40,64}$/i;

export async function collectTestRevision({ env = process.env, execGit = defaultExecGit } = {}) {
    const notes = [];
    const pickEnvSha = (name) => {
        const value = env[name];
        if (value === undefined || value === '') return null;
        if (typeof value === 'string' && SHA_PATTERN.test(value)) return value;
        notes.push(`Ignored invalid ${name}`);
        return null;
    };
    const profileSha = pickEnvSha('BROWSER_PROFILE_SHA');
    if (profileSha) return { sha: profileSha, source: 'BROWSER_PROFILE_SHA', error: notes.join('; ') || null };
    const githubSha = pickEnvSha('GITHUB_SHA');
    if (githubSha) return { sha: githubSha, source: 'GITHUB_SHA', error: notes.join('; ') || null };
    try {
        const sha = String(await execGit()).trim();
        if (SHA_PATTERN.test(sha)) return { sha, source: 'git rev-parse HEAD', error: notes.join('; ') || null };
        return { sha: null, source: null, error: [...notes, 'git returned an unexpected revision'].join('; ') };
    } catch (error) {
        return { sha: null, source: null, error: [...notes, errorMessage(error)].join('; ') };
    }
}

export async function samplePageVisibility(page, { timeoutMs = 3000 } = {}) {
    const empty = { visibilityState: null, hidden: null, hasFocus: null, innerWidth: null, innerHeight: null };
    try {
        const sample = await withTimeout(
            Promise.resolve().then(() =>
                page.evaluate(() => ({
                    visibilityState: document.visibilityState,
                    hidden: document.hidden,
                    hasFocus: typeof document.hasFocus === 'function' ? document.hasFocus() : null,
                    innerWidth,
                    innerHeight,
                })),
            ),
            timeoutMs,
            'Page visibility sampling',
        );
        return {
            visibilityState: typeof sample?.visibilityState === 'string' ? sample.visibilityState : null,
            hidden: typeof sample?.hidden === 'boolean' ? sample.hidden : null,
            hasFocus: typeof sample?.hasFocus === 'boolean' ? sample.hasFocus : null,
            innerWidth: Number.isFinite(sample?.innerWidth) ? sample.innerWidth : null,
            innerHeight: Number.isFinite(sample?.innerHeight) ? sample.innerHeight : null,
            error: null,
        };
    } catch (error) {
        return { ...empty, error: errorMessage(error) };
    }
}

function passesDomGate(report) {
    try {
        checkPerformance(report, 'dom');
        return true;
    } catch {
        return false;
    }
}

export function isSudokuDomFloorFailure(report) {
    if (!report || typeof report !== 'object' || Array.isArray(report)) return false;
    if (report.id !== 'sudoku' || report.mode !== 'solo') return false;
    if (!Number.isFinite(report.medianFrameMs) || report.medianFrameMs <= DOM_MEDIAN_FLOOR_MS) return false;
    if (passesDomGate(report)) return false;
    return passesDomGate({ ...report, medianFrameMs: DOM_MEDIAN_FLOOR_MS });
}

export function parsePerformanceReport(text) {
    if (typeof text !== 'string' || text.trim() === '') return null;
    try {
        const parsed = JSON.parse(text);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

export function sudokuDomFloorFailureFromText(text) {
    const report = parsePerformanceReport(text);
    return report ? isSudokuDomFloorFailure(report) : false;
}

export function diagnosticDecision({ originalExitCode, reportText } = {}) {
    if (originalExitCode === 0) return { runDiagnostic: false, reason: 'original-success' };
    if (sudokuDomFloorFailureFromText(reportText)) return { runDiagnostic: true, reason: 'sudoku-dom-floor' };
    return { runDiagnostic: false, reason: 'not-sudoku-dom-floor' };
}

export async function executePreservedFlow({ runOriginal, runDiagnostic, readReportText }) {
    const originalExitCode = await runOriginal();
    if (originalExitCode === 0)
        return { originalExitCode, diagnosticRun: false, reason: 'original-success', diagnosticExitCode: null };
    let reportText = null;
    try {
        reportText = await readReportText();
    } catch {
        reportText = null;
    }
    const decision = diagnosticDecision({ originalExitCode, reportText });
    if (!decision.runDiagnostic)
        return { originalExitCode, diagnosticRun: false, reason: decision.reason, diagnosticExitCode: null };
    const diagnosticExitCode = await runDiagnostic();
    console.log(
        `Diagnostic Sudoku profile exit status: ${diagnosticExitCode} ` +
            `(non-qualifying; preserving original status ${originalExitCode})`,
    );
    return { originalExitCode, diagnosticRun: true, reason: decision.reason, diagnosticExitCode };
}

function withTimeout(promise, timeoutMs, label) {
    const guarded = Promise.resolve(promise);
    guarded.catch(() => {});
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    return Promise.race([guarded, timeout]).finally(() => clearTimeout(timer));
}

export async function runWithBrowserTrace({
    page,
    run,
    createSession,
    categories = TRACE_CATEGORIES,
    maxTraceBytes = MAX_TRACE_BYTES,
    timeoutMs = 30000,
    deadlineMs = 60000,
}) {
    const errors = [];
    let cdp = null;
    let started = false;
    let result = null;
    let error = null;
    let failed = false;
    let traceStreamHandle = null;
    let finished = false;
    let finalizeDeadline = null;
    let drainDeadline = null;
    const closedHandles = new Set();
    let tracingCompletePromise = Promise.resolve(null);
    let onTracingComplete = null;
    const withinDeadline = (label, start, deadline = finalizeDeadline, budgetCapMs = timeoutMs) => {
        let budgetMs = budgetCapMs;
        if (deadline !== null) {
            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) throw new Error(`${label} exceeded the global trace deadline`);
            budgetMs = Math.min(budgetCapMs, remainingMs);
        }
        let promise;
        try {
            promise = start();
        } catch (startError) {
            promise = Promise.reject(startError);
        }
        return withTimeout(promise, budgetMs, label);
    };
    const closeHandle = async (handle) => {
        if (!cdp || closedHandles.has(handle)) return;
        closedHandles.add(handle);
        try {
            const remainingMs = finalizeDeadline === null ? null : finalizeDeadline - Date.now();
            if (remainingMs !== null && remainingMs <= 0)
                throw new Error('IO.close exceeded the global trace deadline');
            const closeBudgetMs =
                remainingMs === null ? timeoutMs : Math.min(timeoutMs, Math.max(1, Math.floor(remainingMs / 2)));
            await withinDeadline('IO.close', () => cdp.send('IO.close', { handle }), finalizeDeadline, closeBudgetMs);
        } catch (closeError) {
            errors.push(`IO.close failed: ${errorMessage(closeError)}`);
        }
    };
    try {
        const sessionPromise = Promise.resolve().then(() =>
            createSession ? createSession(page) : page.context().newCDPSession(page),
        );
        try {
            cdp = await withTimeout(sessionPromise, timeoutMs, 'CDP session creation');
        } catch (sessionError) {
            sessionPromise.then(
                (session) => {
                    if (!session) return;
                    withTimeout(
                        Promise.resolve().then(() => session.detach()),
                        timeoutMs,
                        'Abandoned CDP session detach',
                    ).catch(() => {});
                },
                () => {},
            );
            throw sessionError;
        }
        if (typeof cdp.on === 'function') {
            tracingCompletePromise = new Promise((resolveComplete) => {
                onTracingComplete = (event) => {
                    if (typeof event?.stream === 'string' || typeof event?.stream === 'number') {
                        traceStreamHandle = event.stream;
                        if (finished) {
                            withTimeout(
                                Promise.resolve().then(() => cdp.send('IO.close', { handle: event.stream })),
                                timeoutMs,
                                'Late IO.close',
                            ).catch(() => {});
                        }
                    }
                    resolveComplete(event ?? {});
                };
                cdp.on('Tracing.tracingComplete', onTracingComplete);
            });
        }
        await withTimeout(
            cdp.send('Tracing.start', { categories, transferMode: 'ReturnAsStream' }),
            timeoutMs,
            'Tracing.start',
        );
        started = true;
    } catch (startError) {
        errors.push(`Tracing start failed: ${errorMessage(startError)}`);
        started = false;
    }
    try {
        result = await run();
    } catch (runError) {
        failed = true;
        error = runError;
    }
    const buffers = [];
    let retainedBytes = 0;
    let streamedBytes = 0;
    let truncated = false;
    let stopError = null;
    let drainError = null;
    let missingStream = false;
    let dataLoss = false;
    let complete = null;
    finalizeDeadline = Date.now() + deadlineMs;
    drainDeadline = finalizeDeadline - Math.min(CLEANUP_RESERVE_MS, Math.floor(deadlineMs / 2));
    if (started && cdp) {
        try {
            await withinDeadline('Tracing.end', () => cdp.send('Tracing.end'), drainDeadline);
            const completeEvent = await withinDeadline(
                'Tracing completion',
                () => tracingCompletePromise,
                drainDeadline,
            );
            complete =
                completeEvent && typeof completeEvent === 'object'
                    ? {
                          dataLossOccurred: completeEvent.dataLossOccurred === true,
                          hasStream: traceStreamHandle !== null,
                          traceFormat: typeof completeEvent.traceFormat === 'string' ? completeEvent.traceFormat : null,
                          streamCompression:
                              typeof completeEvent.streamCompression === 'string'
                                  ? completeEvent.streamCompression
                                  : null,
                      }
                    : null;
            if (complete?.dataLossOccurred) {
                dataLoss = true;
                errors.push('Tracing completion reported data loss');
            }
            if (traceStreamHandle === null) {
                missingStream = true;
                errors.push('Tracing completion did not provide a stream handle');
            }
        } catch (traceStopError) {
            stopError = errorMessage(traceStopError);
            errors.push(`Tracing stop failed: ${stopError}`);
        }
        if (traceStreamHandle !== null && !stopError) {
            const handle = traceStreamHandle;
            try {
                let eof = false;
                let reads = 0;
                while (!eof) {
                    if (++reads > MAX_IO_READS_PER_STREAM) {
                        truncated = true;
                        errors.push(`IO stream exceeded the bounded read count: ${String(handle)}`);
                        break;
                    }
                    const chunk = await withinDeadline(
                        'IO.read',
                        () => cdp.send('IO.read', { handle, size: IO_READ_SIZE }),
                        drainDeadline,
                    );
                    const data = chunk?.data ?? '';
                    const bytes = chunk?.base64Encoded
                        ? Buffer.from(String(data), 'base64')
                        : Buffer.from(String(data), 'utf8');
                    streamedBytes += bytes.length;
                    // Keep the bounded prefix: a chunk straddling the cap
                    // contributes only its fitting part, never later bytes.
                    if (!truncated && retainedBytes <= maxTraceBytes) {
                        const retainedFromChunk = Math.min(bytes.length, maxTraceBytes - retainedBytes);
                        if (retainedFromChunk > 0) {
                            buffers.push(bytes.subarray(0, retainedFromChunk));
                            retainedBytes += retainedFromChunk;
                        }
                        if (retainedFromChunk < bytes.length) truncated = true;
                    } else {
                        truncated = true;
                    }
                    eof = chunk?.eof === true;
                    if (streamedBytes > maxTraceBytes) {
                        truncated = true;
                        break;
                    }
                }
            } catch (readError) {
                drainError = errorMessage(readError);
                errors.push(`IO.read failed: ${drainError}`);
            }
        }
    }
    const incomplete = Boolean(stopError || missingStream || drainError || dataLoss);
    finished = true;
    if (cdp && onTracingComplete) {
        try {
            if (typeof cdp.off === 'function') cdp.off('Tracing.tracingComplete', onTracingComplete);
            else if (typeof cdp.removeListener === 'function')
                cdp.removeListener('Tracing.tracingComplete', onTracingComplete);
        } catch (removeError) {
            errors.push(`Tracing listener removal failed: ${errorMessage(removeError)}`);
        }
    }
    if (traceStreamHandle !== null) await closeHandle(traceStreamHandle);
    if (cdp) {
        try {
            await withinDeadline('CDP detach', () => cdp.detach());
        } catch (detachError) {
            errors.push(`CDP detach failed: ${errorMessage(detachError)}`);
        }
    }
    let summary = null;
    let parseError = null;
    let rawText = null;
    let rawBytes = null;
    // Truncated or incomplete bytes stay an explicitly partial prefix; they
    // are never summarized as a complete trace. The retained Buffer is the
    // artifact source (byte-exact even when the cap splits a multi-byte
    // character); only a complete, valid UTF-8 stream is decoded and parsed.
    if (retainedBytes > 0) {
        rawBytes = Buffer.concat(buffers, retainedBytes);
        if (!truncated && !incomplete) {
            try {
                rawText = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
                summary = summarizeTrace(JSON.parse(rawText));
            } catch (parseTraceError) {
                parseError = errorMessage(parseTraceError);
            }
        }
    }
    const status = !started
        ? 'not-started'
        : incomplete
          ? 'incomplete'
          : truncated
            ? 'truncated'
            : retainedBytes === 0
              ? 'empty'
              : parseError
                ? 'unparseable'
                : 'complete';
    return {
        result,
        error,
        failed,
        trace: {
            categories,
            transferMode: 'ReturnAsStream',
            started,
            status,
            streamCount: traceStreamHandle !== null ? 1 : 0,
            retainedBytes,
            streamedBytes,
            maxBytes: maxTraceBytes,
            truncated,
            complete,
            summary,
            parseError,
            stopError,
            rawText,
            rawBytes,
        },
        errors,
    };
}

async function checkSudokuDomFloorCli(path) {
    let text;
    try {
        text = await readFile(path, 'utf8');
    } catch {
        console.log(JSON.stringify({ diagnostic: false, reason: 'missing-artifact', path }));
        process.exitCode = 1;
        return;
    }
    const decision = diagnosticDecision({ originalExitCode: 1, reportText: text });
    console.log(JSON.stringify({ diagnostic: decision.runDiagnostic, reason: decision.reason, path }));
    process.exitCode = decision.runDiagnostic ? 0 : 1;
}

function spawnAndWait(command, args, { env = {} } = {}) {
    return new Promise((resolveSpawn) => {
        const mergedEnv = { ...process.env };
        for (const [key, value] of Object.entries(env)) {
            if (value === null) delete mergedEnv[key];
            else mergedEnv[key] = value;
        }
        const child = spawn(command, args, { env: mergedEnv, stdio: 'inherit' });
        child.on('error', () => resolveSpawn(1));
        child.on('close', (code) => resolveSpawn(code ?? 1));
    });
}

async function runPreservedCli() {
    const outcome = await executePreservedFlow({
        runOriginal: () =>
            spawnAndWait(process.execPath, ['tools/browser-smoke.mjs'], { env: { BROWSER_TEST_SUITE: 'solo-local' } }),
        readReportText: () => readFile('browser-artifacts/sudoku-solo-performance.json', 'utf8'),
        runDiagnostic: () => {
            const diagnosticEnv = {
                BROWSER_TEST_SUITE: 'solo-local',
                BROWSER_PROFILE_GAME: 'sudoku',
                BROWSER_ARTIFACTS: 'browser-artifacts/diagnostic-sudoku',
                BROWSER_PROFILE_SHA: null,
            };
            if (typeof process.env.GITHUB_SHA === 'string' && SHA_PATTERN.test(process.env.GITHUB_SHA))
                diagnosticEnv.BROWSER_PROFILE_SHA = process.env.GITHUB_SHA;
            const envArgs = Object.entries(diagnosticEnv)
                .filter(([, value]) => value !== null)
                .map(([key, value]) => `${key}=${value}`);
            return spawnAndWait(
                'timeout',
                ['120', 'env', ...envArgs, process.execPath, 'tools/browser-smoke.mjs', 'sudoku'],
                { env: diagnosticEnv },
            );
        },
    });
    process.exitCode = outcome.originalExitCode;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
    const [command, path] = process.argv.slice(2);
    if (command === 'check-sudoku-dom-floor' && path) await checkSudokuDomFloorCli(path);
    else if (command === 'run-preserved') await runPreservedCli();
    else {
        console.error('Usage: node tools/browser-performance-profile.mjs check-sudoku-dom-floor <performance.json>');
        console.error('       node tools/browser-performance-profile.mjs run-preserved');
        process.exitCode = 2;
    }
}
