export type Player = 0 | 1;
export type Winner = Player | 'draw';

export interface MoveInfo {
    player: Player;
    from: number;
    lastIndex: number;
    captured: number;
    freeTurn: boolean;
    relays: number;
}

export interface GameState {
    board: number[];
    turn: Player;
    finished: boolean;
    winner: Winner | null;
    lastMove: MoveInfo | null;
}

export const SEEDS_PER_PIT = 7;
export const TOTAL_SEEDS = 98;
export const PLAYER_ONE_STORE = 7;
export const PLAYER_TWO_STORE = 15;

const BOARD_SIZE = 16;
const MAX_DROPS_PER_MOVE = 10_000;
const SEARCH_DEPTH = 4;

export function otherPlayer(player: Player): Player {
    return player === 0 ? 1 : 0;
}

export function storeIndex(player: Player): number {
    return player === 0 ? PLAYER_ONE_STORE : PLAYER_TWO_STORE;
}

export function ownerOfPit(index: number): Player | null {
    if (!Number.isInteger(index)) return null;
    if (index >= 0 && index <= 6) return 0;
    if (index >= 8 && index <= 14) return 1;
    return null;
}

function isPlayableCount(count: number): boolean {
    return Number.isInteger(count) && count > 0;
}

function isValidState(state: GameState): boolean {
    if (state.turn !== 0 && state.turn !== 1) return false;
    if (!Array.isArray(state.board) || state.board.length !== BOARD_SIZE) return false;
    let total = 0;
    for (const count of state.board) {
        if (!Number.isInteger(count) || count < 0) return false;
        total += count;
    }
    return total <= TOTAL_SEEDS;
}

export function oppositePit(index: number): number {
    return 14 - index;
}

export function createState(board: number[], turn: Player = 0): GameState {
    return { board: [...board], turn, finished: false, winner: null, lastMove: null };
}

export function createGame(): GameState {
    const board = Array.from({ length: BOARD_SIZE }, () => 0);
    for (let index = 0; index < BOARD_SIZE; index++) {
        if (ownerOfPit(index) !== null) board[index] = SEEDS_PER_PIT;
    }
    return createState(board, 0);
}

export function legalMoves(state: GameState): number[] {
    if (state.finished || !isValidState(state)) return [];
    const moves: number[] = [];
    for (let index = 0; index < BOARD_SIZE; index++) {
        if (ownerOfPit(index) === state.turn && isPlayableCount(state.board[index])) moves.push(index);
    }
    return moves;
}

function sideIsEmpty(board: number[], player: Player): boolean {
    for (let index = 0; index < BOARD_SIZE; index++) {
        if (ownerOfPit(index) === player && board[index] > 0) return false;
    }
    return true;
}

export function applyMove(state: GameState, pit: number): GameState {
    if (state.finished || !isValidState(state)) return state;
    const player = state.turn;
    if (ownerOfPit(pit) !== player || !isPlayableCount(state.board[pit])) return state;

    const board = [...state.board];
    const ownStore = storeIndex(player);
    const opponentStore = storeIndex(otherPlayer(player));

    let hand = board[pit];
    board[pit] = 0;
    let pos = pit;
    let relays = 0;
    let captured = 0;
    let freeTurn = false;
    let drops = 0;

    while (hand > 0 && drops < MAX_DROPS_PER_MOVE) {
        pos = (pos + 1) % BOARD_SIZE;
        if (pos === opponentStore) continue;
        board[pos] += 1;
        hand -= 1;
        drops += 1;
        if (hand > 0) continue;
        if (pos === ownStore) {
            freeTurn = true;
            break;
        }
        if (board[pos] > 1) {
            relays += 1;
            hand = board[pos];
            board[pos] = 0;
            continue;
        }
        if (ownerOfPit(pos) === player) {
            const opposite = oppositePit(pos);
            if (board[opposite] > 0) {
                captured = 1 + board[opposite];
                board[ownStore] += captured;
                board[pos] = 0;
                board[opposite] = 0;
            }
        }
        break;
    }

    // Defensive bound: valid boards (total ≤ 98) never reach the drop cap, but
    // never return a partial board if a hand somehow outlasts it.
    if (hand > 0) return state;

    const lastMove: MoveInfo = { player, from: pit, lastIndex: pos, captured, freeTurn, relays };

    if (sideIsEmpty(board, 0) || sideIsEmpty(board, 1)) {
        for (let index = 0; index < BOARD_SIZE; index++) {
            const owner = ownerOfPit(index);
            if (owner === null || board[index] === 0) continue;
            board[storeIndex(owner)] += board[index];
            board[index] = 0;
        }
        const one = board[PLAYER_ONE_STORE];
        const two = board[PLAYER_TWO_STORE];
        const winner: Winner = one > two ? 0 : two > one ? 1 : 'draw';
        return { board, turn: player, finished: true, winner, lastMove };
    }

    return {
        board,
        turn: freeTurn ? player : otherPlayer(player),
        finished: false,
        winner: null,
        lastMove,
    };
}

function evaluate(state: GameState, root: Player): number {
    const diff = state.board[storeIndex(root)] - state.board[storeIndex(otherPlayer(root))];
    if (state.finished) return diff * 100 + (diff > 0 ? 1000 : diff < 0 ? -1000 : 0);
    let rootSide = 0;
    let opponentSide = 0;
    for (let index = 0; index < BOARD_SIZE; index++) {
        const owner = ownerOfPit(index);
        if (owner === root) rootSide += state.board[index];
        else if (owner === otherPlayer(root)) opponentSide += state.board[index];
    }
    return diff * 10 + (rootSide - opponentSide);
}

function search(state: GameState, root: Player, depth: number, alpha: number, beta: number): number {
    if (depth === 0 || state.finished) return evaluate(state, root);
    const moves = legalMoves(state);
    if (moves.length === 0) return evaluate(state, root);
    if (state.turn === root) {
        let best = -Infinity;
        for (const move of moves) {
            best = Math.max(best, search(applyMove(state, move), root, depth - 1, alpha, beta));
            alpha = Math.max(alpha, best);
            if (beta <= alpha) break;
        }
        return best;
    }
    let best = Infinity;
    for (const move of moves) {
        best = Math.min(best, search(applyMove(state, move), root, depth - 1, alpha, beta));
        beta = Math.min(beta, best);
        if (beta <= alpha) break;
    }
    return best;
}

export function bestMove(state: GameState): number {
    const moves = legalMoves(state);
    if (moves.length === 0) return -1;
    let bestPit = moves[0];
    let best = -Infinity;
    let alpha = -Infinity;
    for (const move of moves) {
        const value = search(applyMove(state, move), state.turn, SEARCH_DEPTH - 1, alpha, Infinity);
        if (value > best) {
            best = value;
            bestPit = move;
        }
        alpha = Math.max(alpha, best);
    }
    return bestPit;
}
