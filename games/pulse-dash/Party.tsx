import { useEffect, useRef } from 'react';
import type { PartyProps } from '../../resources/js/features/rooms/cartridges';

interface PulseView {
    tick: number;
    tick_ms: number;
    ticks: number;
    offset: number;
    players: { number: number; position: number; target: number; lease_until: number }[];
}

const neutral = 3;
const copy = {
    en: {
        title: 'Pulse Dash',
        ready: 'Get ready!',
        play: 'Hold a lane to follow the pulse',
        results: 'Pulse results',
        lanes: ['Left', 'Centre', 'Right'],
        player: 'Player',
        pulse: 'Pulse',
        score: 'Confirmed score',
    },
    ms: {
        title: 'Pecutan Denyut',
        ready: 'Bersedia!',
        play: 'Tahan lorong untuk mengikut denyut',
        results: 'Keputusan denyut',
        lanes: ['Kiri', 'Tengah', 'Kanan'],
        player: 'Pemain',
        pulse: 'Denyut',
        score: 'Mata disahkan',
    },
};

export default function Party({ room, locale, now, onInput }: PartyProps) {
    const round = room.round;
    const roundId = round?.id;
    const own = round?.scores.find((score) => score.id === room.own_id);
    const playing = Boolean(round && own && room.role === 'player' && now >= round.starts_at && now < round.ends_at);
    const wanted = useRef(neutral);
    const pending = useRef(false);
    const sequence = useRef(0);
    const lastSent = useRef(neutral);
    const blockedUntil = useRef(0);
    const latest = useRef({ onInput, sequence: own?.sequence ?? 0 });

    useEffect(() => {
        latest.current = { onInput, sequence: own?.sequence ?? 0 };
    }, [onInput, own?.sequence]);

    useEffect(() => {
        if (!playing || !roundId) return;
        const id = roundId;
        const stop = () => {
            wanted.current = neutral;
        };
        async function send() {
            if (
                pending.current ||
                performance.now() < blockedUntil.current ||
                (wanted.current === neutral && lastSent.current === neutral)
            ) {
                return;
            }
            const value = wanted.current;
            pending.current = true;
            lastSent.current = value;
            sequence.current = Math.max(sequence.current, latest.current.sequence) + 1;
            try {
                const result = await latest.current.onInput(id, sequence.current, value);
                if (!result.accepted) {
                    blockedUntil.current = performance.now() + result.retryAfterMs;
                    wanted.current = neutral;
                    lastSent.current = neutral;
                }
            } finally {
                pending.current = false;
            }
        }
        const timer = window.setInterval(() => {
            if (document.hidden || !navigator.onLine) stop();
            void send();
        }, 50);
        window.addEventListener('blur', stop);
        document.addEventListener('visibilitychange', stop);
        window.addEventListener('offline', stop);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('blur', stop);
            document.removeEventListener('visibilitychange', stop);
            window.removeEventListener('offline', stop);
            stop();
        };
    }, [playing, roundId]);

    if (!round) return null;
    const data = round.data as PulseView;
    const text = copy[locale];
    const finished = now >= round.ends_at;
    const ready = now < round.starts_at;
    const tick = Math.min(data.ticks, Math.max(data.tick, Math.floor((now - round.starts_at) / data.tick_ms)));
    const lane = (data.offset + Math.floor(Math.max(0, tick - 1) / 20)) % 3;

    function press(value: number) {
        if (performance.now() >= blockedUntil.current) wanted.current = value;
    }

    function release(value: number) {
        if (wanted.current === value) wanted.current = neutral;
    }

    return (
        <section className="grid gap-4 rounded-3xl bg-[#123e55] p-5 text-white">
            <h3 className="text-2xl font-black">{text.title}</h3>
            <p role="status" className="font-bold">
                {finished ? text.results : ready ? text.ready : text.play}
            </p>
            <p className="text-3xl font-black tabular-nums">
                {(Math.max(0, (ready ? round.starts_at : round.ends_at) - now) / 1000).toFixed(1)} s
            </p>
            <div className="grid grid-cols-3 gap-2">
                {text.lanes.map((name, index) => (
                    <div
                        key={name}
                        data-testid={'pulse-lane-' + index}
                        data-active={lane === index}
                        className={
                            lane === index
                                ? 'rounded-xl bg-amber-300 p-3 text-center text-slate-900'
                                : 'rounded-xl bg-white/10 p-3 text-center'
                        }
                    >
                        {name}
                        {lane === index && <p className="font-black">{text.pulse}</p>}
                    </div>
                ))}
            </div>
            {data.players.map((player) => {
                const score = round.scores.find((item) => item.number === player.number);
                const remaining = Math.max(0, Math.min(tick, player.lease_until) - data.tick);
                const target = player.target * 100;
                const position =
                    player.target === neutral
                        ? player.position
                        : player.position < target
                          ? Math.min(target, player.position + remaining * 25)
                          : Math.max(target, player.position - remaining * 25);
                return (
                    <div key={player.number} className="grid gap-2">
                        <div className="flex justify-between text-sm font-bold">
                            <span>
                                {text.player} {player.number}
                            </span>
                            <span data-testid={'pulse-score-' + player.number}>{score?.score ?? 0}</span>
                        </div>
                        <div className="relative h-7 rounded-full bg-white/15">
                            <div
                                className="absolute top-1 size-5 rounded-full bg-amber-300 transition-[left] duration-100"
                                style={{ left: 'calc(' + position / 2 + '% - ' + position / 10 + 'px)' }}
                            />
                        </div>
                    </div>
                );
            })}
            <p className="text-sm">{text.score}</p>
            {playing && (
                <div className="grid grid-cols-3 gap-2">
                    {text.lanes.map((name, value) => (
                        <button
                            key={name}
                            type="button"
                            data-testid={'pulse-steer-' + value}
                            className="touch-none select-none rounded-xl bg-amber-300 p-4 font-black text-slate-900 focus-visible:outline-4 focus-visible:outline-white"
                            onPointerDown={(event) => {
                                event.currentTarget.setPointerCapture(event.pointerId);
                                press(value);
                            }}
                            onPointerUp={() => release(value)}
                            onPointerCancel={() => release(value)}
                            onLostPointerCapture={() => release(value)}
                            onBlur={() => release(value)}
                            onKeyDown={(event) => {
                                if (event.key === ' ' || event.key === 'Enter') {
                                    event.preventDefault();
                                    if (!event.repeat) press(value);
                                }
                            }}
                            onKeyUp={(event) => {
                                if (event.key === ' ' || event.key === 'Enter') {
                                    event.preventDefault();
                                    release(value);
                                }
                            }}
                        >
                            {name}
                        </button>
                    ))}
                </div>
            )}
        </section>
    );
}
