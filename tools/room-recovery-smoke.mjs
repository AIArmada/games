import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, openSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const executable = process.env.ROOM_RECOVERY_EXECUTABLE;
assert.ok(executable, 'Supply an already-built local server executable');
assert.equal(process.env.APP_ENV, 'local', 'Recovery tests require an isolated local environment');
assert.ok(process.env.REVERB_APP_KEY && process.env.REVERB_APP_SECRET);
const output = process.env.BROWSER_ARTIFACTS ?? 'browser-artifacts';
const base = 'http://127.0.0.1:8000';
const peer = 'http://127.0.0.1:8001';
const reverbUrl = 'http://127.0.0.1:8080';
const namespace = 'recovery-' + randomUUID();
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const children = new Set();
const failures = [];
const phases = {};
await mkdir(output, { recursive: true });

async function requireFreePort(port) {
    const listener = createServer();
    listener.listen(port, '127.0.0.1');
    await once(listener, 'listening');
    await new Promise((resolve, reject) => {
        listener.close((error) => (error ? reject(error) : resolve()));
    });
}

function start(name, args = [], overrides = {}) {
    const log = openSync(join(output, 'recovery-' + name + '.log'), 'w');
    try {
        const child = spawn(resolve(executable), args, {
            env: {
                ...process.env,
                APP_ENV: 'local',
                APP_URL: base,
                SERVER_PORT: '8000',
                ROOM_REDIS_NAMESPACE: namespace,
                CACHE_PREFIX: namespace,
                CACHE_STORE: 'redis',
                SESSION_DRIVER: 'memory',
                BROADCAST_CONNECTION: 'reverb',
                REVERB_HOST: '127.0.0.1',
                REVERB_PORT: '8080',
                REVERB_SERVER_HOST: '127.0.0.1',
                REVERB_SERVER_PORT: '8080',
                REVERB_APP_ALLOWED_ORIGINS: '127.0.0.1',
                REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM: 'none',
                BROWSER_REVERB_APP_KEY: process.env.REVERB_APP_KEY,
                BROWSER_REVERB_HOST: '127.0.0.1',
                BROWSER_REVERB_PORT: '8080',
                BROWSER_REVERB_SCHEME: 'http',
                ...overrides,
            },
            stdio: ['ignore', log, log],
        });
        child.on('error', (error) => failures.push(error.message));
        children.add(child);
        return child;
    } finally {
        closeSync(log);
    }
}

async function ready(child, url, anyStatus = false) {
    for (let attempt = 0; attempt < 100; attempt++) {
        assert.ok(child.pid && child.exitCode === null && child.signalCode === null, 'Owned server exited: ' + url);
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
            if (anyStatus || response.ok) return;
        } catch {
            // A server may still be starting.
        }
        await delay(200);
    }
    assert.fail('Owned server did not become ready: ' + url);
}

async function crash(child) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
        assert.ok(child.kill('SIGKILL'));
        await exited;
    }
    children.delete(child);
}

const upstream = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
assert.equal(upstream.protocol, 'redis:');
assert.equal(upstream.hostname, '127.0.0.1', 'Redis fault injection requires isolated loopback Redis');
const redisSockets = new Set();
let redisAvailable = true;
const redisProxy = createServer((client) => {
    if (!redisAvailable) {
        client.destroy();
        return;
    }
    const server = connect(Number(upstream.port || '6379'), upstream.hostname);
    redisSockets.add(client);
    redisSockets.add(server);
    for (const [socket, other] of [
        [client, server],
        [server, client],
    ]) {
        socket.on('error', () => socket.destroy());
        socket.on('close', () => {
            redisSockets.delete(socket);
            other.destroy();
        });
    }
    client.pipe(server).pipe(client);
});

let browser;
let page;
let guest;
try {
    for (const port of [8000, 8001, 8080]) await requireFreePort(port);
    redisProxy.listen(0, '127.0.0.1');
    await once(redisProxy, 'listening');
    const proxied = new URL(upstream);
    proxied.port = String(redisProxy.address().port);
    const redisEnv = { REDIS_URL: proxied.href };
    let reverb = start('reverb-initial', ['reverb:start']);
    let primary = start('primary-initial', [], redisEnv);
    const secondary = start('peer', [], { ...redisEnv, SERVER_PORT: '8001' });
    await Promise.all([ready(reverb, reverbUrl, true), ready(primary, base + '/up'), ready(secondary, peer + '/up')]);

    browser = await chromium.launch();
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    page = await hostContext.newPage();
    guest = await guestContext.newPage();
    page.on('pageerror', (error) => failures.push(error.message));
    guest.on('pageerror', (error) => failures.push(error.message));
    await page.goto(base + '/party');
    await page.getByRole('button', { name: 'Create a room' }).click();
    await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
    await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    const roomCode = await page.getByTestId('party-code').textContent();
    const selector = await page.evaluate(() => JSON.parse(sessionStorage.getItem('party.credentials')).channel);
    const headers = { 'X-Party-Admission': selector, Accept: 'application/json' };
    const path = '/api/rooms/' + roomCode;
    await guest.goto(await page.getByLabel('Invite link').inputValue());
    await guest.getByRole('button', { name: 'Request to join' }).click();
    await guest.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    await page.getByText(await guest.getByTestId('pairing-code').textContent(), { exact: true }).waitFor();

    const outageAt = performance.now();
    await crash(reverb);
    await guest.getByTestId('room-realtime').filter({ hasText: 'Connecting to live updates' }).waitFor();
    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByText('Player 1', { exact: true }).waitFor({ timeout: 30000 });
    const committed = await page.request.get(peer + path, { headers });
    assert.equal(committed.status(), 200);
    assert.equal((await committed.json()).players.length, 1);
    phases.reverbOutageCommitMs = Math.round(performance.now() - outageAt);

    const restartAt = performance.now();
    reverb = start('reverb-restarted', ['reverb:start']);
    await ready(reverb, reverbUrl, true);
    await guest.getByRole('button', { name: 'Reconnect' }).click();
    await guest.getByRole('heading', { name: 'You are in!' }).waitFor();
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    phases.reverbReconnectMs = Math.round(performance.now() - restartAt);

    const appOutageAt = performance.now();
    await crash(primary);
    const locked = await page.request.post(peer + path + '/lock', { headers });
    assert.equal(locked.status(), 200);
    assert.equal((await locked.json()).locked, true);
    primary = start('primary-restarted', [], redisEnv);
    await ready(primary, base + '/up');
    await page.reload();
    await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
    await page.getByRole('button', { name: 'Unlock room' }).waitFor();
    await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    await guest.reload();
    await guest.getByRole('heading', { name: 'You are in!' }).waitFor();
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    phases.appCrashRecoveryMs = Math.round(performance.now() - appOutageAt);

    assert.ok(redisSockets.size > 0, 'Room traffic must use the fault-injection proxy');
    const redisOutageAt = performance.now();
    redisAvailable = false;
    for (const socket of redisSockets) socket.destroy();
    const [failedRead, failedUnlock, failedCreate] = await Promise.all([
        page.request.get(base + path, { headers, timeout: 15000 }),
        page.request.delete(peer + path + '/lock', { headers, timeout: 15000 }),
        page.request.post(peer + '/api/rooms', { headers: { Accept: 'application/json' }, timeout: 15000 }),
    ]);
    for (const response of [failedRead, failedUnlock, failedCreate]) {
        assert.ok(response.status() >= 500, 'Unavailable room authority must not return success or revoke access');
        assert.match(response.headers()['cache-control'] ?? '', /no-store/);
    }
    assert.equal(failedCreate.headers()['set-cookie'], undefined);
    redisAvailable = true;
    const restored = await page.request.get(peer + path, { headers, timeout: 15000 });
    assert.equal(restored.status(), 200);
    const restoredRoom = await restored.json();
    assert.equal(restoredRoom.locked, true, 'Failed unlock must not change authoritative state');
    assert.equal(restoredRoom.players.length, 1);
    const restoredPrimary = await page.request.get(base + path, { headers, timeout: 15000 });
    assert.equal(restoredPrimary.status(), 200);
    assert.equal((await restoredPrimary.json()).revision, restoredRoom.revision);
    phases.redisConnectivity = {
        failedStatuses: [failedRead.status(), failedUnlock.status(), failedCreate.status()],
        elapsedMs: Math.round(performance.now() - redisOutageAt),
        preservedState: true,
        processes: 2,
    };

    const snapshotUrl = base + path;
    let snapshotAttempts = 0;
    const attemptedAt = [];
    const retryAt = performance.now();
    await guest.route(snapshotUrl, async (route) => {
        if (route.request().method() !== 'GET') {
            await route.continue();
            return;
        }
        snapshotAttempts++;
        attemptedAt.push(performance.now());
        if (snapshotAttempts === 1) {
            await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
        } else if (snapshotAttempts === 2) {
            await route.fulfill({
                status: 429,
                headers: { 'retry-after': '3' },
                contentType: 'application/json',
                body: '{}',
            });
        } else {
            await route.continue();
        }
    });
    await guest.getByRole('button', { name: 'Reconnect' }).click();
    await guest.getByRole('alert').filter({ hasText: 'Too many requests.' }).waitFor();
    await guest.getByTestId('room-realtime').filter({ hasText: 'Room updates unavailable.' }).waitFor();
    await guest.getByRole('alert').waitFor({ state: 'hidden', timeout: 15000 });
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    assert.equal(snapshotAttempts, 3);
    assert.ok(attemptedAt[1] - attemptedAt[0] >= 950);
    assert.ok(attemptedAt[2] - attemptedAt[1] >= 2950);
    await delay(2600);
    assert.equal(snapshotAttempts, 3, 'Successful recovery must not turn into polling');
    await guest.unroute(snapshotUrl);
    phases.snapshotRetry = { attempts: snapshotAttempts, recoveryMs: Math.round(performance.now() - retryAt) };

    let onlineReads = 0;
    await guest.route(snapshotUrl, async (route) => {
        if (route.request().method() === 'GET') onlineReads++;
        await route.continue();
    });
    const onlineSnapshot = guest.waitForResponse(
        (response) => response.url() === snapshotUrl && response.request().method() === 'GET',
    );
    await guest.evaluate(() => window.dispatchEvent(new Event('online')));
    assert.ok((await onlineSnapshot).ok());
    await delay(1200);
    assert.equal(onlineReads, 1, 'Network restoration must refresh once without initiating polling');
    await guest.unroute(snapshotUrl);
    phases.onlineRefresh = { reads: onlineReads };

    const cooldownAttempts = [];
    await guest.route(snapshotUrl, async (route) => {
        if (route.request().method() !== 'GET') {
            await route.continue();
            return;
        }
        cooldownAttempts.push(performance.now());
        if (cooldownAttempts.length === 1) {
            await route.fulfill({
                status: 429,
                headers: { 'retry-after': '31' },
                contentType: 'application/json',
                body: '{}',
            });
        } else {
            await route.continue();
        }
    });
    await guest.evaluate(() => window.dispatchEvent(new Event('online')));
    await guest.getByRole('alert').filter({ hasText: 'Too many requests.' }).waitFor();
    const restoredSnapshot = guest.waitForResponse(
        (response) => response.url() === snapshotUrl && response.request().method() === 'GET' && response.ok(),
        { timeout: 40000 },
    );
    await guest.evaluate(() => {
        window.dispatchEvent(new Event('online'));
        window.dispatchEvent(new Event('online'));
    });
    await delay(1200);
    assert.equal(cooldownAttempts.length, 1, 'Invalidation must respect Retry-After');
    assert.ok((await restoredSnapshot).ok());
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    assert.ok(cooldownAttempts[1] - cooldownAttempts[0] >= 31000);
    await delay(2600);
    assert.equal(cooldownAttempts.length, 2, 'Deferred invalidations must coalesce without polling');
    await guest.unroute(snapshotUrl);
    phases.cooldownRecovery = {
        attempts: cooldownAttempts.length,
        delayMs: Math.round(cooldownAttempts[1] - cooldownAttempts[0]),
    };

    await crash(reverb);
    await page.getByTestId('room-realtime').filter({ hasText: 'Connecting to live updates' }).waitFor();
    let commands = 0;
    const unlockUrl = snapshotUrl + '/lock';
    await page.route(unlockUrl, async (route) => {
        if (route.request().method() !== 'DELETE') {
            await route.continue();
            return;
        }
        commands++;
        const committed = await route.fetch();
        assert.equal(committed.status(), 200);
        assert.equal((await committed.json()).locked, false);
        await route.abort('failed');
    });
    await page.getByRole('button', { name: 'Unlock room' }).click();
    await page.getByRole('button', { name: 'Lock room', exact: true }).waitFor();
    await delay(1200);
    assert.equal(commands, 1, 'An ambiguous mutation must never be replayed');
    await page.unroute(unlockUrl);
    phases.ambiguousMutation = { commands, reconciled: true, reverbUnavailable: true };
    reverb = start('reverb-after-ambiguous-mutation', ['reverb:start']);
    await ready(reverb, reverbUrl, true);
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    await guest.getByRole('button', { name: 'Reconnect' }).click();
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();

    await page.getByRole('button', { name: 'Close room' }).click();
    await guest.getByRole('alert').filter({ hasText: 'This room or your access has expired.' }).waitFor();
    assert.deepEqual(failures, []);
    await crash(primary);
    await crash(secondary);

    const quotaNamespace = namespace + '-quotas';
    const quotas = {
        ROOM_REDIS_NAMESPACE: quotaNamespace,
        CACHE_PREFIX: quotaNamespace,
        ROOM_CREATE_PER_MINUTE: '4',
        ROOM_JOIN_PER_MINUTE: '2',
        ROOM_MAX_ACTIVE: '2',
    };
    const quotaPrimary = start('quota-primary', [], quotas);
    const quotaPeer = start('quota-peer', [], { ...quotas, SERVER_PORT: '8001' });
    await Promise.all([ready(quotaPrimary, base + '/up'), ready(quotaPeer, peer + '/up')]);

    async function admissionRequest(origin, path, method = 'POST', auth = {}) {
        return fetch(origin + '/api/rooms' + path, {
            method,
            headers: { Accept: 'application/json', ...auth },
            signal: AbortSignal.timeout(10000),
        });
    }

    async function createAdmission(origin, path) {
        const response = await admissionRequest(origin, path);
        assert.equal(response.status, 200);
        const body = await response.json();
        const cookie = response.headers.get('set-cookie');
        assert.ok(cookie);
        return {
            body,
            headers: { 'X-Party-Admission': body.room.channel, Cookie: cookie.split(';')[0] },
        };
    }

    function assertThrottled(response) {
        assert.equal(response.status, 429);
        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
        assert.ok(response.headers.get('retry-after'));
    }

    const [first, second] = await Promise.all([createAdmission(base, ''), createAdmission(peer, '')]);
    const firstPath = '/' + first.body.code;
    const secondPath = '/' + second.body.code;
    const full = await admissionRequest(peer, '');
    assert.equal(full.status, 503);
    assert.match(full.headers.get('cache-control') ?? '', /no-store/);
    assert.equal((await admissionRequest(base, secondPath, 'DELETE', second.headers)).status, 200);
    const third = await createAdmission(peer, '');
    const thirdPath = '/' + third.body.code;
    assertThrottled(await admissionRequest(base, ''));
    const player = await createAdmission(peer, firstPath + '/members');
    assert.equal((await admissionRequest(base, '/invalid/members')).status, 404);
    assertThrottled(await admissionRequest(peer, thirdPath + '/members'));
    const approval = await admissionRequest(
        base,
        firstPath + '/members/' + player.body.room.own_id + '/approval',
        'POST',
        first.headers,
    );
    assert.equal(approval.status, 200);
    const playerView = await admissionRequest(peer, firstPath, 'GET', player.headers);
    assert.equal(playerView.status, 200);
    assert.equal((await playerView.json()).role, 'player');
    assert.equal((await admissionRequest(peer, firstPath, 'DELETE', first.headers)).status, 200);
    assert.equal((await admissionRequest(base, thirdPath, 'DELETE', third.headers)).status, 200);
    phases.globalAdmissionBudgets = { create: 4, join: 2, processes: 2, existingRoomUnaffected: true };
    phases.activeRoomCapacity = { maximum: 2, sharedAcrossProcesses: true, reclaimedOnClose: true };
    console.log('Cross-server global admission budgets passed');

    await writeFile(join(output, 'room-recovery.json'), JSON.stringify(phases, null, 2) + '\n');
    console.log('Actual process-crash and reconnect smoke: ' + JSON.stringify(phases));
} catch (error) {
    if (page)
        await page.screenshot({ path: join(output, 'recovery-host-failure.png'), fullPage: true }).catch(() => {});
    if (guest)
        await guest.screenshot({ path: join(output, 'recovery-guest-failure.png'), fullPage: true }).catch(() => {});
    throw error;
} finally {
    if (browser) await browser.close();
    await Promise.all([...children].map(crash));
    for (const socket of redisSockets) socket.destroy();
    if (redisProxy.listening) await new Promise((resolve) => redisProxy.close(resolve));
}
