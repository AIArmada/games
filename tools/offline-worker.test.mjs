import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { offlineWorker } from './offline-worker.mjs';

const path = '/offline/index.html';
const origin = 'https://playroom.test';
const body = 'public library';
const digest = createHash('sha256').update(body).digest('hex');

function harness(contents = body) {
    const listeners = new Map();
    const store = new Map([
        ['unrelated', new Map()],
        ['playroom-offline-old', new Map()],
    ]);
    const caches = {
        async open(name) {
            if (!store.has(name)) store.set(name, new Map());
            const cache = store.get(name);
            return { put: async (key, value) => cache.set(key, value), match: async (key) => cache.get(key) };
        },
        keys: async () => [...store.keys()],
        delete: async (name) => store.delete(name),
    };
    let claimed = false;
    runInNewContext(offlineWorker([[path, digest]], 'test'), {
        self: {
            location: { origin },
            clients: {
                claim: async () => {
                    claimed = true;
                },
            },
            addEventListener: (name, handler) => listeners.set(name, handler),
        },
        caches,
        fetch: async (url, options) => {
            assert.equal(url, path);
            assert.equal(options.credentials, 'omit');
            assert.equal(options.redirect, 'error');
            return new Response(contents);
        },
        crypto: webcrypto,
        URL,
        Uint8Array,
        Response,
    });
    function dispatch(name, request) {
        /** @type {Promise<Response | void> | undefined} */
        let result;
        listeners.get(name)({
            request,
            waitUntil: (promise) => {
                result = promise;
            },
            respondWith: (promise) => {
                result = promise;
            },
        });
        return /** @type {Promise<Response> | undefined} */ (result);
    }
    return { store, dispatch, claimed: () => claimed };
}

await test('verified installation activates and serves only allowlisted public assets', async () => {
    const app = harness();
    await app.dispatch('install');
    await app.dispatch('activate');
    assert.equal(app.claimed(), true);
    assert.deepEqual([...app.store.keys()], ['unrelated', 'playroom-offline-test']);
    const request = (url, method = 'GET') => ({ url, method });
    const response = await app.dispatch('fetch', request(origin + path));
    assert.equal(await response.text(), body);
    for (const url of ['/api/rooms/ABCD', '/party', path + '?private=1', '/offline/unknown.js']) {
        assert.equal(app.dispatch('fetch', request(origin + url)), undefined);
    }
    assert.equal(app.dispatch('fetch', request(origin + path, 'POST')), undefined);
    assert.equal(app.dispatch('fetch', request('https://other.test' + path)), undefined);
});

await test('corrupt asset rejects installation without removing existing caches', async () => {
    const app = harness('corrupted content');
    await assert.rejects(app.dispatch('install'), /integrity failed/);
    assert.deepEqual([...app.store.keys()], ['unrelated', 'playroom-offline-old']);
    assert.equal(app.claimed(), false);
});
