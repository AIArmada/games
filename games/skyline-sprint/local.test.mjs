import assert from 'node:assert/strict';

export const playable = (page) => page.getByRole('button', { name: 'Start split-screen race', exact: true });

export default async function verify({ page, context, output, mode }) {
    assert.equal(mode, 'local-split');
    const start = page.getByRole('button', { name: 'Start split-screen race', exact: true });
    await start.waitFor();
    const canvas = (player) => page.getByTestId('split-canvas-' + player);
    assert.equal(await page.getByTestId('split-screen').locator('canvas').count(), 2);
    await page.waitForFunction(() => window.__cartridgeLifecycle().active === 2);
    await context.setOffline(true);
    try {
        await start.click();
        await page.keyboard.down('KeyA');
        await page.keyboard.down('ArrowRight');
        try {
            await page.waitForFunction(
                () =>
                    Number(document.querySelector('[data-testid="split-canvas-0"]')?.dataset.lateral) < -1 &&
                    Number(document.querySelector('[data-testid="split-canvas-1"]')?.dataset.lateral) > 1,
            );
        } finally {
            await page.keyboard.up('KeyA');
            await page.keyboard.up('ArrowRight');
        }
        await page.keyboard.down('KeyW');
        await page.keyboard.down('ArrowDown');
        try {
            await page.waitForFunction(
                () =>
                    Number(document.querySelector('[data-testid="split-canvas-0"]')?.dataset.speed) >
                    Number(document.querySelector('[data-testid="split-canvas-1"]')?.dataset.speed) + 8,
            );
        } finally {
            await page.keyboard.up('KeyW');
            await page.keyboard.up('ArrowDown');
        }
        await page.getByRole('button', { name: 'Pause both' }).click();
        await page.getByText('Both races paused', { exact: true }).waitFor();
        const paused = await Promise.all([
            canvas(0).getAttribute('data-distance'),
            canvas(1).getAttribute('data-distance'),
        ]);
        await page.waitForTimeout(500);
        assert.deepEqual(
            await Promise.all([canvas(0).getAttribute('data-distance'), canvas(1).getAttribute('data-distance')]),
            paused,
        );
        await page.screenshot({ path: output + '/skyline-split-screen.png' });
        await page.getByRole('button', { name: 'Resume both' }).click();
        const result = page.getByTestId('split-result');
        await result.waitFor({ timeout: 120000 });
        const distance = await Promise.all(
            [0, 1].map(async (player) =>
                Number(await page.getByTestId('split-distance-' + player).getAttribute('data-value')),
            ),
        );
        const elapsed = await Promise.all(
            [0, 1].map(async (player) =>
                Number(await page.getByTestId('split-time-' + player).getAttribute('data-value')),
            ),
        );
        const expected = distance.every((value) => value >= 620)
            ? elapsed[0] === elapsed[1]
                ? 0
                : elapsed[0] < elapsed[1]
                  ? 1
                  : 2
            : distance[0] === distance[1]
              ? 0
              : distance[0] > distance[1]
                ? 1
                : 2;
        assert.equal(Number(await result.getAttribute('data-winner')), expected);
        await page.getByRole('button', { name: 'Race again' }).click();
        await page.getByRole('button', { name: 'Pause both' }).click();
        assert.ok(Number(await canvas(0).getAttribute('data-distance')) < 20);
        assert.ok(Number(await canvas(1).getAttribute('data-distance')) < 20);
    } finally {
        await context.setOffline(false);
    }
}
