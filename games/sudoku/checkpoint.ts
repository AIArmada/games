import type { Rules } from './wasm';

const KEY = 'playroom.sudoku.checkpoint';
const VERSION = 3;
const MAX_BYTES = 4096;
const MAX_SECONDS = 31_536_000;

export type GameMode = 'restore' | 'rush';
export const RUSH_SECONDS = 240;

export type Checkpoint = {
    version: 3;
    seed: number;
    difficulty: number;
    hints: number;
    seconds: number;
    selected: number;
    pencil: boolean;
    finished: boolean;
    mode: GameMode;
    rushLeft: number;
    score: number;
    bestCascade: number;
    cells: [number, number][];
};

function integer(value: unknown, max: number): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}

function valid(value: unknown): value is Checkpoint {
    if (typeof value !== 'object' || value === null) return false;
    const data = value as Partial<Checkpoint>;
    return (
        Object.keys(data).length === 13 &&
        data.version === VERSION &&
        typeof data.finished === 'boolean' &&
        typeof data.pencil === 'boolean' &&
        (data.mode === 'restore' || data.mode === 'rush') &&
        integer(data.seed, 0xffffffff) &&
        integer(data.difficulty, 2) &&
        integer(data.hints, 3) &&
        integer(data.seconds, MAX_SECONDS) &&
        integer(data.selected, 80) &&
        integer(data.rushLeft, RUSH_SECONDS) &&
        integer(data.score, 1000000) &&
        integer(data.bestCascade, 81) &&
        Array.isArray(data.cells) &&
        data.cells.length === 81 &&
        data.cells.every(
            (cell) =>
                Array.isArray(cell) &&
                cell.length === 2 &&
                integer(cell[0], 9) &&
                integer(cell[1], 511) &&
                (cell[0] === 0 || cell[1] === 0),
        )
    );
}

export function restore(rules: Rules): Checkpoint | null {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw || raw.length > MAX_BYTES) return null;
        const data: unknown = JSON.parse(raw);
        if (!valid(data)) return null;
        if (!rules.restoreBegin(data.seed, data.difficulty, data.hints)) return null;
        for (const [value, notes] of data.cells) {
            if (!rules.restoreCell(value, notes)) return null;
        }
        return rules.restoreCommit() ? data : null;
    } catch {
        return null;
    }
}

export function save(data: Omit<Checkpoint, 'version'>) {
    try {
        const checkpoint: Checkpoint = {
            ...data,
            version: VERSION,
            seconds: Math.min(MAX_SECONDS, data.seconds),
            rushLeft: Math.min(RUSH_SECONDS, Math.max(0, data.rushLeft)),
        };
        const raw = JSON.stringify(checkpoint);
        if (!valid(checkpoint) || raw.length > MAX_BYTES) return false;
        localStorage.setItem(KEY, raw);
        return true;
    } catch {
        return false;
    }
}
