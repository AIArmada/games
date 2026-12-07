import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lanOrigins } from './lan-network.mjs';

function port(value, fallback) {
    const number = Number(value ?? fallback);
    assert.ok(Number.isInteger(number) && number > 0 && number <= 65535, 'Invalid backend port');
    return number;
}

function localConnection(value, protocols) {
    const url = new URL(value);
    assert.ok(protocols.includes(url.protocol) && url.hostname === '127.0.0.1', 'Local service required');
    return value;
}

export function hostEnvironment(root, source, local = false) {
    const publicPort = port(source.BROWSER_REVERB_PORT, 443);
    const origins = lanOrigins(
        source.APP_URL,
        (local ? 'ws://' : 'wss://') + source.BROWSER_REVERB_HOST + ':' + publicPort,
        local,
    );
    const appPort = port(source.SERVER_PORT, 8000);
    const socketPort = port(source.REVERB_SERVER_PORT, 8080);
    assert.notEqual(appPort, socketPort, 'Backend ports must differ');
    assert.ok(source.APP_KEY, 'APP_KEY is required');
    assert.ok(/^[A-Za-z0-9_-]{1,128}$/.test(source.REVERB_APP_KEY ?? ''), 'Invalid Reverb key');
    assert.ok(source.REVERB_APP_ID && source.REVERB_APP_SECRET, 'Reverb credentials required');
    assert.ok(/^[A-Za-z0-9_-]{1,64}$/.test(source.ROOM_REDIS_NAMESPACE ?? ''), 'Unique room namespace required');
    assert.ok(!existsSync(join(root, '.env')), 'Supply runtime settings through the process environment, not .env');
    assert.ok(!existsSync(join(root, 'public/hot')), 'Development hot marker is forbidden');
    const host = new URL(origins.app).hostname;
    const env = {
        APP_BASE_PATH: root,
        APP_ENV: local ? 'local' : 'production',
        APP_DEBUG: 'false',
        APP_KEY: source.APP_KEY,
        APP_URL: origins.app,
        SERVER_HOST: '127.0.0.1',
        SERVER_PORT: String(appPort),
        DATABASE_URL: localConnection(source.DATABASE_URL, ['postgres:', 'postgresql:']),
        DB_CONNECTION: 'postgres',
        REDIS_URL: localConnection(source.REDIS_URL, ['redis:']),
        REDIS_DB: '0',
        REDIS_CACHE_DB: '1',
        ROOM_REDIS_NAMESPACE: source.ROOM_REDIS_NAMESPACE,
        CACHE_PREFIX: source.ROOM_REDIS_NAMESPACE,
        CACHE_STORE: 'redis',
        SESSION_DRIVER: 'memory',
        QUEUE_CONNECTION: 'sync',
        BROADCAST_CONNECTION: 'reverb',
        REVERB_APP_ID: source.REVERB_APP_ID,
        REVERB_APP_KEY: source.REVERB_APP_KEY,
        REVERB_APP_SECRET: source.REVERB_APP_SECRET,
        REVERB_HOST: '127.0.0.1',
        REVERB_PORT: String(socketPort),
        REVERB_SCHEME: 'http',
        REVERB_SERVER_HOST: '127.0.0.1',
        REVERB_SERVER_PORT: String(socketPort),
        REVERB_APP_ALLOWED_ORIGINS: host,
        REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM: 'none',
        BROWSER_REVERB_APP_KEY: source.REVERB_APP_KEY,
        BROWSER_REVERB_HOST: host,
        BROWSER_REVERB_PORT: String(publicPort),
        BROWSER_REVERB_SCHEME: local ? 'http' : 'https',
        INERTIA_SSR: 'false',
        LOG_CHANNEL: 'stderr',
    };
    for (const name of ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP']) {
        if (source[name]) env[name] = source[name];
    }
    return { env, origins, appPort, socketPort };
}

async function requireFreePort(number) {
    const server = createServer();
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(number, '127.0.0.1', resolve);
    });
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
}

async function readyHttp(url, anyStatus = false) {
    try {
        const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1000) });
        await response.body?.cancel();
        return anyStatus || response.ok;
    } catch {
        return false;
    }
}

export async function supervise(services, { signal, onReady, spawnProcess = spawn, startupMs = 90000, stopMs = 5000 }) {
    const children = [];
    let shuttingDown = false;
    let stop;
    const stopped = new Promise((resolve) => {
        stop = resolve;
    });
    const abort = () => stop({ requested: true });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    try {
        if (signal.aborted) return;
        for (const service of services) {
            const child = spawnProcess(service.command, service.args, service.options);
            const exited = new Promise((resolve) => {
                child.once('error', () => {
                    if (!shuttingDown) stop({ service: service.name });
                });
                child.once('close', () => {
                    if (!shuttingDown) stop({ service: service.name });
                    resolve();
                });
            });
            children.push({ child, exited });
        }
        const deadline = Date.now() + startupMs;
        while (true) {
            const result = await Promise.race([
                stopped,
                Promise.all(services.map((service) => service.ready())).then((values) => ({
                    ready: values.every(Boolean),
                })),
            ]);
            if (result.requested) return;
            if (result.service) throw new Error('Owned service stopped: ' + result.service);
            if (result.ready) break;
            if (Date.now() >= deadline) throw new Error('LAN host startup timed out');
            await Promise.race([stopped, delay(200)]);
        }
        onReady();
        const result = await stopped;
        if (!result.requested) throw new Error('Owned service stopped: ' + result.service);
    } finally {
        shuttingDown = true;
        signal.removeEventListener('abort', abort);
        for (const { child } of children) {
            if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
        }
        const allExited = Promise.all(children.map(({ exited }) => exited));
        await Promise.race([allExited, delay(stopMs, null, { ref: false })]);
        for (const { child } of children) {
            if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        }
        await allExited;
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const local = process.argv[2] === '--local';
    assert.equal(process.argv.length, local ? 3 : 2, 'Usage: node tools/lan-run.mjs [--local]');
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const { env, origins, appPort, socketPort } = hostEnvironment(root, process.env, local);
    const command = join(root, process.platform === 'win32' ? 'games.exe' : 'games');
    await requireFreePort(appPort);
    await requireFreePort(socketPort);
    const options = { cwd: root, env, stdio: 'inherit' };
    const controller = new AbortController();
    const interrupt = () => controller.abort();
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    try {
        await supervise(
            [
                {
                    name: 'Reverb',
                    command,
                    args: ['reverb:start'],
                    options,
                    ready: () => readyHttp('http://127.0.0.1:' + socketPort, true),
                },
                {
                    name: 'application',
                    command,
                    args: [],
                    options,
                    ready: () => readyHttp('http://127.0.0.1:' + appPort + '/up'),
                },
            ],
            {
                signal: controller.signal,
                onReady: () => console.log('LAN host backend ready: ' + origins.app),
            },
        );
    } finally {
        process.removeListener('SIGINT', interrupt);
        process.removeListener('SIGTERM', interrupt);
    }
}
