import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function verifyStart({ page, guests, hostRound, guestRounds }) {
    assert.ok(guests.length >= 2);
    assert.equal(hostRound.data.tick_ms, 50);
    assert.ok(hostRound.scores.every((score) => score.score === 0 && score.sequence === 0));
    assert.ok(guestRounds.every((round) => round.data.players.length === guests.length));
    await page.getByRole('heading', { name: 'Pulse Dash', exact: true }).waitFor();
}

export default async function verify({ page, guests, display, output }) {
    const player = guests[0];
    await player.getByTestId('pulse-steer-0').waitFor();
    assert.equal(await page.getByTestId('pulse-steer-0').count(), 0);
    assert.equal(await display.getByTestId('pulse-steer-0').count(), 0);
    const active = player.locator('[data-testid^="pulse-lane-"][data-active="true"]');
    const lane = Number((await active.getAttribute('data-testid')).split('-').at(-1));
    const control = player.getByTestId('pulse-steer-' + lane);
    const admissions = await page.evaluate(() => JSON.parse(sessionStorage.getItem('party.credentials')));
    const snapshotUrl = new URL('/api/rooms/' + admissions.code, page.url()).href;
    const observers = [page, display];
    const sampleFrames = (observer) =>
        observer.evaluate(
            () =>
                new Promise((resolve) => {
                    const samples = [];
                    const start = performance.now();
                    let last = -1;
                    setTimeout(() => resolve(samples), 2000);
                    function sample() {
                        const tick = Number(
                            document
                                .querySelector('[data-testid="pulse-authoritative-frame"]')
                                ?.getAttribute('data-tick'),
                        );
                        if (Number.isInteger(tick) && tick !== last) {
                            samples.push({ tick, at: performance.now() });
                            last = tick;
                        }
                        if (performance.now() - start >= 1500) resolve(samples);
                        else requestAnimationFrame(sample);
                    }
                    requestAnimationFrame(sample);
                }),
        );
    await control.focus();
    const started = performance.now();
    await player.keyboard.down('Space');
    let visibleMs;
    let observations;
    try {
        const frames = Promise.all(observers.map(sampleFrames));
        await Promise.all(
            [player, ...observers].map((participant) =>
                participant.waitForFunction(
                    () => Number(document.querySelector('[data-testid="pulse-score-1"]')?.textContent) > 0,
                ),
            ),
        );
        visibleMs = Math.round(performance.now() - started);
        observations = await frames;
    } finally {
        await player.keyboard.up('Space');
    }
    for (const samples of observations) {
        assert.ok(samples.length >= 15, 'Remote observers must render more than the 4 Hz fallback cadence');
        assert.ok(samples.every((sample, index) => index === 0 || sample.tick > samples[index - 1].tick));
    }
    const positionMarker = player.getByTestId('pulse-position-1');
    const currentPosition = Number(await positionMarker.getAttribute('data-position'));
    await player.getByTestId('pulse-steer-' + (currentPosition >= 100 ? 0 : 2)).focus();
    await player.keyboard.down('Space');
    let framePositions;
    try {
        framePositions = await player.evaluate(
            () =>
                new Promise((resolve) => {
                    const positions = [];
                    const started = performance.now();
                    setTimeout(() => resolve(positions), 1200);
                    function sample() {
                        const marker = document.querySelector('[data-testid="pulse-position-1"]');
                        positions.push(Number(marker?.getAttribute('data-position')));
                        if (performance.now() - started >= 600) resolve(positions);
                        else requestAnimationFrame(sample);
                    }
                    requestAnimationFrame(sample);
                }),
        );
    } finally {
        await player.keyboard.up('Space');
    }
    assert.ok(framePositions.every((position) => Number.isFinite(position) && position >= 0 && position <= 200));
    assert.ok(new Set(framePositions).size >= 3, 'Steering renders multiple intermediate positions');
    assert.ok(
        framePositions.some((position) => !Number.isInteger(position)),
        'Movement projects fractional tick positions',
    );
    await player.evaluate(() => {
        const sent = [];
        window.__pulseInputs = sent;
        const nativeSend = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'send').value;
        WebSocket.prototype.send = function (data) {
            try {
                const message = JSON.parse(data);
                if (message.t === 'input') sent.push(message);
            } catch {
                // Non-input transport frames are not part of the assertion.
            }
            return nativeSend.call(this, data);
        };
    });
    const pointer = player.getByTestId('pulse-steer-0');
    await pointer.hover();
    await player.mouse.down();
    await player.mouse.up();
    const steering = await player.evaluate(() => window.__pulseInputs.at(-2));
    const stopped = await player.evaluate(() => window.__pulseInputs.at(-1));
    assert.deepEqual(
        [steering.value, stopped.value],
        [0, 3],
        'Primary pointer steering and release are real WebSocket input frames',
    );
    const throttled = guests[1];
    await throttled.evaluate(() => {
        const sent = [];
        window.__throttledInputs = sent;
        window.__throttledInject = false;
        const nativeSend = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'send').value;
        WebSocket.prototype.send = function (data) {
            let message;
            try {
                message = JSON.parse(data);
            } catch {
                return nativeSend.call(this, data);
            }
            if (message.t !== 'input') return nativeSend.call(this, data);
            if (window.__throttledInject) {
                window.__throttledInject = false;
                const injected = { ...message, value: 99 };
                sent.push({ ...injected, injected: true });
                return nativeSend.call(this, JSON.stringify(injected));
            }
            sent.push({ ...message, injected: false });
            return nativeSend.call(this, data);
        };
    });
    let throttledInputs = 0;
    try {
        await throttled.getByTestId('pulse-steer-0').click({ button: 'right' });
        await delay(150);
        assert.equal(
            await throttled.evaluate(() => window.__throttledInputs.length),
            0,
            'Secondary pointer buttons must not steer',
        );
        await throttled.evaluate(() => {
            window.__throttledInject = true;
        });
        await throttled.getByTestId('pulse-steer-0').focus();
        await throttled.keyboard.down('Space');
        await throttled.waitForFunction(
            () => {
                const injected = (window.__throttledInputs ?? []).filter((message) => message.injected);
                const steer = document.querySelector('[data-testid="pulse-steer-0"]');
                return injected.length === 1 && steer?.getAttribute('aria-pressed') === 'false';
            },
            null,
            { timeout: 10000, polling: 100 },
        );
        await delay(1200);
        const inputs = await throttled.evaluate(() => window.__throttledInputs);
        throttledInputs = inputs.length;
        assert.equal(
            inputs.filter((message) => message.injected).length,
            1,
            'Exactly one rejected command reaches the server',
        );
        assert.equal(inputs.length, 1, 'A rejected held command must not be retried or regenerated after cooldown');
        assert.equal(
            await throttled.getByTestId('pulse-score-2').textContent(),
            '0',
            'Rejected steering must not score',
        );
    } finally {
        await throttled.keyboard.up('Space').catch(() => {});
    }
    await page.getByText('Pulse results', { exact: true }).waitFor({ timeout: 20000 });
    await delay(750);
    const response = await page.request.get(snapshotUrl, {
        headers: { 'X-Party-Admission': admissions.channel, Accept: 'application/json' },
    });
    assert.ok(response.ok());
    const snapshot = await response.json();
    assert.ok(snapshot.server_now_ms >= snapshot.round.ends_at);
    const confirmed = snapshot.round.scores.find((score) => score.number === 1).score;
    assert.ok(confirmed > 0);
    for (const participant of [page, ...guests, display]) {
        await participant.getByText('Pulse results', { exact: true }).waitFor();
        await participant
            .getByTestId('pulse-score-1')
            .filter({ hasText: new RegExp('^' + confirmed + '$') })
            .waitFor();
        assert.equal(await participant.getByTestId('pulse-score-2').textContent(), '0');
    }
    const metrics = {
        firstConfirmedScoreVisibleOnAllMs: visibleMs,
        remoteAuthoritativeFrames: observations.map((samples, index) => ({
            role: index === 0 ? 'host' : 'display',
            count: samples.length,
            intervalsMs: samples.slice(1).map((sample, i) => Math.round(sample.at - samples[i].at)),
        })),
        finalAuthoritativeScore: confirmed,
        sampledRenderFrames: framePositions.length,
        distinctRenderedPositions: new Set(framePositions).size,
        heldInputAttemptsAfterThrottle: throttledInputs,
    };
    await writeFile(join(output, 'pulse-dash-delivery.json'), JSON.stringify(metrics, null, 2) + '\n');
    console.log('Pulse Dash delivery: ' + JSON.stringify(metrics));
    await page.screenshot({ path: output + '/pulse-dash.png' });
}
