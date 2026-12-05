import assert from 'node:assert/strict';
import { canInclude, plannedRounds, playlistSelection } from '../resources/js/features/rooms/playlist-selection.ts';

export function verifyPlaylistSelection() {
    const limits = {
        maxGames: 8,
        maxSelectionBytes: 512,
        minRounds: 2,
        maxRounds: 16,
        durationsMs: { 'fast-tap': 13000, 'brain-battle': 27000 },
    };
    const games = Array.from({ length: 12 }, (_, index) => 'game-' + index);
    const initial = playlistSelection(games, null, limits);
    assert.deepEqual(initial, games.slice(0, 8));
    assert.equal(canInclude(initial, games[8], limits), false);
    const removed = initial.slice(1);
    assert.deepEqual(playlistSelection(games, removed, limits), removed);
    assert.equal(canInclude(removed, games[8], limits), true);
    assert.deepEqual(playlistSelection(games, [...removed, games[8]], limits), games.slice(1, 9));
    assert.deepEqual(playlistSelection(games.slice(3), removed, limits), games.slice(3, 8));
    assert.deepEqual(playlistSelection(games, [], limits), []);
    assert.deepEqual(playlistSelection(['a'.repeat(510), 'b', 'c'], null, limits), ['a'.repeat(510), 'b']);
    assert.equal(canInclude(['a'.repeat(510), 'b'], 'c', limits), false);
    assert.equal(canInclude(['a'], 'a', limits), false);
    assert.equal(plannedRounds(['fast-tap'], 1, 15, 120000, limits), 2);
    assert.equal(plannedRounds(['brain-battle'], 1, 10, 120000, limits), 1);
    assert.equal(plannedRounds(['brain-battle'], 1, 5, 120000, limits), 2);
    assert.equal(plannedRounds(['fast-tap', 'brain-battle'], 1, 5, 45000, limits), 1);
    assert.equal(plannedRounds(['fast-tap', 'brain-battle'], 1, 5, 45001, limits), 2);
    assert.equal(plannedRounds(['fast-tap'], 5, 5, 1000000, limits), 16);
    assert.equal(plannedRounds(['missing'], 5, 5, 1000000, limits), 0);
    assert.equal(plannedRounds([], 5, 5, 1000000, limits), 0);
    console.log('Playlist selection and time budget verified with a larger catalog');
}
