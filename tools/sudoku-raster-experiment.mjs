import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Disposable #132/#134 experiment only. This module is never part of normal
// qualification: with BROWSER_SUDOKU_RASTER_EXPERIMENT absent, browser-smoke
// launches Chromium with the exact baseline flags and installs nothing.

export const SUDOKU_RASTER_EXPERIMENT_ENV = 'BROWSER_SUDOKU_RASTER_EXPERIMENT';
export const RASTER_EXPERIMENT_VARIANTS = ['baseline', 'webgl-only', 'flat-paint'];
export const RASTER_EXPERIMENT_RUNS = [
    { label: 'baseline-before', variant: 'baseline' },
    { label: 'webgl-only', variant: 'webgl-only' },
    { label: 'flat-paint', variant: 'flat-paint' },
    { label: 'baseline-after', variant: 'baseline' },
];
export const RASTER_EXPERIMENT_TIMEOUT_MS = 120000;
export const RASTER_EXPERIMENT_OUTPUT_ROOT = 'browser-artifacts/sudoku-raster-experiment';
export const RASTER_EXPERIMENT_PROFILE_FILE = 'sudoku-solo-profile.json';
export const RASTER_EXPERIMENT_METADATA_FILE = 'sudoku-raster-experiment-metadata.json';
export const RASTER_EXPERIMENT_SUMMARY_FILE = 'experiment-summary.json';
export const RASTER_EXPERIMENT_MAX_TRACE_BYTES = 32 * 1024 ** 2;
export const BASELINE_BROWSER_ARGS = [
    '--enable-precise-memory-info',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
];
export const FLAT_PAINT_STAGE_SELECTOR = '[data-testid="sudoku-stage"]';
export const FLAT_PAINT_BOARD_SELECTOR =
    '[data-testid="sudoku-stage"] > div > div:has(> [data-testid^="sudoku-cell-"])';
export const FLAT_PAINT_STYLE_ATTRIBUTE = 'data-sudoku-raster-experiment';
export const RASTER_STYLE_SCREENSHOT_FILE = 'sudoku-raster-style-proof.png';
export const FLAT_PAINT_MIN_CONTRAST_RATIO = 3;
export const MIN_FRAME_INTERVALS = 24;

// The canonical performance gate, extracted here so browser-performance.mjs
// can re-export it without a circular import back into this module. The CLI
// injects this exact function into the classifier below.
export function sudokuRasterCheckPerformance(
    { playableMs, frames, medianFrameMs, p95FrameMs, peakHeapBytes },
    renderer,
) {
    assert.ok(Number.isInteger(frames) && frames >= MIN_FRAME_INTERVALS, 'Insufficient browser frame measurements');
    for (const value of [playableMs, medianFrameMs, p95FrameMs, peakHeapBytes])
        assert.ok(Number.isFinite(value) && value > 0, 'Missing browser measurement');
    assert.ok(playableMs <= 30000, 'Time to playable exceeded 30 seconds');
    assert.ok(medianFrameMs <= (renderer === 'webgl2' ? 200 : 1000 / 30 + 1), 'Frame rate below Chromium test floor');
    assert.ok(peakHeapBytes <= 512 * 1024 ** 2, 'JavaScript heap exceeded 512 MiB');
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const REVISION_PATTERN = /^[0-9a-f]{40,64}$/i;

// Solid midpoints of the two stops of each existing garden gradient in
// games/sudoku/Game.tsx (GARDEN_TINTS), kept opaque so the existing light
// notes text keeps at least the contrast the proof below measures.
const GARDEN_FLAT_COLORS = [
    '#236575',
    '#27745d',
    '#2e5987',
    '#657434',
    '#744a75',
    '#895d37',
    '#278884',
    '#7a3a58',
    '#475992',
];

function gardenChildNumbers(garden) {
    const firstRow = Math.floor(garden / 3) * 3;
    const firstColumn = (garden % 3) * 3;
    const numbers = [];
    for (let row = 0; row < 3; row++) {
        for (let column = 0; column < 3; column++) numbers.push((firstRow + row) * 9 + (firstColumn + column) + 1);
    }
    return numbers;
}

const gardenFlatRules = GARDEN_FLAT_COLORS.map(
    (color, garden) =>
        gardenChildNumbers(garden)
            .map(
                (child) =>
                    `${FLAT_PAINT_BOARD_SELECTOR} > [data-testid^="sudoku-cell-"]:nth-child(${child})[data-value="0"]`,
            )
            .join(',\n') + ` {\n    background-color: ${color} !important;\n}`,
).join('\n');

// Scoped to the main diagnostic Sudoku stage only. This replaces exactly two
// paint costs: the board's large 40px blurred outer shadow (the inset ring is
// retained) and per-cell background-image gradients (replaced by solid state
// colors). It must never override dimensions, position, display, opacity,
// input, or any cue carried by box-shadow rings, outlines, or animations.
export const FLAT_PAINT_CSS = `${FLAT_PAINT_BOARD_SELECTOR} {
    box-shadow: inset 0 0 0 1px rgba(120, 90, 20, 0.35) !important;
}
${FLAT_PAINT_STAGE_SELECTOR} [data-testid^="sudoku-cell-"] {
    background-image: none !important;
}
${FLAT_PAINT_STAGE_SELECTOR} [data-testid^="sudoku-cell-"][data-given="true"] {
    background-color: #403c39 !important;
}
${FLAT_PAINT_STAGE_SELECTOR} [data-testid^="sudoku-cell-"]:not([data-value="0"]):not([data-given="true"]) {
    background-color: #fcd257 !important;
}
${FLAT_PAINT_STAGE_SELECTOR} [data-testid^="sudoku-cell-"][data-highlighted="true"] {
    background-color: #fa991d !important;
}
${FLAT_PAINT_STAGE_SELECTOR} [data-testid^="sudoku-cell-"][data-conflict="true"] {
    background-color: #f87186 !important;
}
${FLAT_PAINT_STAGE_SELECTOR} [data-testid^="sudoku-cell-"][data-given="true"][data-conflict="true"] {
    background-color: #be123c !important;
}
${gardenFlatRules}
`;

export function isLocalSudokuRasterExperimentUrl(value) {
    try {
        return LOCAL_HOSTNAMES.has(new URL(value).hostname);
    } catch {
        return false;
    }
}

export function readSudokuRasterExperimentVariant(env = process.env) {
    const value = env[SUDOKU_RASTER_EXPERIMENT_ENV];
    if (value === undefined || value === null || value === '') return null;
    if (!RASTER_EXPERIMENT_VARIANTS.includes(value))
        throw new Error(
            `${SUDOKU_RASTER_EXPERIMENT_ENV} must be one of ${RASTER_EXPERIMENT_VARIANTS.join(', ')}: ${String(value)}`,
        );
    return value;
}

export function resolveSudokuRasterExperiment({ env = process.env, slug, pageUrl, suite } = {}) {
    const variant = readSudokuRasterExperimentVariant(env);
    if (variant === null) return null;
    if (slug !== 'sudoku')
        throw new Error(`Sudoku raster experiment requires the exact selected slug sudoku: ${String(slug)}`);
    if (env.BROWSER_PROFILE_GAME !== 'sudoku')
        throw new Error('Sudoku raster experiment requires BROWSER_PROFILE_GAME=sudoku');
    if (suite !== 'solo-local')
        throw new Error(`Sudoku raster experiment requires the solo-local suite: ${String(suite)}`);
    if (!isLocalSudokuRasterExperimentUrl(pageUrl))
        throw new Error('Sudoku raster experiment is limited to a local URL');
    return variant;
}

export function sudokuRasterBrowserArgs(variant) {
    if (variant === null || variant === undefined || variant === 'baseline' || variant === 'flat-paint')
        return [...BASELINE_BROWSER_ARGS];
    if (variant === 'webgl-only')
        return BASELINE_BROWSER_ARGS.map((arg) =>
            arg === '--use-angle=swiftshader' ? '--use-angle=swiftshader-webgl' : arg,
        );
    throw new Error(`Unknown Sudoku raster experiment variant: ${String(variant)}`);
}

export function pickSudokuRasterExperimentRevision(env = process.env) {
    for (const name of ['BROWSER_PROFILE_SHA', 'GITHUB_SHA']) {
        const value = env[name];
        if (typeof value === 'string' && REVISION_PATTERN.test(value)) return value;
    }
    return null;
}

// Installed only on the main diagnostic context when a variant is selected.
// The document token lets browser-performance mark the measured window in the
// exact document that produced a sampling chunk, even across journey reloads.
export function installSudokuRasterExperimentInit({ css } = {}) {
    const token = globalThis.crypto?.randomUUID?.() ?? `doc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.__sudokuRasterExperimentDocToken = token;
    if (!css) return;
    const install = () => {
        if (document.querySelector('style[data-sudoku-raster-experiment]')) return;
        const style = document.createElement('style');
        style.dataset.sudokuRasterExperiment = '';
        style.textContent = css;
        (document.head ?? document.documentElement).appendChild(style);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true });
    else install();
}

// Runs inside the page before tracing starts. It never asserts by itself: it
// reports what was actually computed so the caller can fail closed.
export function collectSudokuFlatPaintProof() {
    // Convert any computed CSS color (rgb/rgba/oklch/...) to sRGB bytes via a
    // 1x1 canvas instead of assuming a serialization format.
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 1;
    probeCanvas.height = 1;
    const probeContext = probeCanvas.getContext('2d', { willReadFrequently: true });
    const parseColor = (value) => {
        if (!probeContext || typeof value !== 'string' || value === '') return null;
        // Clear first: filling with a transparent color composites over the
        // previous pixel instead of replacing it.
        probeContext.clearRect(0, 0, 1, 1);
        probeContext.fillStyle = value;
        probeContext.fillRect(0, 0, 1, 1);
        const data = probeContext.getImageData(0, 0, 1, 1).data;
        return { r: data[0], g: data[1], b: data[2], a: data[3] / 255 };
    };
    // Compare shadows against browser-normalized reference elements: authored
    // and computed serializations differ (component order, 0px units, color
    // position), so exact authored-string comparison would be meaningless.
    const normalizedBoxShadow = (authored) => {
        const reference = document.createElement('div');
        reference.style.boxShadow = authored;
        (document.body ?? document.documentElement).appendChild(reference);
        const normalized = getComputedStyle(reference).boxShadow;
        reference.remove();
        return normalized;
    };
    const flatBoxShadow = normalizedBoxShadow('inset 0 0 0 1px rgba(120, 90, 20, 0.35)');
    const originalBoxShadow = normalizedBoxShadow(
        '0 18px 40px rgba(0, 0, 0, 0.35), inset 0 0 0 1px rgba(120, 90, 20, 0.35)',
    );
    const luminance = ({ r, g, b }) => {
        const channel = (value) => {
            const scaled = value / 255;
            return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const compositeOver = (foreground, background) => ({
        r: Math.round(foreground.r * foreground.a + background.r * (1 - foreground.a)),
        g: Math.round(foreground.g * foreground.a + background.g * (1 - foreground.a)),
        b: Math.round(foreground.b * foreground.a + background.b * (1 - foreground.a)),
        a: 1,
    });
    const contrastRatio = (first, second) => {
        const lighter = Math.max(luminance(first), luminance(second));
        const darker = Math.min(luminance(first), luminance(second));
        return (lighter + 0.05) / (darker + 0.05);
    };
    const stages = [...document.querySelectorAll('[data-testid="sudoku-stage"]')];
    const boards = [
        ...document.querySelectorAll('[data-testid="sudoku-stage"] > div > div:has(> [data-testid^="sudoku-cell-"])'),
    ];
    const board = boards[0] ?? null;
    const cells = board ? [...board.querySelectorAll('[data-testid^="sudoku-cell-"]')] : [];
    const boardChildren = board ? [...board.children] : [];
    const cellOrderMatchesDomOrder =
        board !== null &&
        cells.length === 81 &&
        boardChildren.length === 81 &&
        cells.every(
            (element, index) => boardChildren[index] === element && element.dataset.testid === `sudoku-cell-${index}`,
        );
    const boardStyle = board ? getComputedStyle(board) : null;
    const boardBoxShadow = boardStyle ? boardStyle.boxShadow : '';
    const boardBackground = boardStyle ? parseColor(boardStyle.backgroundColor) : null;
    let allCellBackgroundsFlat = cells.length > 0;
    let gradientCellCount = 0;
    let minContrastRatio = null;
    const backgroundColors = new Set();
    for (const cell of cells) {
        const style = getComputedStyle(cell);
        if (style.backgroundImage !== 'none') {
            allCellBackgroundsFlat = false;
            gradientCellCount++;
        }
        backgroundColors.add(style.backgroundColor);
        let foreground = parseColor(style.color);
        let background = parseColor(style.backgroundColor);
        if (foreground && background && boardBackground) {
            if (background.a < 1) background = compositeOver(background, boardBackground);
            if (foreground.a < 1) foreground = compositeOver(foreground, background);
            const ratio = contrastRatio(foreground, background);
            minContrastRatio = minContrastRatio === null ? ratio : Math.min(minContrastRatio, ratio);
        } else {
            minContrastRatio = 0;
        }
    }
    return {
        stageCount: stages.length,
        boardCount: boards.length,
        cellCount: cells.length,
        cellOrderMatchesDomOrder,
        stylePresent: Boolean(document.querySelector('style[data-sudoku-raster-experiment]')),
        boardBoxShadow,
        boardShadowIsFlat: boardBoxShadow === flatBoxShadow,
        boardShadowIsOriginal: boardBoxShadow === originalBoxShadow,
        allCellBackgroundsFlat,
        gradientCellCount,
        distinctCellBackgroundColors: [...backgroundColors],
        distinctCellBackgroundColorCount: backgroundColors.size,
        minContrastRatio,
        minContrastPassed: minContrastRatio !== null && minContrastRatio >= 3,
    };
}

export function validateSudokuRasterStyleProof(proof, variant) {
    if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return ['missing-style-proof'];
    const reasons = [];
    if (proof.stageCount !== 1) reasons.push(`stage-count:${String(proof.stageCount)}`);
    if (proof.boardCount !== 1) reasons.push(`board-count:${String(proof.boardCount)}`);
    if (proof.cellCount !== 81) reasons.push(`cell-count:${String(proof.cellCount)}`);
    if (proof.cellOrderMatchesDomOrder !== true) reasons.push('cell-order-not-proven');
    if (variant === 'flat-paint') {
        if (proof.stylePresent !== true) reasons.push('flat-paint-style-not-applied');
        if (proof.boardShadowIsFlat !== true) reasons.push('board-blurred-shadow-not-removed');
        if (proof.allCellBackgroundsFlat !== true) reasons.push('cell-gradient-not-removed');
        if (!(proof.distinctCellBackgroundColorCount >= 3)) reasons.push('insufficient-solid-state-colors');
        if (!Number.isFinite(proof.minContrastRatio) || proof.minContrastRatio < FLAT_PAINT_MIN_CONTRAST_RATIO)
            reasons.push('insufficient-measured-contrast');
    } else if (variant === 'baseline' || variant === 'webgl-only') {
        // Baseline expectations are the actual shipped paint: no experiment
        // style, the original blurred shadow, and gradient cells present.
        // Contrast is recorded as measured, never gated into a false claim.
        if (proof.stylePresent !== false) reasons.push('unexpected-experiment-style');
        if (proof.boardShadowIsOriginal !== true) reasons.push('baseline-shadow-not-proven');
        if (!(proof.gradientCellCount > 0)) reasons.push('baseline-gradient-not-proven');
    } else {
        reasons.push(`unknown-variant:${String(variant)}`);
    }
    return reasons;
}

export function sudokuRasterExperimentMetadata({ variant, browserArgs, chromiumVersion }) {
    return {
        diagnosticOnly: true,
        qualifying: false,
        variant,
        browserArgs: [...browserArgs],
        chromium: chromiumVersion ?? null,
    };
}

const BACKEND_EVIDENCE_TIMEOUT_MS = 5000;

function withBackendTimeout(promise, label, timeoutMs) {
    const guarded = Promise.resolve(promise);
    guarded.catch(() => {});
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    return Promise.race([guarded, timeout]).finally(() => clearTimeout(timer));
}

// Actual runtime backend evidence from the running browser (browser-level CDP
// SystemInfo), never inferred from requested launch args alone. Every CDP
// operation is timeout-bounded; a session arriving after its creation timed
// out is still detached.
export async function collectSudokuRasterBackendEvidence(browser, timeoutMs = BACKEND_EVIDENCE_TIMEOUT_MS) {
    const unavailable = (error) => ({
        available: false,
        glRenderer: null,
        glVendor: null,
        glVersion: null,
        featureStatus: null,
        error: error instanceof Error ? error.message : String(error),
    });
    let session = null;
    try {
        const sessionPromise = Promise.resolve().then(() => browser.newBrowserCDPSession());
        try {
            session = await withBackendTimeout(sessionPromise, 'CDP session creation', timeoutMs);
        } catch (sessionError) {
            sessionPromise.then(
                (lateSession) => {
                    if (lateSession)
                        withBackendTimeout(
                            Promise.resolve().then(() => lateSession.detach()),
                            'Late CDP detach',
                            timeoutMs,
                        ).catch(() => {});
                },
                () => {},
            );
            throw sessionError;
        }
        const info = await withBackendTimeout(
            Promise.resolve().then(() => session.send('SystemInfo.getInfo')),
            'SystemInfo.getInfo',
            timeoutMs,
        );
        const gpu = info?.gpu && typeof info.gpu === 'object' ? info.gpu : {};
        const aux = gpu.auxAttributes && typeof gpu.auxAttributes === 'object' ? gpu.auxAttributes : {};
        const rawFeatureStatus = gpu.featureStatus && typeof gpu.featureStatus === 'object' ? gpu.featureStatus : {};
        const featureStatus = Object.fromEntries(
            Object.entries(rawFeatureStatus)
                .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
                .slice(0, 64),
        );
        return {
            available: true,
            glRenderer: typeof aux.glRenderer === 'string' ? aux.glRenderer : null,
            glVendor: typeof aux.glVendor === 'string' ? aux.glVendor : null,
            glVersion: typeof aux.glVersion === 'string' ? aux.glVersion : null,
            featureStatus,
            error: null,
        };
    } catch (error) {
        return unavailable(error);
    } finally {
        if (session)
            await withBackendTimeout(
                Promise.resolve().then(() => session.detach()),
                'CDP detach',
                timeoutMs,
            ).catch(() => {});
    }
}

function backendSignatureValue(value) {
    return typeof value === 'string' && value !== '' ? value : null;
}

// The runtime backend signature used for contrast proof. Requested launch
// args are deliberately absent: only SystemInfo featureStatus/glRenderer and
// the trace's own command_line count as evidence.
export function sudokuRasterBackendSignature({ backendEvidence, traceCommandLineAngle } = {}) {
    const featureStatus =
        backendEvidence?.featureStatus && typeof backendEvidence.featureStatus === 'object'
            ? backendEvidence.featureStatus
            : {};
    return {
        gpu_compositing: backendSignatureValue(featureStatus.gpu_compositing),
        rasterization: backendSignatureValue(featureStatus.rasterization),
        glRenderer: backendSignatureValue(backendEvidence?.glRenderer),
        traceCommandLineAngle: backendSignatureValue(traceCommandLineAngle ?? backendEvidence?.traceCommandLineAngle),
    };
}

// Same/different is determined only by the actual compositor/rasterization
// featureStatus. Renderer identity and the trace command-line angle are
// supplementary recorded evidence: neither alone counts as a backend
// contrast (the angle is validated against the variant as configuration).
export function sudokuRasterBackendRelation(left, right) {
    let different = false;
    let equalFields = 0;
    for (const field of ['gpu_compositing', 'rasterization']) {
        const leftValue = left?.[field];
        const rightValue = right?.[field];
        if (typeof leftValue === 'string' && leftValue !== '' && typeof rightValue === 'string' && rightValue !== '') {
            if (leftValue !== rightValue) different = true;
            else equalFields++;
        }
    }
    // Equality is claimed only from complete signatures: both primary fields
    // known and equal. Difference requires an actual known primary mismatch.
    return { different, same: equalFields === 2 && !different };
}

export function buildSudokuRasterExperimentPlans({ env = process.env, revision, baseUrl } = {}) {
    const exactRevision = revision ?? pickSudokuRasterExperimentRevision(env);
    if (!exactRevision || !REVISION_PATTERN.test(exactRevision))
        throw new Error('Sudoku raster experiment requires an exact BROWSER_PROFILE_SHA or GITHUB_SHA revision');
    const exactBaseUrl = baseUrl ?? env.BROWSER_BASE_URL ?? 'http://127.0.0.1:8000';
    if (!isLocalSudokuRasterExperimentUrl(exactBaseUrl))
        throw new Error('Sudoku raster experiment is limited to a local URL');
    return RASTER_EXPERIMENT_RUNS.map(({ label, variant }) => ({
        label,
        variant,
        commandArgs: ['tools/browser-smoke.mjs', 'sudoku'],
        timeoutMs: RASTER_EXPERIMENT_TIMEOUT_MS,
        outputDir: `${RASTER_EXPERIMENT_OUTPUT_ROOT}/${label}`,
        env: {
            BROWSER_BASE_URL: exactBaseUrl,
            BROWSER_TEST_SUITE: 'solo-local',
            BROWSER_PROFILE_GAME: 'sudoku',
            BROWSER_ARTIFACTS: `${RASTER_EXPERIMENT_OUTPUT_ROOT}/${label}`,
            BROWSER_PROFILE_SHA: exactRevision,
            [SUDOKU_RASTER_EXPERIMENT_ENV]: variant,
        },
    }));
}

const DOM_MEDIAN_FLOOR_MS = 1000 / 30 + 1;

export function classifySudokuRasterExperimentRun({
    plan,
    exitCode,
    timedOut = false,
    profile,
    metadata,
    revision,
    checkPerformance,
    traceFileBytes,
    traceFileValid,
    traceMeasuredWindowEvents,
    traceCommandLineAngle,
}) {
    const reasons = [];
    if (!plan || typeof plan !== 'object') throw new TypeError('Experiment run plan is missing');
    if (timedOut) reasons.push('child-timeout');
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) reasons.push('missing-profile');
    if (profile?.journeyStatus !== 'complete') reasons.push(`journey-status:${String(profile?.journeyStatus ?? null)}`);
    if (profile?.diagnosticOnly !== true) reasons.push('profile-not-diagnostic-only');
    if (profile?.qualifying !== false) reasons.push('profile-not-nonqualifying');
    if (!Array.isArray(profile?.errors) || profile.errors.length > 0) reasons.push('profile-errors-present');
    if (profile?.rasterExperiment?.variant !== plan.variant) reasons.push('profile-variant-mismatch');
    if (profile?.id !== 'sudoku') reasons.push('profile-game-mismatch');
    if (profile?.mode !== 'solo') reasons.push('profile-mode-mismatch');
    if (profile?.profileGame !== 'sudoku') reasons.push('profile-env-mismatch');
    if (revision && profile?.testRevision?.sha !== revision) reasons.push('profile-revision-mismatch');

    const trace = profile?.trace ?? null;
    if (trace?.status !== 'complete') reasons.push(`trace-status:${String(trace?.status ?? null)}`);
    if (trace?.truncated !== false) reasons.push('trace-truncated');
    if (trace?.complete?.dataLossOccurred !== false) reasons.push('trace-data-loss-not-disproven');
    if (trace?.rawTraceFile !== 'sudoku-solo-profile-trace.json') reasons.push('trace-file-name-not-canonical');
    if (
        !Number.isInteger(trace?.retainedBytes) ||
        trace.retainedBytes <= 0 ||
        trace.retainedBytes > RASTER_EXPERIMENT_MAX_TRACE_BYTES
    )
        reasons.push('trace-size-out-of-bounds');
    if (!trace?.summary || !(trace.summary.totalEvents > 0)) reasons.push('missing-trace-summary');

    const sample = profile?.sample ?? null;
    const metricValues = sample
        ? [sample.playableMs, sample.medianFrameMs, sample.p95FrameMs, sample.peakHeapBytes]
        : [];
    if (
        !sample ||
        !Number.isInteger(sample.frames) ||
        sample.frames < 24 ||
        !metricValues.every((value) => Number.isFinite(value) && value > 0)
    )
        reasons.push('missing-or-nonfinite-frame-metrics');

    if (traceFileValid !== true) reasons.push('trace-file-not-valid-complete');
    if (typeof trace?.retainedBytes === 'number' && traceFileBytes !== trace.retainedBytes)
        reasons.push('trace-file-size-mismatch');

    if (typeof profile?.chromium !== 'string' || profile.chromium === '') reasons.push('missing-profile-chromium');
    else if (profile.chromium !== metadata?.chromium) reasons.push('chromium-mismatch');

    const expectedArgs = sudokuRasterBrowserArgs(plan.variant);
    if (metadata?.variant !== plan.variant) reasons.push('variant-metadata-mismatch');
    if (JSON.stringify(metadata?.browserArgs ?? null) !== JSON.stringify(expectedArgs))
        reasons.push('browser-args-mismatch');
    if (typeof metadata?.chromium !== 'string' || metadata.chromium === '') reasons.push('missing-chromium-version');

    const backendEvidence = metadata?.backendEvidence ?? null;
    if (backendEvidence?.available !== true) reasons.push('missing-runtime-backend-evidence');

    // The trace command-line angle is configuration evidence only: it must
    // match the variant if present, but never counts as backend contrast.
    const expectedTraceAngle =
        plan.variant === 'webgl-only' ? '--use-angle=swiftshader-webgl' : '--use-angle=swiftshader';
    const observedTraceAngle = backendSignatureValue(traceCommandLineAngle ?? backendEvidence?.traceCommandLineAngle);
    if (observedTraceAngle !== null && observedTraceAngle !== expectedTraceAngle)
        reasons.push('trace-command-line-angle-mismatch');

    for (const reason of validateSudokuRasterStyleProof(metadata?.sudokuStyleProof, plan.variant)) reasons.push(reason);

    // The canonical gate is injected by the CLI (extracted above and
    // re-exported by browser-performance.mjs, so no import cycle). Exit 1
    // counts only when the same checkPerformance(sample, 'dom') fails solely
    // on the median floor; exit 0 with a failing gate is inconsistent.
    const gateAvailable = typeof checkPerformance === 'function';
    const passesDomGate = (candidate) => {
        try {
            checkPerformance(candidate, 'dom');
            return true;
        } catch {
            return false;
        }
    };
    if (!timedOut && exitCode === 1) {
        if (!gateAvailable) reasons.push('performance-gate-check-unavailable');
        else if (
            !sample ||
            !(sample.medianFrameMs > DOM_MEDIAN_FLOOR_MS) ||
            passesDomGate(sample) !== false ||
            passesDomGate({ ...sample, medianFrameMs: DOM_MEDIAN_FLOOR_MS }) !== true
        )
            reasons.push('exit1-not-sole-median-floor-failure');
    } else if (!timedOut && exitCode === 0) {
        if (!gateAvailable) reasons.push('performance-gate-check-unavailable');
        else if (sample && passesDomGate(sample) === false) reasons.push('exit0-but-performance-gate-fails');
    } else if (!timedOut) {
        reasons.push(`unexpected-child-exit:${String(exitCode)}`);
    }

    const comparable = reasons.length === 0;
    const marksApplied =
        profile?.rasterExperiment?.measuredStartMark?.applied === true &&
        profile?.rasterExperiment?.measuredEndMark?.applied === true;
    const tracePresentForAttribution =
        trace?.status === 'complete' &&
        trace?.rawTraceFile === 'sudoku-solo-profile-trace.json' &&
        traceFileValid === true &&
        traceFileBytes === trace?.retainedBytes;
    return {
        label: plan.label,
        variant: plan.variant,
        comparable,
        classification: comparable
            ? exitCode === 1
                ? 'comparable-nonqualifying-performance-gate'
                : 'comparable'
            : 'excluded',
        reasons,
        exitCode: exitCode ?? null,
        timedOut: timedOut === true,
        outputDir: plan.outputDir,
        browserArgs: metadata?.browserArgs ?? null,
        chromium: metadata?.chromium ?? null,
        backendEvidence: metadata?.backendEvidence ?? null,
        backendSignature: sudokuRasterBackendSignature({ backendEvidence, traceCommandLineAngle }),
        measuredWindowAttribution:
            marksApplied && tracePresentForAttribution && traceMeasuredWindowEvents === true
                ? 'measured-window'
                : 'whole-trace-only',
        metrics: sample
            ? {
                  playableMs: sample.playableMs ?? null,
                  frames: sample.frames ?? null,
                  medianFrameMs: sample.medianFrameMs ?? null,
                  p95FrameMs: sample.p95FrameMs ?? null,
                  peakHeapBytes: sample.peakHeapBytes ?? null,
              }
            : null,
        trace: trace
            ? {
                  status: trace.status ?? null,
                  rawTraceFile: trace.rawTraceFile ?? null,
                  retainedBytes: trace.retainedBytes ?? null,
                  truncated: trace.truncated ?? null,
                  summary: trace.summary ?? null,
              }
            : null,
        rasterExperiment: profile?.rasterExperiment ?? null,
    };
}

export function summarizeSudokuRasterExperimentRuns(runs) {
    const byLabel = new Map(runs.map((run) => [run.label, run]));
    const baselineBefore = byLabel.get('baseline-before');
    const baselineAfter = byLabel.get('baseline-after');
    const baselinesComparable = baselineBefore?.comparable === true && baselineAfter?.comparable === true;
    const sameBackend = (left, right) => {
        const relation = sudokuRasterBackendRelation(left?.backendSignature, right?.backendSignature);
        return relation.same && !relation.different;
    };
    const differentBackend = (left, right) =>
        sudokuRasterBackendRelation(left?.backendSignature, right?.backendSignature).different;
    const baselinesSameBackend = baselinesComparable && sameBackend(baselineBefore, baselineAfter);
    // Backend contrast counts only with runtime evidence of a different
    // compositor/raster backend from both equal bracket baselines; unknown
    // or equal signatures are noncomparable for the backend contrast only.
    // Flat-paint is the inverse: it counts only on the same actual backend.
    const backendContrastValid =
        baselinesSameBackend &&
        byLabel.get('webgl-only')?.comparable === true &&
        differentBackend(baselineBefore, byLabel.get('webgl-only')) &&
        differentBackend(baselineAfter, byLabel.get('webgl-only'));
    const flatContrastValid =
        baselinesSameBackend &&
        byLabel.get('flat-paint')?.comparable === true &&
        sameBackend(baselineBefore, byLabel.get('flat-paint')) &&
        sameBackend(baselineAfter, byLabel.get('flat-paint'));
    const validContrasts = [];
    if (backendContrastValid) validContrasts.push('webgl-only');
    if (flatContrastValid) validContrasts.push('flat-paint');
    return {
        comparableLabels: runs.filter((run) => run.comparable).map((run) => run.label),
        excludedLabels: runs.filter((run) => !run.comparable).map((run) => run.label),
        measuredWindowRuns: runs
            .filter((run) => run.measuredWindowAttribution === 'measured-window')
            .map((run) => run.label),
        wholeTraceOnlyRuns: runs
            .filter((run) => run.measuredWindowAttribution !== 'measured-window')
            .map((run) => run.label),
        baselinesComparable,
        baselinesSameBackend,
        backendContrastValid,
        flatContrastValid,
        validContrasts,
    };
}

async function readJsonOrNull(path) {
    try {
        const parsed = JSON.parse(await readFile(path, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function runExperimentChild(plan) {
    return new Promise((resolveRun) => {
        const startedAt = Date.now();
        let timedOut = false;
        let settled = false;
        let forceTimer = null;
        let parentCancelled = false;
        let parentSignal = null;
        const child = spawn(process.execPath, plan.commandArgs, {
            env: { ...process.env, ...plan.env },
            stdio: 'inherit',
            detached: true,
        });
        const killGroup = (signal) => {
            try {
                if (child.pid) process.kill(-child.pid, signal);
                else child.kill(signal);
            } catch {
                try {
                    child.kill(signal);
                } catch {
                    // The whole process group is already gone.
                }
            }
        };
        // Escalation is intentionally not cleared when the direct child
        // closes and stays referenced: descendants that survived SIGTERM
        // must still receive SIGKILL within the bounded grace window.
        const scheduleForceKill = () => {
            if (forceTimer) return;
            forceTimer = setTimeout(() => {
                killGroup('SIGKILL');
                if (parentCancelled) process.exit(parentSignal === 'SIGINT' ? 130 : 143);
            }, 5000);
        };
        const onParentSignal = (signal) => {
            parentCancelled = true;
            parentSignal = signal;
            timedOut = true;
            killGroup('SIGTERM');
            scheduleForceKill();
        };
        const onSigint = () => onParentSignal('SIGINT');
        const onSigterm = () => onParentSignal('SIGTERM');
        process.once('SIGINT', onSigint);
        process.once('SIGTERM', onSigterm);
        const removeSignalHandlers = () => {
            process.off('SIGINT', onSigint);
            process.off('SIGTERM', onSigterm);
        };
        const timer = setTimeout(() => {
            timedOut = true;
            killGroup('SIGTERM');
            scheduleForceKill();
        }, plan.timeoutMs);
        const finish = (exitCode) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            // Parent cancelled: never resolve into the next run; the pending
            // escalation above SIGKILLs the group, then exits this process.
            if (parentCancelled) return;
            removeSignalHandlers();
            resolveRun({ exitCode, timedOut, durationMs: Date.now() - startedAt });
        };
        child.on('error', () => finish(null));
        child.on('close', (code) => finish(code));
    });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
    let plans;
    try {
        plans = buildSudokuRasterExperimentPlans();
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 2;
        plans = null;
    }
    if (plans) {
        const revision = plans[0].env.BROWSER_PROFILE_SHA;
        const runs = [];
        for (const plan of plans) {
            console.log(`Sudoku raster experiment ${plan.label} (${plan.variant}) starting`);
            const outcome = await runExperimentChild(plan);
            const profile = await readJsonOrNull(join(plan.outputDir, RASTER_EXPERIMENT_PROFILE_FILE));
            const metadata = await readJsonOrNull(join(plan.outputDir, RASTER_EXPERIMENT_METADATA_FILE));
            let traceFileBytes = null;
            let traceFileValid = false;
            let traceMeasuredWindowEvents = false;
            let traceCommandLineAngle = null;
            const rawTraceFile = profile?.trace?.rawTraceFile;
            if (rawTraceFile === 'sudoku-solo-profile-trace.json') {
                try {
                    const tracePath = join(plan.outputDir, rawTraceFile);
                    const traceStat = await stat(tracePath);
                    if (!traceStat.isFile()) throw new Error('Trace artifact is not a regular file');
                    traceFileBytes = traceStat.size;
                    if (traceStat.size > 0 && traceStat.size <= RASTER_EXPERIMENT_MAX_TRACE_BYTES) {
                        const rawTrace = await readFile(tracePath);
                        const parsedTrace = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawTrace));
                        const traceEvents = Array.isArray(parsedTrace) ? parsedTrace : parsedTrace?.traceEvents;
                        traceFileValid = Array.isArray(traceEvents) && traceEvents.length > 0;
                        if (traceFileValid) {
                            for (const event of traceEvents) {
                                if (!event?.args || typeof event.args !== 'object') continue;
                                const angle = JSON.stringify(event.args).match(/--use-angle=[A-Za-z0-9_-]+/);
                                if (angle) {
                                    traceCommandLineAngle = angle[0];
                                    break;
                                }
                            }
                            const startName = profile?.rasterExperiment?.measuredStartMark?.name;
                            const endName = profile?.rasterExperiment?.measuredEndMark?.name;
                            const finiteTimestamp = (event) =>
                                Number.isFinite(event?.ts) ? event.ts : Number.isFinite(event?.tts) ? event.tts : null;
                            if (typeof startName === 'string' && typeof endName === 'string') {
                                let startTimestamp = null;
                                for (const event of traceEvents) {
                                    if (event?.name !== startName) continue;
                                    startTimestamp = finiteTimestamp(event);
                                    if (startTimestamp !== null) break;
                                }
                                if (startTimestamp !== null) {
                                    for (const event of traceEvents) {
                                        if (event?.name !== endName) continue;
                                        const endTimestamp = finiteTimestamp(event);
                                        if (endTimestamp !== null && endTimestamp >= startTimestamp) {
                                            traceMeasuredWindowEvents = true;
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                    }
                } catch {
                    traceFileBytes = null;
                    traceFileValid = false;
                    traceMeasuredWindowEvents = false;
                    traceCommandLineAngle = null;
                }
            }
            const result = classifySudokuRasterExperimentRun({
                plan,
                exitCode: outcome.exitCode,
                timedOut: outcome.timedOut,
                profile,
                metadata,
                revision,
                checkPerformance: sudokuRasterCheckPerformance,
                traceFileBytes,
                traceFileValid,
                traceMeasuredWindowEvents,
                traceCommandLineAngle,
            });
            runs.push({ ...result, durationMs: outcome.durationMs });
            console.log(
                `Sudoku raster experiment ${plan.label}: exit=${String(outcome.exitCode)} ` +
                    `classification=${result.classification} reasons=${result.reasons.join(',') || 'none'}`,
            );
        }
        const summary = summarizeSudokuRasterExperimentRuns(runs);
        const document = {
            diagnosticOnly: true,
            qualifying: false,
            disposableExperiment: true,
            doNotMerge: true,
            revision,
            chromiumDocs: 'https://chromium.googlesource.com/chromium/src/+/main/docs/gpu/swiftshader.md',
            runs,
            comparableLabels: summary.comparableLabels,
            excludedLabels: summary.excludedLabels,
            measuredWindowRuns: summary.measuredWindowRuns,
            wholeTraceOnlyRuns: summary.wholeTraceOnlyRuns,
            baselinesComparable: summary.baselinesComparable,
            baselinesSameBackend: summary.baselinesSameBackend,
            backendContrastValid: summary.backendContrastValid,
            flatContrastValid: summary.flatContrastValid,
            validContrasts: summary.validContrasts,
            limitation:
                'Raw traces are retained per variant for independent review. Measured-window marks are ' +
                'attempted only in the document-token-guarded sampling document; after a journey reload ' +
                'they record applied=false in each profile rasterExperiment field instead of being faked, and ' +
                'such runs are labelled whole-trace-only, never measured-window evidence. ' +
                'A comparable performance-gate exit is non-qualifying evidence, never a pass. ' +
                'A contrast is valid only when both baselines and the variant run are themselves comparable.',
        };
        await mkdir(RASTER_EXPERIMENT_OUTPUT_ROOT, { recursive: true });
        await writeFile(
            join(RASTER_EXPERIMENT_OUTPUT_ROOT, RASTER_EXPERIMENT_SUMMARY_FILE),
            JSON.stringify(document, null, 2) + '\n',
        );
        console.log(
            `Sudoku raster experiment summary: comparable=${summary.comparableLabels.join(',') || 'none'} ` +
                `excluded=${summary.excludedLabels.join(',') || 'none'} ` +
                `validContrasts=${summary.validContrasts.join(',') || 'none'}`,
        );
        process.exitCode = summary.validContrasts.length > 0 ? 0 : 1;
    }
}
