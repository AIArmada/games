import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pack = JSON.parse(await readFile(new URL('./party-questions.json', import.meta.url), 'utf8'));
const quizBank = pack.questions;

export async function verifyStart({ page, guest, hostRound, guestRound }) {
    assert.deepEqual(hostRound.scores, []);
    assert.deepEqual(guestRound.scores, []);
    if (guestRound.data !== null) {
        assert.equal(guestRound.data.selected, null);
        assert.deepEqual(guestRound.data.pack, { id: pack.id, version: pack.version });
        assert.ok(quizBank.some((question) => question.id === guestRound.data.question_id));
        assert.equal(guestRound.data.correct, undefined);
    }
    await page.getByText('Brain Battle party', { exact: true }).waitFor();
    await guest.getByText('Brain Battle party', { exact: true }).waitFor();
}

export default async function verify({ page, guest, output }) {
    for (let question = 1; question <= 3; question++) {
        const position = guest.getByTestId('party-question-position').filter({ hasText: question + '/3' });
        await position.waitFor({ timeout: 15000 });
        await page
            .getByTestId('party-question-position')
            .filter({ hasText: question + '/3' })
            .waitFor();
        assert.equal(
            await page.getByTestId('party-question').textContent(),
            await guest.getByTestId('party-question').textContent(),
        );
        assert.equal(await page.getByTestId('party-quiz-option-0').isEnabled(), false);
        const prompt = await guest.getByTestId('party-question').textContent();
        const id = await guest.getByTestId('party-question').getAttribute('data-question-id');
        const item = quizBank.find((entry) => entry.id === id);
        assert.equal(await guest.getByTestId('party-question').getAttribute('data-pack-version'), String(pack.version));
        assert.ok(item, 'Displayed question must be from server bank');
        assert.equal(prompt, item.en.question);
        if (question === 1) {
            await guest.getByRole('combobox', { name: 'Language' }).selectOption('ms');
            assert.equal(await guest.getByTestId('party-question').textContent(), item.ms.question);
            assert.equal(await guest.getByTestId('party-question').getAttribute('data-question-id'), id);
            assert.equal(await page.getByTestId('party-question').textContent(), item.en.question);
            await guest.getByRole('combobox', { name: 'Bahasa' }).selectOption('en');
        }
        const answer = item.en.options[question === 2 ? (item.correct + 1) % 4 : item.correct];
        await guest.getByRole('button', { name: answer, exact: true }).click();
        await guest.getByText('Answer recorded', { exact: true }).waitFor();
        assert.equal(await guest.getByTestId('party-quiz-option-1').isEnabled(), false);
        if (question === 1) {
            await guest.reload();
            await guest.getByText('Answer recorded', { exact: true }).waitFor();
            await guest.screenshot({ path: output + '/party-quiz-player.png', fullPage: true });
        }
    }
    await page.getByText('Quiz results', { exact: true }).waitFor({ timeout: 15000 });
    await guest.getByText('Quiz results', { exact: true }).waitFor();
    const quizScore = await guest.getByTestId('party-quiz-score-1').textContent();
    assert.equal(quizScore, '2/3');
    assert.equal(await page.getByTestId('party-quiz-score-1').textContent(), quizScore);
    await page.screenshot({ path: output + '/party-quiz-results.png', fullPage: true });
}
