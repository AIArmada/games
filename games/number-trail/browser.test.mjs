import assert from 'node:assert/strict';

export const playable = (page) => page.getByRole('button', { name: 'Start challenge', exact: true });

export default async function verify({ page, browser, base, output }) {
    await page.getByRole('button', { name: 'Start challenge' }).click();
    assert.equal(await page.getByRole('button', { name: /^Number \d+$/ }).count(), 16);
    await page.getByRole('button', { name: 'Number 2', exact: true }).click();
    assert.equal(await page.getByTestId('number-mistakes').textContent(), '1');
    assert.equal(await page.getByTestId('number-next').textContent(), '1');
    await page.getByRole('button', { name: 'Number 1', exact: true }).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.getByTestId('number-next').textContent(), '2');
    for (let number = 2; number <= 16; number++) {
        await page.getByRole('button', { name: 'Number ' + number, exact: true }).click();
    }
    await page.getByText('Trail complete!', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('number-mistakes').textContent(), '1');
    await page.screenshot({ path: output + '/number-trail-results.png', fullPage: true });

    await page.getByRole('button', { name: 'New game' }).click();
    assert.equal(await page.getByTestId('number-next').textContent(), '1');
    assert.equal(await page.getByTestId('number-mistakes').textContent(), '0');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ms');
    await page.getByRole('heading', { name: 'Jejak Nombor' }).waitFor();
    await page.reload();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Mula cabaran' }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: output + '/number-trail-mobile-ms.png', fullPage: true });
    await page.getByTestId('appbar-account').click();
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
    await page.getByTestId('app-sheet-close').click();

    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
        const touch = await context.newPage();
        await touch.goto(base + '/play/number-trail');
        await touch.getByRole('button', { name: 'Start challenge' }).tap();
        await touch.getByRole('button', { name: 'Number 1', exact: true }).tap();
        assert.equal(await touch.getByTestId('number-next').textContent(), '2');
    } finally {
        await context.close();
    }
}
