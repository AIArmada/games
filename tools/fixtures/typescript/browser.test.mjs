import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
    const graphics = await browser.newContext({ locale: 'en-US', hasTouch: true });
    try {
        await graphics.addInitScript(() => {
            const getContext = Reflect.get(HTMLCanvasElement.prototype, 'getContext');
            HTMLCanvasElement.prototype.getContext = function (type, ...args) {
                return type === 'webgl2' ? null : Reflect.apply(getContext, this, [type, ...args]);
            };
        });
        const blocked = await graphics.newPage();
        const requests = [];
        blocked.on('request', (request) => requests.push(new URL(request.url()).pathname));
        const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
        const localEntry = manifest['games/verification-typescript-fixture/Local.tsx']?.file;
        assert.ok(localEntry);
        await blocked.goto(base + '/play/verification-typescript-fixture');
        assert.equal(
            await blocked.evaluate(() => document.createElement('canvas').getContext('webgl2') === null),
            true,
        );
        await blocked.getByRole('button', { name: '+2', exact: true }).click();
        await blocked.getByText('2', { exact: true }).waitFor();
        const passAndPlay = blocked.getByRole('button', { name: 'Pass and play', exact: true });
        await passAndPlay.focus();
        await passAndPlay.hover();
        await passAndPlay.click();
        await blocked.getByRole('alert').filter({ hasText: 'This 3D game requires WebGL 2' }).waitFor();
        await blocked.waitForLoadState('networkidle');
        assert.ok(!requests.includes('/build/' + localEntry), 'Unsupported fixture downloaded its local entrypoint');
        assert.deepEqual(
            requests.filter((pathname) => pathname.endsWith('.wasm')),
            [],
        );
        await blocked.getByRole('button', { name: 'Solo', exact: true }).click();
        await blocked.getByRole('button', { name: '+2', exact: true }).click();
        await blocked.getByRole('button', { name: '+3', exact: true }).click();
        await blocked.getByText('Exact!', { exact: true }).waitFor();
        assert.ok(!requests.includes('/build/' + localEntry), 'Unsupported fixture downloaded its local entrypoint');
    } finally {
        await graphics.close();
    }
    await win({ page });
}
