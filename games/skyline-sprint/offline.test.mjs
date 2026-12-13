import assert from 'node:assert/strict';

export default async function verify({ page }) {
    await page.getByLabel('Graphics').selectOption('high');
    await page.getByRole('button', { name: 'Start race', exact: true }).click();
    await page.locator('canvas[data-district="ready"][data-facade="ready"]').waitFor();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    assert.ok(Number(await page.getByTestId('race-canvas').getAttribute('data-distance')) >= 10);
}
