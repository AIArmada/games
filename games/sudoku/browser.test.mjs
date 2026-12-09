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
    const nightStats = JSON.parse(await page.getByTestId('sudoku-night-stats').textContent());
    assert.equal(typeof nightStats.score, 'number');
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
    assert.equal(await cell(page, blank).innerText(), '', 'erased/undone tiles render empty, never a literal 0');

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

    const peers = (a, b) =>
        a !== b &&
        (Math.floor(a / 9) === Math.floor(b / 9) ||
            a % 9 === b % 9 ||
            (Math.floor(a / 27) === Math.floor(b / 27) && Math.floor((a % 9) / 3) === Math.floor((b % 9) / 3)));
    const candidates = (values, index) =>
        [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(
            (digit) => !values.some((value, other) => value === digit && peers(index, other)),
        );
    let target = null;
    for (let blankIndex = 0; blankIndex < 81 && !target; blankIndex++) {
        if (board[blankIndex]) continue;
        for (let peerIndex = 0; peerIndex < 81; peerIndex++) {
            const peerCandidates = candidates(board, peerIndex);
            if (
                !board[peerIndex] &&
                peers(blankIndex, peerIndex) &&
                peerCandidates.length === 2 &&
                peerCandidates.includes(solution[blankIndex])
            ) {
                target = { blank: blankIndex, peer: peerIndex };
                break;
            }
        }
    }
    assert.ok(target, 'a blank peer holds exactly two candidates, one being the placed solution digit');
    await cell(page, target.peer).click();
    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await digit(page, solution[target.blank]).click();
    const peerNote = String(1 << (solution[target.blank] - 1));
    assert.equal(await cell(page, target.peer).getAttribute('data-notes'), peerNote);
    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await cell(page, target.blank).click();
    await page.keyboard.press(String(solution[target.blank]));
    assert.equal(await cell(page, target.blank).getAttribute('data-value'), String(solution[target.blank]));
    assert.equal(
        await cell(page, target.peer).getAttribute('data-notes'),
        '0',
        'placement prunes the digit from peer notes',
    );
    assert.ok(Number(await page.getByTestId('sudoku-harmony').textContent()) > 0, 'a correct placement raises harmony');
    assert.equal(await cell(page, target.peer).getAttribute('data-ignited'), 'true');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await cell(page, target.blank).getAttribute('data-value'), '0');
    assert.equal(
        await cell(page, target.peer).getAttribute('data-notes'),
        peerNote,
        'one undo restores the pruned peer note',
    );
    await cell(page, target.blank).click();
    await page.keyboard.press('Shift+Digit2');
    await page.getByText('Showing homes for 2. Tap or sweep the glowing tiles.', { exact: true }).waitFor();
    await page.keyboard.press('Escape');

    const liveBeforeGarden = await boardValues(page);
    for (const index of [0, 1, 2, 9, 10, 11, 18, 19, 20]) {
        if (liveBeforeGarden[index] !== solution[index]) {
            await cell(page, index).click();
            await page.keyboard.press(String(solution[index]));
        }
    }
    await page.getByTestId('sudoku-celebration').waitFor({ timeout: 5000 });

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

async function verifyRushAndVision(page) {
    const timer = page.getByTestId('sudoku-rush');
    const harmony = page.getByTestId('sudoku-harmony');
    const gardens = page.getByTestId('sudoku-gardens');
    const remaining = async () => {
        const [minutes, seconds] = (await timer.textContent()).split(':').map(Number);
        return minutes * 60 + seconds;
    };
    await page.getByTestId('sudoku-mode-toggle-rush').click();
    await timer.waitFor();
    assert.equal(await page.getByTestId('sudoku-mode-toggle-rush').getAttribute('aria-pressed'), 'true');
    await page.addInitScript(() => {
        const key = 'sudoku-test-rush-seconds';
        const seconds = sessionStorage.getItem(key);
        if (seconds === null) return;
        sessionStorage.removeItem(key);
        const checkpointKey = 'playroom.sudoku.checkpoint';
        const data = JSON.parse(localStorage.getItem(checkpointKey));
        data.rushLeft = Number(seconds);
        localStorage.setItem(checkpointKey, JSON.stringify(data));
    });
    async function reloadWithTime(seconds) {
        await page.waitForFunction(() => {
            const raw = localStorage.getItem('playroom.sudoku.checkpoint');
            return raw && JSON.parse(raw).mode === 'rush';
        });
        await page.evaluate((value) => sessionStorage.setItem('sudoku-test-rush-seconds', String(value)), seconds);
        await page.reload();
        await timer.waitFor();
    }
    await reloadWithTime(90);
    assert.ok((await remaining()) <= 90);

    const board = await boardValues(page);
    const solution = solve(board);
    const blanks = board.flatMap((value, index) => (value ? [] : [index]));
    const hasTwin = (index) => blanks.some((other) => other !== index && solution[other] === solution[index]);
    const first = blanks.find(hasTwin);
    assert.notEqual(first, undefined);
    const second = blanks.find((index) => index !== first && solution[index] === solution[first]);
    const number = solution[first];
    await cell(page, first).click();
    await digit(page, number).hover();
    await page.mouse.down();
    try {
        const instruction = 'Showing homes for ' + number + '. Tap or sweep the glowing tiles.';
        await page.getByText(instruction, { exact: true }).waitFor();
    } finally {
        await page.mouse.up();
    }
    assert.deepEqual(await boardValues(page), board, 'long press activates vision without placing a digit');
    await cell(page, first).click();
    assert.equal(await cell(page, first).getAttribute('data-value'), String(number));
    await cell(page, board.findIndex(Boolean)).hover();
    await page.mouse.down();
    try {
        await cell(page, second).hover();
        assert.equal(await cell(page, second).getAttribute('data-value'), String(number), 'sweep places a valid digit');
    } finally {
        await page.mouse.up();
    }
    await page.keyboard.press('Escape');

    const live = await boardValues(page);
    const garden = Array.from({ length: 9 }, (_, index) => {
        const row = Math.floor(index / 3) * 3;
        const col = (index % 3) * 3;
        return Array.from({ length: 9 }, (_, offset) => (row + Math.floor(offset / 3)) * 9 + col + (offset % 3));
    }).find((unit) => unit.some((index) => !live[index]));
    assert.ok(garden);
    const empty = garden.filter((index) => !live[index]);
    for (const index of empty.slice(0, -1)) {
        await cell(page, index).click();
        await page.keyboard.press(String(solution[index]));
    }
    const last = empty.at(-1);
    await cell(page, last).click();
    const gardensBefore = Number((await gardens.textContent()).split('/')[0]);
    const start = performance.now();
    const beforeBonus = await remaining();
    assert.ok(beforeBonus > 0 && beforeBonus <= 90);
    await page.keyboard.press(String(solution[last]));
    await gardens.filter({ hasText: new RegExp('^' + (gardensBefore + 1) + '/9{ page, browser, base, output, errors }) {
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
    await verifyRushAndVision(page);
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
        assert.equal(await mobile.evaluate(() => scrollY), 0);
        const firstCell = await cell(mobile, 0).boundingBox();
        assert.ok(firstCell, 'sudoku-cell-0 has a bounding box');
        assert.ok(firstCell.y >= 0, 'sudoku-cell-0 starts within the viewport');
        assert.ok(firstCell.height >= 32, 'mobile tiles stay thumb-sized at 390px: ' + firstCell.height);
        const lastCell = await cell(mobile, 80).boundingBox();
        assert.ok(lastCell, 'sudoku-cell-80 has a bounding box');
        assert.ok(
            lastCell.y + lastCell.height <= 844,
            'sudoku-cell-80 ends within the 390x844 viewport without scrolling',
        );
        const digit9Box = await digit(mobile, 9).boundingBox();
        assert.ok(digit9Box, 'sudoku-number-9 has a bounding box');
        assert.ok(digit9Box.y >= 0, 'sudoku-number-9 starts within the viewport');
        assert.ok(digit9Box.y + digit9Box.height <= 844, 'sudoku-number-9 ends within the viewport without scrolling');
        assert.ok(
            lastCell.y + lastCell.height <= digit9Box.y,
            'sudoku-cell-80 ends above sudoku-number-9 (board does not overlap the digit tray)',
        );
        const modeToggleRestoreBox = await mobile.getByTestId('sudoku-mode-toggle-restore').boundingBox();
        assert.ok(modeToggleRestoreBox, 'sudoku-mode-toggle-restore has a bounding box');
        assert.ok(
            lastCell.y + lastCell.height <= modeToggleRestoreBox.y,
            'sudoku-cell-80 ends above sudoku-mode-toggle-restore (board does not overlap the tray top)',
        );
        assert.ok(await mobile.getByTestId('appbar-account').isVisible(), 'appbar-account is visible on mobile');
        const notesBox = await mobile.getByRole('button', { name: 'Notes', exact: true }).boundingBox();
        assert.ok(notesBox, 'Notes button has a bounding box');
        assert.ok(notesBox.y >= 0, 'Notes button starts within the viewport');
        assert.ok(notesBox.y + notesBox.height <= 844, 'Notes button ends within the viewport without scrolling');
        await mobile.getByTestId('appbar-account').click();
        await mobile.getByRole('dialog').waitFor();
        assert.ok(await cell(mobile, 0).boundingBox(), 'sudoku-cell-0 remains mounted while the account sheet is open');
        await mobile.getByTestId('app-sheet-close').click();
        await mobile.getByRole('dialog').waitFor({ state: 'hidden', timeout: 5000 });
        await mobile.getByTestId('appbar-info').click();
        await mobile.getByRole('dialog').waitFor();
        await mobile.keyboard.press('Escape');
        await mobile.getByRole('dialog').waitFor({ state: 'hidden', timeout: 5000 });
        await openSettings(mobile);
        const sound = mobile.getByLabel('Sound');
        const soundOn = await sound.isChecked();
        await sound.click();
        assert.equal(await sound.isChecked(), !soundOn);
        await closeButton(mobile).click();
        const blank = board.indexOf(0);
        await cell(mobile, blank).tap();
        await digit(mobile, solve(board)[blank]).tap();
        assert.equal(await cell(mobile, blank).getAttribute('data-value'), String(solve(board)[blank]));
        assert.equal(
            await mobile.evaluate(() => JSON.parse(localStorage.getItem('playroom.sudoku.preferences'))?.coachSeen),
            true,
            'first placement dismisses the coach',
        );
        assert.ok(
            !(await mobile.getByRole('status').innerText()).includes('Pick a tile'),
            'notice strip no longer shows the coach instruction after the first placement',
        );
        assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await mobile.screenshot({ path: output + '/sudoku-mobile.png', fullPage: true });
        await mobile.getByRole('link', { name: /All games/ }).click();
        await mobile.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
    } finally {
        await context.close();
    }
    const toolbarContext = await browser.newContext({
        viewport: { width: 390, height: 664 },
        isMobile: true,
        hasTouch: true,
        reducedMotion: 'reduce',
    });
    try {
        const toolbar = await toolbarContext.newPage();
        toolbar.on('pageerror', (error) => errors.push(error.message));
        await toolbar.goto(base + '/play/sudoku');
        const board = await boardValues(toolbar);
        assert.ok(await toolbar.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const lastCell = await cell(toolbar, 80).boundingBox();
        assert.ok(lastCell, 'sudoku-cell-80 has a bounding box');
        const digit9Box = await digit(toolbar, 9).boundingBox();
        assert.ok(digit9Box, 'sudoku-number-9 has a bounding box');
        assert.ok(
            lastCell.y + lastCell.height <= digit9Box.y,
            'sudoku-cell-80 ends above sudoku-number-9 (board does not overlap the digit tray) at 390x664',
        );
        const modeToggleRestoreBox = await toolbar.getByTestId('sudoku-mode-toggle-restore').boundingBox();
        assert.ok(modeToggleRestoreBox, 'sudoku-mode-toggle-restore has a bounding box');
        assert.ok(
            lastCell.y + lastCell.height <= modeToggleRestoreBox.y,
            'sudoku-cell-80 ends above sudoku-mode-toggle-restore (board does not overlap the tray top) at 390x664',
        );
        const blank = board.indexOf(0);
        const solution = solve(board);
        await cell(toolbar, blank).tap();
        await digit(toolbar, solution[blank]).tap();
        assert.equal(await cell(toolbar, blank).getAttribute('data-value'), String(solution[blank]));
    } finally {
        await toolbarContext.close();
    }
    const compactContext = await browser.newContext({
        viewport: { width: 320, height: 568 },
        isMobile: true,
        hasTouch: true,
        reducedMotion: 'reduce',
    });
    try {
        const compact = await compactContext.newPage();
        compact.on('pageerror', (error) => errors.push(error.message));
        await compact.goto(base + '/play/sudoku');
        const board = await boardValues(compact);
        assert.ok(await compact.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await cell(compact, 0).tap();
        assert.ok(
            (await cell(compact, 0).getAttribute('aria-pressed')) === 'true' ||
                (await cell(compact, 0).getAttribute('data-selected')) === 'true',
        );
        const blank = board.indexOf(0);
        const solution = solve(board);
        await cell(compact, blank).tap();
        await digit(compact, solution[blank]).tap();
        assert.equal(await cell(compact, blank).getAttribute('data-value'), String(solution[blank]));
    } finally {
        await compactContext.close();
    }
}
) }).waitFor();
    const afterBonus = await remaining();
    const elapsedSeconds = Math.ceil((performance.now() - start) / 1000) + 1;
    assert.ok(afterBonus > beforeBonus, 'garden completion extends the countdown');
    assert.ok(afterBonus <= beforeBonus + 15 && afterBonus >= beforeBonus + 15 - elapsedSeconds);

    const savedBoard = await boardValues(page);
    const savedHarmony = await harmony.textContent();
    assert.ok(Number(savedHarmony) > 0);
    await page.waitForFunction(
        ({ values, score }) => {
            const data = JSON.parse(localStorage.getItem('playroom.sudoku.checkpoint'));
            return data.score === score && data.cells.every(([value], index) => value === values[index]);
        },
        { values: savedBoard, score: Number(savedHarmony) },
    );
    await reloadWithTime(2);
    const finishCalm = page.getByRole('button', { name: 'Finish calmly', exact: true });
    await finishCalm.waitFor({ timeout: 10000 });
    assert.equal(await timer.textContent(), '00:00');
    assert.deepEqual(await boardValues(page), savedBoard);
    assert.equal(await harmony.textContent(), savedHarmony);
    assert.ok(await digit(page, 1).isDisabled(), 'expiry blocks placement until calm continuation');
    await finishCalm.click();
    await timer.waitFor({ state: 'hidden' });
    assert.equal(await page.getByTestId('sudoku-mode-toggle-restore').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await boardValues(page), savedBoard, 'calm continuation preserves the puzzle');
    assert.equal(await harmony.textContent(), savedHarmony);
    const next = savedBoard.indexOf(0);
    assert.ok(next >= 0);
    await cell(page, next).click();
    await page.keyboard.press(String(solution[next]));
    assert.equal(await cell(page, next).getAttribute('data-value'), String(solution[next]));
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
    await verifyRushAndVision(page);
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
        assert.equal(await mobile.evaluate(() => scrollY), 0);
        const firstCell = await cell(mobile, 0).boundingBox();
        assert.ok(firstCell, 'sudoku-cell-0 has a bounding box');
        assert.ok(firstCell.y >= 0, 'sudoku-cell-0 starts within the viewport');
        assert.ok(firstCell.height >= 32, 'mobile tiles stay thumb-sized at 390px: ' + firstCell.height);
        const lastCell = await cell(mobile, 80).boundingBox();
        assert.ok(lastCell, 'sudoku-cell-80 has a bounding box');
        assert.ok(
            lastCell.y + lastCell.height <= 844,
            'sudoku-cell-80 ends within the 390x844 viewport without scrolling',
        );
        const digit9Box = await digit(mobile, 9).boundingBox();
        assert.ok(digit9Box, 'sudoku-number-9 has a bounding box');
        assert.ok(digit9Box.y >= 0, 'sudoku-number-9 starts within the viewport');
        assert.ok(digit9Box.y + digit9Box.height <= 844, 'sudoku-number-9 ends within the viewport without scrolling');
        assert.ok(
            lastCell.y + lastCell.height <= digit9Box.y,
            'sudoku-cell-80 ends above sudoku-number-9 (board does not overlap the digit tray)',
        );
        const modeToggleRestoreBox = await mobile.getByTestId('sudoku-mode-toggle-restore').boundingBox();
        assert.ok(modeToggleRestoreBox, 'sudoku-mode-toggle-restore has a bounding box');
        assert.ok(
            lastCell.y + lastCell.height <= modeToggleRestoreBox.y,
            'sudoku-cell-80 ends above sudoku-mode-toggle-restore (board does not overlap the tray top)',
        );
        assert.ok(await mobile.getByTestId('appbar-account').isVisible(), 'appbar-account is visible on mobile');
        const notesBox = await mobile.getByRole('button', { name: 'Notes', exact: true }).boundingBox();
        assert.ok(notesBox, 'Notes button has a bounding box');
        assert.ok(notesBox.y >= 0, 'Notes button starts within the viewport');
        assert.ok(notesBox.y + notesBox.height <= 844, 'Notes button ends within the viewport without scrolling');
        await mobile.getByTestId('appbar-account').click();
        await mobile.getByRole('dialog').waitFor();
        assert.ok(await cell(mobile, 0).boundingBox(), 'sudoku-cell-0 remains mounted while the account sheet is open');
        await mobile.getByTestId('app-sheet-close').click();
        await mobile.getByRole('dialog').waitFor({ state: 'hidden', timeout: 5000 });
        await mobile.getByTestId('appbar-info').click();
        await mobile.getByRole('dialog').waitFor();
        await mobile.keyboard.press('Escape');
        await mobile.getByRole('dialog').waitFor({ state: 'hidden', timeout: 5000 });
        await openSettings(mobile);
        const sound = mobile.getByLabel('Sound');
        const soundOn = await sound.isChecked();
        await sound.click();
        assert.equal(await sound.isChecked(), !soundOn);
        await closeButton(mobile).click();
        const blank = board.indexOf(0);
        await cell(mobile, blank).tap();
        await digit(mobile, solve(board)[blank]).tap();
        assert.equal(await cell(mobile, blank).getAttribute('data-value'), String(solve(board)[blank]));
        assert.equal(
            await mobile.evaluate(() => JSON.parse(localStorage.getItem('playroom.sudoku.preferences'))?.coachSeen),
            true,
            'first placement dismisses the coach',
        );
        assert.ok(
            !(await mobile.getByRole('status').innerText()).includes('Pick a tile'),
            'notice strip no longer shows the coach instruction after the first placement',
        );
        assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await mobile.screenshot({ path: output + '/sudoku-mobile.png', fullPage: true });
        await mobile.getByRole('link', { name: /All games/ }).click();
        await mobile.getByRole('heading', { name: 'Good times. For everyone.' }).waitFor();
    } finally {
        await context.close();
    }
    const toolbarContext = await browser.newContext({
        viewport: { width: 390, height: 664 },
        isMobile: true,
        hasTouch: true,
        reducedMotion: 'reduce',
    });
    try {
        const toolbar = await toolbarContext.newPage();
        toolbar.on('pageerror', (error) => errors.push(error.message));
        await toolbar.goto(base + '/play/sudoku');
        const board = await boardValues(toolbar);
        assert.ok(await toolbar.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const lastCell = await cell(toolbar, 80).boundingBox();
        assert.ok(lastCell, 'sudoku-cell-80 has a bounding box');
        const digit9Box = await digit(toolbar, 9).boundingBox();
        assert.ok(digit9Box, 'sudoku-number-9 has a bounding box');
        assert.ok(
            lastCell.y + lastCell.height <= digit9Box.y,
            'sudoku-cell-80 ends above sudoku-number-9 (board does not overlap the digit tray) at 390x664',
        );
        const modeToggleRestoreBox = await toolbar.getByTestId('sudoku-mode-toggle-restore').boundingBox();
        assert.ok(modeToggleRestoreBox, 'sudoku-mode-toggle-restore has a bounding box');
        assert.ok(
            lastCell.y + lastCell.height <= modeToggleRestoreBox.y,
            'sudoku-cell-80 ends above sudoku-mode-toggle-restore (board does not overlap the tray top) at 390x664',
        );
        const blank = board.indexOf(0);
        const solution = solve(board);
        await cell(toolbar, blank).tap();
        await digit(toolbar, solution[blank]).tap();
        assert.equal(await cell(toolbar, blank).getAttribute('data-value'), String(solution[blank]));
    } finally {
        await toolbarContext.close();
    }
    const compactContext = await browser.newContext({
        viewport: { width: 320, height: 568 },
        isMobile: true,
        hasTouch: true,
        reducedMotion: 'reduce',
    });
    try {
        const compact = await compactContext.newPage();
        compact.on('pageerror', (error) => errors.push(error.message));
        await compact.goto(base + '/play/sudoku');
        const board = await boardValues(compact);
        assert.ok(await compact.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await cell(compact, 0).tap();
        assert.ok(
            (await cell(compact, 0).getAttribute('aria-pressed')) === 'true' ||
                (await cell(compact, 0).getAttribute('data-selected')) === 'true',
        );
        const blank = board.indexOf(0);
        const solution = solve(board);
        await cell(compact, blank).tap();
        await digit(compact, solution[blank]).tap();
        assert.equal(await cell(compact, blank).getAttribute('data-value'), String(solution[blank]));
    } finally {
        await compactContext.close();
    }
}
