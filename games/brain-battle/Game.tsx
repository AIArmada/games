import { useEffect, useRef, useState } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import questions from './questions.json';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const translations = {
    en: {
        loading: 'Preparing questions…',
        error: 'Unable to load the quiz.',
        progress: 'Question',
        score: 'Score',
        correct: 'Correct!',
        incorrect: 'Not quite. The answer is:',
        next: 'Next question',
        results: 'See results',
        complete: 'Quiz complete!',
        again: 'Play again',
    },
    ms: {
        loading: 'Menyediakan soalan…',
        error: 'Kuiz gagal dimuatkan.',
        progress: 'Soalan',
        score: 'Markah',
        correct: 'Betul!',
        incorrect: 'Kurang tepat. Jawapannya ialah:',
        next: 'Soalan seterusnya',
        results: 'Lihat keputusan',
        complete: 'Kuiz selesai!',
        again: 'Main lagi',
    },
} satisfies Record<Locale, Record<string, string>>;

function snapshot(rules: Rules) {
    return {
        question: rules.question(),
        position: rules.position(),
        score: rules.score(),
        total: rules.total(),
        finished: rules.finished() === 1,
    };
}

type State = ReturnType<typeof snapshot>;

export default function Game({ locale }: GameProps) {
    const copy = translations[locale];
    const engine = useRef<Rules | null>(null);
    const [state, setState] = useState<State | null>(null);
    const [selection, setSelection] = useState<number | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void loadRules()
            .then((rules) => {
                if (cancelled) return;
                engine.current = rules;
                rules.reset(crypto.getRandomValues(new Uint32Array(1))[0]);
                setState(snapshot(rules));
            })
            .catch(() => {
                if (!cancelled) setFailed(true);
            });
        return () => {
            cancelled = true;
            engine.current = null;
        };
    }, []);

    function answer(option: number) {
        const rules = engine.current;
        if (!rules || rules.answer(option) === 0) return;
        setSelection(option);
        setState(snapshot(rules));
    }

    function next() {
        const rules = engine.current;
        if (!rules || rules.next() !== 1) return;
        setSelection(null);
        setState(snapshot(rules));
    }

    function restart() {
        const rules = engine.current;
        if (!rules) return;
        rules.reset(crypto.getRandomValues(new Uint32Array(1))[0]);
        setSelection(null);
        setState(snapshot(rules));
    }

    if (failed) return <p role="alert">{copy.error}</p>;
    if (!state) return <p role="status">{copy.loading}</p>;

    const item = questions[state.question];
    const question = item?.[locale];

    return (
        <section className="rounded-[2rem] bg-[#254b83] p-5 text-white sm:p-10">
            <div className="mx-auto max-w-2xl">
                <div className="flex justify-between gap-4 font-bold">
                    <p>
                        {copy.progress} {Math.min(state.position + 1, state.total)}/{state.total}
                    </p>
                    <p>
                        {copy.score}: <span data-testid="quiz-score">{state.score}</span>/{state.total}
                    </p>
                </div>
                <progress
                    className="mt-4 h-3 w-full accent-[#ffcf67]"
                    value={state.position}
                    max={state.total}
                    aria-label={copy.progress}
                />
                {state.finished ? (
                    <div className="py-10 text-center">
                        <h2 className="text-4xl font-black" role="status">
                            {copy.complete}
                        </h2>
                        <p className="my-7 text-6xl font-black text-[#ffcf67]">
                            {state.score}/{state.total}
                        </p>
                        <button
                            type="button"
                            className="rounded-xl bg-[#ffcf67] px-6 py-4 font-black text-[#254b83]"
                            onClick={restart}
                        >
                            {copy.again}
                        </button>
                    </div>
                ) : question ? (
                    <>
                        <h2 className="mt-8 text-3xl font-black">{question.question}</h2>
                        <div className="mt-6 grid gap-3 sm:grid-cols-2">
                            {question.options.map((option, index) => (
                                <button
                                    key={index}
                                    type="button"
                                    data-testid={'quiz-option-' + index}
                                    disabled={selection !== null}
                                    onClick={() => answer(index)}
                                    className="min-h-16 rounded-xl bg-white px-4 py-3 text-left font-bold text-[#254b83] focus-visible:outline-4 focus-visible:outline-[#ffcf67] disabled:opacity-80"
                                >
                                    {option}
                                </button>
                            ))}
                        </div>
                        {selection !== null && (
                            <div className="mt-6 rounded-xl bg-white/10 p-4">
                                <p role="status" className="font-bold">
                                    {selection === item.correct
                                        ? copy.correct
                                        : copy.incorrect + ' ' + question.options[item.correct]}
                                </p>
                                <button
                                    type="button"
                                    className="mt-4 rounded-xl bg-[#ffcf67] px-5 py-3 font-black text-[#254b83]"
                                    onClick={next}
                                >
                                    {state.position + 1 === state.total ? copy.results : copy.next}
                                </button>
                            </div>
                        )}
                    </>
                ) : (
                    <p role="alert">{copy.error}</p>
                )}
            </div>
        </section>
    );
}
