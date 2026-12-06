import assert from 'node:assert/strict';
import { createHeldInput, createSplitInput } from '../resources/js/features/games/held-input.ts';

export function verifyHeldInput() {
    const input = createHeldInput({ KeyA: 'left', ArrowLeft: 'left', KeyD: 'right' });
    function key(code, modifiers = {}) {
        return { code, target: null, preventDefault() {}, ...modifiers };
    }
    function pointer(pointerId, button = 0, capture = true) {
        return {
            pointerId,
            button,
            preventDefault() {},
            currentTarget: {
                setPointerCapture() {
                    if (!capture) throw new Error('capture failed');
                },
            },
        };
    }
    input.keyDown(key('KeyA'), true);
    input.keyDown(key('ArrowLeft'), true);
    input.keyUp(key('KeyA'));
    assert.deepEqual([...input.active()], ['left']);
    input.press(pointer(1), 'right', true);
    input.press(pointer(2), 'right', true);
    input.release(pointer(1));
    assert.deepEqual([...input.active()], ['left', 'right']);
    input.keyUp(key('ArrowLeft'));
    assert.deepEqual([...input.active()], ['right']);
    input.release(pointer(2));
    input.keyDown(key('KeyA', { ctrlKey: true }), true);
    input.keyDown(key('toString'), true);
    input.keyDown(key('KeyD'), false);
    input.press(pointer(3, 2), 'left', true);
    input.press(pointer(4, 0, false), 'left', true);
    assert.deepEqual([...input.active()], []);
    input.press(pointer(5), 'left', true);
    input.keyDown(key('KeyD'), true);
    input.clear();
    assert.deepEqual([...input.active()], []);
    const split = createSplitInput([
        { KeyA: 'left', KeyD: 'right' },
        { ArrowLeft: 'left', ArrowRight: 'right' },
    ]);
    split.keyDown(key('KeyA'), true);
    split.keyDown(key('ArrowRight'), true);
    assert.deepEqual([...split.players[0].active()], ['left']);
    assert.deepEqual([...split.players[1].active()], ['right']);
    split.keyUp(key('KeyA'));
    assert.deepEqual([...split.players[0].active()], []);
    assert.deepEqual([...split.players[1].active()], ['right']);
    split.players[0].press(pointer(1), 'right', true);
    split.players[1].press(pointer(2), 'left', true);
    split.players[0].release(pointer(1));
    assert.deepEqual([...split.players[0].active()], []);
    assert.deepEqual([...split.players[1].active()], ['right', 'left']);
    split.clear();
    assert.deepEqual([...split.players[1].active()], []);
    console.log('Shared held keyboard and multi-pointer input contract passed');
}
