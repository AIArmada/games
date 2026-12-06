import assert from 'node:assert/strict';

export default async function verify({ page, context, output }) {
    const start = page.getByRole('button', { name: 'Start duel', exact: true });
    await start.waitFor();
    const score = (player) => page.getByTestId('local-score-' + player).textContent();
    const soloBest = await page.evaluate(() => localStorage.getItem('games.fast-tap.best'));
    await context.setOffline(true);
    try {
        await start.click();
        await page.keyboard.press('KeyA');
        await page.keyboard.press('KeyL');
        await page.waitForTimeout(50);
        await page.getByRole('button', { name: 'Player 1', exact: true }).click();
        assert.equal(await score(0), '2');
        assert.equal(await score(1), '1');
        await page.getByRole('status').filter({ hasText: 'Player 1 wins!' }).waitFor({ timeout: 15000 });
        await page.screenshot({ path: output + '/fast-tap-local-duel.png' });
        assert.equal(await page.evaluate(() => localStorage.getItem('games.fast-tap.best')), soloBest);
        await page.getByRole('button', { name: 'Play duel again' }).click();
        assert.equal(await score(0), '0');
        assert.equal(await score(1), '0');
    } finally {
        await context.setOffline(false);
    }
}
