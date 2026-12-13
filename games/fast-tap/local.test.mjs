import assert from 'node:assert/strict';

export const playable = (page) => page.getByRole('button', { name: 'Start duel', exact: true });

export default async function verify({ page, context, output }) {
    const start = page.getByRole('button', { name: 'Start duel', exact: true });
    await start.waitFor();
    const score = (player) => page.getByTestId('local-score-' + player).textContent();
    const soloBest = await page.evaluate(() => localStorage.getItem('games.fast-tap.best'));
    await page.evaluate(() => {
        const pads = [0, 1].map((index) => ({
            index,
            id: 'test-standard-' + index,
            connected: true,
            mapping: 'standard',
            buttons: [{ pressed: false, touched: false, value: 0 }],
        }));
        Object.defineProperty(navigator, 'getGamepads', {
            configurable: true,
            value: () => pads,
        });
        window.__localTestPads = pads;
    });
    const controller = (player) => page.getByRole('combobox', { name: 'Controller ' + player, exact: true });
    await controller(1).locator('option[value="0"]').waitFor({ state: 'attached' });
    await controller(1).selectOption('0');
    await controller(2).locator('option[value="0"]:disabled').waitFor({ state: 'attached' });
    await controller(2).selectOption('1');
    await context.setOffline(true);
    try {
        await start.click();
        await page.keyboard.press('KeyA');
        await page.keyboard.press('KeyL');
        await page.waitForTimeout(50);
        await page.getByRole('button', { name: 'Player 1', exact: true }).click();
        assert.equal(await score(0), '2');
        assert.equal(await score(1), '1');
        await page.waitForTimeout(50);
        await page.evaluate(() => {
            window.__localTestPads[0].buttons[0].pressed = true;
            window.__localTestPads[1].buttons[0].pressed = true;
        });
        await page.getByTestId('local-score-0').filter({ hasText: '3' }).waitFor();
        await page.getByTestId('local-score-1').filter({ hasText: '2' }).waitFor();
        await page.waitForTimeout(150);
        assert.equal(await score(0), '3');
        assert.equal(await score(1), '2');
        await page.evaluate(() => {
            window.__localTestPads[0].connected = false;
        });
        await controller(1).locator('option[value="0"]').waitFor({ state: 'detached' });
        assert.equal(await controller(1).inputValue(), '');
        await page.evaluate(() => {
            window.__localTestPads[0].connected = true;
        });
        await controller(1).locator('option[value="0"]').waitFor({ state: 'attached' });
        assert.equal(await controller(1).inputValue(), '');
        await page.getByRole('status').filter({ hasText: 'Player 1 wins!' }).waitFor({ timeout: 15000 });
        await page.screenshot({ path: output + '/fast-tap-local-duel.png' });
        assert.equal(await page.evaluate(() => localStorage.getItem('games.fast-tap.best')), soloBest);
        await page.getByRole('button', { name: 'Play duel again' }).click();
        assert.equal(await score(0), '0');
        assert.equal(await score(1), '0');
    } finally {
        await context.setOffline(false);
        await page.evaluate(() => {
            Reflect.deleteProperty(navigator, 'getGamepads');
            Reflect.deleteProperty(window, '__localTestPads');
        });
    }
}
