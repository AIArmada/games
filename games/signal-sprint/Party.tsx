import { useRef } from 'react';
import type { PartyProps } from '../../resources/js/features/rooms/cartridges';

interface Team {
    number: number;
    progress: number;
    turn: number;
    sequence: number;
    target: number;
}

interface RaceView {
    teams: Team[];
    goal: number;
    own_team: number | null;
    can_act: boolean;
    winner: number | null;
}

const symbols = ['●', '■', '▲', '◆'];
const copy = {
    en: {
        title: 'Signal Sprint',
        team: 'Team',
        player: 'Player',
        ready: 'Get ready!',
        play: 'Match signals together',
        turn: 'Your turn',
        wait: 'Wait for your teammate',
        results: 'Team results',
        wins: 'wins!',
        draw: 'Draw!',
        names: ['Circle', 'Square', 'Triangle', 'Diamond'],
    },
    ms: {
        title: 'Pecut Isyarat',
        team: 'Pasukan',
        player: 'Pemain',
        ready: 'Bersedia!',
        play: 'Padankan isyarat bersama',
        turn: 'Giliran anda',
        wait: 'Tunggu rakan sepasukan',
        results: 'Keputusan pasukan',
        wins: 'menang!',
        draw: 'Seri!',
        names: ['Bulatan', 'Segi empat', 'Segi tiga', 'Berlian'],
    },
};

export default function Party({ room, locale, now, onInput }: PartyProps) {
    const pending = useRef(false);
    const round = room.round;
    if (!round) return null;
    const data = round.data as RaceView;
    const text = copy[locale];
    const own = data.teams.find((team) => team.number === data.own_team);
    const ready = now < round.starts_at;
    const finished = now >= round.ends_at;
    const acting = room.role === 'player' && data.can_act && !ready && !finished;

    async function signal(value: number) {
        if (!round || !own || !acting || pending.current) return;
        pending.current = true;
        try {
            await onInput(round.id, own.sequence, value);
        } finally {
            pending.current = false;
        }
    }

    return (
        <section className="grid gap-4 rounded-3xl bg-[#174b45] p-6 text-white">
            <h3 className="text-2xl font-black">{text.title}</h3>
            <p role="status" className="text-xl font-black">
                {finished ? text.results : ready ? text.ready : text.play}
            </p>
            {!finished && (
                <p className="text-xl font-bold tabular-nums">
                    {(Math.max(0, (ready ? round.starts_at : round.ends_at) - now) / 1000).toFixed(1)} s
                </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
                {data.teams.map((team) => (
                    <section
                        key={team.number}
                        className="grid gap-2 rounded-2xl bg-white/10 p-4"
                        data-testid={'signal-team-' + team.number}
                    >
                        <h4 className="font-black">
                            {text.team} {team.number}
                        </h4>
                        <p className="text-3xl font-black tabular-nums" data-testid={'signal-score-' + team.number}>
                            {team.progress}/{data.goal}
                        </p>
                        <progress
                            className="w-full accent-[#ffcf67]"
                            aria-label={text.team + ' ' + team.number}
                            max={data.goal}
                            value={team.progress}
                        />
                        {!finished && !ready && (
                            <>
                                <p data-testid={'signal-turn-' + team.number}>
                                    {text.player} {team.turn}
                                </p>
                                <p
                                    data-testid={'signal-target-' + team.number}
                                    data-value={team.target}
                                    className="text-2xl"
                                >
                                    {symbols[team.target]} {text.names[team.target]}
                                </p>
                            </>
                        )}
                    </section>
                ))}
            </div>
            {!ready && !finished && own && <p role="status">{acting ? text.turn : text.wait}</p>}
            {acting && (
                <div className="grid grid-cols-2 gap-3">
                    {symbols.map((symbol, value) => (
                        <button
                            key={value}
                            type="button"
                            data-testid={'signal-answer-' + value}
                            aria-label={text.names[value]}
                            className="rounded-xl bg-[#ffcf67] p-5 text-3xl font-black text-[#174b45]"
                            onClick={() => void signal(value)}
                        >
                            {symbol}
                        </button>
                    ))}
                </div>
            )}
            {finished && data.winner !== null && (
                <p data-testid="signal-result" role="status" className="text-2xl font-black">
                    {data.winner === 0 ? text.draw : text.team + ' ' + data.winner + ' ' + text.wins}
                </p>
            )}
        </section>
    );
}
