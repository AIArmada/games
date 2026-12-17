import supportedLocales from './supported-locales.json';

export type Locale = keyof typeof supportedLocales;

export type LocalMode = 'local-duel' | 'local-turns' | 'local-split';
export type GameMode = 'solo' | 'party' | LocalMode;

export interface ModeCapability {
    minPlayers: number;
    maxPlayers: number;
    runtime: 'rust-wasm' | 'typescript' | 'rust-server';
    renderer: 'dom' | 'webgl2';
    inputs: ('pointer' | 'keyboard' | 'touch' | 'gamepad')[];
    topology: 'device' | 'server-room';
    display: 'personal' | 'shared' | 'shared-and-personal' | 'split';
    timing: 'turn-based' | 'realtime' | 'timed-round';
    relationship: 'solo' | 'competitive' | 'cooperative' | 'team';
    authority: 'local' | 'server';
    resultEligibility: 'practice-only' | 'private-session';
}

export interface GameManifest {
    id: string;
    version: string;
    modes: Partial<Record<GameMode, ModeCapability>>;
    translations: Record<Locale, { title: string; description: string; category: string }>;
}

export interface GameProps {
    locale: Locale;
}

export interface LocalGameProps extends GameProps {
    mode: LocalMode;
}

export function modeIds(game: GameManifest): GameMode[] {
    return Object.keys(game.modes) as GameMode[];
}

export function browserModes(game: GameManifest): ('solo' | LocalMode)[] {
    return modeIds(game).filter((mode): mode is 'solo' | LocalMode => mode !== 'party');
}
