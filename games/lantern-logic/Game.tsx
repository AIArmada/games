import { useEffect, useRef, useState } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const translations = {
    en: {
        instructions: 'Turn off every lantern. Each move toggles the chosen lantern and its immediate neighbours.',
        start: 'Start puzzle',
        restart: 'New puzzle',
        moves: 'Moves',
        lantern: 'Lantern',
        lit: 'On',
        dark: 'Off',
        complete: 'All lanterns out!',
        loading: 'Lighting the lanterns…',
        error: 'The puzzle could not load.',
        retry: 'Retry',
    },
    ms: {
        instructions: 'Padamkan semua tanglung. Setiap langkah menukar keadaan tanglung pilihan dan jiran terdekatnya.',
        start: 'Mula teka-teki',
        restart: 'Teka-teki baharu',
        moves: 'Langkah',
        lantern: 'Tanglung',
        lit: 'Menyala',
        dark: 'Padam',
        complete: 'Semua tanglung padam!',
        loading: 'Menyalakan tanglung…',
        error: 'Teka-teki gagal dimuatkan.',
        retry: 'Cuba lagi',
    },
} satisfies Record<Locale, Record<string, string>>;

function readRound(rules: Rules) {
    return {
        lights: Array.from({ length: rules.count() }, (_, index) => rules.lit(index) === 1),
        moves: rules.moves(),
        finished: rules.finished() === 1,
    };
}

export default function Game({ locale }: GameProps) {
    const copy = translations[locale];
    const engine = useRef<Rules | null>(null);
    const [ready, setReady] = useState(false);
    const [failed, setFailed] = useState(false);
    const [loadVersion, setLoadVersion] = useState(0);
    const [round, setRound] = useState<ReturnType<typeof readRound> | null>(null);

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
        setRound(readRound(rules));
    }

    function toggle(index: number) {
        const rules = engine.current;
        if (rules?.toggle(index)) setRound(readRound(rules));
    }

    if (failed) {
        return (
            <div role="alert">
                <p>{copy.error}</p>
                <button
                    type="button"
                    className="mt-3 rounded-xl bg-[#174b42] px-4 py-3 font-bold text-white"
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
        <section className="rounded-[2rem] bg-[#153d39] p-5 text-white sm:p-10">
            <div className="mx-auto max-w-lg">
                <p className="text-lg text-[#d6eee2]">{copy.instructions}</p>
                {!round ? (
                    <button
                        type="button"
                        className="mt-6 w-full rounded-2xl bg-[#ffd477] px-6 py-5 text-xl font-black text-[#153d39]"
                        onClick={start}
                    >
                        {copy.start}
                    </button>
                ) : (
                    <>
                        <p className="mt-5 text-xl font-bold" role="status">
                            {copy.moves}: <span data-testid="lantern-moves">{round.moves}</span>
                        </p>
                        <div className="mt-5 grid grid-cols-4 gap-2 sm:gap-3">
                            {round.lights.map((lit, index) => (
                                <button
                                    key={index}
                                    type="button"
                                    aria-label={copy.lantern + ' ' + (index + 1)}
                                    aria-pressed={lit}
                                    disabled={round.finished}
                                    onClick={() => toggle(index)}
                                    className={
                                        'grid aspect-square touch-manipulation place-items-center rounded-2xl border-2 font-bold focus-visible:outline-4 focus-visible:outline-white ' +
                                        (lit
                                            ? 'border-[#ffe4a0] bg-[#ffd477] text-[#153d39] shadow-[0_0_18px_#eeb94b]'
                                            : 'border-[#668a80] bg-[#244f48] text-white')
                                    }
                                >
                                    <span>{lit ? copy.lit : copy.dark}</span>
                                </button>
                            ))}
                        </div>
                        {round.finished && (
                            <p className="mt-6 text-center text-3xl font-black text-[#ffd477]" role="status">
                                {copy.complete}
                            </p>
                        )}
                        <button
                            type="button"
                            className="mt-6 w-full rounded-xl bg-white px-4 py-3 font-bold text-[#153d39]"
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
