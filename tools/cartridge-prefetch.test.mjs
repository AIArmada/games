import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement, Suspense } from 'react';
import { renderToString } from 'react-dom/server';
import { createCartridgeRegistry } from '../resources/js/features/games/cartridge-registry.ts';
import { loadWasm, warmWasmModule } from '../resources/js/features/games/loadWasm.ts';

const wasmBytes = readFileSync(new URL('../games/fast-tap/rules.wasm', import.meta.url));

await test('prefetch deduplicates concurrent and repeated calls and warms the wasm module once', async () => {
    let loads = 0;
    let wasmLoads = 0;
    const warmed = [];
    const registry = createCartridgeRegistry(
        {
            '../games/fast-tap/Game.tsx': async () => {
                loads++;
                return { default: () => null };
            },
        },
        {
            wasmModules: {
                '../games/fast-tap/wasm.ts': async () => {
                    wasmLoads++;
                    return { wasmUrl: 'http://example.test/prefetch-a.wasm' };
                },
            },
            warmWasm: async (url) => {
                warmed.push(url);
            },
        },
    );
    assert.ok(registry.find('fast-tap'));
    assert.equal(registry.find('missing'), undefined);
    await Promise.all([registry.prefetch('fast-tap'), registry.prefetch('fast-tap')]);
    await registry.prefetch('fast-tap');
    await registry.prefetch('missing');
    assert.equal(loads, 1);
    assert.equal(wasmLoads, 1);
    assert.deepEqual(warmed, ['http://example.test/prefetch-a.wasm']);
});

await test('prefetch starts the WASM loader and warm before the cartridge resolves', async () => {
    let wasmLoads = 0;
    let warms = 0;
    let resolveGame;
    const game = new Promise((resolve) => {
        resolveGame = resolve;
    });
    const registry = createCartridgeRegistry(
        { '../games/fast-tap/Game.tsx': () => game },
        {
            wasmModules: {
                '../games/fast-tap/wasm.ts': async () => {
                    wasmLoads++;
                    return { wasmUrl: 'http://example.test/parallel.wasm' };
                },
            },
            warmWasm: async () => {
                warms++;
            },
        },
    );
    const pending = registry.prefetch('fast-tap');
    assert.equal(wasmLoads, 1);
    await Promise.resolve();
    assert.equal(warms, 1);
    resolveGame({ default: () => null });
    await pending;
});

await test('lazy cartridge loading starts WASM in parallel and tolerates warm failure', async () => {
    let loads = 0;
    let wasmLoads = 0;
    let warms = 0;
    let resolveGame;
    const game = new Promise((resolve) => {
        resolveGame = resolve;
    });
    const registry = createCartridgeRegistry(
        {
            '../games/fast-tap/Game.tsx': () => {
                loads++;
                return game;
            },
        },
        {
            wasmModules: {
                '../games/fast-tap/wasm.ts': async () => {
                    wasmLoads++;
                    return { wasmUrl: 'http://example.test/lazy.wasm' };
                },
            },
            warmWasm: async () => {
                warms++;
                throw new Error('warm failed');
            },
        },
    );
    const Cartridge = registry.find('fast-tap');
    assert.ok(Cartridge);
    assert.equal(loads, 0);
    assert.equal(wasmLoads, 0);
    const element = createElement(Suspense, { fallback: 'loading' }, createElement(Cartridge));
    assert.match(renderToString(element), /loading/);
    assert.equal(loads, 1);
    assert.equal(wasmLoads, 1);
    await Promise.resolve();
    assert.equal(warms, 1);
    resolveGame({ default: () => 'ready' });
    await game;
    assert.match(renderToString(element), /ready/);
});

await test('prefetch swallows loader errors and retries on the next call', async () => {
    let loads = 0;
    const registry = createCartridgeRegistry({
        '../games/flaky/Game.tsx': async () => {
            loads++;
            if (loads === 1) throw new Error('chunk failed');
            return { default: () => null };
        },
    });
    await registry.prefetch('flaky');
    assert.equal(loads, 1);
    await registry.prefetch('flaky');
    assert.equal(loads, 2);
    await registry.prefetch('flaky');
    assert.equal(loads, 2);
});

await test('a failed wasm download is evicted so a later load retries', async (t) => {
    let fetches = 0;
    const previous = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async () => {
        fetches++;
        return fetches === 1
            ? new Response('missing', { status: 404 })
            : new Response(wasmBytes, { headers: { 'Content-Type': 'application/wasm' } });
    });
    t.after(() => {
        globalThis.fetch = previous;
    });
    await assert.rejects(warmWasmModule('http://example.test/prefetch-b.wasm'), /WASM download failed/);
    assert.equal(fetches, 1);
    const exported = await loadWasm('http://example.test/prefetch-b.wasm');
    assert.equal(typeof exported('duration_ms'), 'function');
    assert.equal(fetches, 2);
});

await test('failed WASM warm is retried by the registry and warming never instantiates', async (t) => {
    let fetches = 0;
    const instantiate = t.mock.method(WebAssembly, 'instantiate');
    const streaming = t.mock.method(WebAssembly, 'instantiateStreaming');
    t.mock.method(globalThis, 'fetch', async () => {
        fetches++;
        return fetches === 1
            ? new Response('missing', { status: 404 })
            : new Response(wasmBytes, { headers: { 'Content-Type': 'application/wasm' } });
    });
    const url = 'http://example.test/prefetch-c.wasm';
    const registry = createCartridgeRegistry(
        {},
        {
            wasmModules: { '../games/fast-tap/wasm.ts': async () => ({ wasmUrl: url }) },
            warmWasm: warmWasmModule,
        },
    );
    await registry.prefetch('fast-tap');
    await registry.prefetch('fast-tap');
    await registry.prefetch('fast-tap');
    assert.equal(fetches, 2);
    assert.equal(instantiate.mock.callCount(), 0);
    assert.equal(streaming.mock.callCount(), 0);
    await Promise.all([loadWasm(url), loadWasm(url)]);
    assert.equal(fetches, 2);
    assert.equal(instantiate.mock.callCount(), 2);
});
