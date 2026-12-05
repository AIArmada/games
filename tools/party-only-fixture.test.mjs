import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function verifyStart({ page, guests, hostRound, guestRounds }) {
    assert.equal(guests.length, 2);
    assert.equal(hostRound.game, 'verification-party-fixture');
    assert.equal(hostRound.scores.length, 2);
    assert.equal(guestRounds.length, 2);
    for (const guestRound of guestRounds) {
        assert.deepEqual(guestRound.scores, hostRound.scores);
        assert.equal(guestRound.id, hostRound.id);
    }
    await page.getByText('Fast Tap party', { exact: true }).waitFor();
    const guest = guests[1];
    const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
    const file = manifest['games/verification-party-fixture/Party.tsx']?.file;
    assert.ok(file);
    const requests = [];
    const track = (request) => requests.push(new URL(request.url()).pathname);
    await guest.addInitScript(() => {
        if (sessionStorage.getItem('verification.no-webgl') !== 'yes') return;
        const getContext = Reflect.get(HTMLCanvasElement.prototype, 'getContext');
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
            return type === 'webgl2' ? null : Reflect.apply(getContext, this, [type, ...args]);
        };
    });
    await guest.evaluate(() => sessionStorage.setItem('verification.no-webgl', 'yes'));
    guest.on('request', track);
    try {
        await guest.reload();
        await guest.getByRole('alert').filter({ hasText: 'This 3D game requires WebGL 2' }).waitFor();
        assert.ok(!requests.includes('/build/' + file), 'Unsupported guest downloaded the party entry');
        await page.getByText('Fast Tap party', { exact: true }).waitFor();
        await guest.getByRole('heading', { name: 'You are in!' }).waitFor();
        await guest.evaluate(() => sessionStorage.removeItem('verification.no-webgl'));
        await guest.reload();
        await guest.getByText('Fast Tap party', { exact: true }).waitFor();
    } finally {
        guest.off('request', track);
    }
    console.log('Unsupported 3D party guest stayed admitted and recovered independently');
}

export default async function verify({ page, guests, output }) {
    await Promise.all(guests.map((guest) => guest.getByRole('button', { name: 'TAP!' }).click()));
    for (const participant of [page, ...guests]) {
        for (const number of [1, 2]) {
            await participant
                .getByTestId('party-score-' + number)
                .filter({ hasText: /^1$/ })
                .waitFor();
        }
        await participant.getByText('Round results', { exact: true }).waitFor({ timeout: 20000 });
    }
    await page.screenshot({ path: output + '/party-only-fixture-results.png', fullPage: true });
}
