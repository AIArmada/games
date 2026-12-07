import assert from 'node:assert/strict';
import { solve } from './test-solver.mjs';

const cell = (page, index) => page.getByTestId('sudoku-cell-' + index);
const digit = (page, number) => page.getByTestId('sudoku-number-' + number);
const settingsButton = (page) => page.getByRole('button', { name: /^(Settings|Tetapan)$/ });
const closeButton = (page) => page.getByRole('button', { name: /^(Close|Tutup)$/ });
const levelSelect = (page) => page.getByLabel(/Puzzle level|Tahap teka-teki/);

async function boardValues(page) {
    await cell(page, 80).waitFor();
    return page
        .locator('[data-testid^="sudoku-cell-"]')
        .evaluateAll((elements) => elements.map((element) => Number(element.dataset.value)));
}

async function openSettings(page) {
    await settingsButton(page).click();
    await page.getByRole('dialog').waitFor();
}

async function chooseLevel(page, level) {
    await openSettings(page);
    await levelSelect(page).selectOption(String(level));
}

export async function playPuzzle(page, output, prefix) {
    const board = await boardValues(page);
    assert.equal(board.filter(Boolean).length, 42);
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '42/81');
    await page.waitForFunction(() => {
        const output = document.querySelector('[data-testid="sudoku-scene-stats"]');
        return output?.textContent?.includes('"calls"');
    });
    const stats = JSON.parse(await page.getByTestId('sudoku-scene-stats').textContent());
    assert.ok(stats.calls > 0 && stats.calls <= 140, 'instanced scene stays under 140 draw calls: ' + stats.calls);
    assert.ok(stats.triangles > 0 && stats.triangles <= 52000, 'scene triangles stay bounded: ' + stats.triangles);
    const solution = solve(board);
    const blank = board.indexOf(0);
    const given = board.findIndex(Boolean);
    await page.screenshot({ path: output + '/' + prefix + '-board.png', fullPage: true });
    await cell(page, given).click();
    assert.equal(await digit(page, 1).isDisabled(), true);
    await page.keyboard.press('Backspace');
    assert.equal(await cell(page, given).getAttribute('data-value'), String(board[given]));

    await cell(page, blank).click();
    const right = Math.min((blank % 9) + 1, 8) + Math.floor(blank / 9) * 9;
    await page.keyboard.press('ArrowRight');
    assert.equal(await cell(page, right).getAttribute('aria-pressed'), 'true');
    await cell(page, blank).click();
    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await digit(page, 2).click();
    await digit(page, 9).click();
    assert.equal(await cell(page, blank).getAttribute('data-notes'), '258');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await cell(page, blank).getAttribute('data-notes'), '2');
    await page.getByRole('button', { name: 'Notes', exact: true }).click();

    const peer = board.findIndex((value, index) => value && Math.floor(index / 9) === Math.floor(blank / 9));
    const wrong = peer >= 0 ? board[peer] : (solution[blank] % 9) + 1;
    await digit(page, wrong).click();
    await page.getByRole('button', { name: 'Check', exact: true }).click();
    assert.equal(await cell(page, blank).getAttribute('data-incorrect'), 'true');
    if (peer >= 0) assert.equal(await cell(page, blank).getAttribute('data-conflict'), 'true');
    await page.getByText('Check the highlighted tiles.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Erase', exact: true }).click();
    assert.equal(await cell(page, blank).getAttribute('data-value'), '0');

    const beforeHint = await boardValues(page);
    const hintButton = page.getByRole('button', { name: /^Hint / });
    await hintButton.click();
    await page.getByText(/Only \d can go here|can only go here/).waitFor();
    assert.deepEqual(await boardValues(page), beforeHint, 'the first hint click teaches without placing');
    await hintButton.click();
    const afterHint = await boardValues(page);
    const hinted = afterHint.findIndex((value, index) => value !== beforeHint[index]);
    assert.ok(hinted >= 0, 'the second hint click places a digit');
    assert.equal(afterHint[hinted], solution[hinted]);
    assert.equal(await page.getByTestId('sudoku-hints').textContent(), '2/3');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await cell(page, hinted).getAttribute('data-value'), '0');
    assert.equal(await page.getByTestId('sudoku-hints').textContent(), '2/3');

    const blanks = board.flatMap((value, index) => (value ? [] : [index]));
    for (const [step, index] of blanks.entries()) {
        await cell(page, index).click();
        await page.keyboard.press(String(solution[index]));
        if (step === 15) {
            await page.screenshot({ path: output + '/' + prefix + '-in-progress.png', fullPage: true });
        }
    }
    await page.getByText('Prism restored!', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '81/81');
    assert.equal(await page.getByTestId('sudoku-gardens').textContent(), '9/9');
    assert.deepEqual(await boardValues(page), solution);
    await page.screenshot({ path: output + '/' + prefix + '-victory.png', fullPage: true });
    assert.equal(await digit(page, 1).isDisabled(), true);
    await page.reload();
    await page.getByText('Prism restored!', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '81/81');
    assert.equal(await page.getByTestId('sudoku-gardens').textContent(), '9/9');
    await page.getByRole('button', { name: 'Discover another puzzle', exact: true }).click();
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '42/81');
    assert.equal(await page.getByTestId('sudoku-hints').textContent(), '3/3');

    await chooseLevel(page, 1);
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '35/81');
    await chooseLevel(page, 2);
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '28/81');
}

export default async function verify({ page, browser, base, output, errors }) {
    await playPuzzle(page, output, 'sudoku');
    const before = await boardValues(page);
    const blank = before.indexOf(0);
    await cell(page, blank).click();
    const hintButton = page.getByRole('button', { name: /^Hint / });
    await hintButton.click();
    await hintButton.click();
    const afterHint = await boardValues(page);
    const hinted = afterHint.findIndex((value, index) => value !== before[index]);
    assert.ok(hinted >= 0);
    const second = before.findIndex((value, index) => !value && index !== blank && index !== hinted);
    await cell(page, second).click();
    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await digit(page, 9).click();
    await page.getByTestId('sudoku-save-status').filter({ hasText: 'Progress saved on this device' }).waitFor();
    const edited = await boardValues(page);
    await page.reload();
    await page.getByTestId('sudoku-save-status').filter({ hasText: 'Puzzle resumed' }).waitFor();
    assert.deepEqual(await boardValues(page), edited);
    assert.equal(await cell(page, second).getAttribute('data-notes'), '256');
    assert.equal(await cell(page, second).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByRole('button', { name: 'Notes', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByTestId('sudoku-hints').textContent(), '2/3');
    assert.equal(await page.getByRole('button', { name: 'Undo', exact: true }).isDisabled(), true);
    await chooseLevel(page, 0);
    await page.getByRole('button', { name: 'Start new puzzle', exact: true }).click();
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '42/81');
    await page.evaluate(() => {
        localStorage.setItem('playroom.sudoku.checkpoint', '{malformed');
    });
    await page.reload();
    await page.getByTestId('sudoku-save-status').filter({ hasText: 'Progress saved on this device' }).waitFor();
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '42/81');
    assert.equal(await page.getByTestId('sudoku-hints').textContent(), '3/3');
    for (const obsoleteVersion of [true, false]) {
        await page.evaluate((oldVersion) => {
            const key = 'playroom.sudoku.checkpoint';
            const data = JSON.parse(localStorage.getItem(key));
            data.hints = 1;
            if (oldVersion) {
                data.version = 1;
                delete data.finished;
            } else {
                data.obsolete = true;
            }
            localStorage.setItem(key, JSON.stringify(data));
        }, obsoleteVersion);
        await page.reload();
        await page.getByTestId('sudoku-save-status').filter({ hasText: 'Progress saved on this device' }).waitFor();
        assert.equal(await page.getByTestId('sudoku-filled').textContent(), '42/81');
        assert.equal(await page.getByTestId('sudoku-hints').textContent(), '3/3');
    }
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        reducedMotion: 'reduce',
    });
    try {
        const mobile = await context.newPage();
        mobile.on('pageerror', (error) => errors.push(error.message));
        await mobile.addInitScript(() => {
            const writeLocal = localStorage.setItem.bind(localStorage);
            const writeSession = sessionStorage.setItem.bind(sessionStorage);
            Storage.prototype.setItem = function (key, value) {
                if (this === localStorage && key === 'playroom.sudoku.checkpoint') {
                    throw new DOMException('Storage blocked', 'SecurityError');
                }
                (this === localStorage ? writeLocal : writeSession)(key, value);
            };
        });
        await mobile.goto(base + '/play/sudoku');
        const board = await boardValues(mobile);
        await mobile
            .getByTestId('sudoku-save-status')
            .filter({ hasText: 'Progress is not saved in this browser' })
            .waitFor();
        await openSettings(mobile);
        await mobile.getByLabel('Graphics').selectOption('low');
        await closeButton(mobile).click();
        const blank = board.indexOf(0);
        await cell(mobile, blank).tap();
        await digit(mobile, solve(board)[blank]).tap();
        assert.equal(await cell(mobile, blank).getAttribute('data-value'), String(solve(board)[blank]));
        assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await mobile.screenshot({ path: output + '/sudoku-mobile.png', fullPage: true });
        await mobile.getByRole('link', { name: /All games/ }).click();
        await mobile.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
    } finally {
        await context.close();
    }
}
