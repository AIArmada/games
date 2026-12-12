import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export const wasmUrl = url;

export async function loadRules() {
    const exported = await loadWasm(url);
    return {
        reset: exported('reset'),
        count: exported('count'),
        numberAt: exported('number_at'),
        select: exported('select'),
        nextNumber: exported('next_number'),
        mistakes: exported('mistakes'),
        finished: exported('finished'),
    };
}

export type Rules = Awaited<ReturnType<typeof loadRules>>;
