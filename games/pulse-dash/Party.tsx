import { useEffect, useState } from 'react';
import type { PartyProps } from '../../resources/js/features/rooms/cartridges';
import { projectPosition } from './motion';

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

export default function Party({ room, locale, now, realtime }: PartyProps) {
    const [held, setHeld] = useState(neutral);
    const [socketReady, setSocketReady] = useState(() => realtime?.ready() ?? false);
    useEffect(() => {
        if (!realtime) {
            setHeld(neutral);
            setSocketReady(false);
            return;
        }
        setSocketReady(realtime.ready());
        const unsubscribeIntent = realtime.subscribe(setHeld);
        const unsubscribeReady = realtime.subscribeReady(setSocketReady);
        return () => {
            unsubscribeIntent();
            unsubscribeReady();
        };
    }, [realtime]);
    useEffect(() => {
        return () => realtime?.release(neutral);
    }, [realtime]);

    const view = realtime?.sample(now) ?? null;
    const shown = view?.room ?? room;
    const shownNow = view?.now ?? now;
    const round = shown.round;
    const own = round?.scores.find((score) => score.id === shown.own_id);
    const playing = Boolean(
        round && own && shown.role === 'player' && shownNow >= round.starts_at && shownNow < round.ends_at,
    );

    if (!round) return null;
    const data = round.data as PulseView;
    const text = copy[locale];
    const finished = shownNow >= round.ends_at;
    const ready = shownNow < round.starts_at;
    const projectedTick = Math.min(data.ticks, Math.max(data.tick, (shownNow - round.starts_at) / data.tick_ms));
    const tick = Math.floor(projectedTick);
    const lane = (data.offset + Math.floor(Math.max(0, tick - 1) / 20)) % 3;

    function press(value: number, source: string) {
        realtime?.press(value, source, neutral);
    }

    function release(source?: string) {
        realtime?.release(neutral, source);
    }

    return (
        <section
            data-testid="pulse-authoritative-frame"
            data-tick={data.tick}
            className="grid gap-4 rounded-3xl bg-[#123e55] p-5 text-white"
        >
            <h3 className="text-2xl font-black">{text.title}</h3>
            <p role="status" className="font-bold">
                {finished ? text.results : ready ? text.ready : text.play}
            </p>
            <p className="text-3xl font-black tabular-nums">
                {(Math.max(0, (ready ? round.starts_at : round.ends_at) - shownNow) / 1000).toFixed(1)} s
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
                const position = projectPosition(player, data.tick, projectedTick);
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
                                data-testid={'pulse-position-' + player.number}
                                data-position={position}
                                className="absolute top-1 size-5 rounded-full bg-amber-300"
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
                            disabled={!socketReady}
                            data-testid={'pulse-steer-' + value}
                            aria-pressed={held === value}
                            className={`touch-none select-none rounded-xl bg-amber-300 p-4 font-black text-slate-900 focus-visible:outline-4 focus-visible:outline-white${held === value ? ' ring-4 ring-white brightness-110' : ''}`}
                            onPointerDown={(event) => {
                                if (event.button !== 0) return;
                                event.preventDefault();
                                try {
                                    event.currentTarget.setPointerCapture(event.pointerId);
                                    press(value, 'pointer:' + event.pointerId);
                                } catch {
                                    release('pointer:' + event.pointerId);
                                }
                            }}
                            onPointerUp={(event) => release('pointer:' + event.pointerId)}
                            onPointerCancel={(event) => release('pointer:' + event.pointerId)}
                            onLostPointerCapture={(event) => release('pointer:' + event.pointerId)}
                            onBlur={() => release()}
                            onKeyDown={(event) => {
                                if (event.altKey || event.ctrlKey || event.metaKey) return;
                                if (event.key === ' ' || event.key === 'Enter') {
                                    event.preventDefault();
                                    if (!event.repeat) press(value, 'key:' + event.code);
                                }
                            }}
                            onKeyUp={(event) => {
                                if (event.key === ' ' || event.key === 'Enter') {
                                    event.preventDefault();
                                    release('key:' + event.code);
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
