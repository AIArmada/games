import assert from 'node:assert/strict';
import { playPuzzle, verifyMobileMenu } from './browser.test.mjs';

export default async function verify({ page, output }) {
    await page.getByRole('heading', { name: 'Sudoku Prism', exact: true }).waitFor();
    await playPuzzle(page, output, 'sudoku-offline');
    await page.getByLabel('Language').selectOption('ms');
    await page.getByRole('button', { name: 'Tetapan', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Tetapan', exact: true }).click();
    await page
        .getByRole('dialog')
        .getByRole('combobox', { name: /Tahap teka-teki/ })
        .selectOption('0');
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '42/81');
    await page.getByRole('button', { name: 'Teka-teki baharu', exact: true }).click();
    assert.equal(await page.getByTestId('sudoku-hints').textContent(), '3/3');
    await page.setViewportSize({ width: 390, height: 664 });
    await verifyMobileMenu(page);
}
