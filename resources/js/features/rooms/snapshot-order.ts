import type { Snapshot } from './client';

export function newestSnapshot(previous: Snapshot | null, next: Snapshot): Snapshot {
    if (!previous) return next;
    if (previous.round && next.round && previous.round.id === next.round.id) {
        for (const score of next.round.scores) {
            const before = previous.round.scores.find((item) => item.id === score.id);
            if (before && (score.score < before.score || score.sequence < before.sequence)) return previous;
        }
    }
    if (next.revision < previous.revision) return previous;
    if (next.server_now_ms < previous.server_now_ms) return previous;
    return next;
}
