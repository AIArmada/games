import { useCallback, useEffect, useRef, useState } from 'react';
import { createLocalGamepads } from './gamepad-input';
import type { GamepadView, LocalPlayer } from './gamepad-input';

export type { LocalPlayer } from './gamepad-input';

function inputAllowed() {
    return !document.hidden && document.hasFocus() && !document.querySelector('[data-game-input-blocked]');
}

export function useLocalInput(active: boolean, onInput: (player: LocalPlayer) => void) {
    useEffect(() => {
        if (!active) return;
        function keydown(event: KeyboardEvent) {
            if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
            const target = event.target;
            if (
                target instanceof HTMLElement &&
                (target.isContentEditable || target.matches('input, textarea, select'))
            ) {
                return;
            }
            const player = event.code === 'KeyA' ? 0 : event.code === 'KeyL' ? 1 : null;
            if (player === null) return;
            if (!inputAllowed()) return;
            event.preventDefault();
            if (!event.repeat) onInput(player);
        }
        window.addEventListener('keydown', keydown);
        return () => window.removeEventListener('keydown', keydown);
    }, [active, onInput]);
}

export function useLocalGamepads(active: boolean, onInput: (player: LocalPlayer) => void) {
    const [controller] = useState(createLocalGamepads);
    const [view, setView] = useState<GamepadView>(() => controller.view());
    const signature = useRef(JSON.stringify(view));
    const publish = useCallback(() => {
        const next = controller.view();
        const key = JSON.stringify(next);
        if (signature.current === key) return;
        signature.current = key;
        setView(next);
    }, [controller]);

    useEffect(() => {
        if (typeof navigator.getGamepads !== 'function') return;
        let frame = 0;
        let timer = 0;
        function poll() {
            let pads: ArrayLike<Gamepad | null> = [];
            try {
                pads = navigator.getGamepads();
            } catch {
                // Gamepad access can be blocked by browser permissions.
            }
            for (const player of controller.poll(pads, active && inputAllowed())) {
                onInput(player);
            }
            publish();
            if (active) frame = requestAnimationFrame(poll);
            else timer = window.setTimeout(poll, 250);
        }
        function disconnect(event: GamepadEvent) {
            controller.disconnect(event.gamepad.index);
            publish();
        }
        function suspend() {
            controller.suspend();
        }
        window.addEventListener('gamepaddisconnected', disconnect);
        window.addEventListener('blur', suspend);
        document.addEventListener('visibilitychange', suspend);
        poll();
        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(timer);
            window.removeEventListener('gamepaddisconnected', disconnect);
            window.removeEventListener('blur', suspend);
            document.removeEventListener('visibilitychange', suspend);
            controller.suspend();
        };
    }, [active, controller, onInput, publish]);

    function assign(player: LocalPlayer, index: number | null) {
        controller.assign(player, index);
        publish();
    }

    return { ...view, assign };
}
