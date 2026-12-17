import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function verifyCartridgeRecovery(browser, base) {
    const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
    const entry = manifest['games/fast-tap/Game.tsx'];
    assert.ok(entry?.file, 'Actual built Fast Tap entry is required for recovery verification');
    const context = await browser.newContext({ locale: 'en-US' });
    try {
        const page = await context.newPage();
        const pattern = '**/build/' + entry.file;
        let blocked = 0;
        await context.route(pattern, (route) => {
            blocked++;
            return route.abort();
        });
        await page.goto(base + '/play/fast-tap');
        await page.getByRole('alert').filter({ hasText: 'This game could not be loaded.' }).waitFor();
        assert.ok(blocked > 0, 'Real cartridge asset request must be blocked');
        await context.unroute(pattern);
        await page.getByRole('button', { name: 'Reload page' }).click();
        await page.getByRole('button', { name: 'Start challenge' }).waitFor();
        console.log('Actual failed cartridge download recovered through explicit reload');
    } finally {
        await context.close();
    }
}

export async function verifyPartyCartridgeRecovery({ page, guest, roomCode, hostRound, base }) {
    const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
    const entry = manifest['games/fast-tap/Party.tsx'];
    assert.ok(entry?.file, 'Actual built party entry is required for recovery verification');
    const pattern = '**/build/' + entry.file;
    const snapshotUrl = base + '/api/rooms/' + roomCode;
    const credentials = await guest.evaluate(() => JSON.parse(sessionStorage.getItem('party.credentials')));
    let blocked = 0;
    let mutations = 0;
    function track(request) {
        if (request.method() !== 'GET' && request.url().startsWith(snapshotUrl)) mutations++;
    }
    async function reloadWithSnapshot() {
        const snapshot = guest.waitForResponse(
            (response) => response.url() === snapshotUrl && response.request().method() === 'GET' && response.ok(),
        );
        await guest.reload();
        const room = await (await snapshot).json();
        assert.equal(room.role, 'player');
        assert.equal(room.channel, credentials.channel);
        assert.equal(room.round.id, hostRound.id);
        assert.equal(room.round.ends_at, hostRound.ends_at);
        return room;
    }

    guest.on('request', track);
    try {
        await guest.route(pattern, (route) => {
            blocked++;
            return route.abort();
        });
        const failed = await reloadWithSnapshot();
        await guest.getByRole('alert').filter({ hasText: 'This game could not be loaded.' }).waitFor();
        assert.ok(blocked > 0, 'Actual party cartridge request must fail');
        await page.getByText('Fast Tap party', { exact: true }).waitFor();
        await guest.unroute(pattern);
        const snapshot = guest
            .waitForResponse(
                (response) => response.url() === snapshotUrl && response.request().method() === 'GET' && response.ok(),
            )
            .then((response) => response.json());
        const reload = guest.getByRole('button', { name: 'Reload page' }).click();
        const [, restored] = await Promise.all([reload, snapshot]);
        assert.equal(restored.own_id, failed.own_id);
        assert.equal(restored.channel, failed.channel);
        assert.equal(restored.round.id, hostRound.id);
        assert.equal(restored.round.ends_at, hostRound.ends_at);
        assert.deepEqual(restored.round.scores, hostRound.scores);
        assert.deepEqual(
            await guest.evaluate(() => JSON.parse(sessionStorage.getItem('party.credentials'))),
            credentials,
        );
        await guest.getByText('Fast Tap party', { exact: true }).waitFor();
        await guest.getByTestId('room-realtime').filter({ hasText: 'Live connection active' }).waitFor();
        assert.equal(mutations, 0, 'Recovery must not replay room mutations');
        console.log('Actual party cartridge failure recovered with the same admission and authoritative round');
    } finally {
        await guest.unroute(pattern);
        guest.off('request', track);
    }
}
