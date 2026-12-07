import assert from 'node:assert/strict';

export async function verifyStart({ page, guests, hostRound, guestRounds }) {
    assert.ok(guests.length >= 2);
    assert.equal(hostRound.data.tick_ms, 50);
    assert.ok(hostRound.scores.every((score) => score.score === 0 && score.sequence === 0));
    assert.ok(guestRounds.every((round) => round.data.players.length === guests.length));
    await page.getByRole('heading', { name: 'Pulse Dash', exact: true }).waitFor();
}

export default async function verify({ page, guests, output }) {
    const player = guests[0];
    await player.getByTestId('pulse-steer-0').waitFor();
    assert.equal(await page.getByTestId('pulse-steer-0').count(), 0);
    const active = player.locator('[data-testid^="pulse-lane-"][data-active="true"]');
    const lane = Number((await active.getAttribute('data-testid')).split('-').at(-1));
    const control = player.getByTestId('pulse-steer-' + lane);
    await control.focus();
    await player.keyboard.down('Space');
    try {
        await player.waitForFunction(
            () => Number(document.querySelector('[data-testid="pulse-score-1"]')?.textContent) > 0,
        );
    } finally {
        await player.keyboard.up('Space');
    }
    await page.getByText('Pulse results', { exact: true }).waitFor({ timeout: 20000 });
    for (const guest of guests) await guest.getByText('Pulse results', { exact: true }).waitFor();
    const confirmed = await page.getByTestId('pulse-score-1').textContent();
    assert.ok(Number(confirmed) > 0);
    await player
        .getByTestId('pulse-score-1')
        .filter({ hasText: new RegExp('^' + confirmed + '
    assert.equal(await page.getByTestId('pulse-score-2').textContent(), '0');
    await page.screenshot({ path: output + '/pulse-dash.png' });
}
) })
        .waitFor();
    assert.equal(await page.getByTestId('pulse-score-2').textContent(), '0');
    await page.screenshot({ path: output + '/pulse-dash.png' });
}
