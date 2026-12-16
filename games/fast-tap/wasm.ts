import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export const wasmUrl = url;

export interface Rules {
    duration_ms: () => number;
    reset: () => void;
    tap: (elapsedMs: number) => number;
    score: () => number;
}

export async function loadRules(): Promise<Rules> {
    const exported = await loadWasm(url);
    return {
        duration_ms: exported('duration_ms'),
        reset: exported('reset'),
        tap: exported('tap'),
        score: exported('score'),
    };
}
