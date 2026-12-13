import { useState, useEffect, useEffectEvent, useRef } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { loadRules, type Rules } from './wasm';
import './sky.css';

const translations = {
    en: {
        course: 'Course',
        moves: 'Moves',
        par: 'Target',
        stars: 'Stars',
        rock: 'Asteroid',
        ship: 'Ship',
        empty: 'Space',
        directions: ['Up', 'Right', 'Down', 'Left'],
        undo: 'Undo',
        restart: 'Restart',
        next: 'Next course',
        again: 'Play again',
        clear: 'Course clear!',
        win: 'All five courses clear!',
        hint: 'Collect all three stars. Your ship glides until it hits a rock or the edge.',
        controls: 'Use arrow keys or tap an arrow.',
        blocked: 'Path blocked',
        loading: 'Preparing for launch…',
        error: 'Could not load the game.',
        retry: 'Retry',
    },
    ms: {
        course: 'Tahap',
        moves: 'Gerakan',
        par: 'Sasaran',
        stars: 'Bintang',
        rock: 'Asteroid',
        ship: 'Kapal',
        empty: 'Ruang',
        directions: ['Atas', 'Kanan', 'Bawah', 'Kiri'],
        undo: 'Undur',
        restart: 'Mula semula',
        next: 'Tahap seterusnya',
        again: 'Main lagi',
        clear: 'Tahap selesai!',
        win: 'Kelima-lima tahap selesai!',
        hint: 'Kutip ketiga-tiga bintang. Kapal meluncur sehingga terkena asteroid atau tepi papan.',
        controls: 'Gunakan kekunci anak panah atau ketik anak panah.',
        blocked: 'Laluan terhalang',
        loading: 'Bersedia untuk berlepas…',
        error: 'Permainan gagal dimuatkan.',
        retry: 'Cuba lagi',
    },
} satisfies Record<Locale, Record<string, string | string[]>>;

function snapshot(r: Rules) {
    return {
        course: r.course(),
        last: r.course() === r.courses(),
        total: r.courses(),
        ship: r.ship(),
        rocks: r.rocks(),
        stars: r.stars(),
        moves: r.moves(),
        par: r.par(),
        undo: !!r.canUndo(),
    };
}
const cells = Array.from({ length: 25 }, (_, i) => i);
const keys = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];

function Star() {
    return (
        <svg viewBox="0 0 60 60" aria-hidden="true" className="ms-star">
            <path
                d="M30 5 38 21 56 24 43 37 46 55 30 46 14 55 17 37 4 24 22 21Z"
                stroke="#ffad38"
                strokeWidth="4"
                strokeLinejoin="round"
                fill="#ffdf64"
            />
            <path d="M30 6 30 31 6 24 22 21Z" fill="#fffad0" />
        </svg>
    );
}

export default function Game({ locale }: GameProps) {
    const t = translations[locale];
    const engine = useRef<Rules | null>(null);
    const [state, setState] = useState<ReturnType<typeof snapshot> | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [heading, setHeading] = useState(0);
    const [blocked, setBlocked] = useState(false);
    const board = useRef<HTMLDivElement>(null);
    const next = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        let live = true;
        void loadRules()
            .then((r) => {
                if (live) {
                    engine.current = r;
                    setState(snapshot(r));
                }
            })
            .catch(() => {
                if (live) setFailed(true);
            });
        return () => {
            live = false;
            engine.current = null;
        };
    }, [attempt]);
    const done = state?.stars === 0;
    useEffect(() => {
        if (done) next.current?.focus({ preventScroll: true });
    }, [done]);
    function act(action: number | 'restart' | 'undo' | 'advance' | 'reset') {
        const r = engine.current;
        if (!r) return;
        const before = r.moves();
        if (typeof action === 'number') {
            if (!r.stars()) return;
            r.launch(action);
            setHeading(action);
            setBlocked(before === r.moves());
        } else {
            r[action]();
            setHeading(0);
            setBlocked(false);
            board.current?.focus({ preventScroll: true });
        }
        setState(snapshot(r));
    }
    const steer = useEffectEvent((e: KeyboardEvent) => {
        if (!state || done || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
        if (
            e.target !== document.body &&
            !(e.target instanceof Node && board.current?.parentElement?.contains(e.target))
        )
            return;
        const d = keys.indexOf(e.key);
        if (d < 0) return;
        e.preventDefault();
        if (!e.repeat) act(d);
    });
    useEffect(() => {
        const handleKey = (event: KeyboardEvent) => steer(event);
        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, []);
    if (failed)
        return (
            <div role="alert">
                {t.error}{' '}
                <button
                    type="button"
                    onClick={() => {
                        setFailed(false);
                        setAttempt(attempt + 1);
                    }}
                >
                    {t.retry}
                </button>
            </div>
        );
    if (!state) return <p role="status">{t.loading}</p>;
    const s = state;
    const count = 3 - cells.filter((i) => s.stars & (1 << i)).length;
    return (
        <div className="moon-skiff">
            <div className="ms-sky" tabIndex={0} ref={board} role="group" aria-label={t.controls}>
                {cells.map((i) => {
                    const star = !!(s.stars & (1 << i)),
                        rock = !!(s.rocks & (1 << i));
                    return (
                        <div
                            className="ms-cell"
                            key={i}
                            role="img"
                            aria-label={[
                                (i - (i % 5)) / 5 + 1,
                                (i % 5) + 1,
                                i === s.ship ? t.ship : star ? t.stars : rock ? t.rock : t.empty,
                            ].join(' ')}
                        >
                            {star ? (
                                <Star />
                            ) : rock ? (
                                <svg viewBox="0 0 60 60" aria-hidden="true">
                                    <path
                                        d="M5 26 15 10 36 5 52 17 56 35 43 52 20 55 6 42Z"
                                        fill="#7669ab"
                                        stroke="#ada4d7"
                                        strokeWidth="2"
                                    />
                                    <path fill="#50457e" d="M6 32Q36 53 51 17L55 35 43 51 20 54 7 42Z" />
                                    <path fill="#b6abdb" d="M6 26 16 11 35 6 43 13 23 16Z" />
                                    <g fill="#514780">
                                        <circle cx="24" cy="27" r="7" />
                                        <circle cx="39" cy="20" r="4" />
                                        <circle cx="37" cy="43" r="5" />
                                    </g>
                                </svg>
                            ) : null}
                        </div>
                    );
                })}
                <svg
                    aria-hidden="true"
                    className="ms-ship"
                    viewBox="0 0 64 64"
                    style={{
                        transition: s.moves === 0 ? 'none' : undefined,
                        transform: 'translate(' + (s.ship % 5) * 100 + '%,' + Math.floor(s.ship / 5) * 100 + '%)',
                    }}
                >
                    <g transform={'rotate(' + heading * 90 + ' 32 32)'}>
                        <path fill="#ff9d55" d="M23 44Q25 55 32 62Q39 55 41 44Z" />
                        <path fill="#fff4a2" d="M28 44 32 56 36 44Z" />
                        <path fill="#38ccbb" d="M20 25Q8 31 7 51L24 44H40L57 51Q56 31 44 25Z" />
                        <path fill="#e5fffc" d="M21 47Q13 20 32 3Q51 20 43 47Z" />
                        <path fill="#56e6d5" d="M22 16Q25 9 32 3Q39 9 42 16Z" />
                        <circle cx="32" cy="29" r="9" fill="#13294f" stroke="#48cfcc" strokeWidth="3" />
                        <circle cx="29" cy="26" r="3" fill="#fff" />
                    </g>
                </svg>
            </div>
            <div className="ms-panel">
                <div className="ms-top">
                    <strong>
                        {t.course} {s.course} / {s.total}
                    </strong>
                    <span aria-label={t.stars + ' ' + count + ' / 3'}>
                        {[0, 1, 2].map((i) => (
                            <span key={i} style={{ opacity: i < count ? 1 : 0.28 }}>
                                <Star />
                            </span>
                        ))}
                    </span>
                </div>
                <p>{t.hint}</p>
                <div className="ms-score" aria-live="polite">
                    <span>
                        {t.moves} <b data-testid="skiff-moves">{s.moves}</b>
                    </span>
                    <span>
                        {t.par} <b>{s.par}</b>
                    </span>
                    <span className="sr-only">
                        {t.stars} {count} / 3 · {t.ship} {Math.floor(s.ship / 5) + 1}, {(s.ship % 5) + 1}
                    </span>
                </div>
                {done ? (
                    <div className="ms-end">
                        <strong role="status">{s.last ? t.win : t.clear}</strong>
                        <button type="button" ref={next} onClick={() => act(s.last ? 'reset' : 'advance')}>
                            {s.last ? t.again : t.next}
                        </button>
                    </div>
                ) : (
                    <>
                        <small role="status">{blocked ? t.blocked : t.controls}</small>
                        <div className="ms-pad" dir="ltr">
                            {t.directions.map((name, i) => (
                                <button type="button" key={name} aria-label={name} onClick={() => act(i)}>
                                    <svg
                                        width="24"
                                        height="24"
                                        viewBox="0 0 24 24"
                                        aria-hidden="true"
                                        style={{ transform: 'rotate(' + i * 90 + 'deg)' }}
                                    >
                                        <path
                                            d="M12 21V3M4 11 12 3 20 11"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth="3"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        />
                                    </svg>
                                </button>
                            ))}
                        </div>
                    </>
                )}
                <div className="ms-actions">
                    <button type="button" disabled={!s.undo} onClick={() => act('undo')}>
                        {t.undo}
                    </button>
                    <button type="button" onClick={() => act('restart')}>
                        {t.restart}
                    </button>
                </div>
            </div>
        </div>
    );
}
