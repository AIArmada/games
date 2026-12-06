import type { Cell } from './scene';

export type HintUnit = 'row' | 'column' | 'garden';
export type Hint = {
    index: number;
    value: number;
    kind: 'naked' | 'hidden';
    unit: HintUnit;
    unitIndex: number;
};
export type HintResult = Hint | 'conflict' | 'wrong' | null;

const row = (index: number) => Math.floor(index / 9);
const col = (index: number) => index % 9;
const peers = (a: number, b: number) =>
    a !== b &&
    (row(a) === row(b) ||
        col(a) === col(b) ||
        (Math.floor(row(a) / 3) === Math.floor(row(b) / 3) && Math.floor(col(a) / 3) === Math.floor(col(b) / 3)));

export function candidates(cells: Cell[], index: number): number[] {
    if (cells[index]?.value) return [];
    const used = new Set<number>();
    for (let other = 0; other < cells.length; other++) {
        const value = cells[other].value;
        if (value && peers(index, other)) used.add(value);
    }
    return [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((value) => !used.has(value));
}

function unitMembers(unit: HintUnit, index: number): number[] {
    if (unit === 'row') return Array.from({ length: 9 }, (_, i) => row(index) * 9 + i);
    if (unit === 'column') return Array.from({ length: 9 }, (_, i) => i * 9 + col(index));
    const start = Math.floor(row(index) / 3) * 27 + Math.floor(col(index) / 3) * 3;
    return [0, 1, 2, 9, 10, 11, 18, 19, 20].map((offset) => start + offset);
}

export function findHint(cells: Cell[], preferred = -1): HintResult {
    if (cells.some((cell) => cell.conflict)) return 'conflict';
    if (cells.some((cell) => cell.incorrect)) return 'wrong';

    const blanks = cells.flatMap((cell, index) => (cell.value === 0 ? [index] : []));
    const order =
        preferred >= 0 && blanks.includes(preferred)
            ? [preferred, ...blanks.filter((index) => index !== preferred)]
            : blanks;

    for (const index of order) {
        const options = candidates(cells, index);
        if (options.length === 1) {
            return { index, value: options[0], kind: 'naked', unit: 'row', unitIndex: row(index) };
        }
    }

    const units: HintUnit[] = ['row', 'column', 'garden'];
    for (const unit of units) {
        for (let unitIndex = 0; unitIndex < 9; unitIndex++) {
            const members = unitMembers(unit, unitIndex);
            const present = new Set(members.map((index) => cells[index].value).filter(Boolean));
            for (let value = 1; value <= 9; value++) {
                if (present.has(value)) continue;
                const spots = members.filter(
                    (index) => cells[index].value === 0 && candidates(cells, index).includes(value),
                );
                if (spots.length === 1) {
                    return { index: spots[0], value, kind: 'hidden', unit, unitIndex };
                }
            }
        }
    }

    return null;
}
