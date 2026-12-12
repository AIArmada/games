import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContinuousInput } from '../resources/js/features/rooms/continuous-input.ts';

function harness() {
    let clock = 0;
    let nextTimer = 0;
    let online = true;
    const timers = new Map();
    const requests = [];
    const intents = [];
    const input = createContinuousInput({
        neutral: 3,
        now: () => clock,
        schedule: (callback, delay) => {
            const id = ++nextTimer;
            timers.set(id, { callback, at: clock + delay });
            return id;
        },
        cancel: (id) => timers.delete(id),
        canSend: () => online,
        send: (value) =>
            new Promise((resolve) => {
                requests.push({ value, at: clock, resolve });
            }),
        onIntent: (value) => intents.push(value),
    });
    function advance(to) {
        assert.ok(to >= clock);
        while (timers.size) {
            const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
            if (timer.at > to) break;
            clock = timer.at;
            timers.delete(id);
            timer.callback();
        }
        clock = to;
    }
    async function accept(index, result = { accepted: true }) {
        requests[index].resolve(result);
        await Promise.resolve();
        advance(clock);
    }
    return {
        input,
        requests,
        timers,
        intents,
        advance,
        accept,
        offline: () => {
            online = false;
            input.release();
        },
    };
}

await test('slow acknowledgements wake the latest intent without catch-up or extra timer delay', async () => {
    const h = harness();
    h.input.press(1, 'key:1');
    h.advance(0);
    h.input.press(0, 'key:0');
    h.input.press(2, 'key:2');
    h.advance(137);
    assert.equal(h.requests.length, 1);
    await h.accept(0);
    assert.deepEqual(
        h.requests.map(({ value, at }) => [value, at]),
        [
            [1, 0],
            [2, 137],
        ],
    );
    h.input.release('key:0');
    h.advance(140);
    await h.accept(1);
    h.advance(186);
    assert.equal(h.requests.length, 2);
    h.advance(187);
    assert.equal(h.requests[2].value, 2);
    h.input.release('key:2');
    h.advance(290);
    await h.accept(2);
    assert.equal(h.requests[3].value, 3);
    assert.equal(h.requests[3].at, 290);
    await h.accept(3);
    h.advance(1000);
    assert.equal(h.requests.length, 4);
    assert.equal(h.timers.size, 0);
    assert.deepEqual(h.intents, [1, 0, 2, 3]);
});

await test('rejected held input is discarded and only a fresh press after cooldown resumes', async () => {
    const h = harness();
    h.input.press(0, 'key:0');
    h.advance(0);
    await h.accept(0, { accepted: false, retryAfterMs: 1500 });
    h.advance(1000);
    h.input.press(2, 'key:2');
    h.advance(1500);
    assert.equal(h.requests.length, 1);
    h.input.press(2, 'key:2');
    h.advance(1500);
    assert.equal(h.requests[1].value, 2);
    h.offline();
    h.advance(1600);
    await h.accept(1);
    assert.equal(h.requests.length, 2);
    assert.equal(h.timers.size, 0);
    h.input.press(1, 'key:1');
    h.advance(2000);
    assert.equal(h.requests.length, 2);
});

await test('disposal cancels scheduled commands and late completions cannot restart them', async () => {
    const h = harness();
    h.input.press(1, 'key:1');
    h.advance(0);
    h.input.dispose();
    await h.accept(0);
    h.advance(1000);
    assert.equal(h.requests.length, 1);
    assert.equal(h.timers.size, 0);
    const other = harness();
    other.input.press(1, 'key:1');
    other.input.dispose();
    other.advance(1000);
    assert.equal(other.requests.length, 0);
});

await test('the latest physical source owns steering even when another source held the same lane', async () => {
    const h = harness();
    h.input.press(1, 'key:Space');
    h.advance(0);
    h.input.press(1, 'pointer:7');
    h.input.release('key:Space');
    h.advance(100);
    await h.accept(0);
    assert.equal(h.requests[1].value, 1);
    h.input.press(2, 'pointer:8');
    h.input.release('pointer:7');
    h.advance(150);
    await h.accept(1);
    assert.equal(h.requests[2].value, 2);
    h.input.release('pointer:8');
    h.advance(200);
    await h.accept(2);
    assert.equal(h.requests[3].value, 3);
    await h.accept(3);
    h.advance(1000);
    assert.equal(h.requests.length, 4);
    assert.equal(h.timers.size, 0);
});

await test('releasing a superseded source cannot resume it after the current owner ends', async () => {
    const h = harness();
    h.input.press(0, 'pointer:1');
    h.advance(0);
    h.input.press(2, 'pointer:2');
    h.input.release('pointer:2');
    h.advance(50);
    await h.accept(0);
    assert.equal(h.requests[1].value, 3);
    h.input.release('pointer:1');
    await h.accept(1);
    h.advance(1000);
    assert.equal(h.requests.length, 2);
    assert.equal(h.timers.size, 0);
});

await test('optimistic intent fires synchronously and stale releases stay silent', async () => {
    const h = harness();
    h.input.press(1, 'key:1');
    assert.deepEqual(h.intents, [1]);
    assert.equal(h.requests.length, 0);
    h.advance(0);
    assert.equal(h.requests.length, 1);
    h.input.press(2, 'key:2');
    assert.deepEqual(h.intents, [1, 2]);
    h.input.release('key:1');
    assert.deepEqual(h.intents, [1, 2]);
    h.input.release('key:2');
    assert.deepEqual(h.intents, [1, 2, 3]);
    await h.accept(0);
    h.advance(50);
    assert.equal(h.requests[1].value, 3);
    await h.accept(1);
});

await test('release during a slow flight flushes neutral as soon as the flight settles', async () => {
    const h = harness();
    h.input.press(0, 'key:0');
    h.advance(0);
    h.advance(120);
    h.input.release('key:0');
    assert.deepEqual(h.intents, [0, 3]);
    assert.equal(h.requests.length, 1);
    await h.accept(0);
    assert.equal(h.requests.length, 2);
    assert.equal(h.requests[1].value, 3);
    assert.equal(h.requests[1].at, 120);
    await h.accept(1);
    h.advance(1000);
    assert.equal(h.requests.length, 2);
});

await test('rejection clears optimistic intent and blocks new intents until cooldown', async () => {
    const h = harness();
    h.input.press(1, 'key:1');
    h.advance(0);
    await h.accept(0, { accepted: false, retryAfterMs: 1500 });
    assert.deepEqual(h.intents, [1, 3]);
    h.input.press(2, 'key:2');
    assert.deepEqual(h.intents, [1, 3]);
    h.advance(1000);
    assert.equal(h.requests.length, 1);
    h.advance(1500);
    h.input.press(2, 'key:2');
    assert.deepEqual(h.intents, [1, 3, 2]);
    h.advance(1500);
    assert.equal(h.requests.length, 2);
    assert.equal(h.requests[1].value, 2);
    await h.accept(1);
});

await test('disposal announces neutral once and late completions cannot restart intent', async () => {
    const h = harness();
    h.input.press(1, 'key:1');
    h.advance(0);
    h.input.dispose();
    assert.deepEqual(h.intents, [1, 3]);
    await h.accept(0);
    h.advance(1000);
    assert.equal(h.requests.length, 1);
    assert.deepEqual(h.intents, [1, 3]);
});
