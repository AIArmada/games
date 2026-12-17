import assert from 'node:assert/strict';
import { solve } from './test-solver.mjs';

const cell = (page, index) => page.getByTestId('sudoku-cell-' + index);
const digit = (page, number) => page.getByTestId('sudoku-number-' + number);
const settingsButton = (page) => page.getByRole('button', { name: /^(Settings|Tetapan)$/ });
const closeButton = (page) => page.getByRole('button', { name: /^(Close|Tutup)$/ });
const levelSelect = (page) => page.getByRole('combobox', { name: /Puzzle level|Tahap teka-teki/ });

async function boardValues(page) {
    await cell(page, 80).waitFor();
    await page.locator('[data-testid^="sudoku-cell-"][data-given="true"]').first().waitFor();
    return page
        .locator('[data-testid^="sudoku-cell-"]')
        .evaluateAll((elements) => elements.map((element) => Number(element.dataset.value)));
}

async function openSettings(page) {
    const menu = page.getByTestId('appbar-game-menu');
    if (await menu.isVisible()) {
        await menu.click();
        await page
            .getByRole('dialog')
            .getByRole('button', { name: /^(Settings|Tetapan)$/ })
            .click();
    } else {
        await settingsButton(page).click();
    }
    await page.getByRole('dialog').waitFor();
}

export async function verifyMobileMenu(page) {
    const menu = page.getByTestId('appbar-game-menu');
    await menu.waitFor();
    const before = await boardValues(page);
    await menu.click();
    await page.getByRole('dialog').waitFor();
    const triggerContext = await menu.evaluate((trigger) => ({
        appbar: trigger.closest('.glass-appbar') != null,
        secondary: trigger.classList.contains('glass-action-secondary'),
    }));
    assert.ok(
        triggerContext.appbar || triggerContext.secondary,
        'Game menu trigger must be in a recognized appbar or secondary context',
    );
    const triggerIcon = await menu.locator('svg').evaluate((icon) => {
        const style = getComputedStyle(icon);
        return { color: style.color, stroke: style.stroke };
    });
    const expectedTriggerColor = triggerContext.appbar ? 'rgb(255, 255, 255)' : 'rgb(10, 74, 66)';
    assert.equal(triggerIcon.color, expectedTriggerColor);
    assert.equal(triggerIcon.stroke, expectedTriggerColor);
    const itemIconColor = await page
        .getByRole('dialog')
        .getByRole('button', { name: /^(Settings|Tetapan)$/ })
        .locator('svg')
        .evaluate((icon) => getComputedStyle(icon).color);
    assert.equal(itemIconColor, 'rgb(11, 79, 71)');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'appbar-game-menu');
    await openSettings(page);
    const settings = page.getByRole('dialog');
    await page.waitForFunction(() => document.activeElement?.closest('[role="dialog"]') != null);
    for (let step = 0; step < 8; step++) {
        await page.keyboard.press('Tab');
        assert.ok(
            await settings.evaluate((element) => element.contains(document.activeElement)),
            'Settings traps focus',
        );
    }
    await closeButton(page).click();
    await settings.waitFor({ state: 'hidden' });
    await menu.click();
    await page
        .getByRole('dialog')
        .getByRole('button', { name: /^(Pause|Jeda)$/ })
        .click();
    await page.getByText(/^(Paused|Dijeda)$/).waitFor();
    await menu.click();
    await page
        .getByRole('dialog')
        .getByRole('button', { name: /^(Resume|Sambung)$/ })
        .click();
    await page.getByText(/^(Paused|Dijeda)$/).waitFor({ state: 'hidden' });
    assert.deepEqual(await boardValues(page), before, 'game menu actions preserve the puzzle');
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
    if (peer >= 0) assert.equal(await cell(page, peer).getAttribute('data-highlighted'), 'true');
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
    const sameGiven = board.findIndex((value) => value === solution[target.blank]);
    assert.ok(sameGiven >= 0, 'a given tile holds the keyboard-placed digit');
    assert.equal(
        await cell(page, sameGiven).getAttribute('data-highlighted'),
        'true',
        'entering a digit highlights every tile with that digit',
    );
    assert.equal(
        await cell(page, target.peer).getAttribute('data-notes'),
        '0',
        'placement prunes the digit from peer notes',
    );
    assert.ok(Number(await page.getByTestId('sudoku-harmony').textContent()) > 0, 'a correct placement raises harmony');
    assert.equal(await cell(page, target.peer).getAttribute('data-ignited'), 'true');
    assert.equal(await cell(page, target.blank).getAttribute('data-selected'), 'true');
    const selectedCue = await cell(page, target.blank).evaluate((element) => getComputedStyle(element).boxShadow);
    assert.equal(
        selectedCue,
        'rgba(69, 26, 3, 0.95) 0px 0px 0px 3px inset, rgba(251, 191, 36, 0.95) 0px 0px 0px 5px inset',
        'selected tile keeps its exact crisp 3px/5px inset ring while highlighted',
    );
    const highlightedCue = await cell(page, sameGiven).evaluate((element) => {
        const style = getComputedStyle(element);
        return { boxShadow: style.boxShadow, backgroundImage: style.backgroundImage };
    });
    assert.equal(
        highlightedCue.boxShadow,
        'rgba(146, 64, 14, 0.9) 0px 0px 0px 2px inset',
        'highlighted given tile keeps its exact crisp 2px dark-amber inset ring',
    );
    assert.ok(
        highlightedCue.backgroundImage.includes('rgb(251, 191, 36)') &&
            highlightedCue.backgroundImage.includes('rgb(249, 115, 22)'),
        'highlighted given tile keeps the amber-to-orange background',
    );
    const ordinaryGiven = board.findIndex((value) => Boolean(value) && value !== solution[target.blank]);
    assert.ok(ordinaryGiven >= 0, 'an ordinary given tile exists for comparison');
    assert.equal(await cell(page, ordinaryGiven).getAttribute('data-highlighted'), 'false');
    const ordinaryCue = await cell(page, ordinaryGiven).evaluate((element) => {
        const style = getComputedStyle(element);
        return { boxShadow: style.boxShadow, backgroundImage: style.backgroundImage };
    });
    assert.notEqual(ordinaryCue.boxShadow, highlightedCue.boxShadow, 'ordinary given shadow differs from highlighted');
    assert.notEqual(
        ordinaryCue.backgroundImage,
        highlightedCue.backgroundImage,
        'ordinary given background differs from highlighted',
    );
    assert.equal(
        await page
            .getByTestId('sudoku-ignited-marker-' + target.peer)
            .evaluate((element) => getComputedStyle(element).animationName),
        'none',
        'persistent ignited marker is static',
    );
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await cell(page, target.blank).getAttribute('data-value'), '0');
    assert.equal(
        await cell(page, target.peer).getAttribute('data-notes'),
        peerNote,
        'one undo restores the pruned peer note',
    );
    const liveBeforeConflict = await boardValues(page);
    const conflictBlanks = liveBeforeConflict.flatMap((value, index) =>
        !value && index !== target.blank && index !== target.peer ? [index] : [],
    );
    let conflictPair = null;
    for (const first of conflictBlanks) {
        for (const second of conflictBlanks) {
            if (second <= first || !peers(first, second)) continue;
            for (let digitValue = 1; digitValue <= 9 && !conflictPair; digitValue++) {
                if (
                    digitValue !== solution[first] &&
                    digitValue !== solution[second] &&
                    liveBeforeConflict.some((value, index) => value === digitValue && peers(first, index))
                ) {
                    conflictPair = { first, second, digit: digitValue };
                }
            }
            if (conflictPair) break;
        }
        if (conflictPair) break;
    }
    assert.ok(conflictPair, 'two peer blanks share a digit that conflicts with a given peer');
    await cell(page, conflictPair.first).click();
    await page.keyboard.press(String(conflictPair.digit));
    assert.equal(
        await cell(page, conflictPair.first).getAttribute('data-conflict'),
        'true',
        'first wrong placement conflicts with the given peer',
    );
    const conflictStyleBefore = await cell(page, conflictPair.first).evaluate((element) => {
        const style = getComputedStyle(element);
        return { backgroundImage: style.backgroundImage, color: style.color };
    });
    assert.ok(
        conflictStyleBefore.backgroundImage !== '' && conflictStyleBefore.backgroundImage !== 'none',
        'conflicting tile has a nonempty gradient before the second placement',
    );
    const conflictHatchBefore = cell(page, conflictPair.first).locator('svg');
    assert.equal(await conflictHatchBefore.count(), 1, 'conflicting tile has its hatch before the second placement');
    assert.equal(await conflictHatchBefore.getAttribute('aria-hidden'), 'true');
    await cell(page, conflictPair.second).click();
    await page.keyboard.press(String(conflictPair.digit));
    assert.equal(await cell(page, conflictPair.first).getAttribute('data-value'), String(conflictPair.digit));
    assert.equal(await cell(page, conflictPair.first).getAttribute('data-conflict'), 'true');
    assert.equal(await cell(page, conflictPair.first).getAttribute('data-highlighted'), 'true');
    assert.equal(await cell(page, conflictPair.first).getAttribute('data-selected'), 'false');
    assert.equal(await cell(page, conflictPair.second).getAttribute('data-conflict'), 'true');
    const conflictCue = await cell(page, conflictPair.first).evaluate((element) => {
        const style = getComputedStyle(element);
        return { boxShadow: style.boxShadow, backgroundImage: style.backgroundImage, color: style.color };
    });
    assert.equal(
        conflictCue.boxShadow,
        'rgba(251, 191, 36, 0.95) 0px 0px 0px 2px inset',
        'nonselected conflicting highlighted tile keeps its exact crisp amber inset accent',
    );
    assert.equal(
        conflictCue.backgroundImage,
        conflictStyleBefore.backgroundImage,
        'nonselected conflicting highlighted tile retains exactly the conflict gradient',
    );
    assert.equal(conflictCue.color, conflictStyleBefore.color, 'conflicting highlighted tile retains its text color');
    assert.notEqual(
        conflictCue.backgroundImage,
        highlightedCue.backgroundImage,
        'conflict gradient is distinct from the highlighted amber gradient',
    );
    assert.notEqual(
        conflictCue.backgroundImage,
        ordinaryCue.backgroundImage,
        'conflict gradient is distinct from the ordinary given gradient',
    );
    const conflictHatch = cell(page, conflictPair.first).locator('svg');
    assert.equal(await conflictHatch.count(), 1, 'conflicting highlighted tile keeps its hatch');
    assert.equal(await conflictHatch.getAttribute('aria-hidden'), 'true');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.deepEqual(await boardValues(page), liveBeforeConflict, 'undo restores both conflicting placements');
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
        assert.equal(await cell(page, first).getAttribute('data-selected'), 'true');
        assert.equal(await cell(page, first).getAttribute('data-value'), '0');
        assert.equal(
            await cell(page, first).evaluate((element) => getComputedStyle(element).boxShadow),
            'rgba(69, 26, 3, 0.95) 0px 0px 0px 3px inset, rgba(251, 191, 36, 0.95) 0px 0px 0px 5px inset, rgba(103, 232, 249, 0.95) 0px 0px 0px 7px inset',
            'selected vision home keeps the selected ring plus the exact 7px cyan layer',
        );
        assert.equal(await cell(page, second).getAttribute('data-selected'), 'false');
        assert.equal(await cell(page, second).getAttribute('data-value'), '0');
        const secondIgnited = (await cell(page, second).getAttribute('data-ignited')) === 'true';
        assert.equal(
            await cell(page, second).evaluate((element) => getComputedStyle(element).boxShadow),
            secondIgnited
                ? 'rgba(251, 191, 36, 0.95) 0px 0px 0px 2px inset, rgba(103, 232, 249, 0.95) 0px 0px 0px 4px inset'
                : 'rgba(103, 232, 249, 0.95) 0px 0px 0px 2px inset',
            'nonselected vision home keeps its exact cyan inset cue',
        );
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
    await gardens.filter({ hasText: new RegExp('^' + (gardensBefore + 1) + '/9$') }).waitFor();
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

export const playable = (page) => page.locator('[data-testid^="sudoku-cell-"][data-given="false"]').first();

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
    const confirmation = page.getByRole('alertdialog');
    await confirmation.waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'sudoku-confirm-cancel');
    await page.keyboard.press('Escape');
    await confirmation.waitFor({ state: 'hidden' });
    assert.deepEqual(await boardValues(page), edited, 'Escape preserves the current puzzle');
    await chooseLevel(page, 0);
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.deepEqual(await boardValues(page), edited, 'Cancel preserves the current puzzle');
    await chooseLevel(page, 0);
    await confirmation.getByRole('button', { name: 'Start new puzzle', exact: true }).click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await page.getByTestId('sudoku-filled').textContent(), '42/81');
    await verifyRushAndVision(page);
    await page.addInitScript(() => {
        const marker = 'sudoku-test-invalid-checkpoint';
        const kind = sessionStorage.getItem(marker);
        if (kind === null) return;
        sessionStorage.removeItem(marker);
        const key = 'playroom.sudoku.checkpoint';
        if (kind === 'malformed') {
            localStorage.setItem(key, '{malformed');
            return;
        }
        const data = JSON.parse(localStorage.getItem(key));
        data.hints = 1;
        if (kind === 'obsolete-version') {
            data.version = 1;
            delete data.finished;
        } else {
            data.obsolete = true;
        }
        localStorage.setItem(key, JSON.stringify(data));
    });
    for (const kind of ['malformed', 'obsolete-version', 'unknown-field']) {
        await page.evaluate((value) => sessionStorage.setItem('sudoku-test-invalid-checkpoint', value), kind);
        await page.reload();
        await page.getByTestId('sudoku-save-status').filter({ hasText: 'Progress saved on this device' }).waitFor();
        assert.equal(await page.getByTestId('sudoku-filled').textContent(), '42/81');
        assert.equal(await page.getByTestId('sudoku-hints').textContent(), '3/3');
    }
    for (const [width, height] of [
        [1440, 900],
        [1280, 720],
        [900, 700],
    ]) {
        const desktopContext = await browser.newContext({
            viewport: { width, height },
            reducedMotion: 'reduce',
        });
        try {
            const desktop = await desktopContext.newPage();
            desktop.on('pageerror', (error) => errors.push(error.message));
            await desktop.goto(base + '/play/sudoku');
            await boardValues(desktop);
            await desktop.evaluate(() => document.fonts.ready);
            await desktop.waitForFunction(
                () => {
                    const last = document.querySelector('[data-testid="sudoku-cell-80"]');
                    const section = last?.closest('section');
                    return (
                        section &&
                        last &&
                        last.getBoundingClientRect().bottom <= section.getBoundingClientRect().bottom - 2
                    );
                },
                null,
                { timeout: 5000 },
            );
            const sectionRect = await desktop.evaluate(() => {
                const rect = document
                    .querySelector('[data-testid="sudoku-cell-0"]')
                    .closest('section')
                    .getBoundingClientRect();
                return { x: rect.x, y: rect.y, width: rect.width, bottom: rect.bottom };
            });
            assert.ok(
                sectionRect.width === width && sectionRect.x === 0,
                'desktop section spans the full width under the app bar at ' + width + 'x' + height,
            );
            const firstCell = await cell(desktop, 0).boundingBox();
            const lastCell = await cell(desktop, 80).boundingBox();
            assert.ok(firstCell && lastCell, 'desktop board cells have bounding boxes');
            assert.ok(firstCell.y >= 0, 'desktop board starts within the viewport at ' + width + 'x' + height);
            assert.ok(
                lastCell.y + lastCell.height <= sectionRect.bottom - 2,
                'desktop board ends inside the section at ' + width + 'x' + height,
            );
            const digit9Box = await digit(desktop, 9).boundingBox();
            assert.ok(digit9Box, 'sudoku-number-9 has a bounding box');
            assert.ok(digit9Box.width >= 60, 'desktop number pad buttons stay wide at ' + width + 'x' + height);
            assert.ok(
                digit9Box.x + digit9Box.width <= width,
                'desktop right panel fits within the viewport width at ' + width + 'x' + height,
            );
            const filledBox = await desktop.getByTestId('sudoku-filled').boundingBox();
            assert.ok(filledBox, 'sudoku-filled has a bounding box');
            assert.ok(
                filledBox.x > lastCell.x + lastCell.width,
                'desktop HUD stats sit in the right panel beside the board at ' + width + 'x' + height,
            );
            assert.ok(
                filledBox.y < digit9Box.y,
                'desktop HUD stats sit above the number pad in the right panel at ' + width + 'x' + height,
            );
            assert.equal(
                await desktop.getByRole('button', { name: /^(Settings|Tetapan)$/ }).count(),
                0,
                'no in-game settings gear on desktop; the app-bar game menu owns Settings',
            );
            assert.ok(
                await desktop.getByTestId('appbar-game-menu').isVisible(),
                'app-bar game menu is visible on desktop at ' + width + 'x' + height,
            );
            await desktop.mouse.move(firstCell.x + firstCell.width / 2, firstCell.y + firstCell.height / 2);
            await desktop.mouse.wheel(0, 600);
            await desktop.waitForFunction(() => window.scrollY > 0, null, { timeout: 5000 });
            await desktop.evaluate(() => window.scrollTo(0, 0));
            const stageBox = await desktop.getByTestId('sudoku-stage').boundingBox();
            const digit1Box = await digit(desktop, 1).boundingBox();
            assert.ok(stageBox && digit1Box, 'stage and pad have bounding boxes');
            assert.ok(
                digit1Box.x > lastCell.x + lastCell.width,
                'desktop pad sits beside the board at ' + width + 'x' + height,
            );
            assert.ok(
                firstCell.x >= stageBox.x && lastCell.x + lastCell.width <= stageBox.x + stageBox.width,
                'desktop board sits inside its stage column at ' + width + 'x' + height,
            );
            const lastNow = await cell(desktop, 80).boundingBox();
            assert.ok(lastNow, 'sudoku-cell-80 has a bounding box after scrolling back');
            assert.ok(
                lastNow.y + lastNow.height <= height,
                'desktop whole board fits within the viewport height at ' + width + 'x' + height,
            );
            assert.ok(
                lastNow.y + lastNow.height >= height - 180,
                'desktop board uses the available viewport height at ' + width + 'x' + height,
            );
            assert.ok(
                digit9Box.y + digit9Box.height <= height,
                'desktop number pad ends within the viewport at ' + width + 'x' + height,
            );
            const master = desktop.getByTestId('sudoku-difficulty-2');
            assert.ok(await master.isVisible(), 'desktop difficulty pills are visible');
            await master.click();
            await desktop.getByTestId('sudoku-filled').filter({ hasText: '28/81' }).waitFor();
            await desktop.getByTestId('sudoku-difficulty-0').click();
            await desktop.getByTestId('sudoku-filled').filter({ hasText: '42/81' }).waitFor();
            await openSettings(desktop);
            await closeButton(desktop).click();
            await desktop.getByRole('dialog').waitFor({ state: 'hidden' });
        } finally {
            await desktopContext.close();
        }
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
        await verifyMobileMenu(mobile);
        const notesBox = await mobile.getByRole('button', { name: 'Notes', exact: true }).boundingBox();
        assert.ok(notesBox, 'Notes button has a bounding box');
        assert.ok(notesBox.y >= 0, 'Notes button starts within the viewport');
        assert.ok(notesBox.y + notesBox.height <= 844, 'Notes button ends within the viewport without scrolling');
        await mobile.getByTestId('appbar-account').click();
        await mobile.getByRole('dialog').waitFor();
        assert.ok(await cell(mobile, 0).boundingBox(), 'sudoku-cell-0 remains mounted while the account sheet is open');
        await mobile.getByTestId('app-sheet-close').click();
        await mobile.getByRole('dialog').waitFor({ state: 'hidden', timeout: 5000 });
        await mobile.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'appbar-account');
        await mobile.getByTestId('appbar-leaderboard').click();
        await mobile.getByRole('dialog').waitFor();
        await mobile.keyboard.press('Escape');
        await mobile.getByRole('dialog').waitFor({ state: 'hidden', timeout: 5000 });
        await mobile.waitForFunction(
            () => document.activeElement?.getAttribute('data-testid') === 'appbar-leaderboard',
        );
        await mobile.getByTestId('appbar-info').click();
        await mobile.getByRole('dialog').waitFor();
        await mobile.keyboard.press('Escape');
        await mobile.getByRole('dialog').waitFor({ state: 'hidden', timeout: 5000 });
        await mobile.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'appbar-info');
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
    const stableContext = await browser.newContext({
        viewport: { width: 1280, height: 720 },
        reducedMotion: 'reduce',
    });
    try {
        const stable = await stableContext.newPage();
        stable.on('pageerror', (error) => errors.push(error.message));
        // Genuine play on the real clock prepares the checkpoint this context resumes.
        await stable.goto(base + '/play/sudoku');
        const played = await boardValues(stable);
        const playedBlank = played.indexOf(0);
        const placed = solve(played)[playedBlank];
        await cell(stable, playedBlank).click();
        await digit(stable, placed).click();
        assert.equal(
            await cell(stable, playedBlank).getAttribute('data-value'),
            String(placed),
            'genuine play places the digit',
        );
        await stable.waitForFunction(
            ({ index, value }) => {
                const data = JSON.parse(localStorage.getItem('playroom.sudoku.checkpoint'));
                return data && data.cells[index][0] === value;
            },
            { index: playedBlank, value: placed },
        );
        const checkpoint = await stable.evaluate(() => JSON.parse(localStorage.getItem('playroom.sudoku.checkpoint')));
        const resumed = played.slice();
        resumed[playedBlank] = placed;
        assert.deepEqual(
            checkpoint.cells.map(([value]) => value),
            resumed,
            'the checkpoint stores the placed digit',
        );
        assert.equal(checkpoint.selected, playedBlank, 'the checkpoint records the played selection');
        const persistedSelection = checkpoint.selected;
        // Install then pauseAt (+2h, the Congkak pattern): install alone does not freeze timers.
        await stable.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
        await stable.clock.pauseAt(new Date('2026-01-01T10:00:00Z'));
        await stable.reload();
        // Paused-clock boot: bounded driver-side polls, pumping 16ms only until the board appears.
        const given = stable.locator('[data-testid^="sudoku-cell-"][data-given="true"]').first();
        for (let step = 0; step < 600 && (await given.count()) === 0; step++) {
            await stable.clock.runFor(16);
        }
        assert.ok((await given.count()) > 0, 'the resumed board appears under the paused clock');
        const board = await boardValues(stable);
        assert.deepEqual(board, resumed, 'reload resumes the checkpoint with the placed digit');
        assert.equal(
            await cell(stable, persistedSelection).getAttribute('data-selected'),
            'true',
            'reload restores the persisted selection',
        );
        await stable.evaluate(() => document.fonts.ready);
        const blank = board.indexOf(0);
        assert.ok(blank >= 0 && blank !== persistedSelection, 'a remaining blank differs from the persisted selection');
        const number = solve(board)[blank];
        const pad = digit(stable, number);
        const saveChip = stable.getByTestId('sudoku-save-status');
        const chipState = () =>
            saveChip.evaluate((element) => ({
                visibility: getComputedStyle(element).visibility,
                ariaHidden: element.getAttribute('aria-hidden'),
                height: element.getBoundingClientRect().height,
            }));
        const unsaved = await chipState();
        assert.equal(unsaved.visibility, 'hidden', 'save slot stays hidden before the first save');
        assert.equal(unsaved.ariaHidden, 'true', 'hidden save slot is removed from the accessibility tree');
        assert.ok(unsaved.height > 0, 'save slot reserves its row before the first save');
        const blankBox = await cell(stable, blank).boundingBox();
        assert.ok(blankBox, 'blank cell has a bounding box');
        await stable.mouse.move(blankBox.x + blankBox.width / 2, blankBox.y + blankBox.height / 2);
        await stable.mouse.down();
        await stable.mouse.up();
        await stable.locator('[data-testid="sudoku-cell-' + blank + '"][data-selected="true"]').waitFor();
        await stable.locator('[data-testid="sudoku-number-' + number + '"]:not([disabled])').waitFor();
        assert.equal(await pad.isEnabled(), true, 'selected blank enables the number pad');
        const padBox = await pad.boundingBox();
        assert.ok(padBox, 'number pad has a bounding box');
        await stable.mouse.move(padBox.x + padBox.width / 2, padBox.y + padBox.height / 2);
        await stable.mouse.down();
        try {
            const beforeSave = await pad.boundingBox();
            assert.ok(beforeSave, 'number pad has a bounding box before the first save');
            assert.equal((await chipState()).visibility, 'hidden', 'save is still pending while the hold runs');
            await stable.clock.runFor(250);
            await saveChip.filter({ hasText: 'Puzzle resumed' }).waitFor();
            const afterSave = await pad.boundingBox();
            assert.ok(afterSave, 'number pad has a bounding box after the first save');
            for (const key of ['x', 'y', 'width', 'height']) {
                assert.ok(
                    Math.abs(afterSave[key] - beforeSave[key]) <= 0.5,
                    'number pad ' +
                        key +
                        ' stays put across the first save (' +
                        beforeSave[key] +
                        ' -> ' +
                        afterSave[key] +
                        ')',
                );
            }
            const savedChip = await chipState();
            assert.equal(savedChip.visibility, 'visible', 'save slot becomes visible after the first save');
            assert.equal(savedChip.ariaHidden, null, 'save slot returns to the accessibility tree after the save');
            assert.ok(
                (await saveChip.textContent()).includes('Progress saved on this device'),
                'visible chip shows the saved copy',
            );
            const savedCheckpoint = await stable.evaluate(() =>
                JSON.parse(localStorage.getItem('playroom.sudoku.checkpoint')),
            );
            assert.deepEqual(
                savedCheckpoint.cells.map(([value]) => value),
                board,
                'the first save writes the resumed board to localStorage',
            );
            assert.equal(
                savedCheckpoint.selected,
                blank,
                'the first post-reload save ran: it records the new blank, not the persisted selection',
            );
            await stable.clock.runFor(100);
            await stable
                .getByText('Showing homes for ' + number + '. Tap or sweep the glowing tiles.', { exact: true })
                .waitFor();
            assert.equal(await cell(stable, blank).getAttribute('data-value'), '0', 'vision places no digit');
        } finally {
            await stable.mouse.up();
        }
        assert.deepEqual(await boardValues(stable), board, 'releasing the hold leaves the board unchanged');
    } finally {
        await stableContext.close();
    }
}
