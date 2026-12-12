export interface Credentials {
    code: string;
    channel: string;
}

export interface PartyRound {
    game: string;
    id: string;
    starts_at: number;
    ends_at: number;
    next_refresh_at: number | null;
    data: unknown;
    scores: { id: string; number: number; score: number; sequence: number }[];
}

export interface CompletedRound {
    game: string;
    game_version: string;
    id: string;
    ends_at: number;
    outcome:
        | { relationship: 'competitive'; scores: { id: string; number: number; score: number; rank: number }[] }
        | { relationship: 'cooperative'; players: { id: string; number: number }[]; progress: number; goal: number }
        | {
              relationship: 'team';
              teams: { number: number; players: { id: string; number: number }[]; score: number }[];
              winner: number | null;
          };
}

interface PlaylistSchedule {
    current: number;
    completed: number;
    games: string[];
    ends_at: number;
    next_round_at: number | null;
    finished: boolean;
    cancelled: boolean;
}

export type Playlist = PlaylistSchedule &
    (
        | { relationship: 'competitive'; scores: { id: string; number: number; points: number; rank: number }[] }
        | { relationship: 'cooperative'; goals_completed: number }
        | {
              relationship: 'team';
              teams: { number: number; players: { id: string; number: number }[]; wins: number }[];
              draws: number;
          }
    );

export interface Snapshot {
    code: string;
    revision: number;
    channel: string;
    expires_at: number;
    role: 'host' | 'player' | 'pending' | 'display';
    locked: boolean;
    players: { id: string; number: number }[];
    pending: { id: string; pair: string; kind: 'player' | 'display' }[];
    displays: { id: string }[];
    own_id: string | null;
    pair: string | null;
    round: PartyRound | null;
    completed_round: CompletedRound | null;
    playlist: Playlist | null;
    server_now_ms: number;
    next_admission_expiry_at: number | null;
}

export type InputResult = { accepted: true } | { accepted: false; retryAfterMs: number };

export interface InputAck {
    revision: number;
    sequence: number;
    score: number;
}

export interface Admission {
    code: string;
    room: Snapshot;
}

export class RoomError extends Error {
    constructor(
        public readonly status: number,
        public readonly retryAfter: number | null = null,
    ) {
        super('Room request failed');
    }
}

export async function roomRequest<T>(path: string, method = 'GET', channel?: string, signal?: AbortSignal): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (channel) headers['X-Party-Admission'] = channel;
    const response = await fetch('/api/rooms' + path, {
        method,
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    });
    if (!response.ok) {
        const raw = response.headers.get('retry-after');
        const seconds = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
        const retryAfter = seconds !== null ? seconds * 1000 : raw ? Date.parse(raw) - Date.now() : null;
        throw new RoomError(
            response.status,
            retryAfter !== null && Number.isFinite(retryAfter) ? Math.max(0, retryAfter) : null,
        );
    }
    return (await response.json()) as T;
}

const RETRY_DELAYS = [1000, 2000, 4000, 8000];

export function snapshotRetryDelay(failure: unknown, attempt: number): number | null {
    if (attempt >= RETRY_DELAYS.length) return null;
    if (failure instanceof RoomError && failure.status !== 408 && failure.status !== 429 && failure.status < 500) {
        return null;
    }
    const delay = Math.max(RETRY_DELAYS[attempt], failure instanceof RoomError ? (failure.retryAfter ?? 0) : 0);
    return delay <= 30000 ? delay : null;
}

export function restore(): Credentials | null {
    try {
        const value = JSON.parse(sessionStorage.getItem('party.credentials') ?? 'null') as Credentials | null;
        if (
            value &&
            Object.keys(value).length === 2 &&
            /^[A-Z]{4}$/.test(value.code) &&
            typeof value.channel === 'string' &&
            value.channel.startsWith('rooms.' + value.code + '.') &&
            /^rooms\.[A-Z]{4}\.[0-9a-f-]{36}\.(?:host|[0-9a-f-]{36})$/.test(value.channel)
        ) {
            return { code: value.code, channel: value.channel };
        }
    } catch {
        // Invalid or unavailable storage is not an admission.
    }
    remember(null);
    return null;
}

export function remember(credentials: Credentials | null) {
    try {
        if (credentials) sessionStorage.setItem('party.credentials', JSON.stringify(credentials));
        else sessionStorage.removeItem('party.credentials');
    } catch {
        return;
    }
}

export function newestSnapshot(previous: Snapshot | null, next: Snapshot): Snapshot {
    if (!previous || next.revision > previous.revision) return next;
    if (next.revision === previous.revision && next.server_now_ms >= previous.server_now_ms) return next;
    return previous;
}
