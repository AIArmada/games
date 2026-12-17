import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
    BASELINE_BROWSER_ARGS,
    FLAT_PAINT_CSS,
    FLAT_PAINT_MIN_CONTRAST_RATIO,
    RASTER_EXPERIMENT_RUNS,
    RASTER_EXPERIMENT_TIMEOUT_MS,
    SUDOKU_RASTER_EXPERIMENT_ENV,
    buildSudokuRasterExperimentPlans,
    classifySudokuRasterExperimentRun,
    collectSudokuFlatPaintProof,
    collectSudokuRasterBackendEvidence,
    installSudokuRasterExperimentInit,
    pickSudokuRasterExperimentRevision,
    readSudokuRasterExperimentVariant,
    resolveSudokuRasterExperiment,
    sudokuRasterBrowserArgs,
    summarizeSudokuRasterExperimentRuns,
    validateSudokuRasterStyleProof,
} from './sudoku-raster-experiment.mjs';
import { checkPerformance as canonicalCheckPerformance } from './browser-performance.mjs';

const REVISION = '574e261e7bbdbcef1e44cf8434ac3d6e04ce02ff';
const LOCAL_URL = 'http://127.0.0.1:8000/play/sudoku';

function validEnv(variant) {
    return { [SUDOKU_RASTER_EXPERIMENT_ENV]: variant, BROWSER_PROFILE_GAME: 'sudoku' };
}

await test('absent variant resolves to null and leaves baseline flags untouched', () => {
    assert.equal(readSudokuRasterExperimentVariant({}), null);
    assert.equal(readSudokuRasterExperimentVariant({ [SUDOKU_RASTER_EXPERIMENT_ENV]: '' }), null);
    assert.equal(
        resolveSudokuRasterExperiment({
            env: {},
            slug: 'fast-tap',
            pageUrl: 'https://games.example/play/fast-tap',
            suite: 'all',
        }),
        null,
    );
    assert.deepEqual(sudokuRasterBrowserArgs(null), BASELINE_BROWSER_ARGS);
    assert.deepEqual(sudokuRasterBrowserArgs(undefined), BASELINE_BROWSER_ARGS);
    assert.deepEqual(sudokuRasterBrowserArgs('baseline'), BASELINE_BROWSER_ARGS);
    assert.deepEqual(sudokuRasterBrowserArgs('flat-paint'), BASELINE_BROWSER_ARGS);
});

await test('variant allowlist accepts only the three fixed experiments', () => {
    for (const variant of ['baseline', 'webgl-only', 'flat-paint'])
        assert.equal(readSudokuRasterExperimentVariant(validEnv(variant)), variant);
    for (const invalid of ['swiftshader', 'BASELINE', 'baseline ', '--use-angle=swiftshader-webgl', 'all'])
        assert.throws(() => readSudokuRasterExperimentVariant(validEnv(invalid)), /must be one of/);
});

await test('variant guards require sudoku slug, profile env, solo-local suite and a local URL before launch', () => {
    const base = { env: validEnv('webgl-only'), slug: 'sudoku', pageUrl: LOCAL_URL, suite: 'solo-local' };
    assert.equal(resolveSudokuRasterExperiment(base), 'webgl-only');
    assert.equal(
        resolveSudokuRasterExperiment({ ...base, pageUrl: 'http://localhost:8000/play/sudoku' }),
        'webgl-only',
    );
    assert.equal(resolveSudokuRasterExperiment({ ...base, pageUrl: 'http://[::1]:8000/play/sudoku' }), 'webgl-only');
    assert.throws(() => resolveSudokuRasterExperiment({ ...base, slug: 'fast-tap' }), /exact selected slug sudoku/);
    assert.throws(() => resolveSudokuRasterExperiment({ ...base, slug: undefined }), /exact selected slug sudoku/);
    assert.throws(
        () => resolveSudokuRasterExperiment({ ...base, env: { [SUDOKU_RASTER_EXPERIMENT_ENV]: 'webgl-only' } }),
        /BROWSER_PROFILE_GAME=sudoku/,
    );
    assert.throws(
        () => resolveSudokuRasterExperiment({ ...base, env: validEnv('webgl-only'), suite: 'all' }),
        /solo-local/,
    );
    assert.throws(() => resolveSudokuRasterExperiment({ ...base, suite: 'party' }), /solo-local/);
    assert.throws(
        () => resolveSudokuRasterExperiment({ ...base, pageUrl: 'https://games.example/play/sudoku' }),
        /local URL/,
    );
    assert.throws(() => resolveSudokuRasterExperiment({ ...base, pageUrl: 'not a url' }), /local URL/);
    assert.throws(() => resolveSudokuRasterExperiment({ ...base, pageUrl: undefined }), /local URL/);
});

await test('webgl-only swaps exactly the angle flag and nothing else', () => {
    const args = sudokuRasterBrowserArgs('webgl-only');
    assert.equal(args.length, BASELINE_BROWSER_ARGS.length);
    assert.deepEqual(
        args
            .map((arg, index) => (arg === BASELINE_BROWSER_ARGS[index] ? null : index))
            .filter((index) => index !== null),
        [BASELINE_BROWSER_ARGS.indexOf('--use-angle=swiftshader')],
    );
    assert.ok(args.includes('--use-angle=swiftshader-webgl'));
    assert.ok(!args.includes('--use-angle=swiftshader'));
    assert.throws(() => sudokuRasterBrowserArgs('--use-angle=swiftshader-webgl'), /Unknown Sudoku raster/);
});

await test('flat-paint CSS removes only the blurred board shadow and cell gradients within the stage', () => {
    assert.ok(FLAT_PAINT_CSS.includes('box-shadow: inset 0 0 0 1px rgba(120, 90, 20, 0.35) !important;'));
    assert.ok(!FLAT_PAINT_CSS.includes('40px'));
    assert.ok(FLAT_PAINT_CSS.includes('background-image: none !important;'));
    assert.ok(FLAT_PAINT_CSS.includes('[data-given="true"]'));
    assert.ok(FLAT_PAINT_CSS.includes('[data-conflict="true"]'));
    assert.ok(FLAT_PAINT_CSS.includes('[data-highlighted="true"]'));
    assert.equal(FLAT_PAINT_MIN_CONTRAST_RATIO, 3);
    const rules = FLAT_PAINT_CSS.split('}')
        .map((rule) => rule.trim())
        .filter(Boolean);
    for (const rule of rules) {
        const selector = rule.slice(0, rule.indexOf('{')).trim();
        for (const part of selector.split(',').map((entry) => entry.trim()))
            assert.ok(part.startsWith('[data-testid="sudoku-stage"]'), part);
        assert.doesNotMatch(
            rule,
            /(?:^|[;{])\s*(width|height|position|display|opacity|visibility|transform|top|left|right|bottom)\s*:/,
        );
    }
    const gardenSelectors = FLAT_PAINT_CSS.match(/:nth-child\(\d+\)/g) ?? [];
    assert.equal(gardenSelectors.length, 81);
    const gardenColors = new Set(
        [...FLAT_PAINT_CSS.matchAll(/nth-child/g)].length === 81
            ? [...FLAT_PAINT_CSS.matchAll(/background-color: (#[0-9a-f]{6}) !important;/g)].map((match) => match[1])
            : [],
    );
    assert.equal(gardenColors.size, 9 + 5);
    const genericConflictIndex = FLAT_PAINT_CSS.indexOf('[data-conflict="true"] {');
    const givenConflictIndex = FLAT_PAINT_CSS.indexOf('[data-given="true"][data-conflict="true"]');
    assert.ok(givenConflictIndex > genericConflictIndex);
    assert.ok(FLAT_PAINT_CSS.includes('background-color: #be123c !important;'));
    const luminanceHex = (hex) => {
        const linear = [1, 3, 5]
            .map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
            .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };
    const givenConflictContrast = (luminanceHex('#fffbeb') + 0.05) / (luminanceHex('#be123c') + 0.05);
    assert.ok(givenConflictContrast >= 3, `given+conflict contrast ${givenConflictContrast}`);
});

await test('style proof validation is per-variant and fails closed without fabricated fields', () => {
    const flatPassing = {
        stageCount: 1,
        boardCount: 1,
        cellCount: 81,
        cellOrderMatchesDomOrder: true,
        stylePresent: true,
        boardShadowIsFlat: true,
        boardShadowIsOriginal: false,
        allCellBackgroundsFlat: true,
        gradientCellCount: 0,
        distinctCellBackgroundColorCount: 12,
        minContrastRatio: 4.5,
    };
    const baselinePassing = {
        ...flatPassing,
        stylePresent: false,
        boardShadowIsFlat: false,
        boardShadowIsOriginal: true,
        allCellBackgroundsFlat: false,
        gradientCellCount: 81,
        minContrastRatio: 1.2,
    };
    assert.deepEqual(validateSudokuRasterStyleProof(flatPassing, 'flat-paint'), []);
    assert.deepEqual(validateSudokuRasterStyleProof(baselinePassing, 'baseline'), []);
    assert.deepEqual(validateSudokuRasterStyleProof(baselinePassing, 'webgl-only'), []);
    assert.deepEqual(validateSudokuRasterStyleProof(null, 'baseline'), ['missing-style-proof']);
    assert.deepEqual(validateSudokuRasterStyleProof({ ...flatPassing, cellCount: 80 }, 'flat-paint'), [
        'cell-count:80',
    ]);
    assert.ok(
        validateSudokuRasterStyleProof({ ...flatPassing, boardShadowIsFlat: false }, 'flat-paint').includes(
            'board-blurred-shadow-not-removed',
        ),
    );
    assert.ok(
        validateSudokuRasterStyleProof({ ...flatPassing, minContrastRatio: 2.9 }, 'flat-paint').includes(
            'insufficient-measured-contrast',
        ),
    );
    assert.ok(
        validateSudokuRasterStyleProof({ ...baselinePassing, stylePresent: true }, 'baseline').includes(
            'unexpected-experiment-style',
        ),
    );
    assert.ok(validateSudokuRasterStyleProof(baselinePassing, 'flat-paint').length > 0);
    assert.ok(validateSudokuRasterStyleProof(flatPassing, 'baseline').length > 0);
});

await test('style proof compares browser-normalized shadows and canvas-converted colors', () => {
    const canonicalFlat = 'rgba(120, 90, 20, 0.35) 0px 0px 0px 1px inset';
    const canonicalOriginal = 'rgba(0, 0, 0, 0.35) 0px 18px 40px 0px, rgba(120, 90, 20, 0.35) 0px 0px 0px 1px inset';
    const darkCellColors = ['oklch(0.45 0.06 210)', 'oklch(0.55 0.07 150)', 'oklch(0.6 0.08 80)'];
    const colorBytes = new Map([
        ['rgb(230, 215, 168)', [230, 215, 168, 255]],
        ['oklch(0.99 0.02 180)', [240, 253, 244, 255]],
        [darkCellColors[0], [35, 101, 117, 255]],
        [darkCellColors[1], [39, 116, 93, 255]],
        [darkCellColors[2], [101, 116, 52, 255]],
        ['rgba(0, 0, 0, 0)', [0, 0, 0, 0]],
    ]);
    const context = {
        fillStyle: '',
        pixel: [0, 0, 0, 0],
        clearRect() {
            this.pixel = [0, 0, 0, 0];
        },
        fillRect() {
            this.pixel = colorBytes.get(this.fillStyle) ?? [0, 0, 0, 255];
        },
        getImageData() {
            return { data: this.pixel };
        },
    };
    const collectWith = (flat) => {
        const cells = Array.from({ length: 81 }, (_, index) => ({
            dataset: { testid: `sudoku-cell-${index}` },
            __computed: {
                backgroundImage: flat ? 'none' : 'linear-gradient(160deg, #1d4e5f, #2a7d8c)',
                backgroundColor: flat ? darkCellColors[index % 3] : 'rgba(0, 0, 0, 0)',
                color: 'oklch(0.99 0.02 180)',
            },
        }));
        const board = {
            children: cells,
            __computed: { boxShadow: flat ? canonicalFlat : canonicalOriginal, backgroundColor: 'rgb(230, 215, 168)' },
            querySelectorAll: () => cells,
        };
        const stage = {};
        const previousDocument = globalThis.document;
        const previousComputed = globalThis.getComputedStyle;
        globalThis.document = {
            createElement: (tag) =>
                tag === 'canvas'
                    ? { width: 0, height: 0, getContext: () => context }
                    : {
                          style: {},
                          remove() {},
                      },
            body: { appendChild() {} },
            documentElement: { appendChild() {} },
            querySelector: () => (flat ? {} : null),
            querySelectorAll: (selector) => (selector.includes(':has') ? [board] : [stage]),
        };
        globalThis.getComputedStyle = (element) => {
            if (element.style?.boxShadow)
                return { boxShadow: element.style.boxShadow.includes('40px') ? canonicalOriginal : canonicalFlat };
            return element.__computed;
        };
        try {
            return collectSudokuFlatPaintProof();
        } finally {
            if (previousDocument === undefined) delete globalThis.document;
            else globalThis.document = previousDocument;
            if (previousComputed === undefined) delete globalThis.getComputedStyle;
            else globalThis.getComputedStyle = previousComputed;
        }
    };
    const flatProof = collectWith(true);
    assert.equal(flatProof.boardShadowIsFlat, true);
    assert.equal(flatProof.boardShadowIsOriginal, false);
    assert.equal(flatProof.allCellBackgroundsFlat, true);
    assert.equal(flatProof.gradientCellCount, 0);
    assert.ok(flatProof.minContrastRatio >= 3);
    assert.deepEqual(validateSudokuRasterStyleProof(flatProof, 'flat-paint'), []);

    const baselineProof = collectWith(false);
    assert.equal(baselineProof.boardShadowIsOriginal, true);
    assert.equal(baselineProof.gradientCellCount, 81);
    assert.equal(baselineProof.stylePresent, false);
    assert.ok(baselineProof.minContrastRatio < 3);
    assert.deepEqual(validateSudokuRasterStyleProof(baselineProof, 'baseline'), []);
    assert.ok(validateSudokuRasterStyleProof(baselineProof, 'flat-paint').length > 0);
});

await test('backend evidence is collected from the running browser over CDP and detached', async () => {
    let sent = null;
    let detached = false;
    const session = {
        send: async (method) => {
            sent = method;
            return {
                gpu: {
                    featureStatus: { webgl: 'enabled', oop_compositing: 'disabled', nested: { ignored: true } },
                    auxAttributes: {
                        glRenderer: 'SwiftShader Device (Google Inc.)',
                        glVendor: 'Google Inc.',
                        glVersion: 'OpenGL ES 3.0',
                        glExtensions: ['extension-a'],
                    },
                },
            };
        },
        detach: async () => {
            detached = true;
        },
    };
    const evidence = await collectSudokuRasterBackendEvidence({ newBrowserCDPSession: async () => session });
    assert.equal(sent, 'SystemInfo.getInfo');
    assert.equal(detached, true);
    assert.equal(evidence.available, true);
    assert.equal(evidence.glRenderer, 'SwiftShader Device (Google Inc.)');
    assert.deepEqual(evidence.featureStatus, { webgl: 'enabled', oop_compositing: 'disabled' });

    const failed = await collectSudokuRasterBackendEvidence({
        newBrowserCDPSession: async () => {
            throw new Error('no cdp');
        },
    });
    assert.equal(failed.available, false);
    assert.match(failed.error, /no cdp/);
});

await test('backend evidence CDP operations are timeout-bounded and late sessions detach', async () => {
    let detached = false;
    const hanging = await collectSudokuRasterBackendEvidence(
        {
            newBrowserCDPSession: async () => ({
                send: () => new Promise(() => {}),
                detach: async () => {
                    detached = true;
                },
            }),
        },
        20,
    );
    assert.equal(hanging.available, false);
    assert.match(hanging.error, /SystemInfo\.getInfo timed out/);
    assert.equal(detached, true);

    let lateDetached = false;
    const lateSession = {
        send: async () => ({ gpu: {} }),
        detach: async () => {
            lateDetached = true;
        },
    };
    const late = await collectSudokuRasterBackendEvidence(
        {
            newBrowserCDPSession: () =>
                new Promise((resolve) => {
                    setTimeout(() => resolve(lateSession), 30);
                }),
        },
        10,
    );
    assert.equal(late.available, false);
    assert.match(late.error, /CDP session creation timed out/);
    await new Promise((resolve) => {
        setTimeout(resolve, 60);
    });
    assert.equal(lateDetached, true);
});

await test('experiment plans are fixed sequential children with exact revision and isolated outputs', () => {
    assert.deepEqual(
        RASTER_EXPERIMENT_RUNS.map((run) => run.label),
        ['baseline-before', 'webgl-only', 'flat-paint', 'baseline-after'],
    );
    assert.equal(RASTER_EXPERIMENT_TIMEOUT_MS, 120000);
    const plans = buildSudokuRasterExperimentPlans({
        env: { GITHUB_SHA: REVISION, BROWSER_BASE_URL: 'http://127.0.0.1:8000' },
    });
    assert.equal(plans.length, 4);
    for (const plan of plans) {
        assert.deepEqual(plan.commandArgs, ['tools/browser-smoke.mjs', 'sudoku']);
        assert.equal(plan.timeoutMs, 120000);
        assert.equal(plan.outputDir, `browser-artifacts/sudoku-raster-experiment/${plan.label}`);
        assert.equal(plan.env.BROWSER_ARTIFACTS, plan.outputDir);
        assert.equal(plan.env.BROWSER_TEST_SUITE, 'solo-local');
        assert.equal(plan.env.BROWSER_PROFILE_GAME, 'sudoku');
        assert.equal(plan.env[SUDOKU_RASTER_EXPERIMENT_ENV], plan.variant);
        assert.equal(plan.env.BROWSER_PROFILE_SHA, REVISION);
        assert.equal(plan.env.BROWSER_BASE_URL, 'http://127.0.0.1:8000');
    }
    assert.throws(() => buildSudokuRasterExperimentPlans({ env: {} }), /exact BROWSER_PROFILE_SHA or GITHUB_SHA/);
    assert.throws(
        () => buildSudokuRasterExperimentPlans({ env: { GITHUB_SHA: 'not-a-sha' } }),
        /exact BROWSER_PROFILE_SHA or GITHUB_SHA/,
    );
    assert.throws(
        () =>
            buildSudokuRasterExperimentPlans({
                env: { GITHUB_SHA: REVISION, BROWSER_BASE_URL: 'https://games.example' },
            }),
        /local URL/,
    );
    assert.equal(
        pickSudokuRasterExperimentRevision({ BROWSER_PROFILE_SHA: REVISION, GITHUB_SHA: '0'.repeat(40) }),
        REVISION,
    );
    assert.equal(pickSudokuRasterExperimentRevision({ BROWSER_PROFILE_SHA: 'bogus', GITHUB_SHA: REVISION }), REVISION);
});

function fakeCheckPerformance(sample) {
    if (!Number.isInteger(sample.frames) || sample.frames < 24) throw new Error('frames');
    for (const value of [sample.playableMs, sample.medianFrameMs, sample.p95FrameMs, sample.peakHeapBytes])
        if (!Number.isFinite(value) || value <= 0) throw new Error('measurement');
    if (sample.playableMs > 30000) throw new Error('playable');
    if (sample.medianFrameMs > 1000 / 30 + 1) throw new Error('median floor');
    if (sample.peakHeapBytes > 512 * 1024 ** 2) throw new Error('heap');
}

function classifyRun({ plan, exitCode = 0, timedOut = false, profile, metadata, ...rest }) {
    return classifySudokuRasterExperimentRun({
        plan,
        exitCode,
        timedOut,
        profile,
        metadata,
        revision: REVISION,
        checkPerformance: fakeCheckPerformance,
        traceFileBytes: 1024,
        traceFileValid: true,
        traceMeasuredWindowEvents: true,
        ...rest,
    });
}

function completeProfile(variant) {
    return {
        diagnosticOnly: true,
        qualifying: false,
        journeyStatus: 'complete',
        id: 'sudoku',
        mode: 'solo',
        profileGame: 'sudoku',
        chromium: 'fake-chromium',
        testRevision: { sha: REVISION, source: 'BROWSER_PROFILE_SHA' },
        errors: [],
        trace: {
            status: 'complete',
            truncated: false,
            complete: { dataLossOccurred: false, hasStream: true },
            rawTraceFile: 'sudoku-solo-profile-trace.json',
            retainedBytes: 1024,
            summary: { totalEvents: 42, watched: [] },
        },
        sample: { playableMs: 900, frames: 30, medianFrameMs: 20, p95FrameMs: 40, peakHeapBytes: 2 ** 26 },
        rasterExperiment: {
            variant,
            measuredStartMark: { applied: true },
            measuredEndMark: { applied: true },
        },
    };
}

function completeMetadata(variant) {
    const flat = variant === 'flat-paint';
    const webglOnly = variant === 'webgl-only';
    return {
        diagnosticOnly: true,
        qualifying: false,
        variant,
        browserArgs: sudokuRasterBrowserArgs(variant),
        chromium: 'fake-chromium',
        backendEvidence: {
            available: true,
            glRenderer: webglOnly ? null : 'SwiftShader Device (Google Inc.)',
            glVendor: webglOnly ? null : 'Google Inc.',
            glVersion: webglOnly ? null : 'OpenGL ES 3.0',
            featureStatus: webglOnly
                ? { gpu_compositing: 'disabled', rasterization: 'disabled', webgl: 'enabled' }
                : { gpu_compositing: 'enabled', rasterization: 'enabled', webgl: 'enabled' },
            error: null,
        },
        sudokuStyleProof: {
            stageCount: 1,
            boardCount: 1,
            cellCount: 81,
            cellOrderMatchesDomOrder: true,
            stylePresent: flat,
            boardShadowIsFlat: flat,
            boardShadowIsOriginal: !flat,
            allCellBackgroundsFlat: flat,
            gradientCellCount: flat ? 0 : 81,
            distinctCellBackgroundColorCount: 12,
            minContrastRatio: flat ? 4.5 : 1.2,
        },
    };
}

await test('classification only compares complete proven runs', () => {
    const plans = buildSudokuRasterExperimentPlans({
        env: { GITHUB_SHA: REVISION, BROWSER_BASE_URL: 'http://127.0.0.1:8000' },
    });
    const baseline = plans[0];
    const passing = classifyRun({
        plan: baseline,
        profile: completeProfile('baseline'),
        metadata: completeMetadata('baseline'),
    });
    assert.equal(passing.comparable, true);
    assert.equal(passing.classification, 'comparable');
    assert.equal(passing.metrics.frames, 30);
    assert.equal(passing.measuredWindowAttribution, 'measured-window');

    const unmarkedProfile = completeProfile('baseline');
    unmarkedProfile.rasterExperiment = {
        variant: 'baseline',
        measuredStartMark: { applied: false },
        measuredEndMark: { applied: true },
    };
    const unmarked = classifyRun({
        plan: baseline,
        profile: unmarkedProfile,
        metadata: completeMetadata('baseline'),
    });
    assert.equal(unmarked.comparable, true);
    assert.equal(unmarked.measuredWindowAttribution, 'whole-trace-only');

    const noMarkEvents = classifyRun({
        plan: baseline,
        profile: completeProfile('baseline'),
        metadata: completeMetadata('baseline'),
        traceMeasuredWindowEvents: false,
    });
    assert.equal(noMarkEvents.comparable, true);
    assert.equal(noMarkEvents.measuredWindowAttribution, 'whole-trace-only');

    const angleMismatch = classifyRun({
        plan: baseline,
        profile: completeProfile('baseline'),
        metadata: completeMetadata('baseline'),
        traceCommandLineAngle: '--use-angle=swiftshader-webgl',
    });
    assert.equal(angleMismatch.comparable, false);
    assert.ok(angleMismatch.reasons.includes('trace-command-line-angle-mismatch'));

    const floorProfile = completeProfile('baseline');
    floorProfile.sample = { ...floorProfile.sample, medianFrameMs: 50 };
    const floor = classifyRun({
        plan: baseline,
        exitCode: 1,
        profile: floorProfile,
        metadata: completeMetadata('baseline'),
    });
    assert.equal(floor.comparable, true);
    assert.equal(floor.classification, 'comparable-nonqualifying-performance-gate');

    const canonicalFloor = classifyRun({
        plan: baseline,
        exitCode: 1,
        profile: floorProfile,
        metadata: completeMetadata('baseline'),
        checkPerformance: canonicalCheckPerformance,
    });
    assert.equal(canonicalFloor.comparable, true);
    assert.equal(canonicalFloor.classification, 'comparable-nonqualifying-performance-gate');

    const heapProfile = completeProfile('baseline');
    heapProfile.sample = { ...heapProfile.sample, peakHeapBytes: 2 ** 30 };
    const heapExit = classifyRun({
        plan: baseline,
        exitCode: 1,
        profile: heapProfile,
        metadata: completeMetadata('baseline'),
    });
    assert.equal(heapExit.comparable, false);
    assert.ok(heapExit.reasons.includes('exit1-not-sole-median-floor-failure'));

    const inconsistentExit = classifyRun({
        plan: baseline,
        exitCode: 0,
        profile: floorProfile,
        metadata: completeMetadata('baseline'),
    });
    assert.equal(inconsistentExit.comparable, false);
    assert.ok(inconsistentExit.reasons.includes('exit0-but-performance-gate-fails'));

    const webglPlan = plans[1];
    const webglWithoutBackend = classifyRun({
        plan: webglPlan,
        profile: completeProfile('webgl-only'),
        metadata: {
            ...completeMetadata('webgl-only'),
            backendEvidence: { available: false, glRenderer: null, error: 'no cdp' },
        },
    });
    assert.equal(webglWithoutBackend.comparable, false);
    assert.ok(webglWithoutBackend.reasons.includes('missing-runtime-backend-evidence'));

    const webglWithSoftwareCompositing = classifyRun({
        plan: webglPlan,
        profile: completeProfile('webgl-only'),
        metadata: completeMetadata('webgl-only'),
        traceCommandLineAngle: '--use-angle=swiftshader-webgl',
    });
    assert.equal(webglWithSoftwareCompositing.comparable, true);
    assert.deepEqual(webglWithSoftwareCompositing.backendSignature, {
        gpu_compositing: 'disabled',
        rasterization: 'disabled',
        glRenderer: null,
        traceCommandLineAngle: '--use-angle=swiftshader-webgl',
    });

    const flatPlan = plans[2];
    const flatWithoutProof = classifyRun({
        plan: flatPlan,
        profile: completeProfile('flat-paint'),
        metadata: completeMetadata('baseline'),
    });
    assert.equal(flatWithoutProof.comparable, false);
    assert.equal(flatWithoutProof.classification, 'excluded');

    for (const mutated of [
        { profile: null, metadata: completeMetadata('baseline') },
        {
            profile: { ...completeProfile('baseline'), journeyStatus: 'failed' },
            metadata: completeMetadata('baseline'),
        },
        {
            profile: {
                ...completeProfile('baseline'),
                trace: { ...completeProfile('baseline').trace, status: 'truncated', truncated: true },
            },
            metadata: completeMetadata('baseline'),
        },
        {
            profile: {
                ...completeProfile('baseline'),
                sample: { ...completeProfile('baseline').sample, medianFrameMs: null },
            },
            metadata: completeMetadata('baseline'),
        },
        { profile: completeProfile('baseline'), metadata: { ...completeMetadata('baseline'), browserArgs: [] } },
        {
            profile: { ...completeProfile('baseline'), testRevision: { sha: '0'.repeat(40) } },
            metadata: completeMetadata('baseline'),
        },
        {
            profile: { ...completeProfile('baseline'), rasterExperiment: { variant: 'flat-paint' } },
            metadata: completeMetadata('baseline'),
        },
        {
            profile: { ...completeProfile('baseline'), qualifying: true },
            metadata: completeMetadata('baseline'),
        },
        {
            profile: { ...completeProfile('baseline'), errors: ['pageerror'] },
            metadata: completeMetadata('baseline'),
        },
        {
            profile: { ...completeProfile('baseline'), chromium: 'other-chromium' },
            metadata: completeMetadata('baseline'),
        },
        {
            profile: completeProfile('baseline'),
            metadata: completeMetadata('baseline'),
            traceFileBytes: 999,
        },
        {
            profile: completeProfile('baseline'),
            metadata: completeMetadata('baseline'),
            traceFileValid: false,
        },
        {
            profile: {
                ...completeProfile('baseline'),
                trace: { ...completeProfile('baseline').trace, rawTraceFile: 'sudoku-solo-profile-trace-partial.json' },
            },
            metadata: completeMetadata('baseline'),
        },
    ]) {
        const result = classifyRun({ plan: baseline, ...mutated });
        assert.equal(result.comparable, false);
        assert.equal(result.classification, 'excluded');
        assert.ok(result.reasons.length > 0);
    }

    const timedOut = classifyRun({
        plan: baseline,
        exitCode: null,
        timedOut: true,
        profile: completeProfile('baseline'),
        metadata: completeMetadata('baseline'),
    });
    assert.equal(timedOut.comparable, false);
    assert.ok(timedOut.reasons.includes('child-timeout'));
});

await test('contrasts require both baselines comparable and proven-equal backends', () => {
    const baselineSignature = {
        gpu_compositing: 'enabled',
        rasterization: 'enabled',
        glRenderer: 'SwiftShader Device (Google Inc.)',
        traceCommandLineAngle: '--use-angle=swiftshader',
    };
    const webglSignature = {
        gpu_compositing: 'disabled',
        rasterization: 'disabled',
        glRenderer: null,
        traceCommandLineAngle: '--use-angle=swiftshader-webgl',
    };
    const unknownSignature = {
        gpu_compositing: null,
        rasterization: null,
        glRenderer: null,
        traceCommandLineAngle: null,
    };
    const run = (label, comparable, backendSignature, measuredWindowAttribution = 'whole-trace-only') => ({
        label,
        comparable,
        backendSignature,
        measuredWindowAttribution,
    });
    const proven = (webglSignatureValue, flatSignatureValue) => [
        run('baseline-before', true, baselineSignature, 'measured-window'),
        run('webgl-only', true, webglSignatureValue),
        run('flat-paint', true, flatSignatureValue),
        run('baseline-after', true, baselineSignature),
    ];

    const both = summarizeSudokuRasterExperimentRuns(proven(webglSignature, baselineSignature));
    assert.equal(both.baselinesComparable, true);
    assert.equal(both.baselinesSameBackend, true);
    assert.equal(both.backendContrastValid, true);
    assert.equal(both.flatContrastValid, true);
    assert.deepEqual(both.validContrasts, ['webgl-only', 'flat-paint']);
    assert.deepEqual(both.measuredWindowRuns, ['baseline-before']);
    assert.deepEqual(both.wholeTraceOnlyRuns, ['webgl-only', 'flat-paint', 'baseline-after']);

    const supplementaryOnly = summarizeSudokuRasterExperimentRuns([
        run('baseline-before', true, baselineSignature),
        run('webgl-only', true, {
            ...baselineSignature,
            glRenderer: 'Some Other Renderer',
            traceCommandLineAngle: '--use-angle=swiftshader-webgl',
        }),
        run('flat-paint', true, baselineSignature),
        run('baseline-after', true, baselineSignature),
    ]);
    assert.equal(supplementaryOnly.backendContrastValid, false);
    assert.deepEqual(supplementaryOnly.validContrasts, ['flat-paint']);

    const equalWebgl = summarizeSudokuRasterExperimentRuns(proven(baselineSignature, baselineSignature));
    assert.equal(equalWebgl.backendContrastValid, false);
    assert.deepEqual(equalWebgl.validContrasts, ['flat-paint']);

    const unknownWebgl = summarizeSudokuRasterExperimentRuns(proven(unknownSignature, baselineSignature));
    assert.equal(unknownWebgl.backendContrastValid, false);
    assert.deepEqual(unknownWebgl.validContrasts, ['flat-paint']);

    const differentFlat = summarizeSudokuRasterExperimentRuns(proven(webglSignature, webglSignature));
    assert.equal(differentFlat.flatContrastValid, false);
    assert.deepEqual(differentFlat.validContrasts, ['webgl-only']);

    const unknownFlat = summarizeSudokuRasterExperimentRuns(proven(webglSignature, unknownSignature));
    assert.equal(unknownFlat.flatContrastValid, false);
    assert.deepEqual(unknownFlat.validContrasts, ['webgl-only']);

    const oneBaseline = summarizeSudokuRasterExperimentRuns([
        run('baseline-before', true, baselineSignature),
        run('webgl-only', true, webglSignature),
        run('flat-paint', true, baselineSignature),
        run('baseline-after', false, baselineSignature),
    ]);
    assert.equal(oneBaseline.baselinesComparable, false);
    assert.deepEqual(oneBaseline.validContrasts, []);

    const baselinesDiffer = summarizeSudokuRasterExperimentRuns([
        run('baseline-before', true, baselineSignature),
        run('webgl-only', true, webglSignature),
        run('flat-paint', true, baselineSignature),
        run('baseline-after', true, webglSignature),
    ]);
    assert.equal(baselinesDiffer.baselinesSameBackend, false);
    assert.deepEqual(baselinesDiffer.validContrasts, []);

    const partialBaseline = summarizeSudokuRasterExperimentRuns([
        run('baseline-before', true, baselineSignature),
        run('webgl-only', true, webglSignature),
        run('flat-paint', true, baselineSignature),
        run('baseline-after', true, { ...baselineSignature, rasterization: null }),
    ]);
    assert.equal(partialBaseline.baselinesSameBackend, false);
    assert.equal(partialBaseline.flatContrastValid, false);
    assert.deepEqual(partialBaseline.validContrasts, []);
});

await test('init script sets a document token and installs scoped CSS once', () => {
    const appended = [];
    const style = { dataset: {}, textContent: '' };
    const previousWindow = globalThis.window;
    const previousDocument = globalThis.document;
    globalThis.window = globalThis;
    globalThis.document = {
        readyState: 'complete',
        querySelector: () => null,
        createElement: () => style,
        head: { appendChild: (element) => appended.push(element) },
        documentElement: { appendChild: (element) => appended.push(element) },
        addEventListener: () => {},
    };
    try {
        installSudokuRasterExperimentInit({ css: FLAT_PAINT_CSS });
        assert.equal(typeof globalThis.__sudokuRasterExperimentDocToken, 'string');
        assert.ok(globalThis.__sudokuRasterExperimentDocToken.length > 0);
        assert.deepEqual(appended, [style]);
        assert.equal(style.textContent, FLAT_PAINT_CSS);
        assert.equal(style.dataset.sudokuRasterExperiment, '');

        appended.length = 0;
        globalThis.document.querySelector = () => style;
        installSudokuRasterExperimentInit({ css: FLAT_PAINT_CSS });
        assert.deepEqual(appended, []);
    } finally {
        if (previousWindow === undefined) delete globalThis.window;
        else globalThis.window = previousWindow;
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
        delete globalThis.__sudokuRasterExperimentDocToken;
    }
});

await test('CI wire runs the experiment once in browser-solo-local and preserves the original status', () => {
    const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
    assert.ok(
        ci.includes(
            "SUDOKU_RASTER_EXPERIMENT: ${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && github.event.pull_request.head.ref == 'experiment/132-sudoku-raster-cost' && 'true' || 'false' }}",
        ),
    );
    const soloLocal = ci.slice(ci.indexOf('if [[ "$CI_SUITE" == browser-solo-local ]]'));
    const preserved = soloLocal.indexOf('node tools/browser-performance-profile.mjs run-preserved');
    const experiment = soloLocal.indexOf('node tools/sudoku-raster-experiment.mjs');
    const preservedExit = soloLocal.indexOf('exit "$preserved_status"');
    const offline = soloLocal.indexOf('node tools/offline-smoke.mjs verification-typescript-fixture');
    const cdp = soloLocal.indexOf('timeout 45 node tools/browser-performance-profile-smoke.mjs');
    assert.ok(preserved >= 0 && experiment > preserved && preservedExit > experiment);
    assert.ok(offline > preservedExit && cdp > offline);
    assert.ok(soloLocal.includes('Sudoku raster experiment status:'));
    assert.ok(soloLocal.includes('preserving original status $preserved_status'));
    assert.equal(ci.split('node tools/sudoku-raster-experiment.mjs').length - 1, 1);
});
