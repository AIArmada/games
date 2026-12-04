import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { createScene } from './scene';
import type { IslandScene } from './scene';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const translations = {
    en: {
        title: 'Island expedition',
        intro: 'Collect every sparkling treasure before time runs out. Avoid the rocks!',
        instructions: 'Use arrow keys, WASD or the direction pad.',
        arena: 'Treasure Island exploration arena',
        loading: 'Preparing your island…',
        error: 'This device could not start the 3D island.',
        retry: 'Try again',
        start: 'Explore island',
        pause: 'Pause',
        resume: 'Resume',
        again: 'Explore again',
        treasures: 'Treasures',
        seconds: 'Time left',
        paused: 'Expedition paused',
        won: 'All treasures found!',
        lost: 'Time is up!',
        up: 'Move up',
        down: 'Move down',
        left: 'Move left',
        right: 'Move right',
    },
    ms: {
        title: 'Ekspedisi pulau',
        intro: 'Kumpulkan semua harta berkilauan sebelum masa tamat. Elakkan batu!',
        instructions: 'Gunakan kekunci anak panah, WASD atau pad arah.',
        arena: 'Arena penerokaan Pulau Harta Karun',
        loading: 'Menyediakan pulau anda…',
        error: 'Peranti ini tidak dapat memulakan pulau 3D.',
        retry: 'Cuba lagi',
        start: 'Terokai pulau',
        pause: 'Jeda',
        resume: 'Sambung',
        again: 'Terokai lagi',
        treasures: 'Harta',
        seconds: 'Baki masa',
        paused: 'Ekspedisi dijeda',
        won: 'Semua harta ditemui!',
        lost: 'Masa tamat!',
        up: 'Gerak ke atas',
        down: 'Gerak ke bawah',
        left: 'Gerak ke kiri',
        right: 'Gerak ke kanan',
    },
} satisfies Record<Locale, Record<string, string>>;

type Direction = 'up' | 'down' | 'left' | 'right';
type Status = 'loading' | 'ready' | 'playing' | 'paused' | 'won' | 'lost' | 'error';
const keyDirections: Record<string, Direction> = {
    ArrowUp: 'up',
    KeyW: 'up',
    ArrowDown: 'down',
    KeyS: 'down',
    ArrowLeft: 'left',
    KeyA: 'left',
    ArrowRight: 'right',
    KeyD: 'right',
};
const controls: { direction: Direction; glyph: string; placement: string }[] = [
    { direction: 'up', glyph: '↑', placement: 'col-start-2 row-start-1' },
    { direction: 'left', glyph: '←', placement: 'col-start-1 row-start-2' },
    { direction: 'down', glyph: '↓', placement: 'col-start-2 row-start-2' },
    { direction: 'right', glyph: '→', placement: 'col-start-3 row-start-2' },
];

export default function Game({ locale }: GameProps) {
    const copy = translations[locale];
    const canvas = useRef<HTMLCanvasElement>(null);
    const stage = useRef<HTMLDivElement>(null);
    const engine = useRef<{ rules: Rules; scene: IslandScene } | null>(null);
    const keys = useRef(new Set<string>());
    const pointers = useRef(new Map<number, Direction>());
    const [status, setStatus] = useState<Status>('loading');
    const [attempt, setAttempt] = useState(0);
    const [stats, setStats] = useState({ count: 0, seconds: 60, total: 6 });

    useEffect(() => {
        const element = canvas.current;
        if (!element) return;
        let cancelled = false;
        let scene: IslandScene | undefined;

        function clearAndPause() {
            keys.current.clear();
            pointers.current.clear();
            setStatus((current) => (current === 'playing' ? 'paused' : current));
        }

        function onVisibility() {
            if (document.hidden) clearAndPause();
        }

        function onContextLost(event: Event) {
            event.preventDefault();
            clearAndPause();
            setStatus('error');
        }

        window.addEventListener('blur', clearAndPause);
        document.addEventListener('visibilitychange', onVisibility);
        element.addEventListener('webglcontextlost', onContextLost);
        void loadRules()
            .then((rules) => {
                if (cancelled) return;
                rules.reset();
                scene = createScene(element, rules);
                engine.current = { rules, scene };
                setStats({ count: rules.count(), seconds: rules.secondsLeft(), total: rules.targetCount() });
                setStatus('ready');
            })
            .catch(() => {
                if (!cancelled) setStatus('error');
            });

        return () => {
            cancelled = true;
            window.removeEventListener('blur', clearAndPause);
            document.removeEventListener('visibilitychange', onVisibility);
            element.removeEventListener('webglcontextlost', onContextLost);
            keys.current.clear();
            pointers.current.clear();
            engine.current = null;
            scene?.dispose();
        };
    }, [attempt]);

    useEffect(() => {
        if (status !== 'playing') return;
        const current = engine.current;
        if (!current) return;
        let previous = performance.now();
        let frame = 0;
        function tick(now: number) {
            if (!current) return;
            const directions = new Set([...keys.current].map((key) => keyDirections[key]));
            for (const direction of pointers.current.values()) directions.add(direction);
            const x = Number(directions.has('right')) - Number(directions.has('left'));
            const z = Number(directions.has('down')) - Number(directions.has('up'));
            current.rules.advance(x, z, (now - previous) / 1000);
            previous = now;
            current.scene.draw(now);
            const count = current.rules.count();
            const seconds = current.rules.secondsLeft();
            setStats((old) => (old.count === count && old.seconds === seconds ? old : { ...old, count, seconds }));
            if (current.rules.finished()) {
                keys.current.clear();
                pointers.current.clear();
                setStatus(current.rules.won() ? 'won' : 'lost');
                return;
            }
            frame = requestAnimationFrame(tick);
        }
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [status]);

    function start() {
        const current = engine.current;
        if (!current) return;
        if (status !== 'paused') {
            current.rules.reset();
            current.scene.draw(performance.now());
            setStats({
                count: current.rules.count(),
                seconds: current.rules.secondsLeft(),
                total: current.rules.targetCount(),
            });
        }
        keys.current.clear();
        pointers.current.clear();
        setStatus('playing');
        stage.current?.focus();
    }

    function pause() {
        keys.current.clear();
        pointers.current.clear();
        setStatus('paused');
    }

    function keyDown(event: KeyboardEvent) {
        if (!keyDirections[event.code] || status !== 'playing') return;
        event.preventDefault();
        keys.current.add(event.code);
    }

    function keyUp(event: KeyboardEvent) {
        if (!keyDirections[event.code]) return;
        keys.current.delete(event.code);
        if (status === 'playing') event.preventDefault();
    }

    function press(event: PointerEvent<HTMLButtonElement>, direction: Direction) {
        if (status !== 'playing') return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, direction);
    }

    function release(event: PointerEvent<HTMLButtonElement>) {
        pointers.current.delete(event.pointerId);
    }

    return (
        <section
            className="grid gap-5 rounded-[2rem] bg-[#e6f5ed] p-4 sm:p-7"
            onKeyDown={keyDown}
            onKeyUp={keyUp}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    keys.current.clear();
                    pointers.current.clear();
                }
            }}
        >
            <div>
                <h2 className="text-2xl font-black text-[#174b45]">{copy.title}</h2>
                <p className="mt-2 text-[#385e55]">{copy.intro}</p>
            </div>
            <div className="grid grid-cols-2 gap-3 font-bold">
                <div className="rounded-2xl bg-white p-3">
                    <p className="text-sm text-[#526b63]">{copy.treasures}</p>
                    <p data-testid="island-treasures" className="text-3xl font-black text-[#174b45]">
                        {stats.count}/{stats.total}
                    </p>
                </div>
                <div className="rounded-2xl bg-white p-3">
                    <p className="text-sm text-[#526b63]">{copy.seconds}</p>
                    <p data-testid="island-time" className="text-3xl font-black tabular-nums text-[#174b45]">
                        {stats.seconds}s
                    </p>
                </div>
            </div>
            <progress
                className="h-3 w-full accent-[#22816c]"
                max={stats.total}
                value={stats.count}
                aria-label={copy.treasures}
            />
            <div
                ref={stage}
                tabIndex={0}
                aria-label={copy.arena}
                className="relative aspect-square overflow-hidden rounded-3xl bg-[#83d9dc] focus-visible:outline-4 focus-visible:outline-[#196f62] sm:aspect-[4/3]"
            >
                <canvas key={attempt} ref={canvas} data-testid="island-canvas" className="block size-full" />
                {status !== 'playing' && (
                    <div className="absolute inset-0 grid place-items-center bg-[#133a44]/35 p-4">
                        <div className="w-full max-w-xs rounded-3xl bg-white p-5 text-center shadow-lg">
                            <p role="status" className="text-xl font-black text-[#174b45]">
                                {status === 'loading'
                                    ? copy.loading
                                    : status === 'error'
                                      ? copy.error
                                      : status === 'paused'
                                        ? copy.paused
                                        : status === 'won'
                                          ? copy.won
                                          : status === 'lost'
                                            ? copy.lost
                                            : copy.title}
                            </p>
                            {status !== 'loading' && (
                                <button
                                    type="button"
                                    className="mt-4 w-full rounded-xl bg-[#196f62] px-4 py-3 font-bold text-white"
                                    onClick={
                                        status === 'error'
                                            ? () => {
                                                  setStatus('loading');
                                                  setAttempt((value) => value + 1);
                                              }
                                            : start
                                    }
                                >
                                    {status === 'error'
                                        ? copy.retry
                                        : status === 'paused'
                                          ? copy.resume
                                          : status === 'ready'
                                            ? copy.start
                                            : copy.again}
                                </button>
                            )}
                        </div>
                    </div>
                )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="grid grid-cols-3 grid-rows-2 gap-2" aria-label={copy.instructions}>
                    {controls.map(({ direction, glyph, placement }) => (
                        <button
                            key={direction}
                            type="button"
                            disabled={status !== 'playing'}
                            aria-label={copy[direction]}
                            onPointerDown={(event) => press(event, direction)}
                            onPointerUp={release}
                            onPointerCancel={release}
                            onLostPointerCapture={release}
                            className={`${placement} size-14 touch-none rounded-2xl bg-[#196f62] text-2xl font-black text-white shadow-sm focus-visible:outline-4 focus-visible:outline-[#ffcf67] disabled:opacity-40`}
                        >
                            {glyph}
                        </button>
                    ))}
                </div>
                <div className="max-w-xs text-sm text-[#385e55]">
                    <p>{copy.instructions}</p>
                    <button
                        type="button"
                        disabled={status !== 'playing'}
                        onClick={pause}
                        className="mt-3 rounded-xl border border-[#196f62] px-4 py-2 font-bold text-[#196f62] disabled:opacity-40"
                    >
                        {copy.pause}
                    </button>
                </div>
            </div>
        </section>
    );
}
