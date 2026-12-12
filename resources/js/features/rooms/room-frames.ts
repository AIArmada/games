import type { Credentials, Snapshot } from './client';

const MAX_FRAME = 128 * 1024;

export function createFrameDecoder(onFrame: (snapshot: Snapshot) => void, onActivity: () => void) {
    let buffer = '';
    return {
        push(chunk: string) {
            buffer += chunk;
            let end = buffer.indexOf('\n\n');
            while (end !== -1) {
                if (end > MAX_FRAME) throw new Error('Oversized room frame');
                const frame = buffer.slice(0, end);
                buffer = buffer.slice(end + 2);
                if (frame.startsWith(':')) {
                    onActivity();
                } else {
                    const prefix = 'event: update\ndata: ';
                    if (!frame.startsWith(prefix)) throw new Error('Unexpected room frame');
                    const data = frame.slice(prefix.length);
                    if (data.includes('\n')) throw new Error('Unexpected multiline room frame');
                    onFrame(JSON.parse(data) as Snapshot);
                    onActivity();
                }
                end = buffer.indexOf('\n\n');
            }
            if (buffer.length > MAX_FRAME) throw new Error('Oversized room frame');
        },
        finish() {
            if (buffer.length) throw new Error('Incomplete room frame');
        },
    };
}

export async function readRoomFrames(
    credentials: Credentials,
    round: string,
    signal: AbortSignal,
    onFrame: (snapshot: Snapshot) => void,
    onActivity: () => void,
) {
    if (signal.aborted) return;
    const controller = new AbortController();
    let idle: number | undefined;
    function resetIdle() {
        window.clearTimeout(idle);
        idle = window.setTimeout(() => controller.abort(), 1000);
    }
    resetIdle();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
        const response = await fetch(
            '/api/rooms/' + credentials.code + '/rounds/' + encodeURIComponent(round) + '/frames',
            {
                headers: { Accept: 'text/event-stream', 'X-Party-Admission': credentials.channel },
                credentials: 'same-origin',
                cache: 'no-store',
                redirect: 'error',
                signal: AbortSignal.any([signal, controller.signal, AbortSignal.timeout(18000)]),
            },
        );
        if (
            !response.ok ||
            response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'text/event-stream' ||
            !response.body
        )
            return;
        reader = response.body.getReader();
        let revision = -1;
        let serverTime = -Infinity;
        const decoder = new TextDecoder('utf-8', { fatal: true });
        const frames = createFrameDecoder(
            (next) => {
                if (
                    next.code !== credentials.code ||
                    next.channel !== credentials.channel ||
                    !['host', 'player', 'display'].includes(next.role) ||
                    next.round?.id !== round ||
                    !Number.isSafeInteger(next.revision) ||
                    !Number.isSafeInteger(next.server_now_ms) ||
                    next.revision < revision ||
                    next.server_now_ms < serverTime
                ) {
                    throw new Error('Invalid room frame');
                }
                revision = next.revision;
                serverTime = next.server_now_ms;
                if (!signal.aborted && !controller.signal.aborted) onFrame(next);
            },
            () => {
                resetIdle();
                if (!signal.aborted && !controller.signal.aborted) onActivity();
            },
        );
        while (!signal.aborted && !controller.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) {
                frames.push(decoder.decode());
                frames.finish();
                break;
            }
            frames.push(decoder.decode(value, { stream: true }));
        }
    } catch {
        // Snapshot recovery owns connection failures.
    } finally {
        window.clearTimeout(idle);
        controller.abort();
        await reader?.cancel().catch(() => {});
    }
}
