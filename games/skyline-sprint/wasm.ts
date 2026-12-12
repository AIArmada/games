import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export const wasmUrl = url;

export async function loadRules() {
    const exported = await loadWasm(url);
    return {
        reset: exported('reset'),
        advance: exported('advance'),
        distance: exported('distance'),
        lateral: exported('lateral'),
        speed: exported('speed'),
        energy: exported('energy'),
        elapsed: exported('elapsed'),
        gates: exported('gates'),
        hits: exported('hits'),
        boosting: exported('boosting'),
        position: exported('position'),
        finished: exported('finished'),
        completed: exported('completed'),
        splitWinner: exported('split_winner'),
        length: exported('length'),
        duration: exported('duration'),
        gateCount: exported('gate_count'),
        gateDistance: exported('gate_distance'),
        gateLane: exported('gate_lane'),
        hazardCount: exported('hazard_count'),
        hazardDistance: exported('hazard_distance'),
        hazardLane: exported('hazard_lane'),
        rivalDistance: exported('rival_distance'),
        rivalLateral: exported('rival_lateral'),
    };
}

export type Rules = Awaited<ReturnType<typeof loadRules>>;
