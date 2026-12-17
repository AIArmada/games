import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';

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

    async function verifyBlocked(context, id, message, localLabel) {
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

    async function verifyGlassCatalog(page) {
        const output = process.env.BROWSER_ARTIFACTS ?? 'browser-artifacts';
        await mkdir(output, { recursive: true });
        await page.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
        await page.evaluate(() => {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        });
        await page.keyboard.press('Tab');
        assert.equal(
            await page.evaluate(() => document.activeElement?.getAttribute('href')),
            '#main-content',
            'Keyboard skip link must receive focus on the catalog',
        );
        await page.keyboard.press('Enter');
        assert.equal(
            await page.getByRole('main').evaluate((element) => document.activeElement === element),
            true,
            'Activating the skip link must focus main content',
        );
        await page.getByRole('main').evaluate((element) => element.blur());
        for (const width of [360, 641, 768, 1024, 1280]) {
            await page.setViewportSize({ width, height: width === 360 ? 800 : 900 });
            await page.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
            const metrics = await page.evaluate(() => {
                const rect = (element) => {
                    if (!element) return null;
                    const box = element.getBoundingClientRect();
                    return {
                        x: box.x,
                        y: box.y,
                        width: box.width,
                        height: box.height,
                        right: box.right,
                        bottom: box.bottom,
                    };
                };
                const finitePath = (value) => {
                    if (!value) return false;
                    const numbers = value.match(/-?\d+(?:\.\d+)?/g);
                    return Boolean(numbers?.length) && numbers.every((entry) => Number.isFinite(Number(entry)));
                };
                const svg = document.querySelector('[data-testid="glass-hero-art"]');
                const hero = document.querySelector('.glass-hero');
                const header = document.querySelector('header');
                const card = document.querySelector('.glass-card');
                const shell = document.querySelector('.glass-shell');
                const backdrop = svg ? [...svg.querySelectorAll('path[data-glass-backdrop]')] : [];
                const displaced = svg ? [...svg.querySelectorAll('path[data-glass-displaced]')] : [];
                const displacedFor = (channel) =>
                    displaced
                        .find((entry) => entry.dataset.glassRibbon === '3' && entry.dataset.glassChannel === channel)
                        ?.getAttribute('d');
                const cardStyle = card ? getComputedStyle(card) : null;
                const headerStyle = header ? getComputedStyle(header) : null;
                const cardAlpha = cardStyle?.backgroundColor.match(/[\d.]+(?=\s*\/\s*[\d.]+|\))/g);
                const offlineLink = document.querySelector('a[href="/offline/index.html"]');
                const headingElement = hero?.querySelector('h1');
                return {
                    scrollWidth: document.documentElement.scrollWidth,
                    heading: headingElement?.textContent?.trim() ?? '',
                    headingRect: rect(headingElement),
                    headingScrollWidth: headingElement?.scrollWidth ?? 0,
                    headingClientWidth: headingElement?.clientWidth ?? 0,
                    textRect: rect(hero?.firstElementChild),
                    svgRect: rect(svg),
                    headerRect: rect(header),
                    headerChildren: header
                        ? [...header.children].map((child) => {
                              const box = child.getBoundingClientRect();
                              return { top: box.top, bottom: box.bottom };
                          })
                        : [],
                    headerClass: header?.className ?? '',
                    shellClass: shell?.className ?? '',
                    svgCanvasCount: svg ? svg.querySelectorAll('canvas').length : -1,
                    metadata: svg?.querySelector('metadata')?.textContent ?? '',
                    backdropCount: backdrop.length,
                    displacedNonEmpty: displaced.filter((entry) => entry.getAttribute('d')).length,
                    backdropFinite: finitePath(backdrop[3]?.getAttribute('d')),
                    displacedFinite: finitePath(displacedFor('g')),
                    backdropPath: backdrop[3]?.getAttribute('d') ?? '',
                    displacedPath: displacedFor('g') ?? '',
                    redPath: displacedFor('r') ?? '',
                    cardBackdropFilter: cardStyle?.backdropFilter ?? '',
                    cardBackgroundAlpha: cardStyle ? Number(cardAlpha?.at(-1) ?? 1) : 0,
                    headerBackdropFilter: headerStyle?.backdropFilter ?? '',
                    offlineHref: offlineLink?.getAttribute('href') ?? '',
                    offlineClass: offlineLink?.className ?? '',
                    hasSignIn: Boolean(document.querySelector('a[href="/login"]')),
                };
            });
            assert.ok(
                metrics.scrollWidth <= width + 1,
                'Catalog must not scroll horizontally at ' + width + 'px: ' + metrics.scrollWidth,
            );
            assert.equal(metrics.heading, 'Good times. For everyone.');
            assert.ok(metrics.shellClass.includes('glass-shell'), 'Catalog shell must use glass-shell');
            assert.ok(metrics.headerClass.includes('glass-surface'), 'Catalog header must use glass-surface');
            assert.ok(
                metrics.headerRect && metrics.headerRect.width <= width && metrics.headerRect.x >= 0,
                'App header must fit ' + width + 'px',
            );
            if (width === 360) {
                assert.ok(
                    metrics.headerRect.height <= 160,
                    'Guest portal header must fit two compact rows at 360px in English: ' + metrics.headerRect.height,
                );
                if (metrics.headerChildren.length === 4) {
                    assert.ok(
                        metrics.headerChildren[2].top >= metrics.headerChildren[0].bottom - 1,
                        'Guest header second row must start below the brand row at 360px',
                    );
                }
            }
            assert.ok(
                metrics.svgRect && metrics.svgRect.width >= 240,
                'Optical hero artwork must render at ' + width + 'px',
            );
            assert.ok(
                metrics.headingScrollWidth <= metrics.headingClientWidth + 1,
                'Hero heading must not overflow its column at ' +
                    width +
                    'px: ' +
                    metrics.headingScrollWidth +
                    ' > ' +
                    metrics.headingClientWidth,
            );
            assert.equal(
                metrics.svgRect.x < metrics.textRect.right &&
                    metrics.textRect.x < metrics.svgRect.right &&
                    metrics.svgRect.y < metrics.textRect.bottom &&
                    metrics.textRect.y < metrics.svgRect.bottom,
                false,
                'Hero artwork must not overlap hero text at ' + width + 'px',
            );
            if (width >= 900) {
                assert.ok(
                    metrics.svgRect.x >= metrics.textRect.right - 1 && metrics.svgRect.y < metrics.headingRect.bottom,
                    'Hero artwork must sit beside the hero text at ' + width + 'px',
                );
            } else {
                assert.ok(
                    metrics.svgRect.y >= metrics.textRect.bottom - 1,
                    'Hero artwork must stack below the hero text at ' + width + 'px',
                );
            }
            assert.equal(metrics.svgCanvasCount, 0, 'Decorative hero artwork must not use canvas');
            assert.ok(
                metrics.backdropCount >= 7 && metrics.backdropCount <= 10,
                'Backdrop ribbon count out of range: ' + metrics.backdropCount,
            );
            assert.ok(metrics.displacedNonEmpty >= 16, 'Displaced lens paths missing: ' + metrics.displacedNonEmpty);
            assert.equal(metrics.backdropFinite, true, 'Backdrop path data must be finite');
            assert.equal(metrics.displacedFinite, true, 'Displaced path data must be finite');
            assert.notEqual(
                metrics.displacedPath,
                metrics.backdropPath,
                'Displaced lens path must differ from the backdrop path',
            );
            assert.notEqual(
                metrics.redPath,
                metrics.displacedPath,
                'Per-channel displacement must differ between channels',
            );
            assert.ok(
                metrics.metadata.includes('MasterKPG/rust-glass'),
                'SVG metadata must retain upstream provenance',
            );
            assert.ok(
                metrics.metadata.includes('92ca11a5902f4804cac4dda4d287b0f44c18914d'),
                'SVG metadata must retain the exact upstream source',
            );
            assert.ok(
                metrics.metadata.includes('Copyright (c) 2026 Mohammad Amara'),
                'SVG metadata must retain the full MIT copyright',
            );
            assert.ok(
                metrics.metadata.includes('Permission is hereby granted'),
                'SVG metadata must retain the full MIT permission notice',
            );
            assert.equal(metrics.cardBackdropFilter, 'none', 'Catalog cards must not receive backdrop blur');
            assert.ok(metrics.cardBackgroundAlpha >= 0.9, 'Catalog cards must keep an opaque readable baseline');
            assert.ok(
                metrics.headerBackdropFilter.includes('blur'),
                'Bounded glass header must use backdrop blur when supported',
            );
            assert.equal(metrics.offlineHref, '/offline/index.html');
            assert.ok(metrics.offlineClass.includes('glass-action'), 'Offline library link must use glass-action');
            assert.equal(metrics.hasSignIn, true, 'Catalog sign-in link must remain present');
            await page.screenshot({ path: output + '/glass-catalog-' + width + '.png', fullPage: true });
        }
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
        const media = await page.evaluate(() => {
            const styleOf = (selector) => {
                const element = document.querySelector(selector);
                return element ? getComputedStyle(element) : null;
            };
            return {
                heroArtDisplay: styleOf('.glass-hero-art')?.display ?? '',
                heroColumns: styleOf('.glass-hero')?.gridTemplateColumns ?? '',
                cardBackdropFilter: styleOf('.glass-card')?.backdropFilter ?? '',
                headerBackdropFilter: styleOf('header')?.backdropFilter ?? '',
                cardTransitionDuration: styleOf('.glass-card')?.transitionDuration ?? '',
            };
        });
        assert.equal(media.heroArtDisplay, 'none', 'Decorative hero art must be hidden under forced colors');
        assert.equal(
            media.heroColumns.split(' ').filter(Boolean).length,
            1,
            'Hero must restore a single column when the artwork is hidden: ' + media.heroColumns,
        );
        assert.equal(media.cardBackdropFilter, 'none');
        assert.equal(media.headerBackdropFilter, 'none', 'Glass blur must be removed under forced colors');
        assert.equal(media.cardTransitionDuration, '0s', 'Reduced motion must remove glass transitions');
        await page.emulateMedia({ reducedMotion: null, forcedColors: null });
        assert.notEqual(
            await page.evaluate(() => getComputedStyle(document.querySelector('.glass-hero-art')).display),
            'none',
            'Hero artwork must return after media emulation is restored',
        );
        const localizedContext = await browser.newContext({ locale: 'ms-MY', viewport: { width: 360, height: 800 } });
        try {
            const localized = await localizedContext.newPage();
            await localized.goto(base + '/');
            await localized.getByRole('heading', { name: 'Keceriaan untuk semua.' }).waitFor();
            const localizedState = await localized.evaluate(() => ({
                scrollWidth: document.documentElement.scrollWidth,
                innerWidth,
            }));
            assert.ok(
                localizedState.scrollWidth <= localizedState.innerWidth + 1,
                'Malay catalog must not scroll horizontally at 360px: ' + localizedState.scrollWidth,
            );
            const headerBox = await localized.locator('header').boundingBox();
            assert.ok(
                headerBox && headerBox.height <= 160,
                'Guest portal header must fit two compact rows at 360px in Malay: ' + headerBox?.height,
            );
            await localized.screenshot({ path: output + '/glass-catalog-360-ms.png', fullPage: true });
        } finally {
            await localizedContext.close();
        }
    }

    const withoutGraphics = await chromium.launch({ args: ['--disable-webgl'] });
    try {
        const context = await withoutGraphics.newContext({ locale: 'en-US' });
        const page = await verifyBlocked(context, 'skyline-sprint', 'This 3D game requires WebGL 2', 'Split-screen');
        assert.equal(await page.evaluate(() => document.createElement('canvas').getContext('webgl2') === null), true);
        await page.getByRole('link', { name: /All games/ }).click();
        await verifyGlassCatalog(page);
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
