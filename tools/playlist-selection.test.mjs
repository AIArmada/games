import assert from 'node:assert/strict';
import {
    canInclude,
    canStartResumable,
    canStartTournament,
    plannedRounds,
    playlistSelection,
} from '../resources/js/features/rooms/playlist-selection.ts';

export function verifyPlaylistSelection() {
    const limits = {
        maxGames: 8,
        maxSelectionBytes: 512,
        minRounds: 2,
        maxRounds: 16,
        durationsMs: { 'fast-tap': 13000, 'brain-battle': 27000 },
        tournament: {
            breakMs: 5000,
            configurations: [
                { playerCount: 4, matchCount: 6, games: [{ id: 'brain-battle', durationMs: 187000 }] },
                { playerCount: 5, matchCount: 10, games: [{ id: 'brain-battle', durationMs: 315000 }] },
                { playerCount: 6, matchCount: 15, games: [{ id: 'brain-battle', durationMs: 475000 }] },
                { playerCount: 7, matchCount: 21, games: [{ id: 'brain-battle', durationMs: 667000 }] },
                { playerCount: 8, matchCount: 28, games: [{ id: 'brain-battle', durationMs: 891000 }] },
            ],
        },
        resumable: { durationMs: 900000, games: ['circuit-relay', 'signal-sprint'] },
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
    for (const [players, durationMs] of [
        [4, 187000],
        [5, 315000],
        [6, 475000],
        [7, 667000],
        [8, 891000],
    ]) {
        assert.equal(canStartTournament(limits, players, durationMs + 1, 'brain-battle'), true);
        assert.equal(canStartTournament(limits, players, durationMs, 'brain-battle'), false);
        assert.equal(canStartTournament(limits, players, durationMs - 1, 'brain-battle'), false);
    }
    assert.equal(canStartTournament(limits, 3, 1000000, 'brain-battle'), false);
    assert.equal(canStartTournament(limits, 9, 1000000, 'brain-battle'), false);
    assert.equal(canStartTournament(limits, 8, 1000000, 'fast-tap'), false);
    const unsupported = {
        ...limits,
        tournament: {
            breakMs: 5000,
            configurations: limits.tournament.configurations.filter((entry) => entry.playerCount !== 6),
        },
    };
    assert.equal(canStartTournament(unsupported, 6, 1000000, 'brain-battle'), false);
    assert.equal(canStartTournament(unsupported, 5, 315001, 'brain-battle'), true);
    assert.equal(canStartResumable(limits, 900001, 'circuit-relay'), true);
    assert.equal(canStartResumable(limits, 900000, 'circuit-relay'), false);
    assert.equal(canStartResumable(limits, 899999, 'signal-sprint'), false);
    assert.equal(canStartResumable(limits, 900001, 'brain-battle'), false);
    assert.equal(canStartResumable(limits, 0, 'circuit-relay'), false);
    console.log('Playlist selection and time budget verified with a larger catalog');
}
