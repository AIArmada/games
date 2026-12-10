import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { redisCommand, verifyRoomDrain } from './room-drain.mjs';

function fake({ role = ['master'], active = 0, pages = [['0', []]], paused = [-1, -1] } = {}) {
    return (...args) => {
        switch (args[0]) {
            case 'ROLE':
                return role;
            case 'PTTL':
                assert.deepEqual(args.slice(1), ['playroom:test:party:creation-paused']);
                return paused.shift();
            case 'TIME':
                return ['100', '500000'];
            case 'ZCOUNT':
                assert.deepEqual(args.slice(1), ['playroom:test:party:active', '(100500', '+inf']);
                return active;
            case 'SCAN':
                assert.deepEqual(args.slice(2), ['MATCH', 'playroom:test:party:room:*', 'COUNT', '1000']);
                return pages.shift();
            default:
                assert.fail('Unexpected Redis command');
        }
    };
}

await test('checks every scan page and rejects active reservations or unindexed room keys', () => {
    assert.doesNotThrow(() =>
        verifyRoomDrain(
            fake({
                pages: [
                    ['15', []],
                    ['0', []],
                ],
            }),
            'test',
        ),
    );
    assert.throws(() => verifyRoomDrain(fake({ active: 1 }), 'test'), /reservations remain/);
    assert.throws(
        () =>
            verifyRoomDrain(
                fake({
                    pages: [
                        ['15', []],
                        ['0', ['playroom:test:party:room:PLAY']],
                    ],
                }),
                'test',
            ),
        /Room keys remain/,
    );
});

await test('fails closed on wrong namespace, replica, malformed response or missing connection configuration', () => {
    assert.throws(() => verifyRoomDrain(fake(), '*'), /Invalid room namespace/);
    assert.throws(() => verifyRoomDrain(fake(), 'foreign:prefix'), /Invalid room namespace/);
    assert.throws(() => verifyRoomDrain(fake({ role: ['slave'] }), 'test'), /primary/);
    assert.throws(() => verifyRoomDrain(fake({ active: '0' }), 'test'), /Invalid active-room count/);
    assert.throws(() => verifyRoomDrain(fake({ paused: [-2] }), 'test'), /without expiry/);
    assert.throws(() => verifyRoomDrain(fake({ paused: [1000] }), 'test'), /without expiry/);
    assert.throws(() => verifyRoomDrain(fake({ paused: [-1, -2] }), 'test'), /pause changed/);
    assert.throws(() => verifyRoomDrain(fake({ paused: [-1, 1000] }), 'test'), /pause changed/);
    assert.throws(() => verifyRoomDrain(fake({ pages: [null] }), 'test'), /Invalid Redis scan response/);
    assert.throws(() => redisCommand({}), /Explicit Redis host/);
});

await test('real disposable Redis drain checks', { skip: !process.env.CI_REDIS_CONTAINER }, () => {
    const container = process.env.CI_REDIS_CONTAINER;
    assert.match(container, /^[a-f0-9]{12,64}$/);
    assert.equal(process.env.GITHUB_ACTIONS, 'true');
    const namespace = 'drain-test-' + randomUUID();
    const index = 'playroom:' + namespace + ':party:active';
    const pause = 'playroom:' + namespace + ':party:creation-paused';
    const room = 'playroom:' + namespace + ':party:room:PLAY';
    const other = 'playroom:' + namespace + '-other:party:room:PLAY';
    const command = (...args) =>
        JSON.parse(
            execFileSync('docker', ['exec', container, 'redis-cli', '-e', '--json', ...args], { encoding: 'utf8' }),
        );
    try {
        command('SET', other, 'synthetic', 'EX', '60');
        assert.throws(() => verifyRoomDrain(command, namespace), /without expiry/);
        command('SET', pause, '1', 'EX', '60');
        assert.throws(() => verifyRoomDrain(command, namespace), /without expiry/);
        command('SET', pause, '1');
        verifyRoomDrain(command, namespace);
        const [seconds] = command('TIME');
        command('ZADD', index, String(Number(seconds) * 1000 + 60_000), room);
        assert.throws(() => verifyRoomDrain(command, namespace), /reservations remain/);
        command('ZADD', index, '0', room);
        verifyRoomDrain(command, namespace);
        command('SET', room, 'synthetic', 'EX', '60');
        assert.throws(() => verifyRoomDrain(command, namespace), /Room keys remain/);
        assert.equal(command('EXISTS', room), 1);
        command('DEL', room);
        verifyRoomDrain(command, namespace);
    } finally {
        command('DEL', index, room, other, pause);
    }
});
