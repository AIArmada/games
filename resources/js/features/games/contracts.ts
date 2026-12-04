export type Locale = 'en' | 'ms';

export interface GameManifest {
    id: string;
    version: string;
    modes: string[];
    minPlayers: number;
    maxPlayers: number;
    runtime: string;
    renderer: string;
    inputs: string[];
    translations: Record<Locale, { title: string; description: string; category: string }>;
}

export interface GameProps {
    locale: Locale;
}
