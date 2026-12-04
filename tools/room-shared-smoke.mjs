import assert from 'node:assert/strict';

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

const host = await request(primary, '', 'POST');
const path = '/' + host.code;
const token = host.token;
try {
    assert.equal((await request(peer, path, 'GET', token)).role, 'host');
    const members = path + '/members';
    const guests = await Promise.all(
        Array.from({ length: 4 }, (_, index) => request(index % 2 ? primary : peer, members, 'POST')),
    );
    assert.equal(new Set(guests.map((guest) => guest.room.own_id)).size, 4);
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
    assert.equal((await request(primary, path, 'GET', token)).players.length, 3);
    await request(peer, path + '/lock', 'POST', token);
    await request(primary, members, 'POST', undefined, 409);
    await request(primary, path, 'DELETE', token);
    await request(peer, path, 'GET', token, 404);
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
