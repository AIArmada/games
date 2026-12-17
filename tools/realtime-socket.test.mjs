import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newestSnapshot } from '../resources/js/features/rooms/snapshot-order.ts';
import { RealtimeSocket, createFrameBuffer } from '../resources/js/features/rooms/realtime-socket.ts';

const credentials = {
    code: 'ABCD',
    channel: 'rooms.ABCD.00000000-0000-4000-8000-000000000000.host',
};

class FakeSocket {
    readyState = 0;
    protocol;
    sent = [];
    closed = null;
    onopen = null;
    onmessage = null;
    onclose = null;
    onerror = null;

    constructor(protocol) {
        this.protocol = protocol;
    }

    send(data) {
        this.sent.push(JSON.parse(data));
    }

    close(code, reason) {
        this.readyState = 3;
        this.closed = { code, reason };
    }

    open() {
        this.readyState = 1;
        this.onopen?.();
    }

    receive(message) {
        this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) });
    }

    serverClose(code) {
        this.readyState = 3;
        this.onclose?.({ code });
    }

    inputs() {
        return this.sent.filter((message) => message.t === 'input');
    }
}

function harness(options = {}) {
    let clock = 0;
    let nextTimer = 0;
    const timers = new Map();
    const sockets = [];
    const calls = { url: [], snapshots: [], ends: [], revoked: 0, statuses: [], intents: [] };
    const socket = new RealtimeSocket({
        credentials,
        round: 'round-1',
        url: 'ws://example.test/api/rooms/ABCD/rounds/round-1/ws',
        now: () => clock,
        schedule: (callback, delay) => {
            const id = ++nextTimer;
            timers.set(id, { callback, at: clock + delay });
            return id;
        },
        cancel: (id) => timers.delete(id),
        createSocket: (url, protocol) => {
            calls.url.push(url);
            const created = new FakeSocket(protocol);
            sockets.push(created);
            return created;
        },
        onSnapshot: (snapshot, reset) => calls.snapshots.push({ snapshot, reset }),
        onEnd: (snapshot) => calls.ends.push(snapshot),
        onRevoked: () => calls.revoked++,
        onStatus: (status) => calls.statuses.push(status),
        ...options,
    });
    function advance(to) {
        assert.ok(to >= clock);
        while (true) {
            const due = [...timers.entries()]
                .filter(([, timer]) => timer.at <= to)
                .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
            if (!due) break;
            clock = due[1].at;
            timers.delete(due[0]);
            due[1].callback();
        }
        clock = to;
    }
    return {
        socket,
        sockets,
        calls,
        advance,
        now: () => clock,
        get current() {
            return sockets.at(-1);
        },
    };
}

function frame({
    revision = 1,
    server = 1000,
    own = 'p1',
    role = 'player',
    sequence = 0,
    score = 0,
    starts = 0,
    ends = 12_000,
    round = 'round-1',
    channel = credentials.channel,
    code = 'ABCD',
    completed = null,
    withRound = false,
} = {}) {
    return {
        code,
        revision,
        channel,
        expires_at: 200_000,
        role,
        locked: false,
        players: [{ id: 'p1', number: 1 }],
        pending: [],
        displays: [],
        own_id: role === 'player' ? own : null,
        pair: null,
        round:
            completed === null || withRound
                ? {
                      game: 'fast-tap',
                      id: round,
                      starts_at: starts,
                      ends_at: ends,
                      next_refresh_at: ends,
                      data: null,
                      scores: [{ id: 'p1', number: 1, score, sequence }],
                  }
                : null,
        completed_round: completed,
        playlist: null,
        resumable: null,
        server_now_ms: server,
        next_admission_expiry_at: null,
    };
}

function message(t, snapshot) {
    return { t, snapshot };
}

await test('connects once with the exact admission subprotocol and applies ordered frames', () => {
    const h = harness();
    assert.equal(h.sockets.length, 1);
    assert.equal(h.calls.url[0], 'ws://example.test/api/rooms/ABCD/rounds/round-1/ws');
    assert.equal(h.sockets[0].protocol, credentials.channel);
    h.current.open();
    assert.deepEqual(h.calls.statuses, ['open']);
    h.current.receive(message('welcome', frame()));
    assert.equal(h.calls.snapshots.length, 1);
    h.current.receive(message('frame', frame({ revision: 2, server: 1050, sequence: 1, score: 1 })));
    assert.equal(h.calls.snapshots.length, 2);
    assert.equal(h.socket.controls.status(), 'open');
    h.socket.destroy();
});

await test('immediate steering, held heartbeat, physical owner and neutral release are sequenced', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ sequence: 7 })));
    h.socket.controls.subscribe((intent) => h.calls.intents.push(intent));
    h.socket.controls.press(1, 'key:Space', 3);
    assert.deepEqual(h.current.inputs(), [{ t: 'input', seq: 8, value: 1 }]);
    h.advance(50);
    assert.deepEqual(h.current.inputs()[1], { t: 'input', seq: 9, value: 1 });
    h.socket.controls.press(2, 'key:ArrowRight', 3);
    assert.deepEqual(h.current.inputs()[2], { t: 'input', seq: 10, value: 2 });
    h.socket.controls.release(3, 'key:Space');
    assert.equal(h.current.inputs().length, 3);
    h.socket.controls.release(3, 'key:ArrowRight');
    assert.deepEqual(h.current.inputs()[3], { t: 'input', seq: 11, value: 3 });
    h.socket.controls.press(1, 'pointer:1', 3);
    h.socket.controls.press(0, 'pointer:2', 3);
    h.socket.controls.release(3, 'pointer:1');
    assert.deepEqual(h.current.inputs()[4], { t: 'input', seq: 12, value: 1 });
    assert.deepEqual(h.current.inputs()[5], { t: 'input', seq: 13, value: 0 });
    h.current.receive({ t: 'ack', seq: 13, accepted: true });
    h.advance(100);
    assert.equal(h.current.inputs().at(-1).seq, 14);
    h.socket.controls.release(3, 'pointer:2');
    assert.deepEqual(h.current.inputs().at(-1), { t: 'input', seq: 15, value: 3 });
    assert.deepEqual(h.calls.intents, [1, 2, 3, 1, 0, 3]);
    h.advance(1000);
    assert.equal(h.current.inputs().length, 8);
    h.socket.destroy();
});

await test('discrete taps are never coalesced and preserve order within a tick', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000, ends: 12_000 })));
    h.socket.controls.tap(0);
    h.socket.controls.tap(0);
    h.socket.controls.tap(0);
    assert.deepEqual(
        h.current.inputs().map(({ seq, value }) => [seq, value]),
        [
            [1, 0],
            [2, 0],
            [3, 0],
        ],
    );
    h.socket.destroy();
});

await test('rejections clear held intent, honour the minimum cooldown and need a fresh press', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000 })));
    h.socket.controls.subscribe((intent) => h.calls.intents.push(intent));
    h.socket.controls.press(1, 'key:Space', 3);
    h.current.receive({ t: 'ack', seq: 1, accepted: false, retry_after_ms: 1500 });
    assert.deepEqual(h.calls.intents, [1, 3]);
    h.advance(1000);
    h.socket.controls.press(2, 'key:ArrowRight', 3);
    assert.equal(h.current.inputs().length, 1);
    h.advance(1500);
    h.socket.controls.press(2, 'key:ArrowRight', 3);
    assert.deepEqual(h.current.inputs().at(-1), { t: 'input', seq: 2, value: 2 });
    h.current.receive({ t: 'ack', seq: 2, accepted: true });
    h.socket.destroy();
});

await test('wrong channel, wrong round and malformed frames fail closed without reconnect', () => {
    const missingResumable = frame();
    delete missingResumable.resumable;
    const nonNullResumable = {
        ...frame(),
        resumable: { id: 'round-1', game: 'circuit-relay', deadline: 901_000, status: 'active', closed_at: null },
    };
    for (const bad of [
        message('welcome', frame({ channel: 'rooms.ABCD.other.host' })),
        message('welcome', frame({ code: 'WXYZ' })),
        message('welcome', frame({ round: 'old-round' })),
        message('welcome', frame({ role: 'pending' })),
        message('welcome', missingResumable),
        message('welcome', nonNullResumable),
        { t: 'welcome' },
        { t: 'unknown', snapshot: frame() },
        'not-json',
    ]) {
        const h = harness();
        h.current.open();
        h.current.receive(message('welcome', frame()));
        const before = h.calls.snapshots.length;
        h.current.receive(bad);
        assert.equal(h.calls.snapshots.length, before);
        assert.equal(h.current.closed.code, 4002, JSON.stringify(bad));
        assert.equal(h.socket.controls.status(), 'unavailable');
        h.advance(60_000);
        assert.equal(h.sockets.length, 1, JSON.stringify(bad));
        h.socket.destroy();
    }
});

await test('stale and out-of-order frames are rejected without regressing state', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ revision: 5, server: 1200, sequence: 4, score: 4 })));
    h.current.receive(message('frame', frame({ revision: 4, server: 1300, sequence: 5, score: 5 })));
    h.current.receive(message('frame', frame({ revision: 5, server: 1100, sequence: 5, score: 5 })));
    h.current.receive(message('frame', frame({ revision: 6, server: 1300, sequence: 3, score: 3 })));
    assert.equal(h.calls.snapshots.length, 1);
    assert.equal(h.current.closed, null);
    h.socket.destroy();
});

await test('reconnect resumes the processed input sequence and is bounded', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000 })));
    h.socket.controls.press(1, 'key:Space', 3);
    h.current.receive({ t: 'ack', seq: 1, accepted: true });
    h.current.serverClose(1006);
    assert.equal(h.socket.controls.status(), 'reconnecting');
    h.advance(500);
    assert.equal(h.sockets.length, 2);
    h.current.open();
    assert.ok(h.current.sent.some((sent) => sent.t === 'resume' && sent.lastSeq === 1));
    assert.equal(h.socket.controls.status(), 'open');
    h.socket.destroy();
});

await test('authenticated reconnect treats an older checkpoint as a canonical reset without replaying sequence', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ revision: 10, server: 2000, sequence: 9, score: 9 })));
    h.socket.controls.press(1, 'key:Space', 3);
    h.current.receive({ t: 'ack', seq: 10, accepted: true });
    h.current.serverClose(1006);
    h.advance(500);
    h.current.open();
    assert.ok(h.current.sent.some((sent) => sent.t === 'resume' && sent.lastSeq === 10));
    h.current.receive(message('welcome', frame({ revision: 6, server: 2600, sequence: 4, score: 4 })));
    assert.deepEqual(h.calls.snapshots.at(-1), {
        snapshot: frame({ revision: 6, server: 2600, sequence: 4, score: 4 }),
        reset: true,
    });
    h.socket.controls.press(2, 'key:ArrowRight', 3);
    assert.deepEqual(h.current.inputs().at(-1), { t: 'input', seq: 11, value: 2 });
    h.current.receive(message('frame', frame({ revision: 7, server: 2650, sequence: 5, score: 5 })));
    assert.equal(h.calls.snapshots.at(-1).snapshot.revision, 7);
    h.current.receive(message('frame', frame({ revision: 5, server: 2700, sequence: 6, score: 6 })));
    assert.equal(h.calls.snapshots.at(-1).snapshot.revision, 7);
    const reset = h.calls.snapshots.find(({ snapshot, reset: value }) => value && snapshot.revision === 6).snapshot;
    const stale = frame({ revision: 10, server: 2500, sequence: 9, score: 9 });
    assert.equal(newestSnapshot(reset, stale), reset);
    assert.equal(newestSnapshot(reset, frame({ revision: 7, server: 2700, sequence: 5, score: 5 })).revision, 7);
    h.socket.destroy();
});

await test('refresh then reconnect accepts resume acknowledgement of an observed sequence', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ sequence: 5, score: 5 })));
    assert.deepEqual(h.current.inputs(), []);
    h.current.serverClose(1006);
    h.advance(500);
    h.current.open();
    assert.ok(h.current.sent.some((sent) => sent.t === 'resume' && sent.lastSeq === 5));
    h.current.receive(message('welcome', frame({ revision: 2, sequence: 5, score: 5 })));
    h.current.receive({ t: 'ack', seq: 5, accepted: true });
    assert.equal(h.socket.controls.status(), 'open');
    assert.equal(h.current.closed, null);
    h.socket.controls.tap(0);
    assert.deepEqual(h.current.inputs(), [{ t: 'input', seq: 6, value: 0 }]);
    h.current.receive({ t: 'ack', seq: 7, accepted: true });
    assert.equal(h.current.closed.code, 4002);
    h.socket.destroy();
});

await test('reconnect attempts are bounded and revocation never reconnects', () => {
    const h = harness();
    for (let attempt = 0; attempt < 6; attempt++) {
        h.current.serverClose(1006);
        h.advance(h.now() + 8000);
    }
    assert.equal(h.sockets.length, 6);
    assert.equal(h.socket.controls.status(), 'unavailable');
    assert.deepEqual(h.calls.ends, [null], 'exhausted recovery must refresh canonical room state');
    h.advance(60_000);
    assert.equal(h.sockets.length, 6);
    h.socket.destroy();

    const revoked = harness();
    revoked.current.open();
    revoked.current.receive(message('welcome', frame()));
    revoked.current.serverClose(4403);
    assert.equal(revoked.calls.revoked, 1);
    assert.equal(revoked.socket.controls.status(), 'revoked');
    revoked.advance(60_000);
    assert.equal(revoked.sockets.length, 1);
    revoked.socket.destroy();

    const superseded = harness();
    superseded.current.open();
    superseded.current.receive(message('welcome', frame()));
    superseded.current.serverClose(4409);
    assert.equal(superseded.calls.revoked, 0, 'superseded transport must not revoke the admission');
    assert.equal(superseded.socket.controls.status(), 'unavailable');
    assert.deepEqual(superseded.calls.ends, [null], 'parent resyncs over canonical HTTP');
    superseded.advance(60_000);
    assert.equal(superseded.sockets.length, 1, 'superseded socket does not retry the stale round');
    superseded.socket.destroy();
});

await test('ping/pong keeps the best bounded clock offset and ignores stale pongs', () => {
    const h = harness();
    h.current.open();
    assert.deepEqual(h.current.sent.at(-1), { t: 'ping', at: 0 });
    assert.ok(Number.isSafeInteger(h.current.sent.at(-1).at));
    h.advance(20);
    h.current.receive({ t: 'pong', at: 0, server_now_ms: 5000 });
    assert.equal(Math.round(h.socket.controls.serverNow()), 5010);
    h.current.receive({ t: 'pong', at: 999, server_now_ms: 1 });
    assert.equal(Math.round(h.socket.controls.serverNow()), 5010);
    h.advance(2010);
    h.current.receive({ t: 'pong', at: 2000, server_now_ms: 7000 });
    assert.equal(Math.round(h.socket.controls.serverNow()), 7005);
    h.socket.destroy();
});

await test('fractional monotonic clocks still send integer ping timestamps the server accepts', () => {
    const h = harness({ now: () => 512.7 });
    h.current.open();
    const pings = () => h.current.sent.filter((message) => message.t === 'ping');
    assert.deepEqual(pings(), [{ t: 'ping', at: 513 }]);
    assert.ok(Number.isSafeInteger(pings()[0].at));
    h.advance(2000);
    assert.equal(
        pings().length,
        1,
        'a second ping in the same millisecond is skipped, not resent under a duplicate key',
    );
    h.current.receive({ t: 'pong', at: 513, server_now_ms: 10_000 });
    assert.equal(Math.round(h.socket.controls.serverNow()), 10_000);
    h.socket.destroy();
});

await test('input readiness requires an authoritative welcome, not transport open', () => {
    const h = harness();
    const ready = [];
    h.socket.controls.subscribeReady((value) => ready.push(value));
    assert.equal(h.socket.controls.ready(), false);
    h.current.open();
    assert.equal(h.socket.controls.ready(), false);
    assert.deepEqual(ready, []);
    h.current.receive(message('welcome', frame({ starts: 1000 })));
    assert.equal(h.socket.controls.ready(), true);
    assert.deepEqual(ready, [true]);
    h.current.serverClose(1006);
    assert.equal(h.socket.controls.ready(), false);
    assert.deepEqual(ready, [true, false]);
    h.advance(500);
    h.current.open();
    assert.equal(h.socket.controls.ready(), false);
    h.current.receive(message('welcome', frame({ revision: 2, server: 1100, starts: 1000 })));
    assert.equal(h.socket.controls.ready(), true);
    assert.deepEqual(ready, [true, false, true]);
    h.socket.destroy();
    assert.equal(h.socket.controls.ready(), false);
});

await test('the interpolation buffer holds at most three monotonic frames and samples safely', () => {
    const buffer = createFrameBuffer(9);
    for (let index = 1; index <= 5; index++) {
        buffer.push(frame({ revision: index, server: 1000 + index * 50 }));
    }
    assert.equal(buffer.size(), 3);
    assert.equal(buffer.sample(1200, 100).room.revision, 3);
    assert.equal(buffer.sample(1200, 100).now, 1150);
    assert.equal(buffer.sample(1300, 100).room.revision, 4);
    assert.equal(buffer.sample(1400, 100).room.revision, 5);
    assert.equal(buffer.sample(1000, 100).room.revision, 3);
    assert.equal(createFrameBuffer(1).size(), 0);
    buffer.clear();
    assert.equal(buffer.size(), 0);
    assert.equal(buffer.sample(1500, 100), null);

    const h = harness();
    h.current.open();
    for (let revision = 1; revision <= 5; revision++) {
        h.current.receive(
            message(revision === 1 ? 'welcome' : 'frame', frame({ revision, server: 1000 + revision * 50 })),
        );
    }
    assert.equal(h.socket.controls.sample(1300).room.revision, 4);
    h.current.receive(
        message(
            'end',
            frame({ revision: 6, server: 1400, ends: 1400, completed: { id: 'round-1', game: 'fast-tap' } }),
        ),
    );
    assert.equal(h.socket.controls.status(), 'ended');
    assert.equal(h.socket.controls.sample(1200).room.revision, 6);
    h.socket.destroy();
});

await test('suspension, blur and unmount release held input and stop every timer', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000, ends: 60_000 })));
    h.socket.controls.press(1, 'key:Space', 3);
    h.socket.suspend();
    assert.deepEqual(h.current.inputs().at(-1), { t: 'input', seq: 2, value: 3 });
    assert.equal(h.socket.controls.status(), 'unavailable');
    h.advance(10_000);
    assert.equal(h.current.inputs().length, 2);
    h.socket.resume();
    assert.equal(h.sockets.length, 2);
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000, ends: 60_000 })));
    h.socket.controls.press(2, 'key:Space', 3);
    h.socket.releaseInput();
    assert.deepEqual(h.current.inputs().at(-1), { t: 'input', seq: 4, value: 3 });
    h.advance(h.now() + 1000);
    h.socket.controls.press(1, 'key:Space', 3);
    h.socket.destroy();
    assert.deepEqual(h.current.inputs().at(-1), { t: 'input', seq: 6, value: 3 });
    h.advance(h.now() + 10_000);
    assert.equal(h.sockets.length, 2);
});

await test('the local deadline without an authoritative end expires to resync and stops input', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000, ends: 2000 })));
    h.socket.controls.press(1, 'key:Space', 3);
    h.advance(2600);
    assert.equal(h.socket.controls.status(), 'unavailable');
    assert.deepEqual(h.calls.ends, [null]);
    assert.equal(h.socket.controls.sample(9999), null);
    assert.ok(h.current.inputs().length > 0);
    const sent = h.current.inputs().length;
    h.socket.controls.press(2, 'key:Space', 3);
    h.socket.controls.tap(0);
    h.advance(10_000);
    assert.equal(h.current.inputs().length, sent);
});

await test('input is gated on the new welcome after reconnect, never on stale latest', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000 })));
    h.socket.controls.tap(0);
    assert.equal(h.current.inputs().length, 1);
    h.current.serverClose(1006);
    h.advance(500);
    h.current.open();
    assert.equal(h.socket.controls.ready(), false);
    h.socket.controls.tap(0);
    h.socket.controls.press(1, 'key:Space', 3);
    assert.equal(h.current.inputs().length, 0, 'stale pre-disconnect state must not authorize input');
    h.current.receive(message('welcome', frame({ revision: 2, server: 1100, starts: 1000 })));
    h.socket.controls.tap(0);
    assert.deepEqual(h.current.inputs(), [{ t: 'input', seq: 2, value: 0 }]);
    h.socket.destroy();
});

await test('attempts reset only at welcome; open-then-close loops stay bounded', () => {
    const h = harness();
    for (let i = 0; i < 3; i++) {
        h.current.open();
        h.current.serverClose(1006);
        h.advance(h.now() + 8000);
    }
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000 })));
    h.current.serverClose(1006);
    h.advance(h.now() + 8000);
    for (let i = 0; i < 8 && h.socket.controls.status() !== 'unavailable'; i++) {
        h.current.open();
        h.current.serverClose(1006);
        h.advance(h.now() + 8000);
    }
    assert.equal(h.socket.controls.status(), 'unavailable');
    const sockets = h.sockets.length;
    h.advance(60_000);
    assert.equal(h.sockets.length, sockets);
    h.socket.destroy();
});

await test('a frame before welcome fails closed; an authoritative end before welcome is accepted', () => {
    const framed = harness();
    framed.current.open();
    framed.current.receive(message('frame', frame()));
    assert.equal(framed.current.closed.code, 4002);
    assert.equal(framed.socket.controls.status(), 'unavailable');
    framed.advance(60_000);
    assert.equal(framed.sockets.length, 1);
    framed.socket.destroy();

    const ended = harness();
    ended.current.open();
    ended.current.receive(message('end', frame({ completed: { id: 'round-1', game: 'fast-tap' }, ends: 1000 })));
    assert.equal(ended.socket.controls.status(), 'ended');
    assert.equal(ended.calls.ends.length, 1);
    assert.equal(ended.calls.ends[0].completed_round.id, 'round-1');
    ended.advance(60_000);
    assert.equal(ended.sockets.length, 1);
    ended.socket.destroy();
});

await test('empty negotiated protocol fails closed', () => {
    const h = harness();
    h.current.protocol = '';
    h.current.open();
    assert.equal(h.current.closed.code, 4002);
    assert.equal(h.socket.controls.status(), 'unavailable');
    h.advance(60_000);
    assert.equal(h.sockets.length, 1);
    h.socket.destroy();
});

await test('handshake timeout closes unwelcomed sockets through bounded retry', () => {
    const h = harness();
    h.current.open();
    h.advance(4999);
    assert.equal(h.sockets.length, 1);
    h.advance(5000);
    assert.equal(h.socket.controls.status(), 'reconnecting');
    h.advance(5500);
    assert.equal(h.sockets.length, 2);
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000 })));
    h.advance(60_000);
    assert.equal(h.sockets.length, 2);
    h.socket.destroy();
});

await test('preterminal end without the completed-round marker fails closed', () => {
    const active = harness();
    active.current.open();
    active.current.receive(message('welcome', frame({ starts: 1000 })));
    active.current.receive(message('end', frame({ revision: 2, server: 1100, starts: 1000 })));
    assert.equal(active.current.closed.code, 4002);
    assert.equal(active.socket.controls.status(), 'unavailable');
    assert.deepEqual(active.calls.ends, []);
    active.socket.destroy();

    const wrong = harness();
    wrong.current.open();
    wrong.current.receive(message('welcome', frame({ starts: 1000 })));
    wrong.current.receive(message('end', frame({ revision: 2, completed: { id: 'other-round', game: 'fast-tap' } })));
    assert.equal(wrong.current.closed.code, 4002);
    assert.equal(wrong.socket.controls.status(), 'unavailable');
    assert.deepEqual(wrong.calls.ends, []);
    wrong.socket.destroy();
});

await test('authoritative end carries the exact completed round before the parent unmounts the socket', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000 })));
    h.current.receive(
        message(
            'end',
            frame({
                revision: 2,
                server: 12_000,
                starts: 1000,
                ends: 12_000,
                withRound: true,
                completed: { id: 'round-1', game: 'pulse-dash' },
            }),
        ),
    );
    assert.equal(h.socket.controls.status(), 'ended');
    assert.equal(h.calls.ends.length, 1);
    assert.equal(h.calls.ends[0].round.id, 'round-1');
    assert.equal(h.calls.ends[0].completed_round.id, 'round-1');
    assert.equal(h.socket.controls.sample(12_000).room.completed_round.id, 'round-1');
    h.socket.destroy();
});

await test('end with marker but server time before the round deadline is preterminal and fails closed', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000 })));
    h.current.receive(
        message(
            'end',
            frame({
                revision: 2,
                server: 1100,
                starts: 1000,
                ends: 12_000,
                withRound: true,
                completed: { id: 'round-1', game: 'pulse-dash' },
            }),
        ),
    );
    assert.equal(h.current.closed.code, 4002);
    assert.equal(h.socket.controls.status(), 'unavailable');
    assert.deepEqual(h.calls.ends, []);
    h.socket.destroy();
});

await test('normal close without an authoritative end expires to resync, never a fabricated final', () => {
    const h = harness();
    h.current.open();
    h.current.receive(message('welcome', frame({ starts: 1000 })));
    h.socket.controls.tap(0);
    h.current.serverClose(1000);
    assert.equal(h.socket.controls.status(), 'unavailable');
    assert.deepEqual(h.calls.ends, [null]);
    assert.equal(h.socket.controls.sample(5000), null);
    h.advance(60_000);
    assert.equal(h.sockets.length, 1);
    h.socket.destroy();
});
