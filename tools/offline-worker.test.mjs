import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { offlineWorker } from './offline-worker.mjs';

const path = '/offline/index.html';
const origin = 'https://playroom.test';
const body = 'public library';
const digest = createHash('sha256').update(body).digest('hex');
const emptyDigest = createHash('sha256').update('').digest('hex');
const encoder = new TextEncoder();

const common = '/offline/assets/shared.js';
const first = '/offline/assets/a.js';
const second = '/offline/assets/b.js';
const extraA = '/offline/assets/a-more.js';

function observedResponse(source, state, init) {
    class ObservedResponse extends Response {
        clone() {
            const cloned = super.clone();
            const reader = cloned.body.getReader();
            const observed = new ReadableStream({
                async pull(controller) {
                    try {
                        const chunk = await reader.read();
                        if (chunk.done) controller.close();
                        else controller.enqueue(chunk.value);
                    } catch (error) {
                        try {
                            controller.error(error);
                        } catch {
                            state.streamError = error;
                        }
                    }
                },
                cancel(reason) {
                    state.readerCancelled = true;
                    if (state.rejectCancel) {
                        state.cancelError = new Error('cancel rejected');
                        return Promise.reject(state.cancelError);
                    }
                    return reader.cancel(reason);
                },
            });
            return new Response(observed);
        }
    }
    return new ObservedResponse(source, init);
}

function chunkedResponse(
    chunks,
    { signal = null, state = null, observedState = null, stall = false, status = 200, headers } = {},
) {
    let sourceController;
    const source = new ReadableStream({
        start(controller) {
            sourceController = controller;
            for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
            if (!stall) controller.close();
        },
        cancel() {
            if (state) state.sourceCancelled = true;
        },
    });
    if (signal) {
        signal.addEventListener('abort', () => {
            if (state) state.signalAborted = true;
            try {
                sourceController.error(new Error('body aborted'));
            } catch (error) {
                if (state) state.bodyError = error;
            }
        }, { once: true });
    }
    return observedState
        ? observedResponse(source, observedState, { headers, status })
        : new Response(source, { headers, status });
}

function harness({ contents = body, manifest = {}, extra = [], fetch: fetchImpl = null } = {}) {
    const requests = [];
    const fetchCalls = [];
    const fetchWaiters = [];
    const listeners = new Map();
    const pendingTimers = new Map();
    let nextTimer = 0;
    const timers = {
        delays: () => [...pendingTimers.values()].map((timer) => timer.delay),
        fireNext() {
            const next = pendingTimers.entries().next().value;
            assert.ok(next, 'Expected a pending network deadline');
            pendingTimers.delete(next[0]);
            next[1].callback();
        },
    };
    function waitForFetch(url) {
        if (fetchCalls.some((call) => call.url === url)) return Promise.resolve();
        return new Promise((resolve) => fetchWaiters.push({ url, resolve }));
    }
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
    const entries = [
        [path, []],
        [common, ['a', 'b']],
        [first, ['a']],
        [second, ['b']],
        ...extra,
    ].map(([url, games]) => {
        const override = manifest[url] ?? {};
        return [url, { games, digest: override.digest ?? digest, bytes: override.bytes ?? body.length }];
    });
    runInNewContext(
        offlineWorker(entries, 'test'),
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
                fetchCalls.push({ url, options });
                for (const waiter of [...fetchWaiters]) {
                    if (waiter.url === url) {
                        fetchWaiters.splice(fetchWaiters.indexOf(waiter), 1);
                        waiter.resolve();
                    }
                }
                assert.equal(options.credentials, 'omit');
                assert.equal(options.cache, 'reload');
                assert.equal(options.redirect, 'error');
                assert.ok(options.signal instanceof AbortSignal);
                if (fetchImpl) return fetchImpl(url, options);
                return new Response(typeof contents === 'function' ? contents(url) : contents);
            },
            crypto: webcrypto,
            URL,
            Uint8Array,
            Response,
            AbortController,
            setTimeout: (callback, delay) => {
                const id = ++nextTimer;
                pendingTimers.set(id, { callback, delay });
                return id;
            },
            clearTimeout: (id) => {
                pendingTimers.delete(id);
            },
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
    async function message(action, id, replyImpl = null) {
        let reply;
        let attempted;
        let done = Promise.resolve();
        listeners.get('message')({
            data: { action, id },
            source: { url: origin + path },
            ports: [
                {
                    postMessage: (value) => {
                        attempted = value;
                        if (replyImpl) replyImpl(value);
                        else reply = value;
                    },
                },
            ],
            waitUntil: (value) => {
                done = value;
            },
        });
        await done;
        return replyImpl ? attempted : reply;
    }
    return { store, dispatch, message, requests, fetchCalls, timers, waitForFetch, claimed: () => claimed };
}

await test('verified installation activates and serves only allowlisted public assets', async () => {
    const app = harness();
    await app.dispatch('install');
    await app.dispatch('activate');
    assert.equal(app.claimed(), true);
    assert.deepEqual([...app.store.keys()], ['unrelated', 'playroom-offline-test']);
    assert.deepEqual(app.timers.delays(), []);
    assert.equal(app.fetchCalls.length, 1);
    assert.equal(app.fetchCalls[0].options.credentials, 'omit');
    assert.equal(app.fetchCalls[0].options.cache, 'reload');
    assert.equal(app.fetchCalls[0].options.redirect, 'error');
    assert.ok(app.fetchCalls[0].options.signal instanceof AbortSignal);
    assert.equal(app.fetchCalls[0].options.signal.aborted, false);
    const request = (url, method = 'GET') => ({ url, method });
    const response = await app.dispatch('fetch', request(origin + path));
    assert.equal(await response.text(), body);
    for (const url of ['/api/rooms/ABCD', '/party', path + '?private=1', '/offline/unknown.js']) {
        assert.equal(app.dispatch('fetch', request(origin + url)), undefined);
    }
    assert.equal(app.dispatch('fetch', request(origin + path, 'POST')), undefined);
    assert.equal(app.dispatch('fetch', request('https://other.test' + path)), undefined);
});

await test('same-size corrupt asset rejects installation without removing existing caches', async () => {
    const app = harness({ contents: 'public librarx' });
    await assert.rejects(app.dispatch('install'), /integrity failed/);
    assert.deepEqual([...app.store.keys()], ['unrelated', 'playroom-offline-old']);
    assert.equal(app.claimed(), false);
    assert.deepEqual(app.timers.delays(), []);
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
    assert.deepEqual(app.timers.delays(), []);
});

await test('partial downloads roll back, remain retryable and preserve other installations', async () => {
    let corrupt = first;
    const app = harness({ contents: (url) => (url === corrupt ? 'corrupt' : body) });
    await app.dispatch('install');
    assert.equal(await app.message('install', 'a'), null);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path]);
    assert.deepEqual(app.timers.delays(), []);
    corrupt = second;
    assert.equal((await app.message('install', 'a')).a.installed, true);
    assert.equal(await app.message('install', 'b'), null);
    assert.equal((await app.message('status')).a.installed, true);
    assert.deepEqual(app.timers.delays(), []);
});

await test('stalled response headers are bounded by the per-asset deadline and retry succeeds', async () => {
    let stallHeaders = true;
    let headerSignal;
    const app = harness({
        fetch: (url, options) => {
            if (url !== common || !stallHeaders) return new Response(body);
            headerSignal = options.signal;
            return new Promise((_resolve, reject) => {
                options.signal.addEventListener('abort', () => reject(new Error('headers aborted')), { once: true });
            });
        },
    });
    await app.dispatch('install');
    const pending = app.message('install', 'a');
    await app.waitForFetch(common);
    assert.deepEqual(app.timers.delays(), [90000]);
    assert.equal(headerSignal.aborted, false);
    app.timers.fireNext();
    assert.equal(headerSignal.aborted, true);
    assert.equal(await pending, null);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path]);
    assert.deepEqual(app.timers.delays(), []);
    stallHeaders = false;
    assert.equal((await app.message('install', 'a')).a.installed, true);
    const calls = app.fetchCalls.filter((call) => call.url === common);
    assert.equal(calls[0].options.signal.aborted, true);
    assert.equal(calls.at(-1).options.signal.aborted, false);
    assert.deepEqual(app.timers.delays(), []);
});

await test('stalled response body is aborted, rolled back and retry succeeds', async () => {
    let stallBody = true;
    const state = { signalAborted: false };
    const app = harness({
        fetch: (url, options) => {
            if (url !== common || !stallBody) return new Response(body);
            return chunkedResponse(['public '], { signal: options.signal, state, observedState: state, stall: true });
        },
    });
    await app.dispatch('install');
    const pending = app.message('install', 'a');
    await app.waitForFetch(common);
    assert.deepEqual(app.timers.delays(), [90000]);
    app.timers.fireNext();
    assert.equal(state.signalAborted, true);
    assert.equal(await pending, null);
    assert.equal(state.signalAborted, true);
    assert.equal(app.fetchCalls.find((call) => call.url === common).options.signal.aborted, true);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path]);
    assert.deepEqual(app.timers.delays(), []);
    assert.equal((await app.message('status')).a.installed, false);
    stallBody = false;
    assert.equal((await app.message('install', 'a')).a.installed, true);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path, common, first]);
    assert.deepEqual(app.timers.delays(), []);
});

await test('streamed chunks assemble exact bytes across multiple chunks', async () => {
    const app = harness({
        fetch: (url) => (url === common ? chunkedResponse(['public ', '', 'library']) : new Response(body)),
    });
    await app.dispatch('install');
    assert.equal((await app.message('install', 'a')).a.installed, true);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path, common, first]);
    assert.equal(app.fetchCalls.find((call) => call.url === common).options.signal.aborted, false);
    assert.deepEqual(app.timers.delays(), []);
});

await test('short streamed body fails integrity, rolls back and retry succeeds', async () => {
    let shortBody = true;
    const app = harness({
        fetch: (url) => (url === common && shortBody ? chunkedResponse(['public ']) : new Response(body)),
    });
    await app.dispatch('install');
    assert.equal(await app.message('install', 'a'), null);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path]);
    assert.deepEqual(app.timers.delays(), []);
    shortBody = false;
    assert.equal((await app.message('install', 'a')).a.installed, true);
});

await test('oversize streamed body across chunks fails immediately, cancels reader and rolls back', async () => {
    let oversize = true;
    const state = { readerCancelled: false, signalAborted: false };
    const app = harness({
        fetch: (url, options) => {
            if (url !== common || !oversize) return new Response(body);
            return chunkedResponse(['public ', 'library!'], { signal: options.signal, state, observedState: state });
        },
    });
    await app.dispatch('install');
    assert.equal(await app.message('install', 'a'), null);
    assert.equal(state.readerCancelled, true);
    assert.equal(state.signalAborted, true);
    assert.deepEqual(app.requests, [path, common]);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path]);
    assert.deepEqual(app.timers.delays(), []);
    oversize = false;
    assert.equal((await app.message('install', 'a')).a.installed, true);
});

await test('zero-byte assets accept empty or missing bodies while a nonempty missing body fails', async () => {
    const missingZero = harness({
        manifest: { [path]: { bytes: 0, digest: emptyDigest } },
        fetch: () => new Response(null),
    });
    await missingZero.dispatch('install');
    const served = await missingZero.dispatch('fetch', { url: origin + path, method: 'GET' });
    assert.equal(await served.text(), '');
    assert.deepEqual(missingZero.timers.delays(), []);

    const emptyStream = harness({
        contents: '',
        manifest: { [path]: { bytes: 0, digest: emptyDigest } },
    });
    await emptyStream.dispatch('install');
    assert.deepEqual(emptyStream.timers.delays(), []);

    const missingNonempty = harness({ fetch: () => new Response(null) });
    await assert.rejects(missingNonempty.dispatch('install'), /integrity failed/);
    assert.deepEqual([...missingNonempty.store.keys()], ['unrelated', 'playroom-offline-old']);
    assert.deepEqual(missingNonempty.timers.delays(), []);
});

await test('throwing success reply does not skip the queued status operation', async () => {
    const app = harness();
    await app.dispatch('install');
    const attemptedReply = app.message('install', 'a', () => {
        throw new Error('reply failed');
    });
    const queuedStatus = app.message('status');
    assert.equal((await attemptedReply).a.installed, true);
    const status = await queuedStatus;
    assert.notEqual(status, null);
    assert.equal(status.a.installed, true);
    assert.deepEqual(app.requests, [path, common, first]);
    assert.equal((await app.message('status')).a.installed, true);
});

await test('throwing failure reply does not skip queued operations', async () => {
    const app = harness();
    await app.dispatch('install');
    const attemptedReply = app.message('install', '../private', () => {
        throw new Error('reply failed');
    });
    const queuedStatus = app.message('status');
    assert.equal(await attemptedReply, null);
    const status = await queuedStatus;
    assert.notEqual(status, null);
    assert.equal(status.a.bytes, 2 * body.length);
    assert.equal((await app.message('install', 'a')).a.installed, true);
    assert.deepEqual(app.requests, [path, common, first]);
    assert.deepEqual(app.timers.delays(), []);
});

await test('timeout after a new asset rolls back only that asset, preserving peer B', async () => {
    let stallExtra = false;
    let extraSignal;
    const app = harness({
        extra: [[extraA, ['a']]],
        fetch: (url, options) => {
            if (url !== extraA || !stallExtra) return new Response(body);
            extraSignal = options.signal;
            return new Promise((_resolve, reject) => {
                options.signal.addEventListener(
                    'abort',
                    () => reject(new Error('extra headers aborted')),
                    { once: true },
                );
            });
        },
    });
    await app.dispatch('install');
    assert.equal((await app.message('install', 'b')).b.installed, true);
    const cachedCommon = app.store.get('playroom-offline-test').get(common);
    const cachedSecond = app.store.get('playroom-offline-test').get(second);
    stallExtra = true;
    const pending = app.message('install', 'a');
    await app.waitForFetch(extraA);
    assert.deepEqual(app.timers.delays(), [90000]);
    app.timers.fireNext();
    assert.equal(extraSignal.aborted, true);
    assert.equal(await pending, null);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path, common, second]);
    assert.equal(app.store.get('playroom-offline-test').get(common), cachedCommon);
    assert.equal(app.store.get('playroom-offline-test').get(second), cachedSecond);
    assert.deepEqual(app.timers.delays(), []);
    const status = await app.message('status');
    assert.notEqual(status, null);
    assert.equal(status.b.installed, true);
    assert.equal(status.b.bytes, 0);
    assert.equal(status.a.installed, false);
    assert.equal(status.a.bytes, 2 * body.length);
    stallExtra = false;
    assert.equal((await app.message('install', 'a')).a.installed, true);
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path, common, second, first, extraA]);
    assert.deepEqual(app.timers.delays(), []);
});

await test('streamed asset stores the exact fetched response with its status and headers', async () => {
    let streamedResponse;
    const app = harness({
        fetch: (url) => {
            if (url !== common) return new Response(body);
            streamedResponse = chunkedResponse(['public ', '', 'library'], {
                status: 201,
                headers: { 'content-type': 'text/javascript; charset=utf-8' },
            });
            return streamedResponse;
        },
    });
    await app.dispatch('install');
    assert.equal((await app.message('install', 'a')).a.installed, true);
    const stored = app.store.get('playroom-offline-test').get(common);
    assert.equal(stored, streamedResponse);
    assert.equal(stored.status, 201);
    assert.equal(stored.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(await stored.text(), body);
    assert.deepEqual(app.timers.delays(), []);
});

await test('rejected reader cancellation is handled and the next operation succeeds', async () => {
    let oversize = true;
    const state = { readerCancelled: false, signalAborted: false, rejectCancel: true, cancelError: null };
    const app = harness({
        fetch: (url, options) => {
            if (url !== common || !oversize) return new Response(body);
            return chunkedResponse(['public ', 'library!'], { signal: options.signal, state, observedState: state });
        },
    });
    await app.dispatch('install');
    assert.equal(await app.message('install', 'a'), null);
    assert.equal(state.readerCancelled, true);
    assert.ok(state.cancelError instanceof Error);
    assert.equal(state.cancelError.message, 'cancel rejected');
    assert.deepEqual([...app.store.get('playroom-offline-test').keys()], [path]);
    assert.deepEqual(app.timers.delays(), []);
    assert.equal((await app.message('status')).a.installed, false);
    oversize = false;
    assert.equal((await app.message('install', 'a')).a.installed, true);
});
