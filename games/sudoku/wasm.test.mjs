import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solve } from './test-solver.mjs';

const bytes = readFileSync(new URL('./rules.wasm', import.meta.url));
assert.ok(bytes.length <= 100 * 1024, 'Sudoku WASM exceeds 100 KiB');
const rules = (await WebAssembly.instantiate(bytes)).instance.exports;
for (let difficulty = 0; difficulty < 3; difficulty++) {
    rules.reset(42, difficulty);
    const board = Array.from({ length: 81 }, (_, index) => rules.value(index));
    assert.equal(rules.filled(), [42, 35, 28][difficulty]);
    const solution = solve(board);
    const blank = board.indexOf(0);
    const given = board.findIndex(Boolean);
    assert.equal(rules.place(given, 0), 0);
    assert.equal(rules.place(81, 1), 0);
    assert.equal(rules.pencil(blank, 2), 1);
    assert.equal(rules.notes(blank), 2);
    assert.equal(rules.pencil(blank, 9), 1);
    assert.equal(rules.notes(blank), 258);
    assert.equal(rules.undo(), blank + 1);
    assert.equal(rules.notes(blank), 2);
    assert.equal(rules.hint(blank), 1);
    assert.equal(rules.value(blank), solution[blank]);
    assert.equal(rules.hints(), 2);
    assert.equal(rules.undo(), blank + 1);
    assert.equal(rules.value(blank), 0);
    assert.equal(rules.notes(blank), 2);
    assert.equal(rules.hints(), 2);
    const peersOf = (a, b) =>
        a !== b &&
        (Math.floor(a / 9) === Math.floor(b / 9) ||
            a % 9 === b % 9 ||
            (Math.floor(a / 27) === Math.floor(b / 27) && Math.floor((a % 9) / 3) === Math.floor((b % 9) / 3)));
    const peer = board.findIndex((value, index) => !value && peersOf(blank, index));
    const outside = board.findIndex((value, index) => !value && index !== blank && !peersOf(blank, index));
    assert.ok(peer >= 0 && outside >= 0);
    assert.equal(rules.pencil(peer, 7), 1);
    assert.equal(rules.pencil(outside, 7), 1);
    assert.equal(rules.place(blank, 7), 1);
    assert.equal(rules.notes(peer), 0, 'placing a digit prunes it from peer notes');
    assert.equal(rules.notes(outside), 64, 'placing a digit leaves non-peer notes alone');
    assert.equal(rules.undo(), blank + 1);
    assert.equal(rules.value(blank), 0);
    assert.equal(rules.notes(blank), 2);
    assert.equal(rules.notes(peer), 64);
    assert.equal(rules.notes(outside), 64);
    for (let index = 0; index < 81; index++) {
        if (!board[index]) assert.equal(rules.place(index, solution[index]), 1);
        assert.equal(rules.conflict(index), 0);
        assert.equal(rules.incorrect(index), 0);
    }
    assert.equal(rules.finished(), 1);
    assert.equal(rules.undo(), 0);
    assert.equal(rules.place(blank, 0), 0);
    rules.reset(42, difficulty);
    assert.equal(rules.finished(), 0);
    assert.deepEqual(
        Array.from({ length: 81 }, (_, index) => rules.value(index)),
        board,
    );
}
console.log('Sudoku Prism WASM contract passed (' + bytes.length + ' bytes)');

rules.reset(42, 1);
const original = Array.from({ length: 81 }, (_, index) => [rules.value(index), rules.notes(index)]);
const blanks = original.flatMap(([value], index) => (value ? [] : [index]));
assert.equal(rules.hint(blanks[0]), 1);
assert.equal(rules.pencil(blanks[1], 9), 1);
const saved = Array.from({ length: 81 }, (_, index) => [rules.value(index), rules.notes(index)]);
rules.reset(7, 2);
assert.equal(rules.restore_begin(42, 1, 2), 1);
for (const [value, notes] of saved) assert.equal(rules.restore_cell(value, notes), 1);
assert.equal(rules.restore_commit(), 1);
assert.equal(rules.hints(), 2);
assert.equal(rules.can_undo(), 0);
assert.deepEqual(
    Array.from({ length: 81 }, (_, index) => [rules.value(index), rules.notes(index)]),
    saved,
);
assert.equal(rules.restore_begin(42, 1, 2), 1);
assert.equal(rules.restore_cell(10, 0), 0);
assert.equal(rules.restore_commit(), 0);
assert.deepEqual(
    Array.from({ length: 81 }, (_, index) => [rules.value(index), rules.notes(index)]),
    saved,
);
assert.equal(rules.restore_begin(42, 1, 4), 0);
assert.equal(rules.restore_commit(), 0);
