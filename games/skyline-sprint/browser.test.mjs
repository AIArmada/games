import assert from 'node:assert/strict';

export default async function verify({ page, browser, base, output, errors }) {
    await page.getByRole('button', { name: 'Start race' }).waitFor();
    await page.screenshot({ path: output + '/skyline-sprint-ready.png', fullPage: true });
    await page.getByRole('button', { name: 'Start race' }).click();
    const canvas = page.getByTestId('race-canvas');
    await page.waitForFunction(
        () => Number(document.querySelector('[data-testid="race-canvas"]')?.dataset.distance) > 50,
    );
    await page.getByTestId('race-gates').filter({ hasText: '1/6' }).waitFor();
    await page.keyboard.down('Space');
    try {
        await page.waitForFunction(
            () => Number(document.querySelector('[data-testid="race-canvas"]')?.dataset.speed) > 35,
        );
        await page.screenshot({ path: output + '/skyline-sprint-racing.png', fullPage: true });
    } finally {
        await page.keyboard.up('Space');
    }
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByText('Race paused', { exact: true }).waitFor();
    const before = await canvas.getAttribute('data-distance');
    await page.waitForTimeout(750);
    assert.equal(await canvas.getAttribute('data-distance'), before);
    await page.getByRole('button', { name: 'Resume' }).click();
    await page.keyboard.down('ArrowLeft');
    try {
        await page.waitForFunction(
            () => Number(document.querySelector('[data-testid="race-canvas"]')?.dataset.lateral) < -2,
        );
    } finally {
        await page.keyboard.up('ArrowLeft');
    }
    await page.getByText('Race results', { exact: true }).waitFor({ timeout: 90000 });
    assert.equal(await page.getByTestId('race-distance').textContent(), '620/620 m');
    await page.screenshot({ path: output + '/skyline-sprint-results.png', fullPage: true });
    await page.getByRole('button', { name: 'Race again' }).click();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    assert.ok(Number(await canvas.getAttribute('data-distance')) < 20);
    assert.equal(await page.getByTestId('race-gates').textContent(), '0/6');

    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
        const mobile = await context.newPage();
        mobile.on('pageerror', (error) => errors.push(error.message));
        await mobile.goto(base + '/play/skyline-sprint');
        await mobile.getByLabel('Graphics').selectOption('low');
        await mobile.getByRole('button', { name: 'Start race' }).click();
        const right = mobile.getByRole('button', { name: 'Steer right' });
        await right.scrollIntoViewIfNeeded();
        const bounds = await right.boundingBox();
        assert.ok(bounds);
        const device = await context.newCDPSession(mobile);
        await device.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }],
        });
        await mobile.waitForFunction(
            () => Number(document.querySelector('[data-testid="race-canvas"]')?.dataset.lateral) > 1,
        );
        await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await mobile.screenshot({ path: output + '/skyline-sprint-mobile.png', fullPage: true });
        await mobile.getByRole('link', { name: /All games/ }).click();
        await mobile.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
    } finally {
        await context.close();
    }
}
