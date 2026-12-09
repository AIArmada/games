export type Cell = {
    value: number;
    given: boolean;
    notes: number;
    conflict: boolean;
    incorrect: boolean;
};

export const rowOf = (index: number) => Math.floor(index / 9);
export const colOf = (index: number) => index % 9;
export const boxOf = (index: number) => Math.floor(rowOf(index) / 3) * 3 + Math.floor(colOf(index) / 3);

export const related = (a: number, b: number) =>
    a !== b && (rowOf(a) === rowOf(b) || colOf(a) === colOf(b) || boxOf(a) === boxOf(b));

export type Unit = 'row' | 'column' | 'garden';

export function unitMembers(unit: Unit, unitIndex: number): number[] {
    if (unit === 'row') return Array.from({ length: 9 }, (_, i) => unitIndex * 9 + i);
    if (unit === 'column') return Array.from({ length: 9 }, (_, i) => i * 9 + unitIndex);
    const start = Math.floor(unitIndex / 3) * 27 + (unitIndex % 3) * 3;
    return [0, 1, 2, 9, 10, 11, 18, 19, 20].map((offset) => start + offset);
}

export const UNITS: number[][] = [
    ...Array.from({ length: 9 }, (_, n) => unitMembers('row', n)),
    ...Array.from({ length: 9 }, (_, n) => unitMembers('column', n)),
    ...Array.from({ length: 9 }, (_, n) => unitMembers('garden', n)),
];

export function completedUnits(cells: Cell[]): boolean[] {
    return UNITS.map((unit) =>
        unit.every((index) => cells[index].value !== 0 && !cells[index].conflict && !cells[index].incorrect),
    );
}
