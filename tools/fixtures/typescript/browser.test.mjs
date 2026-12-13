import assert from 'node:assert/strict';
import win from './offline.test.mjs';

export const playable = (page) => page.getByRole('button', { name: '+3', exact: true });

export default async function verify({ browser, base, page }) {
    const context = await browser.newContext({ locale: 'en-US', hasTouch: true });
    try {
        await context.addInitScript(() => {
            Object.defineProperty(window, 'WebAssembly', { value: undefined });
        });
        const touch = await context.newPage();
        const wasm = [];
        touch.on('request', (request) => {
            if (new URL(request.url()).pathname.endsWith('.wasm')) wasm.push(request.url());
        });
        await touch.goto(base + '/play/verification-typescript-fixture');
        assert.equal(await touch.evaluate(() => typeof WebAssembly), 'undefined');
        await touch.getByRole('button', { name: '+3' }).tap();
        await touch.getByRole('button', { name: '+3' }).tap();
        await touch.getByText('Too high', { exact: true }).waitFor();
        await touch.getByRole('button', { name: 'Play again' }).tap();
        await touch.getByText('0', { exact: true }).waitFor();
        assert.deepEqual(wasm, []);
    } finally {
        await context.close();
    }
    await win({ page });
}
