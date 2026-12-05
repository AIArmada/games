import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releaseOrigin, verifyAsset, verifyPageHeaders } from './release-preflight.mjs';

await test('requires an HTTPS origin outside explicit loopback verification', () => {
    assert.equal(releaseOrigin('https://games.example/'), 'https://games.example');
    assert.equal(releaseOrigin('http://127.0.0.1:8000', true), 'http://127.0.0.1:8000');
    assert.throws(() => releaseOrigin('http://games.example', true));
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
    assert.doesNotThrow(() => verifyPageHeaders(headers));
    for (const bad of [
        policy.replace('wss://', 'ws://'),
        policy.replace('games.example', '*'),
        policy.replace('games.example:443', '*.example:443'),
        policy.replace('games.example:443', 'games.example:*'),
        policy.replace('games.example:443', 'games.example:0'),
        policy.replace('games.example:443', 'games.example:443/path'),
        policy.replace('games.example:443', 'games.example:65536'),
        policy + ' wss://other.example:443',
        policy + "; script-src-elem 'unsafe-inline'",
        policy + "; script-src 'none'",
        policy.replace("img-src 'self' data: blob:", 'img-src *'),
        policy.replace("style-src 'self' 'unsafe-inline'; ", ''),
    ]) {
        headers.set('content-security-policy', bad);
        assert.throws(() => verifyPageHeaders(headers), undefined, bad);
    }
    headers.set('content-security-policy', policy + '; upgrade-insecure-requests');
    assert.doesNotThrow(() => verifyPageHeaders(headers));
    headers.set('content-security-policy', policy.replace('wss://', 'ws://'));
    assert.doesNotThrow(() => verifyPageHeaders(headers, true));
    const bytes = Buffer.from([0, 97, 115, 109]);
    assert.doesNotThrow(() => verifyAsset('rules.wasm', 'application/wasm', bytes, bytes));
    assert.throws(() => verifyAsset('rules.wasm', 'text/html', bytes, bytes));
    assert.throws(() => verifyAsset('rules.wasm', 'application/wasm', bytes, Buffer.from('wrong')));
});
