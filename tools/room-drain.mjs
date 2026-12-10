import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function verifyRoomDrain(command, namespace) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(namespace ?? '')) throw new Error('Invalid room namespace');
    const prefix = 'playroom:' + namespace + ':party:';
    const role = command('ROLE');
    if (!Array.isArray(role) || role[0] !== 'master') {
        throw new Error('Room drain requires the authoritative Redis primary');
    }
    const pause = prefix + 'creation-paused';
    if (command('PTTL', pause) !== -1) throw new Error('Redis room creation pause must exist without expiry');
    const time = command('TIME');
    if (!Array.isArray(time) || time.length !== 2 || !time.every((part) => /^\d+$/.test(part))) {
        throw new Error('Invalid Redis clock');
    }
    const now = Number(time[0]) * 1000 + Math.floor(Number(time[1]) / 1000);
    if (!Number.isSafeInteger(now)) throw new Error('Invalid Redis clock');
    const active = command('ZCOUNT', prefix + 'active', '(' + now, '+inf');
    if (!Number.isSafeInteger(active) || active < 0) throw new Error('Invalid active-room count');
    if (active > 0) throw new Error('Active room reservations remain');

    const deadline = Date.now() + 60_000;
    let cursor = '0';
    do {
        if (Date.now() >= deadline) throw new Error('Room drain scan exceeded its time budget');
        const page = command('SCAN', cursor, 'MATCH', prefix + 'room:*', 'COUNT', '1000');
        if (!Array.isArray(page) || page.length !== 2 || !/^\d+$/.test(page[0]) || !Array.isArray(page[1])) {
            throw new Error('Invalid Redis scan response');
        }
        if (page[1].length > 0) throw new Error('Room keys remain, including possible unindexed rooms');
        cursor = String(page[0]);
    } while (cursor !== '0');
    if (command('PTTL', pause) !== -1) throw new Error('Redis room creation pause changed during verification');
}

export function redisCommand(env) {
    const { REDIS_DRAIN_HOST: host, REDIS_DRAIN_PORT: port, REDIS_DRAIN_DB: db } = env;
    if (!host || !/^\d+$/.test(port ?? '') || Number(port) < 1 || Number(port) > 65535 || !/^\d+$/.test(db ?? '')) {
        throw new Error('Explicit Redis host, port and database are required');
    }
    const options = ['-e', '--json', '-h', host, '-p', port, '-n', db];
    if (env.REDIS_DRAIN_USER) options.push('--user', env.REDIS_DRAIN_USER);
    if (env.REDIS_DRAIN_TLS && !['0', '1'].includes(env.REDIS_DRAIN_TLS)) throw new Error('Invalid Redis TLS setting');
    if (env.REDIS_DRAIN_TLS === '1') options.push('--tls');
    if (env.REDIS_DRAIN_CA) {
        if (env.REDIS_DRAIN_TLS !== '1') throw new Error('Redis CA requires TLS');
        options.push('--cacert', env.REDIS_DRAIN_CA);
    }
    return (...args) => {
        try {
            return JSON.parse(
                execFileSync('redis-cli', [...options, ...args], {
                    encoding: 'utf8',
                    env,
                    timeout: 5000,
                    stdio: ['ignore', 'pipe', 'pipe'],
                }),
            );
        } catch {
            throw new Error('Redis read failed; room drain is not verified');
        }
    };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    try {
        if (process.argv.length !== 3 || process.argv[2] !== '--admissions-paused') {
            throw new Error(
                'Activate the Redis creation pause on all writers and drain in-flight requests before --admissions-paused',
            );
        }
        verifyRoomDrain(redisCommand(process.env), process.env.ROOM_REDIS_NAMESPACE);
        console.log('Room drain verified on the selected Redis primary; keep all admissions paused until cutover');
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
