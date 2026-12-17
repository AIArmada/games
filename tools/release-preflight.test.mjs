import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    expectedRoomDenial,
    initialInertiaPage,
    releaseOrigin,
    verifyAsset,
    verifyBuiltWasm,
    verifyFixtureIsolation,
    verifyInertiaHeaders,
    verifyInertiaPage,
    verifyPageHeaders,
    verifyRealtimeEndpoint,
} from './release-preflight.mjs';

await test('requires an HTTPS origin outside explicit loopback verification', () => {
    assert.equal(releaseOrigin('https://games.example/'), 'https://games.example');
    assert.equal(releaseOrigin('http://127.0.0.1:8000', true), 'http://127.0.0.1:8000');
    assert.throws(() => releaseOrigin('http://games.example', true));
    assert.throws(() => releaseOrigin('https://games.example', true), /requires loopback/);
    assert.equal(releaseOrigin('https://localhost:8443', true), 'https://localhost:8443');
    assert.throws(() => releaseOrigin('http://127.0.0.1:8000'));
    assert.throws(() => releaseOrigin('https://user:secret@games.example'));
    assert.throws(() => releaseOrigin('https://games.example/path'));
});

await test('rejects insecure CSP and mismatched deployed asset content or MIME', () => {
    const policy =
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; connect-src 'self' wss://games.example:443";
    const headers = new Headers({
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'content-security-policy': policy,
    });
    assert.doesNotThrow(() => verifyPageHeaders(headers, 'https://games.example'));
    for (const bad of [
        policy.replace('wss://', 'ws://'),
        policy.replace('games.example', '*'),
        policy.replace('games.example:443', '*.example:443'),
        policy.replace('games.example:443', 'games.example:*'),
        policy.replace('games.example:443', 'games.example:0'),
        policy.replace('games.example:443', 'games.example:000'),
        policy.replace('games.example:443', 'games.example:443/path'),
        policy.replace('games.example:443', 'games.example:65536'),
        policy + ' wss://other.example:443 wss://third.example:443',
        policy + "; script-src-elem 'unsafe-inline'",
        policy + "; script-src 'none'",
        policy.replace("img-src 'self' data: blob:", 'img-src *'),
        policy.replace("style-src 'self' 'unsafe-inline'; ", ''),
    ]) {
        headers.set('content-security-policy', bad);
        assert.throws(() => verifyPageHeaders(headers, 'https://games.example'), undefined, bad);
    }
    headers.set('content-security-policy', policy + ' wss://reverb.example:443');
    assert.doesNotThrow(() => verifyPageHeaders(headers, 'https://games.example'));
    headers.set('content-security-policy', policy.replace('games.example', 'other.example'));
    assert.throws(() => verifyPageHeaders(headers, 'https://games.example'), /Missing exact same-origin/);
    headers.set('content-security-policy', policy + '; upgrade-insecure-requests');
    assert.doesNotThrow(() => verifyPageHeaders(headers, 'https://games.example'));
    headers.set('content-security-policy', policy.replace('wss://', 'ws://'));
    assert.doesNotThrow(() => verifyPageHeaders(headers, 'http://games.example:443', true));
    const bytes = Buffer.from([0, 97, 115, 109]);
    assert.doesNotThrow(() => verifyAsset('rules.wasm', 'application/wasm', bytes, bytes));
    assert.throws(() => verifyAsset('rules.wasm', 'text/html', bytes, bytes));
    assert.throws(() => verifyAsset('rules.wasm', 'application/wasm', bytes, Buffer.from('wrong')));
});

await test('release qualification excludes temporary integration cartridge and stale entries', () => {
    const fixture = { id: 'verification-party-fixture', modes: { party: {} } };
    const game = { id: 'fast-tap', modes: { solo: {}, party: {} } };
    const manifest = { 'games/fast-tap/Game.tsx': {} };
    const integration = { ...manifest, 'games/verification-party-fixture/Party.tsx': {} };
    assert.doesNotThrow(() => verifyFixtureIsolation([game], manifest));
    assert.throws(() => verifyFixtureIsolation([game, fixture], manifest), /cannot enter a release/);
    assert.throws(() => verifyFixtureIsolation([game], integration), /cannot enter a release/);
    const typescript = {
        id: 'verification-typescript-fixture',
        modes: { solo: { runtime: 'typescript' }, 'local-turns': { runtime: 'typescript' } },
    };
    const complete = {
        ...integration,
        'games/verification-typescript-fixture/Game.tsx': {},
        'games/verification-typescript-fixture/Local.tsx': {},
    };
    assert.doesNotThrow(() => verifyFixtureIsolation([game, fixture, typescript], complete, true));
    assert.throws(() =>
        verifyFixtureIsolation(
            [game, fixture, typescript],
            { ...integration, 'games/verification-typescript-fixture/Game.tsx': {} },
            true,
        ),
    );
    assert.throws(() => verifyFixtureIsolation([game, fixture], integration, true));
    assert.throws(() => verifyFixtureIsolation([game, typescript], manifest), /cannot enter a release/);
    assert.throws(
        () => verifyFixtureIsolation([game], { 'games/verification-typescript-fixture/Game.tsx': {} }),
        /cannot enter a release/,
    );
    assert.throws(() => verifyFixtureIsolation([game], integration, true));
    assert.throws(() => verifyFixtureIsolation([game, fixture], manifest, true));
});

await test('Inertia HTML and JSON representations cannot be interchanged', () => {
    const html = new Headers({ 'content-type': 'text/html; charset=utf-8', vary: 'Accept-Encoding, X-Inertia' });
    const json = new Headers({ 'content-type': 'application/json', vary: 'x-inertia', 'x-inertia': 'true' });
    assert.doesNotThrow(() => verifyInertiaHeaders(html, false));
    assert.doesNotThrow(() => verifyInertiaHeaders(json, true));
    assert.throws(() => verifyInertiaHeaders(html, true));
    assert.throws(() => verifyInertiaHeaders(json, false));
    html.delete('vary');
    assert.throws(() => verifyInertiaHeaders(html, false), /vary on X-Inertia/);
    json.set('vary', 'Accept-Encoding');
    assert.throws(() => verifyInertiaHeaders(json, true), /vary on X-Inertia/);
});

await test('Inertia page matches the deployed route, component and locked manifest', () => {
    const game = { id: 'demo', version: '1.0.0' };
    const path = '/play/demo';
    const page = { component: 'Games/Play', url: path, props: { game, name: 'Playroom' } };
    assert.doesNotThrow(() => verifyInertiaPage(page, path, 'Games/Play', { game }));
    assert.throws(() => verifyInertiaPage(page, '/', 'Games/Play', { game }), /Unexpected Inertia URL/);
    assert.throws(() => verifyInertiaPage(page, path, 'Games/Index', { game }), /Unexpected Inertia component/);
    assert.throws(
        () => verifyInertiaPage(page, path, 'Games/Play', { game: { ...game, version: '0.9.0' } }),
        /Unexpected Inertia property/,
    );
});

await test('reads the native Inertia v3 page version and rejects missing or duplicate initial pages', () => {
    const page = { component: 'Games/Index', version: 'build-hash', props: { games: [] }, url: '/' };
    const script = '<script data-page="app" type="application/json">' + JSON.stringify(page) + '</script>';
    assert.deepEqual(initialInertiaPage('<html><body>' + script + '<div id="app"></div></body></html>'), page);
    assert.throws(() => initialInertiaPage('<div id="app"></div>'), /one native Inertia/);
    assert.throws(() => initialInertiaPage(script + script), /one native Inertia/);
    assert.throws(() => initialInertiaPage(script.replace('build-hash', '')), /Missing release asset version/);
});

await test('release WASM assets must equal the actual compiled rules for every rust-wasm cartridge', () => {
    const games = [
        { id: 'demo', modes: { solo: { runtime: 'rust-wasm' }, party: {} } },
        { id: 'party-only', modes: { party: {} } },
    ];
    const typescript = { id: 'web', modes: { solo: { runtime: 'typescript' } } };
    assert.doesNotThrow(() => verifyBuiltWasm([typescript], {}));
    assert.throws(
        () => verifyBuiltWasm([typescript], { 'games/web/rules.wasm': { file: 'assets/old.wasm' } }),
        /Unexpected emitted WASM/,
    );
    const source = 'games/demo/rules.wasm';
    const file = 'assets/rules-hash.wasm';
    const manifest = { [source]: { file } };
    const compiled = Buffer.from([0, 97, 115, 109, 1]);
    const readSource = (path) => {
        assert.equal(path, source);
        return compiled;
    };
    const readAsset = (path) => {
        assert.equal(path, file);
        return compiled;
    };
    assert.doesNotThrow(() => verifyBuiltWasm(games, manifest, readSource, readAsset));
    assert.throws(() => verifyBuiltWasm(games, {}, readSource, readAsset), /one emitted WASM/);
    const duplicate = { ...manifest, other: { src: source, file } };
    assert.throws(() => verifyBuiltWasm(games, duplicate, readSource, readAsset), /one emitted WASM/);
    assert.throws(() => verifyBuiltWasm(games, manifest, readSource, () => Buffer.from('old')), /Stale emitted WASM/);
    assert.throws(() => verifyBuiltWasm(games, { [source]: { file: 'assets/../bad.wasm' } }, readSource, readAsset));
});

await test('runtime Reverb endpoint agrees with the exact CSP source and contains no secret', () => {
    const endpoint = { key: 'public-key', host: 'playroom.local', port: 8443, scheme: 'https' };
    const origin = 'https://games.example';
    const headers = new Headers({
        'content-security-policy': "connect-src 'self' wss://games.example:443 wss://playroom.local:8443",
    });
    assert.doesNotThrow(() => verifyRealtimeEndpoint(headers, endpoint, origin));
    assert.throws(() => verifyRealtimeEndpoint(headers, null, origin));
    assert.throws(
        () => verifyRealtimeEndpoint(headers, { ...endpoint, host: 'other.local' }, origin),
        /differs from CSP/,
    );
    assert.throws(() => verifyRealtimeEndpoint(headers, { ...endpoint, scheme: 'http' }, origin), /differs from CSP/);
    assert.throws(() => verifyRealtimeEndpoint(headers, { ...endpoint, secret: 'private' }, origin));
    assert.throws(() => verifyRealtimeEndpoint(headers, { ...endpoint, key: '' }, origin));
});

await test('room service denial is explicit and local only', () => {
    assert.equal(expectedRoomDenial(false, false, false), 404);
    assert.equal(expectedRoomDenial(true, true, false), 404);
    assert.equal(expectedRoomDenial(true, false, true), 503);
    assert.throws(() => expectedRoomDenial(false, false, true), /clean local build/);
    assert.throws(() => expectedRoomDenial(true, true, true), /clean local build/);
});
