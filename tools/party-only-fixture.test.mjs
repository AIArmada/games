import assert from 'node:assert/strict';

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
