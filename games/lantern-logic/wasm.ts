import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export const wasmUrl = url;

export async function loadRules() {
    const exported = await loadWasm(url);
    return {
        reset: exported('reset'),
        count: exported('count'),
        lit: exported('lit'),
        toggle: exported('toggle'),
        moves: exported('moves'),
        finished: exported('finished'),
    };
}

export type Rules = Awaited<ReturnType<typeof loadRules>>;
