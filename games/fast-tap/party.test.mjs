import assert from 'node:assert/strict';

export default async function verify({ page, guest, output }) {
    await guest.getByRole('button', { name: 'TAP!' }).click();
    await guest.waitForFunction(() => Number(document.querySelector('[data-testid="party-score-1"]')?.textContent) > 0);
    await guest.getByRole('button', { name: 'TAP!' }).click();
    await page.getByText('Round results', { exact: true }).waitFor({ timeout: 20000 });
    await guest.getByText('Round results', { exact: true }).waitFor();
    assert.ok(Number(await page.getByTestId('party-score-1').textContent()) > 0);
    assert.equal(
        await page.getByTestId('party-score-1').textContent(),
        await guest.getByTestId('party-score-1').textContent(),
    );
    await page.screenshot({ path: output + '/private-party-host.png', fullPage: true });
    await guest.screenshot({ path: output + '/private-party-player.png', fullPage: true });
}
