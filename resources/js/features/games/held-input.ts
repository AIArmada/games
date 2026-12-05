import type { FocusEvent, KeyboardEvent, PointerEvent } from 'react';

export function createHeldInput<Action extends string>(bindings: Readonly<Partial<Record<string, Action>>>) {
    const keys = new Map<string, Action>();
    const pointers = new Map<number, Action>();

    function clear() {
        keys.clear();
        pointers.clear();
    }

    return {
        clear,
        active() {
            return new Set([...keys.values(), ...pointers.values()]);
        },
        keyDown(event: KeyboardEvent, enabled: boolean) {
            if (!enabled || !Object.hasOwn(bindings, event.code)) return;
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            if (
                event.target !== null &&
                event.target instanceof HTMLElement &&
                (event.target.isContentEditable || event.target.closest('input, textarea, select, button'))
            ) {
                return;
            }
            const action = bindings[event.code];
            if (action === undefined) return;
            event.preventDefault();
            keys.set(event.code, action);
        },
        keyUp(this: void, event: KeyboardEvent) {
            if (keys.delete(event.code)) event.preventDefault();
        },
        press(event: PointerEvent<HTMLButtonElement>, action: Action, enabled: boolean) {
            if (!enabled || event.button !== 0) return;
            event.preventDefault();
            try {
                event.currentTarget.setPointerCapture(event.pointerId);
                pointers.set(event.pointerId, action);
            } catch {
                pointers.delete(event.pointerId);
            }
        },
        release(this: void, event: PointerEvent<HTMLButtonElement>) {
            pointers.delete(event.pointerId);
        },
        blur(this: void, event: FocusEvent) {
            if (!event.currentTarget.contains(event.relatedTarget)) clear();
        },
    };
}
