import assert from 'node:assert/strict';

export async function verifyStart({ page, guests, hostRound, guestRounds }) {
    assert.equal(guests.length, 4);
    assert.deepEqual(
        hostRound.data.teams.map((team) => team.progress),
        [0, 0],
    );
    assert.equal(hostRound.data.own_team, null);
    assert.deepEqual(
        guestRounds.map((round) => round.data.own_team),
        [1, 2, 1, 2],
    );
    await page.getByTestId('signal-score-1').filter({ hasText: '0/6' }).waitFor();
}

export default async function verify({ page, guests, output }) {
    await page.getByTestId('signal-target-1').waitFor();
    async function advance(team, step) {
        const turn = Number((await page.getByTestId('signal-turn-' + team).textContent()).match(/\d+/)[0]);
        const player = guests[turn - 1];
        const target = Number(await page.getByTestId('signal-target-' + team).getAttribute('data-value'));
        await player.getByRole('status').filter({ hasText: 'Your turn' }).waitFor();
        assert.equal(await page.getByTestId('signal-answer-' + target).count(), 0);
        await player.getByTestId('signal-answer-' + target).click();
        await page
            .getByTestId('signal-score-' + team)
            .filter({ hasText: step + '/6' })
            .waitFor();
    }
    for (let step = 1; step <= 6; step++) {
        await advance(1, step);
        if (step <= 3) await advance(2, step);
    }
    for (const participant of [page, ...guests]) {
        await participant.getByTestId('signal-score-1').filter({ hasText: '6/6' }).waitFor();
        await participant.getByTestId('signal-score-2').filter({ hasText: '3/6' }).waitFor();
        await participant.getByTestId('signal-result').filter({ hasText: 'Team 1 wins!' }).waitFor({ timeout: 40000 });
    }
    await page.screenshot({ path: output + '/signal-sprint-teams.png' });
}
