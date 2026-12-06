import { useEffect, useRef, useState } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const translations = {
    en: {
        attempts: 'Attempts',
        player: 'Player',
        turn: 'Turn',
        draw: 'Draw!',
        wins: 'wins!',
        turns: 'Take turns finding matching pairs. Keep your turn after a match; pass the device after a mismatch.',
        pairs: 'Pairs',
        instructions: 'Choose two cards. Find every matching pair in as few attempts as possible.',
        finished: 'All pairs found!',
        restart: 'New game',
        loading: 'Shuffling cards…',
        error: 'The game could not load.',
        card: 'Card',
        hidden: 'Face down',
        matched: 'Matched',
        symbols: ['Star', 'Circle', 'Triangle', 'Diamond', 'Heart', 'Flower'],
    },
    ms: {
        attempts: 'Percubaan',
        player: 'Pemain',
        turn: 'Giliran',
        draw: 'Seri!',
        wins: 'menang!',
        turns: 'Cari pasangan secara bergilir. Teruskan jika sepadan; serahkan peranti jika tidak sepadan.',
        pairs: 'Pasangan',
        instructions: 'Pilih dua kad. Cari semua pasangan dengan percubaan paling sedikit.',
        finished: 'Semua pasangan ditemui!',
        restart: 'Permainan baharu',
        loading: 'Mengocok kad…',
        error: 'Permainan gagal dimuatkan.',
        card: 'Kad',
        hidden: 'Tertutup',
        matched: 'Sepadan',
        symbols: ['Bintang', 'Bulatan', 'Segi tiga', 'Berlian', 'Hati', 'Bunga'],
    },
} satisfies Record<Locale, Record<string, string | string[]>>;

const symbols = ['★', '●', '▲', '◆', '♥', '✿'];
const colors = ['#a56a00', '#176b59', '#3055a3', '#714eb1', '#b83556', '#ae4b19'];

function readRound(rules: Rules) {
    return {
        cards: Array.from({ length: rules.cardCount() }, (_, index) => ({
            value: rules.visible(index),
            matched: rules.matched(index) === 1,
        })),
        turn: rules.turn(),
        scores: [rules.score(0), rules.score(1)],
        attempts: rules.attempts(),
        pairs: rules.pairs(),
        total: rules.pairCount(),
        finished: rules.finished() === 1,
        blocked: rules.hasMismatch() === 1,
    };
}

type Round = ReturnType<typeof readRound>;

export default function Board({ locale, players }: GameProps & { players: 1 | 2 }) {
    const copy = translations[locale];
    const engine = useRef<Rules | null>(null);
    const timer = useRef<number | undefined>(undefined);
    const [round, setRound] = useState<Round | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void loadRules()
            .then((rules) => {
                if (cancelled) return;
                engine.current = rules;
                rules.reset(crypto.getRandomValues(new Uint32Array(1))[0], players);
                setRound(readRound(rules));
            })
            .catch(() => {
                if (!cancelled) setFailed(true);
            });
        return () => {
            cancelled = true;
            window.clearTimeout(timer.current);
            engine.current = null;
        };
    }, [players]);

    function restart() {
        const rules = engine.current;
        if (!rules) return;
        window.clearTimeout(timer.current);
        rules.reset(crypto.getRandomValues(new Uint32Array(1))[0], players);
        setRound(readRound(rules));
    }

    function reveal(index: number) {
        const rules = engine.current;
        if (!rules || rules.reveal(index) === 0) return;
        setRound(readRound(rules));
        if (rules.hasMismatch() === 1) {
            timer.current = window.setTimeout(() => {
                rules.clearMismatch();
                setRound(readRound(rules));
            }, 850);
        }
    }

    if (failed) return <p role="alert">{copy.error}</p>;
    if (!round) return <p role="status">{copy.loading}</p>;

    return (
        <section className="rounded-[2rem] bg-[#51418a] p-5 text-white sm:p-10">
            <div className="mx-auto max-w-xl">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <p className="text-lg font-bold">
                        {copy.attempts}: <span data-testid="memory-attempts">{round.attempts}</span>
                    </p>
                    <p className="text-lg font-bold" role="status">
                        {copy.pairs}: {round.pairs}/{round.total}
                    </p>
                    <button
                        type="button"
                        className="rounded-xl bg-[#ffcf67] px-4 py-3 font-bold text-[#30245f]"
                        onClick={restart}
                    >
                        {copy.restart}
                    </button>
                </div>
                {players === 2 && (
                    <div className="mt-4 grid gap-2">
                        <p data-testid="memory-turn" role="status" className="font-bold">
                            {copy.turn}: {copy.player} {round.turn + 1}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                            {round.scores.map((score, index) => (
                                <p key={index} className="rounded-xl bg-white/10 p-3 font-bold">
                                    {copy.player} {index + 1}:{' '}
                                    <span data-testid={'memory-score-' + index}>{score}</span>
                                </p>
                            ))}
                        </div>
                    </div>
                )}
                <p className="mt-5 text-[#ede7ff]">{players === 2 ? copy.turns : copy.instructions}</p>
                <div className="mt-6 grid grid-cols-3 gap-3 sm:grid-cols-4">
                    {round.cards.map((card, index) => {
                        const name = card.value ? copy.symbols[card.value - 1] : copy.hidden;
                        return (
                            <button
                                key={index}
                                type="button"
                                aria-label={
                                    copy.card +
                                    ' ' +
                                    (index + 1) +
                                    ': ' +
                                    name +
                                    (card.matched ? ', ' + copy.matched : '')
                                }
                                disabled={card.matched || card.value !== 0 || round.blocked}
                                onClick={() => reveal(index)}
                                className={
                                    card.value
                                        ? 'grid aspect-square place-items-center rounded-2xl bg-[#fff8ee] text-4xl font-black sm:text-6xl'
                                        : 'grid aspect-square touch-manipulation place-items-center rounded-2xl bg-[#8875cb] text-4xl font-black shadow-[0_4px_0_#30245f] focus-visible:outline-4 focus-visible:outline-white sm:text-6xl'
                                }
                                style={card.value ? { color: colors[card.value - 1] } : undefined}
                            >
                                {card.value ? symbols[card.value - 1] : '?'}
                            </button>
                        );
                    })}
                </div>
                {round.finished && (
                    <p className="mt-6 text-center text-3xl font-black text-[#ffcf67]" role="status">
                        {players === 1
                            ? copy.finished
                            : round.scores[0] === round.scores[1]
                              ? copy.draw
                              : copy.player + ' ' + (round.scores[0] > round.scores[1] ? 1 : 2) + ' ' + copy.wins}
                    </p>
                )}
            </div>
        </section>
    );
}
