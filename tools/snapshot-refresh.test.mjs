import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    hasLiveFrameStream,
    snapshotRefreshDelay,
    snapshotWaitMs,
} from '../resources/js/features/rooms/snapshot-refresh.ts';

const games = [
    { id: 'pulse-dash', modes: { party: { timing: 'realtime' } } },
    { id: 'circuit-relay', modes: { party: { timing: 'turn-based' } } },
    { id: 'brain-battle', modes: { party: { timing: 'timed-round' } } },
];

await test('only current realtime party rounds use the bounded faster invalidation cadence', () => {
    const snapshot = { role: 'host', server_now_ms: 1000, round: { game: 'pulse-dash', ends_at: 2000 } };
    for (const role of ['host', 'player', 'display']) {
        assert.equal(snapshotRefreshDelay({ ...snapshot, role }, games), 250);
    }
    assert.equal(snapshotRefreshDelay({ ...snapshot, role: 'pending' }, games), 500);
    assert.equal(snapshotRefreshDelay({ ...snapshot, server_now_ms: 2000 }, games), 500);
    assert.equal(snapshotRefreshDelay({ ...snapshot, round: null }, games), 500);
    assert.equal(snapshotRefreshDelay(null, games), 500);
    for (const game of ['circuit-relay', 'brain-battle', 'unknown']) {
        assert.equal(snapshotRefreshDelay({ ...snapshot, round: { ...snapshot.round, game } }, games), 500);
    }
});

await test('realtime refresh budgets count elapsed request time without bypassing backpressure', () => {
    assert.equal(snapshotWaitMs(250, 1000, 1050, 0), 200);
    assert.equal(snapshotWaitMs(250, 1000, 1230, 0), 20);
    assert.equal(snapshotWaitMs(250, 1000, 1300, 0), 0);
    assert.equal(snapshotWaitMs(250, 1000, 1300, 1800), 500);
    assert.equal(snapshotWaitMs(250, -Infinity, 1300, 0), 0);
    assert.equal(snapshotWaitMs(500, 1000, 1300, 0), 500);
    assert.equal(snapshotWaitMs(500, 1000, 1300, 2300), 1000);
});

await test('only a live validated stream of the exact admission and round suppresses invalidations', () => {
    const health = { generation: 3, channel: 'admission', round: 'round', receivedFrame: true, activityAt: 1000 };
    assert.equal(hasLiveFrameStream(health, 3, 'admission', 'round', 1999), true);
    assert.equal(hasLiveFrameStream(health, 3, 'admission', 'round', 2000), false);
    assert.equal(hasLiveFrameStream(null, 3, 'admission', 'round', 1500), false);
    assert.equal(hasLiveFrameStream({ ...health, receivedFrame: false }, 3, 'admission', 'round', 1500), false);
    assert.equal(hasLiveFrameStream(health, 4, 'admission', 'round', 1500), false);
    assert.equal(hasLiveFrameStream(health, 3, 'other', 'round', 1500), false);
    assert.equal(hasLiveFrameStream(health, 3, 'admission', 'other-round', 1500), false);
    assert.equal(hasLiveFrameStream(health, 3, 'admission', null, 1500), false);
});
