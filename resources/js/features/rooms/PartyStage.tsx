import { Suspense, useEffect, useRef, useState } from 'react';
import CartridgeBoundary from '../games/CartridgeBoundary';
import type { GameManifest, Locale } from '../games/contracts';
import { messages } from '../games/localization';
import { findPartyCartridge } from './cartridges';
import type { PartyProps } from './cartridges';
import type { Snapshot } from './client';
import { partyCopy } from './copy';

interface Props {
    room: Snapshot;
    games: GameManifest[];
    locale: Locale;
    busy: boolean;
    onStart: (game: string) => void;
    onPlaylist: (minutes: number) => void;
    onStop: () => void;
    onInput: PartyProps['onInput'];
}

export default function PartyStage({ room, games, locale, busy, onStart, onPlaylist, onStop, onInput }: Props) {
    const copy = partyCopy[locale];
    const [now, setNow] = useState(room.server_now_ms);
    const clock = useRef({ server: room.server_now_ms, local: performance.now() });
    useEffect(() => {
        const local = performance.now();
        const estimated = clock.current.server + local - clock.current.local;
        clock.current = { server: Math.max(estimated, room.server_now_ms), local };
        setNow(clock.current.server);
        if (!room.round) return;
        const timer = window.setInterval(() => {
            setNow(clock.current.server + performance.now() - clock.current.local);
        }, 100);
        return () => window.clearInterval(timer);
    }, [room.server_now_ms, room.round?.id]);

    const round = room.round;
    const playlist = room.playlist;
    const playlistActive = Boolean(playlist && !playlist.finished);
    const eligible = games.filter(
        (game) => room.players.length >= game.minPlayers && room.players.length <= game.maxPlayers,
    );
    const title = (id: string) => games.find((game) => game.id === id)?.translations[locale].title ?? id;
    const Cartridge = round ? findPartyCartridge(round.game) : undefined;
    return (
        <div className="grid gap-4">
            {playlist && (
                <section className="grid gap-3 rounded-2xl bg-[#e4f1ed] p-4" aria-label={copy.director}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xl font-black">
                            {playlist.cancelled
                                ? copy.playlistCancelled
                                : playlist.finished
                                  ? copy.playlistComplete
                                  : copy.playlistActive}
                        </h3>
                        <p
                            data-testid="playlist-progress"
                            className="rounded-full bg-white px-3 py-1 font-bold tabular-nums"
                        >
                            {copy.playlistRound} {playlist.current}/{playlist.games.length}
                        </p>
                    </div>
                    <progress
                        aria-label={copy.playlistRound}
                        max={playlist.games.length}
                        value={playlist.completed}
                        className="h-3 w-full accent-[#196f62]"
                    />
                    <ol className="flex flex-wrap gap-2 text-sm">
                        {playlist.games.map((game, index) => (
                            <li
                                key={index}
                                aria-current={index + 1 === playlist.current && !playlist.finished ? 'step' : undefined}
                                className={
                                    index < playlist.completed
                                        ? 'rounded-full bg-[#196f62] px-3 py-1 text-white'
                                        : 'rounded-full bg-white px-3 py-1'
                                }
                            >
                                {index + 1}. {title(game)}
                            </li>
                        ))}
                    </ol>
                    {playlist.next_round_at !== null && round && now >= round.ends_at && (
                        <p role="status">
                            {copy.playlistNext}: {title(playlist.games[playlist.current])} ·{' '}
                            {Math.max(0, Math.ceil((playlist.next_round_at - now) / 1000))}s
                        </p>
                    )}
                    <div className="grid gap-2">
                        {playlist.scores.map((score) => (
                            <div
                                key={score.id}
                                className="flex items-center justify-between gap-2 rounded-xl bg-white p-3 font-bold"
                            >
                                <span>
                                    {copy.playerLabel} {score.number}
                                    {room.own_id === score.id ? ' · ' + copy.you : ''}
                                </span>
                                <span data-testid={'playlist-score-' + score.number}>
                                    {score.points} {copy.playlistPoints}
                                </span>
                            </div>
                        ))}
                    </div>
                    {room.role === 'host' && playlistActive && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={onStop}
                            className="rounded-xl border border-[#196f62] px-4 py-3 font-bold text-[#196f62] disabled:opacity-50"
                        >
                            {copy.playlistStop}
                        </button>
                    )}
                </section>
            )}
            {round && (
                <CartridgeBoundary key={round.id} fallback={<p role="alert">{messages[locale].unavailable}</p>}>
                    <Suspense fallback={<p role="status">{messages[locale].loading}</p>}>
                        {Cartridge ? (
                            <Cartridge room={room} locale={locale} now={now} onInput={onInput} />
                        ) : (
                            <p role="alert">{messages[locale].unavailable}</p>
                        )}
                    </Suspense>
                </CartridgeBoundary>
            )}
            {room.role === 'host' && !playlistActive && (!round || now >= round.ends_at) && (
                <section className="grid gap-3 rounded-2xl bg-[#f2f6f3] p-4">
                    <h3 className="text-xl font-black">{copy.director}</h3>
                    <p>{copy.directorIntro}</p>
                    {eligible.length < 2 && <p>{copy.playlistEligibility}</p>}
                    <div className="grid gap-2 sm:grid-cols-3">
                        {[1, 2, 3].map((minutes) => (
                            <button
                                key={minutes}
                                type="button"
                                disabled={busy || eligible.length < 2}
                                onClick={() => onPlaylist(minutes)}
                                className="rounded-xl bg-[#196f62] px-4 py-3 font-bold text-white disabled:opacity-50"
                            >
                                {copy.startPlaylist.replace('{minutes}', String(minutes))}
                            </button>
                        ))}
                    </div>
                    <h3 className="text-xl font-black">{copy.chooseGame}</h3>
                    {!room.players.length && <p>{copy.approveFirst}</p>}
                    {games.map((game) => (
                        <button
                            key={game.id}
                            type="button"
                            disabled={busy || !eligible.includes(game)}
                            onClick={() => onStart(game.id)}
                            className="rounded-xl bg-[#196f62] px-4 py-3 font-bold text-white disabled:opacity-50"
                        >
                            {copy.startGame} {game.translations[locale].title}
                        </button>
                    ))}
                </section>
            )}
        </div>
    );
}
