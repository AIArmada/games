export function solve(board) {
    const cells = [...board];
    const peers = (a, b) =>
        a !== b &&
        (Math.floor(a / 9) === Math.floor(b / 9) ||
            a % 9 === b % 9 ||
            (Math.floor(a / 27) === Math.floor(b / 27) && Math.floor((a % 9) / 3) === Math.floor((b % 9) / 3)));
    function search() {
        let best = -1;
        let choices = [];
        for (let i = 0; i < 81; i++) {
            if (cells[i]) continue;
            const options = Array.from({ length: 9 }, (_, n) => n + 1).filter(
                (n) => !cells.some((value, j) => value === n && peers(i, j)),
            );
            if (!options.length) return false;
            if (best < 0 || options.length < choices.length) {
                best = i;
                choices = options;
            }
        }
        if (best < 0) return true;
        for (const value of choices) {
            cells[best] = value;
            if (search()) return true;
        }
        cells[best] = 0;
        return false;
    }
    if (!search()) throw new Error('Puzzle has no solution');
    return cells;
}
