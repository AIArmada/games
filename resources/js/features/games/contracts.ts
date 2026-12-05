export type Locale = 'en' | 'ms';

export interface GameManifest {
    id: string;
    version: string;
    modes: ('solo' | 'party')[];
    minPlayers: number;
    maxPlayers: number;
    runtime: 'rust-wasm' | 'rust-server';
    renderer: 'dom' | 'three';
    inputs: ('pointer' | 'keyboard' | 'touch')[];
    translations: Record<Locale, { title: string; description: string; category: string }>;
}

export interface GameProps {
    locale: Locale;
}
