import type { GameManifest } from '../games/contracts';
import type { Snapshot } from './client';

export function snapshotRefreshDelay(room: Snapshot | null, games: GameManifest[]): number {
    const round = room?.round;
    if (!room || !round || room.role === 'pending' || room.server_now_ms >= round.ends_at) return 500;
    const timing = games.find((game) => game.id === round.game)?.modes.party?.timing;
    return timing === 'realtime' ? 250 : 500;
}

export function snapshotWaitMs(cadence: number, lastStartedAt: number, now: number, blockedUntil: number): number {
    const wait = cadence === 250 ? lastStartedAt + cadence - now : cadence;
    return Math.max(0, wait, blockedUntil - now);
}
