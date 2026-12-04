import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const primary = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:8000';
const peer = process.env.ROOM_PEER_URL;
assert.ok(peer && peer !== primary, 'A separate application server is required');

async function request(base, path, method = 'GET', token, expected = 200) {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(base + '/api/rooms' + path, {
        method,
        headers,
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, expected, method + ' ' + path + ' on ' + base);
    assert.match(response.headers.get('cache-control') ?? '', /(?:^|,\s*)no-store(?:,|$)/);
    if (expected === 200) return response.json();
}

async function authorize(base, channel, token, expected) {
    const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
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
const token = host.token;
try {
    assert.equal((await request(peer, path, 'GET', token)).role, 'host');
    await authorize(peer, host.room.channel, token, 200);
    await authorize(peer, host.room.channel, undefined, 403);
    const subscriptionResults = await Promise.all(
        Array.from({ length: 12 }, async (_, index) => {
            const response = await fetch((index % 2 ? peer : primary) + '/api/room-broadcast/auth', {
                method: 'POST',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    Authorization: 'Bearer ' + token,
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
    await authorize(peer, host.room.channel.replace(/\.[0-9a-f-]{36}\./, '.old-instance.'), token, 403);
    const members = path + '/members';
    const guests = await Promise.all(
        Array.from({ length: 4 }, (_, index) => request(index % 2 ? primary : peer, members, 'POST')),
    );
    assert.equal(new Set(guests.map((guest) => guest.room.own_id)).size, 4);
    for (const guest of guests) {
        await authorize(primary, guest.room.channel, guest.token, 200);
        await authorize(peer, host.room.channel, guest.token, 403);
        await authorize(peer, guest.room.channel, token, 403);
    }
    assert.equal(new Set(guests.map((guest) => guest.room.pair)).size, 4);
    assert.equal((await request(primary, path, 'GET', token)).pending.length, 4);
    await Promise.all(
        guests.map((guest, index) =>
            request(index % 2 ? peer : primary, members + '/' + guest.room.own_id + '/approval', 'POST', token),
        ),
    );
    const approved = await request(peer, path, 'GET', token);
    assert.equal(approved.players.length, 4);
    assert.equal(approved.pending.length, 0);
    for (const guest of guests) {
        const snapshot = await request(primary, path, 'GET', guest.token);
        assert.equal(snapshot.role, 'player');
        assert.equal(snapshot.players.length, 4);
    }
    await request(peer, path + '/admission', 'DELETE', guests[0].token);
    await request(primary, path, 'GET', guests[0].token, 404);
    await authorize(primary, guests[0].room.channel, guests[0].token, 403);
    assert.equal((await request(primary, path, 'GET', token)).players.length, 3);
    await request(peer, path + '/lock', 'POST', token);
    await request(primary, members, 'POST', undefined, 409);
    await request(primary, path, 'DELETE', token);
    await request(peer, path, 'GET', token, 404);
    await authorize(peer, host.room.channel, token, 403);
    for (const guest of guests) await request(peer, path, 'GET', guest.token, 404);
    console.log(
        'Two-server room test passed: shared state, concurrent admission/approval, revocation, lock and closure',
    );
} finally {
    await fetch(primary + '/api/rooms' + path, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
    });
}
