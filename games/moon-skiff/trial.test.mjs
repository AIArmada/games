import assert from 'node:assert/strict';
export default async function verify({ page, output }) {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const moves = () => page.getByTestId('skiff-moves').textContent();
    await button('Left').click();
    await page.getByText('Path blocked').waitFor();
    assert.equal(await moves(), '0');
    await button('Up').click();
    await button('Undo').click();
    assert.equal(await moves(), '0');
    await page.screenshot({ path: output + '/moon-skiff.png', fullPage: true });
    for (const path of ['URD', 'LURUL', 'DRULDRU', 'LRDLDRURD', 'URULDRUDLDL']) {
        await page.getByRole('group', { name: /Use arrow keys/ }).focus();
        for (const d of path) await page.keyboard.press('Arrow' + { U: 'Up', R: 'Right', D: 'Down', L: 'Left' }[d]);
        assert.equal(await moves(), String(path.length));
        if (path.length < 11) await button('Next course').click();
    }
    await page.getByText('All five courses clear!').waitFor();
    await button('Play again').click();
    assert.equal(await moves(), '0');
    await page.getByText('Course 1 / 5').waitFor();
}
