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
    onInput: PartyProps['onInput'];
}

export default function PartyStage({ room, games, locale, busy, onStart, onInput }: Props) {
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
    const Cartridge = round ? findPartyCartridge(round.game) : undefined;
    return (
        <div className="grid gap-4">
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
            {room.role === 'host' && (!round || now >= round.ends_at) && (
                <section className="grid gap-3 rounded-2xl bg-[#f2f6f3] p-4">
                    <h3 className="text-xl font-black">{copy.chooseGame}</h3>
                    {!room.players.length && <p>{copy.approveFirst}</p>}
                    {games.map((game) => (
                        <button
                            key={game.id}
                            type="button"
                            disabled={busy || !room.players.length}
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
