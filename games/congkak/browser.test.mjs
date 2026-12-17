import assert from 'node:assert/strict';

export const playable = (page) => page.getByTestId('congkak-pit-0');

const RESULT = '[data-testid="congkak-result"]';

async function playToResult(page) {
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
        await page.getByTestId('congkak-pit-' + choice).click();
        moves++;
    }
    assert.ok(moves > 0);
    return page.getByTestId('congkak-result').textContent();
}

async function assertResultAndStores(page, resultText, oneWins, twoWins, draw) {
    const storeOne = Number(await page.getByTestId('congkak-store-7').textContent());
    const storeTwo = Number(await page.getByTestId('congkak-store-15').textContent());
    assert.equal(storeOne + storeTwo, 98);
    if (resultText.includes(oneWins)) assert.ok(storeOne > storeTwo);
    else if (resultText.includes(twoWins)) assert.ok(storeTwo > storeOne);
    else if (resultText.includes(draw)) assert.equal(storeOne, storeTwo);
    else assert.fail('Unexpected result text: ' + resultText);
}

async function assertPitBoxes(page) {
    const boxes = await page.evaluate(() =>
        [...document.querySelectorAll('[data-testid^="congkak-pit-"]')].map((pit) => {
            const rect = pit.getBoundingClientRect();
            return { width: rect.width, height: rect.height, left: rect.left, right: rect.right };
        }),
    );
    assert.equal(boxes.length, 14);
    const innerWidth = await page.evaluate(() => window.innerWidth);
    assert.ok(boxes.every((box) => box.width >= 44 && box.height >= 44));
    assert.ok(boxes.every((box) => box.left >= 0 && box.right <= innerWidth + 1));
}

export default async function verify({ page, output, browser, base }) {
    await page.getByTestId('congkak-pit-0').waitFor();
    assert.equal(await page.getByTestId('congkak-store-7').textContent(), '0');
    assert.equal(await page.getByTestId('congkak-store-15').textContent(), '0');
    assert.match(await page.getByTestId('congkak-pit-0').getAttribute('aria-label'), /Player 1 pit 1, 7 seeds/);
    const instructionsEn = await page.getByTestId('congkak-instructions').textContent();
    assert.ok(instructionsEn.includes('only when the opposite pit holds seeds'));
    assert.ok(instructionsEn.includes('equal stores are a draw'));
    assert.equal(await page.getByTestId('congkak-pit-8').isDisabled(), true);
    assert.equal(await page.getByTestId('congkak-pit-14').isDisabled(), true);

    await page.getByTestId('congkak-pit-0').focus();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'congkak-pit-0');
    await page.getByTestId('congkak-pit-0').press('Enter');
    assert.match(await page.getByTestId('congkak-move').textContent(), /sowed from pit 1/);
    assert.equal(await page.getByTestId('congkak-pit-0').isDisabled(), true);
    assert.match(await page.getByTestId('congkak-pit-0').getAttribute('aria-label'), /0 seeds/);

    const resultEn = await playToResult(page);
    assert.match(resultEn, /wins!|Draw!/);
    await assertResultAndStores(page, resultEn, 'Player 1 wins!', 'Computer wins!', 'Draw!');
    await page.screenshot({ path: output + '/congkak-solo.png', fullPage: true });

    await page.getByRole('button', { name: 'New game' }).click();
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ms');
    await page.getByRole('heading', { name: 'Congkak' }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ms');
    const instructionsMs = await page.getByTestId('congkak-instructions').textContent();
    assert.ok(instructionsMs.includes('hanya apabila lubang seberang berisi'));
    assert.ok(instructionsMs.includes('rumah yang seimbang ialah seri'));
    assert.match(await page.getByTestId('congkak-pit-0').getAttribute('aria-label'), /Pemain 1 lubang 1, 7 biji/);
    await page.getByTestId('congkak-pit-0').click();
    assert.match(await page.getByTestId('congkak-move').textContent(), /menabur dari/);

    await page.getByRole('button', { name: 'Permainan baharu' }).click();
    const resultMs = await playToResult(page);
    assert.match(resultMs, /menang!|Seri!/);
    await assertResultAndStores(page, resultMs, 'Pemain 1 menang!', 'Komputer menang!', 'Seri!');
    await page.screenshot({ path: output + '/congkak-solo-ms.png', fullPage: true });

    await page.setViewportSize({ width: 320, height: 568 });
    const resultBox = page.getByTestId('congkak-result');
    const beforeScroll = await resultBox.boundingBox();
    assert.ok(beforeScroll.y + beforeScroll.height > 568);
    await resultBox.scrollIntoViewIfNeeded();
    const afterScroll = await resultBox.boundingBox();
    assert.ok(afterScroll.y >= 0 && afterScroll.y + afterScroll.height <= 568);
    await page.setViewportSize({ width: 360, height: 640 });
    const narration = page.getByTestId('congkak-move');
    await narration.scrollIntoViewIfNeeded();
    const narrationBox = await narration.boundingBox();
    assert.ok(narrationBox.y >= 0 && narrationBox.y + narrationBox.height <= 640);

    await page.reload();
    await page.getByRole('heading', { name: 'Congkak' }).waitFor();
    for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await page.getByTestId('congkak-new-game').waitFor();
        await assertPitBoxes(page);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.screenshot({ path: output + '/congkak-mobile-ms.png', fullPage: true });
    await page.setViewportSize({ width: 844, height: 390 });
    await assertPitBoxes(page);
    assert.equal(await page.getByTestId('congkak-pit-0').isVisible(), true);
    assert.equal(await page.getByTestId('congkak-pit-14').isVisible(), true);
    await page.screenshot({ path: output + '/congkak-landscape-ms.png', fullPage: true });

    const touchContext = await browser.newContext({
        locale: 'en-US',
        hasTouch: true,
        viewport: { width: 390, height: 844 },
    });
    try {
        const touch = await touchContext.newPage();
        await touch.goto(base + '/play/congkak');
        await touch.getByTestId('congkak-pit-0').waitFor();
        await touch.getByTestId('congkak-pit-0').tap();
        assert.match(await touch.getByTestId('congkak-pit-0').getAttribute('aria-label'), /0 seeds/);
        assert.equal(await touch.getByTestId('congkak-store-7').textContent(), '1');
    } finally {
        await touchContext.close();
    }

    const clockContext = await browser.newContext({ locale: 'en-US' });
    try {
        const clockPage = await clockContext.newPage();
        await clockPage.clock.install({ time: new Date('2024-01-01T08:00:00Z') });
        await clockPage.goto(base + '/play/congkak');
        await clockPage.getByTestId('congkak-pit-1').waitFor();
        await clockPage.clock.pauseAt(new Date('2024-01-01T10:00:00Z'));
        await clockPage.getByTestId('congkak-pit-1').click();
        assert.equal(await clockPage.getByTestId('congkak-turn').getAttribute('data-player'), '1');
        assert.match(await clockPage.getByTestId('congkak-turn').textContent(), /thinking/);
        await clockPage.getByTestId('congkak-new-game').click();
        await clockPage.clock.fastForward(1000);
        assert.equal(await clockPage.getByTestId('congkak-store-7').textContent(), '0');
        assert.equal(await clockPage.getByTestId('congkak-store-15').textContent(), '0');
        assert.equal(await clockPage.getByTestId('congkak-turn').getAttribute('data-player'), '0');
        assert.match(await clockPage.getByTestId('congkak-pit-1').getAttribute('aria-label'), /7 seeds/);
        assert.match(await clockPage.getByTestId('congkak-pit-9').getAttribute('aria-label'), /7 seeds/);
    } finally {
        await clockContext.close();
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('appbar-account').click();
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
    await page.getByTestId('app-sheet-close').click();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.match(await page.getByTestId('congkak-howto').textContent(), /How to play/);
    assert.equal((await page.getByTestId('congkak-new-game').textContent()).trim(), 'New game');
}
