import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { cartridges } from './cartridges.mjs';
import { hasBrowser, usesWasm } from './mode-contract.mjs';

const { chromium } = await import(
    process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright'
);
const origin = process.env.APP_URL ?? 'http://127.0.0.1:8000';
const selected = cartridges(process.argv[2]).filter(({ manifest }) => hasBrowser(manifest));
assert.ok(selected.length, 'No offline browser cartridge selected');
const output = 'browser-artifacts';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ locale: 'en-US' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
try {
    const response = await page.goto(origin + '/offline/index.html');
    assert.ok(response?.ok());
    await page.getByText('Library ready', { exact: true }).waitFor({ timeout: 120_000 });
    async function verifyOfflineGlassShell(targetPage, width) {
        await targetPage.setViewportSize({ width, height: width === 360 ? 800 : 900 });
        const shell = targetPage.locator('.glass-shell').first();
        await shell.waitFor();
        const state = await shell.evaluate((element) => ({
            className: element.className,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth,
        }));
        assert.ok(state.className.includes('glass-shell'), 'Offline shell must use glass-shell');
        assert.ok(
            state.scrollWidth <= state.innerWidth + 1,
            'Offline shell must not scroll horizontally at ' + width + 'px',
        );
        const headerBox = await targetPage.locator('header').boundingBox();
        assert.ok(
            headerBox && headerBox.x >= 0 && headerBox.x + headerBox.width <= width + 1,
            'Offline header must fit ' + width + 'px',
        );
    }
    await verifyOfflineGlassShell(page, 1280);
    await verifyOfflineGlassShell(page, 360);
    await page.setViewportSize({ width: 1280, height: 900 });
    const language = page.getByRole('combobox', { name: 'Language' });
    assert.deepEqual(
        await language
            .locator('option')
            .evaluateAll((options) => options.map((option) => [option.value, option.textContent, option.lang])),
        [
            ['en', 'English', 'en'],
            ['ms', 'Bahasa Melayu', 'ms'],
        ],
    );
    await language.selectOption('ms');
    await page.getByText('Pustaka sedia', { exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ms');
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
    await page.getByText('Library ready', { exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    const cached = await page.evaluate(async () => {
        const names = (await caches.keys()).filter((name) => name.startsWith('playroom-offline-'));
        const urls = await Promise.all(
            names.map(async (name) => (await (await caches.open(name)).keys()).map((request) => request.url)),
        );
        return {
            names,
            urls: urls.flat(),
            privateRegistration: Boolean(await navigator.serviceWorker.getRegistration('/party')),
            controlled: Boolean(navigator.serviceWorker.controller),
        };
    });
    assert.equal(cached.names.length, 1);
    assert.equal(cached.privateRegistration, false);
    assert.equal(cached.controlled, true);
    assert.ok(!cached.urls.some((url) => url.endsWith('.wasm')));
    for (const { manifest } of selected) {
        const play = page.getByTestId('offline-game-' + manifest.id);
        assert.equal(await play.count(), 0);
        await page.getByTestId('offline-manage-' + manifest.id).click();
        await play.waitFor();
    }
    if (selected.some(({ manifest }) => usesWasm(manifest))) {
        assert.ok(
            await page.evaluate(
                async (name) =>
                    (await (await caches.open(name)).keys()).some((request) => request.url.endsWith('.wasm')),
                cached.names[0],
            ),
        );
    }
    assert.ok(cached.urls.every((url) => new URL(url).pathname.startsWith('/offline/')));
    await context.setOffline(true);
    await page.reload();
    await page.getByText('Library ready', { exact: true }).waitFor();
    assert.ok(
        (await page.locator('.glass-shell').first().getAttribute('class'))?.includes('glass-shell'),
        'Offline shell class must survive the offline reload',
    );
    for (const { directory, manifest } of selected) {
        const game = page.getByTestId('offline-game-' + manifest.id);
        await game.waitFor();
        const journey = resolve(directory, 'offline.test.mjs');
        if (!existsSync(journey)) continue;
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(await page.getByTestId('appbar-game-menu').count(), 0);
        await game.click();
        const { default: verify } = await import(pathToFileURL(journey).href);
        await verify({ page, output });
        await page.getByRole('button', { name: /All games/ }).click();
        await page.getByTestId('appbar-game-menu').waitFor({ state: 'detached' });
        console.log('Offline cartridge journey passed: ' + manifest.id);
    }
    for (const { manifest } of selected) {
        await page.getByTestId('offline-manage-' + manifest.id).click();
        await page.getByTestId('offline-game-' + manifest.id).waitFor({ state: 'detached' });
    }
    const remaining = await page.evaluate(
        async (name) => (await (await caches.open(name)).keys()).map((request) => request.url),
        cached.names[0],
    );
    assert.deepEqual(remaining.sort(), cached.urls.sort());
    assert.deepEqual(errors, []);

    async function offlineCacheInventory(targetPage) {
        return targetPage.evaluate(async () => {
            const names = (await caches.keys()).filter((name) => name.startsWith('playroom-offline-')).sort();
            const urls = [];
            for (const name of names) {
                const cache = await caches.open(name);
                urls.push(...(await cache.keys()).map((request) => new URL(request.url).pathname));
            }
            return { names, urls: urls.sort() };
        });
    }

    async function verifyUnsupportedOfflineInstall({ id, locale, ready, reason, fullPack, webgl, wasm, contrast }) {
        const scenarioBrowser = webgl ? await chromium.launch({ args: ['--disable-webgl'] }) : browser;
        const scenarioContext = await scenarioBrowser.newContext({ locale });
        try {
            if (wasm) {
                await scenarioContext.addInitScript(() => {
                    Object.defineProperty(window, 'WebAssembly', { value: undefined, configurable: true });
                });
            }
            const scenarioPage = await scenarioContext.newPage();
            const requests = [];
            const track = (request) => requests.push(new URL(request.url()).pathname);
            scenarioContext.on('request', track);
            scenarioPage.on('request', track);
            const scenarioErrors = [];
            scenarioPage.on('pageerror', (error) => scenarioErrors.push(error.message));
            await scenarioPage.goto(origin + '/offline/index.html');
            await scenarioPage.getByTestId('offline-status').filter({ hasText: ready }).waitFor({ timeout: 120_000 });
            const baseline = await offlineCacheInventory(scenarioPage);
            assert.equal(baseline.names.length, 1);
            requests.length = 0;
            const manage = scenarioPage.getByTestId('offline-manage-' + id);
            const card = scenarioPage.locator('article', { has: manage });
            await manage.waitFor();
            assert.equal(await manage.isDisabled(), true, 'Unsupported offline pack must not be downloadable: ' + id);
            await card.getByText(reason, { exact: true }).waitFor();
            await card.getByText(fullPack, { exact: true }).waitFor();
            await manage.click({ force: true });
            await scenarioPage.waitForLoadState('networkidle');
            assert.deepEqual(await offlineCacheInventory(scenarioPage), baseline);
            assert.deepEqual(
                requests.filter((pathname) => pathname.startsWith('/offline/assets/') || pathname.endsWith('.wasm')),
                [],
            );
            if (contrast) {
                const contrastManage = scenarioPage.getByTestId('offline-manage-' + contrast);
                assert.equal(await contrastManage.isDisabled(), false);
                await contrastManage.click();
                const contrastPlay = scenarioPage.getByTestId('offline-game-' + contrast);
                await contrastPlay.waitFor();
                await contrastPlay.click();
                await scenarioPage.getByRole('button', { name: 'Start challenge', exact: true }).click();
                await scenarioPage.getByRole('button', { name: 'TAP!', exact: true }).waitFor();
                await scenarioPage.getByRole('button', { name: /All games/ }).click();
                await scenarioPage.getByTestId('offline-manage-' + contrast).click();
                await contrastPlay.waitFor({ state: 'detached' });
                assert.deepEqual(await offlineCacheInventory(scenarioPage), baseline);
            }
            assert.deepEqual(scenarioErrors, []);
            console.log('Unsupported offline installation rejected: ' + id);
        } finally {
            await scenarioContext.close();
            if (webgl) await scenarioBrowser.close();
        }
    }

    await verifyUnsupportedOfflineInstall({
        id: 'skyline-sprint',
        locale: 'en-US',
        ready: 'Library ready',
        reason: 'This 3D game requires WebGL 2, which is unavailable in this browser.',
        fullPack: 'This download contains every browser mode for this game. Supported modes remain available online.',
        webgl: true,
        contrast: 'fast-tap',
    });
    async function verifyInstalledPackCapability({ id, ready, reason, playDisabled }) {
        const scenarioContext = await browser.newContext({ locale: 'en-US' });
        try {
            await scenarioContext.addInitScript(() => {
                if (sessionStorage.getItem('verification.no-webgl') !== 'yes') return;
                const getContext = Reflect.get(HTMLCanvasElement.prototype, 'getContext');
                HTMLCanvasElement.prototype.getContext = function (type, ...args) {
                    return type === 'webgl2' ? null : Reflect.apply(getContext, this, [type, ...args]);
                };
            });
            const scenarioPage = await scenarioContext.newPage();
            const scenarioErrors = [];
            scenarioPage.on('pageerror', (error) => scenarioErrors.push(error.message));
            await scenarioPage.goto(origin + '/offline/index.html');
            await scenarioPage.getByTestId('offline-status').filter({ hasText: ready }).waitFor({ timeout: 120_000 });
            const baseline = await offlineCacheInventory(scenarioPage);
            const manage = scenarioPage.getByTestId('offline-manage-' + id);
            const card = scenarioPage.locator('article', { has: manage });
            await manage.click();
            const play = scenarioPage.getByTestId('offline-game-' + id);
            await play.waitFor();
            assert.ok((await offlineCacheInventory(scenarioPage)).urls.length > baseline.urls.length);
            await scenarioPage.evaluate(() => sessionStorage.setItem('verification.no-webgl', 'yes'));
            await scenarioPage.reload();
            await scenarioPage.getByTestId('offline-status').filter({ hasText: ready }).waitFor({ timeout: 120_000 });
            await play.waitFor();
            assert.equal(await play.isDisabled(), playDisabled);
            assert.equal(await manage.isDisabled(), false, 'Installed pack must stay removable: ' + id);
            await card.getByText(reason, { exact: true }).waitFor();
            if (!playDisabled) {
                await play.click();
                await scenarioPage.getByRole('button', { name: '+2', exact: true }).click();
                await scenarioPage.getByText('2', { exact: true }).waitFor();
                await scenarioPage.getByRole('button', { name: /All games/ }).click();
                await play.waitFor();
            }
            await manage.click();
            await play.waitFor({ state: 'detached' });
            assert.deepEqual(await offlineCacheInventory(scenarioPage), baseline);
            assert.deepEqual(scenarioErrors, []);
            console.log('Installed offline pack capability state verified: ' + id);
        } finally {
            await scenarioContext.close();
        }
    }

    if ((await page.getByTestId('offline-manage-verification-typescript-fixture').count()) > 0) {
        await verifyUnsupportedOfflineInstall({
            id: 'verification-typescript-fixture',
            locale: 'en-US',
            ready: 'Library ready',
            reason: 'This 3D game requires WebGL 2, which is unavailable in this browser.',
            fullPack:
                'This download contains every browser mode for this game. Supported modes remain available online.',
            webgl: true,
        });
    }

    await verifyInstalledPackCapability({
        id: 'skyline-sprint',
        ready: 'Library ready',
        reason: 'This 3D game requires WebGL 2, which is unavailable in this browser.',
        playDisabled: true,
    });
    if ((await page.getByTestId('offline-manage-verification-typescript-fixture').count()) > 0) {
        await verifyInstalledPackCapability({
            id: 'verification-typescript-fixture',
            ready: 'Library ready',
            reason: 'This 3D game requires WebGL 2, which is unavailable in this browser.',
            playDisabled: false,
        });
    }

    await verifyUnsupportedOfflineInstall({
        id: 'fast-tap',
        locale: 'ms-MY',
        ready: 'Pustaka sedia',
        reason: 'Permainan ini memerlukan WebAssembly, yang tidak tersedia dalam pelayar ini.',
        fullPack:
            'Muat turun ini mengandungi setiap mod pelayar untuk permainan ini. Mod yang disokong kekal tersedia dalam talian.',
        wasm: true,
    });
    console.log('Offline library cold reload and selected cartridge checks passed with networking disabled');
} finally {
    await browser.close();
}
