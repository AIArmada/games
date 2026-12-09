import type { Cell, Unit } from './topology';
import { boxOf, colOf, related, rowOf, unitMembers } from './topology';

export type HintUnit = Unit;
export type Hint = {
    index: number;
    value: number;
    kind: 'naked' | 'hidden';
    unit: HintUnit;
    unitIndex: number;
};
export type HintResult = Hint | 'conflict' | 'wrong' | null;

export function candidates(cells: Cell[], index: number): number[] {
    if (cells[index]?.value) return [];
    const used = new Set<number>();
    for (let other = 0; other < cells.length; other++) {
        const value = cells[other].value;
        if (value && related(index, other)) used.add(value);
    }
    return [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((value) => !used.has(value));
}

export function candidateMap(cells: Cell[]): number[][] {
    return cells.map((_, index) => candidates(cells, index));
}

/** Empty cells with exactly one legal candidate — their placement continues a cascade. */
export function ignitedCells(cells: Cell[]): boolean[] {
    return cells.map((cell, index) => cell.value === 0 && candidates(cells, index).length === 1);
}

export type TechniqueKind = 'spark' | 'crossfire' | 'beacon' | 'twin' | 'sweep' | 'insight';
export type Technique = { kind: TechniqueKind; cells: number[] };

const TECHNIQUE_BONUS: Record<TechniqueKind, number> = {
    spark: 15,
    beacon: 25,
    twin: 30,
    sweep: 40,
    crossfire: 60,
    insight: 0,
};

export function techniqueBonus(kind: TechniqueKind): number {
    return TECHNIQUE_BONUS[kind];
}

function homesFor(map: number[][], members: number[], digit: number): number[] {
    return members.filter((index) => map[index].includes(digit));
}

/**
 * Classify a placement about to be made (cells = board BEFORE the move).
 * Order matters: the most specific visible pattern wins.
 */
export function classifyTechnique(cells: Cell[], index: number, digit: number): Technique {
    const map = candidateMap(cells);
    const mine = map[index];
    if (mine.length === 1) return { kind: 'spark', cells: [index] };

    // X-Wing / Crossfire: digit occupies the same two columns in exactly two rows (or swapped).
    for (let r1 = 0; r1 < 9; r1++) {
        for (let r2 = r1 + 1; r2 < 9; r2++) {
            const h1 = homesFor(map, unitMembers('row', r1), digit);
            const h2 = homesFor(map, unitMembers('row', r2), digit);
            if (h1.length === 2 && h2.length === 2 && h1[0] === h2[0] && h1[1] === h2[1] && h1.includes(index)) {
                return { kind: 'crossfire', cells: [...h1, ...h2] };
            }
        }
    }
    for (let c1 = 0; c1 < 9; c1++) {
        for (let c2 = c1 + 1; c2 < 9; c2++) {
            const h1 = homesFor(map, unitMembers('column', c1), digit);
            const h2 = homesFor(map, unitMembers('column', c2), digit);
            if (h1.length === 2 && h2.length === 2 && h1[0] === h2[0] && h1[1] === h2[1] && h1.includes(index)) {
                return { kind: 'crossfire', cells: [...h1, ...h2] };
            }
        }
    }

    // Hidden single / Beacon: the only home for this digit in one of its units.
    const here: Array<[Unit, number]> = [
        ['row', rowOf(index)],
        ['column', colOf(index)],
        ['garden', boxOf(index)],
    ];
    for (const [unit, unitIndex] of here) {
        const members = unitMembers(unit, unitIndex);
        if (homesFor(map, members, digit).length === 1)
            return { kind: 'beacon', cells: members.filter((m) => map[m].length > 0) };
    }

    // Naked pair / Twin Petals: another related cell holds exactly the same two candidates.
    if (mine.length === 2) {
        const twin = cells.findIndex(
            (cell, other) =>
                other !== index &&
                !cell.value &&
                related(index, other) &&
                map[other].length === 2 &&
                map[other][0] === mine[0] &&
                map[other][1] === mine[1],
        );
        if (twin >= 0) return { kind: 'twin', cells: [index, twin] };
    }

    // Pointing / Prism Sweep: within the garden, this digit lives on one line only.
    const gardenHomes = homesFor(map, unitMembers('garden', boxOf(index)), digit);
    if (gardenHomes.length > 1) {
        if (gardenHomes.every((h) => rowOf(h) === rowOf(gardenHomes[0]))) {
            return { kind: 'sweep', cells: gardenHomes };
        }
        if (gardenHomes.every((h) => colOf(h) === colOf(gardenHomes[0]))) {
            return { kind: 'sweep', cells: gardenHomes };
        }
    }

    return { kind: 'insight', cells: [index] };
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
            return { index, value: options[0], kind: 'naked', unit: 'row', unitIndex: rowOf(index) };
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
