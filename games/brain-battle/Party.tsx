import { useState } from 'react';
import type { Locale } from '../../resources/js/features/games/contracts';
import type { PartyProps } from '../../resources/js/features/rooms/cartridges';

interface Question {
    position: number;
    total: number;
    pack: { id: string; version: number };
    question_id: string;
    region: 'global' | 'MY';
    en: { question: string; options: string[] };
    ms: { question: string; options: string[] };
    can_answer: boolean;
    selected: number | null;
}

const translations = {
    en: {
        title: 'Brain Battle party',
        countdown: 'Get ready for the quiz!',
        question: 'Question',
        waiting: 'Waiting for the next question…',
        answered: 'Answer recorded',
        watch: 'Watch this round. Join the next one!',
        host: 'Players answer on their own devices.',
        results: 'Quiz results',
        player: 'Player',
        you: 'You',
    },
    ms: {
        title: 'Parti Cabaran Minda',
        countdown: 'Bersedia untuk kuiz!',
        question: 'Soalan',
        waiting: 'Menunggu soalan seterusnya…',
        answered: 'Jawapan direkodkan',
        watch: 'Tonton pusingan ini. Sertai pusingan seterusnya!',
        host: 'Pemain menjawab pada peranti masing-masing.',
        results: 'Keputusan kuiz',
        player: 'Pemain',
        you: 'Anda',
    },
} satisfies Record<Locale, Record<string, string>>;

export default function Party({ room, locale, now, onInput }: PartyProps) {
    const copy = translations[locale];
    const [sending, setSending] = useState(false);
    const round = room.round;
    if (!round) return null;
    const question = round.data as Question | null;
    const finished = now >= round.ends_at && round.next_refresh_at === null;
    const open = question && round.next_refresh_at !== null && now < round.next_refresh_at;

    async function answer(option: number) {
        if (!round || !question || !open || !question.can_answer || question.selected !== null || sending) return;
        setSending(true);
        try {
            await onInput(round.id, question.position, option);
        } finally {
            setSending(false);
        }
    }

    return (
        <section className="grid gap-4 rounded-3xl bg-[#254b83] p-5 text-white">
            <h3 className="text-2xl font-black">{copy.title}</h3>
            {finished ? (
                <>
                    <p role="status" className="text-2xl font-black">
                        {copy.results}
                    </p>
                    <ol className="grid gap-2">
                        {round.scores.map((score) => (
                            <li key={score.id} className="flex justify-between rounded-xl bg-white/10 p-3 font-bold">
                                <span>
                                    {copy.player} {score.number}
                                    {room.own_id === score.id ? ' · ' + copy.you : ''}
                                </span>
                                <span data-testid={'party-quiz-score-' + score.number}>{score.score}/3</span>
                            </li>
                        ))}
                    </ol>
                </>
            ) : open ? (
                <>
                    <div className="flex justify-between gap-3 font-bold">
                        <p>
                            {copy.question}{' '}
                            <span data-testid="party-question-position">
                                {question.position}/{question.total}
                            </span>
                        </p>
                        <p className="tabular-nums">
                            {Math.ceil(Math.max(0, (round.next_refresh_at ?? now) - now) / 1000)}s
                        </p>
                    </div>
                    <h4
                        data-testid="party-question"
                        data-question-id={question.question_id}
                        data-pack-version={question.pack.version}
                        className="text-2xl font-black"
                    >
                        {question[locale].question}
                    </h4>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {question[locale].options.map((option, index) => (
                            <button
                                key={index}
                                type="button"
                                data-testid={'party-quiz-option-' + index}
                                disabled={!question.can_answer || question.selected !== null || sending}
                                onClick={() => void answer(index)}
                                className={`min-h-14 rounded-xl px-4 py-3 text-left font-bold text-[#254b83] focus-visible:outline-4 focus-visible:outline-[#ffcf67] ${question.selected === index ? 'bg-[#ffcf67]' : 'bg-white'}`}
                            >
                                {option}
                            </button>
                        ))}
                    </div>
                    {question.selected !== null && <p role="status">{copy.answered}</p>}
                    {!question.can_answer && <p>{room.role === 'host' ? copy.host : copy.watch}</p>}
                </>
            ) : (
                <p role="status" className="text-xl font-bold">
                    {now < round.starts_at ? copy.countdown : copy.waiting}
                </p>
            )}
        </section>
    );
}
