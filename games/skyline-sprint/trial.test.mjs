import assert from 'node:assert/strict';

export default async function verify({ page, output }) {
    assert.match(await page.locator('#third-party-notices pre').textContent(), /three@/);
    await page.getByRole('heading', { name: 'Skyline Sprint', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Start race' }).click();
    await page.waitForFunction(
        () => Number(document.querySelector('[data-testid="race-canvas"]')?.dataset.distance) > 50,
    );
    await page.getByTestId('race-gates').filter({ hasText: '1/6' }).waitFor();
    await page.keyboard.down('Space');
    try {
        await page.waitForFunction(
            () => Number(document.querySelector('[data-testid="race-canvas"]')?.dataset.speed) > 35,
        );
    } finally {
        await page.keyboard.up('Space');
    }
    await page.screenshot({ path: output + '/skyline-sprint-offline.png', fullPage: true });
    await page.getByText('Race results', { exact: true }).waitFor({ timeout: 90000 });
    assert.equal(await page.getByTestId('race-distance').textContent(), '620/620 m');
    await page.getByLabel('Language').selectOption('ms');
    await page.getByText('Keputusan perlumbaan', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Lumba lagi' }).click();
    await page.getByRole('button', { name: 'Jeda', exact: true }).click();
    await page.getByText('Perlumbaan dijeda', { exact: true }).waitFor();
}
