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
    console.log('Offline library cold reload and selected cartridge checks passed with networking disabled');
} finally {
    await browser.close();
}
