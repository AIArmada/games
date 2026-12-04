import url from './rules.wasm?url';

export interface Rules {
    duration_ms: () => number;
    reset: () => void;
    tap: (elapsedMs: number) => number;
    score: () => number;
}

export async function loadRules(): Promise<Rules> {
    const response = await fetch(url);
    if (!response.ok) throw new Error('WASM download failed');
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    const { duration_ms, reset, tap, score } = instance.exports;
    if (
        typeof duration_ms !== 'function' ||
        typeof reset !== 'function' ||
        typeof tap !== 'function' ||
        typeof score !== 'function'
    ) {
        throw new Error('Invalid WASM exports');
    }
    return {
        duration_ms: () => Number(duration_ms()),
        reset: () => {
            reset();
        },
        tap: (elapsedMs) => Number(tap(elapsedMs)),
        score: () => Number(score()),
    };
}
