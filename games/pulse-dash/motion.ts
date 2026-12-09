interface Steering {
    position: number;
    target: number;
    lease_until: number;
}

export function projectPosition(player: Steering, confirmedTick: number, projectedTick: number): number {
    if (player.target === 3) return player.position;
    const elapsed = Math.max(0, Math.min(projectedTick, player.lease_until) - confirmedTick);
    const distance = elapsed * 25;
    const target = player.target * 100;
    return player.position < target
        ? Math.min(target, player.position + distance)
        : Math.max(target, player.position - distance);
}
