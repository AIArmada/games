import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyNativeCoverage } from './check-native-coverage.mjs';

const games = [
    { id: 'sample-game', modes: { solo: {}, party: {} } },
    { id: 'party-only', modes: { party: {} } },
    { id: 'device-only', modes: { solo: { runtime: 'typescript' }, 'local-turns': { runtime: 'typescript' } } },
];
const log = [
    'test game_sample_game::tests::rules ... ok',
    'test features::rooms::rounds::game_sample_game::tests::round ... ok',
    'test features::rooms::rounds::game_party_only::tests::round ... ok',
].join('\n');

await test('requires actual passing native tests for every declared native mode', () => {
    assert.doesNotThrow(() => verifyNativeCoverage(log, games));
    assert.throws(() => verifyNativeCoverage(log.replace('rules ... ok', 'rules ... ignored'), games), /sample-game/);
    assert.throws(() => verifyNativeCoverage(log.replace('round ... ok', 'round ... FAILED'), games), /sample-game/);
    assert.throws(
        () => verifyNativeCoverage(log.replace('game_party_only::', 'game_party_only_extra::'), games),
        /party-only/,
    );
    assert.throws(() => verifyNativeCoverage('test result: ok. 0 passed', games), /No passing native tests/);
});

await test('local duel requires a passing mode-specific native test', () => {
    const local = [{ id: 'sample-game', modes: { solo: {}, 'local-duel': {} } }];
    assert.throws(() => verifyNativeCoverage(log, local), /local-duel/);
    assert.doesNotThrow(() =>
        verifyNativeCoverage(log + '\n' + 'test game_sample_game::tests::local_duel_isolation ... ok', local),
    );
});

await test('pass-and-play requires its own native tests rather than local duel or solo coverage', () => {
    const local = [{ id: 'sample-game', modes: { solo: {}, 'local-turns': {} } }];
    assert.throws(
        () => verifyNativeCoverage(log + '\n' + 'test game_sample_game::tests::local_duel_isolation ... ok', local),
        /local-turns/,
    );
    assert.doesNotThrow(() =>
        verifyNativeCoverage(log + '\n' + 'test game_sample_game::tests::local_turns_handover ... ok', local),
    );
});
