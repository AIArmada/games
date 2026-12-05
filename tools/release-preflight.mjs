import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';

export function releaseOrigin(raw, local = false) {
    const url = new URL(raw);
    assert.ok(!url.username && !url.password && url.pathname === '/' && !url.search && !url.hash);
    if (local) {
        assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Local verification requires loopback');
    }
    assert.ok(
        url.protocol === 'https:' || (local && url.protocol === 'http:'),
        'Release verification requires HTTPS; HTTP is permitted only for explicit loopback CI',
    );
    return url.origin;
}

export function verifyPageHeaders(headers, local = false) {
    assert.equal(headers.get('x-frame-options'), 'DENY');
    assert.equal(headers.get('referrer-policy'), 'no-referrer');
    const policy = new Map();
    for (const directive of (headers.get('content-security-policy') ?? '').split(';')) {
        const [name, ...sources] = directive.trim().split(/\s+/);
        if (!name) continue;
        assert.ok(!policy.has(name), 'Duplicate CSP directive: ' + name);
        policy.set(name, sources);
    }
    const required = new Map([
        ['default-src', ["'none'"]],
        ['script-src', ["'self'", "'wasm-unsafe-eval'"]],
        ['style-src', ["'self'", "'unsafe-inline'"]],
        ['img-src', ["'self'", 'data:', 'blob:']],
        ['font-src', ["'self'"]],
        ['frame-ancestors', ["'none'"]],
        ['object-src', ["'none'"]],
        ['base-uri', ["'none'"]],
        ['form-action', ["'self'"]],
    ]);
    for (const [name, sources] of required) {
        assert.deepEqual(new Set(policy.get(name)), new Set(sources), 'Unexpected CSP sources: ' + name);
        assert.equal(policy.get(name)?.length, sources.length, 'Duplicate or missing CSP sources: ' + name);
    }
    for (const [name, sources] of policy) {
        if (required.has(name) || name === 'connect-src') continue;
        assert.ok(
            ['upgrade-insecure-requests', 'block-all-mixed-content'].includes(name) && sources.length === 0,
            'Unexpected CSP directive: ' + name,
        );
    }
    const connections = policy.get('connect-src') ?? [];
    assert.equal(connections.length, 2, 'Expected exactly one public Reverb origin and self');
    assert.ok(connections.includes("'self'"));
    const source = connections.find((value) => value !== "'self'");
    assert.match(source, /^(?:wss|ws):\/\/(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\]):[0-9]+$/);
    const socket = new URL(source);
    assert.ok(socket.protocol === 'wss:' || (local && socket.protocol === 'ws:'));
    assert.ok(!socket.username && !socket.password && socket.pathname === '/' && !socket.search && !socket.hash);
    assert.notEqual(socket.port, '0', 'Reverb port must be nonzero');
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

export function verifyFixtureIsolation(games, manifest, integration = false) {
    const fixture = 'verification-party-fixture';
    const game = games.find((entry) => entry.id === fixture);
    const entries = Object.keys(manifest).filter((key) => key.startsWith('games/' + fixture + '/'));
    if (integration) {
        assert.deepEqual(game?.modes, ['party'], 'Integration build must contain the party-only fixture');
        assert.ok(entries.includes('games/' + fixture + '/Party.tsx'));
    } else {
        assert.equal(game, undefined, 'Temporary verification game cannot enter a release');
        assert.equal(entries.length, 0, 'Temporary verification game assets cannot enter a release');
    }
}

export async function verifyRelease(origin, local, integration = false) {
    assert.ok(!integration || local, 'Fixture verification is restricted to local CI');
    origin = releaseOrigin(origin, local);
    const games = cartridges().map(({ manifest }) => manifest);
    const directory = 'public/build';
    const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
    verifyFixtureIsolation(games, manifest, integration);
    const report = { origin, local, integration, routes: [], assets: [] };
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
    const integration = local && process.argv[4] === '--integration-fixture';
    if (!process.argv[2] || process.argv.length !== (integration ? 5 : local ? 4 : 3)) {
        throw new Error('Usage: node tools/release-preflight.mjs <https-origin> [--local [--integration-fixture]]');
    }
    const origin = releaseOrigin(process.argv[2], local);
    const report = await verifyRelease(origin, local, integration);
    mkdirSync('browser-artifacts', { recursive: true });
    const output = integration ? 'integration-preflight.json' : 'release-preflight.json';
    writeFileSync(join('browser-artifacts', output), JSON.stringify(report, null, 2) + '\n');
    console.log(
        'Read-only release preflight passed: ' + report.routes.length + ' routes, ' + report.assets.length + ' assets',
    );
}
