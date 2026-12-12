import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export const wasmUrl = url;

export async function loadRules() {
    const exported = await loadWasm(url);
    return {
        reset: exported('reset'),
        question: exported('question'),
        answer: exported('answer'),
        next: exported('next'),
        score: exported('score'),
        position: exported('position'),
        finished: exported('finished'),
        total: exported('total'),
    };
}

export type Rules = Awaited<ReturnType<typeof loadRules>>;
