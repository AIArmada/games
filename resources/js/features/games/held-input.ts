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

export function createSplitInput<Action extends string>(
    bindings: readonly [Readonly<Partial<Record<string, Action>>>, Readonly<Partial<Record<string, Action>>>],
) {
    const players = [createHeldInput(bindings[0]), createHeldInput(bindings[1])] as const;
    return {
        players,
        clear() {
            for (const player of players) player.clear();
        },
        keyDown(event: KeyboardEvent, enabled: boolean) {
            for (const player of players) player.keyDown(event, enabled);
        },
        keyUp(event: KeyboardEvent) {
            for (const player of players) player.keyUp(event);
        },
        blur(event: FocusEvent) {
            for (const player of players) player.blur(event);
        },
    };
}
