import { useEffect, useRef, useState } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const translations = {
    en: {
        attempts: 'Attempts',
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
        attempts: rules.attempts(),
        pairs: rules.pairs(),
        total: rules.pairCount(),
        finished: rules.finished() === 1,
        blocked: rules.hasMismatch() === 1,
    };
}

type Round = ReturnType<typeof readRound>;

export default function Game({ locale }: GameProps) {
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
                rules.reset(crypto.getRandomValues(new Uint32Array(1))[0]);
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
    }, []);

    function restart() {
        const rules = engine.current;
        if (!rules) return;
        window.clearTimeout(timer.current);
        rules.reset(crypto.getRandomValues(new Uint32Array(1))[0]);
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
                <p className="mt-5 text-[#ede7ff]">{copy.instructions}</p>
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
                        {copy.finished}
                    </p>
                )}
            </div>
        </section>
    );
}
