import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export async function loadRules() {
    const exported = await loadWasm(url);
    return {
        reset: exported('reset'),
        value: exported('value'),
        given: exported('given'),
        notes: exported('notes'),
        conflict: exported('conflict'),
        incorrect: exported('incorrect'),
        filled: exported('filled'),
        finished: exported('finished'),
        hints: exported('hints'),
        canUndo: exported('can_undo'),
        place: exported('place'),
        pencil: exported('pencil'),
        undo: exported('undo'),
        hint: exported('hint'),
    };
}

export type Rules = Awaited<ReturnType<typeof loadRules>>;
