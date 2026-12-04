import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const base = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:8000';
const output = process.env.BROWSER_ARTIFACTS ?? 'browser-artifacts';
const quizBank = JSON.parse(
    await readFile(new URL('../games/brain-battle/party-questions.json', import.meta.url), 'utf8'),
);
await mkdir(output, { recursive: true });

const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const errors = [];
let hostRoomReads = 0;
let hostInvalidations = 0;
page.on('request', (request) => {
    if (request.method() === 'GET' && /\/api\/rooms\/[A-Z]{4}$/.test(request.url())) hostRoomReads++;
});
page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
        if (String(payload).includes('RoomChanged')) hostInvalidations++;
    });
});
page.on('pageerror', (error) => errors.push(error.message));

try {
    await page.goto(base);
    await page.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
    await page.getByRole('heading', { name: 'Fast Tap' }).waitFor();
    await page.getByRole('heading', { name: 'Memory Match' }).waitFor();
    await page.getByRole('heading', { name: 'Brain Battle' }).waitFor();
    await page.getByRole('heading', { name: 'Treasure Island' }).waitFor();
    await page.screenshot({ path: output + '/catalog.png', fullPage: true });

    await page.getByRole('link', { name: /Fast Tap/ }).click();
    await page.getByRole('button', { name: 'Start challenge' }).click();
    const tap = page.getByRole('button', { name: 'TAP!' });
    await tap.click();
    await page.keyboard.press('Space');
    await page.getByRole('heading', { name: 'Time is up!' }).waitFor({ timeout: 15000 });
    assert.ok(Number(await page.evaluate(() => localStorage.getItem('games.fast-tap.best'))) > 0);
    await page.screenshot({ path: output + '/fast-tap-results.png', fullPage: true });
    await page.getByRole('button', { name: 'Play again' }).click();
    await tap.waitFor();
    await page.getByRole('link', { name: /All games/ }).click();

    await page.getByRole('link', { name: /Memory Match/ }).click();
    const cards = page.getByRole('button', { name: /^Card \d+:/ });
    await cards.first().waitFor();
    assert.equal(await cards.count(), 12);
    const known = new Map();
    let pairs = 0;
    for (let turn = 0; turn < 100 && pairs < 6; turn++) {
        const available = [];
        for (let index = 0; index < 12; index++) {
            if (await cards.nth(index).isEnabled()) available.push(index);
        }
        assert.ok(available.length >= 2);
        let first = available.find((index) => !known.has(index));
        first ??= available[0];
        await cards.nth(first).click();
        const firstSymbol = await cards.nth(first).textContent();
        known.set(first, firstSymbol);
        let second = available.find((index) => index !== first && known.get(index) === firstSymbol);
        second ??= available.find((index) => index !== first && !known.has(index));
        second ??= available.find((index) => index !== first);
        assert.notEqual(second, undefined);
        await cards.nth(second).click();
        const secondSymbol = await cards.nth(second).textContent();
        known.set(second, secondSymbol);
        if (firstSymbol === secondSymbol) {
            pairs++;
        } else {
            await cards.nth(first).waitFor();
            await page.waitForFunction((index) => {
                const buttons = document.querySelectorAll('button[aria-label^="Card "]');
                return !buttons[index]?.disabled;
            }, first);
        }
    }
    await page.getByText('All pairs found!').waitFor();
    await page.screenshot({ path: output + '/memory-results.png', fullPage: true });
    await page.getByRole('button', { name: 'New game' }).click();
    assert.equal(await page.getByTestId('memory-attempts').textContent(), '0');

    await page.getByRole('combobox', { name: 'Language' }).selectOption('ms');
    await page.getByRole('heading', { name: 'Padanan Memori' }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ms');
    await page.reload();
    await page.getByRole('heading', { name: 'Padanan Memori' }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Permainan baharu' }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: output + '/memory-mobile-ms.png', fullPage: true });
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
    await page.getByRole('link', { name: /Playroom/ }).click();
    await page.getByRole('link', { name: /Brain Battle/ }).click();
    await page.getByTestId('quiz-option-0').waitFor();
    for (let index = 0; index < 10; index++) {
        await page.getByTestId('quiz-option-0').click();
        const next = page.getByRole('button', { name: index === 9 ? 'See results' : 'Next question' });
        await next.click();
    }
    await page.getByText('Quiz complete!', { exact: true }).waitFor();
    await page.screenshot({ path: output + '/brain-battle-results.png', fullPage: true });
    await page.getByRole('button', { name: 'Play again' }).click();
    assert.equal(await page.getByTestId('quiz-score').textContent(), '0');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ms');
    await page.getByRole('heading', { name: 'Cabaran Minda' }).waitFor();
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
    await page.getByRole('link', { name: /Playroom/ }).click();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('link', { name: /Treasure Island/ }).click();
    await page.getByRole('button', { name: 'Explore island' }).click();
    const island = page.getByTestId('island-canvas');
    await page.screenshot({ path: output + '/treasure-island.png', fullPage: true });
    const targets = [
        [-6, -6],
        [0, -7],
        [6, -6],
        [6, 6],
        [0, 7],
        [-6, 6],
    ];
    for (const [index, [targetX, targetZ]] of targets.entries()) {
        for (let attempt = 0; attempt < 150; attempt++) {
            if (Number((await page.getByTestId('island-treasures').textContent()).split('/')[0]) > index) break;
            const { x, z } = await island.evaluate((canvas) => ({
                x: Number(canvas.dataset.x),
                z: Number(canvas.dataset.z),
            }));
            const keys = [];
            if (Math.abs(targetX - x) > 0.35) keys.push(targetX < x ? 'ArrowLeft' : 'ArrowRight');
            if (Math.abs(targetZ - z) > 0.35) keys.push(targetZ < z ? 'ArrowUp' : 'ArrowDown');
            for (const key of keys) await page.keyboard.down(key);
            await page.waitForTimeout(100);
            for (const key of keys) await page.keyboard.up(key);
        }
        assert.equal(await page.getByTestId('island-treasures').textContent(), index + 1 + '/6');
    }
    await page.getByText('All treasures found!', { exact: true }).waitFor();
    await page.screenshot({ path: output + '/treasure-island-results.png', fullPage: true });
    await page.getByRole('button', { name: 'Explore again' }).click();
    assert.equal(await page.getByTestId('island-treasures').textContent(), '0/6');
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.getByText('Expedition paused').waitFor();
    const pausedTime = await page.getByTestId('island-time').textContent();
    await page.waitForTimeout(1200);
    assert.equal(await page.getByTestId('island-time').textContent(), pausedTime);

    const islandMobile = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
    });
    const touchPage = await islandMobile.newPage();
    touchPage.on('pageerror', (error) => errors.push(error.message));
    await touchPage.goto(base + '/play/treasure-island');
    await touchPage.getByRole('button', { name: 'Explore island' }).click();
    const right = touchPage.getByRole('button', { name: 'Move right' });
    await right.scrollIntoViewIfNeeded();
    const bounds = await right.boundingBox();
    assert.ok(bounds);
    const device = await islandMobile.newCDPSession(touchPage);
    await device.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }],
    });
    await touchPage.waitForFunction(
        () => Number(document.querySelector('[data-testid="island-canvas"]')?.dataset.x) > 0.5,
    );
    await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.ok(await touchPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await touchPage.screenshot({ path: output + '/treasure-island-mobile.png', fullPage: true });
    await touchPage.getByRole('link', { name: /All games/ }).click();
    await islandMobile.close();
    await page.getByRole('link', { name: 'Private party' }).click();
    await page.getByRole('button', { name: 'Create a room' }).click();
    await page.getByRole('heading', { name: 'Host lobby' }).waitFor();
    await page.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const idleReads = hostRoomReads;
    await new Promise((resolve) => setTimeout(resolve, 2600));
    assert.equal(hostRoomReads, idleReads, 'No recurring HTTP polling while connected and idle');
    const roomCode = await page.getByTestId('party-code').textContent();
    assert.match(roomCode, /^[A-Z]{4}$/);
    const invite = await page.getByLabel('Invite link').inputValue();
    assert.equal(invite, base + '/party?code=' + roomCode);
    const qr = page.getByRole('img', { name: 'Scan to request to join' });
    await qr.waitFor();
    assert.ok((await qr.locator('path').getAttribute('d')).length > 100);
    await page.screenshot({ path: output + '/party-invite-qr.png', fullPage: true });
    const guestContext = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
    });
    const guest = await guestContext.newPage();
    guest.on('pageerror', (error) => errors.push(error.message));
    await guest.goto(invite);
    await guest.getByRole('button', { name: 'Request to join' }).click();
    await guest.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    const abandonedPair = await guest.getByTestId('pairing-code').textContent();
    const abandonedToken = await guest.evaluate(() => JSON.parse(sessionStorage.getItem('party.credentials')).token);
    await page.getByText(abandonedPair, { exact: true }).waitFor();
    assert.ok(hostInvalidations > 0, 'Host received a real Reverb notification');
    await guest.getByRole('button', { name: 'Leave room' }).click();
    await guest.getByRole('button', { name: 'Create a room' }).waitFor();
    const revoked = await guest.request.get(base + '/api/rooms/' + roomCode, {
        headers: { Authorization: 'Bearer ' + abandonedToken, Accept: 'application/json' },
    });
    assert.equal(revoked.status(), 404);
    await page.getByText(abandonedPair, { exact: true }).waitFor({ state: 'hidden' });
    await guest.goto(invite);
    await guest.getByRole('button', { name: 'Request to join' }).click();
    await guest.getByRole('heading', { name: 'Waiting for host approval' }).waitFor();
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    const pairing = await guest.getByTestId('pairing-code').textContent();
    await page.getByText(pairing, { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Approve' }).click();
    await guest.getByRole('heading', { name: 'You are in!' }).waitFor();
    await page.getByText('Player 1', { exact: true }).waitFor();
    await guest.reload();
    await guest.getByRole('heading', { name: 'You are in!' }).waitFor();
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    await guest.getByRole('button', { name: 'Reconnect' }).click();
    await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
    const noToken = await guest.request.get(base + '/api/rooms/' + roomCode, {
        headers: { Accept: 'application/json' },
    });
    assert.equal(noToken.status(), 404);
    const guestToken = await guest.evaluate(() => JSON.parse(sessionStorage.getItem('party.credentials')).token);
    const unauthorized = await guest.request.delete(base + '/api/rooms/' + roomCode, {
        headers: { Authorization: 'Bearer ' + guestToken, Accept: 'application/json' },
    });
    assert.equal(unauthorized.status(), 404);
    await page.getByRole('button', { name: 'Start Fast Tap' }).click();
    await guest.getByRole('button', { name: 'TAP!' }).click();
    await guest.waitForFunction(() => Number(document.querySelector('[data-testid="party-score-1"]')?.textContent) > 0);
    await guest.getByRole('button', { name: 'TAP!' }).click();
    await page.getByText('Round results', { exact: true }).waitFor({ timeout: 20000 });
    await guest.getByText('Round results', { exact: true }).waitFor();
    assert.ok(Number(await page.getByTestId('party-score-1').textContent()) > 0);
    assert.equal(
        await page.getByTestId('party-score-1').textContent(),
        await guest.getByTestId('party-score-1').textContent(),
    );
    await page.screenshot({ path: output + '/private-party-host.png', fullPage: true });
    await guest.screenshot({ path: output + '/private-party-player.png', fullPage: true });
    await page.getByRole('button', { name: 'Start Brain Battle' }).click();
    for (let question = 1; question <= 3; question++) {
        const position = guest.getByTestId('party-question-position').filter({ hasText: question + '/3' });
        await position.waitFor({ timeout: 15000 });
        await page
            .getByTestId('party-question-position')
            .filter({ hasText: question + '/3' })
            .waitFor();
        assert.equal(
            await page.getByTestId('party-question').textContent(),
            await guest.getByTestId('party-question').textContent(),
        );
        assert.equal(await page.getByTestId('party-quiz-option-0').isEnabled(), false);
        const prompt = await guest.getByTestId('party-question').textContent();
        const item = quizBank.find((entry) => entry.en.question === prompt);
        assert.ok(item, 'Displayed question must be from server bank');
        const answer = item.en.options[question === 2 ? (item.correct + 1) % 4 : item.correct];
        await guest.getByRole('button', { name: answer, exact: true }).click();
        await guest.getByText('Answer recorded', { exact: true }).waitFor();
        assert.equal(await guest.getByTestId('party-quiz-option-1').isEnabled(), false);
        if (question === 1) {
            await guest.reload();
            await guest.getByText('Answer recorded', { exact: true }).waitFor();
            await guest.screenshot({ path: output + '/party-quiz-player.png', fullPage: true });
        }
    }
    await page.getByText('Quiz results', { exact: true }).waitFor({ timeout: 15000 });
    await guest.getByText('Quiz results', { exact: true }).waitFor();
    const quizScore = await guest.getByTestId('party-quiz-score-1').textContent();
    assert.equal(quizScore, '2/3');
    assert.equal(await page.getByTestId('party-quiz-score-1').textContent(), quizScore);
    await page.screenshot({ path: output + '/party-quiz-results.png', fullPage: true });
    await page.getByRole('button', { name: 'Start Fast Tap' }).click();
    await guest.getByText('Get ready!', { exact: true }).waitFor();
    assert.equal(await guest.getByTestId('party-score-1').textContent(), '0');
    await page.getByRole('button', { name: 'Close room' }).click();
    await guest.getByRole('alert').filter({ hasText: 'This room or your access has expired.' }).waitFor();
    await guestContext.close();
    assert.deepEqual(errors, []);
    console.log(
        'Browser journeys passed: catalog, Fast Tap, Memory Match, Treasure Island keyboard/touch, replay, Malay locale, mobile viewport, private Reverb admission, departure, rejoin, approval, reconnect, both party games, scoring, authorization and closure',
    );
} catch (error) {
    await page.screenshot({ path: output + '/failure.png', fullPage: true }).catch(() => {});
    throw error;
} finally {
    await browser.close();
}
