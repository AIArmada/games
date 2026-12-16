import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export const wasmUrl = url;

export async function loadRules() {
    const exported = await loadWasm(url);
    return {
        reset: exported('reset'),
        launch: exported('launch'),
        undo: exported('undo'),
        advance: exported('advance'),
        course: exported('course'),
        courses: exported('courses'),
        par: exported('par'),
        moves: exported('moves'),
        stars: exported('stars'),
        rocks: exported('rocks'),
        ship: exported('ship'),
        canUndo: exported('can_undo'),
        restart: exported('restart'),
    };
}

export type Rules = Awaited<ReturnType<typeof loadRules>>;
