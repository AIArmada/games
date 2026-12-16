import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { offlineWorker } from './offline-worker.mjs';

const path = '/offline/index.html';
const origin = 'https://playroom.test';
const body = 'public library';
const digest = createHash('sha256').update(body).digest('hex');

const common = '/offline/assets/shared.js';
const first = '/offline/assets/a.js';
const second = '/offline/assets/b.js';

function harness(contents = body) {
    const requests = [];
    const listeners = new Map();
    const store = new Map([
        ['unrelated', new Map()],
        ['playroom-offline-old', new Map()],
    ]);
    const caches = {
        async open(name) {
            if (!store.has(name)) store.set(name, new Map());
            const cache = store.get(name);
            return {
                keys: async () => [...cache.keys()].map((key) => ({ url: origin + key })),
                delete: async (key) => cache.delete(key),
                put: async (key, value) => cache.set(key, value),
                match: async (key) => cache.get(key),
            };
        },
        keys: async () => [...store.keys()],
        delete: async (name) => store.delete(name),
    };
    let claimed = false;
    runInNewContext(
        offlineWorker(
            [
                [path, []],
                [common, ['a', 'b']],
                [first, ['a']],
                [second, ['b']],
            ].map(([url, games]) => [url, { games, digest, bytes: body.length }]),
            'test',
        ),
        {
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
                requests.push(url);
                assert.equal(options.credentials, 'omit');
                assert.equal(options.redirect, 'error');
                return new Response(typeof contents === 'function' ? contents(url) : contents);
            },
            crypto: webcrypto,
            URL,
            Uint8Array,
            Response,
        },
    );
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
    async function message(action, id) {
        let reply;
        let done = Promise.resolve();
        listeners.get('message')({
            data: { action, id },
            source: { url: origin + path },
            ports: [
                {
                    postMessage: (value) => {
                        reply = value;
                    },
                },
            ],
            waitUntil: (value) => {
                done = value;
            },
        });
        await done;
        return reply;
    }
    return { store, dispatch, message, requests, claimed: () => claimed };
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

await test('only requested games install, sharing dependencies until the last removal', async () => {
    const app = harness();
    await app.dispatch('install');
    assert.deepEqual(app.requests, [path]);
    assert.equal((await app.message('status')).b.bytes, 2 * body.length);
    assert.equal((await app.message('install', 'a')).b.bytes, body.length);
    await Promise.all([app.message('install', 'b'), app.message('install', 'a')]);
    assert.deepEqual(app.requests, [path, common, first, second]);
    const result = await app.message('remove', 'a');
    assert.equal(result.a.installed, false);
    assert.equal(result.b.installed, true);
    assert.equal(await app.message('install', '../private'), null);
    await app.message('remove', 'b');
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path]);
});

await test('partial downloads roll back, remain retryable and preserve other installations', async () => {
    let corrupt = first;
    const app = harness((url) => (url === corrupt ? 'corrupt' : body));
    await app.dispatch('install');
    assert.equal(await app.message('install', 'a'), null);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path]);
    corrupt = second;
    assert.equal((await app.message('install', 'a')).a.installed, true);
    assert.equal(await app.message('install', 'b'), null);
    assert.equal((await app.message('status')).a.installed, true);
});
