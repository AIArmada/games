import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const engine = process.env.PROBE_ENGINE ?? 'bevy';
assert.ok(['bevy', 'three'].includes(engine));
const base = 'http://127.0.0.1:8010';
const output = process.env.PROBE_OUTPUT ?? 'benchmark-artifacts';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('requestfailed', (request) => errors.push(request.url() + ': ' + request.failure()?.errorText));
page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) {
        errors.push(response.status() + ' ' + response.url());
    }
});
try {
    const started = performance.now();
    await page.goto(base);
    await page.waitForFunction(
        () => document.querySelector('#status')?.textContent === '0 / 4',
        {},
        { timeout: 120000 },
    );
    const startupMs = performance.now() - started;
    await page.screenshot({ path: output + '/' + engine + '-initial.png', fullPage: true });
    await page.locator('#arena').click();
    const waitPosition = async (axis, value) => {
        await page.waitForFunction(
            ({ axis, value }) =>
                Math.abs(Number(document.querySelector('#status')?.getAttribute('data-' + axis)) - value) < 0.25,
            { axis, value },
            { timeout: 20000 },
        );
    };
    const move = async (key, axis, value) => {
        await page.keyboard.down(key);
        try {
            await waitPosition(axis, value);
        } finally {
            await page.keyboard.up(key);
        }
    };
    await move('ArrowLeft', 'x', -3);
    await move('ArrowUp', 'z', -3);
    await move('ArrowRight', 'x', 3);
    await move('ArrowDown', 'z', 3);
    await page.keyboard.down('ArrowLeft');
    try {
        await page.waitForFunction(
            () => document.querySelector('#status')?.textContent === '4 / 4',
            {},
            { timeout: 20000 },
        );
    } finally {
        await page.keyboard.up('ArrowLeft');
    }
    await page.screenshot({ path: output + '/' + engine + '-completed.png', fullPage: true });
    await page.keyboard.press('r');
    await page.waitForFunction(() => document.querySelector('#status')?.textContent === '0 / 4');
    const frames = await page.evaluate(
        () =>
            new Promise((resolve) => {
                const times = [];
                let previous = performance.now();
                function frame(now) {
                    times.push(now - previous);
                    previous = now;
                    if (times.length === 180) resolve(times);
                    else requestAnimationFrame(frame);
                }
                requestAnimationFrame(frame);
            }),
    );
    const ordered = [...frames].sort((a, b) => a - b);
    const urls = await page.evaluate(() => [
        ...new Set([location.href, ...performance.getEntriesByType('resource').map((entry) => entry.name)]),
    ]);
    const resources = [];
    for (const url of urls) {
        assert.equal(new URL(url).origin, base);
        const response = await fetch(url);
        assert.ok(response.ok, 'Unable to measure resource: ' + url);
        const contents = Buffer.from(await response.arrayBuffer());
        resources.push({ path: new URL(url).pathname, bytes: contents.length, gzipBytes: gzipSync(contents).length });
    }
    const metrics = {
        engine,
        browser: browser.version(),
        startupMs,
        resourceBytes: resources.reduce((total, resource) => total + resource.bytes, 0),
        estimatedGzipBytes: resources.reduce((total, resource) => total + resource.gzipBytes, 0),
        resources,
        animationFrameMedianMs: ordered[Math.floor(ordered.length / 2)],
        animationFrameP95Ms: ordered[Math.floor(ordered.length * 0.95)],
        environment: 'Chromium software GPU on CI; not physical-device performance; gzip estimates, local HTTP startup',
    };
    assert.deepEqual(errors, []);
    await writeFile(output + '/' + engine + '-browser.json', JSON.stringify(metrics, null, 2) + '\n');
    console.log(metrics);
} catch (error) {
    const state = await page
        .locator('#status')
        .evaluate((element) => ({
            text: element.textContent,
            x: element.getAttribute('data-x'),
            z: element.getAttribute('data-z'),
        }))
        .catch(() => null);
    console.error('Engine probe failure', state, errors);
    await page.screenshot({ path: output + '/' + engine + '-failure.png', fullPage: true }).catch(() => {});
    throw error;
} finally {
    await browser.close();
}
