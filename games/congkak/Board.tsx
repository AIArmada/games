import { useEffect, useState } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { applyMove, bestMove, createGame, ownerOfPit, storeIndex } from './rules';
import type { GameState, Player } from './rules';

const translations = {
    en: {
        player: 'Player',
        computer: 'Computer',
        turn: 'Turn',
        thinking: 'Computer is thinking…',
        wins: 'wins!',
        draw: 'Draw!',
        restart: 'New game',
        yourTurnSolo: 'Your turn: choose one of your pits.',
        instructions:
            'Pick up all seeds from one of your pits and sow them one by one around the board, skipping your opponent’s store. If your last seed lands in your store, sow again. If it lands in an empty pit on your side, capture that seed and the seeds opposite. If it lands in a pit that already has seeds, pick them up and keep sowing (relay). The game ends when one side is empty; remaining seeds go to their owner’s store.',
        pit: 'pit',
        seedsOne: 'seed',
        seedsMany: 'seeds',
        store: 'store',
        sowed: 'sowed from',
        relayed: 'and relayed',
        times: 'times',
        captured: 'captured',
        landedStore: 'landed in the store — sow again',
        seedsWord: 'seeds',
    },
    ms: {
        player: 'Pemain',
        computer: 'Komputer',
        turn: 'Giliran',
        thinking: 'Komputer sedang berfikir…',
        wins: 'menang!',
        draw: 'Seri!',
        restart: 'Permainan baharu',
        yourTurnSolo: 'Giliran anda: pilih satu lubang anda.',
        instructions:
            'Ambil semua biji dari satu lubang anda dan tabur satu demi satu mengelilingi papan, melangkaui rumah lawan. Jika biji terakhir jatuh di rumah anda, tabur sekali lagi. Jika jatuh di lubang kosong di bahagian anda, rampas biji itu dan biji di seberang. Jika jatuh di lubang yang sudah berisi, ambil kesemuanya dan teruskan menabur (relay). Permainan berakhir apabila satu bahagian kosong; biji selebihnya masuk ke rumah pemiliknya.',
        pit: 'lubang',
        seedsOne: 'biji',
        seedsMany: 'biji',
        store: 'rumah',
        sowed: 'menabur dari',
        relayed: 'dan relay',
        times: 'kali',
        captured: 'merampas',
        landedStore: 'jatuh di rumah — tabur sekali lagi',
        seedsWord: 'biji',
    },
} satisfies Record<Locale, Record<string, string>>;

type Copy = (typeof translations)['en'];

const TOP_ROW = [14, 13, 12, 11, 10, 9, 8];
const BOTTOM_ROW = [0, 1, 2, 3, 4, 5, 6];

function pitNumber(index: number): number {
    const owner = ownerOfPit(index);
    return owner === 1 ? index - 7 : index + 1;
}

function seedLabel(copy: Copy, count: number): string {
    return count + ' ' + (count === 1 ? copy.seedsOne : copy.seedsMany);
}

function playerName(copy: Copy, players: 1 | 2, player: Player): string {
    if (players === 1 && player === 1) return copy.computer;
    return copy.player + ' ' + (player + 1);
}

function narration(copy: Copy, players: 1 | 2, state: GameState): string {
    const move = state.lastMove;
    if (!move) return players === 1 ? copy.yourTurnSolo : copy.turn + ': ' + playerName(copy, players, state.turn);
    let text =
        playerName(copy, players, move.player) +
        ' ' +
        copy.sowed +
        ' ' +
        copy.pit +
        ' ' +
        pitNumber(move.from);
    if (move.relays > 0) text += ' ' + copy.relayed + ' ' + move.relays + ' ' + copy.times;
    if (move.captured > 0) text += ' — ' + copy.captured + ' ' + move.captured + ' ' + copy.seedsWord;
    else if (move.freeTurn && !state.finished) text += ' — ' + copy.landedStore;
    return text;
}

export default function Board({ locale, players }: GameProps & { players: 1 | 2 }) {
    const copy = translations[locale];
    const [state, setState] = useState<GameState>(() => createGame());

    useEffect(() => {
        if (players !== 1 || state.finished || state.turn !== 1) return;
        const timer = window.setTimeout(() => {
            setState((current) => {
                const move = bestMove(current);
                return move >= 0 ? applyMove(current, move) : current;
            });
        }, 250);
        return () => window.clearTimeout(timer);
    }, [players, state]);

    function sow(index: number) {
        setState((current) => applyMove(current, index));
    }

    function renderPit(index: number) {
        const owner = ownerOfPit(index) as Player;
        const count = state.board[index];
        const enabled =
            !state.finished && state.turn === owner && count > 0 && !(players === 1 && owner === 1);
        const highlighted =
            state.lastMove !== null && (index === state.lastMove.from || index === state.lastMove.lastIndex);
        const label =
            playerName(copy, players, owner) +
            ' ' +
            copy.pit +
            ' ' +
            pitNumber(index) +
            ', ' +
            seedLabel(copy, count);
        return (
            <button
                key={index}
                type="button"
                data-testid={'congkak-pit-' + index}
                data-pit={index}
                data-owner={owner}
                aria-label={label}
                disabled={!enabled}
                onClick={() => sow(index)}
                className={
                    'flex aspect-square w-full touch-manipulation flex-col items-center justify-center gap-1 rounded-full bg-[#3d2310] p-1 shadow-[inset_0_3px_8px_rgba(0,0,0,0.65)] transition focus-visible:outline-4 focus-visible:outline-amber-200 ' +
                    (highlighted ? 'ring-4 ring-amber-300 ' : '') +
                    (enabled
                        ? 'ring-2 ring-amber-100/70 hover:bg-[#5a3418] cursor-pointer'
                        : 'cursor-default opacity-95')
                }
            >
                <span className="flex max-w-full flex-wrap items-center justify-center gap-[3px]" aria-hidden="true">
                    {Array.from({ length: Math.min(count, 12) }, (_, dot) => (
                        <span
                            key={dot}
                            className={
                                'h-2 w-2 rounded-full ring-1 ring-black/50 sm:h-2.5 sm:w-2.5 ' +
                                (dot % 2 === 0 ? 'bg-[#241305]' : 'bg-[#f1dfba]')
                            }
                        />
                    ))}
                </span>
                <span className="text-base leading-none font-black text-amber-100 sm:text-lg" aria-hidden="true">
                    {count}
                </span>
            </button>
        );
    }

    function renderStore(player: Player) {
        const index = storeIndex(player);
        return (
            <div className="flex flex-col items-center justify-center gap-2 rounded-t-full rounded-b-full bg-[#3d2310] px-2 py-4 text-center shadow-[inset_0_3px_10px_rgba(0,0,0,0.7)]">
                <span className="text-xs font-bold tracking-wide text-amber-200 uppercase">
                    {playerName(copy, players, player)}
                </span>
                <span
                    data-testid={'congkak-store-' + index}
                    className="text-2xl leading-none font-black text-amber-100 sm:text-3xl"
                >
                    {state.board[index]}
                </span>
                <span className="text-[11px] font-bold text-amber-200/80">{copy.store}</span>
            </div>
        );
    }

    const result =
        state.finished && state.winner !== null
            ? state.winner === 'draw'
                ? copy.draw
                : playerName(copy, players, state.winner) + ' ' + copy.wins
            : null;

    return (
        <section className="rounded-[2rem] bg-[#6e421e] p-4 text-amber-50 sm:p-8">
            <div className="mx-auto max-w-2xl">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p data-testid="congkak-turn" data-player={state.turn} role="status" className="text-lg font-bold">
                        {state.finished
                            ? ''
                            : players === 1 && state.turn === 1
                              ? copy.thinking
                              : copy.turn + ': ' + playerName(copy, players, state.turn)}
                    </p>
                    <button
                        type="button"
                        onClick={() => setState(createGame())}
                        className="rounded-xl bg-amber-300 px-4 py-3 font-bold text-[#3d2310] shadow-[0_3px_0_#8a5a1d] focus-visible:outline-4 focus-visible:outline-white"
                    >
                        {copy.restart}
                    </button>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2">
                    {([0, 1] as Player[]).map((player) => (
                        <p key={player} className="rounded-xl bg-black/25 px-3 py-2 text-center font-bold">
                            {playerName(copy, players, player)}: {copy.store}{' '}
                            <span data-testid={'congkak-score-' + player}>{state.board[storeIndex(player)]}</span>
                        </p>
                    ))}
                </div>

                <p className="mt-4 text-amber-100/90">{copy.instructions}</p>

                <div className="mt-5 rounded-[1.5rem] bg-[#8a5a2b] p-3 shadow-[inset_0_2px_12px_rgba(0,0,0,0.45)] sm:p-5">
                    <div className="grid grid-cols-[3.25rem_1fr_3.25rem] items-stretch gap-2 sm:grid-cols-[4rem_1fr_4rem] sm:gap-3">
                        {renderStore(1)}
                        <div className="flex flex-col justify-center gap-2 sm:gap-3">
                            <div className="grid grid-cols-7 gap-1.5 sm:gap-2.5">{TOP_ROW.map(renderPit)}</div>
                            <div className="grid grid-cols-7 gap-1.5 sm:gap-2.5">{BOTTOM_ROW.map(renderPit)}</div>
                        </div>
                        {renderStore(0)}
                    </div>
                </div>

                <p data-testid="congkak-move" role="status" className="mt-4 min-h-6 font-bold text-amber-100">
                    {narration(copy, players, state)}
                </p>

                {result && (
                    <p
                        data-testid="congkak-result"
                        role="status"
                        className="mt-2 text-center text-3xl font-black text-amber-300"
                    >
                        {result}
                    </p>
                )}
            </div>
        </section>
    );
}
