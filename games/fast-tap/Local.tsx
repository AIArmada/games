import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameProps } from '../../resources/js/features/games/contracts';
import { useLocalGamepads, useLocalInput } from '../../resources/js/features/games/local-input';
import type { LocalPlayer } from '../../resources/js/features/games/local-input';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const copy = {
    en: {
        title: 'Fast Tap duel',
        start: 'Start duel',
        replay: 'Play duel again',
        instructions: 'Player 1 presses A, player 2 presses L, or tap your own button. Ten seconds to win!',
        player: 'Player',
        controller: 'Controller',
        noController: 'Keyboard / touch',
        controllerHint:
            'Connect a standard gamepad, press a button to wake it, then assign it to a player. Press the bottom face button to tap.',
        time: 'Time left',
        loading: 'Getting ready…',
        failed: 'Unable to load the duel.',
        retry: 'Retry duel',
        tie: 'Draw!',
        wins: 'wins!',
    },
    ms: {
        title: 'Duel Tepuk Pantas',
        start: 'Mula duel',
        replay: 'Main duel lagi',
        instructions: 'Pemain 1 tekan A, pemain 2 tekan L, atau sentuh butang sendiri. Sepuluh saat untuk menang!',
        player: 'Pemain',
        controller: 'Alat kawalan',
        noController: 'Papan kekunci / sentuhan',
        controllerHint:
            'Sambungkan alat kawalan standard, tekan butang untuk mengaktifkannya, kemudian pilih pemain. Tekan butang muka bawah untuk menepuk.',
        time: 'Baki masa',
        loading: 'Sedang bersedia…',
        failed: 'Duel gagal dimuatkan.',
        retry: 'Cuba duel lagi',
        tie: 'Seri!',
        wins: 'menang!',
    },
};

type Phase = 'loading' | 'ready' | 'playing' | 'finished' | 'error';

export default function Local({ locale }: GameProps) {
    const text = copy[locale];
    const [phase, setPhase] = useState<Phase>('loading');
    const [scores, setScores] = useState<[number, number]>([0, 0]);
    const [remaining, setRemaining] = useState(0);
    const [attempt, setAttempt] = useState(0);
    const engines = useRef<[Rules, Rules] | null>(null);
    const started = useRef(0);
    const active = useRef(false);

    useEffect(() => {
        let cancelled = false;
        void Promise.all([loadRules(), loadRules()])
            .then((loaded) => {
                if (cancelled) return;
                engines.current = loaded;
                setRemaining(loaded[0].duration_ms());
                setPhase('ready');
            })
            .catch(() => {
                if (!cancelled) setPhase('error');
            });
        return () => {
            cancelled = true;
            active.current = false;
            engines.current = null;
        };
    }, [attempt]);

    const tap = useCallback((player: LocalPlayer) => {
        if (!active.current || !engines.current) return;
        const score = engines.current[player].tap(Math.floor(performance.now() - started.current));
        setScores((previous) => (player === 0 ? [score, previous[1]] : [previous[0], score]));
    }, []);
    useLocalInput(phase === 'playing', tap);
    const gamepads = useLocalGamepads(phase === 'playing', tap);

    useEffect(() => {
        if (phase !== 'playing') return;
        let frame = 0;
        function update() {
            if (!active.current || !engines.current) return;
            const left = Math.max(0, engines.current[0].duration_ms() - (performance.now() - started.current));
            setRemaining(Math.ceil(left / 100) * 100);
            if (left === 0) {
                active.current = false;
                setScores([engines.current[0].score(), engines.current[1].score()]);
                setPhase('finished');
                return;
            }
            frame = requestAnimationFrame(update);
        }
        frame = requestAnimationFrame(update);
        return () => cancelAnimationFrame(frame);
    }, [phase]);

    function start() {
        if (!engines.current || active.current) return;
        for (const engine of engines.current) engine.reset();
        setScores([0, 0]);
        setRemaining(engines.current[0].duration_ms());
        started.current = performance.now();
        active.current = true;
        setPhase('playing');
    }

    return (
        <section className="grid gap-5 rounded-[2rem] bg-[#174b45] p-5 text-center text-white sm:p-10">
            <h2 className="text-3xl font-black">{text.title}</h2>
            <p>{text.instructions}</p>
            <p className="text-sm">{text.controllerHint}</p>
            <p className="text-2xl font-black tabular-nums">
                {text.time}: {(remaining / 1000).toFixed(1)}
            </p>
            <div className="grid grid-cols-2 gap-3">
                {([0, 1] as const).map((player) => (
                    <div key={player} className="grid gap-3 rounded-2xl bg-white/10 p-3">
                        <p className="font-bold">
                            {text.player} {player + 1}
                        </p>
                        <label className="grid gap-1 text-sm">
                            {text.controller} {player + 1}
                            <select
                                className="min-w-0 rounded-lg bg-white p-2 text-[#174b45]"
                                aria-label={text.controller + ' ' + (player + 1)}
                                value={gamepads.assigned[player] ?? ''}
                                onChange={(event) =>
                                    gamepads.assign(
                                        player,
                                        event.target.value === '' ? null : Number(event.target.value),
                                    )
                                }
                            >
                                <option value="">{text.noController}</option>
                                {gamepads.available.map((index) => (
                                    <option
                                        key={index}
                                        value={index}
                                        disabled={gamepads.assigned[1 - player] === index}
                                    >
                                        {text.controller} {index + 1}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <p data-testid={'local-score-' + player} className="text-4xl font-black tabular-nums">
                            {scores[player]}
                        </p>
                        <button
                            type="button"
                            disabled={phase !== 'playing'}
                            onClick={() => tap(player)}
                            onKeyDown={(event) => {
                                if (event.repeat && (event.key === ' ' || event.key === 'Enter'))
                                    event.preventDefault();
                            }}
                            className="min-h-28 touch-manipulation rounded-2xl bg-[#ffcf67] p-3 text-2xl font-black text-[#174b45] disabled:opacity-50"
                            aria-label={text.player + ' ' + (player + 1)}
                        >
                            {player === 0 ? 'A' : 'L'}
                        </button>
                    </div>
                ))}
            </div>
            {phase === 'loading' && <p role="status">{text.loading}</p>}
            {phase === 'error' && (
                <>
                    <p role="alert">{text.failed}</p>
                    <button
                        type="button"
                        onClick={() => {
                            setPhase('loading');
                            setAttempt((value) => value + 1);
                        }}
                    >
                        {text.retry}
                    </button>
                </>
            )}
            {phase === 'finished' && (
                <p role="status" className="text-2xl font-black">
                    {scores[0] === scores[1]
                        ? text.tie
                        : text.player + ' ' + (scores[0] > scores[1] ? 1 : 2) + ' ' + text.wins}
                </p>
            )}
            {(phase === 'ready' || phase === 'finished') && (
                <button type="button" className="rounded-xl bg-white p-4 font-bold text-[#174b45]" onClick={start}>
                    {phase === 'ready' ? text.start : text.replay}
                </button>
            )}
        </section>
    );
}
