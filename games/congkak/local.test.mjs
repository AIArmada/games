import assert from 'node:assert/strict';

export const playable = (page) => page.getByTestId('congkak-pit-0');

const RESULT = '[data-testid="congkak-result"]';

async function ensureInstructions(page) {
    const howto = page.getByTestId('congkak-howto');
    if ((await howto.getAttribute('aria-expanded')) !== 'true') await howto.click();
    assert.equal(await howto.getAttribute('aria-expanded'), 'true');
}

async function switchLocale(page, from, to) {
    const width = await page.evaluate(() => window.innerWidth);
    const label = from === 'en' ? 'Language' : 'Bahasa';
    if (width >= 768) {
        await page.getByRole('combobox', { name: label }).selectOption(to);
        return;
    }
    await page.getByTestId('appbar-account').click();
    await page.getByRole('combobox', { name: label }).selectOption(to);
    await page.getByTestId('app-sheet-close').click();
}

async function signature(page) {
    return page.evaluate(() =>
        [...document.querySelectorAll('[data-testid^="congkak-pit-"],[data-testid^="congkak-store-"]')]
            .map((element) => element.textContent)
            .join('|'),
    );
}

export default async function verify({ page, output, mode }) {
    assert.equal(mode, 'local-turns');
    await page.getByTestId('congkak-pit-0').waitFor();
    assert.equal(await page.getByTestId('congkak-turn').getAttribute('data-player'), '0');
    assert.equal(await page.getByTestId('congkak-pit-8').isDisabled(), true);
    assert.equal(await page.getByTestId('congkak-pit-14').isDisabled(), true);
    await ensureInstructions(page);
    const instructionsEn = await page.getByTestId('congkak-instructions').textContent();
    assert.ok(instructionsEn.includes('only when the opposite pit holds seeds'));

    const turnsSeen = new Set();
    let moves = 0;
    for (let turn = 0; turn < 800; turn++) {
        if (await page.locator(RESULT).isVisible()) break;
        await page.waitForFunction(
            (resultSelector) => {
                if (document.querySelector(resultSelector)) return true;
                return [...document.querySelectorAll('[data-testid^="congkak-pit-"]')].some((pit) => !pit.disabled);
            },
            RESULT,
            { timeout: 15000 },
        );
        if (await page.locator(RESULT).isVisible()) break;

        const owner = await page.getByTestId('congkak-turn').getAttribute('data-player');
        assert.ok(owner === '0' || owner === '1');
        turnsSeen.add(owner);
        const choice = await page.evaluate((currentOwner) => {
            const enabled = [...document.querySelectorAll('[data-testid^="congkak-pit-"]')].filter(
                (pit) => pit.dataset.owner === currentOwner && !pit.disabled,
            );
            return enabled[enabled.length - 1]?.dataset.pit;
        }, owner);
        assert.notEqual(choice, undefined);

        const before = await signature(page);
        const pit = page.getByTestId('congkak-pit-' + choice);
        if (moves === 0) {
            await pit.focus();
            assert.equal(
                await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
                'congkak-pit-' + choice,
            );
            await pit.press('Enter');
            assert.match(await page.getByTestId('congkak-move').textContent(), /sowed from/);
        } else {
            await pit.click();
        }
        moves++;
        await page.waitForFunction(
            ({ resultSelector, previous }) => {
                if (document.querySelector(resultSelector)) return true;
                const current = [
                    ...document.querySelectorAll('[data-testid^="congkak-pit-"],[data-testid^="congkak-store-"]'),
                ]
                    .map((element) => element.textContent)
                    .join('|');
                return current !== previous;
            },
            { resultSelector: RESULT, previous: before },
            { timeout: 15000 },
        );
    }
    assert.ok(moves > 0);
    assert.equal(turnsSeen.size, 2);
    assert.ok(turnsSeen.has('0') && turnsSeen.has('1'));

    const resultText = await page.getByTestId('congkak-result').textContent();
    assert.match(resultText, /Player 1 wins!|Player 2 wins!|Draw!/);
    const storeOne = Number(await page.getByTestId('congkak-store-7').textContent());
    const storeTwo = Number(await page.getByTestId('congkak-store-15').textContent());
    assert.equal(storeOne + storeTwo, 98);
    if (resultText.includes('Player 1')) assert.ok(storeOne > storeTwo);
    if (resultText.includes('Player 2')) assert.ok(storeTwo > storeOne);
    if (resultText.includes('Draw')) assert.equal(storeOne, storeTwo);
    await page.screenshot({ path: output + '/congkak-local.png', fullPage: true });

    await page.getByRole('button', { name: 'New game' }).click();
    assert.equal(await page.getByTestId('congkak-store-7').textContent(), '0');
    assert.equal(await page.getByTestId('congkak-store-15').textContent(), '0');
    assert.equal(await page.getByTestId('congkak-turn').getAttribute('data-player'), '0');
    assert.match(await page.getByTestId('congkak-pit-0').getAttribute('aria-label'), /7 seeds/);

    await switchLocale(page, 'en', 'ms');
    await page.getByRole('heading', { name: 'Congkak' }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ms');
    await ensureInstructions(page);
    const instructionsMs = await page.getByTestId('congkak-instructions').textContent();
    assert.ok(instructionsMs.includes('hanya apabila lubang seberang berisi'));
    assert.match(await page.getByTestId('congkak-pit-0').getAttribute('aria-label'), /Pemain 1 lubang 1, 7 biji/);
    assert.match(await page.getByTestId('congkak-turn').textContent(), /Giliran: Pemain 1/);
    await page.getByTestId('congkak-pit-0').click();
    assert.match(await page.getByTestId('congkak-move').textContent(), /menabur dari/);

    await page.setViewportSize({ width: 320, height: 568 });
    await page.reload();
    await page.getByRole('heading', { name: 'Congkak' }).waitFor();
    const passAndPlay = page.getByRole('button', { name: 'Main bergilir', exact: true });
    await passAndPlay.click();
    assert.equal(await passAndPlay.getAttribute('aria-pressed'), 'true');
    assert.match(await page.getByTestId('congkak-pit-8').getAttribute('aria-label'), /Pemain 2 lubang 1/);
    assert.match(await page.getByTestId('congkak-turn').textContent(), /Giliran: Pemain 1/);
    const narration = page.getByTestId('congkak-move');
    await narration.scrollIntoViewIfNeeded();
    const narrationBox = await narration.boundingBox();
    assert.ok(narrationBox.y >= 0 && narrationBox.y + narrationBox.height <= 568);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('congkak-new-game').waitFor();
    const boxes = await page.evaluate(() =>
        [...document.querySelectorAll('[data-testid^="congkak-pit-"]')].map((pit) => {
            const rect = pit.getBoundingClientRect();
            return { width: rect.width, height: rect.height };
        }),
    );
    assert.equal(boxes.length, 14);
    assert.ok(boxes.every((box) => box.width >= 44 && box.height >= 44));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: output + '/congkak-local-mobile-ms.png', fullPage: true });
    await switchLocale(page, 'ms', 'en');
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.match(await page.getByTestId('congkak-howto').textContent(), /How to play/);
    assert.equal((await page.getByTestId('congkak-new-game').textContent()).trim(), 'New game');
}
