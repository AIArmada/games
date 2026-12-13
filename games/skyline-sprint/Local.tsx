import { useEffect, useRef, useState } from 'react';
import type { LocalGameProps } from '../../resources/js/features/games/contracts';
import { createSplitInput } from '../../resources/js/features/games/held-input';
import SplitScreen from '../../resources/js/features/games/SplitScreen';
import { createScene } from './scene';
import type { RaceScene } from './scene';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const copy = {
    en: {
        title: 'Skyline split-screen race',
        instructions:
            'Race the same course side by side. Player 1 uses A/D, S and W; player 2 uses the arrow keys. Hold your own touch controls to steer, brake or boost.',
        player: 'Player',
        start: 'Start split-screen race',
        pause: 'Pause both',
        paused: 'Both races paused',
        resume: 'Resume both',
        replay: 'Race again',
        retry: 'Retry race',
        loading: 'Preparing both circuits…',
        error: 'Unable to load both circuits on this device.',
        distance: 'Distance',
        time: 'Time',
        speed: 'Speed',
        left: 'Steer left',
        right: 'Steer right',
        brake: 'Brake',
        boost: 'Boost',
        draw: 'Draw!',
        wins: 'wins!',
    },
    ms: {
        title: 'Perlumbaan Skyline skrin berbelah',
        instructions:
            'Berlumba di litar sama. Pemain 1 menggunakan A/D, S dan W; pemain 2 menggunakan kekunci anak panah. Tahan kawalan sentuh sendiri untuk belok, brek atau pecut.',
        player: 'Pemain',
        start: 'Mula perlumbaan skrin berbelah',
        pause: 'Jeda kedua-dua',
        paused: 'Kedua-dua perlumbaan dijeda',
        resume: 'Sambung kedua-dua',
        replay: 'Lumba lagi',
        retry: 'Cuba lagi',
        loading: 'Menyediakan kedua-dua litar…',
        error: 'Gagal memuatkan kedua-dua litar pada peranti ini.',
        distance: 'Jarak',
        time: 'Masa',
        speed: 'Kelajuan',
        left: 'Belok kiri',
        right: 'Belok kanan',
        brake: 'Brek',
        boost: 'Pecut',
        draw: 'Seri!',
        wins: 'menang!',
    },
};

type Action = 'left' | 'right' | 'brake' | 'boost';
type Status = 'loading' | 'ready' | 'playing' | 'paused' | 'finished' | 'error';
type Engine = { rules: Rules; scene: RaceScene };
type Pair<T> = [T, T];
const players = [0, 1] as const;
const actions: Action[] = ['left', 'right', 'brake', 'boost'];
const glyphs = { left: '←', right: '→', brake: '■', boost: '⚡' };

function read(rules: Rules) {
    return { distance: rules.distance(), length: rules.length(), elapsed: rules.elapsed(), speed: rules.speed() };
}

type Stats = ReturnType<typeof read>;
const initial: Stats = { distance: 0, length: 620, elapsed: 0, speed: 12 };

export default function Local({ locale }: LocalGameProps) {
    const text = copy[locale];
    const canvases = useRef<Pair<HTMLCanvasElement | null>>([null, null]);
    const engines = useRef<Pair<Engine> | null>(null);
    const stage = useRef<HTMLElement>(null);
    const [input] = useState(() =>
        createSplitInput<Action>([
            { KeyA: 'left', KeyD: 'right', KeyS: 'brake', KeyW: 'boost' },
            { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'brake', ArrowUp: 'boost' },
        ]),
    );
    const [status, setStatus] = useState<Status>('loading');
    const [attempt, setAttempt] = useState(0);
    const [stats, setStats] = useState<Pair<Stats>>([initial, initial]);
    const [winner, setWinner] = useState(0);

    useEffect(() => {
        const elements = canvases.current;
        const first = elements[0];
        const second = elements[1];
        if (!first || !second) return;
        let cancelled = false;
        let created: Engine[] = [];

        function dispose() {
            engines.current = null;
            for (const engine of created) engine.scene.dispose();
            created = [];
        }

        function pause() {
            input.clear();
            setStatus((current) => (current === 'playing' ? 'paused' : current));
        }

        function visibility() {
            if (document.hidden) pause();
        }

        function lost(event: Event) {
            event.preventDefault();
            cancelled = true;
            input.clear();
            dispose();
            setStatus('error');
        }

        window.addEventListener('blur', pause);
        document.addEventListener('visibilitychange', visibility);
        first.addEventListener('webglcontextlost', lost);
        second.addEventListener('webglcontextlost', lost);

        void Promise.all([loadRules(), loadRules()])
            .then((rules) => {
                if (cancelled) return;
                for (const player of players) {
                    rules[player].reset();
                    const scene = createScene(player === 0 ? first : second, rules[player]);
                    created.push({ rules: rules[player], scene });
                    scene.quality('low');
                }
                engines.current = [created[0], created[1]];
                setStats([read(rules[0]), read(rules[1])]);
                setStatus('ready');
            })
            .catch(() => {
                if (cancelled) return;
                dispose();
                setStatus('error');
            });

        return () => {
            cancelled = true;
            input.clear();
            window.removeEventListener('blur', pause);
            document.removeEventListener('visibilitychange', visibility);
            first.removeEventListener('webglcontextlost', lost);
            second.removeEventListener('webglcontextlost', lost);
            dispose();
        };
    }, [attempt, input]);

    useEffect(() => {
        if (status !== 'playing') return;
        let previous = performance.now();
        let lastStats = previous;
        let frame = 0;
        function tick(now: number) {
            const current = engines.current;
            if (!current) return;
            const dt = (now - previous) / 1000;
            previous = now;
            for (const player of players) {
                const { rules, scene } = current[player];
                if (rules.finished()) continue;
                const active = input.players[player].active();
                rules.advance(
                    Number(active.has('right')) - Number(active.has('left')),
                    Number(active.has('brake')),
                    Number(active.has('boost')),
                    dt,
                );
                scene.draw(now, dt * 1000);
            }
            const done = current.every(({ rules }) => rules.finished());
            if (done || now - lastStats >= 100) {
                lastStats = now;
                setStats([read(current[0].rules), read(current[1].rules)]);
            }
            if (done) {
                input.clear();
                const a = current[0].rules;
                const b = current[1].rules;
                setWinner(a.splitWinner(a.distance(), a.elapsed(), b.distance(), b.elapsed()));
                setStatus('finished');
                return;
            }
            frame = requestAnimationFrame(tick);
        }
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [status, input]);

    function start() {
        const current = engines.current;
        if (!current) return;
        input.clear();
        if (status !== 'paused') {
            for (const { rules, scene } of current) {
                rules.reset();
                scene.draw(performance.now());
            }
            setStats([read(current[0].rules), read(current[1].rules)]);
            setWinner(0);
        }
        setStatus('playing');
        stage.current?.focus();
    }

    function pause() {
        input.clear();
        setStatus('paused');
    }

    function pane(player: 0 | 1) {
        return (
            <section className="grid gap-2 rounded-2xl bg-white p-2">
                <h3 className="font-black">
                    {text.player} {player + 1}
                </h3>
                <div className="relative aspect-video overflow-hidden rounded-xl bg-[#9cdaee]">
                    <canvas
                        key={attempt}
                        ref={(element) => {
                            canvases.current[player] = element;
                        }}
                        data-testid={'split-canvas-' + player}
                        className="block size-full"
                        aria-label={text.player + ' ' + (player + 1)}
                    />
                </div>
                <div className="grid grid-cols-3 gap-1 text-xs font-bold tabular-nums sm:text-sm">
                    <p data-testid={'split-distance-' + player} data-value={stats[player].distance}>
                        {text.distance}: {Math.round(stats[player].distance)} m
                    </p>
                    <p data-testid={'split-time-' + player} data-value={stats[player].elapsed}>
                        {text.time}: {stats[player].elapsed.toFixed(2)} s
                    </p>
                    <p>
                        {text.speed}: {Math.round(stats[player].speed * 3.6)} km/h
                    </p>
                </div>
                <progress
                    aria-label={text.player + ' ' + (player + 1) + ' ' + text.distance}
                    className="w-full accent-[#087e74]"
                    max={stats[player].length}
                    value={stats[player].distance}
                />
                <div className="grid grid-cols-4 gap-1">
                    {actions.map((action) => (
                        <button
                            key={action}
                            type="button"
                            aria-label={text.player + ' ' + (player + 1) + ' ' + text[action]}
                            disabled={status !== 'playing'}
                            onPointerDown={(event) => input.players[player].press(event, action, status === 'playing')}
                            onPointerUp={input.players[player].release}
                            onPointerCancel={input.players[player].release}
                            onLostPointerCapture={input.players[player].release}
                            className="min-h-12 touch-none rounded-xl bg-[#254e6a] p-2 font-bold text-white disabled:opacity-40"
                        >
                            {glyphs[action]}
                        </button>
                    ))}
                </div>
            </section>
        );
    }

    return (
        <section
            ref={stage}
            tabIndex={-1}
            className="grid gap-4 rounded-[2rem] bg-[#e5f1f5] p-3 text-[#17394e] sm:p-6"
            onKeyDown={(event) => input.keyDown(event, status === 'playing')}
            onKeyUp={(event) => input.keyUp(event)}
            onBlur={(event) => input.blur(event)}
        >
            <h2 className="text-2xl font-black">{text.title}</h2>
            <p>{text.instructions}</p>
            <SplitScreen panes={[pane(0), pane(1)]} />
            {status === 'loading' && <p role="status">{text.loading}</p>}
            {status === 'paused' && <p role="status">{text.paused}</p>}
            {status === 'error' && <p role="alert">{text.error}</p>}
            {status === 'finished' && (
                <p role="status" data-testid="split-result" data-winner={winner} className="text-2xl font-black">
                    {winner === 0 ? text.draw : text.player + ' ' + winner + ' ' + text.wins}
                </p>
            )}
            {status !== 'loading' && (
                <button
                    type="button"
                    className="rounded-xl bg-[#087e74] p-4 font-bold text-white"
                    onClick={
                        status === 'playing'
                            ? pause
                            : status === 'error'
                              ? () => {
                                    setStatus('loading');
                                    setAttempt((value) => value + 1);
                                }
                              : start
                    }
                >
                    {status === 'playing'
                        ? text.pause
                        : status === 'paused'
                          ? text.resume
                          : status === 'finished'
                            ? text.replay
                            : status === 'error'
                              ? text.retry
                              : text.start}
                </button>
            )}
        </section>
    );
}
