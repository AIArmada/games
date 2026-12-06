import { useEffect } from 'react';

export type LocalPlayer = 0 | 1;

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
            event.preventDefault();
            if (!event.repeat) onInput(player);
        }
        window.addEventListener('keydown', keydown);
        return () => window.removeEventListener('keydown', keydown);
    }, [active, onInput]);
}
