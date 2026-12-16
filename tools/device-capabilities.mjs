import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function verifyDeviceCapabilities(chromium, browser, base) {
    const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
    const entry = (id, component) => {
        const file = manifest['games/' + id + '/' + component + '.tsx']?.file;
        assert.ok(file);
        return '/build/' + file;
    };
    const wasmEntry = (id) => {
        const source = 'games/' + id + '/rules.wasm';
        const key = Object.keys(manifest).find(
            (candidate) => candidate === source || manifest[candidate].src === source,
        );
        return key ? '/build/' + manifest[key].file : undefined;
    };

    function assertBlocked(requests, id, local = false) {
        assert.ok(!requests.includes(entry(id, 'Game')), 'Unsupported game downloaded its entrypoint');
        if (local) {
            assert.ok(!requests.includes(entry(id, 'Local')), 'Unsupported game downloaded its local entrypoint');
        }
        const wasm = wasmEntry(id);
        if (wasm) assert.ok(!requests.includes(wasm), 'Unsupported game downloaded its WASM');
        const wasmModule = manifest['games/' + id + '/wasm.ts']?.file;
        if (wasmModule) {
            assert.ok(!requests.includes('/build/' + wasmModule), 'Unsupported game downloaded its WASM loader');
        }
    }

    async function verifyBlocked(context, id, message, localLabel = undefined) {
        const page = await context.newPage();
        const requests = [];
        page.on('request', (request) => requests.push(new URL(request.url()).pathname));
        await page.goto(base + '/play/' + id);
        await page.getByRole('alert').filter({ hasText: message }).waitFor();
        await page.waitForLoadState('networkidle');
        assertBlocked(requests, id);
        await page.goto(base + '/');
        const link = page.locator('a[href="/play/' + id + '"]');
        await link.focus();
        await link.hover();
        await page.waitForLoadState('networkidle');
        assertBlocked(requests, id);
        await link.click();
        await page.getByRole('alert').filter({ hasText: message }).waitFor();
        if (localLabel) {
            const button = page.getByRole('button', { name: localLabel, exact: true });
            await button.focus();
            await button.hover();
            await button.click();
            await page.getByRole('alert').filter({ hasText: message }).waitFor();
        }
        await page.waitForLoadState('networkidle');
        assertBlocked(requests, id, Boolean(localLabel));
        return page;
    }

    const withoutGraphics = await chromium.launch({ args: ['--disable-webgl'] });
    try {
        const context = await withoutGraphics.newContext({ locale: 'en-US' });
        const page = await verifyBlocked(context, 'skyline-sprint', 'This 3D game requires WebGL 2', 'Split-screen');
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
        const page = await verifyBlocked(
            withoutWasm,
            'fast-tap',
            'Permainan ini memerlukan WebAssembly',
            'Dua pemain pada peranti ini',
        );
        assert.equal(await page.evaluate(() => typeof WebAssembly), 'undefined');
    } finally {
        await withoutWasm.close();
    }
    console.log('Unsupported solo device capabilities rejected before cartridge download');
}
