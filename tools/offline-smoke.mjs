import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const { chromium } = await import(
    process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright'
);
const origin = process.env.APP_URL ?? 'http://127.0.0.1:8000';
const browser = await chromium.launch();
const context = await browser.newContext({ locale: 'en-US' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
try {
    const response = await page.goto(origin + '/offline/index.html');
    assert.ok(response?.ok());
    await page.getByText('Ready offline', { exact: true }).waitFor({ timeout: 120_000 });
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
    assert.ok(cached.urls.some((url) => url.endsWith('.wasm')));
    assert.ok(cached.urls.every((url) => new URL(url).pathname.startsWith('/offline/')));
    await context.setOffline(true);
    await page.reload();
    await page.getByText('Ready offline', { exact: true }).waitFor();
    await page.getByTestId('offline-game-fast-tap').click();
    await page.getByRole('button', { name: 'Two players on this device' }).click();
    await page.getByRole('button', { name: 'Start duel', exact: true }).click();
    await page.keyboard.press('KeyA');
    await page.keyboard.press('KeyL');
    await page.waitForTimeout(50);
    await page.getByRole('button', { name: 'Player 1', exact: true }).click();
    assert.equal(await page.getByTestId('local-score-0').textContent(), '2');
    assert.equal(await page.getByTestId('local-score-1').textContent(), '1');
    await page.getByRole('status').filter({ hasText: 'Player 1 wins!' }).waitFor({ timeout: 15_000 });
    await mkdir('browser-artifacts', { recursive: true });
    await page.screenshot({ path: resolve('browser-artifacts/offline-duel.png') });
    await page.getByRole('button', { name: /All games/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.getByTestId('appbar-game-menu').count(), 0);
    await page.getByTestId('offline-game-sudoku').click();
    const menu = page.getByTestId('appbar-game-menu');
    await menu.waitFor();
    await menu.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Settings', exact: true }).click();
    const level = page.getByRole('dialog').getByRole('combobox', { name: /Puzzle level/ });
    await level.waitFor();
    assert.equal(await level.inputValue(), '0');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: /All games/ }).click();
    await menu.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log(
        'Offline library cold reload, local gameplay and mobile game-menu cleanup passed with networking disabled',
    );
} finally {
    await browser.close();
}
