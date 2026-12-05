import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { createScene } from './scene';
import type { RaceScene } from './scene';
import { loadRules } from './wasm';
import type { Rules } from './wasm';

const translations = {
    en: {
        title: 'Coastal skyway',
        intro: 'Race three rivals on a 620 m skyway. Collect turquoise energy gates, avoid orange barriers and use boost to race for first place.',
        instructions:
            'Steer with A/D or ←/→. Brake with S or ↓. Hold Space or ↑ to boost. On touchscreens, hold the controls below.',
        loading: 'Preparing the circuit…',
        error: 'This device could not start the 3D circuit.',
        ready: 'Ready to race?',
        start: 'Start race',
        pause: 'Pause',
        paused: 'Race paused',
        resume: 'Resume',
        again: 'Race again',
        retry: 'Try again',
        results: 'Race results',
        timeout: 'Time is up!',
        position: 'Position',
        speed: 'Speed',
        distance: 'Course',
        energy: 'Boost energy',
        gates: 'Energy gates',
        hits: 'Barrier hits',
        time: 'Time left',
        finishTime: 'Race time',
        left: 'Steer left',
        right: 'Steer right',
        brake: 'Brake',
        boost: 'Boost',
        quality: 'Graphics',
        standard: 'Standard',
        low: 'Low',
        arena: 'Skyline Sprint 3D circuit',
        rank: 'Final position',
    },
    ms: {
        title: 'Litar pesisir',
        intro: 'Berlumba dengan tiga pencabar di litar 620 m. Kumpul tenaga biru kehijauan, elak penghadang jingga dan pecut untuk menjadi juara.',
        instructions:
            'Belok dengan A/D atau ←/→. Brek dengan S atau ↓. Tahan Space atau ↑ untuk pecut. Pada skrin sentuh, tahan kawalan di bawah.',
        loading: 'Menyediakan litar…',
        error: 'Peranti ini tidak dapat memulakan litar 3D.',
        ready: 'Sedia berlumba?',
        start: 'Mula berlumba',
        pause: 'Jeda',
        paused: 'Perlumbaan dijeda',
        resume: 'Sambung',
        again: 'Lumba lagi',
        retry: 'Cuba lagi',
        results: 'Keputusan perlumbaan',
        timeout: 'Masa tamat!',
        position: 'Kedudukan',
        speed: 'Kelajuan',
        distance: 'Litar',
        energy: 'Tenaga pecut',
        gates: 'Pintu tenaga',
        hits: 'Pelanggaran',
        time: 'Baki masa',
        finishTime: 'Masa perlumbaan',
        left: 'Belok kiri',
        right: 'Belok kanan',
        brake: 'Brek',
        boost: 'Pecut',
        quality: 'Grafik',
        standard: 'Standard',
        low: 'Rendah',
        arena: 'Litar 3D Skyline Sprint',
        rank: 'Kedudukan akhir',
    },
} satisfies Record<Locale, Record<string, string>>;

type Action = 'left' | 'right' | 'brake' | 'boost';
type Status = 'loading' | 'ready' | 'playing' | 'paused' | 'finished' | 'timeout' | 'error';
type Quality = 'standard' | 'low';
const actions: Record<string, Action> = {
    ArrowLeft: 'left',
    KeyA: 'left',
    ArrowRight: 'right',
    KeyD: 'right',
    ArrowDown: 'brake',
    KeyS: 'brake',
    ArrowUp: 'boost',
    Space: 'boost',
};
const controls: { action: Action; glyph: string; style: string }[] = [
    { action: 'left', glyph: '←', style: 'bg-[#254e6a]' },
    { action: 'right', glyph: '→', style: 'bg-[#254e6a]' },
    { action: 'brake', glyph: '■', style: 'bg-[#b64b36]' },
    { action: 'boost', glyph: '⚡', style: 'bg-[#087e74]' },
];

function count(mask: number) {
    let total = 0;
    for (let bits = mask >>> 0; bits; bits >>>= 1) total += bits & 1;
    return total;
}

function read(rules: Rules) {
    return {
        distance: Math.round(rules.distance()),
        speed: Math.round(rules.speed() * 3.6),
        energy: Math.round(rules.energy()),
        position: rules.position(),
        gates: count(rules.gates()),
        hits: count(rules.hits()),
        seconds: Math.ceil(rules.duration() - rules.elapsed()),
        elapsed: rules.elapsed().toFixed(1),
        length: rules.length(),
        total: rules.gateCount(),
    };
}

const initial = {
    distance: 0,
    speed: 43,
    energy: 60,
    position: 1,
    gates: 0,
    hits: 0,
    seconds: 55,
    elapsed: '0.0',
    length: 620,
    total: 6,
};

export default function Game({ locale }: GameProps) {
    const copy = translations[locale];
    const canvas = useRef<HTMLCanvasElement>(null);
    const stage = useRef<HTMLDivElement>(null);
    const engine = useRef<{ rules: Rules; scene: RaceScene } | null>(null);
    const keys = useRef(new Set<string>());
    const pointers = useRef(new Map<number, Action>());
    const [status, setStatus] = useState<Status>('loading');
    const [attempt, setAttempt] = useState(0);
    const [stats, setStats] = useState(initial);
    const [quality, setQuality] = useState<Quality>('standard');

    useEffect(() => {
        const element = canvas.current;
        if (!element) return;
        let cancelled = false;
        let scene: RaceScene | undefined;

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
                setStats(read(rules));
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
        engine.current?.scene.quality(quality);
    }, [quality, status === 'ready']);

    useEffect(() => {
        if (status !== 'playing') return;
        const current = engine.current;
        if (!current) return;
        let previous = performance.now();
        let lastStats = previous;
        let frame = 0;

        function tick(now: number) {
            if (!current) return;
            const active = new Set([...keys.current].map((key) => actions[key]));
            for (const action of pointers.current.values()) active.add(action);
            const steer = Number(active.has('right')) - Number(active.has('left'));
            current.rules.advance(
                steer,
                Number(active.has('brake')),
                Number(active.has('boost')),
                (now - previous) / 1000,
            );
            previous = now;
            current.scene.draw(now);
            const done = Boolean(current.rules.finished());
            if (done || now - lastStats >= 100) {
                lastStats = now;
                setStats(read(current.rules));
            }
            if (done) {
                keys.current.clear();
                pointers.current.clear();
                setStatus(current.rules.completed() ? 'finished' : 'timeout');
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
            setStats(read(current.rules));
        }
        keys.current.clear();
        pointers.current.clear();
        setStatus('playing');
        stage.current?.focus();
    }

    function pause() {
        keys.current.clear();
        pointers.current.clear();
        if (engine.current) setStats(read(engine.current.rules));
        setStatus('paused');
    }

    function keyDown(event: KeyboardEvent) {
        if (!actions[event.code] || status !== 'playing' || event.target instanceof HTMLSelectElement) return;
        event.preventDefault();
        keys.current.add(event.code);
    }

    function keyUp(event: KeyboardEvent) {
        if (!actions[event.code]) return;
        keys.current.delete(event.code);
        if (status === 'playing' && !(event.target instanceof HTMLSelectElement)) event.preventDefault();
    }

    function press(event: PointerEvent<HTMLButtonElement>, action: Action) {
        if (status !== 'playing') return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, action);
    }

    function release(event: PointerEvent<HTMLButtonElement>) {
        pointers.current.delete(event.pointerId);
    }

    const result = status === 'finished' || status === 'timeout';

    return (
        <section
            className="grid gap-4 rounded-[2rem] bg-[#e5f1f5] p-3 text-[#17394e] sm:p-6"
            onKeyDown={keyDown}
            onKeyUp={keyUp}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    keys.current.clear();
                    pointers.current.clear();
                }
            }}
        >
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="max-w-xl">
                    <h2 className="text-2xl font-black sm:text-3xl">{copy.title}</h2>
                    <p className="mt-1 text-sm leading-relaxed">{copy.intro}</p>
                </div>
                <label className="flex items-center gap-2 text-sm font-bold">
                    {copy.quality}
                    <select
                        value={quality}
                        onChange={(event) => setQuality(event.target.value === 'low' ? 'low' : 'standard')}
                        className="rounded-xl border border-[#9cb4c2] bg-white px-3 py-2"
                    >
                        <option value="standard">{copy.standard}</option>
                        <option value="low">{copy.low}</option>
                    </select>
                </label>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
                <div className="rounded-2xl bg-white p-2 sm:p-4">
                    <p className="text-xs font-bold sm:text-sm">{copy.position}</p>
                    <p data-testid="race-position" className="text-2xl font-black tabular-nums sm:text-4xl">
                        {stats.position}
                        <span className="text-sm text-[#618092]">/4</span>
                    </p>
                </div>
                <div className="rounded-2xl bg-white p-2 sm:p-4">
                    <p className="text-xs font-bold sm:text-sm">{copy.speed}</p>
                    <p data-testid="race-speed" className="text-2xl font-black tabular-nums sm:text-4xl">
                        {stats.speed}
                        <span className="ml-1 text-xs text-[#618092]">km/h</span>
                    </p>
                </div>
                <div className="rounded-2xl bg-white p-2 sm:p-4">
                    <p className="text-xs font-bold sm:text-sm">{copy.time}</p>
                    <p data-testid="race-time" className="text-2xl font-black tabular-nums sm:text-4xl">
                        {stats.seconds}s
                    </p>
                </div>
            </div>
            <div
                ref={stage}
                tabIndex={0}
                aria-label={copy.arena}
                className="relative aspect-[4/3] overflow-hidden rounded-3xl bg-[#9cdaee] focus-visible:outline-4 focus-visible:outline-[#087e74] sm:aspect-video"
            >
                <canvas key={attempt} ref={canvas} data-testid="race-canvas" className="block size-full" />
                <div className="pointer-events-none absolute inset-x-3 top-3 flex justify-between gap-3">
                    <div className="max-w-[65%] flex-1 rounded-xl bg-[#17394e]/90 p-2 text-white shadow-lg sm:p-3">
                        <div className="flex justify-between gap-2 text-xs font-bold">
                            <span>{copy.distance}</span>
                            <span data-testid="race-distance">
                                {stats.distance}/{stats.length} m
                            </span>
                        </div>
                        <progress
                            aria-label={copy.distance}
                            max={stats.length}
                            value={stats.distance}
                            className="mt-1 h-2 w-full accent-[#44e7d1]"
                        />
                    </div>
                    <div className="rounded-xl bg-[#17394e]/90 p-2 text-right text-white shadow-lg sm:p-3">
                        <p className="text-xs font-bold">{copy.gates}</p>
                        <p data-testid="race-gates" className="text-xl font-black">
                            {stats.gates}/{stats.total}
                        </p>
                    </div>
                </div>
                {status !== 'playing' && (
                    <div className="absolute inset-0 grid place-items-center bg-[#18394b]/45 p-3">
                        <div className="w-full max-w-xs rounded-3xl bg-white p-4 text-center shadow-2xl sm:p-6">
                            <p role="status" className="text-xl font-black sm:text-2xl">
                                {status === 'loading'
                                    ? copy.loading
                                    : status === 'error'
                                      ? copy.error
                                      : status === 'paused'
                                        ? copy.paused
                                        : status === 'finished'
                                          ? copy.results
                                          : status === 'timeout'
                                            ? copy.timeout
                                            : copy.ready}
                            </p>
                            {result && (
                                <div className="mt-2 grid grid-cols-2 gap-2 text-sm font-bold">
                                    <div className="rounded-xl bg-[#e5f1f5] p-2">
                                        {copy.rank}
                                        <p className="text-2xl">{stats.position}/4</p>
                                    </div>
                                    <div className="rounded-xl bg-[#e5f1f5] p-2">
                                        {copy.finishTime}
                                        <p className="text-2xl">{stats.elapsed}s</p>
                                    </div>
                                    <p>
                                        {copy.gates}: {stats.gates}/{stats.total}
                                    </p>
                                    <p>
                                        {copy.hits}: {stats.hits}
                                    </p>
                                </div>
                            )}
                            {status !== 'loading' && (
                                <button
                                    type="button"
                                    className="mt-3 w-full rounded-xl bg-[#087e74] px-4 py-3 font-bold text-white"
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
            <div className="rounded-2xl bg-white p-3">
                <div className="flex items-center justify-between gap-2 text-sm font-bold">
                    <span>{copy.energy}</span>
                    <span data-testid="race-energy">{stats.energy}%</span>
                </div>
                <progress
                    aria-label={copy.energy}
                    max={100}
                    value={stats.energy}
                    className="mt-2 h-3 w-full accent-[#087e74]"
                />
            </div>
            <div className="grid grid-cols-4 gap-2">
                {controls.map(({ action, glyph, style }) => (
                    <button
                        key={action}
                        type="button"
                        aria-label={copy[action]}
                        disabled={status !== 'playing'}
                        onPointerDown={(event) => press(event, action)}
                        onPointerUp={release}
                        onPointerCancel={release}
                        onLostPointerCapture={release}
                        className={
                            style +
                            ' grid min-h-16 touch-none place-items-center rounded-2xl p-2 text-white shadow-sm focus-visible:outline-4 focus-visible:outline-[#ffbf32] disabled:opacity-40'
                        }
                    >
                        <span aria-hidden="true" className="text-2xl font-black">
                            {glyph}
                        </span>
                        <span className="text-xs font-bold">{copy[action]}</span>
                    </button>
                ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <p className="max-w-xl">{copy.instructions}</p>
                <button
                    type="button"
                    disabled={status !== 'playing'}
                    onClick={pause}
                    className="rounded-xl border border-[#254e6a] px-4 py-2 font-bold disabled:opacity-40"
                >
                    {copy.pause}
                </button>
            </div>
        </section>
    );
}
