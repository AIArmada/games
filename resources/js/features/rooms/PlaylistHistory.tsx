import { useEffect, useState } from 'react';
import type { GameManifest, Locale } from '../games/contracts';
import { messages } from '../games/localization';
import { roomRequest } from './client';
import type { CompletedRound, Snapshot } from './client';
import { partyCopy } from './copy';
import RoundScoreboard from './RoundScoreboard';

interface Props {
    room: Snapshot;
    games: GameManifest[];
    locale: Locale;
}

export default function PlaylistHistory({ room, games, locale }: Props) {
    const copy = partyCopy[locale];
    const [open, setOpen] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [results, setResults] = useState<CompletedRound[] | null>(null);
    const [failed, setFailed] = useState(false);
    const { channel, code } = room;

    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        setFailed(false);
        setResults(null);
        void roomRequest<CompletedRound[]>('/' + code + '/results', 'GET', channel, controller.signal).then(
            (rounds) => {
                if (!controller.signal.aborted) setResults(rounds);
            },
            () => {
                if (!controller.signal.aborted) setFailed(true);
            },
        );
        return () => controller.abort();
    }, [open, attempt, channel, code]);

    return (
        <details
            data-testid="playlist-history"
            className="rounded-xl bg-white p-3"
            onToggle={(event) => setOpen(event.currentTarget.open)}
        >
            <summary className="cursor-pointer font-bold">{copy.roundHistory}</summary>
            {open && (
                <div className="mt-3 grid gap-3">
                    {failed ? (
                        <>
                            <p role="alert">{copy.historyUnavailable}</p>
                            <button
                                type="button"
                                className="font-bold underline"
                                onClick={() => setAttempt((value) => value + 1)}
                            >
                                {copy.historyRetry}
                            </button>
                        </>
                    ) : results === null ? (
                        <p role="status">{messages[locale].loading}</p>
                    ) : (
                        results.map((result) => (
                            <RoundScoreboard
                                key={result.id}
                                result={result}
                                title={
                                    games.find((game) => game.id === result.game)?.translations[locale].title ??
                                    result.game
                                }
                                ownId={room.own_id}
                                locale={locale}
                            />
                        ))
                    )}
                </div>
            )}
        </details>
    );
}
