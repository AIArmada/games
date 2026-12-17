import assert from 'node:assert/strict';
import { installLifecycleProbe, lifecycleSnapshot } from './lifecycle-probe.mjs';

async function installRealtimeProbe(context) {
    await context.addInitScript(() => {
        const probe = { constructions: 0, held: true, queue: [], welcomesHeld: 0, nativeSetter: false };
        window.__realtimeProbe = probe;
        const NativeWebSocket = window.WebSocket;
        const messageDescriptor = Object.getOwnPropertyDescriptor(NativeWebSocket.prototype, 'onmessage');
        const nativeSetter = messageDescriptor?.set ?? null;
        probe.nativeSetter = Boolean(nativeSetter);
        class ProbedWebSocket extends NativeWebSocket {
            constructor(url, protocols) {
                super(url, protocols);
                if (!String(url).includes('/rounds/')) return;
                probe.constructions++;
                let original = null;
                let registered = false;
                const deliver = (event) => {
                    if (original) original.call(this, event);
                };
                const wrapper = (event) => {
                    let welcome = false;
                    try {
                        welcome = JSON.parse(event.data)?.t === 'welcome';
                    } catch {
                        welcome = false;
                    }
                    if (welcome) probe.welcomesHeld++;
                    if (probe.held) probe.queue.push(() => deliver(event));
                    else deliver(event);
                };
                Object.defineProperty(this, 'onmessage', {
                    configurable: true,
                    enumerable: true,
                    get: () => original,
                    set: (handler) => {
                        original = handler ?? null;
                        if (nativeSetter) nativeSetter.call(this, original ? wrapper : null);
                        else if (original && !registered) {
                            this.addEventListener('message', wrapper);
                            registered = true;
                        }
                    },
                });
            }
        }
        window.WebSocket = ProbedWebSocket;
        probe.release = () => {
            probe.held = false;
            const queued = probe.queue.splice(0, probe.queue.length);
            for (const deliver of queued) deliver();
        };
        probe.setOnline = (value) => {
            Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
        };
        probe.setHidden = (value) => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => (value ? 'hidden' : 'visible'),
            });
            document.dispatchEvent(new Event('visibilitychange'));
        };
    });
}

async function installAdmissionFetchProbe(context) {
    await context.addInitScript(() => {
        const records = [];
        window.__admissionFetchProbe = { records };
        const nativeFetch = window.fetch;
        window.fetch = function (...args) {
            const [input, init] = args;
            const url = typeof input === 'string' ? input : input?.url;
            const method = init?.method ?? (typeof input === 'string' ? undefined : input?.method) ?? 'GET';
            let pathname = null;
            try {
                pathname = new URL(String(url), window.location.origin).pathname;
            } catch {
                pathname = null;
            }
            if (pathname !== '/api/rooms' || String(method).toUpperCase() !== 'POST') {
                return nativeFetch.apply(this, args);
            }
            const record = { reasonName: null, rejectionName: null };
            records.push(record);
            const signal = init?.signal ?? (typeof input === 'string' ? undefined : input?.signal);
            if (signal) {
                if (signal.aborted) record.reasonName = signal.reason?.name ?? null;
                else
                    signal.addEventListener(
                        'abort',
                        () => {
                            record.reasonName = signal.reason?.name ?? null;
                        },
                        { once: true },
                    );
            }
            return nativeFetch.apply(this, args).then(
                (value) => value,
                (error) => {
                    record.rejectionName = error?.name ?? null;
                    throw error;
                },
            );
        };
    });
}

function parseAdmissionCookie(headers, channel, secure) {
    const name = (secure ? '__Host-party-' : 'party-') + channel;
    const header = headers.find(
        (entry) => entry.name.toLowerCase() === 'set-cookie' && entry.value.startsWith(name + '='),
    );
    if (!header) return null;
    let value = header.value.split(';')[0].slice(name.length + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    return { name, value };
}

async function cleanupTrackedRooms(browser, base, rooms) {
    const failures = [];
    for (const room of rooms) {
        const label = 'room ' + room.code;
        if (!room.channel || !room.cookieValue) {
            failures.push(label + ': admission cookie was not captured from its creation response');
            continue;
        }
        let context = null;
        try {
            context = await browser.newContext();
            const headers = {
                'X-Party-Admission': room.channel,
                Accept: 'application/json',
                Cookie: room.cookieName + '=' + room.cookieValue,
                Origin: base,
            };
            const path = base + '/api/rooms/' + room.code;
            const before = await context.request.get(path, { headers, timeout: 10000 });
            if (room.closed) {
                if (before.status() === 404) continue;
                if (before.status() === 200) {
                    failures.push(label + ': UI-proven closed room is still readable');
                    const removed = await context.request.delete(path, { headers, timeout: 10000 });
                    if (removed.status() !== 200) failures.push(label + ': delete returned ' + removed.status());
                    const after = await context.request.get(path, { headers, timeout: 10000 });
                    if (after.status() !== 404)
                        failures.push(label + ': read after delete returned ' + after.status());
                    continue;
                }
                failures.push(label + ': authenticated read returned ' + before.status());
                continue;
            }
            if (before.status() !== 200) {
                failures.push(label + ': authenticated read returned ' + before.status());
            } else {
                const snapshot = await before.json().catch(() => null);
                if (!snapshot || snapshot.code !== room.code || snapshot.channel !== room.channel)
                    failures.push(label + ': authenticated read returned a different room');
            }
            const removed = await context.request.delete(path, { headers, timeout: 10000 });
            if (removed.status() !== 200) failures.push(label + ': delete returned ' + removed.status());
            const after = await context.request.get(path, { headers, timeout: 10000 });
            if (after.status() !== 404) failures.push(label + ': read after delete returned ' + after.status());
        } catch (error) {
            failures.push(label + ': cleanup request failed (' + (error?.name ?? 'Error') + ')');
        } finally {
            if (context) {
                try {
                    await context.close();
                } catch (error) {
                    failures.push(label + ': cleanup context close failed (' + (error?.name ?? 'Error') + ')');
                }
            }
        }
    }
    return failures;
}

function withTimeout(promise, timeoutMs, label) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(label + ' timed out after ' + timeoutMs + 'ms')), timeoutMs);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}

function retainFailure(primaryError, cleanupFailures) {
    if (primaryError instanceof Error && cleanupFailures.length)
        primaryError.message += ' Cleanup failures: ' + cleanupFailures.join('; ');
    return primaryError;
}

async function renderedSeconds(page) {
    return page.evaluate(() => {
        const section = [...document.querySelectorAll('section')].find((candidate) =>
            candidate.textContent?.includes('Fast Tap party'),
        );
        if (!section) return [];
        return [...section.querySelectorAll('p')]
            .map((paragraph) => paragraph.textContent.trim())
            .filter((text) => /^\d+\.\d$/.test(text))
            .map(Number);
    });
}

function tapEnabled(page) {
    return page.waitForFunction(
        () => {
            const button = [...document.querySelectorAll('button')].find(
                (candidate) => candidate.textContent.trim() === 'TAP!',
            );
            return Boolean(button && !button.disabled);
        },
        undefined,
        { timeout: 15000 },
    );
}

async function storedCredentials(page) {
    return page.evaluate(() => JSON.parse(sessionStorage.getItem('party.credentials')));
}

export async function verifyRoomLifecycle({ browser, base }) {
    const secure = new URL(base).protocol === 'https:';
    const hostContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const guestContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const trackedRooms = [];
    let primaryError = null;
    try {
        await installRealtimeProbe(guestContext);
        const host = await hostContext.newPage();
        const guest = await guestContext.newPage();
        const errors = [];
        host.on('pageerror', (error) => errors.push(error.message));
        guest.on('pageerror', (error) => errors.push(error.message));
        await host.goto(base + '/party');
        const creation = host.waitForResponse(
            (response) => response.url() === base + '/api/rooms' && response.request().method() === 'POST',
        );
        await host.getByRole('button', { name: 'Create a room' }).click();
        const created = await creation;
        assert.ok(created.ok(), 'Room creation failed');
        const admission = await created.json();
        const trackedRoom = {
            code: admission.code,
            channel: admission.room.channel,
            cookieName: null,
            cookieValue: null,
            closed: false,
        };
        trackedRooms.push(trackedRoom);
        const captured = parseAdmissionCookie(await created.headersArray(), admission.room.channel, secure);
        trackedRoom.cookieName = captured?.name ?? null;
        trackedRoom.cookieValue = captured?.value ?? null;
        await host.getByRole('heading', { name: 'Host lobby' }).waitFor();
        const invite = await host.getByLabel('Invite link').inputValue();
        await guest.goto(invite);
        await guest.getByRole('button', { name: 'Request to join' }).click();
        await guest.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
        const pair = await guest.getByTestId('pairing-code').textContent();
        await host.getByText(pair, { exact: true }).waitFor();
        await host.getByRole('button', { name: 'Approve' }).click();
        await guest.getByRole('heading', { name: 'You are in!' }).waitFor();

        await host.getByRole('button', { name: 'Start Fast Tap', exact: true }).click();
        await guest.getByText('Fast Tap party', { exact: true }).waitFor();
        await guest.waitForFunction(
            () => {
                const section = [...document.querySelectorAll('section')].find((candidate) =>
                    candidate.textContent?.includes('Fast Tap party'),
                );
                return Boolean(
                    section &&
                        [...section.querySelectorAll('p')].some((paragraph) =>
                            /^\d+\.\d$/.test(paragraph.textContent.trim()),
                        ),
                );
            },
            undefined,
            { timeout: 15000 },
        );
        const seconds = await renderedSeconds(guest);
        assert.equal(seconds.length, 1, 'Fast Tap must render exactly one countdown value');
        assert.ok(seconds[0] >= 0 && seconds[0] < 60, 'Rendered time must not be epoch-sized before welcome');
        const tap = guest.getByRole('button', { name: 'TAP!' });
        await tap.waitFor({ timeout: 15000 });
        assert.equal(await tap.isDisabled(), true, 'TAP must stay disabled until the welcome frame');
        assert.equal(
            await guest.evaluate(() => window.__realtimeProbe.nativeSetter),
            true,
            'Probe must register through the native WebSocket onmessage setter',
        );
        assert.ok(
            (await guest.evaluate(() => window.__realtimeProbe.welcomesHeld)) > 0,
            'A real welcome frame must have been received and held before release',
        );
        await guest.evaluate(() => window.__realtimeProbe.release());
        await tapEnabled(guest);
        await tap.click();
        await guest.waitForFunction(
            () => Number(document.querySelector('[data-testid="party-score-1"]')?.textContent) > 0,
            undefined,
            { timeout: 15000 },
        );
        const guestScore = await guest.getByTestId('party-score-1').textContent();
        await host.waitForFunction(
            (score) => document.querySelector('[data-testid="party-score-1"]')?.textContent === score,
            guestScore,
            { timeout: 15000 },
        );
        await guest.getByText('Round results', { exact: true }).waitFor({ timeout: 20000 });
        await host.getByText('Round results', { exact: true }).waitFor({ timeout: 20000 });
        console.log('Browser delayed realtime welcome clock passed');

        await host.getByRole('button', { name: 'Start Fast Tap', exact: true }).click();
        await tapEnabled(guest);
        const constructions = await guest.evaluate(() => window.__realtimeProbe.constructions);
        assert.ok(constructions >= 1, 'A realtime socket must have been constructed for the round');
        await guest.evaluate(() => {
            const probe = window.__realtimeProbe;
            probe.setOnline(false);
            window.dispatchEvent(new Event('offline'));
            probe.setHidden(true);
            probe.setHidden(false);
        });
        assert.equal(
            await guest.evaluate(() => window.__realtimeProbe.constructions),
            constructions,
            'Visibility return while offline must not construct a socket',
        );
        await guest.evaluate(() => {
            window.__realtimeProbe.setOnline(true);
            window.dispatchEvent(new Event('online'));
        });
        await tapEnabled(guest);
        assert.ok(
            (await guest.evaluate(() => window.__realtimeProbe.constructions)) > constructions,
            'Online return while visible must construct a replacement socket',
        );
        const scoreBefore = Number(await guest.getByTestId('party-score-1').textContent());
        await tap.click();
        await guest.waitForFunction(
            (before) => Number(document.querySelector('[data-testid="party-score-1"]')?.textContent) > before,
            scoreBefore,
            { timeout: 15000 },
        );
        await guest.getByRole('button', { name: 'Leave room' }).click();
        await guest.getByRole('button', { name: 'Create a room' }).waitFor();
        const roomClose = host.waitForResponse(
            (response) =>
                response.url() === base + '/api/rooms/' + trackedRoom.code &&
                response.request().method() === 'DELETE',
        );
        await host.getByRole('button', { name: 'Close room' }).click();
        const closeResponse = await roomClose;
        assert.equal(closeResponse.status(), 200, 'UI room close must return 200 before the room counts as closed');
        trackedRoom.closed = true;
        await host.getByRole('button', { name: 'Create a room' }).waitFor();
        assert.deepEqual(errors, []);
        console.log('Browser offline visibility socket lifecycle passed');
    } catch (error) {
        primaryError = error;
    } finally {
        await guestContext.close().catch(() => {});
        await hostContext.close().catch(() => {});
    }
    const cleanupFailures = await cleanupTrackedRooms(browser, base, trackedRooms);
    if (primaryError) throw retainFailure(primaryError, cleanupFailures);
    assert.deepEqual(cleanupFailures, [], 'Tracked room cleanup must succeed');

    const staleContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
    const staleTrackedRooms = [];
    let upstreamContext = null;
    let page = null;
    let primaryStaleError = null;
    let settleError = null;
    let firstPending = true;
    let handlerStarted = false;
    let handlerSettled = false;
    let firstRoom = null;
    let firstUpstreamError = null;
    let firstFulfillResult = 'not-run';
    let releaseFirst = () => {};
    const firstHold = new Promise((resolve) => {
        releaseFirst = resolve;
    });
    let markFirstReady;
    const firstReady = new Promise((resolve) => {
        markFirstReady = resolve;
    });
    let markFirstSettled;
    const firstSettled = new Promise((resolve) => {
        markFirstSettled = resolve;
    });
    firstSettled.then(() => {
        handlerSettled = true;
    });
    const createUrl = base + '/api/rooms';
    try {
        await installLifecycleProbe(staleContext);
        await installAdmissionFetchProbe(staleContext);
        page = await staleContext.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        upstreamContext = await browser.newContext();
        await page.route(createUrl, async (route) => {
            if (route.request().method() !== 'POST' || !firstPending) {
                await route.continue();
                return;
            }
            firstPending = false;
            handlerStarted = true;
            try {
                const upstream = await upstreamContext.request.fetch(route.request(), { timeout: 10000 });
                try {
                    const parsed = JSON.parse((await upstream.body()).toString());
                    firstRoom = {
                        code: parsed.code,
                        channel: parsed.room?.channel ?? null,
                        cookieName: null,
                        cookieValue: null,
                        closed: false,
                    };
                    staleTrackedRooms.push(firstRoom);
                    const captured = parseAdmissionCookie(
                        await upstream.headersArray(),
                        firstRoom.channel,
                        secure,
                    );
                    firstRoom.cookieName = captured?.name ?? null;
                    firstRoom.cookieValue = captured?.value ?? null;
                } catch {
                    firstRoom = null;
                }
                markFirstReady();
                await firstHold;
                try {
                    await route.fulfill({ response: upstream });
                    firstFulfillResult = 'fulfilled';
                } catch (error) {
                    firstFulfillResult = 'rejected: ' + (error?.message ?? String(error));
                }
            } catch (error) {
                firstUpstreamError = error;
                firstFulfillResult = 'upstream-failed';
                markFirstReady();
            } finally {
                markFirstSettled();
            }
        });
        await page.goto(base + '/party');
        const documentBefore = await lifecycleSnapshot(page);
        await page.getByRole('button', { name: 'Create a room' }).click();
        await withTimeout(firstReady, 15000, 'Held admission readiness');
        if (firstUpstreamError) throw firstUpstreamError;
        assert.ok(
            firstRoom?.channel && firstRoom.cookieValue,
            'Held admission response must come from the real server with its admission cookie',
        );
        await page.waitForFunction(() => window.__admissionFetchProbe?.records?.[0] !== undefined, undefined, {
            timeout: 15000,
        });
        await page.locator('a[href="/"]').first().click();
        await page.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
        await page.getByRole('link', { name: 'Private party', exact: true }).click();
        await page.getByRole('button', { name: 'Create a room' }).waitFor();
        assert.equal(
            (await lifecycleSnapshot(page)).documentId,
            documentBefore.documentId,
            'Away and back navigation must stay in the same document',
        );
        await page.waitForFunction(
            () => {
                const record = window.__admissionFetchProbe?.records?.[0];
                return Boolean(record && record.reasonName === 'AbortError' && record.rejectionName === 'AbortError');
            },
            undefined,
            { timeout: 5000 },
        );
        const jarBeforeRelease = await staleContext.cookies(createUrl);
        assert.equal(
            jarBeforeRelease.some((cookie) => cookie.name === firstRoom.cookieName),
            false,
            'Held admission cookie must not be installed before browser delivery',
        );
        const secondCreation = page.waitForResponse(
            (response) => response.url() === createUrl && response.request().method() === 'POST',
        );
        await page.getByRole('button', { name: 'Create a room' }).click();
        const secondResponse = await secondCreation;
        assert.ok(secondResponse.ok(), 'Second room creation failed');
        const secondAdmission = await secondResponse.json();
        const secondRoom = {
            code: secondAdmission.code,
            channel: secondAdmission.room.channel,
            cookieName: null,
            cookieValue: null,
            closed: false,
        };
        staleTrackedRooms.push(secondRoom);
        const secondCaptured = parseAdmissionCookie(
            await secondResponse.headersArray(),
            secondRoom.channel,
            secure,
        );
        secondRoom.cookieName = secondCaptured?.name ?? null;
        secondRoom.cookieValue = secondCaptured?.value ?? null;
        assert.ok(secondRoom.cookieValue, 'Second admission response must carry its admission cookie');
        await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
        assert.equal(await page.getByTestId('party-code').textContent(), secondAdmission.code);
        assert.deepEqual(await storedCredentials(page), {
            code: secondAdmission.code,
            channel: secondAdmission.room.channel,
        });
        const jarBeforeReleaseSecond = await staleContext.cookies(createUrl);
        assert.ok(
            jarBeforeReleaseSecond.some((cookie) => cookie.name === secondRoom.cookieName),
            'Second admission cookie must be installed by browser delivery',
        );
        assert.equal(
            jarBeforeReleaseSecond.some((cookie) => cookie.name === firstRoom.cookieName),
            false,
            'Held admission cookie must stay undelivered while held',
        );
        releaseFirst();
        await withTimeout(firstSettled, 15000, 'Held admission settlement');
        const jarAfterSettle = await staleContext.cookies(createUrl);
        assert.ok(
            jarAfterSettle.some((cookie) => cookie.name === secondRoom.cookieName),
            'Second admission cookie must remain installed after the held release settles',
        );
        assert.equal(
            jarAfterSettle.some((cookie) => cookie.name === firstRoom.cookieName),
            false,
            'Held admission cookie must not be installed by the held release',
        );
        assert.ok(
            firstFulfillResult === 'fulfilled' ||
                /(Target page, context or browser has been closed|Route is already handled|Request context destroyed|Invalid InterceptionId)/.test(
                    firstFulfillResult,
                ),
            'Held route fulfilment after proven abort must succeed inertly or fail with the recorded cancellation error, got: ' +
                firstFulfillResult,
        );
        const staleWrite = await page
            .waitForFunction(
                (channel) => {
                    try {
                        return JSON.parse(sessionStorage.getItem('party.credentials'))?.channel === channel;
                    } catch {
                        return false;
                    }
                },
                firstRoom.channel,
                { timeout: 2000, polling: 100 },
            )
            .then(() => true)
            .catch(() => false);
        assert.equal(staleWrite, false, 'Released first admission must not overwrite newer storage');
        assert.equal(await page.getByTestId('party-code').textContent(), secondAdmission.code);
        assert.deepEqual(await storedCredentials(page), {
            code: secondAdmission.code,
            channel: secondAdmission.room.channel,
        });
        await page.reload();
        await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
        assert.equal(await page.getByTestId('party-code').textContent(), secondAdmission.code);
        assert.deepEqual(errors, []);
        console.log('Browser stale admission lifecycle passed');
    } catch (error) {
        primaryStaleError = error;
    } finally {
        releaseFirst();
        if (handlerStarted && !handlerSettled) {
            try {
                await withTimeout(firstSettled, 15000, 'Held admission settlement');
            } catch (error) {
                settleError = error;
            }
        }
        if (page) await page.unroute(createUrl).catch(() => {});
        if (upstreamContext) await upstreamContext.close().catch(() => {});
        await staleContext.close().catch(() => {});
    }
    const staleCleanupFailures = await cleanupTrackedRooms(browser, base, staleTrackedRooms);
    if (primaryStaleError)
        throw retainFailure(primaryStaleError, [
            ...(settleError ? [settleError.message] : []),
            ...staleCleanupFailures,
        ]);
    if (settleError) throw retainFailure(settleError, staleCleanupFailures);
    assert.deepEqual(staleCleanupFailures, [], 'Tracked stale-phase room cleanup must succeed');
}
