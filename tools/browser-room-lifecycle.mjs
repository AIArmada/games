import assert from 'node:assert/strict';
import { installLifecycleProbe, lifecycleSnapshot } from './lifecycle-probe.mjs';

async function installRealtimeProbe(context) {
    await context.addInitScript(() => {
        const probe = { constructions: 0, held: true, queue: [] };
        window.__realtimeProbe = probe;
        const NativeWebSocket = window.WebSocket;
        class ProbedWebSocket extends NativeWebSocket {
            constructor(url, protocols) {
                super(url, protocols);
                if (!String(url).includes('/rounds/')) return;
                probe.constructions++;
                let deliver = null;
                Object.defineProperty(this, 'onmessage', {
                    configurable: true,
                    enumerable: true,
                    get: () => deliver,
                    set: (handler) => {
                        deliver =
                            handler === null
                                ? null
                                : (event) => {
                                      if (probe.held) probe.queue.push(() => handler(event));
                                      else handler(event);
                                  };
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
    const hostContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const guestContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
        await installRealtimeProbe(guestContext);
        const host = await hostContext.newPage();
        const guest = await guestContext.newPage();
        const errors = [];
        host.on('pageerror', (error) => errors.push(error.message));
        guest.on('pageerror', (error) => errors.push(error.message));
        await host.goto(base + '/party');
        await host.getByRole('button', { name: 'Create a room' }).click();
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
        await host.getByRole('button', { name: 'Close room' }).click();
        await host.getByRole('button', { name: 'Create a room' }).waitFor();
        assert.deepEqual(errors, []);
        console.log('Browser offline visibility socket lifecycle passed');
    } finally {
        await guestContext.close().catch(() => {});
        await hostContext.close().catch(() => {});
    }

    const staleContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
    try {
        await installLifecycleProbe(staleContext);
        const page = await staleContext.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const createUrl = base + '/api/rooms';
        let firstPending = true;
        let firstAdmission = null;
        let releaseFirst;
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
        await page.route(createUrl, async (route) => {
            if (route.request().method() !== 'POST' || !firstPending) {
                await route.continue();
                return;
            }
            firstPending = false;
            try {
                const upstream = await route.fetch();
                try {
                    const parsed = JSON.parse((await upstream.body()).toString());
                    firstAdmission = { code: parsed.code, channel: parsed.room?.channel };
                } catch {
                    firstAdmission = null;
                }
                markFirstReady();
                await firstHold;
                await route.fulfill({ response: upstream });
            } catch {
                markFirstReady();
            } finally {
                markFirstSettled();
            }
        });
        try {
            await page.goto(base + '/party');
            const documentBefore = await lifecycleSnapshot(page);
            await page.getByRole('button', { name: 'Create a room' }).click();
            await firstReady;
            assert.ok(firstAdmission?.channel, 'Held admission response must come from the real server');
            await page.locator('a[href="/"]').first().click();
            await page.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
            await page.getByRole('link', { name: 'Private party', exact: true }).click();
            await page.getByRole('button', { name: 'Create a room' }).waitFor();
            assert.equal(
                (await lifecycleSnapshot(page)).documentId,
                documentBefore.documentId,
                'Away and back navigation must stay in the same document',
            );
            const secondCreation = page.waitForResponse(
                (response) => response.url() === createUrl && response.request().method() === 'POST',
            );
            await page.getByRole('button', { name: 'Create a room' }).click();
            const secondResponse = await secondCreation;
            assert.ok(secondResponse.ok(), 'Second room creation failed');
            const secondAdmission = await secondResponse.json();
            await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
            assert.equal(await page.getByTestId('party-code').textContent(), secondAdmission.code);
            assert.deepEqual(await storedCredentials(page), {
                code: secondAdmission.code,
                channel: secondAdmission.room.channel,
            });
            releaseFirst();
            await firstSettled;
            const staleWrite = await page
                .waitForFunction(
                    (channel) => {
                        try {
                            return JSON.parse(sessionStorage.getItem('party.credentials'))?.channel === channel;
                        } catch {
                            return false;
                        }
                    },
                    firstAdmission.channel,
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
        } finally {
            releaseFirst();
            await page.unroute(createUrl).catch(() => {});
            const candidates = [];
            if (firstAdmission) candidates.push(firstAdmission);
            const current = await storedCredentials(page).catch(() => null);
            if (current && !candidates.some((candidate) => candidate.channel === current.channel)) {
                candidates.push({ code: current.code, channel: current.channel });
            }
            const cookies = await staleContext.cookies(createUrl).catch(() => []);
            for (const candidate of candidates) {
                const cookie = cookies.find((entry) => entry.name.endsWith(candidate.channel));
                if (!cookie) continue;
                await page.request
                    .delete(createUrl + '/' + candidate.code, {
                        headers: {
                            'X-Party-Admission': candidate.channel,
                            Cookie: cookie.name + '=' + cookie.value,
                            Accept: 'application/json',
                        },
                        timeout: 10000,
                    })
                    .catch(() => {});
            }
        }
    } finally {
        await staleContext.close().catch(() => {});
    }
}
