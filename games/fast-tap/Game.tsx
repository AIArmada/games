import { useEffect, useRef, useState } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const translations = {
    en: {
        start: 'Start challenge',
        again: 'Play again',
        tap: 'TAP!',
        time: 'Time left',
        score: 'Taps',
        best: 'Best on this device',
        ready: 'Ready?',
        playing: 'Keep going!',
        finished: 'Time is up!',
        instructions: 'Tap or press Space / Enter as quickly as you can. You have ten seconds.',
        loading: 'Getting ready…',
        error: 'The game could not load. Try again.',
        retry: 'Retry',
    },
    ms: {
        start: 'Mula cabaran',
        again: 'Main lagi',
        tap: 'TEKAN!',
        time: 'Baki masa',
        score: 'Tekanan',
        best: 'Rekod peranti ini',
        ready: 'Sedia?',
        playing: 'Teruskan!',
        finished: 'Masa tamat!',
        instructions: 'Tekan butang atau kekunci Space / Enter sepantas mungkin. Anda ada sepuluh saat.',
        loading: 'Sedang bersedia…',
        error: 'Permainan gagal dimuatkan. Cuba lagi.',
        retry: 'Cuba lagi',
    },
} satisfies Record<Locale, Record<string, string>>;

type Phase = 'loading' | 'ready' | 'playing' | 'finished' | 'error';

function readBest(): number {
    try {
        const score = Number(localStorage.getItem('games.fast-tap.best'));
        return Number.isSafeInteger(score) && score >= 0 ? score : 0;
    } catch {
        return 0;
    }
}

function saveBest(score: number) {
    try {
        localStorage.setItem('games.fast-tap.best', String(score));
    } catch {
        return;
    }
}

export default function Game({ locale }: GameProps) {
    const copy = translations[locale];
    const [phase, setPhase] = useState<Phase>('loading');
    const [score, setScore] = useState(0);
    const [best, setBest] = useState(readBest);
    const [remaining, setRemaining] = useState(0);
    const [attempt, setAttempt] = useState(0);
    const rules = useRef<Rules | null>(null);
    const startTime = useRef(0);
    const tapButton = useRef<HTMLButtonElement>(null);
    const active = useRef(false);

    useEffect(() => {
        let cancelled = false;
        void loadRules()
            .then((loaded) => {
                if (cancelled) return;
                rules.current = loaded;
                setRemaining(loaded.duration_ms());
                setPhase('ready');
            })
            .catch(() => {
                if (!cancelled) setPhase('error');
            });
        return () => {
            cancelled = true;
            active.current = false;
        };
    }, [attempt]);

    useEffect(() => {
        if (phase !== 'playing') return;
        tapButton.current?.focus();
        let frame = 0;
        function update() {
            const engine = rules.current;
            if (!engine || !active.current) return;
            const left = Math.max(0, engine.duration_ms() - (performance.now() - startTime.current));
            setRemaining(Math.ceil(left / 100) * 100);
            if (left === 0) {
                active.current = false;
                const finalScore = engine.score();
                setScore(finalScore);
                const record = Math.max(readBest(), finalScore);
                setBest(record);
                saveBest(record);
                setPhase('finished');
                return;
            }
            frame = requestAnimationFrame(update);
        }
        frame = requestAnimationFrame(update);
        return () => cancelAnimationFrame(frame);
    }, [phase]);

    function start() {
        const engine = rules.current;
        if (!engine || active.current) return;
        engine.reset();
        setScore(0);
        setRemaining(engine.duration_ms());
        startTime.current = performance.now();
        active.current = true;
        setPhase('playing');
    }

    function tap() {
        if (!active.current || !rules.current) return;
        setScore(rules.current.tap(Math.floor(performance.now() - startTime.current)));
    }

    const heading = phase === 'playing' ? copy.playing : phase === 'finished' ? copy.finished : copy.ready;

    return (
        <section className="rounded-[2rem] bg-[#174b45] p-5 text-center text-white sm:p-10">
            <div className="grid grid-cols-3 gap-2 sm:gap-4">
                {[
                    [copy.time, (remaining / 1000).toFixed(1)],
                    [copy.score, score],
                    [copy.best, best],
                ].map(([label, value]) => (
                    <div key={label} className="rounded-2xl bg-white/10 p-3">
                        <p className="text-xs text-[#d5f1e5] sm:text-sm">{label}</p>
                        <p className="mt-1 text-3xl font-black tabular-nums">{value}</p>
                    </div>
                ))}
            </div>
            <h2 className="mt-8 text-3xl font-black" aria-live="polite">
                {heading}
            </h2>
            <p className="mx-auto mt-2 max-w-md text-[#d5f1e5]">{copy.instructions}</p>
            <div className="mt-8 grid min-h-48 place-items-center">
                {phase === 'playing' ? (
                    <button
                        ref={tapButton}
                        type="button"
                        onClick={tap}
                        onKeyDown={(event) => {
                            if (event.repeat && (event.key === ' ' || event.key === 'Enter')) event.preventDefault();
                        }}
                        className="size-44 touch-manipulation rounded-full bg-[#ffcf67] text-4xl font-black text-[#174b45] shadow-[0_8px_0_#c48c28] transition-transform active:translate-y-1 focus-visible:outline-4 focus-visible:outline-white motion-reduce:transform-none sm:size-52"
                    >
                        {copy.tap}
                    </button>
                ) : phase === 'loading' ? (
                    <p role="status">{copy.loading}</p>
                ) : phase === 'error' ? (
                    <div>
                        <p role="alert">{copy.error}</p>
                        <button
                            type="button"
                            className="mt-4 rounded-xl bg-white px-6 py-3 font-bold text-[#174b45]"
                            onClick={() => {
                                setPhase('loading');
                                setAttempt((value) => value + 1);
                            }}
                        >
                            {copy.retry}
                        </button>
                    </div>
                ) : (
                    <button
                        type="button"
                        onClick={start}
                        className="rounded-2xl bg-[#ffcf67] px-8 py-5 text-xl font-black text-[#174b45] focus-visible:outline-4 focus-visible:outline-white"
                    >
                        {phase === 'finished' ? copy.again : copy.start}
                    </button>
                )}
            </div>
        </section>
    );
}
