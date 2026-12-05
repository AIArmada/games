import assert from 'node:assert/strict';
import { canInclude, playlistSelection } from '../resources/js/features/rooms/playlist-selection.ts';

export function verifyPlaylistSelection() {
    const limits = { maxGames: 8, maxSelectionBytes: 512 };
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
    console.log('Playlist selection bounds verified with a larger catalog');
}
