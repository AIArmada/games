import { Head } from '@inertiajs/react';
import PartyStage from '../../features/rooms/PartyStage';
import type { PlaylistLimits } from '../../features/rooms/playlist-selection';
import type { GameManifest } from '../../features/games/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import PortalLayout from '../../features/games/PortalLayout';
import { useLocale } from '../../features/games/localization';
import {
    newestSnapshot,
    remember,
    restore,
    RoomError,
    roomRequest,
    snapshotRetryDelay,
} from '../../features/rooms/client';
import type { Admission, Credentials, InputResult, Snapshot } from '../../features/rooms/client';
import { partyCopy } from '../../features/rooms/copy';
import InviteQr from '../../features/rooms/InviteQr';
import { RealtimeSocket } from '../../features/rooms/realtime-socket';
import type { RealtimeControls, RealtimeStatus } from '../../features/rooms/realtime-socket';
import { subscribe } from '../../features/rooms/realtime';
import type { RealtimeEndpoint } from '../../features/rooms/realtime';

const button = 'glass-action glass-action-primary rounded-xl px-4 py-3 disabled:opacity-50';
const secondary = 'glass-action glass-action-secondary rounded-xl px-4 py-3 disabled:opacity-50';
const refreshDelay = 500;

type PresentationIntent = { channel: string; screen: HTMLElement | null };

export default function Index({
    games,
    playlistLimits,
    realtime,
}: {
    games: GameManifest[];
    playlistLimits: PlaylistLimits;
    realtime: RealtimeEndpoint | null;
}) {
    const [locale, setLocale] = useLocale();
    const copy = partyCopy[locale];
    const [credentials, setCredentials] = useState<Credentials | null>(restore);
    const [room, setRoom] = useState<Snapshot | null>(null);
    const [code, setCode] = useState(() => {
        if (typeof window === 'undefined') return '';
        return (new URLSearchParams(window.location.search).get('code') ?? '').toUpperCase().slice(0, 4);
    });
    const [error, setError] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState(false);
    const generation = useRef(0);
    const invalidateRef = useRef<(() => void) | null>(null);
    const admissionController = useRef<AbortController | null>(null);
    const [connected, setConnected] = useState(false);
    const [realtimeConnected, setRealtimeConnected] = useState(false);
    const [realtimeControls, setRealtimeControls] = useState<RealtimeControls | null>(null);
    const [snapshotUnavailable, setSnapshotUnavailable] = useState(false);
    const [connectionAttempt, setConnectionAttempt] = useState(0);
    const [presentation, setPresentation] = useState<PresentationIntent | null>(null);
    const presentationRef = useRef<HTMLElement>(null);
    const presentationIntent = useRef<PresentationIntent | null>(null);
    const fullscreenPending = useRef<HTMLElement | null>(null);
    const fullscreenExiting = useRef<HTMLElement | null>(null);
    const fullscreenOwned = useRef<{ intent: PresentationIntent; screen: HTMLElement } | null>(null);
    const canPresent = room?.role === 'host' || room?.role === 'display';
    const presentationChannel = presentation?.channel ?? null;
    const presenting = canPresent && presentationChannel === room?.channel;

    const releaseFullscreen = useCallback((screen: HTMLElement) => {
        if (fullscreenOwned.current?.screen === screen) fullscreenOwned.current = null;
        if (document.fullscreenElement !== screen || fullscreenExiting.current) return;
        fullscreenExiting.current = screen;
        return document
            .exitFullscreen()
            .catch(() => {})
            .finally(() => {
                if (fullscreenExiting.current === screen) fullscreenExiting.current = null;
            });
    }, []);

    const exitPresentation = useCallback(() => {
        const intent = presentationIntent.current;
        const owned = fullscreenOwned.current;
        presentationIntent.current = null;
        fullscreenOwned.current = null;
        setPresentation(null);
        if (owned && (!intent || owned.screen !== intent.screen)) void releaseFullscreen(owned.screen);
        if (intent?.screen) void releaseFullscreen(intent.screen);
    }, [releaseFullscreen]);

    function enterPresentation() {
        if (!room || !canPresent) return;
        const screen = presentationRef.current;
        const intent: PresentationIntent = { channel: room.channel, screen };
        presentationIntent.current = intent;
        setPresentation(intent);
        if (!screen || fullscreenExiting.current) return;
        const current = document.fullscreenElement;
        if (current === screen) {
            fullscreenOwned.current = { intent, screen };
            return;
        }
        if (current) return;
        if (screen.requestFullscreen && document.fullscreenEnabled && !fullscreenPending.current) {
            fullscreenPending.current = screen;
            void screen
                .requestFullscreen()
                .then(() => {
                    if (document.fullscreenElement !== screen) return;
                    const currentIntent = presentationIntent.current;
                    if (
                        currentIntent &&
                        currentIntent.screen === screen &&
                        presentationRef.current === screen &&
                        !fullscreenExiting.current
                    ) {
                        fullscreenOwned.current = { intent: currentIntent, screen };
                        return;
                    }
                    return releaseFullscreen(screen);
                })
                .catch(() => {})
                .finally(() => {
                    if (fullscreenPending.current === screen) fullscreenPending.current = null;
                });
        }
    }

    useEffect(() => {
        if (!presenting) return;
        const captured = presentation;
        const screen = captured?.screen ?? null;
        function escape(event: KeyboardEvent) {
            if (event.key === 'Escape' && presentationIntent.current === captured) exitPresentation();
        }
        function fullscreenChanged() {
            if (presentationIntent.current !== captured) return;
            const current = document.fullscreenElement;
            if (
                captured &&
                screen &&
                current === screen &&
                presentationRef.current === screen &&
                screen.isConnected &&
                !fullscreenExiting.current
            ) {
                fullscreenOwned.current = { intent: captured, screen };
                return;
            }
            const owned = fullscreenOwned.current;
            if (owned && owned.intent === captured && current !== owned.screen) {
                fullscreenOwned.current = null;
                exitPresentation();
            }
        }
        document.addEventListener('keydown', escape);
        document.addEventListener('fullscreenchange', fullscreenChanged);
        return () => {
            document.removeEventListener('keydown', escape);
            document.removeEventListener('fullscreenchange', fullscreenChanged);
            const currentIntent = presentationIntent.current;
            if (currentIntent === captured) {
                presentationIntent.current = null;
                setPresentation((previous) => (previous === captured ? null : previous));
            }
            const owned = fullscreenOwned.current;
            if (
                currentIntent &&
                currentIntent !== captured &&
                screen &&
                currentIntent.screen === screen &&
                presentationRef.current === screen &&
                document.fullscreenElement === screen &&
                !fullscreenExiting.current
            ) {
                if (owned && owned.intent === captured) fullscreenOwned.current = { intent: currentIntent, screen };
                return;
            }
            if (owned && owned.intent === captured) fullscreenOwned.current = null;
            if (screen) void releaseFullscreen(screen);
        };
    }, [presenting, presentation, exitPresentation, releaseFullscreen]);

    useEffect(() => {
        const wakeLock = navigator.wakeLock;
        if (!presenting || !wakeLock) return;
        let disposed = false;
        let pending = false;
        let lock: WakeLockSentinel | null = null;
        let retryAfterPending = false;

        function release() {
            const current = lock;
            lock = null;
            if (current && !current.released) void current.release().catch(() => {});
        }

        function update() {
            if (disposed) return;
            if (document.visibilityState !== 'visible') {
                release();
                return;
            }
            if (pending) {
                retryAfterPending = true;
                return;
            }
            if (lock && !lock.released) return;
            pending = true;
            retryAfterPending = false;
            void wakeLock
                .request('screen')
                .then((acquired) => {
                    if (disposed || document.visibilityState !== 'visible') {
                        return acquired.released ? undefined : acquired.release();
                    }
                    lock = acquired;
                })
                .catch(() => {})
                .finally(() => {
                    pending = false;
                    const retry = retryAfterPending;
                    retryAfterPending = false;
                    if (retry && !disposed && document.visibilityState === 'visible' && (!lock || lock.released))
                        update();
                });
        }

        document.addEventListener('visibilitychange', update);
        update();
        return () => {
            disposed = true;
            document.removeEventListener('visibilitychange', update);
            release();
        };
    }, [presenting, presentationChannel]);

    function forget() {
        admissionController.current?.abort();
        generation.current++;
        exitPresentation();
        remember(null);
        setCredentials(null);
        setRoom(null);
        setSnapshotUnavailable(false);
    }

    useEffect(() => {
        if (!credentials) return;
        const current = generation.current;
        const controller = new AbortController();
        let pending = false;
        let running = false;
        let timer: number | undefined;
        let failures = 0;
        let blockedUntil = 0;

        function active() {
            return !controller.signal.aborted && current === generation.current;
        }

        function schedule(delay: number) {
            if (!active() || timer !== undefined) return;
            timer = window.setTimeout(
                () => {
                    timer = undefined;
                    void refresh();
                },
                Math.min(delay, 2_147_483_647),
            );
        }

        function invalidate() {
            if (!active()) return;
            pending = true;
            if (running || timer !== undefined) return;
            schedule(Math.max(0, refreshDelay, blockedUntil - performance.now()));
        }

        async function refresh() {
            if (!credentials || !active() || running) return;
            if (blockedUntil > performance.now()) {
                schedule(blockedUntil - performance.now());
                return;
            }
            if (blockedUntil > 0) {
                blockedUntil = 0;
                failures = 0;
            }
            running = true;
            pending = false;
            try {
                const next = await roomRequest<Snapshot>(
                    '/' + credentials.code,
                    'GET',
                    credentials.channel,
                    controller.signal,
                );
                if (!active()) return;
                setRoom((previous) => newestSnapshot(previous, next));
                failures = 0;
                blockedUntil = 0;
                setError(null);
                setSnapshotUnavailable(false);
            } catch (failure) {
                if (!active()) return;
                if (failure instanceof RoomError && failure.status === 404) {
                    generation.current++;
                    remember(null);
                    setCredentials(null);
                    setRoom(null);
                    setSnapshotUnavailable(false);
                    setError(404);
                    return;
                }
                setSnapshotUnavailable(true);
                setError(failure instanceof RoomError ? failure.status : 0);
                const delay = snapshotRetryDelay(failure, failures++);
                if (delay !== null) {
                    pending = false;
                    schedule(delay);
                } else {
                    const retryAfter = failure instanceof RoomError ? (failure.retryAfter ?? 0) : 0;
                    blockedUntil = performance.now() + Math.max(30000, retryAfter);
                }
            } finally {
                running = false;
                if (pending) invalidate();
            }
        }

        function visible() {
            if (!document.hidden) invalidate();
        }

        document.addEventListener('visibilitychange', visible);
        window.addEventListener('online', invalidate);
        invalidateRef.current = invalidate;
        const unsubscribe = subscribe(credentials, realtime, invalidate, (value) => {
            if (active()) setConnected(value);
        });
        void refresh();
        return () => {
            controller.abort();
            document.removeEventListener('visibilitychange', visible);
            window.removeEventListener('online', invalidate);
            invalidateRef.current = null;
            unsubscribe();
            window.clearTimeout(timer);
            setConnected(false);
        };
    }, [credentials, connectionAttempt, realtime]);

    const socketRound =
        room?.role !== 'pending' &&
        room?.round &&
        room.server_now_ms < room.round.ends_at &&
        games.some((game) => game.id === room.round?.game && game.modes.party?.timing === 'realtime')
            ? room.round.id
            : null;

    useEffect(() => {
        if (!credentials || !socketRound) {
            setRealtimeControls(null);
            setRealtimeConnected(false);
            return;
        }
        const current = generation.current;
        const active = () => current === generation.current;
        const socket = new RealtimeSocket({
            credentials,
            round: socketRound,
            onSnapshot: (snapshot, reset) => {
                if (!active()) return;
                if (reset) setRoom(snapshot);
                else setRoom((previous) => newestSnapshot(previous, snapshot));
                setSnapshotUnavailable(false);
            },
            onEnd: (snapshot) => {
                if (!active()) return;
                if (snapshot) setRoom((previous) => newestSnapshot(previous, snapshot));
                invalidateRef.current?.();
            },
            onRevoked: () => {
                if (!active()) return;
                forget();
                setError(404);
            },
            onStatus: (status: RealtimeStatus) => {
                if (!active()) return;
                setRealtimeConnected(status === 'open');
            },
        });
        setRealtimeControls(socket.controls);
        function visibility() {
            if (document.hidden || !navigator.onLine) socket.suspend();
            else socket.resume();
        }
        function offline() {
            socket.suspend();
        }
        function online() {
            if (!document.hidden) socket.resume();
        }
        function blur() {
            socket.releaseInput();
        }
        if (document.hidden || !navigator.onLine) socket.suspend();
        document.addEventListener('visibilitychange', visibility);
        window.addEventListener('offline', offline);
        window.addEventListener('online', online);
        window.addEventListener('blur', blur);
        return () => {
            document.removeEventListener('visibilitychange', visibility);
            window.removeEventListener('offline', offline);
            window.removeEventListener('online', online);
            window.removeEventListener('blur', blur);
            socket.destroy();
            setRealtimeControls(null);
            setRealtimeConnected(false);
        };
    }, [credentials, socketRound, connectionAttempt]);

    useEffect(() => {
        if (!room) return;
        const boundary = Math.min(
            room.expires_at * 1000,
            room.next_admission_expiry_at ?? Infinity,
            room.round?.next_refresh_at ?? Infinity,
        );
        const timer = window.setTimeout(
            () => invalidateRef.current?.(),
            Math.max(0, boundary - room.server_now_ms + 200),
        );
        return () => window.clearTimeout(timer);
    }, [room?.expires_at, room?.next_admission_expiry_at, room?.round?.next_refresh_at, room?.server_now_ms]);

    useEffect(() => {
        return () => {
            admissionController.current?.abort();
            admissionController.current = null;
        };
    }, []);

    async function admit(path: string) {
        admissionController.current?.abort();
        const controller = new AbortController();
        admissionController.current = controller;
        const capturedGeneration = generation.current;
        const active = () =>
            admissionController.current === controller &&
            !controller.signal.aborted &&
            capturedGeneration === generation.current;
        setBusy(true);
        setError(null);
        try {
            const admission = await roomRequest<Admission>(path, 'POST', undefined, controller.signal);
            if (!active()) return;
            const next = { code: admission.code, channel: admission.room.channel };
            generation.current++;
            remember(next);
            setRoom(admission.room);
            setSnapshotUnavailable(false);
            setCredentials(next);
            setCopied(false);
        } catch (failure) {
            if (!active()) return;
            setError(failure instanceof RoomError ? failure.status : 0);
        } finally {
            if (admissionController.current === controller) {
                admissionController.current = null;
                setBusy(false);
            }
        }
    }

    async function manage(path: string, method: string) {
        if (!credentials) return;
        const current = generation.current;
        setBusy(true);
        setError(null);
        try {
            const next = await roomRequest<Snapshot | null>('/' + credentials.code + path, method, credentials.channel);
            if (current !== generation.current) return;
            if (next) setRoom((previous) => newestSnapshot(previous, next));
            else forget();
        } catch (failure) {
            if (current === generation.current) {
                setError(failure instanceof RoomError ? failure.status : 0);
                invalidateRef.current?.();
            }
        } finally {
            setBusy(false);
        }
    }

    async function leave() {
        if (!credentials || busy) return;
        const current = generation.current;
        setBusy(true);
        setError(null);
        try {
            await roomRequest<null>('/' + credentials.code + '/admission', 'DELETE', credentials.channel);
            if (current === generation.current) forget();
        } catch (failure) {
            if (current !== generation.current) return;
            if (failure instanceof RoomError && failure.status === 404) forget();
            else {
                setError(failure instanceof RoomError ? failure.status : 0);
                invalidateRef.current?.();
            }
        } finally {
            setBusy(false);
        }
    }

    async function input(id: string, sequence: number, value: number): Promise<InputResult> {
        if (!credentials || room?.role !== 'player' || room.round?.id !== id) {
            return { accepted: false, retryAfterMs: 1000 };
        }
        const current = generation.current;
        const path = '/' + credentials.code + '/rounds/' + id + '/inputs/' + sequence + '/' + value;
        const realtime = games.some((game) => game.id === room.round?.game && game.modes.party?.timing === 'realtime');
        if (realtime) return { accepted: false, retryAfterMs: 1000 };
        try {
            const next = await roomRequest<Snapshot>(path, 'POST', credentials.channel);
            if (current !== generation.current) return { accepted: false, retryAfterMs: 1000 };
            setRoom((previous) => newestSnapshot(previous, next));
            return { accepted: true };
        } catch (failure) {
            if (current === generation.current) {
                if (!(failure instanceof RoomError) || failure.status !== 409) {
                    setError(failure instanceof RoomError ? failure.status : 0);
                }
                invalidateRef.current?.();
            }
            return {
                accepted: false,
                retryAfterMs: Math.max(1000, failure instanceof RoomError ? (failure.retryAfter ?? 0) : 0),
            };
        }
    }

    const inviteUrl = room && typeof window !== 'undefined' ? window.location.origin + '/party?code=' + room.code : '';
    const live = socketRound ? realtimeConnected : connected;
    const errorMessage =
        error === 404
            ? copy.lost
            : error === 409
              ? copy.conflict
              : error === 422
                ? copy.admissionLimit
                : error === 429
                  ? copy.rate
                  : error === 431
                    ? copy.headerLimit
                    : copy.error;

    return (
        <PortalLayout locale={locale} onLocaleChange={setLocale} presentation={presenting}>
            <Head title={copy.title} />
            <div hidden={presenting}>
                <h1 className="text-4xl font-black tracking-tight sm:text-5xl">{copy.title}</h1>
                <p className="mt-3 max-w-2xl text-[#51645e]">{copy.intro}</p>
                {error !== null && (
                    <p
                        role="alert"
                        className="mt-5 rounded-xl border border-[#77311c]/30 bg-[#ffe2d5] p-4 text-[#77311c]"
                    >
                        {errorMessage}
                    </p>
                )}
                {credentials && (
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                        <p data-testid="room-realtime" role="status">
                            {snapshotUnavailable ? copy.snapshotUnavailable : live ? copy.connected : copy.disconnected}
                        </p>
                        <button
                            type="button"
                            className={secondary}
                            onClick={() => setConnectionAttempt((value) => value + 1)}
                        >
                            {copy.reconnect}
                        </button>
                    </div>
                )}
            </div>
            {!credentials ? (
                <section className="glass-surface glass-surface-thick mt-6 grid w-full max-w-2xl gap-6 rounded-3xl p-5 sm:p-6">
                    <button type="button" className={button + ' w-full'} disabled={busy} onClick={() => void admit('')}>
                        {copy.create}
                    </button>
                    <form
                        className="grid gap-3 border-t border-[#102d32]/10 pt-5"
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (/^[A-Z]{4}$/.test(code)) void admit('/' + code + '/members');
                        }}
                    >
                        <label htmlFor="room-code" className="font-bold">
                            {copy.code}
                        </label>
                        <input
                            id="room-code"
                            className="w-full rounded-xl border border-[#a5b3ad] bg-white p-4 text-center font-mono text-3xl font-black tracking-widest uppercase"
                            value={code}
                            maxLength={4}
                            autoComplete="off"
                            onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                        />
                        <button type="submit" className={secondary} disabled={busy || !/^[A-Z]{4}$/.test(code)}>
                            {copy.join}
                        </button>
                        <button
                            type="button"
                            className={secondary}
                            disabled={busy || !/^[A-Z]{4}$/.test(code)}
                            onClick={() => void admit('/' + code + '/displays')}
                        >
                            {copy.joinDisplay}
                        </button>
                    </form>
                </section>
            ) : !room ? (
                <div className="glass-card mt-6 grid w-full max-w-xl gap-3 rounded-3xl p-5">
                    <p role="status">{copy.retry}</p>
                    <button type="button" className={secondary} disabled={busy} onClick={() => void leave()}>
                        {copy.leave}
                    </button>
                </div>
            ) : (
                <section
                    key={room.channel}
                    ref={presentationRef}
                    data-testid="party-presentation"
                    data-presenting={presenting}
                    className={
                        presenting
                            ? 'fixed inset-0 z-50 grid content-start gap-5 overflow-auto bg-white p-6 sm:p-10'
                            : 'glass-surface mt-6 grid w-full gap-5 rounded-3xl bg-white p-5 backdrop-filter-none [-webkit-backdrop-filter:none] sm:p-6'
                    }
                >
                    {canPresent && (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <button
                                type="button"
                                className={secondary}
                                aria-pressed={presenting}
                                onClick={presenting ? exitPresentation : enterPresentation}
                            >
                                {presenting ? copy.exitPresentation : copy.presentation}
                            </button>
                            {presenting && (
                                <p role="status">
                                    {snapshotUnavailable
                                        ? copy.snapshotUnavailable
                                        : live
                                          ? copy.connected
                                          : copy.disconnected}
                                </p>
                            )}
                        </div>
                    )}
                    {presenting && error !== null && <p role="alert">{errorMessage}</p>}
                    {presenting && room.pending.length > 0 && <p role="status">{copy.presentationPending}</p>}
                    <div className="rounded-2xl border border-white/25 bg-[#196f62] p-6 text-white shadow-lg">
                        <p>{copy.code}</p>
                        <p data-testid="party-code" className="font-mono text-5xl font-black tracking-widest">
                            {room.code}
                        </p>
                    </div>
                    {room.role === 'pending' ? (
                        <div className="glass-card grid gap-2 rounded-2xl p-5">
                            <h2 className="text-2xl font-black">{copy.pending}</h2>
                            <p className="mt-2">{copy.match}</p>
                            <p
                                data-testid="pairing-code"
                                className="mt-5 font-mono text-4xl font-black tracking-widest"
                            >
                                {room.pair}
                            </p>
                        </div>
                    ) : (
                        <>
                            <h2 className="text-2xl font-black">
                                {room.role === 'host'
                                    ? copy.host
                                    : room.role === 'display'
                                      ? copy.display
                                      : copy.player}
                            </h2>
                            {room.role === 'host' ? (
                                <>
                                    {(!presenting ||
                                        (!room.round &&
                                            !room.playlist &&
                                            (!room.resumable ||
                                                room.resumable.status === 'cancelled' ||
                                                room.resumable.status === 'expired'))) && (
                                        <div className="glass-card grid gap-3 rounded-2xl p-4">
                                            <InviteQr url={inviteUrl} label={copy.scan} />
                                            <p className="text-center font-bold">{copy.scan}</p>
                                        </div>
                                    )}
                                    {!presenting && (
                                        <div className="glass-card grid gap-3 rounded-2xl p-4">
                                            <label htmlFor="invite-link" className="font-bold">
                                                {copy.invite}
                                            </label>
                                            <input
                                                id="invite-link"
                                                readOnly
                                                className="w-full min-w-0 rounded-xl border border-[#a5b3ad] bg-white p-3"
                                                value={inviteUrl}
                                                onFocus={(event) => event.currentTarget.select()}
                                            />
                                            <button
                                                type="button"
                                                className={secondary}
                                                onClick={() => {
                                                    void navigator.clipboard
                                                        .writeText(inviteUrl)
                                                        .then(() => setCopied(true))
                                                        .catch(() => setError(0));
                                                }}
                                            >
                                                {copied ? copy.copied : copy.copy}
                                            </button>
                                            <p>{copy.private}</p>
                                            <p>
                                                {room.resumable?.status === 'active'
                                                    ? copy.resumableAdmission
                                                    : room.playlist && !room.playlist.finished
                                                      ? copy.playlistAdmission
                                                      : room.locked
                                                        ? copy.locked
                                                        : copy.available}
                                            </p>
                                            <button
                                                type="button"
                                                className={secondary}
                                                disabled={busy}
                                                onClick={() => void manage('/lock', room.locked ? 'DELETE' : 'POST')}
                                            >
                                                {room.locked ? copy.unlock : copy.lock}
                                            </button>
                                            <h3 className="text-xl font-black">{copy.requests}</h3>
                                            {!room.pending.length && <p>{copy.noRequests}</p>}
                                            {room.pending.map((guest) => (
                                                <div
                                                    key={guest.id}
                                                    className="flex flex-wrap items-center gap-3 rounded-xl border border-[#196f62]/10 bg-[#f2f6f3] p-3"
                                                >
                                                    <span className="mr-auto font-mono font-bold">{guest.pair}</span>
                                                    {guest.kind === 'display' && <span>{copy.display}</span>}
                                                    <button
                                                        type="button"
                                                        className={button}
                                                        disabled={
                                                            busy ||
                                                            (guest.kind === 'player' &&
                                                                (Boolean(room.playlist && !room.playlist.finished) ||
                                                                    room.resumable?.status === 'active'))
                                                        }
                                                        onClick={() =>
                                                            void manage('/members/' + guest.id + '/approval', 'POST')
                                                        }
                                                    >
                                                        {copy.approve}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className={secondary}
                                                        disabled={busy}
                                                        onClick={() => void manage('/members/' + guest.id, 'DELETE')}
                                                    >
                                                        {copy.remove}
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </>
                            ) : (
                                <p>{copy.waiting}</p>
                            )}
                            <PartyStage
                                room={room}
                                games={games}
                                playlistLimits={playlistLimits}
                                locale={locale}
                                busy={busy}
                                onStart={(game) => void manage('/rounds/' + game, 'POST')}
                                onPlaylist={(minutes, breakSeconds, games) =>
                                    void manage(
                                        '/playlist/' + minutes + '/' + breakSeconds + '/' + games.join(','),
                                        'POST',
                                    )
                                }
                                onTournament={(game) => void manage('/tournament/' + game, 'POST')}
                                onResumable={(game) => void manage('/resumable/' + game, 'POST')}
                                onStopResumable={(id) => void manage('/resumable/' + id, 'DELETE')}
                                onStop={() => void manage('/playlist', 'DELETE')}
                                onInput={input}
                                realtime={realtimeControls}
                            />
                            {!presenting && (
                                <>
                                    <h3 className="text-xl font-black">{copy.roster}</h3>
                                    {!room.players.length && <p>{copy.empty}</p>}
                                    {room.role === 'host' &&
                                        room.displays.map((display, index) => (
                                            <div
                                                key={display.id}
                                                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#196f62]/10 bg-[#f2f6f3] p-3"
                                            >
                                                <span className="font-bold">
                                                    {copy.displayLabel} {index + 1}
                                                </span>
                                                <button
                                                    type="button"
                                                    className={secondary}
                                                    disabled={busy}
                                                    onClick={() => void manage('/members/' + display.id, 'DELETE')}
                                                >
                                                    {copy.remove}
                                                </button>
                                            </div>
                                        ))}
                                    {room.players.map((player) => (
                                        <div
                                            key={player.id}
                                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#196f62]/10 bg-[#f2f6f3] p-3"
                                        >
                                            <span className="font-bold">
                                                {copy.playerLabel} {player.number}
                                                {room.own_id === player.id ? ' · ' + copy.you : ''}
                                            </span>
                                            {room.role === 'host' && (
                                                <button
                                                    type="button"
                                                    className={secondary}
                                                    disabled={busy}
                                                    onClick={() => void manage('/members/' + player.id, 'DELETE')}
                                                >
                                                    {copy.remove}
                                                </button>
                                            )}
                                        </div>
                                    ))}
                                </>
                            )}
                        </>
                    )}
                    {!presenting && room.role === 'host' && (
                        <button
                            type="button"
                            className={secondary}
                            disabled={busy}
                            onClick={() => void manage('', 'DELETE')}
                        >
                            {copy.close}
                        </button>
                    )}
                    {!presenting && (
                        <button type="button" className={secondary} disabled={busy} onClick={() => void leave()}>
                            {copy.leave}
                        </button>
                    )}
                </section>
            )}
        </PortalLayout>
    );
}
