import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export const wasmUrl = url;

export async function loadRules() {
    const exported = await loadWasm(url);
    return {
        reset: exported('reset'),
        turn: exported('turn'),
        score: exported('score'),
        cardCount: exported('card_count'),
        pairCount: exported('pair_count'),
        reveal: exported('reveal'),
        clearMismatch: exported('clear_mismatch'),
        visible: exported('visible'),
        matched: exported('matched'),
        attempts: exported('attempts'),
        pairs: exported('pairs'),
        hasMismatch: exported('has_mismatch'),
        finished: exported('finished'),
    };
}

export type Rules = Awaited<ReturnType<typeof loadRules>>;
