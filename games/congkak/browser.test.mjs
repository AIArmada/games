import assert from 'node:assert/strict';

export const playable = (page) => page.getByTestId('congkak-pit-0');

const RESULT = '[data-testid="congkak-result"]';
const PITS = '[data-testid^="congkak-pit-"]';

export default async function verify({ page, output }) {
    await page.getByTestId('congkak-pit-0').waitFor();
    assert.equal(await page.getByTestId('congkak-store-7').textContent(), '0');
    assert.equal(await page.getByTestId('congkak-store-15').textContent(), '0');
    assert.match(await page.getByTestId('congkak-pit-0').getAttribute('aria-label'), /7 seeds/);

    let moves = 0;
    for (let turn = 0; turn < 400; turn++) {
        if (await page.locator(RESULT).isVisible()) break;
        await page.waitForFunction(
            (resultSelector) => {
                if (document.querySelector(resultSelector)) return true;
                return [...document.querySelectorAll('[data-testid^="congkak-pit-"]')].some(
                    (pit) => pit.dataset.owner === '0' && !pit.disabled,
                );
            },
            RESULT,
            { timeout: 20000 },
        );
        if (await page.locator(RESULT).isVisible()) break;
        const choice = await page.evaluate(() => {
            const enabled = [...document.querySelectorAll('[data-testid^="congkak-pit-"]')].filter(
                (pit) => pit.dataset.owner === '0' && !pit.disabled,
            );
            return enabled[enabled.length - 1]?.dataset.pit;
        });
        assert.notEqual(choice, undefined);
        const pit = page.getByTestId('congkak-pit-' + choice);
        if (moves === 0) {
            await pit.press('Enter');
        } else {
            await pit.click();
        }
        moves++;
    }
    assert.ok(moves > 0);

    const resultText = await page.getByTestId('congkak-result').textContent();
    assert.match(resultText, /Player 1 wins!|Computer wins!|Draw!/);
    const storeOne = Number(await page.getByTestId('congkak-store-7').textContent());
    const storeTwo = Number(await page.getByTestId('congkak-store-15').textContent());
    assert.equal(storeOne + storeTwo, 98);
    if (resultText.includes('Player 1')) assert.ok(storeOne > storeTwo);
    if (resultText.includes('Computer')) assert.ok(storeTwo > storeOne);
    if (resultText.includes('Draw')) assert.equal(storeOne, storeTwo);
    await page.screenshot({ path: output + '/congkak-solo.png', fullPage: true });

    await page.getByRole('button', { name: 'New game' }).click();
    assert.equal(await page.getByTestId('congkak-store-7').textContent(), '0');
    assert.equal(await page.getByTestId('congkak-store-15').textContent(), '0');
    assert.match(await page.getByTestId('congkak-pit-0').getAttribute('aria-label'), /7 seeds/);
    assert.equal(await page.getByTestId('congkak-pit-0').isEnabled(), true);

    await page.getByRole('combobox', { name: 'Language' }).selectOption('ms');
    await page.getByRole('heading', { name: 'Congkak' }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ms');
    await page.reload();
    await page.getByRole('heading', { name: 'Congkak' }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Permainan baharu' }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: output + '/congkak-mobile-ms.png', fullPage: true });
    await page.getByTestId('appbar-account').click();
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
    await page.getByTestId('app-sheet-close').click();
}
