import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFrameDecoder, readRoomFrames } from '../resources/js/features/rooms/room-frames.ts';

await test('canonical server events decode across arbitrary chunk boundaries', () => {
    const seen = [];
    let activity = 0;
    const decoder = createFrameDecoder(
        (frame) => seen.push(frame),
        () => activity++,
    );
    const source = 'event: update\ndata: {"revision":1}\n\n: keepalive\n\nevent: update\ndata: {"revision":2}\n\n';
    for (const character of source) decoder.push(character);
    decoder.finish();
    assert.deepEqual(seen, [{ revision: 1 }, { revision: 2 }]);
    assert.equal(activity, 3);
});

await test('malformed, incomplete and oversized frames fail closed', () => {
    for (const frame of [
        'event: other\ndata: {}\n\n',
        'event: update\ndata: invalid\n\n',
        'event: update\ndata: {}\ndata: {}\n\n',
        'x'.repeat(128 * 1024 + 1),
    ]) {
        assert.throws(() =>
            createFrameDecoder(
                () => assert.fail('unexpected frame'),
                () => {},
            ).push(frame),
        );
    }
    const incomplete = createFrameDecoder(
        () => assert.fail('unexpected frame'),
        () => {},
    );
    incomplete.push('event: update\ndata: {}');
    assert.throws(() => incomplete.finish());
});

const credentials = { code: 'ABCD', channel: 'rooms.ABCD.admission.host' };
const round = 'current-round';
const initial = {
    ...credentials,
    role: 'host',
    revision: 2,
    server_now_ms: 100,
    round: { id: round },
};
const event = (frame) => 'event: update\ndata: ' + JSON.stringify(frame) + '\n\n';

function installTransport(t, response) {
    const previous = globalThis.window;
    globalThis.window = globalThis;
    t.after(() => {
        if (previous === undefined) delete globalThis.window;
        else globalThis.window = previous;
    });
    return t.mock.method(globalThis, 'fetch', async () => response);
}

await test('reader authenticates the canonical endpoint and permits equal revision with advancing time', async (t) => {
    const next = { ...initial, server_now_ms: 150 };
    const transport = installTransport(
        t,
        new Response(event(initial) + event(next), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } }),
    );
    const seen = [];
    await readRoomFrames(
        credentials,
        round,
        new AbortController().signal,
        (frame) => seen.push(frame),
        () => {},
    );
    assert.deepEqual(seen, [initial, next]);
    assert.equal(transport.mock.callCount(), 1);
    const [url, options] = transport.mock.calls[0].arguments;
    assert.equal(url, '/api/rooms/ABCD/rounds/current-round/frames');
    assert.deepEqual(options.headers, { Accept: 'text/event-stream', 'X-Party-Admission': credentials.channel });
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal.aborted);
});

await test('reader rejects wrong scope, pending role and regressing or invalid counters', async (t) => {
    const invalid = [
        { code: 'WXYZ' },
        { channel: 'other' },
        { role: 'pending' },
        { round: { id: 'old-round' } },
        { revision: 1 },
        { revision: 2.5 },
        { server_now_ms: 99 },
        { server_now_ms: '150' },
    ];
    let response;
    const transport = installTransport(t, undefined);
    transport.mock.mockImplementation(async () => response);
    for (const change of invalid) {
        response = new Response(event(initial) + event({ ...initial, ...change }) + event(initial), {
            headers: { 'content-type': 'text/event-stream' },
        });
        const seen = [];
        await readRoomFrames(
            credentials,
            round,
            new AbortController().signal,
            (frame) => seen.push(frame),
            () => {},
        );
        assert.deepEqual(seen, [initial], JSON.stringify(change));
    }
});

await test('reader fails closed on non-SSE, rejected admission and invalid UTF-8', async (t) => {
    let response;
    const transport = installTransport(t, undefined);
    transport.mock.mockImplementation(async () => response);
    for (const rejected of [
        new Response(event(initial), { headers: { 'content-type': 'text/event-streaming' } }),
        new Response(event(initial), { status: 429, headers: { 'content-type': 'text/event-stream' } }),
        new Response(Uint8Array.of(255), { headers: { 'content-type': 'text/event-stream' } }),
    ]) {
        response = rejected;
        const seen = [];
        await readRoomFrames(
            credentials,
            round,
            new AbortController().signal,
            (frame) => seen.push(frame),
            () => {},
        );
        assert.deepEqual(seen, []);
    }
    assert.equal(transport.mock.callCount(), 3);
});

await test('reader skips aborted generations and stops delivering buffered frames on cancellation', async (t) => {
    const transport = installTransport(
        t,
        new Response(event(initial) + event({ ...initial, server_now_ms: 150 }), {
            headers: { 'content-type': 'text/event-stream' },
        }),
    );
    const stale = new AbortController();
    stale.abort();
    await readRoomFrames(
        credentials,
        round,
        stale.signal,
        () => assert.fail('unexpected frame'),
        () => {},
    );
    assert.equal(transport.mock.callCount(), 0);

    const live = new AbortController();
    const seen = [];
    await readRoomFrames(
        credentials,
        round,
        live.signal,
        (frame) => {
            seen.push(frame);
            live.abort();
        },
        () => {},
    );
    assert.deepEqual(seen, [initial]);
    assert.equal(transport.mock.callCount(), 1);
});

await test('keepalive comments reset the reader idle timeout', async (t) => {
    const encoder = new TextEncoder();
    let controller;
    const body = new ReadableStream({
        start(streamController) {
            controller = streamController;
        },
    });
    installTransport(t, new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
    const seen = [];
    let activity = 0;
    const done = readRoomFrames(
        credentials,
        round,
        new AbortController().signal,
        (frame) => seen.push(frame),
        () => activity++,
    );
    controller.enqueue(encoder.encode(event(initial)));
    for (let index = 0; index < 4; index++) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        controller.enqueue(encoder.encode(': keepalive\n\n'));
    }
    const next = { ...initial, server_now_ms: 150 };
    controller.enqueue(encoder.encode(event(next)));
    controller.close();
    await done;
    assert.deepEqual(seen, [initial, next]);
    assert.equal(activity, 6);
});
