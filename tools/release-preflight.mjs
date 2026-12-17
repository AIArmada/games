import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';
import { hasBrowser, usesWasm } from './mode-contract.mjs';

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

function gameplaySocketSource(origin) {
    const url = new URL(origin);
    assert.ok(['http:', 'https:'].includes(url.protocol));
    const secure = url.protocol === 'https:';
    return (secure ? 'wss://' : 'ws://') + url.hostname + ':' + (url.port || (secure ? '443' : '80'));
}

export function verifyPageHeaders(headers, origin, local = false) {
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
    assert.ok(
        connections.length >= 2 && connections.length <= 3,
        'Expected gameplay and optional distinct Reverb origin',
    );
    assert.equal(new Set(connections).size, connections.length, 'Duplicate CSP connection source');
    assert.ok(connections.includes("'self'"));
    assert.ok(connections.includes(gameplaySocketSource(origin)), 'Missing exact same-origin gameplay socket source');
    for (const source of connections.filter((value) => value !== "'self'")) {
        assert.match(source, /^(?:wss|ws):\/\/(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\]):[0-9]+$/);
        const socket = new URL(source);
        assert.ok(socket.protocol === 'wss:' || (local && socket.protocol === 'ws:'));
        assert.ok(!socket.username && !socket.password && socket.pathname === '/' && !socket.search && !socket.hash);
        assert.notEqual(socket.port, '0', 'WebSocket port must be nonzero');
    }
    return [...connections].sort((a, b) => a.localeCompare(b));
}

export function verifyRealtimeEndpoint(headers, endpoint, origin) {
    assert.ok(endpoint && typeof endpoint === 'object', 'Missing runtime Reverb endpoint');
    assert.deepEqual(Object.keys(endpoint).sort(), ['host', 'key', 'port', 'scheme']);
    assert.match(endpoint.key, /^[A-Za-z0-9_-]{1,128}$/);
    assert.ok(['http', 'https'].includes(endpoint.scheme));
    assert.ok(Number.isInteger(endpoint.port) && endpoint.port > 0 && endpoint.port <= 65535);
    const scheme = endpoint.scheme === 'https' ? 'wss' : 'ws';
    const source = scheme + '://' + endpoint.host + ':' + endpoint.port;
    const connect = (headers.get('content-security-policy') ?? '')
        .split(';')
        .map((part) => part.trim().split(/\s+/))
        .find(([name]) => name === 'connect-src');
    assert.deepEqual(
        new Set(connect?.slice(1)),
        new Set(["'self'", gameplaySocketSource(origin), source]),
        'Runtime endpoint differs from CSP',
    );
}

export function verifyInertiaHeaders(headers, inertia) {
    const vary = (headers.get('vary') ?? '')
        .toLowerCase()
        .split(',')
        .map((field) => field.trim());
    assert.ok(vary.includes('x-inertia'), 'HTML and Inertia responses must vary on X-Inertia');
    const contentType = headers.get('content-type') ?? '';
    if (inertia) {
        assert.equal(headers.get('x-inertia'), 'true');
        assert.match(contentType, /^application\/json(?:;|$)/i);
    } else {
        assert.equal(headers.get('x-inertia'), null);
        assert.match(contentType, /^text\/html(?:;|$)/i);
    }
}

export function initialInertiaPage(html) {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
    const pages = scripts.filter(
        ([, attributes]) =>
            /\sdata-page\s*=\s*["']app["']/i.test(attributes) &&
            /\stype\s*=\s*["']application\/json["']/i.test(attributes),
    );
    assert.equal(pages.length, 1, 'Expected one native Inertia v3 initial page');
    const page = JSON.parse(pages[0][2]);
    assert.ok(typeof page.version === 'string' && page.version.length > 0, 'Missing release asset version');
    return page;
}

export function verifyInertiaPage(page, path, component, props) {
    assert.equal(page.component, component, 'Unexpected Inertia component: ' + path);
    assert.equal(page.url, path, 'Unexpected Inertia URL: ' + path);
    for (const [key, value] of Object.entries(props)) {
        assert.deepEqual(page.props[key], value, 'Unexpected Inertia property: ' + path + ' / ' + key);
    }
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

export function verifyBuiltWasm(games, manifest, readSource, readAsset) {
    for (const game of games) {
        const source = 'games/' + game.id + '/rules.wasm';
        const entries = Object.entries(manifest).filter(([key, entry]) => key === source || entry.src === source);
        if (!usesWasm(game)) {
            assert.equal(entries.length, 0, 'Unexpected emitted WASM entry: ' + source);
            continue;
        }
        assert.equal(entries.length, 1, 'Expected one emitted WASM entry: ' + source);
        const file = entries[0][1].file;
        assert.match(file, /^assets\/[A-Za-z0-9_./-]+\.wasm$/);
        assert.ok(!file.split('/').includes('..'));
        assert.equal(digest(readAsset(file)), digest(readSource(source)), 'Stale emitted WASM: ' + source);
    }
}

export function verifyFixtureIsolation(games, manifest, integration = false) {
    for (const [id, modes, files] of [
        ['verification-party-fixture', ['party'], ['Party.tsx']],
        ['verification-typescript-fixture', ['solo', 'local-turns'], ['Game.tsx', 'Local.tsx']],
    ]) {
        const game = games.find((entry) => entry.id === id);
        const prefix = 'games/' + id + '/';
        const entries = Object.keys(manifest).filter((key) => key.startsWith(prefix));
        if (integration) {
            assert.deepEqual(Object.keys(game?.modes ?? {}), modes, 'Missing integration fixture: ' + id);
            for (const file of files) assert.ok(entries.includes(prefix + file));
        } else {
            assert.equal(game, undefined, 'Temporary verification game cannot enter a release');
            assert.equal(entries.length, 0, 'Temporary verification game assets cannot enter a release');
        }
    }
}

export function releaseAssetFiles(manifest) {
    const files = new Set();
    for (const entry of Object.values(manifest)) {
        for (const file of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]) {
            assert.match(file, /^assets\/[A-Za-z0-9_./-]+$/);
            assert.ok(!file.split('/').includes('..'));
            files.add(file);
        }
    }
    return files;
}

export function expectedRoomDenial(local, integration, withoutRooms) {
    assert.ok(!integration || local, 'Fixture verification is restricted to local CI');
    assert.ok(!withoutRooms || (local && !integration), 'Service-free verification requires a clean local build');
    return withoutRooms ? 503 : 404;
}

export async function verifyRelease(origin, local, integration = false, withoutRooms = false) {
    const roomDenial = expectedRoomDenial(local, integration, withoutRooms);
    origin = releaseOrigin(origin, local);
    const games = cartridges().map(({ manifest }) => manifest);
    const directory = 'public/build';
    const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
    verifyFixtureIsolation(games, manifest, integration);
    verifyBuiltWasm(
        games,
        manifest,
        (source) => readFileSync(source),
        (file) => readFileSync(join(directory, file)),
    );
    const report = { origin, local, integration, withoutRooms, routes: [], inertia: [], assets: [] };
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
    let version;
    let connectionSources;
    function verifyConnections(headers) {
        const sources = verifyPageHeaders(headers, origin, local);
        connectionSources ??= sources;
        assert.deepEqual(sources, connectionSources, 'Inconsistent CSP connection sources across release pages');
    }
    async function verifyPage(path, component, props) {
        const html = await get(path);
        verifyConnections(html.headers);
        assert.equal(html.headers.get('cache-control'), 'private, no-store');
        verifyInertiaHeaders(html.headers, false);
        const initial = initialInertiaPage(await html.text());
        verifyInertiaPage(initial, path, component, props);
        assert.equal(initial.props.authenticated, false);
        assert.equal(Object.hasOwn(initial.props, 'account'), false);
        if (component === 'Party/Index') verifyRealtimeEndpoint(html.headers, initial.props.realtime, origin);
        version ??= initial.version;
        assert.equal(initial.version, version, 'Inconsistent initial asset version: ' + path);
        const response = await fetch(origin + path, {
            headers: {
                Accept: 'text/html, application/xhtml+xml',
                'X-Inertia': 'true',
                'X-Inertia-Version': version,
                'X-Requested-With': 'XMLHttpRequest',
            },
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
        });
        assert.equal(response.status, 200, path);
        verifyInertiaHeaders(response.headers, true);
        verifyConnections(response.headers);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        const page = await response.json();
        verifyInertiaPage(page, path, component, props);
        assert.equal(page.props.authenticated, false);
        assert.equal(Object.hasOwn(page.props, 'account'), false);
        if (component === 'Party/Index') {
            verifyRealtimeEndpoint(response.headers, page.props.realtime, origin);
            assert.deepEqual(page.props.realtime, initial.props.realtime);
        }
        assert.equal(page.version, version, 'Inconsistent navigation asset version: ' + path);
        report.inertia.push({ path, component, status: response.status });
    }

    const health = await get('/up');
    await health.arrayBuffer();
    const sortedGames = [...games].sort((a, b) => a.id.localeCompare(b.id));
    await verifyPage('/', 'Games/Index', { games: sortedGames });
    await verifyPage('/login', 'Auth/Login', {});
    const outdated = await fetch(origin + '/', {
        headers: {
            Accept: 'text/html, application/xhtml+xml',
            'X-Inertia': 'true',
            'X-Inertia-Version': version + '-outdated',
            'X-Requested-With': 'XMLHttpRequest',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
    });
    assert.equal(outdated.status, 409, 'Stale Inertia asset version must force a full reload');
    const location = outdated.headers.get('x-inertia-location');
    assert.ok(location, 'Missing stale-version reload location');
    assert.equal(new URL(location, origin).href, origin + '/');
    await outdated.arrayBuffer();
    report.inertia.push({ path: '/', status: 409, staleVersion: true });
    await verifyPage('/party', 'Party/Index', { games: sortedGames.filter((game) => game.modes.party) });
    const catalog = await get('/api/games', 200, 'application/json');
    const remote = await catalog.json();
    const sort = (items) => [...items].sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(sort(remote), sort(games), 'Deployed catalog differs from the locked build');
    for (const game of games) {
        const solo = hasBrowser(game);
        const path = '/play/' + game.id;
        if (solo) {
            await verifyPage(path, 'Games/Play', { game });
        } else {
            const response = await get(path, 404);
            await response.arrayBuffer();
        }
    }
    const denied = await get('/api/rooms/ZZZZ', roomDenial, 'application/json');
    assert.match(denied.headers.get('cache-control') ?? '', /(?:^|,\s*)no-store(?:,|$)/);
    await denied.arrayBuffer();

    const files = releaseAssetFiles(manifest);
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
    const withoutRooms = local && process.argv[4] === '--without-rooms';
    if (!process.argv[2] || process.argv.length !== (integration || withoutRooms ? 5 : local ? 4 : 3)) {
        throw new Error(
            'Usage: node tools/release-preflight.mjs <https-origin> [--local [--integration-fixture|--without-rooms]]',
        );
    }
    const origin = releaseOrigin(process.argv[2], local);
    const report = await verifyRelease(origin, local, integration, withoutRooms);
    mkdirSync('browser-artifacts', { recursive: true });
    const output = integration ? 'integration-preflight.json' : 'release-preflight.json';
    writeFileSync(join('browser-artifacts', output), JSON.stringify(report, null, 2) + '\n');
    console.log(
        'Read-only release preflight passed: ' +
            report.routes.length +
            ' routes, ' +
            report.inertia.length +
            ' Inertia responses, ' +
            report.assets.length +
            ' assets',
    );
}
