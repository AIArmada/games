import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { latencySummary, paceInputs } from './paced-inputs.mjs';
import { createFrameDecoder } from '../resources/js/features/rooms/room-frames.ts';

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

async function openFrames(base, suffix, admission, signal = AbortSignal.timeout(10000)) {
    const headers = { Accept: 'text/event-stream' };
    if (admission) Object.assign(headers, { 'X-Party-Admission': admission.channel, Cookie: admission.cookie });
    return fetch(base + '/api/rooms' + suffix, { headers, signal });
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
        const round = path + '/rounds/' + started.round.id + '/inputs/';
        await delay(Math.max(0, started.round.starts_at - started.server_now_ms) + 100);

        const latencies = [];
        const tapsPerPlayer = 8;
        const began = performance.now();
        await Promise.all(
            guests.map(async (guest, index) => {
                for (let sequence = 1; sequence <= tapsPerPlayer; sequence++) {
                    const sent = performance.now();
                    const ack = await request(
                        (index + sequence) % 2 ? primary : peer,
                        round + sequence + '/0',
                        'POST',
                        guest.auth,
                    );
                    latencies.push(performance.now() - sent);
                    assert.equal(ack.sequence, sequence);
                    assert.equal(ack.score, sequence);
                    if (sequence < tapsPerPlayer) await delay(75);
                }
            }),
        );
        const elapsed = performance.now() - began;
        const scored = await request(peer, path, 'GET', auth);
        assert.equal(scored.round.scores.length, guests.length);
        assert.ok(
            scored.round.scores.every((score) => score.score === tapsPerPlayer && score.sequence === tapsPerPlayer),
        );
        await request(primary, round + tapsPerPlayer + '/0', 'POST', guests[0].auth, 409);
        const replay = await request(peer, path, 'GET', auth);
        assert.deepEqual(replay.round.scores, scored.round.scores);

        const samples = latencies.toSorted((a, b) => a - b);
        const percentile = (fraction) => Math.round(samples[Math.ceil(fraction * samples.length) - 1] * 100) / 100;
        const metrics = {
            workload: 'one eight-player Fast Tap round, paced 75 ms, two app processes, synchronous Reverb',
            players: guests.length,
            acceptedInputs: samples.length,
            elapsedMs: Math.round(elapsed),
            requestLatencyMs: { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) },
            exactScorePerPlayer: tapsPerPlayer,
        };
        const output = process.env.BROWSER_ARTIFACTS ?? 'browser-artifacts';
        await mkdir(output, { recursive: true });
        await writeFile(join(output, 'room-load.json'), JSON.stringify(metrics, null, 2) + '\n');
        console.log('Bounded room scoring smoke: ' + JSON.stringify(metrics));

        await delay(Math.max(0, scored.round.ends_at - scored.server_now_ms) + 100);
        const rapid = await request(peer, path + '/rounds/fast-tap', 'POST', auth);
        const rapidInput = path + '/rounds/' + rapid.round.id + '/inputs/';
        const hz = 20;
        const ticks = 60;
        const start = performance.now() + Math.max(0, rapid.round.starts_at - rapid.server_now_ms) + 150;
        const reports = await Promise.all(
            guests.map((guest, index) =>
                paceInputs({
                    start,
                    hz,
                    ticks,
                    send: async (sequence) => {
                        const base = (index + sequence) % 2 ? primary : peer;
                        const response = await fetch(base + '/api/rooms' + rapidInput + sequence + '/0', {
                            method: 'POST',
                            headers: {
                                Accept: 'application/json',
                                'X-Party-Admission': guest.auth.channel,
                                Cookie: guest.auth.cookie,
                            },
                            signal: AbortSignal.timeout(10000),
                        });
                        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
                        if ([429, 503].includes(response.status)) {
                            await response.arrayBuffer();
                            return { status: response.status };
                        }
                        assert.equal(response.status, 200, 'Paced input must be accepted or explicitly backpressured');
                        const ack = await response.json();
                        assert.equal(ack.round, undefined);
                        assert.equal(ack.sequence, sequence);
                        assert.ok(ack.score >= 1 && ack.score <= sequence);
                        return { status: 200, score: { sequence: ack.sequence, score: ack.score } };
                    },
                }),
            ),
        );
        const rapidResult = await request(primary, path, 'GET', auth);
        const samplesRapid = reports.flatMap((report) => report.samples);
        for (const [index, report] of reports.entries()) {
            assert.equal(report.attempted + report.skipped, ticks);
            const own = rapidResult.round.scores.find((entry) => entry.id === guests[index].room.own_id);
            assert.ok(report.latest, 'Each player must commit at least one input');
            assert.equal(own.sequence, report.latest.sequence);
            assert.equal(own.score, report.latest.score);
        }
        const rapidMetrics = {
            workload:
                'Eight authenticated players, 20 Hz offered commands, one in flight per player, two app processes',
            players: guests.length,
            targetHzPerPlayer: hz,
            scheduledTicks: guests.length * ticks,
            attempted: samplesRapid.length,
            skipped: reports.reduce((sum, report) => sum + report.skipped, 0),
            accepted: samplesRapid.filter((sample) => sample.status === 200).length,
            throttled: samplesRapid.filter((sample) => sample.status === 429).length,
            unavailable: samplesRapid.filter((sample) => sample.status === 503).length,
            requestLatencyMs: latencySummary(samplesRapid.map((sample) => sample.latency)),
            schedulingLatenessMs: latencySummary(samplesRapid.map((sample) => sample.lateness)),
            playersCommittedScores: rapidResult.round.scores.map(({ number, score, sequence }) => ({
                number,
                score,
                sequence,
            })),
        };
        await writeFile(join(output, 'room-paced-inputs.json'), JSON.stringify(rapidMetrics, null, 2) + '\n');
        console.log('Paced input baseline: ' + JSON.stringify(rapidMetrics));

        const framePath = path + '/rounds/' + rapid.round.id + '/frames';
        const deniedFrame = await openFrames(primary, framePath);
        assert.equal(deniedFrame.status, 404);
        await deniedFrame.arrayBuffer();
        const wrongRound = await openFrames(primary, path + '/rounds/not-current/frames', guests[0].auth);
        assert.equal(wrongRound.status, 404);
        await wrongRound.arrayBuffer();
        const frameResponse = await openFrames(primary, framePath, guests[0].auth);
        assert.equal(frameResponse.status, 200);
        assert.match(frameResponse.headers.get('content-type') ?? '', /^text\/event-stream/);
        assert.match(frameResponse.headers.get('cache-control') ?? '', /no-store/);
        assert.equal(frameResponse.headers.get('x-accel-buffering'), 'no');
        const frameReader = frameResponse.body.getReader();
        const decoded = [];
        const frameDecoder = createFrameDecoder(
            (snapshot) => decoded.push(snapshot),
            () => {},
        );
        const utf8 = new TextDecoder();
        async function readFrameChunk() {
            const { done, value } = await frameReader.read();
            if (done) {
                frameDecoder.push(utf8.decode());
                frameDecoder.finish();
                return false;
            }
            frameDecoder.push(utf8.decode(value, { stream: true }));
            return true;
        }
        try {
            while (!decoded.length) assert.ok(await readFrameChunk(), 'Expected an authorized frame');
            assert.equal(decoded[0].channel, guests[0].auth.channel);
            assert.equal(decoded[0].role, 'player');
            assert.equal(decoded[0].round.id, rapid.round.id);
            assert.deepEqual(decoded[0].pending, []);
            const duplicate = await openFrames(peer, framePath, guests[0].auth);
            assert.equal(duplicate.status, 429, 'One reservation per admission and round across processes');
            await duplicate.arrayBuffer();
            await request(peer, path + '/admission', 'DELETE', guests[0].auth);
            const revokedAt = Date.now();
            while (await readFrameChunk()) {
                assert.ok(decoded.length < 100, 'Revoked stream must close promptly');
            }
            assert.ok(decoded.every((snapshot) => snapshot.server_now_ms <= revokedAt));
        } finally {
            await frameReader.cancel();
        }
        const revokedFrame = await openFrames(peer, framePath, guests[0].auth);
        assert.equal(revokedFrame.status, 404);
        await revokedFrame.arrayBuffer();
        console.log(
            'Authorized frame stream: cross-process duplicate denied, revoked stream closed, new stream denied',
        );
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
                rooms.map(async (room, roomIndex) => {
                    const snapshot = room.snapshot;
                    assert.equal(snapshot.playlist.current, roundIndex + 1);
                    assert.equal(snapshot.playlist.completed, roundIndex);
                    assert.ok(snapshot.playlist.scores.every((score) => score.points === roundIndex));
                    assert.ok(snapshot.round.scores.every((score) => score.score === 0 && score.sequence === 0));
                    const input = room.path + '/rounds/' + snapshot.round.id + '/inputs/';
                    await delay(Math.max(0, snapshot.round.starts_at - snapshot.server_now_ms) + 100);
                    await Promise.all(
                        room.guests.map(async (guest, playerIndex) => {
                            for (let sequence = 1; sequence <= taps; sequence++) {
                                const sent = performance.now();
                                const ack = await request(
                                    (roomIndex + playerIndex + sequence) % 2 ? primary : peer,
                                    input + sequence + '/0',
                                    'POST',
                                    guest.auth,
                                );
                                latencies.push(performance.now() - sent);
                                assert.equal(ack.score, sequence);
                                assert.equal(ack.sequence, sequence);
                                if (sequence < taps) await delay(75);
                            }
                        }),
                    );
                    const scored = await request(peer, room.path, 'GET', room.host.auth);
                    assert.ok(scored.round.scores.every((score) => score.score === taps && score.sequence === taps));
                    await request(primary, input + taps + '/0', 'POST', room.guests[0].auth, 409);

                    if (roundIndex + 1 < rounds) {
                        await delay(Math.max(0, scored.playlist.next_round_at - scored.server_now_ms) + 100);
                        room.snapshot = await request(primary, room.path, 'GET', room.host.auth);
                        assert.notEqual(room.snapshot.round.id, snapshot.round.id);
                        await request(peer, input + (taps + 1) + '/0', 'POST', room.guests[0].auth, 409);
                    } else {
                        await delay(Math.max(0, scored.round.ends_at - scored.server_now_ms) + 100);
                        room.snapshot = await request(primary, room.path, 'GET', room.host.auth);
                        assert.equal(room.snapshot.playlist.completed, rounds);
                        assert.ok(room.snapshot.playlist.scores.every((score) => score.points === rounds));
                        if (sustained) {
                            assert.equal(room.snapshot.playlist.finished, true);
                            assert.equal(room.snapshot.playlist.cancelled, false);
                            assert.equal(room.snapshot.playlist.next_round_at, null);
                            await request(peer, input + (taps + 1) + '/0', 'POST', room.guests[0].auth, 409);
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
            requestLatencyMs: { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) },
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

async function observeFrames(base, code, round, observer, signal) {
    const began = performance.now();
    const response = await openFrames(base, '/' + code + '/rounds/' + round.id + '/frames', observer.auth, signal);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream(?:;|$)/);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    const reader = response.body.getReader();
    const utf8 = new TextDecoder('utf-8', { fatal: true });
    let last = null;
    let frames = 0;
    let firstFrameMs = null;
    const activeTicks = new Set();
    let firstActiveAt = null;
    let lastActiveAt = null;
    const intervals = [];
    let receivedAt = null;
    const decoder = createFrameDecoder(
        (snapshot) => {
            const now = performance.now();
            assert.equal(snapshot.code, code);
            assert.equal(snapshot.channel, observer.auth.channel);
            assert.equal(snapshot.role, observer.role);
            assert.equal(snapshot.round.id, round.id);
            assert.equal(snapshot.round.game, 'pulse-dash');
            assert.ok(Number.isSafeInteger(snapshot.revision));
            assert.ok(Number.isSafeInteger(snapshot.server_now_ms));
            const tick = snapshot.round.data.tick;
            assert.ok(Number.isSafeInteger(tick) && tick >= 0 && tick <= snapshot.round.data.ticks);
            if (observer.role !== 'host') {
                assert.deepEqual(snapshot.pending, []);
                assert.deepEqual(snapshot.displays, []);
            }
            if (observer.role === 'display') assert.equal(snapshot.own_id, null);
            if (last) {
                assert.ok(snapshot.revision >= last.revision);
                assert.ok(snapshot.server_now_ms >= last.server_now_ms);
                assert.ok(tick >= last.round.data.tick);
                intervals.push(now - receivedAt);
            } else {
                firstFrameMs = Math.round(now - began);
            }
            if (snapshot.server_now_ms >= round.starts_at) {
                activeTicks.add(tick);
                firstActiveAt ??= now;
                lastActiveAt = now;
            }
            receivedAt = now;
            last = snapshot;
            assert.ok(++frames <= 400, 'Bounded frame stream must not exceed its lifetime/cadence');
        },
        () => {},
    );
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) {
                decoder.push(utf8.decode());
                decoder.finish();
                break;
            }
            decoder.push(utf8.decode(value, { stream: true }));
        }
        assert.ok(last && last.server_now_ms >= round.ends_at, 'Stream must deliver the final authoritative frame');
        assert.equal(last.round.data.tick, last.round.data.ticks);
        assert.ok(activeTicks.size >= 100, 'Concurrent delivery must exceed the four-Hz fallback cadence');
        return {
            finalScores: last.round.scores,
            metrics: {
                role: observer.role,
                server: base === primary ? 'primary' : 'peer',
                firstFrameMs,
                frames,
                distinctActiveTicks: activeTicks.size,
                firstActiveAtMs: Math.round(firstActiveAt),
                lastActiveAtMs: Math.round(lastActiveAt),
                frameIntervalMs: latencySummary(intervals),
            },
        };
    } finally {
        await reader.cancel().catch(() => {});
    }
}

async function continuousNetworkQualification(displayCount = 0) {
    const host = await request(primary, '', 'POST');
    const path = '/' + host.code;
    const profiles = [0, 40, 80, 150];
    const controller = new AbortController();
    let streams;
    try {
        const guests = [];
        for (const [index, delayMs] of profiles.entries()) {
            const base = index % 2 ? peer : primary;
            const guest = await request(base, path + '/members', 'POST');
            await request(base, path + '/members/' + guest.room.own_id + '/approval', 'POST', host.auth);
            guests.push({ ...guest, delayMs });
        }
        const displays = [];
        for (let index = 0; index < displayCount; index++) {
            const base = index % 2 ? peer : primary;
            const display = await request(base, path + '/displays', 'POST');
            await request(base, path + '/members/' + display.room.own_id + '/approval', 'POST', host.auth);
            displays.push(display);
        }
        const started = await request(peer, path + '/rounds/pulse-dash', 'POST', host.auth);
        assert.equal(started.players.length, profiles.length);
        assert.equal(started.displays.length, displayCount);
        for (const display of displays) {
            const snapshot = await request(primary, path, 'GET', display.auth);
            assert.equal(snapshot.role, 'display');
            assert.equal(snapshot.own_id, null);
            assert.deepEqual(snapshot.pending, []);
            assert.deepEqual(snapshot.displays, []);
        }
        assert.equal(started.round.data.tick_ms, 50);
        assert.equal(started.round.data.lease_ticks, 8);
        const leaseTicks = started.round.data.lease_ticks;
        const offset = started.round.data.offset;
        const start = performance.now() + Math.max(0, started.round.starts_at - started.server_now_ms) + 150;
        const ticks = 120;
        const observers = [
            { auth: host.auth, role: 'host' },
            ...guests.map((guest) => ({ auth: guest.auth, role: 'player' })),
            ...displays.map((display) => ({ auth: display.auth, role: 'display' })),
        ];
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]);
        streams = Promise.allSettled(
            observers.map((observer, index) =>
                observeFrames(index % 2 ? peer : primary, host.code, started.round, observer, signal),
            ),
        );
        if (displays.length) {
            await delay(Math.max(0, start - performance.now()));
            const active = await request(primary, path, 'GET', host.auth);
            assert.ok(active.server_now_ms >= active.round.starts_at && active.server_now_ms < active.round.ends_at);
            for (const display of displays) {
                await request(peer, path + '/rounds/' + started.round.id + '/inputs/1/1', 'POST', display.auth, 409);
            }
        }
        const reports = await Promise.all(
            guests.map((guest, index) =>
                paceInputs({
                    start,
                    hz: 20,
                    ticks,
                    send: async (sequence) => {
                        const elapsed = Math.max(0, performance.now() - start + 150);
                        const lane = (offset + Math.floor(elapsed / 1000)) % 3;
                        if (guest.delayMs) await delay(guest.delayMs);
                        const base = (index + sequence) % 2 ? primary : peer;
                        const response = await fetch(
                            base +
                                '/api/rooms' +
                                path +
                                '/rounds/' +
                                started.round.id +
                                '/inputs/' +
                                sequence +
                                '/' +
                                lane,
                            {
                                method: 'POST',
                                headers: {
                                    Accept: 'application/json',
                                    'X-Party-Admission': guest.auth.channel,
                                    Cookie: guest.auth.cookie,
                                },
                                signal: AbortSignal.timeout(10000),
                            },
                        );
                        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
                        let result;
                        if ([429, 503].includes(response.status)) {
                            await response.arrayBuffer();
                            result = { status: response.status };
                        } else {
                            assert.equal(response.status, 200);
                            const ack = await response.json();
                            assert.equal(ack.round, undefined);
                            assert.equal(ack.sequence, sequence);
                            assert.ok(ack.score >= 0);
                            result = { status: 200, score: { sequence: ack.sequence, score: ack.score } };
                        }
                        if (guest.delayMs) await delay(guest.delayMs);
                        return result;
                    },
                }),
            ),
        );
        const live = await request(primary, path, 'GET', host.auth);
        await delay(Math.max(0, live.round.ends_at - live.server_now_ms) + 100);
        const final = await request(peer, path, 'GET', host.auth);
        assert.ok(final.server_now_ms >= final.round.ends_at);
        assert.equal(final.round.data.tick, final.round.data.ticks);
        const delivery = await streams;
        const frameMeasurements = delivery.map((result) => {
            if (result.status === 'rejected') throw result.reason;
            assert.deepEqual(result.value.finalScores, final.round.scores);
            return result.value.metrics;
        });
        const measurements = [];
        for (const [index, report] of reports.entries()) {
            const guest = guests[index];
            assert.equal(report.attempted + report.skipped, ticks);
            assert.ok(report.latest, 'Every profile must commit input');
            const score = final.round.scores.find((entry) => entry.id === guest.room.own_id);
            assert.equal(score.sequence, report.latest.sequence);
            assert.ok(score.score >= report.latest.score && score.score <= final.round.data.ticks);
            assert.ok(score.score - report.latest.score <= leaseTicks, 'Expired steering lease cannot keep scoring');
            const personal = await request(primary, path, 'GET', guest.auth);
            assert.deepEqual(personal.round.scores, final.round.scores);
            await request(
                peer,
                path + '/rounds/' + started.round.id + '/inputs/' + (score.sequence + 1) + '/1',
                'POST',
                guest.auth,
                409,
            );
            measurements.push({
                injectedOneWayDelayMs: guest.delayMs,
                scheduled: ticks,
                attempted: report.attempted,
                skipped: report.skipped,
                accepted: report.samples.filter((sample) => sample.status === 200).length,
                throttled: report.samples.filter((sample) => sample.status === 429).length,
                unavailable: report.samples.filter((sample) => sample.status === 503).length,
                observedRoundTripMs: latencySummary(report.samples.map((sample) => sample.latency)),
                finalScore: score.score,
                finalSequence: score.sequence,
            });
        }
        return {
            workload: 'Four simultaneous Pulse Dash players following the same lane schedule, two hosted app processes',
            displays: displayCount,
            offeredHz: 20,
            syntheticDelay: true,
            leaseMs: leaseTicks * started.round.data.tick_ms,
            leaseExpiryVerified: true,
            finalConvergenceVerified: true,
            profiles: measurements,
            concurrentFrameStreams: frameMeasurements,
        };
    } finally {
        controller.abort();
        await streams;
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
        const observers = reports.flatMap((report) => report.concurrentFrameStreams);
        assert.equal(observers.length, 18);
        assert.equal(observers.filter((observer) => observer.role === 'display').length, 8);
        const overlapMs =
            Math.min(...observers.map((observer) => observer.lastActiveAtMs)) -
            Math.max(...observers.map((observer) => observer.firstActiveAtMs));
        assert.ok(overlapMs >= 8000, 'All 18 streams must overlap during active gameplay');
        const report = {
            profile: 'sustained',
            activeStreamOverlapMs: overlapMs,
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
if (suite === 'all' || suite === 'contracts') await roomContracts();
if (suite === 'all' || suite === 'network') await networkQualification();
if (suite === 'all' && process.env.ROOM_LOAD_PROFILE === 'sustained') await delay(61000);
if (suite === 'all' || suite === 'playlists') await multiRoomPlaylists();
