import assert from 'node:assert/strict';

export const playable = (page) => page.getByRole('button', { name: 'Start challenge', exact: true });

export default async function verify({ page, output }) {
    await page.getByRole('button', { name: 'Start challenge' }).click();
    const tap = page.getByRole('button', { name: 'TAP!' });
    await tap.click();
    await page.keyboard.press('Space');
    await page.getByRole('heading', { name: 'Time is up!' }).waitFor({ timeout: 15000 });
    assert.ok(Number(await page.evaluate(() => localStorage.getItem('games.fast-tap.best'))) > 0);
    await page.screenshot({ path: output + '/fast-tap-results.png', fullPage: true });
    await page.getByRole('button', { name: 'Play again' }).click();
    await tap.waitFor();
}
