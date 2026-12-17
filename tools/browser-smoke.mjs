import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';
import { installLifecycleProbe, lifecycleSnapshot, verifyLifecycleProbe } from './lifecycle-probe.mjs';
import { verifyCartridgeRecovery, verifyPartyCartridgeRecovery } from './cartridge-recovery.mjs';
import { verifyDeviceCapabilities } from './device-capabilities.mjs';
import { verifyHeldInput } from './held-input.test.mjs';
import { verifyGamepads } from './gamepad-input.test.mjs';
import { verifyPlaylistSelection } from './playlist-selection.test.mjs';
import { verifySkipToContent } from './keyboard-accessibility.mjs';
import { releaseOrigin } from './release-preflight.mjs';
import { verifyPerformance } from './browser-performance.mjs';
import { verifyAdmissionCookie } from './browser-admission.mjs';
import { verifyRoomLifecycle } from './browser-room-lifecycle.mjs';
import {
    browserLaunchArgs,
    browserSessionPlan,
    runWithCleanup,
    shouldVerifyWebGL2Rendering,
    verifyWebGL2Rendering,
} from './browser-rendering.mjs';

async function installPresentationWakeProbe(page) {
    await page.evaluate(() => {
        let visibility = 'visible';
        const probe = {
            requests: 0,
            releases: 0,
            delay: false,
            delayRelease: false,
            deny: false,
            resolve: null,
            resolveRelease: null,
            setVisibility(value) {
                visibility = value;
                document.dispatchEvent(new Event('visibilitychange'));
            },
        };
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibility !== 'visible' });
        Object.defineProperty(navigator, 'wakeLock', {
            configurable: true,
            value: {
                async request(type) {
                    if (type !== 'screen') throw new Error('Unexpected wake lock type');
                    probe.requests++;
                    if (probe.deny) throw new DOMException('Denied', 'NotAllowedError');
                    const sentinel = {
                        released: false,
                        async release() {
                            if (this.released) return;
                            this.released = true;
                            probe.releases++;
                            if (probe.delayRelease)
                                return new Promise((resolveRelease) => {
                                    probe.resolveRelease = resolveRelease;
                                });
                        },
                    };
                    if (probe.delay)
                        return new Promise((resolve) => {
                            probe.resolve = () => resolve(sentinel);
                        });
                    return sentinel;
                },
            },
        });
        window.presentationWakeProbe = probe;
    });
}

async function installPresentationFullscreenProbe(page, presentation) {
    await presentation.evaluate((screen) => {
        let fullscreen = null;
        const screens = new Set();
        const descriptors = new Map();
        function save(target, key) {
            if (!descriptors.has(target)) descriptors.set(target, new Map());
            descriptors.get(target).set(key, Object.getOwnPropertyDescriptor(target, key));
        }
        function restoreOwn(target, key) {
            const descriptor = descriptors.get(target)?.get(key);
            if (descriptor) Object.defineProperty(target, key, descriptor);
            else Reflect.deleteProperty(target, key);
        }
        const probe = {
            requests: 0,
            exits: 0,
            deny: false,
            delayExit: false,
            resolve: null,
            resolveExit: null,
            screens,
            enterUnrelated() {
                fullscreen = document.createElement('div');
                document.dispatchEvent(new Event('fullscreenchange'));
            },
            exitUnrelated() {
                fullscreen = null;
                document.dispatchEvent(new Event('fullscreenchange'));
            },
            instrument(el) {
                if (screens.has(el)) return;
                screens.add(el);
                save(el, 'requestFullscreen');
                Object.defineProperty(el, 'requestFullscreen', {
                    configurable: true,
                    value() {
                        probe.requests++;
                        if (probe.deny) return Promise.reject(new DOMException('Denied', 'NotAllowedError'));
                        return new Promise((resolve) => {
                            probe.resolve = () => {
                                fullscreen = el;
                                document.dispatchEvent(new Event('fullscreenchange'));
                                resolve();
                            };
                        });
                    },
                });
            },
            restore() {
                for (const el of screens) restoreOwn(el, 'requestFullscreen');
                restoreOwn(document, 'fullscreenEnabled');
                restoreOwn(document, 'fullscreenElement');
                restoreOwn(document, 'exitFullscreen');
                Reflect.deleteProperty(window, 'presentationFullscreenProbe');
            },
        };
        save(document, 'fullscreenEnabled');
        save(document, 'fullscreenElement');
        save(document, 'exitFullscreen');
        Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
        Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreen });
        Object.defineProperty(document, 'exitFullscreen', {
            configurable: true,
            value() {
                probe.exits++;
                if (probe.delayExit)
                    return new Promise((resolve) => {
                        probe.resolveExit = () => {
                            fullscreen = null;
                            document.dispatchEvent(new Event('fullscreenchange'));
                            resolve();
                        };
                    });
                fullscreen = null;
                document.dispatchEvent(new Event('fullscreenchange'));
                return Promise.resolve();
            },
        });
        probe.instrument(screen);
        window.presentationFullscreenProbe = probe;
    });
}

async function restorePresentationFullscreenProbe(page) {
    await page.evaluate(() => {
        window.presentationFullscreenProbe?.restore();
    });
}

async function verifyPresentationFullscreenLifecycle(page, presentation) {
    await installPresentationFullscreenProbe(page, presentation);
    const enter = presentation.getByRole('button', { name: 'Present on big screen' });
    const exit = presentation.getByRole('button', { name: 'Exit presentation' });
    try {
        await enter.click();
        await exit.waitFor();
        await page.waitForFunction(() => window.presentationFullscreenProbe.requests === 1);
        await page.keyboard.press('Escape');
        await enter.waitFor();
        await page.evaluate(() => window.presentationFullscreenProbe.resolve());
        await page.waitForFunction(
            () => window.presentationFullscreenProbe.exits === 1 && document.fullscreenElement === null,
        );
        assert.equal(await presentation.getAttribute('data-presenting'), 'false');
        await enter.click();
        await exit.waitFor();
        await page.waitForFunction(() => window.presentationFullscreenProbe.requests === 2);
        await page.evaluate(() => window.presentationFullscreenProbe.resolve());
        await page.waitForFunction(() => document.fullscreenElement !== null);
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        await page.evaluate(() => document.exitFullscreen());
        await enter.waitFor();
        assert.equal(await presentation.getAttribute('data-presenting'), 'false');
        await enter.click();
        await exit.waitFor();
        await page.waitForFunction(() => window.presentationFullscreenProbe.requests === 3);
        await page.keyboard.press('Escape');
        await enter.waitFor();
        await enter.click();
        await exit.waitFor();
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.requests), 3);
        await page.evaluate(() => window.presentationFullscreenProbe.resolve());
        await page.waitForFunction(() => document.fullscreenElement !== null);
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.requests), 3);
        await page.evaluate(() => document.exitFullscreen());
        await enter.waitFor();
        assert.equal(await presentation.getAttribute('data-presenting'), 'false');
        await enter.click();
        await exit.waitFor();
        await page.waitForFunction(() => window.presentationFullscreenProbe.requests === 4);
        await page.evaluate(() => window.presentationFullscreenProbe.resolve());
        await page.waitForFunction(() => document.fullscreenElement !== null);
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        const exitsBeforeDelayedExit = await page.evaluate(() => window.presentationFullscreenProbe.exits);
        await page.evaluate(() => {
            window.presentationFullscreenProbe.delayExit = true;
        });
        await exit.click();
        await enter.waitFor();
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.exits), exitsBeforeDelayedExit + 1);
        assert.equal(await page.evaluate(() => document.fullscreenElement !== null), true);
        await enter.click();
        await exit.waitFor();
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.requests), 4);
        await page.evaluate(() => window.presentationFullscreenProbe.resolveExit());
        await page.waitForFunction(() => document.fullscreenElement === null);
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.requests), 4);
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.exits), exitsBeforeDelayedExit + 1);
        await exit.click();
        await enter.waitFor();
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.requests), 4);
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.exits), exitsBeforeDelayedExit + 1);
        await page.evaluate(() => {
            window.presentationFullscreenProbe.delayExit = false;
            window.presentationFullscreenProbe.deny = true;
        });
        await enter.click();
        await page.waitForFunction(() => window.presentationFullscreenProbe.requests === 5);
        await exit.waitFor();
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        const exitsBeforeUnrelated = await page.evaluate(() => window.presentationFullscreenProbe.exits);
        await page.evaluate(() => window.presentationFullscreenProbe.enterUnrelated());
        await page.waitForFunction(() => document.fullscreenElement !== null);
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.exits), exitsBeforeUnrelated);
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        await page.evaluate(() => window.presentationFullscreenProbe.exitUnrelated());
        await exit.waitFor();
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.exits), exitsBeforeUnrelated);
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        await page.evaluate(() => window.presentationFullscreenProbe.enterUnrelated());
        await page.waitForFunction(() => document.fullscreenElement !== null);
        await exit.click();
        await enter.waitFor();
        assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.exits), exitsBeforeUnrelated);
        assert.equal(await page.evaluate(() => document.fullscreenElement !== null), true);
        await page.evaluate(() => window.presentationFullscreenProbe.exitUnrelated());
    } finally {
        await restorePresentationFullscreenProbe(page).catch(() => {});
    }
}

async function verifyCatalog(page, base, selected, output, screenshotName) {
    const landing = await page.goto(base);
    assert.ok(landing?.ok());
    assert.match(landing.headers()['content-security-policy'], /script-src 'self' 'wasm-unsafe-eval'/);
    assert.match(landing.headers()['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(landing.headers()['x-frame-options'], 'DENY');
    assert.equal(landing.headers()['referrer-policy'], 'no-referrer');
    const blockedInlineScript = await page.evaluate(
        () =>
            new Promise((resolve) => {
                const script = document.createElement('script');
                script.textContent = 'document.documentElement.dataset.unsafeScriptRan = "yes"';
                document.addEventListener(
                    'securitypolicyviolation',
                    (event) => {
                        if (event.blockedURI === 'inline' && event.effectiveDirective.startsWith('script-src')) {
                            script.remove();
                            resolve(document.documentElement.dataset.unsafeScriptRan !== 'yes');
                        }
                    },
                    { once: true },
                );
                document.head.append(script);
                setTimeout(() => resolve(false), 2000);
            }),
    );
    assert.equal(blockedInlineScript, true, 'An actual browser must block inline executable scripts');
    await page.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
    await verifySkipToContent(page);
    await page.getByRole('link', { name: 'Sign in / Sign up', exact: true }).click();
    await page.getByRole('heading', { name: 'Sign in / Sign up', exact: true }).waitFor();
    const google = page.getByRole('link', { name: 'Continue with Google', exact: true });
    const unavailable = page.getByText('Google sign-in is not configured yet. You can still play as a guest.', {
        exact: true,
    });
    await google.or(unavailable).waitFor();
    if (await google.isVisible()) assert.equal(await google.getAttribute('href'), '/auth/google/redirect');
    await page.getByRole('link', { name: 'Continue as a guest', exact: true }).click();
    await page.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
    for (const { manifest } of selected) {
        const heading = page.getByRole('heading', { name: manifest.translations.en.title, exact: true });
        await heading.waitFor();
        const href = Object.keys(manifest.modes).some((mode) => mode !== 'party') ? '/play/' + manifest.id : '/party';
        assert.equal(await heading.locator('xpath=ancestor::a').getAttribute('href'), href);
    }
    await page.screenshot({ path: output + '/' + screenshotName, fullPage: true });
}

async function verifyBrowserJourneys({ page, browser, context, base, output, errors, journeys }) {
    let exercisedWebGL2 = false;
    for (const { directory, manifest, renderer } of journeys.filter(({ mode }) => mode === 'solo')) {
        await page.setViewportSize({ width: 1280, height: 900 });
        const started = performance.now();
        await page.locator('a[href="/play/' + manifest.id + '"]').click();
        const { default: verify, playable } = await import(pathToFileURL(resolve(directory, 'browser.test.mjs')).href);
        await verifyPerformance({
            page,
            output,
            manifest,
            mode: 'solo',
            started,
            playable,
            verify: () => verify({ page, browser, base, output, errors }),
        });
        if (renderer === 'webgl2') exercisedWebGL2 = true;
        const before = await lifecycleSnapshot(page);
        await page.getByRole('link', { name: /All games/ }).click();
        await page.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
        await page.waitForFunction(() => window.__cartridgeLifecycle().active === 0);
        const after = await lifecycleSnapshot(page);
        assert.equal(
            after.documentId,
            before.documentId,
            'Cartridge teardown must be checked on same-document navigation',
        );
        assert.equal(after.detached, 0, 'Detached canvas still observed: ' + manifest.id);
        console.log(
            'Cartridge canvas lifecycle passed: ' + manifest.id + ' (' + before.observations + ' observations)',
        );
        console.log('Browser solo journey passed: ' + manifest.id);
    }

    for (const { directory, manifest, mode, renderer } of journeys.filter(({ mode }) => mode !== 'solo')) {
        const started = performance.now();
        await page.locator('a[href="/play/' + manifest.id + '"]').click();
        const labels = {
            'local-duel': 'Two players on this device',
            'local-turns': 'Pass and play',
            'local-split': 'Split-screen',
        };
        const label = labels[mode];
        assert.ok(label, 'Missing browser journey label for ' + mode);
        if (Object.keys(manifest.modes).filter((entry) => entry !== 'party').length > 1) {
            await page.getByRole('button', { name: label, exact: true }).click();
        }
        const { default: verify, playable } = await import(pathToFileURL(resolve(directory, 'local.test.mjs')).href);
        await verifyPerformance({
            page,
            output,
            manifest,
            mode,
            started,
            playable,
            verify: () => verify({ page, context, output, mode }),
        });
        if (renderer === 'webgl2') exercisedWebGL2 = true;
        const before = await lifecycleSnapshot(page);
        await page.getByRole('link', { name: /All games/ }).click();
        await page.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
        await page.waitForFunction(() => window.__cartridgeLifecycle().active === 0);
        const after = await lifecycleSnapshot(page);
        assert.equal(after.documentId, before.documentId);
        assert.equal(after.detached, 0);
        console.log('Browser ' + mode + ' passed: ' + manifest.id);
    }
    return exercisedWebGL2;
}

async function verifySupplementalDomJourneys({ chromium, base, selected, output, journeys }) {
    const args = browserLaunchArgs('dom');
    console.log('Browser lane launch', {
        lane: 'dom',
        args,
        journeys: journeys.map(({ manifest, mode }) => manifest.id + ':' + mode),
    });
    const browser = await chromium.launch({ args });
    const domErrors = [];
    let page = null;
    await runWithCleanup(
        async () => {
            try {
                const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
                await installLifecycleProbe(context);
                page = await context.newPage();
                page.on('pageerror', (error) => domErrors.push(error.message));
                await verifyCatalog(page, base, selected, output, 'catalog-dom.png');
                await verifyBrowserJourneys({ page, browser, context, base, output, errors: domErrors, journeys });
                assert.deepEqual(domErrors, []);
            } catch (error) {
                if (page) await page.screenshot({ path: output + '/failure.png', fullPage: true }).catch(() => {});
                throw error;
            }
        },
        () => browser.close(),
    );
    console.log('Browser supplemental DOM journeys passed');
}

const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const requested = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:8000';
const target = new URL(requested);
const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
const base = releaseOrigin(requested, local);
const secure = target.protocol === 'https:';
if (!local) {
    assert.equal(process.env.BROWSER_APPROVED_STAGING, base, 'Explicit staging origin approval is required');
    assert.equal(process.argv[2], 'fast-tap', 'Remote qualification is limited to the scoped Fast Tap journey');
}
const output = process.env.BROWSER_ARTIFACTS ?? 'browser-artifacts';
const selected = cartridges(process.argv[2]);
const suite = process.env.BROWSER_TEST_SUITE ?? 'all';
assert.ok(['all', 'solo-local', 'party', 'application'].includes(suite), 'Unknown browser test suite: ' + suite);
assert.ok(local || suite === 'all', 'Remote verification cannot select a CI test suite');
const browserModes = suite === 'all' || suite === 'solo-local';
const partyModes = suite === 'all' || suite === 'party';
assert.ok(suite !== 'application' || !process.argv[2], 'Application suite cannot select a cartridge');
await mkdir(output, { recursive: true });

const plan = browserSessionPlan({ local, suite, scoped: Boolean(process.argv[2]), selected });
let browser = null;
let context = null;
let page = null;
let exercisedWebGL2 = false;
const errors = [];
let hostRoomReads = 0;
let hostInvalidations = 0;
let createdRoom = null;
const hostSocketProtocols = new Set();

try {
    if (plan.supplementalDom) {
        await verifySupplementalDomJourneys({ chromium, base, selected, output, journeys: plan.supplementalJourneys });
    }
    const primaryArgs = browserLaunchArgs(plan.primaryLane);
    console.log('Browser lane launch', {
        lane: plan.primaryLane,
        args: primaryArgs,
        journeys: plan.primaryJourneys.map(({ manifest, mode }) => manifest.id + ':' + mode),
    });
    browser = await chromium.launch({ args: primaryArgs });
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await installLifecycleProbe(context);
    page = await context.newPage();
    page.on('request', (request) => {
        if (request.method() === 'GET' && /\/api\/rooms\/[A-Z]{4}$/.test(request.url())) hostRoomReads++;
    });
    page.on('websocket', (socket) => {
        hostSocketProtocols.add(new URL(socket.url()).protocol);
        socket.on('framereceived', ({ payload }) => {
            if (String(payload).includes('RoomChanged')) hostInvalidations++;
        });
    });
    page.on('pageerror', (error) => errors.push(error.message));
    if (!process.argv[2] && browserModes) {
        verifyHeldInput();
        verifyGamepads();
        await verifyLifecycleProbe(browser);
    }
    if (!process.argv[2] && partyModes) verifyPlaylistSelection();
    await verifyCatalog(page, base, selected, output, 'catalog.png');
    exercisedWebGL2 = await verifyBrowserJourneys({
        page,
        browser,
        context,
        base,
        output,
        errors,
        journeys: plan.primaryJourneys,
    });

    if (browserModes && !process.argv[2]) {
        await verifyCartridgeRecovery(browser, base);
        await verifyDeviceCapabilities(chromium, browser, base);
    }
    if ((browserModes && !process.argv[2]) || suite === 'application') {
        async function assertLocaleOptions(select) {
            assert.deepEqual(
                await select
                    .locator('option')
                    .evaluateAll((options) => options.map((option) => [option.value, option.textContent, option.lang])),
                [
                    ['en', 'English', 'en'],
                    ['ms', 'Bahasa Melayu', 'ms'],
                ],
            );
        }
        for (const [locale, heading, expected] of [
            ['ms-MY', 'Keceriaan untuk semua.', 'ms'],
            ['en-GB', 'Good times. For everyone.', 'en'],
            ['fr-FR', 'Good times. For everyone.', 'en'],
        ]) {
            const localizedContext = await browser.newContext({ locale });
            try {
                const localized = await localizedContext.newPage();
                localized.on('pageerror', (error) => errors.push(error.message));
                await localized.goto(base);
                await localized.getByRole('heading', { name: heading }).waitFor();
                assert.equal(await localized.locator('html').getAttribute('lang'), expected);
                if (expected === 'ms') {
                    await verifySkipToContent(localized, 'Langkau ke kandungan');
                    const language = localized.getByRole('combobox', { name: 'Bahasa' });
                    await assertLocaleOptions(language);
                    await language.selectOption('en');
                    await localized.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
                    assert.equal(await localized.locator('html').getAttribute('lang'), 'en');
                    await localized.reload();
                    await localized.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
                    assert.equal(await localized.locator('html').getAttribute('lang'), 'en');
                    assert.equal(await localized.getByRole('combobox', { name: 'Language' }).inputValue(), 'en');
                }
            } finally {
                await localizedContext.close();
            }
        }
        const orderedContext = await browser.newContext({ locale: 'en-US' });
        try {
            await orderedContext.addInitScript(() => {
                Object.defineProperty(navigator, 'languages', {
                    configurable: true,
                    get: () => ['fr-FR', 'en--US', 'ms-MY'],
                });
            });
            const ordered = await orderedContext.newPage();
            ordered.on('pageerror', (error) => errors.push(error.message));
            await ordered.goto(base);
            await ordered.getByRole('heading', { name: 'Keceriaan untuk semua.' }).waitFor();
            assert.equal(await ordered.locator('html').getAttribute('lang'), 'ms');
            const language = ordered.getByRole('combobox', { name: 'Bahasa' });
            await assertLocaleOptions(language);
            assert.equal(await language.inputValue(), 'ms');
        } finally {
            await orderedContext.close();
        }
        const invalidContext = await browser.newContext({ locale: 'ms-MY' });
        try {
            await invalidContext.addInitScript(() => {
                try {
                    window.localStorage.setItem('portal.locale', 'zh-Hans');
                } catch {
                    return;
                }
            });
            const invalid = await invalidContext.newPage();
            invalid.on('pageerror', (error) => errors.push(error.message));
            await invalid.goto(base);
            await invalid.getByRole('heading', { name: 'Keceriaan untuk semua.' }).waitFor();
            assert.equal(await invalid.locator('html').getAttribute('lang'), 'ms');
            await invalid.waitForFunction(() => window.localStorage.getItem('portal.locale') === 'ms');
        } finally {
            await invalidContext.close();
        }
        const hostedGame = selected.find(({ manifest }) =>
            Object.keys(manifest.modes).some((mode) => mode !== 'party'),
        );
        assert.ok(hostedGame, 'A browser cartridge is required for the hosted locale selectors');
        const desktopContext = await browser.newContext({
            viewport: { width: 1280, height: 900 },
            locale: 'en-US',
        });
        try {
            const desktop = await desktopContext.newPage();
            desktop.on('pageerror', (error) => errors.push(error.message));
            await desktop.goto(base + '/play/' + hostedGame.manifest.id);
            await desktop.getByTestId('appbar-account').waitFor();
            const desktopLanguage = desktop.getByRole('combobox', { name: 'Language' });
            await assertLocaleOptions(desktopLanguage);
            await desktopLanguage.selectOption('ms');
            await desktop.getByRole('combobox', { name: 'Bahasa' }).waitFor();
            assert.equal(await desktop.locator('html').getAttribute('lang'), 'ms');
            await desktop.waitForFunction(() => window.localStorage.getItem('portal.locale') === 'ms');
            await desktop.reload();
            await desktop.getByTestId('appbar-account').waitFor();
            assert.equal(await desktop.getByRole('combobox', { name: 'Bahasa' }).inputValue(), 'ms');
            assert.equal(await desktop.locator('html').getAttribute('lang'), 'ms');
            await desktop.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
            await desktop.getByRole('combobox', { name: 'Language' }).waitFor();
            assert.equal(await desktop.locator('html').getAttribute('lang'), 'en');
        } finally {
            await desktopContext.close();
        }
        const mobileContext = await browser.newContext({
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
            locale: 'en-US',
        });
        try {
            const mobile = await mobileContext.newPage();
            mobile.on('pageerror', (error) => errors.push(error.message));
            await mobile.goto(base + '/play/' + hostedGame.manifest.id);
            await mobile.getByTestId('appbar-account').click();
            const mobileLanguage = mobile.getByRole('combobox', { name: 'Language' });
            await assertLocaleOptions(mobileLanguage);
            await mobile.getByTestId('app-sheet-close').waitFor();
            await mobile.waitForFunction(() => {
                const close = document.querySelector('[data-testid="app-sheet-close"]');
                const panel = close?.closest('.glass-surface-thick');
                return Boolean(panel && panel.contains(document.activeElement));
            });
            const sheetStyle = await mobile.getByTestId('app-sheet-close').evaluate((close) => {
                const panel = close.closest('.glass-surface-thick');
                if (!panel) return null;
                const style = getComputedStyle(panel);
                return {
                    position: style.position,
                    maxHeight: Number.parseFloat(style.maxHeight),
                    overflowY: style.overflowY,
                    viewportHeight: window.innerHeight,
                };
            });
            assert.ok(sheetStyle, 'Account sheet thick glass panel must be present');
            assert.equal(sheetStyle.position, 'fixed');
            assert.ok(sheetStyle.maxHeight > 0 && sheetStyle.maxHeight <= sheetStyle.viewportHeight * 0.85 + 1);
            assert.equal(sheetStyle.overflowY, 'auto');
            await mobileLanguage.selectOption('ms');
            await mobile.getByRole('combobox', { name: 'Bahasa' }).waitFor();
            assert.equal(await mobile.locator('html').getAttribute('lang'), 'ms');
            await mobile.reload();
            await mobile.getByTestId('appbar-account').click();
            const persisted = mobile.getByRole('combobox', { name: 'Bahasa' });
            assert.equal(await persisted.inputValue(), 'ms');
            await persisted.selectOption('en');
            await mobile.getByRole('combobox', { name: 'Language' }).waitFor();
            assert.equal(await mobile.locator('html').getAttribute('lang'), 'en');
        } finally {
            await mobileContext.close();
        }
        console.log('Browser locale negotiation and explicit preference persistence passed');
    }
    if (partyModes && !process.argv[2]) {
        await verifyRoomLifecycle({ browser, base });
    }
    if (partyModes && (!process.argv[2] || selected.some(({ manifest }) => manifest.modes.party))) {
        await page.getByRole('link', { name: 'Private party', exact: true }).click();
        const preadmission = page
            .getByRole('button', { name: 'Create a room' })
            .locator('xpath=ancestor::section[1]');
        await preadmission.waitFor();
        assert.equal(
            await preadmission.evaluate(
                (section) =>
                    section.classList.contains('glass-surface') && section.classList.contains('glass-surface-thick'),
            ),
            true,
            'Pre-admission section must use the thick glass surface',
        );
        await page.setViewportSize({ width: 360, height: 900 });
        assert.equal(
            await preadmission.evaluate((section) => {
                const rect = section.getBoundingClientRect();
                return rect.left >= 0 && rect.right <= window.innerWidth;
            }),
            true,
            'Pre-admission section must fit a 360px viewport',
        );
        assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            true,
            'Party page must not overflow horizontally at 360px',
        );
        await page.setViewportSize({ width: 1280, height: 900 });
        const creation = page.waitForResponse(
            (response) => response.url() === base + '/api/rooms' && response.request().method() === 'POST',
        );
        await page.getByRole('button', { name: 'Create a room' }).click();
        const created = await creation;
        assert.ok(created.ok(), 'Room creation failed');
        const admission = await created.json();
        createdRoom = { code: admission.code, channel: admission.room.channel };
        await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
        await verifyAdmissionCookie({ context, page, response: created, channel: createdRoom.channel, base });
        await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const idleReads = hostRoomReads;
        await new Promise((resolve) => setTimeout(resolve, 2600));
        assert.equal(hostRoomReads, idleReads, 'No recurring HTTP polling while connected and idle');
        const roomCode = await page.getByTestId('party-code').textContent();
        assert.match(roomCode, /^[A-Z]{4}$/);
        assert.equal(roomCode, createdRoom.code);
        assert.ok(hostSocketProtocols.has(secure ? 'wss:' : 'ws:'), 'Expected actual WebSocket transport');
        if (secure) assert.deepEqual([...hostSocketProtocols], ['wss:']);
        const invite = await page.getByLabel('Invite link').inputValue();
        assert.equal(invite, base + '/party?code=' + roomCode);
        const qr = page.getByRole('img', { name: 'Scan to request to join' });
        await qr.waitFor();
        assert.ok((await qr.locator('path').getAttribute('d')).length > 100);
        assert.equal(await qr.locator('rect').getAttribute('fill'), 'white');
        assert.equal(await qr.locator('path').getAttribute('fill'), 'black');
        assert.ok((await qr.getAttribute('viewBox')).startsWith('-4 -4 '));
        assert.equal(
            await page.getByTestId('party-presentation').evaluate((section) => {
                const style = getComputedStyle(section);
                const backdropFilter = style.backdropFilter;
                const webkitBackdropFilter = style.getPropertyValue('-webkit-backdrop-filter');
                return (
                    section.classList.contains('glass-surface') &&
                    (backdropFilter === 'none' || backdropFilter === '') &&
                    (webkitBackdropFilter === 'none' || webkitBackdropFilter === '')
                );
            }),
            true,
            'Lobby section must use the glass surface without a backdrop filter over gameplay',
        );
        const roomCodeBadge = page.getByTestId('party-code').locator('xpath=ancestor::div[1]');
        assert.equal(
            await roomCodeBadge.evaluate((badge) => {
                const style = getComputedStyle(badge);
                return style.backgroundColor === 'rgb(25, 111, 98)' && style.color === 'rgb(255, 255, 255)';
            }),
            true,
            'Room code badge must remain dark high-contrast',
        );
        await page.screenshot({ path: output + '/party-invite-qr.png', fullPage: true });
        await page.setViewportSize({ width: 360, height: 900 });
        await page.screenshot({ path: output + '/party-invite-qr-mobile.png', fullPage: true });
        await page.setViewportSize({ width: 1280, height: 900 });
        await installPresentationWakeProbe(page);
        await page.getByRole('button', { name: 'Present on big screen' }).click();
        const presentation = page.getByTestId('party-presentation');
        await page.waitForFunction(() => window.presentationWakeProbe.requests === 1);
        await page.evaluate(() => window.presentationWakeProbe.setVisibility('hidden'));
        await page.waitForFunction(() => window.presentationWakeProbe.releases === 1);
        await page.evaluate(() => window.presentationWakeProbe.setVisibility('visible'));
        await page.waitForFunction(() => window.presentationWakeProbe.requests === 2);
        await presentation.getByRole('button', { name: 'Exit presentation' }).waitFor();
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        await presentation.getByRole('img', { name: 'Scan to request to join' }).waitFor();
        assert.equal(await presentation.getByLabel('Invite link').count(), 0);
        assert.equal(await presentation.getByRole('button', { name: 'Close room' }).count(), 0);
        assert.equal(
            await presentation.evaluate((screen) => {
                const style = getComputedStyle(screen);
                const backdropFilter = style.backdropFilter;
                const webkitBackdropFilter = style.getPropertyValue('-webkit-backdrop-filter');
                return (
                    (backdropFilter === 'none' || backdropFilter === '') &&
                    (webkitBackdropFilter === 'none' || webkitBackdropFilter === '')
                );
            }),
            true,
            'Presentation root must not apply a backdrop filter',
        );
        await page.screenshot({ path: output + '/party-presentation.png' });
        const sameBrowserGuest = await context.newPage();
        await sameBrowserGuest.goto(invite);
        await sameBrowserGuest.getByRole('button', { name: 'Request to join' }).click();
        await sameBrowserGuest.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
        const sameBrowserPair = await sameBrowserGuest.getByTestId('pairing-code').textContent();
        await presentation.getByText('A guest is waiting. Exit presentation to review join requests.').waitFor();
        assert.equal(await presentation.getByText(sameBrowserPair, { exact: true }).count(), 0);
        await presentation.getByRole('button', { name: 'Exit presentation' }).click();
        await page.waitForFunction(() => window.presentationWakeProbe.releases === 2);
        await page.getByText(sameBrowserPair, { exact: true }).waitFor();
        assert.equal(await presentation.getAttribute('data-presenting'), 'false');
        assert.equal(await presentation.getByTestId('party-code').textContent(), roomCode);
        await page.evaluate(() =>
            Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: false }),
        );
        await page.evaluate(() => {
            window.presentationWakeProbe.delay = true;
        });
        await presentation.getByRole('button', { name: 'Present on big screen' }).click();
        await presentation.getByRole('button', { name: 'Exit presentation' }).waitFor();
        await page.waitForFunction(() => window.presentationWakeProbe.requests === 3);
        assert.equal(await presentation.getAttribute('data-presenting'), 'true');
        assert.equal(await page.getByRole('link', { name: 'Private party', exact: true }).count(), 0);
        await page.keyboard.press('Escape');
        await presentation.getByRole('button', { name: 'Present on big screen' }).waitFor();
        assert.equal(await presentation.getAttribute('data-presenting'), 'false');
        await page.evaluate(() => window.presentationWakeProbe.resolve());
        await page.waitForFunction(() => window.presentationWakeProbe.releases === 3);
        await page.evaluate(() => {
            window.presentationWakeProbe.delay = false;
            window.presentationWakeProbe.deny = true;
        });
        await presentation.getByRole('button', { name: 'Present on big screen' }).click();
        await presentation.getByRole('button', { name: 'Exit presentation' }).waitFor();
        await page.waitForFunction(() => window.presentationWakeProbe.requests === 4);
        await presentation.getByRole('button', { name: 'Exit presentation' }).click();
        await page.evaluate(() => {
            window.presentationWakeProbe.delay = true;
            window.presentationWakeProbe.delayRelease = true;
            window.presentationWakeProbe.deny = false;
        });
        await presentation.getByRole('button', { name: 'Present on big screen' }).click();
        await presentation.getByRole('button', { name: 'Exit presentation' }).waitFor();
        await page.waitForFunction(() => window.presentationWakeProbe.requests === 5);
        await page.evaluate(() => window.presentationWakeProbe.setVisibility('hidden'));
        assert.equal(await page.evaluate(() => window.presentationWakeProbe.requests), 5);
        await page.evaluate(() => window.presentationWakeProbe.resolve());
        await page.waitForFunction(() => window.presentationWakeProbe.releases === 4);
        await page.evaluate(() => window.presentationWakeProbe.setVisibility('visible'));
        assert.equal(await page.evaluate(() => window.presentationWakeProbe.requests), 5);
        await page.evaluate(() => {
            window.presentationWakeProbe.delay = false;
            window.presentationWakeProbe.delayRelease = false;
        });
        await page.evaluate(() => window.presentationWakeProbe.resolveRelease());
        await page.waitForFunction(() => window.presentationWakeProbe.requests === 6);
        await page.evaluate(() => window.presentationWakeProbe.setVisibility('visible'));
        assert.equal(await page.evaluate(() => window.presentationWakeProbe.requests), 6);
        await presentation.getByRole('button', { name: 'Exit presentation' }).click();
        await page.waitForFunction(() => window.presentationWakeProbe.releases === 5);
        assert.equal(await page.evaluate(() => window.presentationWakeProbe.requests), 6);
        await page.evaluate(() => {
            Reflect.deleteProperty(document, 'fullscreenEnabled');
            Reflect.deleteProperty(document, 'visibilityState');
            Reflect.deleteProperty(document, 'hidden');
            Reflect.deleteProperty(navigator, 'wakeLock');
            Reflect.deleteProperty(window, 'presentationWakeProbe');
        });
        await verifyPresentationFullscreenLifecycle(page, presentation);
        await sameBrowserGuest.reload();
        await sameBrowserGuest.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
        await sameBrowserGuest.getByRole('button', { name: 'Leave room' }).click();
        await sameBrowserGuest.getByRole('button', { name: 'Create a room' }).waitFor();
        await page.getByText(sameBrowserPair, { exact: true }).waitFor({ state: 'hidden' });
        await sameBrowserGuest.close();
        await page.reload();
        await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
        await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
        const guestContext = await browser.newContext({
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });
        const guest = await guestContext.newPage();
        const guestSocketProtocols = new Set();
        guest.on('websocket', (socket) => guestSocketProtocols.add(new URL(socket.url()).protocol));
        guest.on('pageerror', (error) => errors.push(error.message));
        await guest.goto(invite);
        const joining = guest.waitForResponse(
            (response) =>
                response.url() === base + '/api/rooms/' + roomCode + '/members' &&
                response.request().method() === 'POST',
        );
        await guest.getByRole('button', { name: 'Request to join' }).click();
        const joined = await joining;
        assert.ok(joined.ok(), 'Guest admission failed');
        await guest.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
        await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
        const abandonedPair = await guest.getByTestId('pairing-code').textContent();
        const abandoned = await guest.evaluate(() => JSON.parse(sessionStorage.getItem('party.credentials')));
        assert.deepEqual(Object.keys(abandoned).sort(), ['channel', 'code']);
        const admissionCookie = await verifyAdmissionCookie({
            context: guestContext,
            page: guest,
            response: joined,
            channel: abandoned.channel,
            base,
        });
        assert.ok(guestSocketProtocols.has(secure ? 'wss:' : 'ws:'), 'Expected actual guest WebSocket transport');
        if (secure) assert.deepEqual([...guestSocketProtocols], ['wss:']);
        await page.getByText(abandonedPair, { exact: true }).waitFor();
        assert.ok(hostInvalidations > 0, 'Host received a real Reverb notification');
        await guest.getByRole('button', { name: 'Leave room' }).click();
        await guest.getByRole('button', { name: 'Create a room' }).waitFor();
        const revoked = await guest.request.get(base + '/api/rooms/' + roomCode, {
            headers: {
                'X-Party-Admission': abandoned.channel,
                Cookie: admissionCookie.name + '=' + admissionCookie.value,
                Accept: 'application/json',
            },
        });
        assert.equal(revoked.status(), 404);
        await page.getByText(abandonedPair, { exact: true }).waitFor({ state: 'hidden' });
        await guest.goto(invite);
        await guest.getByRole('button', { name: 'Request to join' }).click();
        await guest.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
        await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
        const pairing = await guest.getByTestId('pairing-code').textContent();
        await page.getByText(pairing, { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Approve' }).click();
        await guest.getByRole('heading', { name: 'You are in!' }).waitFor();
        await page.getByText('Player 1', { exact: true }).waitFor();
        await guest.reload();
        await guest.getByRole('heading', { name: 'You are in!' }).waitFor();
        await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
        await guest.getByRole('button', { name: 'Reconnect' }).click();
        await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
        const noToken = await guest.request.get(base + '/api/rooms/' + roomCode, {
            headers: { Accept: 'application/json' },
        });
        assert.equal(noToken.status(), 404);
        const guestChannel = await guest.evaluate(
            () => JSON.parse(sessionStorage.getItem('party.credentials')).channel,
        );
        const unauthorized = await guest.request.delete(base + '/api/rooms/' + roomCode, {
            headers: { 'X-Party-Admission': guestChannel, Accept: 'application/json' },
        });
        assert.equal(unauthorized.status(), 404);
        const displayContext = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
        const display = await displayContext.newPage();
        display.on('pageerror', (error) => errors.push(error.message));
        await display.goto(invite);
        await display.getByRole('button', { name: 'Pair a display' }).click();
        await display.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
        const displayPair = await display.getByTestId('pairing-code').textContent();
        await page.getByText(displayPair, { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Approve' }).click();
        await display.getByRole('heading', { name: 'Shared display' }).waitFor();
        await display.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
        await page.getByText('Display 1', { exact: true }).waitFor();
        assert.equal(await display.getByRole('button', { name: 'Close room' }).count(), 0);
        assert.equal(await display.getByRole('button', { name: 'Start Fast Tap', exact: true }).count(), 0);
        const displayChannel = await display.evaluate(
            () => JSON.parse(sessionStorage.getItem('party.credentials')).channel,
        );
        const denied = await display.request.delete(base + '/api/rooms/' + roomCode, {
            headers: { 'X-Party-Admission': displayChannel, Accept: 'application/json' },
        });
        assert.equal(denied.status(), 404);
        await display.reload();
        await display.getByRole('heading', { name: 'Shared display' }).waitFor();
        await display.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
        await installPresentationWakeProbe(display);
        await display.getByRole('button', { name: 'Present on big screen' }).click();
        await display.waitForFunction(() => window.presentationWakeProbe.requests === 1);
        await display.getByRole('button', { name: 'Exit presentation' }).waitFor();
        assert.equal(await display.getByTestId('party-presentation').getAttribute('data-presenting'), 'true');

        const partyGames = selected
            .filter(({ manifest }) => manifest.modes.party)
            .sort((a, b) => a.manifest.modes.party.minPlayers - b.manifest.modes.party.minPlayers);
        assert.ok(partyGames.length > 0);
        const guests = [guest];
        let previousRound;

        async function expandRoster(minimum) {
            if (guests.length === 1 && minimum > 1) {
                await new Promise((resolve) => setTimeout(resolve, 61000));
            }
            while (guests.length < minimum) {
                const extraContext = await browser.newContext({
                    viewport: { width: 390, height: 844 },
                    isMobile: true,
                    hasTouch: true,
                });
                const extra = await extraContext.newPage();
                extra.on('pageerror', (error) => errors.push(error.message));
                await extra.goto(invite);
                await extra.getByRole('button', { name: 'Request to join' }).click();
                await extra.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
                const pair = await extra.getByTestId('pairing-code').textContent();
                await page.getByText(pair, { exact: true }).waitFor();
                await page.getByRole('button', { name: 'Approve' }).click();
                await extra.getByRole('heading', { name: 'You are in!' }).waitFor();
                await extra.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
                guests.push(extra);
            }
        }

        async function shrinkRoster(maximum) {
            while (guests.length > maximum) {
                const extra = guests.pop();
                const credential = await extra.evaluate(() => JSON.parse(sessionStorage.getItem('party.credentials')));
                const snapshot = page.waitForResponse(async (response) => {
                    if (
                        response.request().method() !== 'GET' ||
                        !response.url().endsWith('/api/rooms/' + roomCode) ||
                        !response.ok()
                    ) {
                        return false;
                    }
                    const room = await response.json();
                    return room.players.every((player) => !credential.channel.endsWith('.' + player.id));
                });
                await extra.getByRole('button', { name: 'Leave room' }).click();
                await snapshot;
                await extra.getByRole('button', { name: 'Create a room' }).waitFor();
                await extra.context().close();
            }
        }

        async function startRound(manifest) {
            assert.ok(
                guests.length >= manifest.modes.party.minPlayers && guests.length <= manifest.modes.party.maxPlayers,
            );
            const observers = [...guests, display];
            const observations = observers.map((player) =>
                player.waitForResponse(async (response) => {
                    if (
                        response.request().method() !== 'GET' ||
                        !response.url().endsWith('/api/rooms/' + roomCode) ||
                        !response.ok()
                    ) {
                        return false;
                    }
                    const snapshot = await response.json();
                    return snapshot.round?.game === manifest.id && snapshot.round.id !== previousRound;
                }),
            );
            const [started, ...observed] = await Promise.all([
                page
                    .waitForResponse(
                        (response) =>
                            response.request().method() === 'POST' &&
                            response.url().endsWith('/api/rooms/' + roomCode + '/rounds/' + manifest.id),
                    )
                    .then(async (response) => {
                        if (!response.ok())
                            assert.fail('Start round returned ' + response.status() + ': ' + (await response.text()));
                        return response;
                    }),
                ...observations,
                page.getByRole('button', { name: 'Start ' + manifest.translations.en.title, exact: true }).click(),
            ]);
            assert.ok(started.ok());
            const snapshot = await started.json();
            assert.equal(snapshot.round.game, manifest.id);
            assert.notEqual(snapshot.round.id, previousRound);
            assert.ok(snapshot.round.scores.every((score) => score.score === 0));
            const playerSnapshots = await Promise.all(
                observed.slice(0, guests.length).map((response) => response.json()),
            );
            for (const playerSnapshot of playerSnapshots) {
                assert.equal(playerSnapshot.round.id, snapshot.round.id);
                assert.deepEqual(playerSnapshot.round.scores, snapshot.round.scores);
            }
            const displaySnapshot = await observed[guests.length].json();
            assert.equal(displaySnapshot.role, 'display');
            assert.equal(displaySnapshot.own_id, null);
            assert.equal(displaySnapshot.round.id, snapshot.round.id);
            assert.deepEqual(displaySnapshot.round.scores, snapshot.round.scores);
            assert.deepEqual(displaySnapshot.round.data, snapshot.round.data);
            previousRound = snapshot.round.id;
            return {
                hostRound: snapshot.round,
                guestRounds: playerSnapshots.map((playerSnapshot) => playerSnapshot.round),
            };
        }

        async function startGame({ directory, manifest }) {
            const { hostRound, guestRounds } = await startRound(manifest);
            const journey = await import(pathToFileURL(resolve(directory, 'party.test.mjs')).href);
            await journey.verifyStart({
                page,
                guest,
                guests: [...guests],
                hostRound,
                guestRound: guestRounds[0],
                guestRounds,
            });
            return journey.default;
        }

        for (const game of partyGames) {
            await shrinkRoster(game.manifest.modes.party.maxPlayers);
            if (guests.length < game.manifest.modes.party.minPlayers) {
                const start = page.getByRole('button', {
                    name: 'Start ' + game.manifest.translations.en.title,
                    exact: true,
                });
                await start.waitFor();
                assert.equal(await start.isDisabled(), true, 'Insufficient roster must disable the game');
                const channel = await page.evaluate(
                    () => JSON.parse(sessionStorage.getItem('party.credentials')).channel,
                );
                const rejected = await page.request.post(
                    base + '/api/rooms/' + roomCode + '/rounds/' + game.manifest.id,
                    { headers: { 'X-Party-Admission': channel, Accept: 'application/json' } },
                );
                assert.equal(rejected.status(), 409);
            }
            await expandRoster(game.manifest.modes.party.minPlayers);
            let verify;
            if (game.manifest.id === 'verification-party-fixture') {
                const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
                const fixtureEntry = manifest['games/verification-party-fixture/Party.tsx']?.file;
                const fastTapEntry = manifest['games/fast-tap/Party.tsx']?.file;
                assert.ok(fixtureEntry && fastTapEntry, 'Fixture party entries missing from build manifest');
                const requests = [];
                const track = (request) => requests.push(new URL(request.url()).pathname);
                page.on('request', track);
                try {
                    await page.addInitScript(() => {
                        if (sessionStorage.getItem('verification.no-webgl') !== 'yes') return;
                        const getContext = Reflect.get(HTMLCanvasElement.prototype, 'getContext');
                        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
                            return type === 'webgl2' ? null : Reflect.apply(getContext, this, [type, ...args]);
                        };
                    });
                    await page.evaluate(() => sessionStorage.setItem('verification.no-webgl', 'yes'));
                    await page.reload();
                    await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
                    await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
                    const fastTapStart = page.getByRole('button', { name: 'Start Fast Tap', exact: true });
                    await fastTapStart.focus();
                    await fastTapStart.hover();
                    await page.waitForFunction(
                        (entry) =>
                            performance
                                .getEntriesByType('resource')
                                .some((resource) => new URL(resource.name).pathname === entry),
                        '/build/' + fastTapEntry,
                    );
                    assert.ok(requests.includes('/build/' + fastTapEntry), 'Supported host prefetch was not tracked');
                    const fixtureStart = page.getByRole('button', {
                        name: 'Start Party-only verification fixture',
                        exact: true,
                    });
                    assert.equal(await fixtureStart.isEnabled(), true);
                    await fixtureStart.focus();
                    await fixtureStart.hover();
                    await page.evaluate(
                        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
                    );
                    assert.ok(!requests.includes('/build/' + fixtureEntry), 'Unsupported host prefetched fixture');
                    const { hostRound, guestRounds } = await startRound(game.manifest);
                    await page.getByRole('alert').filter({ hasText: 'This 3D game requires WebGL 2' }).waitFor();
                    assert.ok(!requests.includes('/build/' + fixtureEntry), 'Unsupported host downloaded fixture');
                    await page.evaluate(() => sessionStorage.removeItem('verification.no-webgl'));
                    await page.reload();
                    await page.getByText('Fast Tap party', { exact: true }).waitFor();
                    const journey = await import(pathToFileURL(resolve(game.directory, 'party.test.mjs')).href);
                    await journey.verifyStart({
                        page,
                        guest: guests[0],
                        guests: [...guests],
                        hostRound,
                        guestRound: guestRounds[0],
                        guestRounds,
                    });
                    verify = journey.default;
                } finally {
                    page.off('request', track);
                }
            } else {
                verify = await startGame(game);
            }
            await verify({ page, guest, guests: [...guests], display, output });
            if (game.manifest.modes.party.renderer === 'webgl2') exercisedWebGL2 = true;
            await page
                .getByRole('button', { name: 'Start ' + game.manifest.translations.en.title, exact: true })
                .waitFor();
            const boards = [page, ...guests, display].map((participant) => participant.getByTestId('round-scoreboard'));
            for (const board of boards) await board.waitFor();
            const outcomes = await Promise.all(
                boards.map((board) =>
                    board.evaluate((element) => (element.textContent ?? '').replaceAll(' · You', '')),
                ),
            );
            assert.ok(
                outcomes.every((outcome) => outcome === outcomes[0]),
                'All roles see the same final result',
            );
            if (game.manifest.modes.party.relationship === 'competitive') {
                const ranks = await boards[0].locator('tbody tr td:first-child').allTextContents();
                assert.equal(ranks.length, guests.length);
                assert.equal(ranks[0], '1');
            }
            console.log('Browser party journey passed: ' + game.manifest.id + ' (' + guests.length + ' players)');
            if (game.manifest.id === 'verification-party-fixture') {
                const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
                const fixtureEntry = manifest['games/verification-party-fixture/Party.tsx']?.file;
                const fastTapEntry = manifest['games/fast-tap/Party.tsx']?.file;
                assert.ok(fixtureEntry && fastTapEntry, 'Fixture party entries missing from build manifest');
                const requests = [];
                const track = (request) => requests.push(new URL(request.url()).pathname);
                page.on('request', track);
                try {
                    await page.evaluate(() => sessionStorage.setItem('verification.no-webgl', 'yes'));
                    await page.reload();
                    await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
                    await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
                    const choices = page.getByRole('checkbox');
                    for (const choice of await choices.all()) {
                        if (await choice.isChecked()) await choice.uncheck();
                    }
                    await page.getByRole('checkbox', { name: 'Fast Tap', exact: true }).check();
                    await page.getByRole('checkbox', { name: 'Party-only verification fixture', exact: true }).check();
                    const started = page.waitForResponse(
                        (response) =>
                            response.request().method() === 'POST' &&
                            response.url().includes('/playlist/1/5/') &&
                            response.url().includes('fast-tap') &&
                            response.url().includes('verification-party-fixture'),
                    );
                    await page.getByRole('button', { name: 'Start 1-minute playlist' }).click();
                    const response = await started;
                    assert.ok(response.ok());
                    const { playlist } = await response.json();
                    assert.equal(playlist.games[0], 'fast-tap');
                    assert.equal(playlist.games[1], 'verification-party-fixture');
                    await page
                        .getByTestId('playlist-progress')
                        .filter({ hasText: '1/' + playlist.games.length })
                        .waitFor();
                    await page.getByText('Fast Tap party', { exact: true }).waitFor();
                    await page.evaluate(
                        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
                    );
                    assert.ok(requests.includes('/build/' + fastTapEntry), 'Supported playlist round was not tracked');
                    assert.ok(
                        !requests.includes('/build/' + fixtureEntry),
                        'Unsupported host prefetched fixture playlist next',
                    );
                    const stopped = page.waitForResponse(
                        (stoppedResponse) =>
                            stoppedResponse.request().method() === 'DELETE' &&
                            stoppedResponse.url().endsWith('/api/rooms/' + roomCode + '/playlist'),
                    );
                    await page.getByRole('button', { name: 'Stop playlist' }).click();
                    assert.ok((await stopped).ok());
                    await page.getByRole('heading', { name: 'Playlist stopped' }).waitFor();
                    await page.evaluate(() => sessionStorage.removeItem('verification.no-webgl'));
                    await page.reload();
                    await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
                    await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
                } finally {
                    page.off('request', track);
                }
                console.log('Unsupported playlist-next prefetch rejected for verification-party-fixture');
            }
            const relationship = game.manifest.modes.party.relationship;
            if (!process.argv[2] && relationship !== 'competitive') {
                const selector = page.getByRole('combobox', { name: 'Playlist type' });
                await selector.selectOption(relationship);
                assert.equal(await page.getByRole('checkbox', { name: 'Fast Tap', exact: true }).count(), 0);
                await page.getByRole('combobox', { name: 'Break between rounds' }).selectOption('15');
                assert.equal(await page.getByRole('button', { name: 'Start 1-minute playlist' }).isDisabled(), true);
                const started = page.waitForResponse(
                    (response) =>
                        response.request().method() === 'POST' &&
                        response.url().endsWith('/api/rooms/' + roomCode + '/playlist/3/15/' + game.manifest.id),
                );
                await page.getByRole('button', { name: 'Start 3-minute playlist' }).click();
                const response = await started;
                assert.ok(response.ok());
                const { playlist } = await response.json();
                assert.equal(playlist.relationship, relationship);
                assert.ok(playlist.games.every((id) => id === game.manifest.id));
                assert.equal(playlist.scores, undefined);
                await verify({ page, guest, guests: [...guests], output });
                for (const participant of [page, ...guests, display]) {
                    if (relationship === 'cooperative') {
                        await participant
                            .getByTestId('playlist-goals')
                            .filter({ hasText: 'Goals completed: 1/1' })
                            .waitFor();
                    } else {
                        await participant
                            .getByTestId('playlist-team-1')
                            .filter({ hasText: 'Team 1: 1 Wins' })
                            .waitFor();
                        await participant
                            .getByTestId('playlist-team-2')
                            .filter({ hasText: 'Team 2: 0 Wins' })
                            .waitFor();
                        await participant.getByTestId('playlist-draws').filter({ hasText: 'Draws: 0' }).waitFor();
                    }
                }
                await page.getByRole('button', { name: 'Stop playlist' }).click();
                await page.getByRole('heading', { name: 'Playlist stopped' }).waitFor();
                await guest.getByRole('heading', { name: 'Playlist stopped' }).waitFor();
                await selector.selectOption('competitive');
                await page.getByRole('combobox', { name: 'Break between rounds' }).selectOption('5');
                console.log('Browser group playlist passed: ' + relationship);
            }
        }
        if (!process.argv[2]) {
            assert.equal(guests.length, 4);
            const quizBank = JSON.parse(readFileSync('games/brain-battle/party-questions.json', 'utf8')).questions;
            async function snapshotFor(participant) {
                return participant.evaluate(async (code) => {
                    const credential = JSON.parse(sessionStorage.getItem('party.credentials'));
                    const response = await fetch('/api/rooms/' + code, {
                        headers: { 'X-Party-Admission': credential.channel },
                        credentials: 'same-origin',
                        cache: 'no-store',
                    });
                    return response.json();
                }, roomCode);
            }
            function tournamentSection(participant) {
                return participant.getByRole('region', { name: 'Private tournament' });
            }
            const guestDetails = await Promise.all(
                guests.map(async (participant) => {
                    const snapshot = await snapshotFor(participant);
                    const own = snapshot.players.find((player) => player.id === snapshot.own_id);
                    assert.ok(own, 'Guest snapshot has no player number');
                    return { participant, number: own.number };
                }),
            );
            const pageByNumber = new Map(guestDetails.map(({ participant, number }) => [number, participant]));
            const sortedNumbers = [...pageByNumber.keys()].sort((a, b) => a - b);
            assert.equal(sortedNumbers.length, 4);
            const expectedMatches = [
                [0, 1],
                [2, 3],
                [0, 2],
                [1, 3],
                [0, 3],
                [1, 2],
            ].map(([first, second]) => [sortedNumbers[first], sortedNumbers[second]]);
            const allParticipants = [page, ...guests, display];
            const tournamentStarted = page.waitForResponse(
                (response) =>
                    response.request().method() === 'POST' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/tournament/brain-battle'),
            );
            await page.getByRole('button', { name: 'Start tournament: Brain Battle', exact: true }).click();
            const tournamentResponse = await tournamentStarted;
            assert.ok(tournamentResponse.ok(), 'Start tournament returned ' + tournamentResponse.status());
            const started = await tournamentResponse.json();
            assert.equal(started.playlist.format, 'round-robin');
            assert.deepEqual(started.playlist.matches, expectedMatches);
            assert.deepEqual(started.playlist.games, Array(6).fill('brain-battle'));
            assert.equal(started.playlist.completed, 0);
            const [winnerNumber, loserNumber] = expectedMatches[0];
            const winnerPage = pageByNumber.get(winnerNumber);
            const loserPage = pageByNumber.get(loserNumber);
            const nonParticipantPages = expectedMatches[0]
                .concat(expectedMatches[1])
                .filter((number, index, all) => all.indexOf(number) === index && !expectedMatches[0].includes(number))
                .map((number) => pageByNumber.get(number));
            for (const participant of allParticipants) {
                const section = tournamentSection(participant);
                await section.getByRole('heading', { name: 'Tournament in progress' }).waitFor({ timeout: 15000 });
                await section
                    .getByRole('status')
                    .filter({ hasText: 'Match 1/6: Brain Battle' })
                    .waitFor({ timeout: 15000 });
                assert.equal(await section.locator('progress').getAttribute('aria-label'), 'Match');
                await section
                    .getByTestId('tournament-match-1')
                    .filter({ hasText: 'Player ' + winnerNumber + ' vs Player ' + loserNumber })
                    .waitFor({ timeout: 15000 });
                await section.getByTestId('playlist-progress').filter({ hasText: 'Match 1/6' }).waitFor({
                    timeout: 15000,
                });
            }
            const matchTexts = await Promise.all(
                allParticipants.map(async (participant) =>
                    (await participant.getByTestId('tournament-matches').textContent()).replaceAll(/\s+/g, ' ').trim(),
                ),
            );
            assert.ok(
                matchTexts.every((text) => text === matchTexts[0]),
                'All roles see the same tournament matches',
            );
            for (const participant of [winnerPage, loserPage, ...nonParticipantPages, page]) {
                await participant
                    .getByTestId('party-question-position')
                    .filter({ hasText: '1/3' })
                    .waitFor({ timeout: 15000 });
            }
            for (const participant of [...nonParticipantPages, page]) {
                assert.equal(await participant.getByTestId('party-quiz-option-0').isDisabled(), true);
            }
            const roundId = started.round.id;
            const rejectedStatus = await nonParticipantPages[0].evaluate(
                async ({ code, round }) => {
                    const credential = JSON.parse(sessionStorage.getItem('party.credentials'));
                    const response = await fetch('/api/rooms/' + code + '/rounds/' + round + '/inputs/1/0', {
                        method: 'POST',
                        headers: { 'X-Party-Admission': credential.channel, Accept: 'application/json' },
                        credentials: 'same-origin',
                    });
                    return response.status;
                },
                { code: roomCode, round: roundId },
            );
            assert.equal(rejectedStatus, 409);
            async function answerQuestion(participant, correct) {
                const questionId = await participant.getByTestId('party-question').getAttribute('data-question-id');
                const item = quizBank.find((entry) => entry.id === questionId);
                assert.ok(item, 'Displayed tournament question is not in the server bank');
                const correctText = item.en.options[item.correct];
                const chosen = correct ? correctText : item.en.options.find((option) => option !== correctText);
                await participant.getByRole('button', { name: chosen, exact: true }).click();
                await participant.getByText('Answer recorded', { exact: true }).waitFor({ timeout: 15000 });
            }
            await Promise.all([answerQuestion(winnerPage, true), answerQuestion(loserPage, false)]);
            for (const participant of allParticipants) {
                await participant.getByTestId('playlist-progress').filter({ hasText: 'Match 2/6' }).waitFor({
                    timeout: 45000,
                });
            }
            for (const number of sortedNumbers) {
                const points = number === winnerNumber ? 3 : 0;
                await page
                    .getByTestId('playlist-score-' + number)
                    .filter({ hasText: points + ' Points' })
                    .waitFor({ timeout: 15000 });
            }
            await winnerPage.reload();
            await winnerPage.getByRole('heading', { name: 'Tournament in progress' }).waitFor({ timeout: 15000 });
            await winnerPage
                .getByTestId('tournament-match-1')
                .filter({ hasText: 'Player ' + winnerNumber + ' vs Player ' + loserNumber })
                .waitFor({ timeout: 15000 });
            await winnerPage
                .getByTestId('playlist-score-' + winnerNumber)
                .filter({ hasText: '3 Points' })
                .waitFor({ timeout: 15000 });
            assert.equal(
                (await winnerPage.getByTestId('tournament-matches').textContent()).replaceAll(/\s+/g, ' ').trim(),
                matchTexts[0],
            );
            const [nextFirst, nextSecond] = expectedMatches[1];
            for (const number of [nextFirst, nextSecond]) {
                const nextPage = pageByNumber.get(number);
                await nextPage
                    .getByTestId('party-question-position')
                    .filter({ hasText: '1/3' })
                    .waitFor({ timeout: 15000 });
                assert.equal(await nextPage.getByTestId('party-quiz-option-0').isEnabled(), true);
            }
            await winnerPage
                .getByTestId('party-question-position')
                .filter({ hasText: '1/3' })
                .waitFor({ timeout: 15000 });
            assert.equal(await winnerPage.getByTestId('party-quiz-option-0').isDisabled(), true);
            await answerQuestion(pageByNumber.get(nextFirst), true);
            await page.getByTestId('playlist-progress').filter({ hasText: 'Match 2/6' }).waitFor({ timeout: 15000 });
            const tournamentStopped = page.waitForResponse(
                (response) =>
                    response.request().method() === 'DELETE' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/playlist'),
            );
            await page.getByRole('button', { name: 'Stop tournament', exact: true }).click();
            const stoppedResponse = await tournamentStopped;
            assert.ok(stoppedResponse.ok());
            const stopped = await stoppedResponse.json();
            assert.equal(stopped.playlist.format, 'round-robin');
            assert.equal(stopped.playlist.completed, 1);
            assert.equal(stopped.playlist.cancelled, true);
            assert.deepEqual(stopped.playlist.matches, expectedMatches);
            for (const entry of stopped.playlist.scores) {
                assert.equal(entry.points, entry.number === winnerNumber ? 3 : 0);
            }
            for (const number of [nextFirst, nextSecond]) {
                assert.equal(stopped.playlist.scores.find((entry) => entry.number === number)?.points, 0);
            }
            assert.equal(stopped.playlist.scores.find((entry) => entry.number === winnerNumber)?.points, 3);
            for (const participant of allParticipants) {
                const section = tournamentSection(participant);
                await section.getByRole('heading', { name: 'Tournament stopped' }).waitFor({ timeout: 15000 });
                await section.getByRole('status').filter({ hasText: 'Tournament stopped' }).waitFor({ timeout: 15000 });
                assert.equal(await section.locator('progress').getAttribute('aria-label'), 'Match');
                await section.getByTestId('playlist-progress').filter({ hasText: 'Match 2/6' }).waitFor({
                    timeout: 15000,
                });
                await section
                    .getByTestId('playlist-score-' + winnerNumber)
                    .filter({ hasText: '3 Points' })
                    .waitFor({ timeout: 15000 });
                assert.ok(
                    !/champion/i.test(await section.textContent()),
                    'Cancelled tournament must not declare a champion',
                );
            }
            console.log('Browser four-player round-robin tournament passed');
            await expandRoster(8);
            assert.equal(guests.length, 8, 'Eight-player expansion must approve eight guests');
            await page
                .getByTestId('tournament-summary-brain-battle')
                .filter({ hasText: '28 matches' })
                .waitFor({ timeout: 15000 });
            const eightGuestDetails = await Promise.all(
                guests.map(async (participant) => {
                    const snapshot = await snapshotFor(participant);
                    const own = snapshot.players.find((player) => player.id === snapshot.own_id);
                    assert.ok(own, 'Eight-player snapshot has no player number');
                    return { participant, number: own.number };
                }),
            );
            const eightPageByNumber = new Map(
                eightGuestDetails.map(({ participant, number }) => [number, participant]),
            );
            const eightSortedNumbers = [...eightPageByNumber.keys()].sort((a, b) => a - b);
            assert.equal(eightSortedNumbers.length, 8);
            const eightIndexPairs = [
                [0, 1],
                [2, 7],
                [3, 6],
                [4, 5],
                [0, 2],
                [1, 3],
                [4, 7],
                [5, 6],
                [0, 3],
                [2, 4],
                [1, 5],
                [6, 7],
                [0, 4],
                [3, 5],
                [2, 6],
                [1, 7],
                [0, 5],
                [4, 6],
                [3, 7],
                [1, 2],
                [0, 6],
                [5, 7],
                [1, 4],
                [2, 3],
                [0, 7],
                [1, 6],
                [2, 5],
                [3, 4],
            ];
            const eightExpectedMatches = eightIndexPairs.map(([first, second]) => [
                eightSortedNumbers[first],
                eightSortedNumbers[second],
            ]);
            assert.equal(eightExpectedMatches.length, 28);
            assert.equal(
                new Set(eightExpectedMatches.map((pair) => pair.join('-'))).size,
                28,
                'Eight-player matches must be unique',
            );
            for (const number of eightSortedNumbers) {
                assert.equal(
                    eightExpectedMatches.flat().filter((value) => value === number).length,
                    7,
                    'Player ' + number + ' must play seven matches',
                );
            }
            const eightParticipants = [page, ...guests, display];
            const eightTournamentStarted = page.waitForResponse(
                (response) =>
                    response.request().method() === 'POST' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/tournament/brain-battle'),
            );
            await page.getByRole('button', { name: 'Start tournament: Brain Battle', exact: true }).click();
            const eightTournamentResponse = await eightTournamentStarted;
            assert.ok(
                eightTournamentResponse.ok(),
                'Start eight-player tournament returned ' + eightTournamentResponse.status(),
            );
            const eightStarted = await eightTournamentResponse.json();
            assert.equal(eightStarted.playlist.format, 'round-robin');
            assert.deepEqual(eightStarted.playlist.matches, eightExpectedMatches);
            assert.deepEqual(eightStarted.playlist.games, Array(28).fill('brain-battle'));
            assert.equal(eightStarted.playlist.completed, 0);
            const [eightWinnerNumber, eightLoserNumber] = eightExpectedMatches[0];
            const eightWinnerPage = eightPageByNumber.get(eightWinnerNumber);
            const eightLoserPage = eightPageByNumber.get(eightLoserNumber);
            const eightNonParticipantPages = eightSortedNumbers
                .filter((number) => !eightExpectedMatches[0].includes(number))
                .map((number) => eightPageByNumber.get(number));
            assert.equal(eightNonParticipantPages.length, 6);
            const eightRoundId = eightStarted.round.id;
            const eightRejectedStatus = eightNonParticipantPages[0].evaluate(
                async ({ code, round }) => {
                    const credential = JSON.parse(sessionStorage.getItem('party.credentials'));
                    const response = await fetch('/api/rooms/' + code + '/rounds/' + round + '/inputs/1/0', {
                        method: 'POST',
                        headers: { 'X-Party-Admission': credential.channel, Accept: 'application/json' },
                        credentials: 'same-origin',
                    });
                    return response.status;
                },
                { code: roomCode, round: eightRoundId },
            );
            const eightQuestionWaits = Promise.all(
                eightParticipants.map((participant) =>
                    participant
                        .getByTestId('party-question-position')
                        .filter({ hasText: '1/3' })
                        .waitFor({ timeout: 15000 }),
                ),
            );
            const eightProbe = eightRejectedStatus.then((status) => assert.equal(status, 409));
            await Promise.all([eightQuestionWaits, eightProbe]);
            const eightOptionChecks = [
                { participant: eightWinnerPage, enabled: true },
                { participant: eightLoserPage, enabled: true },
                ...eightNonParticipantPages.map((participant) => ({ participant, enabled: false })),
                { participant: page, enabled: false },
                { participant: display, enabled: false },
            ];
            await Promise.all(
                eightOptionChecks.map(async ({ participant, enabled }) => {
                    assert.equal(
                        await participant.getByTestId('party-quiz-option-0').isEnabled(),
                        enabled,
                        'First eight-player match options must reflect admission',
                    );
                }),
            );
            await answerQuestion(eightWinnerPage, true);
            const eightTournamentStopped = page.waitForResponse(
                (response) =>
                    response.request().method() === 'DELETE' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/playlist'),
            );
            await page.getByRole('button', { name: 'Stop tournament', exact: true }).click();
            const eightStoppedResponse = await eightTournamentStopped;
            assert.ok(
                eightStoppedResponse.ok(),
                'Stop eight-player tournament returned ' + eightStoppedResponse.status(),
            );
            const eightStopped = await eightStoppedResponse.json();
            assert.equal(eightStopped.playlist.format, 'round-robin');
            assert.equal(eightStopped.playlist.cancelled, true);
            assert.ok(
                eightStopped.playlist.completed <= 1,
                'Cancelling during the first match cannot complete later matches',
            );
            const eightWinnerPoints = eightStopped.playlist.completed === 1 ? 3 : 0;
            assert.deepEqual(eightStopped.playlist.matches, eightExpectedMatches);
            assert.equal(eightStopped.playlist.games.length, 28);
            assert.equal(eightStopped.playlist.scores.length, 8);
            for (const entry of eightStopped.playlist.scores) {
                assert.equal(
                    entry.points,
                    entry.number === eightWinnerNumber ? eightWinnerPoints : 0,
                    'Cancelled eight-player points must match only authoritative completed matches',
                );
            }
            await Promise.all(
                eightParticipants.map(async (participant) => {
                    const section = tournamentSection(participant);
                    await section.getByRole('heading', { name: 'Tournament stopped' }).waitFor({ timeout: 15000 });
                    await section
                        .getByRole('status')
                        .filter({ hasText: 'Tournament stopped' })
                        .waitFor({ timeout: 15000 });
                    await section
                        .getByTestId('playlist-progress')
                        .filter({ hasText: 'Match ' + eightStopped.playlist.current + '/28' })
                        .waitFor({ timeout: 15000 });
                }),
            );
            await eightWinnerPage.reload();
            await tournamentSection(eightWinnerPage)
                .getByRole('heading', { name: 'Tournament stopped' })
                .waitFor({ timeout: 15000 });
            await eightWinnerPage
                .getByTestId('tournament-match-1')
                .filter({ hasText: 'Player ' + eightWinnerNumber + ' vs Player ' + eightLoserNumber })
                .waitFor({ timeout: 15000 });
            await eightWinnerPage
                .getByTestId('playlist-progress')
                .filter({ hasText: 'Match ' + eightStopped.playlist.current + '/28' })
                .waitFor({ timeout: 15000 });
            const eightMatchTexts = await Promise.all(
                eightParticipants.map(async (participant) =>
                    (await participant.getByTestId('tournament-matches').textContent()).replaceAll(/\s+/g, ' ').trim(),
                ),
            );
            assert.ok(
                eightMatchTexts.every((text) => text === eightMatchTexts[0]),
                'All roles see the same eight-player tournament matches',
            );
            await Promise.all(
                eightParticipants.map(async (participant) => {
                    const section = tournamentSection(participant);
                    assert.equal(await section.locator('progress').getAttribute('aria-label'), 'Match');
                    assert.equal(await section.locator('[data-testid="tournament-matches"] > li').count(), 28);
                    await section
                        .getByTestId('tournament-match-28')
                        .filter({
                            hasText:
                                'Player ' + eightExpectedMatches[27][0] + ' vs Player ' + eightExpectedMatches[27][1],
                        })
                        .waitFor({ timeout: 15000 });
                    await section
                        .getByTestId('playlist-score-' + eightWinnerNumber)
                        .filter({ hasText: eightWinnerPoints + ' Points' })
                        .waitFor({ timeout: 15000 });
                    assert.ok(
                        !/champion/i.test(await section.textContent()),
                        'Cancelled eight-player tournament must not declare a champion',
                    );
                }),
            );
            console.log('Browser eight-player round-robin tournament passed');
            async function snapshotUntil(participant, predicate) {
                const deadlineAt = Date.now() + 15000;
                let snapshot;
                do {
                    snapshot = await snapshotFor(participant);
                    if (predicate(snapshot)) return snapshot;
                    await new Promise((resolve) => setTimeout(resolve, 250));
                } while (Date.now() < deadlineAt);
                assert.fail('Timed out waiting for resumable snapshot: ' + JSON.stringify(snapshot?.resumable ?? null));
            }
            async function resumablePlayerDetails() {
                const details = await Promise.all(
                    guests.map(async (participant) => {
                        const snapshot = await snapshotFor(participant);
                        const own = snapshot.players.find((player) => player.id === snapshot.own_id);
                        assert.ok(own, 'Resumable guest snapshot has no player number');
                        return { participant, number: own.number, snapshot };
                    }),
                );
                return details.sort((a, b) => a.number - b.number);
            }
            await shrinkRoster(2);
            assert.equal(guests.length, 2);
            const circuitStartedResponse = page.waitForResponse(
                (response) =>
                    response.request().method() === 'POST' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/resumable/circuit-relay'),
            );
            await page.getByRole('button', { name: 'Start resumable: Circuit Relay', exact: true }).click();
            const circuitStarted = await circuitStartedResponse;
            assert.ok(circuitStarted.ok(), 'Start resumable Circuit Relay returned ' + circuitStarted.status());
            const circuitStart = await circuitStarted.json();
            assert.equal(circuitStart.resumable.status, 'active');
            assert.equal(circuitStart.resumable.game, 'circuit-relay');
            assert.equal(circuitStart.resumable.deadline - circuitStart.server_now_ms, 900000);
            assert.equal(circuitStart.round.ends_at, circuitStart.resumable.deadline);
            assert.equal(circuitStart.round.starts_at, circuitStart.server_now_ms + 3000);
            const circuitId = circuitStart.resumable.id;
            assert.equal(circuitStart.round.id, circuitId);
            const circuitParticipants = [page, ...guests, display];
            for (const participant of circuitParticipants) {
                await participant
                    .getByTestId('resumable-status')
                    .filter({ hasText: 'Resumable session in progress' })
                    .waitFor({ timeout: 15000 });
                await participant.getByTestId('resumable-time-remaining').waitFor({ timeout: 15000 });
            }
            const circuitPlayers = await resumablePlayerDetails();
            assert.equal(await page.getByRole('button', { name: 'Stop resumable session', exact: true }).count(), 1);
            for (const { participant } of circuitPlayers.slice(1)) {
                assert.equal(
                    await participant.getByRole('button', { name: 'Stop resumable session', exact: true }).count(),
                    0,
                );
            }
            assert.equal(await display.getByRole('button', { name: 'Stop resumable session', exact: true }).count(), 0);
            const circuitCurrent = circuitPlayers[0];
            const circuitReady = await snapshotUntil(
                circuitCurrent.participant,
                (snapshot) => snapshot.round?.data?.can_act === true,
            );
            assert.equal(circuitReady.round.id, circuitId);
            assert.equal(circuitReady.resumable.id, circuitId);
            for (const { participant } of circuitPlayers.slice(1)) {
                const waiting = await snapshotUntil(
                    participant,
                    (snapshot) => snapshot.round?.data?.can_act === false && snapshot.round?.data?.sequence === 1,
                );
                assert.equal(waiting.round.id, circuitId);
                assert.equal(await participant.getByTestId('relay-signal-0').count(), 0);
            }
            assert.equal(await page.getByTestId('relay-signal-0').count(), 0);
            const circuitNext = circuitPlayers[1];
            const circuitChannel = await circuitNext.participant.evaluate(
                () => JSON.parse(sessionStorage.getItem('party.credentials')).channel,
            );
            await circuitNext.participant.context().setOffline(true);
            const offlineSnapshotStatus = await circuitNext.participant.evaluate(async (code) => {
                try {
                    const credential = JSON.parse(sessionStorage.getItem('party.credentials'));
                    const response = await fetch('/api/rooms/' + code, {
                        headers: { 'X-Party-Admission': credential.channel, Accept: 'application/json' },
                        credentials: 'same-origin',
                        cache: 'no-store',
                        signal: AbortSignal.timeout(5000),
                    });
                    return response.status;
                } catch {
                    return null;
                }
            }, roomCode);
            assert.equal(offlineSnapshotStatus, null, 'Offline guest must not fetch a snapshot');
            await circuitCurrent.participant
                .getByRole('status')
                .filter({ hasText: 'Your turn' })
                .waitFor({ timeout: 15000 });
            await circuitCurrent.participant.getByTestId('relay-signal-' + circuitReady.round.data.target).click();
            for (const participant of [page, circuitCurrent.participant, display]) {
                await snapshotUntil(participant, (snapshot) => snapshot.round?.data?.progress === 1);
            }
            await circuitNext.participant.context().setOffline(false);
            await circuitNext.participant.reload();
            await circuitNext.participant.getByRole('heading', { name: 'You are in!' }).waitFor({ timeout: 15000 });
            assert.equal(
                await circuitNext.participant.evaluate(
                    () => JSON.parse(sessionStorage.getItem('party.credentials')).channel,
                ),
                circuitChannel,
            );
            const circuitReturned = await snapshotUntil(
                circuitNext.participant,
                (snapshot) =>
                    snapshot.resumable?.id === circuitId &&
                    snapshot.round?.id === circuitId &&
                    snapshot.round?.data?.progress === 1 &&
                    snapshot.round?.data?.sequence === 2 &&
                    snapshot.round?.data?.turn === circuitNext.number,
            );
            assert.equal(circuitReturned.round.data.can_act, true);
            for (let step = 2; step <= 6; step++) {
                const acting = circuitPlayers[(step - 1) % circuitPlayers.length];
                const before = await snapshotUntil(
                    acting.participant,
                    (snapshot) => snapshot.round?.data?.sequence === step && snapshot.round?.data?.can_act === true,
                );
                await acting.participant
                    .getByRole('status')
                    .filter({ hasText: 'Your turn' })
                    .waitFor({ timeout: 15000 });
                await acting.participant.getByTestId('relay-signal-' + before.round.data.target).click();
                if (step < 6) {
                    for (const participant of circuitParticipants) {
                        await snapshotUntil(participant, (snapshot) => snapshot.round?.data?.progress === step);
                    }
                }
            }
            const circuitTerminal = [];
            for (const participant of circuitParticipants) {
                await participant
                    .getByTestId('resumable-status')
                    .filter({ hasText: 'Resumable session completed' })
                    .waitFor({ timeout: 15000 });
                await participant.getByTestId('round-scoreboard').waitFor({ timeout: 15000 });
                circuitTerminal.push(
                    await snapshotUntil(participant, (snapshot) => snapshot.resumable?.status === 'completed'),
                );
            }
            for (const snapshot of circuitTerminal) {
                assert.equal(snapshot.resumable.id, circuitId);
                assert.equal(snapshot.resumable.closed_at, snapshot.completed_round.ends_at);
                assert.equal(snapshot.round.ends_at, snapshot.resumable.closed_at);
                assert.equal(snapshot.round.next_refresh_at, null);
                assert.deepEqual(snapshot.completed_round, circuitTerminal[0].completed_round);
            }
            assert.equal(circuitTerminal[0].completed_round.outcome.progress, 6);
            assert.equal(circuitTerminal[0].completed_round.outcome.goal, 6);
            console.log('Browser resumable Circuit Relay passed');
            await expandRoster(4);
            assert.equal(guests.length, 4);
            const signalStartedResponse = page.waitForResponse(
                (response) =>
                    response.request().method() === 'POST' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/resumable/signal-sprint'),
            );
            await page.getByRole('button', { name: 'Start resumable: Signal Sprint', exact: true }).click();
            const signalStarted = await signalStartedResponse;
            assert.ok(signalStarted.ok(), 'Start resumable Signal Sprint returned ' + signalStarted.status());
            const signalStart = await signalStarted.json();
            assert.equal(signalStart.resumable.status, 'active');
            assert.equal(signalStart.resumable.game, 'signal-sprint');
            assert.equal(signalStart.resumable.deadline - signalStart.server_now_ms, 900000);
            assert.equal(signalStart.round.ends_at, signalStart.resumable.deadline);
            assert.equal(signalStart.round.starts_at, signalStart.server_now_ms + 3000);
            const signalId = signalStart.resumable.id;
            assert.equal(signalStart.round.id, signalId);
            const signalParticipants = [page, ...guests, display];
            for (const participant of signalParticipants) {
                await participant
                    .getByTestId('resumable-status')
                    .filter({ hasText: 'Resumable session in progress' })
                    .waitFor({ timeout: 15000 });
            }
            const signalPlayers = await resumablePlayerDetails();
            const signalTeamZeroFirst = signalPlayers[0];
            const signalTeamOneFirst = signalPlayers[1];
            const signalTeamZeroSecond = signalPlayers[2];
            const signalBothReady = await Promise.all([
                snapshotUntil(
                    signalTeamZeroFirst.participant,
                    (snapshot) => snapshot.round?.data?.own_team === 1 && snapshot.round?.data?.can_act === true,
                ),
                snapshotUntil(
                    signalTeamOneFirst.participant,
                    (snapshot) => snapshot.round?.data?.own_team === 2 && snapshot.round?.data?.can_act === true,
                ),
            ]);
            assert.equal(
                await signalTeamZeroSecond.participant.getByTestId('signal-answer-0').count(),
                0,
                'Second team player must wait for the independent team turn',
            );
            await signalTeamZeroFirst.participant
                .getByRole('status')
                .filter({ hasText: 'Your turn' })
                .waitFor({ timeout: 15000 });
            await signalTeamZeroFirst.participant
                .getByTestId('signal-answer-' + signalBothReady[0].round.data.teams[0].target)
                .click();
            for (const participant of signalParticipants) {
                const progressed = await snapshotUntil(
                    participant,
                    (snapshot) => snapshot.round?.data?.teams?.[0]?.progress === 1,
                );
                assert.equal(progressed.round.data.teams[1].progress, 0);
            }
            const signalTeamOneReady = await snapshotUntil(
                signalTeamOneFirst.participant,
                (snapshot) =>
                    snapshot.round?.data?.can_act === true && snapshot.round?.data?.teams?.[1]?.progress === 0,
            );
            await signalTeamOneFirst.participant
                .getByRole('status')
                .filter({ hasText: 'Your turn' })
                .waitFor({ timeout: 15000 });
            await signalTeamOneFirst.participant
                .getByTestId('signal-answer-' + signalTeamOneReady.round.data.teams[1].target)
                .click();
            for (const participant of signalParticipants) {
                const progressed = await snapshotUntil(
                    participant,
                    (snapshot) =>
                        snapshot.round?.data?.teams?.[0]?.progress === 1 &&
                        snapshot.round?.data?.teams?.[1]?.progress === 1,
                );
                assert.equal(progressed.resumable.id, signalId);
            }
            const hostChannel = await page.evaluate(
                () => JSON.parse(sessionStorage.getItem('party.credentials')).channel,
            );
            const signalCancelledResponse = page.waitForResponse(
                (response) =>
                    response.request().method() === 'DELETE' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/resumable/' + signalId),
            );
            await page.getByRole('button', { name: 'Stop resumable session', exact: true }).click();
            const signalCancelled = await signalCancelledResponse;
            assert.ok(signalCancelled.ok(), 'Stop resumable Signal Sprint returned ' + signalCancelled.status());
            const signalCancelledBody = await signalCancelled.json();
            assert.equal(signalCancelledBody.resumable.status, 'cancelled');
            assert.equal(signalCancelledBody.resumable.id, signalId);
            assert.equal(signalCancelledBody.resumable.closed_at, signalCancelledBody.server_now_ms);
            assert.equal(signalCancelledBody.round, null);
            assert.equal(signalCancelledBody.completed_round, null);
            for (const participant of signalParticipants) {
                await participant
                    .getByTestId('resumable-status')
                    .filter({ hasText: 'Resumable session cancelled' })
                    .waitFor({ timeout: 15000 });
                const cancelled = await snapshotUntil(
                    participant,
                    (snapshot) => snapshot.resumable?.status === 'cancelled',
                );
                assert.equal(cancelled.resumable.id, signalId);
                assert.equal(cancelled.round, null);
                assert.equal(cancelled.completed_round, null);
            }
            await signalTeamZeroFirst.participant.reload();
            await signalTeamZeroFirst.participant
                .getByRole('heading', { name: 'You are in!' })
                .waitFor({ timeout: 15000 });
            const signalReloaded = await snapshotUntil(
                signalTeamZeroFirst.participant,
                (snapshot) => snapshot.resumable?.id === signalId && snapshot.resumable?.status === 'cancelled',
            );
            assert.equal(signalReloaded.round, null);
            assert.equal(signalReloaded.completed_round, null);
            const staleCancel = await page.request.delete(base + '/api/rooms/' + roomCode + '/resumable/' + signalId, {
                headers: { 'X-Party-Admission': hostChannel, Accept: 'application/json' },
            });
            assert.equal(staleCancel.status(), 409);
            const signalReplacementResponse = page.waitForResponse(
                (response) =>
                    response.request().method() === 'POST' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/resumable/signal-sprint'),
            );
            await page.getByRole('button', { name: 'Start resumable: Signal Sprint', exact: true }).click();
            const signalReplacementStarted = await signalReplacementResponse;
            assert.ok(signalReplacementStarted.ok());
            const signalReplacement = await signalReplacementStarted.json();
            const signalReplacementId = signalReplacement.resumable.id;
            assert.notEqual(signalReplacementId, signalId);
            assert.equal(signalReplacement.resumable.status, 'active');
            const staleAfterReplacement = await page.request.delete(
                base + '/api/rooms/' + roomCode + '/resumable/' + signalId,
                { headers: { 'X-Party-Admission': hostChannel, Accept: 'application/json' } },
            );
            assert.equal(staleAfterReplacement.status(), 409);
            const replacementActive = await snapshotUntil(
                page,
                (snapshot) => snapshot.resumable?.id === signalReplacementId && snapshot.resumable?.status === 'active',
            );
            assert.equal(replacementActive.round.id, signalReplacementId);
            const signalReplacementCancelledResponse = page.waitForResponse(
                (response) =>
                    response.request().method() === 'DELETE' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/resumable/' + signalReplacementId),
            );
            await page.getByRole('button', { name: 'Stop resumable session', exact: true }).click();
            assert.ok((await signalReplacementCancelledResponse).ok());
            for (const participant of signalParticipants) {
                await participant
                    .getByTestId('resumable-status')
                    .filter({ hasText: 'Resumable session cancelled' })
                    .waitFor({ timeout: 15000 });
                const cancelled = await snapshotUntil(
                    participant,
                    (snapshot) =>
                        snapshot.resumable?.id === signalReplacementId && snapshot.resumable?.status === 'cancelled',
                );
                assert.equal(cancelled.round, null);
                assert.equal(cancelled.completed_round, null);
            }
            console.log('Browser resumable Signal Sprint passed');
        }
        await shrinkRoster(1);
        if (!process.argv[2]) {
            await page.getByTestId('playlist-selection-limit').filter({ hasText: 'of 8 games selected' }).waitFor();
            const choices = page.getByRole('checkbox');
            for (const choice of await choices.all()) {
                if (await choice.isChecked()) await choice.uncheck();
            }
            const fastTapChoice = page.getByRole('checkbox', { name: 'Fast Tap', exact: true });
            await page
                .getByRole('status')
                .filter({ hasText: 'Select at least one game to start a playlist.' })
                .waitFor();
            assert.equal(await page.getByRole('button', { name: 'Start 3-minute playlist' }).isDisabled(), true);
            await fastTapChoice.check();
            await page.getByRole('combobox', { name: 'Break between rounds' }).selectOption('10');
            assert.equal(await page.getByRole('button', { name: 'Start 1-minute playlist' }).isEnabled(), true);
            await fastTapChoice.uncheck();
            const quizChoice = page.getByRole('checkbox', { name: 'Brain Battle', exact: true });
            await quizChoice.check();
            assert.equal(await page.getByRole('button', { name: 'Start 1-minute playlist' }).isDisabled(), true);
            await page.getByRole('combobox', { name: 'Break between rounds' }).selectOption('5');
            assert.equal(await page.getByRole('button', { name: 'Start 1-minute playlist' }).isEnabled(), true);
            await quizChoice.uncheck();
            await fastTapChoice.check();
            const playlistStart = page.waitForResponse(
                (response) =>
                    response.request().method() === 'POST' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/playlist/1/5/fast-tap'),
            );
            await page.getByRole('button', { name: 'Start 1-minute playlist' }).click();
            const playlistResponse = await playlistStart;
            assert.ok(playlistResponse.ok());
            const initialPlaylist = (await playlistResponse.json()).playlist;
            assert.ok(initialPlaylist.games.length >= 2);
            assert.ok(initialPlaylist.games.every((game) => game === 'fast-tap'));
            const total = initialPlaylist.games.length;
            for (const participant of [page, guest, display]) {
                await participant
                    .getByTestId('playlist-progress')
                    .filter({ hasText: '1/' + total })
                    .waitFor();
            }
            await guest.reload();
            await guest
                .getByTestId('playlist-progress')
                .filter({ hasText: '1/' + total })
                .waitFor();
            for (const participant of [page, guest, display]) {
                await participant
                    .getByTestId('playlist-progress')
                    .filter({ hasText: '2/' + total })
                    .waitFor({ timeout: 45000 });
            }
            for (const participant of [page, guest, display]) {
                await participant
                    .getByRole('status')
                    .filter({ hasText: `Round 2/${total}: Fast Tap` })
                    .waitFor();
            }
            await page.screenshot({ path: output + '/party-director-host.png', fullPage: true });
            await guest.screenshot({ path: output + '/party-director-player.png', fullPage: true });
            const stoppedResponse = page.waitForResponse(
                (response) =>
                    response.request().method() === 'DELETE' &&
                    response.url().endsWith('/api/rooms/' + roomCode + '/playlist'),
            );
            await page.getByRole('button', { name: 'Stop playlist' }).click();
            const stopped = await stoppedResponse;
            assert.ok(stopped.ok());
            const completedCount = (await stopped.json()).playlist.completed;
            assert.ok(completedCount > 0);
            await guest.getByRole('heading', { name: 'Playlist stopped' }).waitFor();
            await page.getByRole('heading', { name: 'Playlist stopped' }).waitFor();
            await display.getByRole('heading', { name: 'Playlist stopped' }).waitFor();
            for (const participant of [page, guest, display]) {
                const history = participant.getByTestId('playlist-history');
                await history.locator('summary').click();
                await history.getByTestId('round-scoreboard').first().waitFor();
                assert.equal(await history.getByTestId('round-scoreboard').count(), completedCount);
            }
            await expandRoster(2);
            const fastTap = partyGames.find(({ manifest }) => manifest.id === 'fast-tap');
            assert.ok(fastTap);
            const { hostRound, guestRounds } = await startRound(fastTap.manifest);
            assert.equal(hostRound.scores.length, 2);
            assert.equal(guestRounds.length, 2);
            assert.equal(new Set(hostRound.scores.map((score) => score.id)).size, 2);
            await verifyPartyCartridgeRecovery({ page, guest, roomCode, hostRound, base });
        }
        await display.screenshot({ path: output + '/party-independent-display.png' });
        await display.getByRole('button', { name: 'Exit presentation' }).click();
        await display.waitForFunction(() => window.presentationWakeProbe.releases === 1);
        await display.evaluate(() => {
            Reflect.deleteProperty(document, 'visibilityState');
            Reflect.deleteProperty(document, 'hidden');
            Reflect.deleteProperty(navigator, 'wakeLock');
            Reflect.deleteProperty(window, 'presentationWakeProbe');
        });
        await display.getByRole('button', { name: 'Leave room' }).click();
        await display.getByRole('button', { name: 'Create a room' }).waitFor();
        await page.getByText('Display 1', { exact: true }).waitFor({ state: 'hidden' });
        await displayContext.close();
        await installPresentationFullscreenProbe(page, presentation);
        try {
            const pendingEnter = presentation.getByRole('button', { name: 'Present on big screen' });
            const pendingExit = presentation.getByRole('button', { name: 'Exit presentation' });
            await pendingEnter.click();
            await pendingExit.waitFor();
            await page.waitForFunction(() => window.presentationFullscreenProbe.requests === 1);
            await page.keyboard.press('Escape');
            await pendingEnter.waitFor();
            const firstClose = page.waitForResponse(
                (response) =>
                    response.url() === base + '/api/rooms/' + roomCode && response.request().method() === 'DELETE',
            );
            await page.getByRole('button', { name: 'Close room' }).click();
            const closedFirstRoom = await firstClose;
            assert.ok(closedFirstRoom.ok(), 'First room close failed');
            for (const player of guests) {
                await player.getByRole('alert').filter({ hasText: 'This room or your access has expired.' }).waitFor();
            }
            await page.getByRole('button', { name: 'Create a room' }).waitFor();
            await page.getByRole('heading', { name: 'Host lobby' }).waitFor({ state: 'detached' });
            await page.waitForFunction(() =>
                [...window.presentationFullscreenProbe.screens].every((screen) => !screen.isConnected),
            );
            assert.equal(
                await page.evaluate(() =>
                    [...window.presentationFullscreenProbe.screens].every((screen) => !screen.isConnected),
                ),
                true,
            );
            const secondCreation = page.waitForResponse(
                (response) => response.url() === base + '/api/rooms' && response.request().method() === 'POST',
            );
            await page.getByRole('button', { name: 'Create a room' }).click();
            const secondRoom = await secondCreation;
            assert.ok(secondRoom.ok(), 'Second room creation failed');
            const secondAdmission = await secondRoom.json();
            assert.notEqual(secondAdmission.room.channel, createdRoom.channel);
            createdRoom = { code: secondAdmission.code, channel: secondAdmission.room.channel };
            await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
            const secondPresentation = page.getByTestId('party-presentation');
            const secondEnter = secondPresentation.getByRole('button', { name: 'Present on big screen' });
            const secondExit = secondPresentation.getByRole('button', { name: 'Exit presentation' });
            await secondPresentation.evaluate((screen) => {
                window.presentationFullscreenProbe.instrument(screen);
            });
            await secondEnter.click();
            await secondExit.waitFor();
            assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.requests), 1);
            assert.equal(await secondPresentation.getAttribute('data-presenting'), 'true');
            await page.evaluate(() => window.presentationFullscreenProbe.resolve());
            await page.waitForFunction(
                () => window.presentationFullscreenProbe.exits === 1 && document.fullscreenElement === null,
            );
            assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.requests), 1);
            assert.equal(await secondPresentation.getAttribute('data-presenting'), 'true');
            await secondExit.click();
            await secondEnter.waitFor();
            assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.requests), 1);
            assert.equal(await page.evaluate(() => window.presentationFullscreenProbe.exits), 1);
            const secondClose = page.waitForResponse(
                (response) =>
                    response.url() === base + '/api/rooms/' + secondAdmission.code &&
                    response.request().method() === 'DELETE',
            );
            await page.getByRole('button', { name: 'Close room' }).click();
            const closedSecondRoom = await secondClose;
            assert.ok(closedSecondRoom.ok(), 'Second room close failed');
            await page.getByRole('button', { name: 'Create a room' }).waitFor();
            createdRoom = null;
        } finally {
            await restorePresentationFullscreenProbe(page).catch(() => {});
        }
        if (!process.argv[2]) console.log('Shared two-guest browser roster and revocation passed');
        console.log(
            'Host and guest admission cookie and WebSocket transport verified: ' +
                (secure ? 'HTTPS/WSS' : 'local HTTP/WS'),
        );
        await guestContext.close();
    }
    assert.deepEqual(errors, []);
    if (shouldVerifyWebGL2Rendering({ local, exercisedWebGL2 })) await verifyWebGL2Rendering(browser);
    console.log('Discovered browser journeys passed: ' + suite);
} catch (error) {
    if (page) await page.screenshot({ path: output + '/failure.png', fullPage: true }).catch(() => {});
    throw error;
} finally {
    if (createdRoom) {
        try {
            const response = await context.request.delete(base + '/api/rooms/' + createdRoom.code, {
                headers: { 'X-Party-Admission': createdRoom.channel, Accept: 'application/json' },
                timeout: 10000,
            });
            if (!response.ok() && response.status() !== 404) console.error('Test room cleanup failed');
        } catch {
            console.error('Test room cleanup failed');
        }
    }
    if (browser) await browser.close();
}
