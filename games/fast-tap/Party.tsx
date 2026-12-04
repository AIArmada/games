import { useRef } from 'react';
import type { Locale } from '../../resources/js/features/games/contracts';
import type { PartyProps } from '../../resources/js/features/rooms/cartridges';

const translations = {
    en: {
        title: 'Fast Tap party',
        countdown: 'Get ready!',
        play: 'Tap as fast as you can!',
        finished: 'Round results',
        tap: 'TAP!',
        player: 'Player',
        you: 'You',
    },
    ms: {
        title: 'Parti Tepuk Pantas',
        countdown: 'Bersedia!',
        play: 'Tekan sepantas mungkin!',
        finished: 'Keputusan pusingan',
        tap: 'TEKAN!',
        player: 'Pemain',
        you: 'Anda',
    },
} satisfies Record<Locale, Record<string, string>>;

export default function Party({ room, locale, now, onInput }: PartyProps) {
    const copy = translations[locale];
    const pending = useRef(false);
    const sequence = useRef(0);
    const round = room.round;
    const ownSequence = round?.scores.find((score) => score.id === room.own_id)?.sequence ?? 0;

    const countdown = round && now < round.starts_at;
    const playing = round && now >= round.starts_at && now < round.ends_at;
    const finished = round && now >= round.ends_at;
    const own = round?.scores.find((score) => score.id === room.own_id);

    async function tap() {
        if (!round || !playing || !own || pending.current) return;
        pending.current = true;
        sequence.current = Math.max(sequence.current, ownSequence) + 1;
        try {
            await onInput(round.id, sequence.current, 0);
        } finally {
            pending.current = false;
        }
    }

    return (
        <section className="grid gap-4 rounded-3xl bg-[#174b45] p-6 text-white">
            <h3 className="text-2xl font-black">{copy.title}</h3>
            {round && (
                <>
                    <p role="status" className="text-2xl font-black">
                        {countdown ? copy.countdown : playing ? copy.play : copy.finished}
                    </p>
                    {!finished && (
                        <p className="text-5xl font-black tabular-nums">
                            {(Math.max(0, (countdown ? round.starts_at : round.ends_at) - now) / 1000).toFixed(1)}
                        </p>
                    )}
                    {playing && own && (
                        <button
                            type="button"
                            onClick={() => void tap()}
                            onKeyDown={(event) => {
                                if (event.repeat && (event.key === ' ' || event.key === 'Enter'))
                                    event.preventDefault();
                            }}
                            className="mx-auto size-44 touch-manipulation rounded-full bg-[#ffcf67] text-4xl font-black text-[#174b45] focus-visible:outline-4 focus-visible:outline-white"
                        >
                            {copy.tap}
                        </button>
                    )}
                    <ol className="grid gap-2">
                        {round.scores.map((score) => (
                            <li key={score.id} className="flex justify-between rounded-xl bg-white/10 p-3 font-bold">
                                <span>
                                    {copy.player} {score.number}
                                    {room.own_id === score.id ? ' · ' + copy.you : ''}
                                </span>
                                <span data-testid={'party-score-' + score.number}>{score.score}</span>
                            </li>
                        ))}
                    </ol>
                </>
            )}
        </section>
    );
}
