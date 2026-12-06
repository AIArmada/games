export type LocalPlayer = 0 | 1;

type Pad = Pick<Gamepad, 'index' | 'id' | 'connected' | 'mapping' | 'buttons'>;
type Binding = { index: number; id: string; armed: boolean };

export type GamepadView = {
    available: number[];
    assigned: [number | null, number | null];
};

export function createLocalGamepads() {
    const devices = new Map<number, Pad>();
    const slots: [Binding | null, Binding | null] = [null, null];

    function assign(player: LocalPlayer, index: number | null): boolean {
        if (index === null) {
            slots[player] = null;
            return true;
        }
        const device = devices.get(index);
        if (!device || slots[1 - player]?.index === index) return false;
        slots[player] = { index, id: device.id, armed: false };
        return true;
    }

    function disconnect(index: number) {
        devices.delete(index);
        for (const player of [0, 1] as const) {
            if (slots[player]?.index === index) slots[player] = null;
        }
    }

    function suspend() {
        for (const slot of slots) {
            if (slot) slot.armed = false;
        }
    }

    function poll(pads: ArrayLike<Pad | null>, active: boolean): LocalPlayer[] {
        devices.clear();
        for (const pad of Array.from(pads)) {
            if (pad?.connected && pad.mapping === 'standard' && pad.buttons[0]) devices.set(pad.index, pad);
        }
        const pressed: LocalPlayer[] = [];
        for (const player of [0, 1] as const) {
            const slot = slots[player];
            if (!slot) continue;
            const device = devices.get(slot.index);
            if (!device || device.id !== slot.id) {
                slots[player] = null;
                continue;
            }
            if (!active) {
                slot.armed = false;
            } else if (!device.buttons[0].pressed) {
                slot.armed = true;
            } else if (slot.armed) {
                slot.armed = false;
                pressed.push(player);
            }
        }
        return pressed;
    }

    function view(): GamepadView {
        return {
            available: [...devices.keys()].sort((a, b) => a - b),
            assigned: [slots[0]?.index ?? null, slots[1]?.index ?? null],
        };
    }

    return { assign, disconnect, suspend, poll, view };
}
