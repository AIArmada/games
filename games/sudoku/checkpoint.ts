import type { Rules } from './wasm';

const KEY = 'playroom.sudoku.checkpoint';
const VERSION = 2;
const MAX_BYTES = 4096;
const MAX_SECONDS = 31_536_000;

export type Checkpoint = {
    version: 2;
    seed: number;
    difficulty: number;
    hints: number;
    seconds: number;
    selected: number;
    pencil: boolean;
    finished: boolean;
    cells: [number, number][];
};

type StoredV2 = Checkpoint;
type StoredV1 = Omit<Checkpoint, 'version' | 'finished'> & { version: 1 };
type Stored = StoredV1 | StoredV2;

function integer(value: unknown, max: number): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}

function common(data: Partial<Stored>) {
    return (
        integer(data.seed, 0xffffffff) &&
        integer(data.difficulty, 2) &&
        integer(data.hints, 3) &&
        integer(data.seconds, MAX_SECONDS) &&
        integer(data.selected, 80) &&
        typeof data.pencil === 'boolean' &&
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

function valid(value: unknown): value is Stored {
    if (typeof value !== 'object' || value === null) return false;
    const data = value as Partial<Stored>;
    if (data.version === 1) return common(data);
    return data.version === VERSION && typeof (data as Partial<StoredV2>).finished === 'boolean' && common(data);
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
        return rules.restoreCommit()
            ? { ...data, version: VERSION, finished: data.version === 2 ? data.finished : false }
            : null;
    } catch {
        return null;
    }
}

export function save(data: Omit<Checkpoint, 'version'>) {
    try {
        const checkpoint: Checkpoint = { ...data, version: VERSION, seconds: Math.min(MAX_SECONDS, data.seconds) };
        const raw = JSON.stringify(checkpoint);
        if (!valid(checkpoint) || raw.length > MAX_BYTES) return false;
        localStorage.setItem(KEY, raw);
        return true;
    } catch {
        return false;
    }
}
