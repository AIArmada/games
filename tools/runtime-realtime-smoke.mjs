import assert from 'node:assert/strict';
import { initialInertiaPage, verifyPageHeaders, verifyRealtimeEndpoint } from './release-preflight.mjs';

const primary = process.env.APP_URL;
const peer = process.env.ROOM_PEER_URL;
assert.equal(primary, 'http://127.0.0.1:8000');
assert.equal(peer, 'http://127.0.0.1:8001');

async function pageAt(origin, host) {
    const response = await fetch(origin + '/party', { redirect: 'error', signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200);
    verifyPageHeaders(response.headers, origin, true);
    const page = initialInertiaPage(await response.text());
    assert.equal(page.component, 'Party/Index');
    const endpoint = page.props.realtime;
    verifyRealtimeEndpoint(response.headers, endpoint, origin);
    assert.deepEqual(endpoint, {
        key: process.env.BROWSER_REVERB_APP_KEY,
        host,
        port: 8080,
        scheme: 'http',
    });
    return page;
}

const a = await pageAt(primary, '127.0.0.1');
const b = await pageAt(peer, 'localhost');
assert.equal(a.version, b.version, 'Runtime endpoint changes must not change the asset revision');
assert.deepEqual(a.props.games, b.props.games);
console.log('Same compiled assets serve distinct runtime public Reverb endpoints and exact CSP sources');
