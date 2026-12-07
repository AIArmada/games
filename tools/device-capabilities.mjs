import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function verifyDeviceCapabilities(chromium, browser, base) {
    const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
    const entry = (id) => {
        const file = manifest['games/' + id + '/Game.tsx']?.file;
        assert.ok(file);
        return '/build/' + file;
    };

    async function verifyBlocked(context, id, message) {
        const page = await context.newPage();
        const requests = [];
        page.on('request', (request) => requests.push(new URL(request.url()).pathname));
        await page.goto(base + '/play/' + id);
        await page.getByRole('alert').filter({ hasText: message }).waitFor();
        assert.ok(!requests.includes(entry(id)), 'Unsupported game downloaded its entrypoint');
        return page;
    }

    const withoutGraphics = await chromium.launch({ args: ['--disable-webgl'] });
    try {
        const context = await withoutGraphics.newContext({ locale: 'en-US' });
        const page = await verifyBlocked(context, 'skyline-sprint', 'This 3D game requires WebGL 2');
        assert.equal(await page.evaluate(() => document.createElement('canvas').getContext('webgl2') === null), true);
        await page.getByRole('link', { name: /All games/ }).click();
        await page.locator('a[href="/play/fast-tap"]').click();
        await page.getByRole('button', { name: 'Start challenge' }).waitFor();
    } finally {
        await withoutGraphics.close();
    }

    const withoutWasm = await browser.newContext({ locale: 'ms-MY' });
    try {
        await withoutWasm.addInitScript(() => {
            Object.defineProperty(window, 'WebAssembly', { value: undefined, configurable: true });
        });
        const page = await verifyBlocked(withoutWasm, 'fast-tap', 'Permainan ini memerlukan WebAssembly');
        assert.equal(await page.evaluate(() => typeof WebAssembly), 'undefined');
    } finally {
        await withoutWasm.close();
    }
    console.log('Unsupported solo device capabilities rejected before cartridge download');
}
