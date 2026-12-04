import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const questions = JSON.parse(readFileSync(new URL('./questions.json', import.meta.url), 'utf8'));
const bytes = readFileSync(new URL('./rules.wasm', import.meta.url));
assert.ok(bytes.length <= 100 * 1024);
const { instance } = await WebAssembly.instantiate(bytes);
const { reset, question, answer, next, score, position, finished, total } = instance.exports;
for (const [index, item] of questions.entries()) {
    assert.equal(item.id, index);
    assert.ok(Number.isInteger(item.correct) && item.correct >= 0 && item.correct < 4);
    for (const locale of ['en', 'ms']) {
        assert.ok(item[locale].question.trim());
        assert.equal(item[locale].options.length, 4);
        assert.ok(item[locale].options.every((option) => option.trim()));
    }
}
for (let seed = 0; seed < 40; seed++) {
    reset(seed);
    const seen = new Set();
    assert.equal(total(), 10);
    for (let index = 0; index < total(); index++) {
        assert.equal(position(), index);
        const id = question();
        assert.ok(questions[id]);
        assert.ok(!seen.has(id));
        seen.add(id);
        assert.equal(next(), 0);
        assert.equal(answer(4), 0);
        assert.equal(answer(questions[id].correct), 2);
        assert.equal(answer(questions[id].correct), 0);
        assert.equal(next(), 1);
    }
    assert.equal(finished(), 1);
    assert.equal(score(), total());
    assert.equal(next(), 0);
    assert.equal(answer(0), 0);
}
reset(0);
assert.equal(answer((questions[question()].correct + 1) % 4), 1);
assert.equal(score(), 0);
console.log('Brain Battle WASM and content contract passed (' + bytes.length + ' bytes)');
