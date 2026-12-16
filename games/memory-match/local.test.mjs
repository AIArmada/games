import assert from 'node:assert/strict';

export const playable = (page) => page.getByRole('button', { name: /^Card \d+:/ }).first();

export default async function verify({ page, context, output, mode }) {
    assert.equal(mode, 'local-turns');
    const cards = page.getByRole('button', { name: /^Card \d+:/ });
    const turn = page.getByTestId('memory-turn');
    const scores = () =>
        Promise.all([0, 1].map(async (index) => Number(await page.getByTestId('memory-score-' + index).textContent())));
    await cards.first().waitFor();
    await page.evaluate(() => {
        Object.defineProperty(crypto, 'getRandomValues', {
            configurable: true,
            value: (array) => {
                array[0] = 42;
                return array;
            },
        });
    });
    await page.getByRole('button', { name: 'New game' }).click();
    await page.evaluate(() => Reflect.deleteProperty(crypto, 'getRandomValues'));
    await context.setOffline(true);
    try {
        const known = new Map();
        let pairs = 0;
        let player = 0;
        let mismatches = 0;
        const expected = [0, 0];
        for (let attempt = 0; attempt < 100 && pairs < 6; attempt++) {
            const available = [];
            for (let index = 0; index < 12; index++) {
                if (await cards.nth(index).isEnabled()) available.push(index);
            }
            assert.ok(available.length >= 2);
            const first = available.find((index) => !known.has(index)) ?? available[0];
            await cards.nth(first).click();
            const symbol = await cards.nth(first).textContent();
            known.set(first, symbol);
            const second =
                available.find((index) => index !== first && known.get(index) === symbol) ??
                available.find((index) => index !== first && !known.has(index)) ??
                available.find((index) => index !== first);
            await cards.nth(second).click();
            const other = await cards.nth(second).textContent();
            known.set(second, other);
            if (symbol === other) {
                expected[player]++;
                pairs++;
                assert.deepEqual(await scores(), expected);
            } else {
                mismatches++;
                player = 1 - player;
                await turn.filter({ hasText: 'Turn: Player ' + (player + 1) }).waitFor();
                assert.deepEqual(await scores(), expected);
            }
            assert.equal(await turn.textContent(), 'Turn: Player ' + (player + 1));
        }
        assert.equal(pairs, 6);
        assert.ok(mismatches > 0);
        const result =
            expected[0] === expected[1] ? 'Draw!' : 'Player ' + (expected[0] > expected[1] ? 1 : 2) + ' wins!';
        await page.getByRole('status').filter({ hasText: result }).waitFor();
        await page.screenshot({ path: output + '/memory-pass-and-play.png' });
        await page.getByRole('button', { name: 'New game' }).click();
        assert.deepEqual(await scores(), [0, 0]);
        assert.equal(await turn.textContent(), 'Turn: Player 1');
    } finally {
        await context.setOffline(false);
    }
}
