import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    browserLaunchArgs,
    browserSessionPlan,
    DOM_BROWSER_LAUNCH_ARGS,
    FULL_GL_BROWSER_LAUNCH_ARGS,
    runWithCleanup,
    shouldVerifyWebGL2Rendering,
    validateWebGL2Proof,
    verifyWebGL2Rendering,
    WEBGL2_NO_ERROR,
    WEBGL2_PROOF_CLEAR_COLOR,
} from './browser-rendering.mjs';

function cartridge(id, modes) {
    return { directory: 'games/' + id, manifest: { id, modes } };
}

function journeyKeys(journeys) {
    return journeys.map(({ manifest, mode }) => manifest.id + ':' + mode);
}

await test('launch args keep the full GL lane byte-identical and change only the angle backend on the DOM lane', () => {
    assert.deepEqual(browserLaunchArgs('full'), [
        '--enable-precise-memory-info',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
    ]);
    assert.deepEqual(browserLaunchArgs('dom'), [
        '--enable-precise-memory-info',
        '--use-gl=angle',
        '--use-angle=swiftshader-webgl',
        '--enable-unsafe-swiftshader',
    ]);
    assert.deepEqual(FULL_GL_BROWSER_LAUNCH_ARGS, browserLaunchArgs('full'));
    assert.deepEqual(DOM_BROWSER_LAUNCH_ARGS, browserLaunchArgs('dom'));
    const changed = browserLaunchArgs('dom').filter((arg, index) => arg !== FULL_GL_BROWSER_LAUNCH_ARGS[index]);
    assert.deepEqual(changed, ['--use-angle=swiftshader-webgl']);
    const mutated = browserLaunchArgs('full');
    mutated.push('--bogus');
    assert.deepEqual(browserLaunchArgs('full'), FULL_GL_BROWSER_LAUNCH_ARGS);
    assert.throws(() => browserLaunchArgs('remote'), /Unknown browser rendering lane/);
    assert.throws(() => browserLaunchArgs(undefined), /Unknown browser rendering lane/);
});

await test('session plan splits per-mode entries exactly once, solo first then local modes in selection order', () => {
    const domSolo = cartridge('dom-solo', {
        solo: { renderer: 'dom' },
        party: { renderer: 'dom' },
        'local-split': { renderer: 'webgl2' },
    });
    const webglSolo = cartridge('webgl-solo', {
        solo: { renderer: 'webgl2' },
        'local-duel': { renderer: 'dom' },
    });
    const selected = [domSolo, webglSolo];
    const plan = browserSessionPlan({ local: true, suite: 'all', scoped: false, selected });
    assert.equal(plan.primaryLane, 'full');
    assert.equal(plan.supplementalDom, true);
    assert.deepEqual(journeyKeys(plan.supplementalJourneys), ['dom-solo:solo', 'webgl-solo:local-duel']);
    assert.deepEqual(journeyKeys(plan.primaryJourneys), ['webgl-solo:solo', 'dom-solo:local-split']);
    const all = [...plan.supplementalJourneys, ...plan.primaryJourneys];
    assert.equal(new Set(journeyKeys(all)).size, 4);
    assert.deepEqual(
        new Set(journeyKeys(all)),
        new Set(['dom-solo:solo', 'webgl-solo:solo', 'dom-solo:local-split', 'webgl-solo:local-duel']),
    );
    for (const journey of all) {
        assert.equal(journey.manifest.modes[journey.mode].renderer, journey.renderer);
        assert.equal(journey.directory, 'games/' + journey.manifest.id);
    }
    assert.deepEqual(Object.keys(domSolo.manifest.modes), ['solo', 'party', 'local-split']);
});

await test('session plan keeps scoped DOM-only journeys on a DOM primary with no secondary session', () => {
    const sudoku = cartridge('sudoku', { solo: { renderer: 'dom' } });
    for (const suite of ['all', 'solo-local']) {
        const plan = browserSessionPlan({ local: true, suite, scoped: true, selected: [sudoku] });
        assert.equal(plan.primaryLane, 'dom');
        assert.equal(plan.supplementalDom, false);
        assert.deepEqual(journeyKeys(plan.primaryJourneys), ['sudoku:solo']);
        assert.deepEqual(plan.supplementalJourneys, []);
        assert.equal(browserLaunchArgs(plan.primaryLane)[2], '--use-angle=swiftshader-webgl');
    }
});

await test('session plan keeps scoped WebGL2 journeys on the full GL primary', () => {
    const skyline = cartridge('skyline-sprint', {
        solo: { renderer: 'webgl2' },
        'local-split': { renderer: 'webgl2' },
    });
    const plan = browserSessionPlan({ local: true, suite: 'all', scoped: true, selected: [skyline] });
    assert.equal(plan.primaryLane, 'full');
    assert.equal(plan.supplementalDom, false);
    assert.deepEqual(journeyKeys(plan.primaryJourneys), ['skyline-sprint:solo', 'skyline-sprint:local-split']);
});

await test('session plan never splits party and keeps party/application suites on the full GL primary', () => {
    const fixture = cartridge('verification-party-fixture', { party: { renderer: 'webgl2' } });
    const fastTap = cartridge('fast-tap', { solo: { renderer: 'dom' }, party: { renderer: 'dom' } });
    for (const [suite, scoped, selected] of [
        ['party', false, [fixture, fastTap]],
        ['party', true, [fixture]],
        ['application', false, [fixture, fastTap]],
    ]) {
        const plan = browserSessionPlan({ local: true, suite, scoped, selected });
        assert.equal(plan.primaryLane, 'full', suite);
        assert.equal(plan.supplementalDom, false, suite);
        assert.deepEqual(plan.primaryJourneys, [], suite);
        assert.deepEqual(plan.supplementalJourneys, [], suite);
    }
    const scopedPartyDom = browserSessionPlan({
        local: true,
        suite: 'all',
        scoped: true,
        selected: [cartridge('fast-tap', { solo: { renderer: 'dom' }, party: { renderer: 'dom' } })],
    });
    assert.equal(scopedPartyDom.primaryLane, 'full');
    assert.equal(scopedPartyDom.supplementalDom, true);
    assert.deepEqual(journeyKeys(scopedPartyDom.supplementalJourneys), ['fast-tap:solo']);
    assert.deepEqual(scopedPartyDom.primaryJourneys, []);
});

await test('session plan keeps remote journeys entirely on the unchanged full GL primary', () => {
    const fastTap = cartridge('fast-tap', {
        solo: { renderer: 'dom' },
        'local-duel': { renderer: 'dom' },
    });
    const plan = browserSessionPlan({ local: false, suite: 'all', scoped: true, selected: [fastTap] });
    assert.equal(plan.primaryLane, 'full');
    assert.equal(plan.supplementalDom, false);
    assert.deepEqual(journeyKeys(plan.primaryJourneys), ['fast-tap:solo', 'fast-tap:local-duel']);
    assert.deepEqual(browserLaunchArgs(plan.primaryLane), FULL_GL_BROWSER_LAUNCH_ARGS);
});

await test('session plan requires a full GL primary for unscoped browser modes even without WebGL2 entries', () => {
    const sudoku = cartridge('sudoku', { solo: { renderer: 'dom' } });
    const plan = browserSessionPlan({ local: true, suite: 'solo-local', scoped: false, selected: [sudoku] });
    assert.equal(plan.primaryLane, 'full');
    assert.equal(plan.supplementalDom, true);
    assert.deepEqual(plan.primaryJourneys, []);
    assert.deepEqual(journeyKeys(plan.supplementalJourneys), ['sudoku:solo']);
});

await test('session plan rejects unknown suites and unsupported per-mode renderers', () => {
    const badSolo = cartridge('bad-solo', { solo: { renderer: 'canvas' } });
    const badLocal = cartridge('bad-local', { solo: { renderer: 'dom' }, 'local-duel': { renderer: 'webgl' } });
    const missing = cartridge('missing-renderer', { solo: {} });
    assert.throws(
        () => browserSessionPlan({ local: true, suite: 'all', scoped: false, selected: [badSolo] }),
        /Unsupported renderer canvas for bad-solo mode solo/,
    );
    assert.throws(
        () => browserSessionPlan({ local: true, suite: 'solo-local', scoped: true, selected: [badLocal] }),
        /Unsupported renderer webgl for bad-local mode local-duel/,
    );
    assert.throws(
        () => browserSessionPlan({ local: true, suite: 'all', scoped: false, selected: [missing] }),
        /Unsupported renderer undefined for missing-renderer mode solo/,
    );
    assert.throws(
        () => browserSessionPlan({ local: true, suite: 'everything', scoped: false, selected: [] }),
        /Unknown browser test suite/,
    );
});

await test('WebGL2 proof runs only for local runs that exercised a real WebGL2 journey', () => {
    assert.equal(shouldVerifyWebGL2Rendering({ local: true, exercisedWebGL2: true }), true);
    assert.equal(shouldVerifyWebGL2Rendering({ local: true, exercisedWebGL2: false }), false);
    assert.equal(shouldVerifyWebGL2Rendering({ local: false, exercisedWebGL2: true }), false);
    assert.equal(shouldVerifyWebGL2Rendering({ local: false, exercisedWebGL2: false }), false);
});

const validProof = {
    contextCreated: true,
    width: 2,
    height: 2,
    pixel: [...WEBGL2_PROOF_CLEAR_COLOR],
    error: WEBGL2_NO_ERROR,
    contextLost: false,
};

await test('WebGL2 proof validation accepts only the exact clear pixel with no error and no lost context', () => {
    assert.deepEqual(validateWebGL2Proof(validProof), {
        width: 2,
        height: 2,
        pixel: [...WEBGL2_PROOF_CLEAR_COLOR],
        error: 0,
        contextLost: false,
    });
    for (const invalid of [
        null,
        undefined,
        'proof',
        [],
        { ...validProof, contextCreated: false, pixel: null, error: null, contextLost: true },
        { ...validProof, width: 1 },
        { ...validProof, height: 3 },
        { ...validProof, pixel: [0, 111, 98, 255] },
        { ...validProof, pixel: [25, 111, 98, 254] },
        { ...validProof, pixel: [25, 111, 98] },
        { ...validProof, pixel: '25,111,98,255' },
        { ...validProof, error: 1282 },
        { ...validProof, error: null },
        { ...validProof, contextLost: true },
    ]) {
        assert.throws(() => validateWebGL2Proof(invalid));
    }
});

function fakeBrowser({ result, evaluateError = null, closeError = null }) {
    const gotos = [];
    let closes = 0;
    return {
        gotos,
        get closes() {
            return closes;
        },
        async newContext() {
            return {
                async newPage() {
                    return {
                        async goto(url) {
                            gotos.push(url);
                        },
                        async evaluate(fn, arg) {
                            assert.equal(typeof fn, 'function');
                            assert.deepEqual(arg, { width: 2, height: 2, clearColor: WEBGL2_PROOF_CLEAR_COLOR });
                            if (evaluateError) throw evaluateError;
                            return result;
                        },
                    };
                },
                async close() {
                    closes++;
                    if (closeError) throw closeError;
                },
            };
        },
    };
}

await test('WebGL2 proof runner uses a fresh about:blank page and always closes its context', async () => {
    const passing = fakeBrowser({ result: validProof });
    assert.deepEqual(await verifyWebGL2Rendering(passing), {
        width: 2,
        height: 2,
        pixel: [...WEBGL2_PROOF_CLEAR_COLOR],
        error: 0,
        contextLost: false,
    });
    assert.deepEqual(passing.gotos, ['about:blank']);
    assert.equal(passing.closes, 1);

    const mismatched = fakeBrowser({ result: { ...validProof, pixel: [0, 0, 0, 255] } });
    await assert.rejects(verifyWebGL2Rendering(mismatched), /clear pixel mismatch/);
    assert.equal(mismatched.closes, 1);

    const failure = new Error('evaluate broke');
    const broken = fakeBrowser({ result: validProof, evaluateError: failure });
    await assert.rejects(verifyWebGL2Rendering(broken), (error) => error === failure);
    assert.equal(broken.closes, 1);

    const closeFailure = new Error('context close broke');
    const unclosed = fakeBrowser({ result: validProof, closeError: closeFailure });
    await assert.rejects(verifyWebGL2Rendering(unclosed), (error) => error === closeFailure);
    assert.equal(unclosed.closes, 1);

    const reported = [];
    const originalError = console.error;
    console.error = (...args) => reported.push(args);
    try {
        const doublyBroken = fakeBrowser({ result: validProof, evaluateError: failure, closeError: closeFailure });
        await assert.rejects(verifyWebGL2Rendering(doublyBroken), (error) => error === failure);
        assert.equal(doublyBroken.closes, 1);
    } finally {
        console.error = originalError;
    }
    assert.equal(reported.length, 1);
    assert.match(String(reported[0][0]), /cleanup failed after operation failure/);
    assert.equal(reported[0][1], closeFailure);
});

await test('cleanup helper fails closed on success and preserves the original failure otherwise', async () => {
    let cleanups = 0;
    const cleanup = async () => {
        cleanups++;
    };
    assert.equal(await runWithCleanup(async () => 42, cleanup), 42);
    assert.equal(cleanups, 1);

    const closeFailure = new Error('close broke');
    await assert.rejects(
        runWithCleanup(async () => 42, async () => {
            throw closeFailure;
        }),
        (error) => error === closeFailure,
    );

    const reported = [];
    const originalError = console.error;
    console.error = (...args) => reported.push(args);
    try {
        for (const reason of [new Error('journey broke'), 0, '', false, null]) {
            await assert.rejects(
                runWithCleanup(
                    async () => {
                        throw reason;
                    },
                    async () => {
                        throw closeFailure;
                    },
                ),
                (error) => error === reason,
            );
        }
        await assert.rejects(
            runWithCleanup(
                async () => {
                    throw 0;
                },
                cleanup,
            ),
            (error) => error === 0,
        );
    } finally {
        console.error = originalError;
    }
    assert.equal(reported.length, 5);
    for (const entry of reported) {
        assert.match(String(entry[0]), /cleanup failed after operation failure/);
        assert.equal(entry[1], closeFailure);
    }
    assert.equal(cleanups, 2);
});
