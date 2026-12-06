import { useRef } from 'react';
import type { PartyProps } from '../../resources/js/features/rooms/cartridges';

interface RelayView {
    progress: number;
    goal: number;
    turn: number;
    sequence: number;
    target: number;
    can_act: boolean;
}

const symbols = ['●', '■', '▲', '◆'];
const copy = {
    en: {
        title: 'Circuit Relay',
        ready: 'Get ready!',
        play: 'Power the circuit together',
        waiting: 'Wait for your teammate',
        act: 'Your turn',
        target: 'Match this signal',
        player: 'Player',
        goal: 'Circuit complete!',
        failed: 'Time is up',
        results: 'Relay results',
        signal: 'Signal',
        names: ['Circle', 'Square', 'Triangle', 'Diamond'],
    },
    ms: {
        title: 'Litar Bergilir',
        ready: 'Bersedia!',
        play: 'Hidupkan litar bersama',
        waiting: 'Tunggu rakan sepasukan',
        act: 'Giliran anda',
        target: 'Padankan isyarat ini',
        player: 'Pemain',
        goal: 'Litar lengkap!',
        failed: 'Masa tamat',
        results: 'Keputusan litar',
        signal: 'Isyarat',
        names: ['Bulatan', 'Segi empat', 'Segi tiga', 'Berlian'],
    },
};

export default function Party({ room, locale, now, onInput }: PartyProps) {
    const pending = useRef(false);
    const round = room.round;
    if (!round) return null;
    const data = round.data as RelayView;
    const text = copy[locale];
    const finished = now >= round.ends_at;
    const ready = now < round.starts_at;
    const won = data.progress === data.goal;
    const acting = room.role === 'player' && data.can_act && !finished && !ready && !won;

    async function signal(value: number) {
        if (!round || !acting || pending.current) return;
        pending.current = true;
        try {
            await onInput(round.id, data.sequence, value);
        } finally {
            pending.current = false;
        }
    }

    return (
        <section className="grid gap-4 rounded-3xl bg-[#174b45] p-6 text-white">
            <h3 className="text-2xl font-black">{text.title}</h3>
            <p role="status" className="text-xl font-black">
                {finished ? text.results : ready ? text.ready : won ? text.goal : text.play}
            </p>
            <p data-testid="relay-progress" className="text-4xl font-black tabular-nums">
                {data.progress}/{data.goal}
            </p>
            <progress
                aria-label={text.play}
                className="w-full accent-[#ffcf67]"
                max={data.goal}
                value={data.progress}
            />
            {!finished && !won && (
                <>
                    <p className="text-lg tabular-nums">
                        {(Math.max(0, (ready ? round.starts_at : round.ends_at) - now) / 1000).toFixed(1)} s
                    </p>
                    <p data-testid="relay-turn" className="font-bold">
                        {text.player} {data.turn}
                    </p>
                    {!ready && (
                        <>
                            <p data-testid="relay-target" data-value={data.target} className="text-3xl font-bold">
                                {text.target}: {symbols[data.target]} {text.names[data.target]}
                            </p>
                            {room.role === 'player' && <p role="status">{acting ? text.act : text.waiting}</p>}
                            {acting && (
                                <div className="grid grid-cols-2 gap-3">
                                    {symbols.map((symbol, value) => (
                                        <button
                                            key={value}
                                            type="button"
                                            onClick={() => void signal(value)}
                                            className="rounded-2xl bg-[#ffcf67] p-5 text-3xl font-black text-[#174b45]"
                                            aria-label={text.signal + ' ' + text.names[value]}
                                            data-testid={'relay-signal-' + value}
                                        >
                                            {symbol}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </>
            )}
            {finished && <p className="font-black">{won ? text.goal : text.failed}</p>}
        </section>
    );
}
