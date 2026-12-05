import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';

export function releaseOrigin(raw, local = false) {
    const url = new URL(raw);
    assert.ok(!url.username && !url.password && url.pathname === '/' && !url.search && !url.hash);
    assert.ok(
        url.protocol === 'https:' ||
            (local && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)),
        'Release verification requires HTTPS; HTTP is permitted only for explicit loopback CI',
    );
    return url.origin;
}

export function verifyPageHeaders(headers, local = false) {
    assert.equal(headers.get('x-frame-options'), 'DENY');
    assert.equal(headers.get('referrer-policy'), 'no-referrer');
    const policy = new Map(
        (headers.get('content-security-policy') ?? '')
            .split(';')
            .map((directive) => directive.trim().split(/\s+/))
            .filter(([name]) => name)
            .map(([name, ...sources]) => [name, sources]),
    );
    assert.deepEqual(policy.get('default-src'), ["'none'"]);
    assert.deepEqual(policy.get('script-src'), ["'self'", "'wasm-unsafe-eval'"]);
    assert.deepEqual(policy.get('frame-ancestors'), ["'none'"]);
    assert.deepEqual(policy.get('object-src'), ["'none'"]);
    assert.deepEqual(policy.get('base-uri'), ["'none'"]);
    assert.deepEqual(policy.get('form-action'), ["'self'"]);
    const connections = policy.get('connect-src') ?? [];
    assert.ok(connections.includes("'self'"));
    assert.ok(connections.some((source) => source.startsWith(local ? 'ws://' : 'wss://')));
    assert.ok(
        connections.every(
            (source) => source === "'self'" || source.startsWith('wss://') || (local && source.startsWith('ws://')),
        ),
        'Release CSP must not permit insecure or wildcard connection sources',
    );
}

function digest(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

export function verifyAsset(file, contentType, expected, received) {
    if (file.endsWith('.wasm')) assert.match(contentType, /^application\/wasm(?:;|$)/i);
    if (file.endsWith('.js')) assert.match(contentType, /^(?:text|application)\/(?:java|ecma)script(?:;|$)/i);
    if (file.endsWith('.css')) assert.match(contentType, /^text\/css(?:;|$)/i);
    if (file.endsWith('.svg')) assert.match(contentType, /^image\/svg\+xml(?:;|$)/i);
    assert.equal(digest(received), digest(expected), 'Deployed asset differs from locked build: ' + file);
}

export async function verifyRelease(origin, local) {
    const report = { origin, local, routes: [], assets: [] };
    async function get(path, status = 200, accept = 'text/html') {
        const response = await fetch(origin + path, {
            headers: { Accept: accept },
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
        });
        assert.equal(response.status, status, path);
        report.routes.push({ path, status });
        return response;
    }
    const health = await get('/up');
    await health.arrayBuffer();
    const home = await get('/');
    verifyPageHeaders(home.headers, local);
    await home.arrayBuffer();
    const party = await get('/party');
    verifyPageHeaders(party.headers, local);
    await party.arrayBuffer();
    const games = cartridges().map(({ manifest }) => manifest);
    const catalog = await get('/api/games', 200, 'application/json');
    const remote = await catalog.json();
    const sort = (items) => [...items].sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(sort(remote), sort(games), 'Deployed catalog differs from the locked build');
    for (const game of games) {
        const solo = game.modes.includes('solo');
        const response = await get('/play/' + game.id, solo ? 200 : 404);
        if (solo) verifyPageHeaders(response.headers, local);
        await response.arrayBuffer();
    }
    const denied = await get('/api/rooms/ZZZZ', 404, 'application/json');
    assert.match(denied.headers.get('cache-control') ?? '', /(?:^|,\s*)no-store(?:,|$)/);
    await denied.arrayBuffer();

    const directory = 'public/build';
    const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
    const files = new Set();
    for (const entry of Object.values(manifest)) {
        for (const file of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]) {
            assert.match(file, /^assets\/[A-Za-z0-9_./-]+$/);
            assert.ok(!file.split('/').includes('..'));
            files.add(file);
        }
    }
    assert.ok(
        [...files].some((file) => file.endsWith('.wasm')),
        'No emitted WASM assets',
    );
    for (const file of [...files].sort((a, b) => a.localeCompare(b))) {
        const response = await fetch(origin + '/build/' + file, {
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
        });
        assert.equal(response.status, 200, file);
        const received = Buffer.from(await response.arrayBuffer());
        verifyAsset(file, response.headers.get('content-type') ?? '', readFileSync(join(directory, file)), received);
        report.assets.push({
            file,
            bytes: received.length,
            sha256: digest(received),
            cacheControl: response.headers.get('cache-control'),
        });
    }
    return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const local = process.argv[3] === '--local';
    if (!process.argv[2] || process.argv.length !== (local ? 4 : 3)) {
        throw new Error('Usage: node tools/release-preflight.mjs <https-origin> [--local]');
    }
    const origin = releaseOrigin(process.argv[2], local);
    const report = await verifyRelease(origin, local);
    mkdirSync('browser-artifacts', { recursive: true });
    writeFileSync('browser-artifacts/release-preflight.json', JSON.stringify(report, null, 2) + '\n');
    console.log(
        'Read-only release preflight passed: ' + report.routes.length + ' routes, ' + report.assets.length + ' assets',
    );
}
