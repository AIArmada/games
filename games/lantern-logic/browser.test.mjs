import assert from 'node:assert/strict';

function solve(lights) {
    const masks = Array.from({ length: 16 }, (_, index) => {
        const row = Math.floor(index / 4);
        const col = index % 4;
        let mask = 0;
        for (let other = 0; other < 16; other++) {
            if (Math.abs(row - Math.floor(other / 4)) + Math.abs(col - (other % 4)) <= 1) mask |= 1 << other;
        }
        return mask;
    });
    for (let combination = 0; combination < 65536; combination++) {
        let remaining = lights;
        for (let index = 0; index < 16; index++) {
            if (combination & (1 << index)) remaining ^= masks[index];
        }
        if (!remaining) return Array.from({ length: 16 }, (_, index) => index).filter((i) => combination & (1 << i));
    }
    throw new Error('Unsolvable board');
}

export const playable = (page) => page.getByRole('button', { name: 'Start puzzle', exact: true });

export default async function verify({ page, browser, base, output }) {
    await page.getByRole('button', { name: 'Start puzzle' }).click();
    const tiles = page.getByRole('button', { name: /^Lantern \d+$/ });
    assert.equal(await tiles.count(), 16);
    let lights = 0;
    for (let index = 0; index < 16; index++) {
        if ((await tiles.nth(index).getAttribute('aria-pressed')) === 'true') lights |= 1 << index;
    }
    const solution = solve(lights);
    assert.ok(solution.length > 0);
    for (const [step, index] of solution.entries()) {
        const tile = tiles.nth(index);
        if (step === 0) {
            await tile.focus();
            await page.keyboard.press('Enter');
        } else {
            await tile.click();
        }
    }
    await page.getByText('All lanterns out!', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('lantern-moves').textContent(), String(solution.length));
    await page.screenshot({ path: output + '/lantern-logic-results.png', fullPage: true });
    await page.getByRole('button', { name: 'New puzzle' }).click();
    assert.equal(await page.getByTestId('lantern-moves').textContent(), '0');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ms');
    await page.getByRole('heading', { name: 'Logik Tanglung' }).waitFor();
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');

    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
        const touch = await context.newPage();
        await touch.goto(base + '/play/lantern-logic');
        await touch.getByRole('button', { name: 'Start puzzle' }).tap();
        await touch.getByRole('button', { name: 'Lantern 1', exact: true }).tap();
        assert.equal(await touch.getByTestId('lantern-moves').textContent(), '1');
        assert.ok(await touch.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await touch.screenshot({ path: output + '/lantern-logic-mobile.png', fullPage: true });
    } finally {
        await context.close();
    }
}
