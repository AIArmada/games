import assert from 'node:assert/strict';
import { resolve } from 'node:path';

export default async function verify({ page, output }) {
    await page.getByRole('button', { name: 'Two players on this device' }).click();
    await page.getByRole('button', { name: 'Start duel', exact: true }).click();
    await page.keyboard.press('KeyA');
    await page.keyboard.press('KeyL');
    await page.waitForTimeout(50);
    await page.getByRole('button', { name: 'Player 1', exact: true }).click();
    assert.equal(await page.getByTestId('local-score-0').textContent(), '2');
    assert.equal(await page.getByTestId('local-score-1').textContent(), '1');
    await page.getByRole('status').filter({ hasText: 'Player 1 wins!' }).waitFor({ timeout: 15_000 });
    await page.screenshot({ path: resolve(output, 'offline-duel.png') });
}
