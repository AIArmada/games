import assert from 'node:assert/strict';

export const playable = (page) => page.getByRole('button', { name: /^Card \d+:/ }).first();

export default async function verify({ page, output }) {
    const cards = page.getByRole('button', { name: /^Card \d+:/ });
    await cards.first().waitFor();
    assert.equal(await cards.count(), 12);
    const known = new Map();
    let pairs = 0;
    for (let turn = 0; turn < 100 && pairs < 6; turn++) {
        const available = [];
        for (let index = 0; index < 12; index++) {
            if (await cards.nth(index).isEnabled()) available.push(index);
        }
        assert.ok(available.length >= 2);
        let first = available.find((index) => !known.has(index));
        first ??= available[0];
        await cards.nth(first).click();
        const firstSymbol = await cards.nth(first).textContent();
        known.set(first, firstSymbol);
        let second = available.find((index) => index !== first && known.get(index) === firstSymbol);
        second ??= available.find((index) => index !== first && !known.has(index));
        second ??= available.find((index) => index !== first);
        assert.notEqual(second, undefined);
        await cards.nth(second).click();
        const secondSymbol = await cards.nth(second).textContent();
        known.set(second, secondSymbol);
        if (firstSymbol === secondSymbol) {
            pairs++;
        } else {
            await cards.nth(first).waitFor();
            await page.waitForFunction((index) => {
                const buttons = document.querySelectorAll('button[aria-label^="Card "]');
                return !buttons[index]?.disabled;
            }, first);
        }
    }
    await page.getByText('All pairs found!').waitFor();
    await page.screenshot({ path: output + '/memory-results.png', fullPage: true });
    await page.getByRole('button', { name: 'New game' }).click();
    assert.equal(await page.getByTestId('memory-attempts').textContent(), '0');

    await page.getByRole('combobox', { name: 'Language' }).selectOption('ms');
    await page.getByRole('heading', { name: 'Padanan Memori' }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ms');
    await page.reload();
    await page.getByRole('heading', { name: 'Padanan Memori' }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Permainan baharu' }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: output + '/memory-mobile-ms.png', fullPage: true });
    await page.getByTestId('appbar-account').click();
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
    await page.getByTestId('app-sheet-close').click();
}
