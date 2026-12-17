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
    installSudokuRasterExperimentInit,
    pickSudokuRasterExperimentRevision,
    readSudokuRasterExperimentVariant,
    resolveSudokuRasterExperiment,
    sudokuRasterBrowserArgs,
    validateFlatPaintProof,
} from './sudoku-raster-experiment.mjs';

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
    assert.equal(resolveSudokuRasterExperiment({ ...base, pageUrl: 'http://localhost:8000/play/sudoku' }), 'webgl-only');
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
        args.map((arg, index) => (arg === BASELINE_BROWSER_ARGS[index] ? null : index)).filter(
            (index) => index !== null,
        ),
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
    const rules = FLAT_PAINT_CSS.split('}').map((rule) => rule.trim()).filter(Boolean);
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
    assert.equal(gardenColors.size, 9 + 4);
});

await test('flat-paint proof validation fails closed without fabricated fields', () => {
    const passing = {
        stageCount: 1,
        boardCount: 1,
        cellCount: 81,
        cellOrderMatchesDomOrder: true,
        stylePresent: true,
        boardBoxShadowFlat: true,
        allCellBackgroundsFlat: true,
        distinctCellBackgroundColorCount: 12,
        minContrastRatio: 4.5,
    };
    assert.deepEqual(validateFlatPaintProof(passing), []);
    assert.deepEqual(validateFlatPaintProof(null), ['missing-flat-paint-proof']);
    assert.deepEqual(validateFlatPaintProof({ ...passing, cellCount: 80 }), ['cell-count:80']);
    assert.ok(
        validateFlatPaintProof({ ...passing, boardBoxShadowFlat: false }).includes('board-blurred-shadow-not-removed'),
    );
    assert.ok(
        validateFlatPaintProof({ ...passing, allCellBackgroundsFlat: false }).includes('cell-gradient-not-removed'),
    );
    assert.ok(validateFlatPaintProof({ ...passing, minContrastRatio: 2.9 }).includes('insufficient-measured-contrast'));
    assert.ok(
        validateFlatPaintProof({ ...passing, minContrastRatio: null }).includes('insufficient-measured-contrast'),
    );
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

function completeProfile(variant) {
    return {
        diagnosticOnly: true,
        journeyStatus: 'complete',
        id: 'sudoku',
        mode: 'solo',
        profileGame: 'sudoku',
        testRevision: { sha: REVISION, source: 'BROWSER_PROFILE_SHA' },
        trace: {
            status: 'complete',
            truncated: false,
            complete: { dataLossOccurred: false, hasStream: true },
            rawTraceFile: 'sudoku-solo-profile-trace.json',
            retainedBytes: 1024,
            summary: { totalEvents: 42, watched: [] },
        },
        sample: { playableMs: 900, frames: 30, medianFrameMs: 40, p95FrameMs: 90, peakHeapBytes: 2 ** 26 },
        rasterExperiment: { variant },
    };
}

function completeMetadata(variant) {
    return {
        diagnosticOnly: true,
        qualifying: false,
        variant,
        browserArgs: sudokuRasterBrowserArgs(variant),
        chromium: 'fake-chromium',
        ...(variant === 'flat-paint'
            ? {
                  flatPaintProof: {
                      stageCount: 1,
                      boardCount: 1,
                      cellCount: 81,
                      cellOrderMatchesDomOrder: true,
                      stylePresent: true,
                      boardBoxShadowFlat: true,
                      allCellBackgroundsFlat: true,
                      distinctCellBackgroundColorCount: 12,
                      minContrastRatio: 4.5,
                  },
              }
            : {}),
    };
}

await test('classification only compares complete proven runs', () => {
    const plans = buildSudokuRasterExperimentPlans({
        env: { GITHUB_SHA: REVISION, BROWSER_BASE_URL: 'http://127.0.0.1:8000' },
    });
    const baseline = plans[0];
    const passing = classifySudokuRasterExperimentRun({
        plan: baseline,
        exitCode: 0,
        profile: completeProfile('baseline'),
        metadata: completeMetadata('baseline'),
        revision: REVISION,
    });
    assert.equal(passing.comparable, true);
    assert.equal(passing.classification, 'comparable');
    assert.deepEqual(passing.metrics.frames, 30);

    const floor = classifySudokuRasterExperimentRun({
        plan: baseline,
        exitCode: 1,
        profile: completeProfile('baseline'),
        metadata: completeMetadata('baseline'),
        revision: REVISION,
    });
    assert.equal(floor.comparable, true);
    assert.equal(floor.classification, 'comparable-nonqualifying-performance-gate');

    const flatPlan = plans[2];
    const flatWithoutProof = classifySudokuRasterExperimentRun({
        plan: flatPlan,
        exitCode: 0,
        profile: completeProfile('flat-paint'),
        metadata: completeMetadata('baseline'),
        revision: REVISION,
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
    ]) {
        const result = classifySudokuRasterExperimentRun({
            plan: baseline,
            exitCode: 0,
            ...mutated,
            revision: REVISION,
        });
        assert.equal(result.comparable, false);
        assert.equal(result.classification, 'excluded');
        assert.ok(result.reasons.length > 0);
    }

    const timedOut = classifySudokuRasterExperimentRun({
        plan: baseline,
        exitCode: null,
        timedOut: true,
        profile: completeProfile('baseline'),
        metadata: completeMetadata('baseline'),
        revision: REVISION,
    });
    assert.equal(timedOut.comparable, false);
    assert.ok(timedOut.reasons.includes('child-timeout'));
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
    const soloLocal = ci.slice(ci.indexOf("if [[ \"$CI_SUITE\" == browser-solo-local ]]"));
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
