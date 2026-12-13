import verifyCourses from './trial.test.mjs';
import assert from 'node:assert/strict';
export const playable = (page) => page.getByRole('button', { name: 'Left', exact: true });
export default async function verify({ page, browser, base, output }) {
    await verifyCourses({ page, output });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
        const touch = await context.newPage();
        await touch.goto(base + '/play/moon-skiff');
        await touch.getByTestId('appbar-account').tap();
        await touch.getByRole('combobox', { name: 'Language' }).selectOption('ms');
        await touch.getByTestId('app-sheet-close').tap();
        await touch.getByRole('button', { name: 'Atas', exact: true }).tap();
        assert.equal(await touch.getByTestId('skiff-moves').textContent(), '1');
        await touch.getByRole('button', { name: 'Mula semula', exact: true }).tap();
        assert.equal(await touch.getByTestId('skiff-moves').textContent(), '0');
        assert.ok(await touch.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await touch.screenshot({ path: output + '/moon-skiff-ms.png', fullPage: true });
    } finally {
        await context.close();
    }
}
