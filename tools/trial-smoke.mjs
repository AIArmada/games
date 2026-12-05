import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const url = pathToFileURL(resolve('trial-artifacts/skyline-sprint.html')).href;
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, offline: true });
const page = await context.newPage();
const errors = [];
const external = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('request', (request) => {
    if (
        !request.url().startsWith('file:') &&
        !request.url().startsWith('data:') &&
        !request.url().startsWith('blob:')
    ) {
        external.push(request.url());
    }
});
try {
    await page.goto(url);
    await page.getByRole('heading', { name: 'Skyline Sprint', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Start race' }).click();
    await page.waitForFunction(
        () => Number(document.querySelector('[data-testid="race-canvas"]')?.dataset.distance) > 50,
    );
    await page.getByTestId('race-gates').filter({ hasText: '1/6' }).waitFor();
    await page.keyboard.down('Space');
    try {
        await page.waitForFunction(
            () => Number(document.querySelector('[data-testid="race-canvas"]')?.dataset.speed) > 35,
        );
    } finally {
        await page.keyboard.up('Space');
    }
    await page.screenshot({ path: 'trial-artifacts/skyline-sprint-offline.png', fullPage: true });
    await page.getByText('Race results', { exact: true }).waitFor({ timeout: 90000 });
    assert.equal(await page.getByTestId('race-distance').textContent(), '620/620 m');
    await page.getByLabel('Language').selectOption('ms');
    await page.getByText('Keputusan perlumbaan', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Lumba lagi' }).click();
    await page.getByRole('button', { name: 'Jeda', exact: true }).click();
    await page.getByText('Perlumbaan dijeda', { exact: true }).waitFor();
    const notices = await page.locator('#third-party-notices pre').textContent();
    assert.ok(notices);
    for (const name of ['react', 'react-dom', 'scheduler', 'three', 'tailwindcss']) {
        assert.ok(notices.includes(name + '@'), 'Missing notice for ' + name);
    }
    assert.ok(notices.includes('Permission is hereby granted'));
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log('Portable Skyline Sprint played and finished with Chromium offline, no external requests');
} finally {
    await browser.close();
}
