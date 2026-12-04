import { useEffect, useRef, useState } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const translations = {
    en: {
        instructions: 'Find the numbers from 1 to 16 in order. Finish the trail as quickly as you can.',
        start: 'Start challenge',
        restart: 'New game',
        next: 'Find next',
        mistakes: 'Mistakes',
        progress: 'Found',
        number: 'Number',
        complete: 'Trail complete!',
        time: 'Time',
        seconds: 'seconds',
        loading: 'Preparing the trail…',
        error: 'The game could not load.',
        retry: 'Retry',
    },
    ms: {
        instructions: 'Cari nombor 1 hingga 16 mengikut turutan. Lengkapkan jejak secepat yang mungkin.',
        start: 'Mula cabaran',
        restart: 'Permainan baharu',
        next: 'Cari nombor',
        mistakes: 'Kesilapan',
        progress: 'Ditemui',
        number: 'Nombor',
        complete: 'Jejak lengkap!',
        time: 'Masa',
        seconds: 'saat',
        loading: 'Menyediakan jejak…',
        error: 'Permainan gagal dimuatkan.',
        retry: 'Cuba lagi',
    },
} satisfies Record<Locale, Record<string, string>>;

function readRound(rules: Rules) {
    return {
        tiles: Array.from({ length: rules.count() }, (_, index) => rules.numberAt(index)),
        next: rules.nextNumber(),
        mistakes: rules.mistakes(),
        finished: rules.finished() === 1,
    };
}

type Round = ReturnType<typeof readRound>;

export default function Game({ locale }: GameProps) {
    const copy = translations[locale];
    const engine = useRef<Rules | null>(null);
    const started = useRef(0);
    const [ready, setReady] = useState(false);
    const [failed, setFailed] = useState(false);
    const [loadVersion, setLoadVersion] = useState(0);
    const [round, setRound] = useState<Round | null>(null);
    const [wrong, setWrong] = useState<number | null>(null);
    const [duration, setDuration] = useState<number | null>(null);

    useEffect(() => {
        let cancelled = false;
        void loadRules()
            .then((rules) => {
                if (cancelled) return;
                engine.current = rules;
                setReady(true);
            })
            .catch(() => {
                if (!cancelled) setFailed(true);
            });
        return () => {
            cancelled = true;
            engine.current = null;
        };
    }, [loadVersion]);

    function start() {
        const rules = engine.current;
        if (!rules) return;
        rules.reset(crypto.getRandomValues(new Uint32Array(1))[0]);
        started.current = performance.now();
        setWrong(null);
        setDuration(null);
        setRound(readRound(rules));
    }

    function select(index: number) {
        const rules = engine.current;
        if (!rules) return;
        const result = rules.select(index);
        if (result === 0) return;
        const snapshot = readRound(rules);
        setRound(snapshot);
        setWrong(result === 2 ? index : null);
        if (snapshot.finished) setDuration(Math.max(0, performance.now() - started.current));
    }

    if (failed) {
        return (
            <div role="alert">
                <p>{copy.error}</p>
                <button
                    type="button"
                    className="mt-3 rounded-xl bg-[#123b48] px-4 py-3 font-bold text-white"
                    onClick={() => {
                        setFailed(false);
                        setLoadVersion((version) => version + 1);
                    }}
                >
                    {copy.retry}
                </button>
            </div>
        );
    }
    if (!ready) return <p role="status">{copy.loading}</p>;

    return (
        <section className="rounded-[2rem] bg-[#123b48] p-5 text-white sm:p-10">
            <div className="mx-auto max-w-lg">
                <p className="text-lg text-[#e2f4f3]">{copy.instructions}</p>
                {!round ? (
                    <button
                        type="button"
                        className="mt-6 w-full rounded-2xl bg-[#ffc966] px-6 py-5 text-xl font-black text-[#123b48]"
                        onClick={start}
                    >
                        {copy.start}
                    </button>
                ) : (
                    <>
                        <div className="mt-5 grid grid-cols-3 gap-3 text-center" role="status">
                            <div className="rounded-xl bg-[#215666] p-3">
                                <p className="text-sm">{copy.next}</p>
                                <p className="text-2xl font-black" data-testid="number-next">
                                    {round.finished ? '—' : round.next}
                                </p>
                            </div>
                            <div className="rounded-xl bg-[#215666] p-3">
                                <p className="text-sm">{copy.mistakes}</p>
                                <p className="text-2xl font-black" data-testid="number-mistakes">
                                    {round.mistakes}
                                </p>
                            </div>
                            <div className="rounded-xl bg-[#215666] p-3">
                                <p className="text-sm">{copy.progress}</p>
                                <p className="text-2xl font-black">
                                    {round.next - 1}/{round.tiles.length}
                                </p>
                            </div>
                        </div>
                        <div className="mt-5 grid grid-cols-4 gap-2 sm:gap-3">
                            {round.tiles.map((number, index) => {
                                const done = number < round.next;
                                return (
                                    <button
                                        key={index}
                                        type="button"
                                        aria-label={copy.number + ' ' + number}
                                        disabled={done}
                                        onClick={() => select(index)}
                                        className={
                                            'grid aspect-square touch-manipulation place-items-center rounded-xl text-2xl font-black focus-visible:outline-4 focus-visible:outline-white sm:text-4xl ' +
                                            (done
                                                ? 'bg-[#28515c] text-[#c5e0dc]'
                                                : wrong === index
                                                  ? 'bg-[#f7b2a1] text-[#642c25] ring-4 ring-[#e4664e]'
                                                  : 'bg-[#ffc966] text-[#123b48] shadow-[0_3px_0_#b27b32]')
                                        }
                                    >
                                        {number}
                                    </button>
                                );
                            })}
                        </div>
                        {round.finished && duration !== null && (
                            <div className="mt-6 text-center" role="status">
                                <p className="text-3xl font-black text-[#ffc966]">{copy.complete}</p>
                                <p className="mt-2 text-lg">
                                    {copy.time}:{' '}
                                    {new Intl.NumberFormat(locale, {
                                        minimumFractionDigits: 1,
                                        maximumFractionDigits: 1,
                                    }).format(duration / 1000)}{' '}
                                    {copy.seconds}
                                </p>
                            </div>
                        )}
                        <button
                            type="button"
                            className="mt-6 w-full rounded-xl bg-white px-4 py-3 font-bold text-[#123b48]"
                            onClick={start}
                        >
                            {copy.restart}
                        </button>
                    </>
                )}
            </div>
        </section>
    );
}
