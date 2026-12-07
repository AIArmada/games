import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hostEnvironment, supervise } from './lan-run.mjs';

await test('host environment allows only local dependencies and loopback backend listeners', () => {
    const root = mkdtempSync(join(tmpdir(), 'lan-run-'));
    const input = {
        APP_URL: 'https://192.168.1.20:8443',
        APP_KEY: 'local-key',
        BROWSER_REVERB_HOST: '192.168.1.20',
        BROWSER_REVERB_PORT: '9443',
        REVERB_APP_ID: 'lan',
        REVERB_APP_KEY: 'local-public-key',
        REVERB_APP_SECRET: 'local-secret',
        ROOM_REDIS_NAMESPACE: 'isolated-host',
        DATABASE_URL: 'postgres://user@127.0.0.1/games',
        REDIS_URL: 'redis://127.0.0.1:6379',
        SERVER_HOST: '0.0.0.0',
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://outside.invalid',
    };
    try {
        const { env, origins } = hostEnvironment(root, input);
        assert.equal(env.SERVER_HOST, '127.0.0.1');
        assert.equal(env.REVERB_SERVER_HOST, '127.0.0.1');
        assert.equal(env.APP_ENV, 'production');
        assert.equal(env.APP_DEBUG, 'false');
        assert.equal(env.BROWSER_REVERB_SCHEME, 'https');
        assert.equal(env.REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM, 'none');
        assert.equal(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT, undefined);
        assert.equal(origins.socket, 'wss://192.168.1.20:9443');
        assert.throws(() => hostEnvironment(root, { ...input, REDIS_URL: 'redis://outside.invalid' }));
        assert.throws(() => hostEnvironment(root, { ...input, DATABASE_URL: 'postgres://outside.invalid/db' }));
        assert.throws(() => hostEnvironment(root, { ...input, APP_URL: 'http://192.168.1.20' }));
        assert.throws(() => hostEnvironment(root, { ...input, SERVER_PORT: '8080' }));
        writeFileSync(join(root, '.env'), 'APP_DEBUG=true');
        assert.throws(() => hostEnvironment(root, input), /process environment/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

function service(name, code) {
    return { name, command: process.execPath, args: ['-e', code], options: { stdio: 'ignore' }, ready: async () => true };
}

await test('requested shutdown terminates only owned children', async () => {
    const controller = new AbortController();
    const children = [];
    await supervise(
        [service('one', 'setInterval(()=>{},1000)'), service('two', 'setInterval(()=>{},1000)')],
        {
            signal: controller.signal,
            onReady: () => controller.abort(),
            spawnProcess: (...args) => {
                const child = spawn(...args);
                children.push(child);
                return child;
            },
        },
    );
    assert.equal(children.length, 2);
    assert.ok(children.every((child) => child.exitCode !== null || child.signalCode !== null));
});

await test('unexpected service exit stops the other owned child and fails the host', async () => {
    const children = [];
    await assert.rejects(
        supervise([service('failed', 'process.exit(7)'), service('sibling', 'setInterval(()=>{},1000)')], {
            signal: new AbortController().signal,
            onReady: () => {},
            spawnProcess: (...args) => {
                const child = spawn(...args);
                children.push(child);
                return child;
            },
        }),
        /Owned service stopped: failed/,
    );
    assert.ok(children.every((child) => child.exitCode !== null || child.signalCode !== null));
});
