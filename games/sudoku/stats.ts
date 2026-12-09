const KEY = 'playroom.sudoku.sanctuary';
const VERSION = 1;

export type Sanctuary = {
    version: 1;
    puzzles: number;
    gardens: number;
    bestCascade: number;
    bestScore: number;
    techniques: string[];
};

export function defaultSanctuary(): Sanctuary {
    return { version: VERSION, puzzles: 0, gardens: 0, bestCascade: 0, bestScore: 0, techniques: [] };
}

function valid(value: unknown): value is Sanctuary {
    if (typeof value !== 'object' || value === null) return false;
    const data = value as Partial<Sanctuary>;
    const bounded = (n: unknown, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
    return (
        Object.keys(data).length === 6 &&
        data.version === VERSION &&
        bounded(data.puzzles, 100000) &&
        bounded(data.gardens, 900000) &&
        bounded(data.bestCascade, 81) &&
        bounded(data.bestScore, 1000000) &&
        Array.isArray(data.techniques) &&
        data.techniques.every((t) => typeof t === 'string' && t.length <= 16)
    );
}

export function loadSanctuary(): Sanctuary {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return defaultSanctuary();
        const data: unknown = JSON.parse(raw);
        return valid(data) ? data : defaultSanctuary();
    } catch {
        return defaultSanctuary();
    }
}

export function recordCompletion(
    current: Sanctuary,
    result: { score: number; bestCascade: number; techniques: string[]; gardensRestored: number },
): Sanctuary {
    const known = new Set(current.techniques);
    for (const technique of result.techniques) known.add(technique);
    const next: Sanctuary = {
        version: VERSION,
        puzzles: current.puzzles + 1,
        gardens: current.gardens + result.gardensRestored,
        bestCascade: Math.max(current.bestCascade, result.bestCascade),
        bestScore: Math.max(current.bestScore, result.score),
        techniques: [...known],
    };
    try {
        localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
        // Best-effort sanctuary; gameplay never depends on it.
    }
    return next;
}
