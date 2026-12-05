import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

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
    await request(peer, path + '/admission', 'DELETE', guests[0].auth);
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
