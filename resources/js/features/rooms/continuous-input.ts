import type { InputResult } from './client';

interface Options {
    neutral: number;
    now: () => number;
    schedule: (callback: () => void, delay: number) => number;
    cancel: (timer: number) => void;
    canSend: () => boolean;
    send: (value: number) => Promise<InputResult>;
    onIntent?: (value: number) => void;
}

export function createContinuousInput({ neutral, now, schedule, cancel, canSend, send, onIntent }: Options) {
    let wanted = neutral;
    let owner: string | undefined;
    let lastSent = neutral;
    let lastStartedAt = -Infinity;
    let blockedUntil = 0;
    let active = true;
    let pending = false;
    let timer: number | undefined;

    function clearTimer() {
        if (timer !== undefined) cancel(timer);
        timer = undefined;
    }

    function clearIntent() {
        const held = wanted !== neutral || owner !== undefined;
        wanted = neutral;
        owner = undefined;
        if (held) onIntent?.(neutral);
    }

    function wake() {
        if (!active || pending || timer !== undefined) return;
        if (!canSend()) {
            clearIntent();
            lastSent = neutral;
            return;
        }
        if (wanted === neutral && lastSent === neutral) return;
        timer = schedule(
            () => {
                timer = undefined;
                void submit();
            },
            Math.max(0, lastStartedAt + 50 - now(), blockedUntil - now()),
        );
    }

    function reject(delay: number) {
        blockedUntil = now() + Math.max(1000, delay);
        clearIntent();
        lastSent = neutral;
    }

    async function submit() {
        if (!active || pending) return;
        if (!canSend()) {
            clearIntent();
            lastSent = neutral;
            return;
        }
        if (wanted === neutral && lastSent === neutral) return;
        if (now() < Math.max(lastStartedAt + 50, blockedUntil)) {
            wake();
            return;
        }
        const value = wanted;
        lastStartedAt = now();
        lastSent = value;
        pending = true;
        try {
            const result = await send(value);
            if (active && !result.accepted) reject(result.retryAfterMs);
        } catch {
            if (active) reject(1000);
        } finally {
            pending = false;
            wake();
        }
    }

    return {
        press(value: number, source: string) {
            if (!active || !canSend() || now() < blockedUntil) return;
            wanted = value;
            owner = source;
            onIntent?.(value);
            wake();
        },
        release(source?: string) {
            if (!active || (source !== undefined && source !== owner)) return;
            clearIntent();
            clearTimer();
            wake();
        },
        dispose() {
            active = false;
            clearIntent();
            clearTimer();
        },
    };
}
