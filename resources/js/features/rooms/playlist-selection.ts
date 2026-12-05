export interface PlaylistLimits {
    maxGames: number;
    maxSelectionBytes: number;
}

export function canInclude(selected: string[], id: string, limits: PlaylistLimits): boolean {
    return (
        !selected.includes(id) &&
        selected.length < limits.maxGames &&
        new TextEncoder().encode([...selected, id].join(',')).length <= limits.maxSelectionBytes
    );
}

export function playlistSelection(
    eligible: string[],
    preference: string[] | null,
    limits: PlaylistLimits,
): string[] {
    const selected: string[] = [];
    for (const id of eligible) {
        if ((preference === null || preference.includes(id)) && canInclude(selected, id, limits)) {
            selected.push(id);
        }
    }
    return selected;
}
