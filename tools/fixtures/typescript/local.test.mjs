import assert from 'node:assert/strict';

export const playable = (page) => page.getByRole('button', { name: '+2', exact: true });

export default async function verify({ page, output, mode }) {
    assert.equal(mode, 'local-turns');
    const turn = page.getByTestId('reach-five-turn');
    const scores = () =>
        Promise.all(
            [0, 1].map(async (player) => Number(await page.getByTestId('reach-five-score-' + player).textContent())),
        );
    await page.getByTestId('reach-five-webgl').waitFor();
    assert.deepEqual(await scores(), [0, 0]);
    assert.equal(await turn.textContent(), 'Turn: Player 1');
    await page.getByRole('button', { name: '+2', exact: true }).click();
    assert.deepEqual(await scores(), [2, 0]);
    assert.equal(await turn.textContent(), 'Turn: Player 2');
    await page.getByRole('button', { name: '+3', exact: true }).click();
    assert.deepEqual(await scores(), [2, 3]);
    assert.equal(await turn.textContent(), 'Turn: Player 1');
    await page.getByRole('button', { name: '+3', exact: true }).click();
    assert.deepEqual(await scores(), [5, 3]);
    await page.getByRole('status').filter({ hasText: 'Player 1 wins!' }).waitFor();
    if (output) await page.screenshot({ path: output + '/typescript-fixture-local-turns.png' });
    await page.getByRole('button', { name: 'Play again', exact: true }).click();
    assert.deepEqual(await scores(), [0, 0]);
    assert.equal(await turn.textContent(), 'Turn: Player 1');
    await page.getByRole('button', { name: '+3', exact: true }).click();
    await page.getByRole('button', { name: '+3', exact: true }).click();
    assert.deepEqual(await scores(), [3, 3]);
    await page.getByRole('button', { name: '+3', exact: true }).click();
    assert.deepEqual(await scores(), [6, 3]);
    await page.getByRole('status').filter({ hasText: 'Player 2 wins!' }).waitFor();
    await page.getByRole('button', { name: 'Play again', exact: true }).click();
    assert.deepEqual(await scores(), [0, 0]);
    assert.equal(await turn.textContent(), 'Turn: Player 1');
}
