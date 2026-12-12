import { loadWasm } from '../../resources/js/features/games/loadWasm';
import url from './rules.wasm?url';

export const wasmUrl = url;

export async function loadRules() {
    const exported = await loadWasm(url);
    return {
        reset: exported('reset'),
        advance: exported('advance'),
        x: exported('x'),
        z: exported('z'),
        collected: exported('collected'),
        count: exported('count'),
        secondsLeft: exported('seconds_left'),
        won: exported('won'),
        finished: exported('finished'),
        targetCount: exported('target_count'),
        targetX: exported('target_x'),
        targetZ: exported('target_z'),
        obstacleCount: exported('obstacle_count'),
        obstacleX: exported('obstacle_x'),
        obstacleZ: exported('obstacle_z'),
        obstacleRadius: exported('obstacle_radius'),
    };
}

export type Rules = Awaited<ReturnType<typeof loadRules>>;
