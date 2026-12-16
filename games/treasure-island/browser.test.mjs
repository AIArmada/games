import assert from 'node:assert/strict';

export const playable = (page) => page.getByRole('button', { name: 'Explore island', exact: true });

export default async function verify({ page, browser, base, output, errors }) {
    await page.getByRole('button', { name: 'Explore island' }).click();
    const island = page.getByTestId('island-canvas');
    await page.screenshot({ path: output + '/treasure-island.png', fullPage: true });
    const targets = [
        [-6, -6],
        [0, -7],
        [6, -6],
        [6, 6],
        [0, 7],
        [-6, 6],
    ];
    for (const [index, [targetX, targetZ]] of targets.entries()) {
        for (let attempt = 0; attempt < 150; attempt++) {
            if (Number((await page.getByTestId('island-treasures').textContent()).split('/')[0]) > index) break;
            const { x, z } = await island.evaluate((canvas) => ({
                x: Number(canvas.dataset.x),
                z: Number(canvas.dataset.z),
            }));
            const keys = [];
            if (Math.abs(targetX - x) > 0.35) keys.push(targetX < x ? 'ArrowLeft' : 'ArrowRight');
            if (Math.abs(targetZ - z) > 0.35) keys.push(targetZ < z ? 'ArrowUp' : 'ArrowDown');
            for (const key of keys) await page.keyboard.down(key);
            await page.waitForTimeout(100);
            for (const key of keys) await page.keyboard.up(key);
        }
        assert.equal(await page.getByTestId('island-treasures').textContent(), index + 1 + '/6');
    }
    await page.getByText('All treasures found!', { exact: true }).waitFor();
    await page.screenshot({ path: output + '/treasure-island-results.png', fullPage: true });
    await page.getByRole('button', { name: 'Explore again' }).click();
    assert.equal(await page.getByTestId('island-treasures').textContent(), '0/6');
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.getByText('Expedition paused').waitFor();
    const pausedTime = await page.getByTestId('island-time').textContent();
    await page.waitForTimeout(1200);
    assert.equal(await page.getByTestId('island-time').textContent(), pausedTime);

    const islandMobile = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
    });
    const touchPage = await islandMobile.newPage();
    touchPage.on('pageerror', (error) => errors.push(error.message));
    await touchPage.goto(base + '/play/treasure-island');
    await touchPage.getByRole('button', { name: 'Explore island' }).click();
    const right = touchPage.getByRole('button', { name: 'Move right' });
    await right.scrollIntoViewIfNeeded();
    const bounds = await right.boundingBox();
    assert.ok(bounds);
    const device = await islandMobile.newCDPSession(touchPage);
    await device.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }],
    });
    await touchPage.waitForFunction(
        () => Number(document.querySelector('[data-testid="island-canvas"]')?.dataset.x) > 0.5,
    );
    await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.ok(await touchPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await touchPage.screenshot({ path: output + '/treasure-island-mobile.png', fullPage: true });
    await touchPage.getByRole('link', { name: /All games/ }).click();
    await islandMobile.close();
}
