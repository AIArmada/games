import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const output = process.env.PROBE_OUTPUT ?? 'benchmark-artifacts';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
try {
    const started = performance.now();
    await page.goto('http://127.0.0.1:8010');
    await page.waitForFunction(
        () => document.querySelector('#status')?.textContent === '0 / 4',
        {},
        { timeout: 120000 },
    );
    const startupMs = performance.now() - started;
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
    await page.screenshot({ path: output + '/bevy-completed.png', fullPage: true });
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
    const metrics = {
        startupMs,
        animationFrameMedianMs: ordered[Math.floor(ordered.length / 2)],
        animationFrameP95Ms: ordered[Math.floor(ordered.length * 0.95)],
        environment: 'Chromium software GPU on CI; not physical-device performance',
    };
    assert.deepEqual(errors, []);
    await writeFile(output + '/bevy-browser.json', JSON.stringify(metrics, null, 2) + '\n');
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
    await page.screenshot({ path: output + '/bevy-failure.png', fullPage: true }).catch(() => {});
    throw error;
} finally {
    await browser.close();
}
