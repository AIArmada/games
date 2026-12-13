import assert from 'node:assert/strict';

export const playable = (page) => page.getByTestId('quiz-option-0');

export default async function verify({ page, output }) {
    await page.getByTestId('quiz-option-0').waitFor();
    for (let index = 0; index < 10; index++) {
        await page.getByTestId('quiz-option-0').click();
        const next = page.getByRole('button', { name: index === 9 ? 'See results' : 'Next question' });
        await next.click();
    }
    await page.getByText('Quiz complete!', { exact: true }).waitFor();
    await page.screenshot({ path: output + '/brain-battle-results.png', fullPage: true });
    await page.getByRole('button', { name: 'Play again' }).click();
    assert.equal(await page.getByTestId('quiz-score').textContent(), '0');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ms');
    await page.getByRole('heading', { name: 'Cabaran Minda' }).waitFor();
    await page.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
}
