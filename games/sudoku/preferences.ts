export type TimerMode = 'off' | 'end' | 'always';

export type Preferences = {
    version: 2;
    timer: TimerMode;
    reduceMotion: boolean;
    coachSeen: boolean;
    sound: boolean;
};

const KEY = 'playroom.sudoku.preferences';
const VERSION = 2;

export function defaultPreferences(): Preferences {
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return { version: VERSION, timer: 'end', reduceMotion: reduced, coachSeen: false, sound: true };
}

function valid(value: unknown): value is Preferences {
    if (typeof value !== 'object' || value === null) return false;
    const data = value as Partial<Preferences>;
    return (
        Object.keys(data).length === 5 &&
        data.version === VERSION &&
        (data.timer === 'off' || data.timer === 'end' || data.timer === 'always') &&
        typeof data.reduceMotion === 'boolean' &&
        typeof data.coachSeen === 'boolean' &&
        typeof data.sound === 'boolean'
    );
}

export function loadPreferences(): Preferences {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return defaultPreferences();
        const data: unknown = JSON.parse(raw);
        return valid(data) ? data : defaultPreferences();
    } catch {
        return defaultPreferences();
    }
}

export function savePreferences(data: Preferences) {
    try {
        if (!valid(data)) return false;
        localStorage.setItem(KEY, JSON.stringify(data));
        return true;
    } catch {
        return false;
    }
}
