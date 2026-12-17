import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { latencySummary, paceInputs } from './paced-inputs.mjs';

const primary = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:8000';
const peer = process.env.ROOM_PEER_URL;
assert.ok(peer && peer !== primary, 'A separate application server is required');

async function request(base, path, method = 'GET', auth, expected = 200) {
    const headers = { Accept: 'application/json' };
    if (auth) Object.assign(headers, { 'X-Party-Admission': auth.channel, Cookie: auth.cookie });
    const response = await fetch(base + '/api/rooms' + path, {
        method,
        headers,
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, expected, method + ' ' + path + ' on ' + base);
    assert.match(response.headers.get('cache-control') ?? '', /(?:^|,\s*)no-store(?:,|$)/);
    if (expected === 200) {
        const body = await response.json();
        if (body?.room) {
            assert.equal(body.token, undefined);
            const cookie = response.headers.get('set-cookie');
            assert.match(cookie ?? '', /HttpOnly/i);
            assert.match(cookie ?? '', /SameSite=Strict/i);
            body.auth = { channel: body.room.channel, cookie: cookie.split(';')[0] };
        }
        return body;
    }
}

function roundSocket(base, code, round, auth, role, origin = base) {
    const url = new URL('/api/rooms/' + code + '/rounds/' + encodeURIComponent(round.id) + '/ws', base);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const headers = { Origin: new URL(origin).origin };
    if (auth) headers.Cookie = auth.cookie;
    const ws = new WebSocket(url, { protocols: auth ? [auth.channel] : [], headers });
    const state = { ws, messages: [], frames: [], snapshot: null, closed: null, failure: null, opened: false };
    ws.addEventListener('open', () => {
        state.opened = true;
    });
    ws.addEventListener('error', () => {
        state.failure ??= new Error('Room WebSocket connection failed');
    });
    ws.addEventListener('close', (event) => {
        state.closed = event.code;
    });
    ws.addEventListener('message', (event) => {
        try {
            assert.equal(typeof event.data, 'string');
            const message = JSON.parse(event.data);
            assert.ok(['welcome', 'frame', 'end', 'pong', 'ack'].includes(message.t));
            assert.ok(state.messages.length < 1024, 'Bounded round messages');
            state.messages.push(message);
            if (!['welcome', 'frame', 'end'].includes(message.t)) return;
            const snapshot = message.snapshot;
            assert.equal(snapshot.code, code);
            assert.equal(snapshot.channel, auth.channel);
            assert.equal(snapshot.role, role);
            assert.equal(snapshot.round.id, round.id);
            assert.equal(snapshot.round.game, round.game);
            assert.ok(Number.isSafeInteger(snapshot.server_now_ms));
            assert.ok(Number.isSafeInteger(snapshot.revision));
            if (role !== 'host') {
                assert.deepEqual(snapshot.pending, []);
                assert.deepEqual(snapshot.displays, []);
            }
            if (role === 'display') assert.equal(snapshot.own_id, null);
            if (state.snapshot) {
                assert.ok(snapshot.server_now_ms >= state.snapshot.server_now_ms, 'Server time must not regress');
                assert.ok(snapshot.revision >= state.snapshot.revision, 'Frame revision must not regress');
            }
            state.snapshot = snapshot;
            state.frames.push({ snapshot, at: performance.now(), t: message.t });
        } catch (error) {
            state.failure = error;
            ws.close();
        }
    });
    return state;
}

async function until(state, predicate, description, timeoutMs = 5000) {
    const deadline = performance.now() + timeoutMs;
    for (;;) {
        if (state.failure) throw state.failure;
        const result = predicate();
        if (result) return result;
        assert.equal(state.closed, null, description + ': socket closed before expected message');
        assert.ok(performance.now() < deadline, description + ': timeout');
        await delay(5);
    }
}

async function connectRound(base, code, round, auth, role, lastSeq) {
    const state = roundSocket(base, code, round, auth, role);
    try {
        await until(
            state,
            () => state.opened && state.messages.some((message) => message.t === 'welcome'),
            'Round welcome',
        );
        assert.equal(state.ws.protocol, auth.channel);
        if (lastSeq !== undefined) {
            const before = state.frames.length;
            state.ws.send(JSON.stringify({ t: 'resume', lastSeq }));
            await until(state, () => state.frames.length > before, 'Resume frame');
        }
        return state;
    } catch (error) {
        state.ws.close();
        throw error;
    }
}

async function closeRound(state) {
    if (!state || (!state.opened && state.failure)) return;
    if (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING) state.ws.close();
    const deadline = performance.now() + 3000;
    while (state.closed === null && performance.now() < deadline) await delay(10);
    assert.notEqual(state.closed, null, 'Socket close must settle');
}

async function expectDenied(base, code, round, auth, role, origin = base) {
    const state = roundSocket(base, code, round, auth, role, origin);
    try {
        const deadline = performance.now() + 5000;
        while (!state.failure && state.closed === null && !state.opened && performance.now() < deadline)
            await delay(10);
        assert.equal(state.opened, false, 'Unauthorized or duplicate upgrade must not succeed');
        assert.ok(state.failure || state.closed !== null, 'Denied upgrade must settle');
    } finally {
        await closeRound(state);
    }
}

async function sendInput(state, seq, value, expectAccepted = true) {
    assert.equal(state.ws.readyState, WebSocket.OPEN);
    const before = state.messages.length;
    state.ws.send(JSON.stringify({ t: 'input', seq, value }));
    const ack = await until(
        state,
        () => state.messages.slice(before).find((message) => message.t === 'ack' && message.seq === seq),
        'Input acknowledgement',
    );
    assert.equal(ack.accepted, expectAccepted, 'Unexpected input acceptance');
    return ack;
}

async function acceptedScore(state, sequence) {
    return until(
        state,
        () => {
            const own = state.snapshot?.round.scores.find((entry) => entry.id === state.snapshot.own_id);
            return own && own.sequence >= sequence ? own : null;
        },
        'Authoritative own sequence',
    );
}

async function terminalFrame(state, round) {
    const frame = await until(
        state,
        () => state.frames.find((entry) => entry.t === 'end'),
        'Authoritative terminal frame',
        Math.max(5000, round.ends_at - Date.now() + 5000),
    );
    assert.ok(frame.snapshot.server_now_ms >= round.ends_at);
    return frame.snapshot;
}

async function expectPolicyClosed(state, reason) {
    const deadline = performance.now() + 3000;
    while (state.closed === null && performance.now() < deadline) await delay(5);
    assert.notEqual(state.closed, null, reason + ': socket must close');
    assert.notEqual(state.closed, 1000, reason + ': must not report normal completion');
}

async function expectRevoked(state) {
    const deadline = performance.now() + 5000;
    while (state.closed === null && performance.now() < deadline) await delay(5);
    assert.equal(state.closed, 4403, 'Revoked admission must receive close code 4403');
}

async function openPlayers(host, round, guests) {
    const states = [];
    try {
        for (const [index, guest] of guests.entries()) {
            states.push(await connectRound(index % 2 ? peer : primary, host.code, round, guest.auth, 'player'));
        }
        return states;
    } catch (error) {
        await Promise.allSettled(states.map(closeRound));
        throw error;
    }
}

async function authorize(base, channel, auth, expected) {
    const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (auth) Object.assign(headers, { 'X-Party-Admission': auth.channel, Cookie: auth.cookie });
    const response = await fetch(base + '/api/room-broadcast/auth', {
        method: 'POST',
        headers,
        body: JSON.stringify({ socket_id: '1.2', channel_name: 'private-' + channel }),
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, expected);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    if (expected === 200) {
        const secret = process.env.REVERB_APP_SECRET;
        const key = process.env.REVERB_APP_KEY;
        assert.ok(secret && key);
        const signature = createHmac('sha256', secret)
            .update('1.2:private-' + channel)
            .digest('hex');
        assert.equal((await response.json()).auth, key + ':' + signature);
    }
}

async function roomContracts() {
    const crossOrigin = await fetch(primary + '/api/rooms', {
        method: 'POST',
        headers: { Accept: 'application/json', Origin: 'https://unrelated.example' },
    });
    assert.equal(crossOrigin.status, 403);
    assert.match(crossOrigin.headers.get('cache-control') ?? '', /no-store/);
    const oversized = await fetch(primary + '/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: 'x'.repeat(4096) }),
    });
    assert.equal(oversized.status, 413);

    const host = await request(primary, '', 'POST');
    const path = '/' + host.code;
    const auth = host.auth;
    try {
        assert.equal((await request(peer, path, 'GET', auth)).role, 'host');
        await authorize(peer, host.room.channel, auth, 200);
        await authorize(peer, host.room.channel, undefined, 403);
        const subscriptionResults = await Promise.all(
            Array.from({ length: 12 }, async (_, index) => {
                const response = await fetch((index % 2 ? peer : primary) + '/api/room-broadcast/auth', {
                    method: 'POST',
                    headers: {
                        Accept: 'application/json',
                        'Content-Type': 'application/json',
                        'X-Party-Admission': auth.channel,
                        Cookie: auth.cookie,
                    },
                    body: JSON.stringify({ socket_id: '1.2', channel_name: 'private-' + host.room.channel }),
                    signal: AbortSignal.timeout(10000),
                });
                assert.match(response.headers.get('cache-control') ?? '', /no-store/);
                if (response.status === 429) assert.ok(response.headers.get('retry-after'));
                return response.status;
            }),
        );
        assert.equal(subscriptionResults.filter((status) => status === 200).length, 11);
        assert.equal(subscriptionResults.filter((status) => status === 429).length, 1);
        await authorize(peer, host.room.channel.replace(/\.[0-9a-f-]{36}\./, '.old-instance.'), auth, 403);
        const members = path + '/members';
        const guests = await Promise.all(
            Array.from({ length: 8 }, (_, index) => request(index % 2 ? primary : peer, members, 'POST')),
        );
        assert.equal(new Set(guests.map((guest) => guest.room.own_id)).size, 8);
        for (const guest of guests) {
            await authorize(primary, guest.room.channel, guest.auth, 200);
            await authorize(peer, host.room.channel, guest.auth, 403);
            await authorize(peer, guest.room.channel, auth, 403);
        }
        assert.equal(new Set(guests.map((guest) => guest.room.pair)).size, 8);
        assert.equal((await request(primary, path, 'GET', auth)).pending.length, 8);
        await Promise.all(
            guests.map((guest, index) =>
                request(index % 2 ? peer : primary, members + '/' + guest.room.own_id + '/approval', 'POST', auth),
            ),
        );
        const approved = await request(peer, path, 'GET', auth);
        assert.equal(approved.players.length, 8);
        assert.equal(approved.pending.length, 0);
        for (const guest of guests) {
            const snapshot = await request(primary, path, 'GET', guest.auth);
            assert.equal(snapshot.role, 'player');
            assert.equal(snapshot.players.length, 8);
        }
        const started = await request(primary, path + '/rounds/fast-tap', 'POST', auth);
        assert.equal(started.round.scores.length, 8);
        const round = started.round;
        const players = await openPlayers(host, round, guests);
        const latencies = [];
        const tapsPerPlayer = 8;
        const began = performance.now();
        try {
            await delay(Math.max(0, round.starts_at - Date.now()) + 100);
            await Promise.all(
                players.map(async (state) => {
                    for (let sequence = 1; sequence <= tapsPerPlayer; sequence++) {
                        const sent = performance.now();
                        await sendInput(state, sequence, 0);
                        latencies.push(performance.now() - sent);
                        assert.equal((await acceptedScore(state, sequence)).score, sequence);
                        if (sequence < tapsPerPlayer) await delay(75);
                    }
                }),
            );
            await sendInput(players[0], tapsPerPlayer, 0, false);
            const finals = await Promise.all(players.map((state) => terminalFrame(state, round)));
            const scored = await request(peer, path, 'GET', auth);
            assert.ok(
                scored.round.scores.every((score) => score.score === tapsPerPlayer && score.sequence === tapsPerPlayer),
            );
            for (const final of finals) assert.deepEqual(final.round.scores, scored.round.scores);
        } finally {
            await Promise.allSettled(players.map(closeRound));
        }
        const output = process.env.BROWSER_ARTIFACTS ?? 'browser-artifacts';
        await mkdir(output, { recursive: true });
        const metrics = {
            workload: 'Eight-player Fast Tap, WebSocket commands, two app processes',
            players: guests.length,
            acceptedInputs: latencies.length,
            elapsedMs: Math.round(performance.now() - began),
            acknowledgementLatencyMs: latencySummary(latencies),
            exactScorePerPlayer: tapsPerPlayer,
        };
        await writeFile(join(output, 'room-load.json'), JSON.stringify(metrics, null, 2) + '\n');
        console.log('Bounded room scoring smoke: ' + JSON.stringify(metrics));

        const rapid = await request(peer, path + '/rounds/fast-tap', 'POST', auth);
        const rapidPlayers = await openPlayers(host, rapid.round, guests);
        try {
            await expectDenied(primary, host.code, rapid.round, undefined, 'player');
            await expectDenied(primary, host.code, { ...rapid.round, id: 'not-current' }, guests[0].auth, 'player');
            await expectDenied(peer, host.code, rapid.round, guests[0].auth, 'player');
            await expectDenied(primary, host.code, rapid.round, host.auth, 'host', 'https://unrelated.example');
            await request(primary, path + '/rounds/' + rapid.round.id + '/inputs/1/0', 'POST', guests[0].auth, 409);

            const oversizedSocket = await connectRound(primary, host.code, rapid.round, host.auth, 'host');
            try {
                oversizedSocket.ws.send(JSON.stringify({ t: 'ping', at: Date.now(), padding: 'x'.repeat(256) }));
                await expectPolicyClosed(oversizedSocket, 'Oversized WebSocket message');
            } finally {
                await closeRound(oversizedSocket);
            }
            await delay(100);
            const rateSocket = await connectRound(peer, host.code, rapid.round, host.auth, 'host');
            try {
                const before = rateSocket.messages.length;
                for (let index = 0; index < 61; index++) {
                    rateSocket.ws.send(JSON.stringify({ t: 'ping', at: Date.now() + index }));
                }
                await expectPolicyClosed(rateSocket, 'WebSocket message rate limit');
                assert.ok(rateSocket.messages.slice(before).filter((message) => message.t === 'pong').length <= 60);
            } finally {
                await closeRound(rateSocket);
            }

            const hz = 20;
            const ticks = 60;
            const start = performance.now() + Math.max(0, rapid.round.starts_at - Date.now()) + 150;
            const reports = await Promise.all(
                rapidPlayers.map((state) =>
                    paceInputs({
                        start,
                        hz,
                        ticks,
                        send: async (sequence) => {
                            await sendInput(state, sequence, 0);
                            const own = await acceptedScore(state, sequence);
                            return { status: 200, score: { sequence: own.sequence, score: own.score } };
                        },
                    }),
                ),
            );
            for (const report of reports) {
                assert.equal(report.attempted + report.skipped, ticks);
                assert.ok(report.latest, 'Each player must commit at least one input');
            }
            const samples = reports.flatMap((report) => report.samples);
            const rapidMetrics = {
                workload:
                    'Eight WebSocket players, 20 Hz offered commands, acknowledgement-paced baseline, two app processes',
                players: guests.length,
                targetHzPerPlayer: hz,
                scheduledTicks: guests.length * ticks,
                attempted: samples.length,
                skipped: reports.reduce((sum, report) => sum + report.skipped, 0),
                accepted: samples.length,
                acknowledgementLatencyMs: latencySummary(samples.map((sample) => sample.latency)),
                schedulingLatenessMs: latencySummary(samples.map((sample) => sample.lateness)),
                playersCommittedScores: reports.map((report, index) => ({ number: index + 1, ...report.latest })),
            };
            await writeFile(join(output, 'room-paced-inputs.json'), JSON.stringify(rapidMetrics, null, 2) + '\n');
            console.log('Paced WebSocket input baseline: ' + JSON.stringify(rapidMetrics));

            const revoked = rapidPlayers[0];
            await request(peer, path + '/admission', 'DELETE', guests[0].auth);
            await expectRevoked(revoked);
            await expectDenied(peer, host.code, rapid.round, guests[0].auth, 'player');
            console.log(
                'Authorized round socket: duplicate denied across processes, revoked socket closed 4403, new socket denied',
            );
        } finally {
            await Promise.allSettled(rapidPlayers.map(closeRound));
        }
        await request(primary, path, 'GET', guests[0].auth, 404);
        await authorize(primary, guests[0].room.channel, guests[0].auth, 403);
        assert.equal((await request(primary, path, 'GET', auth)).players.length, 7);
        await request(peer, path + '/lock', 'POST', auth);
        await request(primary, members, 'POST', undefined, 409);
        await request(primary, path, 'DELETE', auth);
        await request(peer, path, 'GET', auth, 404);
        await authorize(peer, host.room.channel, auth, 403);
        for (const guest of guests) await request(peer, path, 'GET', guest.auth, 404);
        console.log(
            'Two-server room test passed: shared state, eight simultaneous admissions/approvals, revocation, lock and closure',
        );
    } finally {
        await fetch(primary + '/api/rooms' + path, {
            method: 'DELETE',
            headers: { 'X-Party-Admission': auth.channel, Cookie: auth.cookie, Accept: 'application/json' },
            signal: AbortSignal.timeout(10000),
        });
    }
}

async function displayAdmissionContracts() {
    const host = await request(primary, '', 'POST');
    const path = '/' + host.code;
    const states = [];
    try {
        const player = await request(peer, path + '/members', 'POST');
        await request(primary, path + '/members/' + player.room.own_id + '/approval', 'POST', host.auth);
        const display = await request(primary, path + '/displays', 'POST');
        await request(peer, path + '/members/' + display.room.own_id + '/approval', 'POST', host.auth);

        await authorize(primary, display.room.channel, display.auth, 200);
        await authorize(peer, display.room.channel, display.auth, 200);
        await authorize(primary, host.room.channel, display.auth, 403);
        await authorize(peer, player.room.channel, display.auth, 403);
        await authorize(primary, display.room.channel, host.auth, 403);
        await authorize(peer, display.room.channel, player.auth, 403);

        const hostView = await request(peer, path, 'GET', host.auth);
        assert.deepEqual(hostView.pending, []);
        assert.deepEqual(hostView.displays, [{ id: display.room.own_id }]);
        const playerView = await request(primary, path, 'GET', player.auth);
        assert.equal(playerView.role, 'player');
        assert.deepEqual(playerView.pending, []);
        assert.deepEqual(playerView.displays, []);
        const displayView = await request(peer, path, 'GET', display.auth);
        assert.equal(displayView.role, 'display');
        assert.equal(displayView.own_id, null);
        assert.deepEqual(displayView.pending, []);
        assert.deepEqual(displayView.displays, []);
        assert.deepEqual(
            displayView.players.map((entry) => entry.id),
            [player.room.own_id],
        );

        const started = await request(primary, path + '/rounds/fast-tap', 'POST', host.auth);
        const round = started.round;
        assert.equal(round.scores.length, 1);
        assert.equal(round.scores[0].id, player.room.own_id);
        assert.equal(round.scores[0].score, 0);
        assert.equal(round.scores[0].sequence, 0);

        const hostState = await connectRound(primary, host.code, round, host.auth, 'host');
        states.push(hostState);
        const playerState = await connectRound(peer, host.code, round, player.auth, 'player');
        states.push(playerState);
        let displayState = await connectRound(primary, host.code, round, display.auth, 'display');
        states.push(displayState);

        await delay(Math.max(0, round.starts_at - Date.now()) + 100);
        await sendInput(playerState, 1, 0);
        assert.equal((await acceptedScore(playerState, 1)).score, 1);
        const seenByDisplay = await until(
            displayState,
            () => {
                const score = displayState.snapshot?.round.scores.find((entry) => entry.id === player.room.own_id);
                return score && score.sequence >= 1 ? score : null;
            },
            'Display receives the player score',
        );
        assert.equal(seenByDisplay.score, 1);
        await until(
            hostState,
            () =>
                hostState.snapshot?.round.scores.some(
                    (entry) => entry.id === player.room.own_id && entry.sequence >= 1,
                ),
            'Host receives the player score',
        );

        await closeRound(displayState);
        const hostFramesAfterClose = hostState.frames.length;
        await until(
            hostState,
            () => hostState.frames.length > hostFramesAfterClose,
            'Host live frame after display close',
        );
        displayState = await connectRound(peer, host.code, round, display.auth, 'display');
        states.push(displayState);

        const reconnectedScore = await until(
            displayState,
            () => {
                const score = displayState.snapshot?.round.scores.find((entry) => entry.id === player.room.own_id);
                return score && score.sequence === 1 && score.score === 1 ? score : null;
            },
            'Reconnected display receives the live player score',
        );
        assert.equal(reconnectedScore.score, 1);
        assert.deepEqual(displayState.snapshot.round.scores, hostState.snapshot.round.scores);
        assert.deepEqual(displayState.snapshot.round.scores, playerState.snapshot.round.scores);
        assert.equal(displayState.snapshot.role, 'display');
        assert.equal(displayState.snapshot.own_id, null);
        assert.deepEqual(displayState.snapshot.pending, []);
        assert.deepEqual(displayState.snapshot.displays, []);

        assert.ok(Date.now() < round.ends_at, 'Display revocation must occur during the active round');
        await request(peer, path + '/members/' + display.room.own_id, 'DELETE', host.auth);
        await expectRevoked(displayState);
        await expectDenied(peer, host.code, round, display.auth, 'display');
        await request(primary, path, 'GET', display.auth, 404);
        await request(peer, path + '/results', 'GET', display.auth, 404);
        await authorize(primary, display.room.channel, display.auth, 403);
        await authorize(peer, display.room.channel, display.auth, 403);

        await sendInput(playerState, 2, 0);
        assert.equal((await acceptedScore(playerState, 2)).score, 2);
        await until(
            hostState,
            () =>
                hostState.snapshot?.round.scores.some(
                    (entry) => entry.id === player.room.own_id && entry.sequence >= 2,
                ),
            'Host receives gameplay after display revocation',
        );

        const finals = await Promise.all([terminalFrame(hostState, round), terminalFrame(playerState, round)]);
        const final = await request(peer, path, 'GET', host.auth);
        assert.ok(final.completed_round, 'Canonical terminal result must exist');
        for (const terminal of finals) {
            assert.deepEqual(terminal.round.scores, final.round.scores);
            assert.deepEqual(terminal.completed_round, final.completed_round);
        }
        const finalScore = final.round.scores.find((entry) => entry.id === player.room.own_id);
        assert.equal(finalScore.sequence, 2);
        assert.equal(finalScore.score, 2);
        const playerFinal = await request(primary, path, 'GET', player.auth);
        assert.equal(playerFinal.role, 'player');
        assert.deepEqual(playerFinal.pending, []);
        assert.deepEqual(playerFinal.displays, []);
        assert.deepEqual(playerFinal.round.scores, final.round.scores);
        assert.deepEqual(playerFinal.completed_round, final.completed_round);
        const results = await request(primary, path + '/results', 'GET', host.auth);
        assert.deepEqual(results.at(-1), final.completed_round);
        console.log(
            'Read-only display admission passed: cross-process Fast Tap, reconnect, revocation 4403 and terminal convergence',
        );
    } finally {
        await Promise.allSettled(states.map(closeRound));
        await request(primary, path, 'DELETE', host.auth);
    }
}

async function activePlaylistCancellation() {
    const host = await request(primary, '', 'POST');
    const path = '/' + host.code;
    const states = [];
    try {
        const guest = await request(peer, path + '/members', 'POST');
        await request(primary, path + '/members/' + guest.room.own_id + '/approval', 'POST', host.auth);
        const display = await request(primary, path + '/displays', 'POST');
        await request(peer, path + '/members/' + display.room.own_id + '/approval', 'POST', host.auth);
        const started = await request(primary, path + '/playlist/1/5/fast-tap', 'POST', host.auth);
        const round = started.round;
        const observers = [
            { base: primary, admission: host, role: 'host' },
            { base: peer, admission: guest, role: 'player' },
            { base: primary, admission: display, role: 'display' },
        ];
        for (const { base, admission, role } of observers) {
            states.push(await connectRound(base, host.code, round, admission.auth, role));
        }
        await delay(Math.max(0, round.starts_at - Date.now()) + 100);
        await sendInput(states[1], 1, 0);
        await Promise.all(
            states.map((state) =>
                until(
                    state,
                    () =>
                        state.snapshot?.round.scores.some(
                            (score) => score.id === guest.room.own_id && score.sequence === 1,
                        ),
                    'Input visible before cancellation',
                ),
            ),
        );
        assert.ok(Date.now() < round.ends_at, 'Cancellation must occur during gameplay');
        const stopped = await request(peer, path + '/playlist', 'DELETE', host.auth);
        assert.equal(stopped.playlist.cancelled, true);
        assert.equal(stopped.round, null);
        assert.equal(stopped.completed_round, null);
        await Promise.all(
            states.map(async (state) => {
                await until(state, () => state.closed !== null, 'Cancelled round close');
                assert.equal(state.closed, 4409, 'Round cancellation must not revoke the admission');
                assert.ok(!state.frames.some((frame) => frame.t === 'end'), 'Cancelled round has no terminal result');
                assert.ok(stopped.revision > state.snapshot.revision, 'Canonical cancellation outranks live frames');
            }),
        );
        for (const { base, admission, role } of observers) {
            const snapshot = await request(base, path, 'GET', admission.auth);
            assert.equal(snapshot.channel, admission.auth.channel);
            assert.equal(snapshot.role, role);
            assert.equal(snapshot.playlist.cancelled, true);
            assert.equal(snapshot.round, null);
            assert.equal(snapshot.completed_round, null);
            assert.equal(snapshot.revision, stopped.revision);
            await expectDenied(base, host.code, round, admission.auth, role);
        }
        console.log('Active playlist cancellation passed: both processes, all admissions retained, close 4409');
    } finally {
        await Promise.allSettled(states.map(closeRound));
        await request(primary, path, 'DELETE', host.auth);
    }
}

async function multiRoomPlaylists() {
    const rooms = [];
    const latencies = [];
    const sustained = process.env.ROOM_LOAD_PROFILE === 'sustained';
    const roomCount = sustained ? 6 : 3;
    const playersPerRoom = sustained ? 4 : 3;
    const rounds = sustained ? 16 : 3;
    const taps = 8;
    const startedAt = performance.now();

    try {
        for (let index = 0; index < roomCount; index++) {
            const host = await request(index % 2 ? peer : primary, '', 'POST');
            rooms.push({ path: '/' + host.code, host, guests: [], snapshot: null });
        }
        assert.equal(new Set(rooms.map((room) => room.host.code)).size, roomCount);

        for (const [index, room] of rooms.entries()) {
            if (sustained && index === 2) await delay(61000);
            room.guests = await Promise.all(
                Array.from({ length: playersPerRoom }, (_, player) =>
                    request((index + player) % 2 ? peer : primary, room.path + '/members', 'POST'),
                ),
            );
            await Promise.all(
                room.guests.map((guest, player) =>
                    request(
                        (index + player) % 2 ? primary : peer,
                        room.path + '/members/' + guest.room.own_id + '/approval',
                        'POST',
                        room.host.auth,
                    ),
                ),
            );
            const roster = await request(peer, room.path, 'GET', room.host.auth);
            assert.deepEqual(
                new Set(roster.players.map((player) => player.id)),
                new Set(room.guests.map((guest) => guest.room.own_id)),
            );
        }

        for (const [index, room] of rooms.entries()) {
            const other = rooms[(index + 1) % rooms.length];
            await request(peer, room.path, 'GET', other.host.auth, 404);
            await request(primary, room.path, 'GET', other.guests[0].auth, 404);
        }

        await Promise.all(
            rooms.map(async (room, index) => {
                room.snapshot = await request(
                    index % 2 ? peer : primary,
                    room.path + '/playlist/5/5/fast-tap',
                    'POST',
                    room.host.auth,
                );
                assert.equal(room.snapshot.playlist.games.length, 16);
                assert.equal(room.snapshot.round.scores.length, playersPerRoom);
            }),
        );

        const gameplayAt = performance.now();
        for (let roundIndex = 0; roundIndex < rounds; roundIndex++) {
            await Promise.all(
                rooms.map(async (room) => {
                    const snapshot = room.snapshot;
                    assert.equal(snapshot.playlist.current, roundIndex + 1);
                    assert.equal(snapshot.playlist.completed, roundIndex);
                    assert.ok(snapshot.playlist.scores.every((score) => score.points === roundIndex));
                    assert.ok(snapshot.round.scores.every((score) => score.score === 0 && score.sequence === 0));
                    const states = await openPlayers(room.host, snapshot.round, room.guests);
                    let scored;
                    try {
                        await delay(Math.max(0, snapshot.round.starts_at - Date.now()) + 100);
                        await Promise.all(
                            states.map(async (state) => {
                                for (let sequence = 1; sequence <= taps; sequence++) {
                                    const sent = performance.now();
                                    await sendInput(state, sequence, 0);
                                    latencies.push(performance.now() - sent);
                                    assert.equal((await acceptedScore(state, sequence)).score, sequence);
                                    if (sequence < taps) await delay(75);
                                }
                            }),
                        );
                        await sendInput(states[0], taps, 0, false);
                        const finals = await Promise.all(states.map((state) => terminalFrame(state, snapshot.round)));
                        scored = await request(peer, room.path, 'GET', room.host.auth);
                        assert.ok(
                            scored.round.scores.every((score) => score.score === taps && score.sequence === taps),
                        );
                        for (const final of finals) assert.deepEqual(final.round.scores, scored.round.scores);
                    } finally {
                        await Promise.allSettled(states.map(closeRound));
                    }

                    if (roundIndex + 1 < rounds) {
                        await delay(Math.max(0, scored.playlist.next_round_at - scored.server_now_ms) + 100);
                        room.snapshot = await request(primary, room.path, 'GET', room.host.auth);
                        assert.notEqual(room.snapshot.round.id, snapshot.round.id);
                        await expectDenied(peer, room.host.code, snapshot.round, room.guests[0].auth, 'player');
                    } else {
                        await delay(Math.max(0, scored.round.ends_at - scored.server_now_ms) + 100);
                        room.snapshot = await request(primary, room.path, 'GET', room.host.auth);
                        assert.equal(room.snapshot.playlist.completed, rounds);
                        assert.ok(room.snapshot.playlist.scores.every((score) => score.points === rounds));
                        if (sustained) {
                            assert.equal(room.snapshot.playlist.finished, true);
                            assert.equal(room.snapshot.playlist.cancelled, false);
                            assert.equal(room.snapshot.playlist.next_round_at, null);
                            await expectDenied(peer, room.host.code, snapshot.round, room.guests[0].auth, 'player');
                            const final = await request(peer, room.path, 'GET', room.host.auth);
                            assert.deepEqual(final.playlist, room.snapshot.playlist);
                        } else {
                            const stopped = await request(peer, room.path + '/playlist', 'DELETE', room.host.auth);
                            assert.equal(stopped.playlist.cancelled, true);
                            assert.equal(stopped.playlist.completed, rounds);
                            assert.deepEqual(stopped.playlist.scores, room.snapshot.playlist.scores);
                            assert.equal(stopped.round, null);
                        }
                    }
                }),
            );
        }

        const samples = latencies.toSorted((a, b) => a - b);
        assert.equal(samples.length, roomCount * playersPerRoom * rounds * taps);
        const percentile = (fraction) => Math.round(samples[Math.ceil(fraction * samples.length) - 1] * 100) / 100;
        const metrics = {
            workload: 'Concurrent Fast Tap playlists across two app processes',
            profile: sustained ? 'sustained' : 'smoke',
            naturalCompletion: sustained,
            rooms: roomCount,
            players: roomCount * playersPerRoom,
            plannedRoundsPerRoom: 16,
            completedRoundsPerRoom: rounds,
            acceptedInputs: samples.length,
            exactScorePerPlayerPerRound: taps,
            exactPlaylistPointsPerPlayer: rounds,
            gameplayElapsedMs: Math.round(performance.now() - gameplayAt),
            totalElapsedMs: Math.round(performance.now() - startedAt),
            acknowledgementLatencyMs: { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) },
            crossRoomIsolation: true,
            staleInputsRejected: true,
        };
        const output = process.env.BROWSER_ARTIFACTS ?? 'browser-artifacts';
        await mkdir(output, { recursive: true });
        await writeFile(
            join(output, sustained ? 'room-sustained.json' : 'room-multiload.json'),
            JSON.stringify(metrics, null, 2) + '\n',
        );
        console.log('Concurrent playlist load passed: ' + JSON.stringify(metrics));
    } finally {
        await Promise.allSettled(rooms.map((room) => request(primary, room.path, 'DELETE', room.host.auth)));
    }
}

function frameMetrics(states, round, role, base, began) {
    const frames = states.flatMap((state) => state.frames).sort((a, b) => a.at - b.at);
    const active = frames.filter(({ snapshot }) => snapshot.server_now_ms >= round.starts_at);
    const ticks = active.map(({ snapshot }) => snapshot.round.data.tick);
    assert.ok(ticks.every((tick) => Number.isSafeInteger(tick) && tick >= 0 && tick <= round.data.ticks));
    assert.ok(
        ticks.every((tick, index) => index === 0 || tick >= ticks[index - 1]),
        'Active ticks must not regress',
    );
    const distinctActiveTicks = new Set(ticks).size;
    assert.ok(distinctActiveTicks >= 100, 'Live frame delivery must exceed the former 4 Hz cadence');
    return {
        role,
        server: base === primary ? 'primary' : 'peer',
        firstFrameMs: Math.round(frames[0].at - began),
        frames: frames.length,
        distinctActiveTicks,
        firstActiveAtMs: Math.round(active[0].at),
        lastActiveAtMs: Math.round(active.at(-1).at),
        frameIntervalMs: latencySummary(frames.slice(1).map((frame, index) => frame.at - frames[index].at)),
    };
}

async function denyRoleInput(state) {
    const before = state.messages.length;
    state.ws.send(JSON.stringify({ t: 'input', seq: 1, value: 1 }));
    const deadline = performance.now() + 5000;
    for (;;) {
        const ack = state.messages.slice(before).find((message) => message.t === 'ack' && message.seq === 1);
        if (ack) {
            assert.equal(ack.accepted, false, 'Read-only role cannot submit input');
            return;
        }
        if (state.closed !== null) {
            assert.notEqual(state.closed, 1000, 'Unauthorized input must be denied');
            return;
        }
        assert.ok(performance.now() < deadline, 'Read-only input denial must settle');
        await delay(5);
    }
}

async function offeredProfile(observer, round, start, reconnect) {
    const samples = [];
    const pending = [];
    let failure;
    const ticks = 120;
    let seq = 0;
    let skipped = 0;
    for (let tick = 0; tick < ticks; tick++) {
        if (reconnect && tick === 60) {
            await Promise.all(pending.splice(0));
            if (failure) throw failure;
            const lastSeq = observer.current.snapshot.round.scores.find(
                (score) => score.id === observer.guest.room.own_id,
            ).sequence;
            await closeRound(observer.current);
            await delay(50);
            observer.current = await connectRound(
                observer.base === primary ? peer : primary,
                observer.code,
                round,
                observer.guest.auth,
                'player',
                lastSeq,
            );
            observer.states.push(observer.current);
            seq = Math.max(seq, lastSeq);
        }
        const scheduled = start + tick * 50;
        await delay(Math.max(0, scheduled - performance.now()));
        if (performance.now() >= scheduled + 50) {
            skipped++;
            continue;
        }
        const state = observer.current;
        const value = (round.data.offset + Math.floor((tick * 50 + 150) / 1000)) % 3;
        const sequence = ++seq;
        const sent = performance.now();
        pending.push(
            (async () => {
                const oneWay = observer.rtt / 2;
                if (oneWay) await delay(oneWay);
                await sendInput(state, sequence, value);
                if (oneWay) await delay(oneWay);
                samples.push({ sequence, latency: performance.now() - sent });
            })().catch((error) => {
                failure ??= error;
            }),
        );
    }
    await Promise.all(pending);
    if (failure) throw failure;
    const own = await acceptedScore(observer.current, seq);
    assert.equal(samples.length + skipped, ticks);
    assert.ok(samples.length > 0);
    return {
        injectedRoundTripMs: observer.rtt,
        scheduled: ticks,
        attempted: samples.length,
        skipped,
        accepted: samples.length,
        observedRoundTripMs: latencySummary(samples.map((sample) => sample.latency)),
        lastSentSequence: seq,
        lastObservedScore: own.score,
        reconnected: observer.states.length > 1,
    };
}

async function continuousNetworkQualification(displayCount = 0) {
    const host = await request(primary, '', 'POST');
    const path = '/' + host.code;
    const profiles = [0, 40, 80, 150];
    const observers = [];
    const fullRoom = displayCount > 0;
    const began = performance.now();
    try {
        const guests = [];
        for (const [index, rtt] of profiles.entries()) {
            const base = index % 2 ? peer : primary;
            const guest = await request(base, path + '/members', 'POST');
            await request(base, path + '/members/' + guest.room.own_id + '/approval', 'POST', host.auth);
            guests.push({ guest, rtt, base });
        }
        const displays = [];
        for (let index = 0; index < displayCount; index++) {
            const base = index % 2 ? peer : primary;
            const display = await request(base, path + '/displays', 'POST');
            await request(base, path + '/members/' + display.room.own_id + '/approval', 'POST', host.auth);
            displays.push({ guest: display, base });
        }
        const started = await request(peer, path + '/rounds/pulse-dash', 'POST', host.auth);
        assert.equal(started.players.length, profiles.length);
        assert.equal(started.displays.length, displayCount);
        const round = started.round;
        assert.equal(round.data.tick_ms, 50);
        assert.equal(round.data.lease_ticks, 8);
        for (const entry of [
            { guest: host, base: primary, role: 'host' },
            ...guests.map((guest) => ({ ...guest, role: 'player' })),
            ...displays.map((display) => ({ ...display, role: 'display' })),
        ]) {
            const current = await connectRound(entry.base, host.code, round, entry.guest.auth, entry.role);
            observers.push({ ...entry, code: host.code, current, states: [current] });
        }
        const hostState = observers[0].current;
        const pingAt = Date.now();
        hostState.ws.send(JSON.stringify({ t: 'ping', at: pingAt }));
        const pong = await until(
            hostState,
            () => hostState.messages.find((message) => message.t === 'pong' && message.at === pingAt),
            'Clock synchronization',
        );
        assert.ok(Number.isSafeInteger(pong.server_now_ms));
        const players = observers.filter((observer) => observer.role === 'player');
        const start = performance.now() + Math.max(0, round.starts_at - Date.now()) + 150;
        await delay(Math.max(0, start - performance.now()));
        const denial = observers
            .filter((observer) => observer.role !== 'player')
            .map((observer) => denyRoleInput(observer.current));
        await Promise.all(denial);
        for (const observer of observers.filter((entry) => entry.role !== 'player')) {
            if (observer.current.closed !== null) {
                observer.current = await connectRound(
                    observer.base,
                    host.code,
                    round,
                    observer.guest.auth,
                    observer.role,
                );
                observer.states.push(observer.current);
            }
        }
        // Ack isolation: one player's rejected input must never surface as an ack on any other
        // socket (host, display, or another player), across both app processes.
        {
            const sender = players[0];
            const others = observers.filter((observer) => observer !== sender);
            const offsets = new Map(
                others.map((observer) => [
                    observer,
                    { messages: observer.current.messages.length, frames: observer.current.frames.length },
                ]),
            );
            await sendInput(sender.current, 999, 99, false);
            await Promise.all(
                others.map((observer) => {
                    const state = observer.current;
                    const offset = offsets.get(observer);
                    return until(state, () => state.frames.length > offset.frames, 'Ack isolation observer frame');
                }),
            );
            await delay(150);
            for (const observer of others) {
                const state = observer.current;
                const offset = offsets.get(observer);
                const leaked = state.messages
                    .slice(offset.messages)
                    .some((message) => message.t === 'ack' && message.seq === 999);
                assert.ok(!leaked, `Ack isolation violated for role ${observer.role}: received another player's ack`);
            }
        }
        const gameplayStart = performance.now() + 100;
        const measurements = await Promise.all(
            players.map((player, index) => offeredProfile(player, round, gameplayStart, !fullRoom && index === 1)),
        );

        let revoked = null;
        if (!fullRoom) {
            revoked = players[3];
            assert.ok(Date.now() < round.ends_at, 'Revocation must occur during the active round');
            await request(peer, path + '/members/' + revoked.guest.room.own_id, 'DELETE', host.auth);
            await expectRevoked(revoked.current);
            await expectDenied(peer, host.code, round, revoked.guest.auth, 'player');
        }

        const surviving = observers.filter((observer) => observer !== revoked);
        const finals = await Promise.all(surviving.map((observer) => terminalFrame(observer.current, round)));
        const final = await request(peer, path, 'GET', host.auth);
        assert.ok(final.server_now_ms >= round.ends_at);
        assert.equal(final.round.data.tick, final.round.data.ticks);
        for (const terminal of finals) {
            assert.deepEqual(terminal.round.scores, final.round.scores);
            assert.deepEqual(terminal.completed_round, final.completed_round);
        }
        assert.ok(final.completed_round, 'Terminal result must be committed');
        const results = await request(primary, path + '/results', 'GET', host.auth);
        assert.deepEqual(results.at(-1), final.completed_round);
        const frameMeasurements = surviving.map((observer) =>
            frameMetrics(observer.states, round, observer.role, observer.base, began),
        );
        if (revoked) {
            assert.equal(revoked.current.closed, 4403);
            assert.ok(measurements[1].reconnected);
            await request(primary, path, 'GET', revoked.guest.auth, 404);
        }
        for (const [index, player] of players.entries()) {
            const score = final.round.scores.find((entry) => entry.id === player.guest.room.own_id);
            assert.ok(score);
            assert.equal(score.sequence, measurements[index].lastSentSequence);
            assert.ok(score.score >= measurements[index].lastObservedScore && score.score <= final.round.data.ticks);
            assert.ok(
                score.score - measurements[index].lastObservedScore <= round.data.lease_ticks,
                'Expired steering lease cannot keep scoring',
            );
            if (player !== revoked) {
                const personal = await request(primary, path, 'GET', player.guest.auth);
                assert.deepEqual(personal.round.scores, final.round.scores);
            }
            measurements[index].finalScore = score.score;
            measurements[index].finalSequence = score.sequence;
        }
        return {
            workload: 'Four simultaneous Pulse Dash players over round WebSockets, two app processes',
            displays: displayCount,
            offeredHz: 20,
            syntheticDelay:
                'Application-level delay on send and acknowledgement observation, half the listed RTT each way',
            leaseMs: round.data.lease_ticks * round.data.tick_ms,
            finalConvergenceVerified: true,
            revokedGuestCloseCode: revoked?.current.closed ?? null,
            reconnectVerified: measurements.some((measurement) => measurement.reconnected),
            profiles: measurements,
            concurrentSockets: frameMeasurements,
        };
    } finally {
        await Promise.allSettled(observers.flatMap((observer) => observer.states).map(closeRound));
        await request(primary, path, 'DELETE', host.auth);
    }
}

async function networkQualification() {
    const pulseOutput = process.env.BROWSER_ARTIFACTS ?? 'browser-artifacts';
    await mkdir(pulseOutput, { recursive: true });
    const pulseReport = await continuousNetworkQualification();
    await writeFile(join(pulseOutput, 'pulse-network-qualification.json'), JSON.stringify(pulseReport, null, 2) + '\n');
    console.log('Pulse Dash network qualification: ' + JSON.stringify(pulseReport));

    if (process.env.ROOM_LOAD_PROFILE === 'sustained') {
        await delay(61000);
        const began = performance.now();
        const results = await Promise.allSettled([
            continuousNetworkQualification(4),
            continuousNetworkQualification(4),
        ]);
        const reports = results.map((result) => {
            if (result.status === 'rejected') throw result.reason;
            return result.value;
        });
        const observers = reports.flatMap((report) => report.concurrentSockets);
        assert.equal(observers.length, 18);
        assert.equal(observers.filter((observer) => observer.role === 'display').length, 8);
        const overlapMs =
            Math.min(...observers.map((observer) => observer.lastActiveAtMs)) -
            Math.max(...observers.map((observer) => observer.firstActiveAtMs));
        assert.ok(overlapMs >= 8000, 'All 18 sockets must overlap during active gameplay');
        const report = {
            profile: 'sustained',
            activeSocketOverlapMs: overlapMs,
            rooms: reports,
            observers: observers.length,
            elapsedMs: Math.round(performance.now() - began),
        };
        await writeFile(
            join(pulseOutput, 'pulse-multiroom-qualification.json'),
            JSON.stringify(report, null, 2) + '\n',
        );
        console.log('Concurrent Pulse Dash rooms: ' + JSON.stringify(report));
    }
}

const suite = process.argv[2] ?? 'all';
assert.ok(['all', 'contracts', 'network', 'playlists'].includes(suite), 'Unknown shared room test suite: ' + suite);
if (suite === 'all' || suite === 'contracts') {
    await roomContracts();
    await displayAdmissionContracts();
    await activePlaylistCancellation();
}
if (suite === 'all' || suite === 'network') await networkQualification();
if (suite === 'all' && process.env.ROOM_LOAD_PROFILE === 'sustained') await delay(61000);
if (suite === 'all' || suite === 'playlists') await multiRoomPlaylists();
