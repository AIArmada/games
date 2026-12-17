import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';
import { verifySkipToContent } from './keyboard-accessibility.mjs';

const id = process.argv[2];
if (!id) throw new Error('Usage: node tools/trial-smoke.mjs <slug>');
const [{ directory, manifest }] = cartridges(id);
if (!manifest.modes.solo) throw new Error('Portable trials require solo mode');
const { default: verify } = await import(pathToFileURL(resolve(directory, 'trial.test.mjs')).href);
const output = 'trial-artifacts';
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const url = pathToFileURL(resolve(output, id + '.html')).href;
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
    await page.getByRole('heading', { name: manifest.translations.en.title, exact: true }).waitFor();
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
    await page.getByRole('heading', { name: manifest.translations.ms.title, exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ms');
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
    await page.getByRole('heading', { name: manifest.translations.en.title, exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    await verifySkipToContent(page);
    await verify({ page, output });
    const notices = await page.locator('#third-party-notices pre').textContent();
    assert.ok(notices);
    const packages = ['react', 'react-dom', 'scheduler', 'tailwindcss', '@ui-sdk/core', '@ui-sdk/react'];
    for (const name of packages) {
        assert.ok(notices.includes(name + '@'), 'Missing notice for ' + name);
    }
    assert.ok(notices.includes('Permission is hereby granted'));
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log(
        'Portable ' +
            manifest.translations.en.title +
            ' played and finished with Chromium offline, no external requests',
    );
} catch (error) {
    await page.screenshot({ path: output + '/' + id + '-failure.png', fullPage: true }).catch(() => {});
    console.error('Portable viewport:', await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
    throw error;
} finally {
    await browser.close();
}
