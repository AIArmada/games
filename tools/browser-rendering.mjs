import assert from 'node:assert/strict';

export const FULL_GL_BROWSER_LAUNCH_ARGS = [
    '--enable-precise-memory-info',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
];

export const DOM_BROWSER_LAUNCH_ARGS = [
    '--enable-precise-memory-info',
    '--use-gl=angle',
    '--use-angle=swiftshader-webgl',
    '--enable-unsafe-swiftshader',
];

export const WEBGL2_PROOF_WIDTH = 2;
export const WEBGL2_PROOF_HEIGHT = 2;
export const WEBGL2_PROOF_CLEAR_COLOR = [25, 111, 98, 255];
export const WEBGL2_NO_ERROR = 0;

export function browserLaunchArgs(lane) {
    if (lane === 'full') return [...FULL_GL_BROWSER_LAUNCH_ARGS];
    if (lane === 'dom') return [...DOM_BROWSER_LAUNCH_ARGS];
    throw new Error('Unknown browser rendering lane: ' + lane);
}

export function rendererForMode(manifest, mode) {
    const renderer = manifest?.modes?.[mode]?.renderer;
    const id = manifest?.id ?? 'unknown cartridge';
    if (renderer !== 'dom' && renderer !== 'webgl2')
        throw new Error('Unsupported renderer ' + String(renderer) + ' for ' + id + ' mode ' + mode);
    return renderer;
}

export function browserSessionPlan({ local, suite, scoped, selected }) {
    if (!['all', 'solo-local', 'party', 'application'].includes(suite))
        throw new Error('Unknown browser test suite: ' + suite);
    const browserModes = suite === 'all' || suite === 'solo-local';
    const entries = [];
    if (browserModes) {
        for (const { directory, manifest } of selected) {
            if (manifest.modes.solo)
                entries.push({ directory, manifest, mode: 'solo', renderer: rendererForMode(manifest, 'solo') });
        }
        for (const { directory, manifest } of selected) {
            for (const mode of Object.keys(manifest.modes)) {
                if (mode.startsWith('local-'))
                    entries.push({ directory, manifest, mode, renderer: rendererForMode(manifest, mode) });
            }
        }
    }
    const split = Boolean(local) && browserModes;
    const domJourneys = split ? entries.filter(({ renderer }) => renderer === 'dom') : [];
    const fullJourneys = split ? entries.filter(({ renderer }) => renderer === 'webgl2') : entries;
    const partyModes = suite === 'all' || suite === 'party';
    const partyApplicable = partyModes && (!scoped || selected.some(({ manifest }) => Boolean(manifest.modes.party)));
    const needsFullPrimary =
        fullJourneys.length > 0 || (browserModes && !scoped) || partyApplicable || domJourneys.length === 0;
    const primaryLane = needsFullPrimary ? 'full' : 'dom';
    const supplementalDom = primaryLane === 'full' && split && domJourneys.length > 0;
    return {
        primaryLane,
        supplementalDom,
        primaryJourneys: primaryLane === 'full' ? fullJourneys : domJourneys,
        supplementalJourneys: supplementalDom ? domJourneys : [],
    };
}

export function shouldVerifyWebGL2Rendering({ local, exercisedWebGL2 }) {
    return local === true && exercisedWebGL2 === true;
}

export async function runWithCleanup(operation, cleanup) {
    let result;
    let failure;
    let failed = false;
    try {
        result = await operation();
    } catch (error) {
        failed = true;
        failure = error;
    }
    try {
        await cleanup();
    } catch (cleanupError) {
        if (!failed) throw cleanupError;
        console.error('Browser cleanup failed after operation failure', cleanupError);
    }
    if (failed) throw failure;
    return result;
}

export function validateWebGL2Proof(result) {
    assert.ok(result && typeof result === 'object' && !Array.isArray(result), 'WebGL2 proof result is missing');
    assert.equal(result.contextCreated, true, 'WebGL2 proof context was not created');
    assert.equal(result.width, WEBGL2_PROOF_WIDTH, 'WebGL2 proof width mismatch');
    assert.equal(result.height, WEBGL2_PROOF_HEIGHT, 'WebGL2 proof height mismatch');
    assert.deepEqual(result.pixel, WEBGL2_PROOF_CLEAR_COLOR, 'WebGL2 proof clear pixel mismatch');
    assert.equal(result.error, WEBGL2_NO_ERROR, 'WebGL2 proof reported a GL error');
    assert.equal(result.contextLost, false, 'WebGL2 proof context was lost');
    return {
        width: result.width,
        height: result.height,
        pixel: [...result.pixel],
        error: result.error,
        contextLost: result.contextLost,
    };
}

function readWebGL2ClearPixel({ width, height, clearColor }) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const gl = canvas.getContext('webgl2');
    if (gl === null) return { contextCreated: false, width, height, pixel: null, error: null, contextLost: true };
    const loseContext = gl.getExtension('WEBGL_lose_context');
    gl.clearColor(clearColor[0] / 255, clearColor[1] / 255, clearColor[2] / 255, clearColor[3] / 255);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const pixels = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const error = gl.getError();
    const contextLost = gl.isContextLost();
    loseContext?.loseContext();
    return { contextCreated: true, width, height, pixel: [...pixels], error, contextLost };
}

export async function verifyWebGL2Rendering(browser) {
    const context = await browser.newContext();
    return runWithCleanup(
        async () => {
            const page = await context.newPage();
            await page.goto('about:blank');
            const result = await page.evaluate(readWebGL2ClearPixel, {
                width: WEBGL2_PROOF_WIDTH,
                height: WEBGL2_PROOF_HEIGHT,
                clearColor: WEBGL2_PROOF_CLEAR_COLOR,
            });
            const proof = validateWebGL2Proof(result);
            console.log('Browser WebGL2 rendering proof passed', proof);
            return proof;
        },
        () => context.close(),
    );
}
