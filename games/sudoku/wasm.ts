import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export const wasmUrl = url;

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
        restoreBegin: exported('restore_begin'),
        restoreCell: exported('restore_cell'),
        restoreCommit: exported('restore_commit'),
    };
}

export type Rules = Awaited<ReturnType<typeof loadRules>>;
