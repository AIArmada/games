import assert from 'node:assert/strict';

export default async function verify({ page }) {
    const menu = page.getByTestId('appbar-game-menu');
    await menu.waitFor();
    await menu.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Settings', exact: true }).click();
    const level = page.getByRole('dialog').getByRole('combobox', { name: /Puzzle level/ });
    await level.waitFor();
    assert.equal(await level.inputValue(), '0');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
}
