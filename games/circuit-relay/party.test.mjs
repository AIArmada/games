import assert from 'node:assert/strict';

export async function verifyStart({ page, guests, hostRound, guestRounds }) {
    assert.ok(guests.length >= 2);
    assert.equal(hostRound.data.progress, 0);
    assert.equal(hostRound.data.can_act, false);
    assert.ok(guestRounds.every((round) => round.data.progress === 0));
    await page.getByTestId('relay-progress').filter({ hasText: '0/6' }).waitFor();
}

export default async function verify({ page, guests, output }) {
    await page.getByTestId('relay-target').waitFor();
    const players = [...guests];
    for (let step = 0; step < 6; step++) {
        const number = Number((await page.getByTestId('relay-turn').textContent()).match(/\d+/)[0]);
        const target = Number(await page.getByTestId('relay-target').getAttribute('data-value'));
        const player = players[number - 1];
        const other = players[(number - 1 + 1) % players.length];
        await player.getByRole('status').filter({ hasText: 'Your turn' }).waitFor();
        await other.getByRole('status').filter({ hasText: 'Wait for your teammate' }).waitFor();
        assert.equal(await other.getByTestId('relay-signal-' + target).count(), 0);
        assert.equal(await page.getByTestId('relay-signal-' + target).count(), 0);
        await player.getByTestId('relay-signal-' + target).click();
        await page.getByTestId('relay-progress').filter({ hasText: (step + 1) + '/6' }).waitFor();
    }
    for (const participant of [page, ...players]) {
        await participant.getByTestId('relay-progress').filter({ hasText: '6/6' }).waitFor();
        await participant.getByRole('status').filter({ hasText: 'Relay results' }).waitFor({ timeout: 40000 });
        await participant.getByText('Circuit complete!', { exact: true }).waitFor();
    }
    await page.screenshot({ path: output + '/circuit-relay-cooperative.png' });
}
