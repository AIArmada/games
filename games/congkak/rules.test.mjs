import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    applyMove,
    bestMove,
    createGame,
    createState,
    legalMoves,
    ownerOfPit,
    PLAYER_ONE_STORE,
    PLAYER_TWO_STORE,
    SEEDS_PER_PIT,
    TOTAL_SEEDS,
} from './rules.ts';

function boardWith(entries) {
    const board = Array.from({ length: 16 }, () => 0);
    for (const [index, count] of Object.entries(entries)) board[Number(index)] = count;
    return board;
}

function total(state) {
    return state.board.reduce((sum, count) => sum + count, 0);
}

function fullSideBoard(overrides = {}) {
    const board = Array.from({ length: 16 }, (_, index) =>
        index === PLAYER_ONE_STORE || index === PLAYER_TWO_STORE ? 0 : 1,
    );
    for (const [index, count] of Object.entries(overrides)) board[Number(index)] = count;
    return board;
}

await test('initial position has seven seeds per pit and player one to move', () => {
    const state = createGame();
    assert.equal(state.turn, 0);
    assert.equal(state.finished, false);
    assert.equal(state.winner, null);
    assert.equal(state.board[PLAYER_ONE_STORE], 0);
    assert.equal(state.board[PLAYER_TWO_STORE], 0);
    assert.ok(state.board.every((count, index) => index === 7 || index === 15 || count === SEEDS_PER_PIT));
    assert.equal(total(state), TOTAL_SEEDS);
    assert.deepEqual(legalMoves(state), [0, 1, 2, 3, 4, 5, 6]);
});

await test('illegal moves leave the state unchanged', () => {
    const state = createGame();
    assert.equal(applyMove(state, 8), state);
    assert.equal(applyMove(state, PLAYER_ONE_STORE), state);
    const sparse = createState(fullSideBoard({ 0: 0, 3: 4 }), 0);
    assert.equal(applyMove(sparse, 0), sparse);
});

await test('last seed in the store grants another turn', () => {
    const state = createState(fullSideBoard({ 6: 1 }), 0);
    const next = applyMove(state, 6);
    assert.equal(next.board[PLAYER_ONE_STORE], 1);
    assert.equal(next.board[6], 0);
    assert.equal(next.lastMove.lastIndex, PLAYER_ONE_STORE);
    assert.equal(next.lastMove.freeTurn, true);
    assert.equal(next.turn, 0);
    assert.equal(total(next), total(state));
});

await test('sowing skips the opponent store', () => {
    const state = createState(fullSideBoard({ 6: 9, 0: 0, 14: 0 }), 0);
    const next = applyMove(state, 6);
    assert.equal(next.board[PLAYER_ONE_STORE], 3);
    assert.equal(next.board[PLAYER_TWO_STORE], 0);
    assert.equal(next.board[0], 0);
    assert.equal(next.board[14], 0);
    assert.equal(next.lastMove.lastIndex, 0);
    assert.equal(next.lastMove.captured, 2);
    assert.equal(next.lastMove.relays, 0);
    assert.equal(next.turn, 1);
    assert.equal(total(next), total(state));
});

await test('relay pickups continue the same move and can end in a capture', () => {
    const state = createState(fullSideBoard({ 0: 2, 1: 1, 2: 1, 3: 0, 4: 0, 10: 3 }), 0);
    const next = applyMove(state, 0);
    assert.ok(next.lastMove.relays >= 1);
    assert.equal(next.lastMove.lastIndex, 4);
    assert.equal(next.board[0], 0);
    assert.equal(next.board[2], 0);
    assert.equal(next.board[3], 1);
    assert.equal(next.board[4], 0);
    assert.equal(next.board[10], 0);
    assert.equal(next.lastMove.captured, 4);
    assert.equal(next.board[PLAYER_ONE_STORE], 4);
    assert.equal(next.turn, 1);
    assert.equal(total(next), total(state));
});

await test('empty landing captures nothing when the opposite pit is empty', () => {
    const state = createState(fullSideBoard({ 0: 1, 1: 0, 13: 0 }), 0);
    const next = applyMove(state, 0);
    assert.equal(next.board[1], 1);
    assert.equal(next.lastMove.captured, 0);
    assert.equal(next.turn, 1);
    assert.equal(total(next), total(state));
});

await test('an emptied side ends the game and sweeps the remaining seeds', () => {
    const state = createState(boardWith({ 0: 1, 7: 10, 13: 3, 14: 5, 15: 20 }), 0);
    const next = applyMove(state, 0);
    assert.equal(next.finished, true);
    assert.equal(next.board[PLAYER_ONE_STORE], 14);
    assert.equal(next.board[PLAYER_TWO_STORE], 25);
    assert.equal(next.winner, 1);
    assert.ok(next.board.every((count, index) => index === 7 || index === 15 || count === 0));
    assert.equal(total(next), total(state));
    assert.deepEqual(legalMoves(next), []);
    assert.equal(applyMove(next, 14), next);
});

await test('equal stores after the sweep are a draw', () => {
    const state = createState(boardWith({ 0: 1, 7: 21, 13: 3, 14: 5, 15: 20 }), 0);
    const next = applyMove(state, 0);
    assert.equal(next.finished, true);
    assert.equal(next.board[PLAYER_ONE_STORE], 25);
    assert.equal(next.board[PLAYER_TWO_STORE], 25);
    assert.equal(next.winner, 'draw');
});

await test('non-integer and out-of-range pit indexes are rejected', () => {
    assert.equal(ownerOfPit(-1), null);
    assert.equal(ownerOfPit(16), null);
    assert.equal(ownerOfPit(1.5), null);
    assert.equal(ownerOfPit(NaN), null);
    assert.equal(ownerOfPit(Infinity), null);
    const state = createGame();
    assert.equal(applyMove(state, -1), state);
    assert.equal(applyMove(state, 16), state);
    assert.equal(applyMove(state, 1.5), state);
    assert.equal(applyMove(state, NaN), state);
});

await test('negative, NaN, fractional and infinite counts are not playable', () => {
    const board = boardWith({
        0: 2,
        2: -3,
        3: NaN,
        4: 1.5,
        5: Infinity,
        8: 1,
        9: 1,
        10: 1,
        11: 1,
        12: 1,
        13: 1,
        14: 1,
    });
    const state = createState(board, 0);
    assert.deepEqual(legalMoves(state), []);
    assert.equal(applyMove(state, 0), state);
    assert.equal(applyMove(state, 2), state);
    assert.equal(applyMove(state, 3), state);
    assert.equal(applyMove(state, 4), state);
    assert.equal(applyMove(state, 5), state);
});

await test('invalid totals are rejected without losing seeds', () => {
    const state = createState(fullSideBoard({ 0: 20001 }), 0);
    const next = applyMove(state, 0);
    assert.equal(next, state);
    assert.equal(total(next), total(state));
});

await test('inconsistent boards are rejected consistently and valid boards never stall', () => {
    const short = createState(
        Array.from({ length: 15 }, () => 1),
        0,
    );
    assert.deepEqual(legalMoves(short), []);
    assert.equal(applyMove(short, 0), short);
    assert.equal(bestMove(short), -1);

    const over = createState(boardWith({ 0: 60, 8: 60 }), 0);
    assert.deepEqual(legalMoves(over), []);
    assert.equal(applyMove(over, 0), over);
    assert.equal(bestMove(over), -1);

    const negativeElsewhere = createState(fullSideBoard({ 9: -1 }), 0);
    assert.deepEqual(legalMoves(negativeElsewhere), []);

    const badTurn = createState(fullSideBoard(), 2);
    assert.deepEqual(legalMoves(badTurn), []);
    assert.equal(bestMove(badTurn), -1);

    assert.ok(bestMove(createGame()) >= 0);
});

await test('best move is deterministic and respects the only legal move', () => {
    const state = createGame();
    const first = bestMove(state);
    assert.ok(legalMoves(state).includes(first));
    assert.equal(bestMove(state), first);

    const single = createState(boardWith({ 3: 2, 8: 1, 15: 4 }), 0);
    assert.equal(bestMove(single), 3);

    const finished = applyMove(createState(boardWith({ 0: 1, 7: 10, 13: 3, 14: 5, 15: 20 }), 0), 0);
    assert.equal(bestMove(finished), -1);
});
