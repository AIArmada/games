import { Suspense, useEffect, useRef, useState } from 'react';
import type { ComponentType, RefObject } from 'react';
import CartridgeBoundary, { CartridgeFailure } from '../games/CartridgeBoundary';
import DeviceCapabilityGate, { supportsGameMode } from '../games/DeviceCapabilityGate';
import type { GameManifest, Locale } from '../games/contracts';
import { messages } from '../games/localization';
import { findPartyCartridge, prefetchCartridge } from './cartridges';
import type { PartyProps } from './cartridges';
import type { Playlist, Snapshot } from './client';
import { partyCopy } from './copy';
import type { RealtimeControls } from './realtime-socket';
import PlaylistHistory from './PlaylistHistory';
import RoundScoreboard from './RoundScoreboard';
import {
    canInclude,
    canStartResumable,
    canStartTournament,
    plannedRounds,
    playlistSelection,
} from './playlist-selection';
import type { PlaylistLimits } from './playlist-selection';

function prefetchPartyGame(game: GameManifest) {
    if (game.modes.party && supportsGameMode(game, 'party')) void prefetchCartridge(game.id);
}

interface ClockAnchor {
    server: number;
    local: number;
}

interface FrameProps extends PartyProps {
    cartridge: ComponentType<PartyProps>;
    clock: RefObject<ClockAnchor>;
    endsAt: number;
    realtime: RealtimeControls | null;
}

function RealtimeFrame({ cartridge: Cartridge, clock, endsAt, now, realtime, ...props }: FrameProps) {
    const [frameNow, setFrameNow] = useState(now);
    useEffect(() => {
        let frame: number;
        function update() {
            const estimated = realtime?.ready()
                ? realtime.serverNow()
                : clock.current.server + performance.now() - clock.current.local;
            setFrameNow(Math.min(endsAt, estimated));
            if (estimated < endsAt) frame = window.requestAnimationFrame(update);
        }
        frame = window.requestAnimationFrame(update);
        return () => window.cancelAnimationFrame(frame);
    }, [clock, endsAt, realtime]);
    return <Cartridge {...props} now={frameNow} realtime={realtime} />;
}

interface Props {
    room: Snapshot;
    games: GameManifest[];
    playlistLimits: PlaylistLimits;
    locale: Locale;
    busy: boolean;
    onStart: (game: string) => void;
    onPlaylist: (minutes: number, breakSeconds: number, games: string[]) => void;
    onTournament: (game: string) => void;
    onResumable: (game: string) => void;
    onStopResumable: (id: string) => void;
    onStop: () => void;
    onInput: PartyProps['onInput'];
    realtime: RealtimeControls | null;
}

export default function PartyStage({
    room,
    games,
    playlistLimits,
    locale,
    busy,
    onStart,
    onPlaylist,
    onTournament,
    onResumable,
    onStopResumable,
    onStop,
    onInput,
    realtime,
}: Props) {
    const copy = partyCopy[locale];
    const [now, setNow] = useState(room.server_now_ms);
    const [relationship, setRelationship] = useState<Playlist['relationship']>('competitive');
    const [preference, setPreference] = useState<string[] | null>(null);
    const [breakSeconds, setBreakSeconds] = useState(5);
    const clock = useRef({ server: room.server_now_ms, local: performance.now() });
    useEffect(() => {
        const local = performance.now();
        const estimated = clock.current.server + local - clock.current.local;
        clock.current = { server: Math.max(estimated, room.server_now_ms), local };
        setNow(clock.current.server);
        if (!room.round && room.role !== 'host') return;
        const timer = window.setInterval(
            () => {
                setNow(clock.current.server + performance.now() - clock.current.local);
            },
            room.round ? 100 : 1000,
        );
        return () => window.clearInterval(timer);
    }, [room.server_now_ms, room.round?.id, room.role]);

    const round = room.round;
    const playlist = room.playlist;
    const tournament = playlist?.format === 'round-robin';
    const progressLabel = tournament ? copy.tournamentMatch : copy.playlistRound;
    const playlistActive = Boolean(playlist && !playlist.finished);
    const eligible = games.filter((game) => {
        const capability = game.modes.party;
        return Boolean(
            capability && room.players.length >= capability.minPlayers && room.players.length <= capability.maxPlayers,
        );
    });
    const playlistGames = games.filter((game) => game.modes.party?.relationship === relationship);
    const playlistEligible = eligible.filter((game) => game.modes.party?.relationship === relationship);
    const selected = playlistSelection(
        playlistEligible.map((game) => game.id),
        preference,
        playlistLimits,
    );
    const remainingMs = Math.floor(room.expires_at * 1000 - now);
    const resumable = room.resumable;
    const resumableActive = resumable?.status === 'active';
    const resumableSeconds = resumable ? Math.ceil(Math.max(0, resumable.deadline - now) / 1000) : 0;
    const resumableTime = Math.floor(resumableSeconds / 60) + ':' + String(resumableSeconds % 60).padStart(2, '0');
    const resumableLabel = !resumable
        ? ''
        : resumable.status === 'active'
          ? copy.resumableActive
          : resumable.status === 'completed'
            ? copy.resumableCompleted
            : resumable.status === 'cancelled'
              ? copy.resumableCancelled
              : copy.resumableExpired;
    const tournamentConfiguration = playlistLimits.tournament.configurations.find(
        (entry) => entry.playerCount === room.players.length,
    );
    const tournamentGames = tournamentConfiguration?.games ?? [];
    const tournamentMatchCount = tournamentConfiguration?.matchCount ?? 0;
    const tournamentPlayerCounts = playlistLimits.tournament.configurations.map((entry) => entry.playerCount);
    const title = (id: string) => games.find((game) => game.id === id)?.translations[locale].title ?? id;
    const Cartridge = round ? findPartyCartridge(round.game) : undefined;
    const roundGame = round ? games.find((game) => game.id === round.game) : undefined;
    useEffect(() => {
        if (!playlist || playlist.finished || playlist.cancelled) return;
        const next = games.find((game) => game.id === playlist.games[playlist.current]);
        if (next) prefetchPartyGame(next);
    }, [games, playlist]);
    return (
        <div className="grid gap-4">
            {playlist && (
                <section
                    className="glass-surface grid gap-3 rounded-2xl bg-[#e4f1ed] p-4 backdrop-filter-none [-webkit-backdrop-filter:none]"
                    aria-label={tournament ? copy.tournament : copy.director}
                >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xl font-black">
                            {playlist.cancelled
                                ? tournament
                                    ? copy.tournamentCancelled
                                    : copy.playlistCancelled
                                : playlist.finished
                                  ? tournament
                                      ? copy.tournamentComplete
                                      : copy.playlistComplete
                                  : tournament
                                    ? copy.tournamentActive
                                    : copy.playlistActive}
                        </h3>
                        <p
                            data-testid="playlist-progress"
                            className="rounded-full border border-[#196f62]/30 bg-white px-3 py-1 font-bold tabular-nums"
                        >
                            {progressLabel} {playlist.current}/{playlist.games.length}
                        </p>
                    </div>
                    <p role="status" aria-atomic="true" className="sr-only">
                        {playlist.cancelled
                            ? tournament
                                ? copy.tournamentCancelled
                                : copy.playlistCancelled
                            : playlist.finished
                              ? tournament
                                  ? copy.tournamentComplete
                                  : copy.playlistComplete
                              : `${progressLabel} ${playlist.current}/${playlist.games.length}: ${title(playlist.games[playlist.current - 1])}`}
                    </p>
                    <progress
                        aria-label={progressLabel}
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
                                        ? 'rounded-full border border-[#0b3d36] bg-[#196f62] px-3 py-1 text-white'
                                        : index + 1 === playlist.current && !playlist.finished
                                          ? 'rounded-full border border-[#196f62] bg-white px-3 py-1 font-bold'
                                          : 'rounded-full border border-[#196f62]/20 bg-white px-3 py-1'
                                }
                            >
                                {index + 1}. {title(game)}
                            </li>
                        ))}
                    </ol>
                    {tournament && playlist.matches && (
                        <>
                            <p className="text-sm">{copy.tournamentIntro}</p>
                            <ol data-testid="tournament-matches" className="flex flex-wrap gap-2 text-sm">
                                {playlist.matches.map((pair, index) => (
                                    <li
                                        key={index}
                                        data-testid={'tournament-match-' + (index + 1)}
                                        aria-current={
                                            index + 1 === playlist.current && !playlist.finished ? 'step' : undefined
                                        }
                                        className={
                                            index < playlist.completed
                                                ? 'rounded-full border border-[#0b3d36] bg-[#196f62] px-3 py-1 text-white'
                                                : index + 1 === playlist.current && !playlist.finished
                                                  ? 'rounded-full border border-[#196f62] bg-white px-3 py-1 font-bold'
                                                  : 'rounded-full border border-[#196f62]/20 bg-white px-3 py-1'
                                        }
                                    >
                                        {copy.tournamentMatch} {index + 1}: {copy.playerLabel} {pair[0]} {copy.versus}{' '}
                                        {copy.playerLabel} {pair[1]}
                                    </li>
                                ))}
                            </ol>
                        </>
                    )}
                    {playlist.next_round_at !== null && round && now >= round.ends_at && (
                        <p>
                            {copy.playlistNext}: {title(playlist.games[playlist.current])} ·{' '}
                            {Math.max(0, Math.ceil((playlist.next_round_at - now) / 1000))} {copy.seconds}
                        </p>
                    )}
                    <div className="grid gap-2">
                        {playlist.relationship === 'competitive' &&
                            playlist.scores.map((score) => (
                                <div
                                    key={score.id}
                                    className="flex items-center justify-between gap-2 rounded-xl border border-[#196f62]/10 bg-white p-3 font-bold"
                                >
                                    <span>
                                        {playlist.completed > 0 ? '#' + score.rank + ' · ' : ''}
                                        {copy.playerLabel} {score.number}
                                        {room.own_id === score.id ? ' · ' + copy.you : ''}
                                    </span>
                                    <span data-testid={'playlist-score-' + score.number}>
                                        {score.points} {copy.playlistPoints}
                                    </span>
                                </div>
                            ))}
                        {playlist.relationship === 'cooperative' && (
                            <p
                                className="rounded-xl border border-[#196f62]/10 bg-white p-3 font-bold"
                                data-testid="playlist-goals"
                            >
                                {copy.playlistGoals}: {playlist.goals_completed}/{playlist.completed}
                            </p>
                        )}
                        {playlist.relationship === 'team' && (
                            <>
                                {playlist.teams.map((team) => (
                                    <div
                                        key={team.number}
                                        className="rounded-xl border border-[#196f62]/10 bg-white p-3 font-bold"
                                    >
                                        <p data-testid={'playlist-team-' + team.number}>
                                            {copy.playlistTeam} {team.number}: {team.wins} {copy.playlistWins}
                                        </p>
                                        <p className="text-sm">
                                            {team.players.map((p) => copy.playerLabel + ' ' + p.number).join(', ')}
                                        </p>
                                    </div>
                                ))}
                                <p data-testid="playlist-draws">
                                    {copy.playlistDraws}: {playlist.draws}
                                </p>
                            </>
                        )}
                    </div>
                    {playlist.finished && playlist.completed > 0 && room.completed_round && (
                        <PlaylistHistory
                            key={room.channel + ':' + room.completed_round.id}
                            room={room}
                            games={games}
                            locale={locale}
                        />
                    )}
                    {room.role === 'host' && playlistActive && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={onStop}
                            className="glass-action glass-action-secondary rounded-xl px-4 py-3 disabled:opacity-50"
                        >
                            {tournament ? copy.tournamentStop : copy.playlistStop}
                        </button>
                    )}
                </section>
            )}
            {resumable && (
                <section
                    className="glass-surface grid gap-2 rounded-2xl bg-[#e4f1ed] p-4 backdrop-filter-none [-webkit-backdrop-filter:none]"
                    aria-label={copy.resumable}
                    data-testid="resumable-session"
                >
                    <h3 className="text-xl font-black" data-testid="resumable-status">
                        {resumableLabel}
                    </h3>
                    {resumableActive && (
                        <>
                            <p data-testid="resumable-time-remaining" className="font-bold tabular-nums">
                                {copy.resumableTimeRemaining.replace('{time}', resumableTime)}
                            </p>
                            <p>{copy.resumableReturn}</p>
                            <p>{copy.resumableDeadline}</p>
                            {room.role === 'host' && (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => onStopResumable(resumable.id)}
                                    className="glass-action glass-action-secondary rounded-xl px-4 py-3 disabled:opacity-50"
                                >
                                    {copy.resumableStop}
                                </button>
                            )}
                        </>
                    )}
                </section>
            )}
            {round && (
                <CartridgeBoundary key={round.id} fallback={<CartridgeFailure locale={locale} />}>
                    <Suspense fallback={<p role="status">{messages[locale].loading}</p>}>
                        {Cartridge && roundGame ? (
                            <DeviceCapabilityGate game={roundGame} mode="party" locale={locale}>
                                {roundGame.modes.party?.timing === 'realtime' ? (
                                    <RealtimeFrame
                                        cartridge={Cartridge}
                                        clock={clock}
                                        endsAt={round.ends_at}
                                        room={room}
                                        locale={locale}
                                        now={now}
                                        onInput={onInput}
                                        realtime={realtime}
                                    />
                                ) : (
                                    <Cartridge room={room} locale={locale} now={now} onInput={onInput} />
                                )}
                            </DeviceCapabilityGate>
                        ) : (
                            <CartridgeFailure locale={locale} />
                        )}
                    </Suspense>
                </CartridgeBoundary>
            )}
            {room.completed_round && (
                <RoundScoreboard
                    result={room.completed_round}
                    title={title(room.completed_round.game)}
                    ownId={room.own_id}
                    locale={locale}
                />
            )}
            {room.role === 'host' && !playlistActive && !resumableActive && (!round || now >= round.ends_at) && (
                <section className="glass-surface grid gap-3 rounded-2xl bg-[#f2f6f3] p-4 backdrop-filter-none [-webkit-backdrop-filter:none] sm:p-5">
                    <h3 className="text-xl font-black">{copy.director}</h3>
                    <p>{copy.directorIntro}</p>
                    <label className="grid gap-2 font-bold">
                        {copy.playlistRelationship}
                        <select
                            className="min-h-12 w-full rounded-xl border border-[#a5b3ad] bg-white p-3"
                            value={relationship}
                            disabled={busy}
                            onChange={(event) => {
                                setRelationship(event.target.value as Playlist['relationship']);
                                setPreference(null);
                            }}
                        >
                            <option value="competitive">{copy.playlistCompetitive}</option>
                            <option value="cooperative">{copy.playlistCooperative}</option>
                            <option value="team">{copy.playlistTeam}</option>
                        </select>
                    </label>
                    {!playlistEligible.length && <p>{copy.playlistEligibility}</p>}
                    {playlistEligible.length > 0 && selected.length === 0 && (
                        <p role="status">{copy.playlistSelectGame}</p>
                    )}
                    <p className="text-sm" data-testid="playlist-selection-limit">
                        {copy.playlistSelection
                            .replace('{count}', String(selected.length))
                            .replace('{max}', String(playlistLimits.maxGames))}
                    </p>
                    <fieldset className="grid gap-2">
                        <legend className="mb-2 font-bold">{copy.playlistGames}</legend>
                        {playlistGames.map((game) => (
                            <label
                                key={game.id}
                                className="flex min-h-12 items-center gap-3 rounded-xl border border-[#196f62]/10 bg-white p-3"
                            >
                                <input
                                    type="checkbox"
                                    className="size-5 accent-[#196f62]"
                                    checked={selected.includes(game.id)}
                                    disabled={
                                        busy ||
                                        !playlistEligible.includes(game) ||
                                        (!selected.includes(game.id) && !canInclude(selected, game.id, playlistLimits))
                                    }
                                    onChange={(event) => {
                                        setPreference(
                                            event.target.checked
                                                ? [...selected, game.id]
                                                : selected.filter((id) => id !== game.id),
                                        );
                                    }}
                                />
                                <span className="font-semibold">{game.translations[locale].title}</span>
                            </label>
                        ))}
                    </fieldset>
                    <label className="grid gap-2 font-bold">
                        {copy.playlistBreak}
                        <select
                            className="min-h-12 w-full rounded-xl border border-[#a5b3ad] bg-white p-3"
                            value={breakSeconds}
                            disabled={busy}
                            onChange={(event) => setBreakSeconds(Number(event.target.value))}
                        >
                            {[5, 10, 15].map((seconds) => (
                                <option key={seconds} value={seconds}>
                                    {seconds} {copy.seconds}
                                </option>
                            ))}
                        </select>
                    </label>
                    <p className="text-sm text-[#51645e]">
                        {copy.playlistBudget
                            .replace('{min}', String(playlistLimits.minRounds))
                            .replace('{max}', String(playlistLimits.maxRounds))}
                    </p>
                    <div className="grid gap-2 sm:grid-cols-3">
                        {[1, 3, 5].map((minutes) => {
                            const count = plannedRounds(selected, minutes, breakSeconds, remainingMs, playlistLimits);
                            return (
                                <button
                                    key={minutes}
                                    type="button"
                                    disabled={busy || count < playlistLimits.minRounds}
                                    onClick={() => onPlaylist(minutes, breakSeconds, selected)}
                                    className="glass-action glass-action-primary rounded-xl px-4 py-3 disabled:opacity-50"
                                >
                                    {copy.startPlaylist.replace('{minutes}', String(minutes))}
                                </button>
                            );
                        })}
                    </div>
                    <h3 className="mt-2 border-t border-[#196f62]/15 pt-4 text-xl font-black">{copy.tournament}</h3>
                    <p>{copy.tournamentIntro}</p>
                    <p>
                        {copy.tournamentRange
                            .replace('{min}', String(tournamentPlayerCounts[0] ?? room.players.length))
                            .replace('{max}', String(tournamentPlayerCounts.at(-1) ?? room.players.length))}
                    </p>
                    {tournamentGames.map((game) => (
                        <div key={game.id} className="grid gap-1">
                            <button
                                type="button"
                                data-testid={'tournament-start-' + game.id}
                                disabled={
                                    busy ||
                                    !canStartTournament(playlistLimits, room.players.length, remainingMs, game.id)
                                }
                                onClick={() => onTournament(game.id)}
                                className="glass-action glass-action-primary rounded-xl px-4 py-3 disabled:opacity-50"
                            >
                                {copy.startTournament.replace('{game}', title(game.id))}
                            </button>
                            <p data-testid={'tournament-summary-' + game.id} className="text-sm text-[#51645e]">
                                {copy.tournamentSummary
                                    .replace('{players}', String(room.players.length))
                                    .replace('{matches}', String(tournamentMatchCount))
                                    .replace('{minutes}', String(Math.ceil(game.durationMs / 60_000)))}
                            </p>
                        </div>
                    ))}
                    <h3 className="mt-2 border-t border-[#196f62]/15 pt-4 text-xl font-black">{copy.resumable}</h3>
                    <p>{copy.resumableDeadline}</p>
                    {games.map(
                        (game) =>
                            playlistLimits.resumable.games.includes(game.id) && (
                                <button
                                    key={game.id}
                                    type="button"
                                    data-testid={'resumable-start-' + game.id}
                                    disabled={
                                        busy ||
                                        !eligible.includes(game) ||
                                        !canStartResumable(playlistLimits, remainingMs, game.id)
                                    }
                                    onClick={() => onResumable(game.id)}
                                    onMouseEnter={() => prefetchPartyGame(game)}
                                    onFocus={() => prefetchPartyGame(game)}
                                    className="glass-action glass-action-primary rounded-xl px-4 py-3 disabled:opacity-50"
                                >
                                    {copy.startResumable.replace('{game}', game.translations[locale].title)}
                                </button>
                            ),
                    )}
                    <h3 className="mt-2 border-t border-[#196f62]/15 pt-4 text-xl font-black">{copy.chooseGame}</h3>
                    {!room.players.length && <p>{copy.approveFirst}</p>}
                    {games.map((game) => (
                        <button
                            key={game.id}
                            type="button"
                            disabled={
                                busy || !eligible.includes(game) || !(playlistLimits.durationsMs[game.id] < remainingMs)
                            }
                            onClick={() => onStart(game.id)}
                            onMouseEnter={() => prefetchPartyGame(game)}
                            onFocus={() => prefetchPartyGame(game)}
                            className="glass-action glass-action-primary rounded-xl px-4 py-3 disabled:opacity-50"
                        >
                            {copy.startGame} {game.translations[locale].title}
                        </button>
                    ))}
                </section>
            )}
        </div>
    );
}
