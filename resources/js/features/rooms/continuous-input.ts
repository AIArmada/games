import type { InputResult } from './client';

interface Options {
    neutral: number;
    now: () => number;
    schedule: (callback: () => void, delay: number) => number;
    cancel: (timer: number) => void;
    canSend: () => boolean;
    send: (value: number) => Promise<InputResult>;
}

export function createContinuousInput({ neutral, now, schedule, cancel, canSend, send }: Options) {
    let wanted = neutral;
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

    function wake() {
        if (!active || pending || timer !== undefined) return;
        if (!canSend()) {
            wanted = neutral;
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
        wanted = neutral;
        lastSent = neutral;
    }

    async function submit() {
        if (!active || pending) return;
        if (!canSend()) {
            wanted = neutral;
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
        press(value: number) {
            if (!active || !canSend() || now() < blockedUntil) return;
            wanted = value;
            wake();
        },
        release(value?: number) {
            if (!active || (value !== undefined && value !== wanted)) return;
            wanted = neutral;
            clearTimer();
            wake();
        },
        dispose() {
            active = false;
            wanted = neutral;
            clearTimer();
        },
    };
}
