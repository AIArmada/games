export function advance(score: number, move: number) {
    return score < 5 && (move === 2 || move === 3) ? score + move : score;
}
