export interface PlaylistLimits {
    maxGames: number;
    maxSelectionBytes: number;
    minRounds: number;
    maxRounds: number;
    durationsMs: Record<string, number>;
}

export function canInclude(selected: string[], id: string, limits: PlaylistLimits): boolean {
    return (
        !selected.includes(id) &&
        selected.length < limits.maxGames &&
        new TextEncoder().encode([...selected, id].join(',')).length <= limits.maxSelectionBytes
    );
}

export function playlistSelection(eligible: string[], preference: string[] | null, limits: PlaylistLimits): string[] {
    const selected: string[] = [];
    for (const id of eligible) {
        if ((preference === null || preference.includes(id)) && canInclude(selected, id, limits)) {
            selected.push(id);
        }
    }
    return selected;
}

export function plannedRounds(
    selected: string[],
    minutes: number,
    breakSeconds: number,
    remainingMs: number,
    limits: PlaylistLimits,
): number {
    if (!selected.length) return 0;
    const budget = Math.min(minutes * 60_000, remainingMs - 1);
    let elapsed = 0;
    let count = 0;
    for (let index = 0; index < limits.maxRounds; index++) {
        const duration = limits.durationsMs[selected[index % selected.length]];
        if (!Number.isFinite(duration) || duration <= 0 || elapsed + duration > budget) break;
        count++;
        elapsed += duration + breakSeconds * 1000;
    }
    return count;
}
