import type { Credentials, Snapshot } from './client';

export type RealtimeStatus = 'connecting' | 'open' | 'reconnecting' | 'ended' | 'revoked' | 'unavailable';

export interface RealtimeFrameSample {
    room: Snapshot;
    now: number;
}

export interface RealtimeControls {
    press(value: number, source: string, neutral: number): void;
    release(neutral: number, source?: string): void;
    tap(value: number): void;
    subscribe(listener: (intent: number) => void): () => void;
    ready(): boolean;
    subscribeReady(listener: (ready: boolean) => void): () => void;
    sample(now: number): RealtimeFrameSample | null;
    serverNow(): number;
    status(): RealtimeStatus;
}

interface RealtimeSocketLike {
    readyState: number;
    protocol?: string;
    send(data: string): void;
    close(code?: number, reason?: string): void;
    onopen: (() => void) | null;
    onmessage: ((event: { data: unknown }) => void) | null;
    onclose: ((event: { code: number; reason?: string }) => void) | null;
    onerror: (() => void) | null;
}

interface RealtimeSocketOptions {
    credentials: Credentials;
    round: string;
    onSnapshot: (snapshot: Snapshot, reset: boolean) => void;
    onEnd: (snapshot: Snapshot | null) => void;
    onRevoked: () => void;
    onStatus: (status: RealtimeStatus) => void;
    url?: string;
    now?: () => number;
    schedule?: (callback: () => void, delay: number) => number;
    cancel?: (timer: number) => void;
    createSocket?: (url: string, protocol: string) => RealtimeSocketLike;
    maxReconnects?: number;
    reconnectBaseMs?: number;
    reconnectMaxMs?: number;
    interpolationDelayMs?: number;
    heartbeatMs?: number;
    pingMs?: number;
    deadlineGraceMs?: number;
    handshakeTimeoutMs?: number;
}

const OPEN = 1;
const MAX_PENDING_INPUTS = 16;
const MAX_FRAME_HISTORY = 3;
const PROTOCOL_CLOSE = 4002;
const REVOKED_CLOSE = 4403;
const SUPERSEDED_CLOSE = 4409;

export function roomWebSocketUrl(credentials: Credentials, round: string) {
    const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return (
        scheme +
        '//' +
        window.location.host +
        '/api/rooms/' +
        credentials.code +
        '/rounds/' +
        encodeURIComponent(round) +
        '/ws'
    );
}

interface FrameBuffer {
    push(snapshot: Snapshot): void;
    sample(now: number, delayMs: number): RealtimeFrameSample | null;
    size(): number;
    clear(): void;
}

export function createFrameBuffer(capacity = MAX_FRAME_HISTORY): FrameBuffer {
    const size = Math.min(MAX_FRAME_HISTORY, Math.max(2, Math.trunc(capacity)));
    let frames: Snapshot[] = [];
    return {
        push(snapshot) {
            const last = frames.at(-1);
            if (last && snapshot.server_now_ms < last.server_now_ms) return;
            if (last && snapshot.revision === last.revision && snapshot.server_now_ms === last.server_now_ms) return;
            frames.push(snapshot);
            if (frames.length > size) frames = frames.slice(-size);
        },
        sample(now, delayMs) {
            if (!frames.length) return null;
            const newest = frames[frames.length - 1];
            const target = Math.min(newest.server_now_ms, Math.max(frames[0].server_now_ms, now - delayMs));
            let chosen = frames[0];
            for (const frame of frames) {
                if (frame.server_now_ms > target) break;
                chosen = frame;
            }
            return { room: chosen, now: target };
        },
        size() {
            return frames.length;
        },
        clear() {
            frames = [];
        },
    };
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value);
}

function finite(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function validScores(value: unknown) {
    return (
        Array.isArray(value) &&
        value.every(
            (score) =>
                record(score) &&
                typeof score.id === 'string' &&
                safeInteger(score.number) &&
                safeInteger(score.score) &&
                safeInteger(score.sequence),
        )
    );
}

function validRound(value: unknown, round: string) {
    return (
        record(value) &&
        value.id === round &&
        safeInteger(value.starts_at) &&
        safeInteger(value.ends_at) &&
        validScores(value.scores)
    );
}

function validSnapshot(value: unknown, credentials: Credentials, round: string, terminal: boolean): value is Snapshot {
    if (!record(value)) return false;
    if (
        value.code !== credentials.code ||
        value.channel !== credentials.channel ||
        !safeInteger(value.revision) ||
        !safeInteger(value.server_now_ms) ||
        !safeInteger(value.expires_at) ||
        !['host', 'player', 'display'].includes(value.role as string) ||
        !Array.isArray(value.players) ||
        !Array.isArray(value.pending) ||
        !Array.isArray(value.displays) ||
        (value.own_id !== null && typeof value.own_id !== 'string') ||
        value.resumable !== null ||
        (value.next_admission_expiry_at !== null && !safeInteger(value.next_admission_expiry_at))
    ) {
        return false;
    }
    if (terminal) {
        if (!record(value.completed_round) || value.completed_round.id !== round) return false;
        if (value.round === null) return true;
        if (!validRound(value.round, round) || !record(value.round)) return false;
        const endsAt = value.round.ends_at;
        const serverNowMs = value.server_now_ms;
        return safeInteger(endsAt) && safeInteger(serverNowMs) && serverNowMs >= endsAt;
    }
    if (value.round === null) return false;
    return validRound(value.round, round);
}

function regressesScores(previous: Snapshot, next: Snapshot) {
    if (!previous.round || !next.round || previous.round.id !== next.round.id) return false;
    for (const score of next.round.scores) {
        const before = previous.round.scores.find((item) => item.id === score.id);
        if (before && (score.score < before.score || score.sequence < before.sequence)) return true;
    }
    return false;
}

export class RealtimeSocket {
    readonly controls: RealtimeControls;

    private readonly credentials: Credentials;
    private readonly round: string;
    private readonly onSnapshot: (snapshot: Snapshot, reset: boolean) => void;
    private readonly onEnd: (snapshot: Snapshot | null) => void;
    private readonly onRevoked: () => void;
    private readonly onStatus: (status: RealtimeStatus) => void;
    private readonly url: string;
    private readonly clock: () => number;
    private readonly scheduleTimer: (callback: () => void, delay: number) => number;
    private readonly cancelTimer: (timer: number) => void;
    private readonly createSocket: (url: string, protocol: string) => RealtimeSocketLike;
    private readonly maxReconnects: number;
    private readonly reconnectBaseMs: number;
    private readonly reconnectMaxMs: number;
    private readonly interpolationDelayMs: number;
    private readonly heartbeatMs: number;
    private readonly pingMs: number;
    private readonly deadlineGraceMs: number;
    private readonly handshakeTimeoutMs: number;

    private socket: RealtimeSocketLike | null = null;
    private currentStatus: RealtimeStatus = 'connecting';
    private latest: Snapshot | null = null;
    private revision = -1;
    private serverTime = -Infinity;
    private nextSequence = 1;
    private highestSent = 0;
    private lastAcked = 0;
    private ownSequence = 0;
    private pending = new Set<number>();
    private hold: number | null = null;
    private neutral: number | null = null;
    private owner: string | null = null;
    private lastSentValue: number | null = null;
    private cooldownUntil = 0;
    private intentListeners = new Set<(intent: number) => void>();
    private readyListeners = new Set<(ready: boolean) => void>();
    private welcomed = false;
    private endedAuthoritatively = false;
    private lastReady = false;
    private frames = createFrameBuffer();
    private offset: number | null = null;
    private bestRtt: number | null = null;
    private pingSent = new Map<number, number>();
    private heartbeatTimer: number | undefined;
    private pingTimer: number | undefined;
    private reconnectTimer: number | undefined;
    private deadlineTimer: number | undefined;
    private handshakeTimer: number | undefined;
    private attempts = 0;
    private destroyed = false;
    private suspended = false;
    private intentional = false;
    private terminal = false;

    constructor(options: RealtimeSocketOptions) {
        this.credentials = options.credentials;
        this.round = options.round;
        this.onSnapshot = options.onSnapshot;
        this.onEnd = options.onEnd;
        this.onRevoked = options.onRevoked;
        this.onStatus = options.onStatus;
        this.url = options.url ?? roomWebSocketUrl(options.credentials, options.round);
        this.clock = options.now ?? (() => performance.now());
        this.scheduleTimer =
            options.schedule ?? ((callback, delay) => window.setTimeout(callback, Math.min(delay, 2_147_483_647)));
        this.cancelTimer = options.cancel ?? ((timer) => window.clearTimeout(timer));
        this.createSocket =
            options.createSocket ?? ((url, protocol) => new WebSocket(url, protocol) as unknown as RealtimeSocketLike);
        this.maxReconnects = options.maxReconnects ?? 5;
        this.reconnectBaseMs = options.reconnectBaseMs ?? 500;
        this.reconnectMaxMs = options.reconnectMaxMs ?? 8000;
        this.interpolationDelayMs = options.interpolationDelayMs ?? 100;
        this.heartbeatMs = options.heartbeatMs ?? 50;
        this.pingMs = options.pingMs ?? 2000;
        this.deadlineGraceMs = options.deadlineGraceMs ?? 1500;
        this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 5000;
        this.controls = {
            press: (value, source, neutral) => this.press(value, source, neutral),
            release: (neutral, source) => this.release(neutral, source),
            tap: (value) => this.tap(value),
            subscribe: (listener) => this.subscribe(listener),
            ready: () => this.readyNow(),
            subscribeReady: (listener) => this.subscribeReady(listener),
            sample: (now) => this.sample(now),
            serverNow: () => this.serverNow(),
            status: () => this.currentStatus,
        };
        this.connect();
    }

    private connect() {
        if (this.destroyed || this.suspended || this.terminal) return;
        this.welcomed = false;
        this.intentional = false;
        this.setStatus(this.attempts > 0 ? 'reconnecting' : 'connecting');
        let socket: RealtimeSocketLike;
        try {
            socket = this.createSocket(this.url, this.credentials.channel);
        } catch {
            this.retry();
            return;
        }
        this.socket = socket;
        socket.onopen = () => {
            if (this.socket !== socket || this.destroyed || this.suspended) return;
            if (socket.protocol !== this.credentials.channel) {
                this.failClosed();
                return;
            }
            this.armHandshakeTimeout();
            this.setStatus('open');
            const lastSeq = Math.max(this.highestSent, this.ownSequence);
            if (lastSeq > 0) this.send({ t: 'resume', lastSeq });
            this.startHeartbeat();
            this.startPing();
            this.scheduleDeadline();
        };
        socket.onmessage = (event) => {
            if (this.socket !== socket || this.destroyed) return;
            this.receive(event.data);
        };
        socket.onclose = (event) => {
            if (this.socket !== socket) return;
            this.socket = null;
            this.closed(event.code);
        };
        socket.onerror = () => {};
        this.armHandshakeTimeout();
    }

    private armHandshakeTimeout() {
        this.clearHandshakeTimeout();
        this.handshakeTimer = this.scheduleTimer(() => {
            this.handshakeTimer = undefined;
            if (this.destroyed || this.suspended || this.terminal || this.welcomed) return;
            this.transientClose();
        }, this.handshakeTimeoutMs);
    }

    private clearHandshakeTimeout() {
        if (this.handshakeTimer !== undefined) this.cancelTimer(this.handshakeTimer);
        this.handshakeTimer = undefined;
    }

    private receive(data: unknown) {
        if (typeof data !== 'string') {
            this.failClosed();
            return;
        }
        let message: unknown;
        try {
            message = JSON.parse(data);
        } catch {
            this.failClosed();
            return;
        }
        if (!record(message) || typeof message.t !== 'string') {
            this.failClosed();
            return;
        }
        if (message.t === 'welcome' || message.t === 'frame' || message.t === 'end') {
            const terminal = message.t === 'end';
            const reset = message.t === 'welcome';
            if (message.t === 'frame' && !this.welcomed) {
                this.failClosed();
                return;
            }
            if (!validSnapshot(message.snapshot, this.credentials, this.round, terminal)) {
                this.failClosed();
                return;
            }
            if (!this.apply(message.snapshot, terminal, reset)) return;
            if (terminal) this.finish(message.snapshot);
            return;
        }
        if (message.t === 'pong') {
            if (!finite(message.at) || !safeInteger(message.server_now_ms)) {
                this.failClosed();
                return;
            }
            this.pong(message.at, message.server_now_ms);
            return;
        }
        if (message.t === 'ack') {
            if (!safeInteger(message.seq) || typeof message.accepted !== 'boolean') {
                this.failClosed();
                return;
            }
            if (
                message.retry_after_ms !== undefined &&
                (!safeInteger(message.retry_after_ms) || message.retry_after_ms < 0)
            ) {
                this.failClosed();
                return;
            }
            this.acknowledge(message.seq, message.accepted, message.retry_after_ms ?? 0);
            return;
        }
        this.failClosed();
    }

    private apply(snapshot: Snapshot, terminal: boolean, reset: boolean) {
        if (!reset) {
            if (snapshot.revision < this.revision) return false;
            if (snapshot.revision === this.revision) {
                if (snapshot.server_now_ms < this.serverTime) return false;
                if (this.latest && regressesScores(this.latest, snapshot)) return false;
            }
            if (this.latest && !terminal && regressesScores(this.latest, snapshot)) return false;
        } else {
            this.frames.clear();
        }
        this.revision = snapshot.revision;
        this.serverTime = snapshot.server_now_ms;
        this.latest = snapshot;
        if (reset || terminal) {
            this.welcomed = true;
            this.attempts = 0;
            this.clearHandshakeTimeout();
        }
        this.frames.push(snapshot);
        if (this.offset === null) this.offset = snapshot.server_now_ms - this.clock();
        const own = snapshot.round?.scores.find((score) => score.id === snapshot.own_id);
        if (reset) {
            this.ownSequence = own && safeInteger(own.sequence) ? own.sequence : 0;
        } else if (own && safeInteger(own.sequence)) {
            this.ownSequence = Math.max(this.ownSequence, own.sequence);
        }
        this.highestSent = Math.max(this.highestSent, this.ownSequence);
        this.nextSequence = Math.max(this.nextSequence, this.highestSent + 1);
        this.scheduleDeadline();
        this.notifyReady();
        this.onSnapshot(snapshot, reset);
        return true;
    }

    private acknowledge(seq: number, accepted: boolean, retryAfterMs: number) {
        if (seq < 1 || seq > this.highestSent) {
            this.failClosed();
            return;
        }
        this.pending.delete(seq);
        if (seq <= this.lastAcked) return;
        this.lastAcked = seq;
        if (accepted) return;
        this.cooldownUntil = this.clock() + Math.max(1000, retryAfterMs);
        this.clearHold(false);
    }

    private press(value: number, source: string, neutral: number) {
        this.neutral = neutral;
        if (!this.inputAvailable() || this.clock() < this.cooldownUntil) return;
        if (value === neutral) {
            this.release(neutral, source);
            return;
        }
        this.hold = value;
        this.owner = source;
        this.emitIntent(value);
        if (this.lastSentValue !== value) this.transmit(value, true);
    }

    private release(neutral: number, source?: string) {
        this.neutral = neutral;
        if (source !== undefined && this.owner !== null && source !== this.owner) return;
        if (this.hold === null) return;
        this.clearHold(true);
    }

    private tap(value: number) {
        if (!this.inputAvailable() || this.clock() < this.cooldownUntil) return;
        this.transmit(value, false);
    }

    private clearHold(sendNeutral: boolean) {
        if (this.hold === null) return;
        const neutral = this.neutral;
        this.hold = null;
        this.owner = null;
        this.lastSentValue = null;
        if (neutral !== null) {
            this.emitIntent(neutral);
            if (sendNeutral) this.transmit(neutral, true);
        }
    }

    private emitIntent(value: number) {
        for (const listener of this.intentListeners) listener(value);
    }

    private subscribe(listener: (intent: number) => void) {
        this.intentListeners.add(listener);
        return () => {
            this.intentListeners.delete(listener);
        };
    }

    private readyNow() {
        return this.currentStatus === 'open' && this.welcomed && !this.terminal && !this.destroyed;
    }

    private notifyReady() {
        const ready = this.readyNow();
        if (ready === this.lastReady) return;
        this.lastReady = ready;
        for (const listener of this.readyListeners) listener(ready);
    }

    private subscribeReady(listener: (ready: boolean) => void) {
        this.readyListeners.add(listener);
        return () => {
            this.readyListeners.delete(listener);
        };
    }

    private transmit(value: number, held: boolean) {
        if (this.socket === null || this.socket.readyState !== OPEN || this.terminal) return false;
        if (!safeInteger(value) || value < 0) return false;
        if (this.pending.size >= MAX_PENDING_INPUTS) return false;
        const seq = this.nextSequence++;
        try {
            this.socket.send(JSON.stringify({ t: 'input', seq, value }));
        } catch {
            this.nextSequence = seq;
            this.transientClose();
            return false;
        }
        this.pending.add(seq);
        this.highestSent = Math.max(this.highestSent, seq);
        if (held) this.lastSentValue = value;
        return true;
    }

    private inputAvailable() {
        if (!this.readyNow() || this.socket === null) return false;
        if (!this.latest || this.latest.role !== 'player') return false;
        const round = this.latest.round;
        if (!round || round.id !== this.round) return false;
        const now = this.serverNow();
        return now >= round.starts_at && now < round.ends_at;
    }

    private startHeartbeat() {
        this.stopHeartbeat();
        const tick = () => {
            this.heartbeatTimer = undefined;
            if (this.currentStatus !== 'open' || this.socket === null) return;
            if (
                this.hold !== null &&
                this.hold !== this.neutral &&
                this.clock() >= this.cooldownUntil &&
                this.pending.size < MAX_PENDING_INPUTS &&
                this.inputAvailable()
            ) {
                this.transmit(this.hold, true);
            }
            this.heartbeatTimer = this.scheduleTimer(tick, this.heartbeatMs);
        };
        this.heartbeatTimer = this.scheduleTimer(tick, this.heartbeatMs);
    }

    private stopHeartbeat() {
        if (this.heartbeatTimer !== undefined) this.cancelTimer(this.heartbeatTimer);
        this.heartbeatTimer = undefined;
    }

    private startPing() {
        this.stopPing();
        this.pingSent.clear();
        this.sendPing();
        this.schedulePing();
    }

    private schedulePing() {
        this.pingTimer = this.scheduleTimer(() => {
            this.pingTimer = undefined;
            if (this.socket === null || this.currentStatus !== 'open') return;
            this.sendPing();
            this.schedulePing();
        }, this.pingMs);
    }

    private sendPing() {
        if (this.socket === null || this.socket.readyState !== OPEN) return;
        const sentAt = this.clock();
        const at = Math.round(sentAt);
        const cutoff = sentAt - 10_000;
        for (const [pendingAt, pendingSentAt] of this.pingSent) {
            if (pendingSentAt < cutoff) this.pingSent.delete(pendingAt);
        }
        if (this.pingSent.size >= 4 || this.pingSent.has(at)) return;
        this.pingSent.set(at, sentAt);
        this.send({ t: 'ping', at });
    }

    private stopPing() {
        if (this.pingTimer !== undefined) this.cancelTimer(this.pingTimer);
        this.pingTimer = undefined;
        this.pingSent.clear();
    }

    private pong(at: number, serverNow: number) {
        const sent = this.pingSent.get(at);
        if (sent === undefined) return;
        this.pingSent.delete(at);
        const received = this.clock();
        const rtt = Math.max(0, received - sent);
        if (this.bestRtt === null || rtt <= this.bestRtt) {
            this.bestRtt = rtt;
            this.offset = serverNow + rtt / 2 - received;
        }
        this.scheduleDeadline();
    }

    private serverNow() {
        return this.clock() + (this.offset ?? 0);
    }

    private sample(now: number) {
        if (this.terminal) {
            if (!this.endedAuthoritatively || !this.latest) return null;
            return { room: this.latest, now: Math.max(now, this.latest.server_now_ms) };
        }
        return this.frames.sample(now, this.interpolationDelayMs);
    }

    private scheduleDeadline() {
        if (this.deadlineTimer !== undefined) this.cancelTimer(this.deadlineTimer);
        this.deadlineTimer = undefined;
        if (!this.latest?.round) return;
        const delay = this.latest.round.ends_at - this.serverNow() + this.deadlineGraceMs;
        this.deadlineTimer = this.scheduleTimer(
            () => {
                this.deadlineTimer = undefined;
                if (this.destroyed || this.suspended || this.terminal) return;
                this.expireWithoutEnd();
            },
            Math.max(0, delay),
        );
    }

    private finish(snapshot: Snapshot | null) {
        if (this.terminal || this.destroyed) return;
        this.terminal = true;
        this.endedAuthoritatively = true;
        this.intentional = true;
        this.stopTimers();
        this.clearHold(false);
        this.pending.clear();
        this.setStatus('ended');
        this.onEnd(snapshot);
        this.closeSocket();
    }

    private expireWithoutEnd() {
        if (this.terminal || this.destroyed) return;
        this.terminal = true;
        this.intentional = true;
        this.stopTimers();
        this.clearHold(false);
        this.pending.clear();
        this.frames.clear();
        this.setStatus('unavailable');
        this.onEnd(null);
        this.closeSocket();
    }

    private closed(code: number) {
        this.clearHandshakeTimeout();
        this.stopHeartbeat();
        this.stopPing();
        if (this.deadlineTimer !== undefined) this.cancelTimer(this.deadlineTimer);
        this.deadlineTimer = undefined;
        this.frames.clear();
        if (this.intentional || this.destroyed || this.terminal) return;
        if (code === REVOKED_CLOSE) {
            this.terminal = true;
            this.intentional = true;
            this.clearHold(false);
            this.pending.clear();
            this.setStatus('revoked');
            this.onRevoked();
            return;
        }
        if (code === SUPERSEDED_CLOSE) {
            // The admission is still valid; only this round ended or was replaced. Stop the
            // stale transport and let the parent resync over canonical HTTP.
            this.expireWithoutEnd();
            return;
        }
        if (code === 1000) {
            this.expireWithoutEnd();
            return;
        }
        this.retry();
    }

    private retry() {
        if (this.destroyed || this.suspended || this.terminal) return;
        this.clearHandshakeTimeout();
        this.stopHeartbeat();
        this.stopPing();
        this.clearHold(false);
        this.pending.clear();
        this.frames.clear();
        this.attempts++;
        if (this.attempts > this.maxReconnects) {
            this.expireWithoutEnd();
            return;
        }
        this.setStatus('reconnecting');
        const delay = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** (this.attempts - 1));
        this.reconnectTimer = this.scheduleTimer(() => {
            this.reconnectTimer = undefined;
            this.connect();
        }, delay);
    }

    private transientClose() {
        this.intentional = false;
        this.closeSocket();
        this.retry();
    }

    private closeSocket() {
        const socket = this.socket;
        this.socket = null;
        if (!socket) return;
        try {
            socket.onopen = null;
            socket.onmessage = null;
            socket.onclose = null;
            socket.onerror = null;
            socket.close();
        } catch {
            // A socket that cannot close is already gone.
        }
    }

    private stopTimers() {
        this.clearHandshakeTimeout();
        this.stopHeartbeat();
        this.stopPing();
        if (this.reconnectTimer !== undefined) this.cancelTimer(this.reconnectTimer);
        if (this.deadlineTimer !== undefined) this.cancelTimer(this.deadlineTimer);
        this.reconnectTimer = undefined;
        this.deadlineTimer = undefined;
    }

    private failClosed() {
        if (this.terminal || this.destroyed) return;
        this.terminal = true;
        this.intentional = true;
        this.stopTimers();
        this.clearHold(false);
        this.pending.clear();
        this.setStatus('unavailable');
        const socket = this.socket;
        this.socket = null;
        if (socket) {
            try {
                socket.onopen = null;
                socket.onmessage = null;
                socket.onclose = null;
                socket.onerror = null;
                socket.close(PROTOCOL_CLOSE, 'protocol');
            } catch {
                // Already closed.
            }
        }
    }

    private send(message: Record<string, unknown>) {
        if (this.socket === null || this.socket.readyState !== OPEN) return;
        try {
            this.socket.send(JSON.stringify(message));
        } catch {
            this.transientClose();
        }
    }

    private setStatus(status: RealtimeStatus) {
        if (this.currentStatus === status) return;
        this.currentStatus = status;
        this.notifyReady();
        this.onStatus(status);
    }

    releaseInput() {
        this.clearHold(true);
    }

    suspend() {
        if (this.destroyed || this.suspended) return;
        this.suspended = true;
        this.intentional = true;
        this.stopTimers();
        this.clearHold(true);
        this.pending.clear();
        this.frames.clear();
        this.closeSocket();
        this.setStatus('unavailable');
    }

    resume() {
        if (this.destroyed || this.terminal || !this.suspended) return;
        this.suspended = false;
        this.attempts = 0;
        this.connect();
    }

    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.suspended = true;
        this.intentional = true;
        this.stopTimers();
        this.clearHold(true);
        this.terminal = true;
        this.pending.clear();
        this.frames.clear();
        this.notifyReady();
        this.intentListeners.clear();
        this.readyListeners.clear();
        this.closeSocket();
    }
}

export type { RealtimeSocketOptions, RealtimeSocketLike };
