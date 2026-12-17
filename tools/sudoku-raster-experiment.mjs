import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
export const FLAT_PAINT_SCREENSHOT_FILE = 'sudoku-raster-flat-paint.png';
export const FLAT_PAINT_MIN_CONTRAST_RATIO = 3;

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
    const token =
        globalThis.crypto?.randomUUID?.() ?? `doc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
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
    const parseColor = (value) => {
        const match = String(value).match(/rgba?\(([^)]+)\)/);
        if (!match) return null;
        const parts = match[1]
            .replace('/', ',')
            .split(/[\s,]+/)
            .filter(Boolean)
            .map((part) => Number.parseFloat(part));
        if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null;
        return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    };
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
    let minContrastRatio = null;
    const backgroundColors = new Set();
    for (const cell of cells) {
        const style = getComputedStyle(cell);
        if (style.backgroundImage !== 'none') allCellBackgroundsFlat = false;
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
        boardBoxShadowFlat: boardBoxShadow === 'inset 0 0 0 1px rgba(120, 90, 20, 0.35)',
        allCellBackgroundsFlat,
        distinctCellBackgroundColors: [...backgroundColors],
        distinctCellBackgroundColorCount: backgroundColors.size,
        minContrastRatio,
        minContrastPassed: minContrastRatio !== null && minContrastRatio >= 3,
    };
}

export function validateFlatPaintProof(proof) {
    if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return ['missing-flat-paint-proof'];
    const reasons = [];
    if (proof.stageCount !== 1) reasons.push(`stage-count:${String(proof.stageCount)}`);
    if (proof.boardCount !== 1) reasons.push(`board-count:${String(proof.boardCount)}`);
    if (proof.cellCount !== 81) reasons.push(`cell-count:${String(proof.cellCount)}`);
    if (proof.cellOrderMatchesDomOrder !== true) reasons.push('cell-order-not-proven');
    if (proof.stylePresent !== true) reasons.push('flat-paint-style-not-applied');
    if (proof.boardBoxShadowFlat !== true) reasons.push('board-blurred-shadow-not-removed');
    if (proof.allCellBackgroundsFlat !== true) reasons.push('cell-gradient-not-removed');
    if (!(proof.distinctCellBackgroundColorCount >= 3)) reasons.push('insufficient-solid-state-colors');
    if (!Number.isFinite(proof.minContrastRatio) || proof.minContrastRatio < FLAT_PAINT_MIN_CONTRAST_RATIO)
        reasons.push('insufficient-measured-contrast');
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

export function classifySudokuRasterExperimentRun({ plan, exitCode, timedOut = false, profile, metadata, revision }) {
    const reasons = [];
    if (!plan || typeof plan !== 'object') throw new TypeError('Experiment run plan is missing');
    if (timedOut) reasons.push('child-timeout');
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) reasons.push('missing-profile');
    if (profile?.journeyStatus !== 'complete') reasons.push(`journey-status:${String(profile?.journeyStatus ?? null)}`);
    if (profile?.diagnosticOnly !== true) reasons.push('profile-not-diagnostic-only');
    if (profile?.id !== 'sudoku') reasons.push('profile-game-mismatch');
    if (profile?.mode !== 'solo') reasons.push('profile-mode-mismatch');
    if (profile?.profileGame !== 'sudoku') reasons.push('profile-env-mismatch');
    if (revision && profile?.testRevision?.sha !== revision) reasons.push('profile-revision-mismatch');

    const trace = profile?.trace ?? null;
    if (trace?.status !== 'complete') reasons.push(`trace-status:${String(trace?.status ?? null)}`);
    if (trace?.truncated !== false) reasons.push('trace-truncated');
    if (trace?.complete?.dataLossOccurred !== false) reasons.push('trace-data-loss-not-disproven');
    if (typeof trace?.rawTraceFile !== 'string' || trace.rawTraceFile === '') reasons.push('missing-raw-trace');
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

    const expectedArgs = sudokuRasterBrowserArgs(plan.variant);
    if (metadata?.variant !== plan.variant) reasons.push('variant-metadata-mismatch');
    if (JSON.stringify(metadata?.browserArgs ?? null) !== JSON.stringify(expectedArgs))
        reasons.push('browser-args-mismatch');
    if (typeof metadata?.chromium !== 'string' || metadata.chromium === '') reasons.push('missing-chromium-version');
    if (plan.variant === 'flat-paint')
        for (const reason of validateFlatPaintProof(metadata?.flatPaintProof)) reasons.push(reason);

    if (!timedOut && exitCode !== 0 && exitCode !== 1) reasons.push(`unexpected-child-exit:${String(exitCode)}`);

    const comparable = reasons.length === 0;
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
    return {
        comparableLabels: runs.filter((run) => run.comparable).map((run) => run.label),
        excludedLabels: runs.filter((run) => !run.comparable).map((run) => run.label),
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
                    // The child already exited.
                }
            }
        };
        const timer = setTimeout(() => {
            timedOut = true;
            killGroup('SIGTERM');
            forceTimer = setTimeout(() => killGroup('SIGKILL'), 5000);
            forceTimer.unref?.();
        }, plan.timeoutMs);
        const finish = (exitCode) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (forceTimer) clearTimeout(forceTimer);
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
            const result = classifySudokuRasterExperimentRun({
                plan,
                exitCode: outcome.exitCode,
                timedOut: outcome.timedOut,
                profile,
                metadata,
                revision,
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
            limitation:
                'Raw traces are retained per variant for independent review. Measured-window marks are ' +
                'attempted only in the document-token-guarded sampling document; after a journey reload ' +
                'they record applied=false in each profile rasterExperiment field instead of being faked. ' +
                'A comparable performance-gate exit is non-qualifying evidence, never a pass.',
        };
        await mkdir(RASTER_EXPERIMENT_OUTPUT_ROOT, { recursive: true });
        await writeFile(
            join(RASTER_EXPERIMENT_OUTPUT_ROOT, RASTER_EXPERIMENT_SUMMARY_FILE),
            JSON.stringify(document, null, 2) + '\n',
        );
        console.log(
            `Sudoku raster experiment summary: comparable=${summary.comparableLabels.join(',') || 'none'} ` +
                `excluded=${summary.excludedLabels.join(',') || 'none'}`,
        );
        process.exitCode = summary.comparableLabels.length > 0 ? 0 : 1;
    }
}
