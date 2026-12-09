import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFrameDecoder } from '../resources/js/features/rooms/room-frames.ts';

await test('canonical server events decode across arbitrary chunk boundaries', () => {
    const seen = [];
    const decoder = createFrameDecoder((frame) => seen.push(frame));
    const source = 'event: update\ndata: {"revision":1}\n\n: keepalive\n\nevent: update\ndata: {"revision":2}\n\n';
    for (const character of source) decoder.push(character);
    decoder.finish();
    assert.deepEqual(seen, [{ revision: 1 }, { revision: 2 }]);
});

await test('malformed, incomplete and oversized frames fail closed', () => {
    for (const frame of [
        'event: other\ndata: {}\n\n',
        'event: update\ndata: invalid\n\n',
        'event: update\ndata: {}\ndata: {}\n\n',
        'x'.repeat(128 * 1024 + 1),
    ]) {
        assert.throws(() => createFrameDecoder(() => assert.fail('unexpected frame')).push(frame));
    }
    const incomplete = createFrameDecoder(() => assert.fail('unexpected frame'));
    incomplete.push('event: update\ndata: {}');
    assert.throws(() => incomplete.finish());
});
