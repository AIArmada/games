import assert from 'node:assert/strict';

export async function verifySkipToContent(page, name = 'Skip to content') {
    const link = page.getByRole('link', { name, exact: true });
    await link.waitFor({ state: 'attached' });
    await page.keyboard.press('Tab');
    assert.equal(await link.evaluate((element) => document.activeElement === element), true);
    const bounds = await link.boundingBox();
    assert.ok(bounds && bounds.width >= 24 && bounds.height >= 24, 'Focused skip link must be visible');
    await page.keyboard.press('Enter');
    const main = page.getByRole('main');
    assert.equal(await main.evaluate((element) => document.activeElement === element), true);
    await page.keyboard.press('Tab');
    assert.equal(
        await main.evaluate((element) => element.contains(document.activeElement)),
        true,
        'Keyboard navigation must continue inside main content',
    );
}
