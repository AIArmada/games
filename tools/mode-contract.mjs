import { readFileSync } from 'node:fs';

const supportedLocales = JSON.parse(
    readFileSync(new URL('../resources/js/features/games/supported-locales.json', import.meta.url), 'utf8'),
);
const supportedLocaleKeys = Object.keys(supportedLocales);

export const modeIds = (game) => Object.keys(game.modes);
export const hasBrowser = (game) => modeIds(game).some((mode) => mode !== 'party');

export const usesWasm = (game) => Object.values(game.modes).some((cap) => cap.runtime === 'rust-wasm');
export const usesTypescript = (game) => Object.values(game.modes).some((cap) => cap?.runtime === 'typescript');

const kinds = ['solo', 'party', 'local-duel', 'local-turns', 'local-split'];
const fields = [
    'minPlayers',
    'maxPlayers',
    'runtime',
    'renderer',
    'inputs',
    'topology',
    'display',
    'timing',
    'relationship',
    'authority',
    'resultEligibility',
];

function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exact(value, keys) {
    return object(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

export function validateModes(game) {
    if (!exact(game, ['id', 'version', 'modes', 'translations'])) {
        throw new Error('Manifest must contain only canonical fields: ' + game?.id);
    }
    if (typeof game.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(game.id)) {
        throw new Error('Invalid game ID');
    }
    if (
        typeof game.version !== 'string' ||
        !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(game.version) ||
        game.version.split('.').some((part) => Number(part) > 0xffffffff)
    ) {
        throw new Error('Version must be major.minor.patch');
    }
    if (!exact(game.translations, supportedLocaleKeys)) {
        throw new Error('Translations must exactly match the supported locales');
    }
    for (const [locale, translation] of Object.entries(game.translations)) {
        if (
            !locale.trim() ||
            !exact(translation, ['title', 'description', 'category']) ||
            Object.values(translation).some((value) => typeof value !== 'string' || !value.trim())
        ) {
            throw new Error('Invalid translation: ' + locale);
        }
    }
    if (!object(game.modes) || !modeIds(game).length) throw new Error('At least one gameplay capability is required');
    const deviceRuntime = usesTypescript(game) ? 'typescript' : 'rust-wasm';
    for (const [mode, cap] of Object.entries(game.modes)) {
        const fail = () => {
            throw new Error('Invalid per-mode gameplay capability: ' + game.id + ' (' + mode + ')');
        };
        if (!kinds.includes(mode) || !exact(cap, fields)) fail();
        const browser = mode !== 'party';
        const solo = mode === 'solo';
        const range =
            Number.isInteger(cap.minPlayers) &&
            Number.isInteger(cap.maxPlayers) &&
            (solo
                ? cap.minPlayers === 1 && cap.maxPlayers === 1
                : browser
                  ? cap.minPlayers === 2 && cap.maxPlayers === 2
                  : cap.minPlayers >= 1 &&
                    cap.maxPlayers >= 2 &&
                    cap.maxPlayers <= 8 &&
                    cap.minPlayers <= cap.maxPlayers);
        if (
            !range ||
            cap.runtime !== (browser ? deviceRuntime : 'rust-server') ||
            (!browser && deviceRuntime === 'typescript') ||
            !['dom', 'webgl2'].includes(cap.renderer) ||
            cap.topology !== (browser ? 'device' : 'server-room') ||
            cap.display !==
                (solo ? 'personal' : mode === 'local-split' ? 'split' : browser ? 'shared' : 'shared-and-personal') ||
            !['turn-based', 'realtime', 'timed-round'].includes(cap.timing) ||
            (['local-duel', 'local-split'].includes(mode) && cap.timing !== 'realtime') ||
            (mode === 'local-turns' && cap.timing !== 'turn-based') ||
            !(solo
                ? cap.relationship === 'solo'
                : cap.relationship === 'competitive' ||
                  (mode === 'party' &&
                      cap.relationship === 'cooperative' &&
                      cap.minPlayers >= 2 &&
                      cap.timing === 'turn-based') ||
                  (mode === 'party' &&
                      cap.relationship === 'team' &&
                      cap.minPlayers === 4 &&
                      cap.maxPlayers === 4 &&
                      cap.timing === 'turn-based')) ||
            cap.authority !== (browser ? 'local' : 'server') ||
            cap.resultEligibility !== (browser ? 'practice-only' : 'private-session') ||
            !Array.isArray(cap.inputs) ||
            !cap.inputs.length ||
            new Set(cap.inputs).size !== cap.inputs.length ||
            cap.inputs.some((input) => !['pointer', 'keyboard', 'touch', 'gamepad'].includes(input)) ||
            (cap.inputs.includes('gamepad') && mode !== 'local-duel')
        ) {
            fail();
        }
    }
}
