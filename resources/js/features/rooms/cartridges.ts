import { lazy } from 'react';
import type { ComponentType } from 'react';
import type { Locale } from '../games/contracts';
import type { InputResult, Snapshot } from './client';

export interface PartyProps {
    room: Snapshot;
    locale: Locale;
    now: number;
    onInput: (id: string, sequence: number, value: number) => Promise<InputResult>;
}

const modules = import.meta.glob<{ default: ComponentType<PartyProps> }>('../../../../games/*/Party.tsx');
const cartridges = new Map(Object.entries(modules).map(([path, load]) => [path.split('/').at(-2), lazy(load)]));

export function findPartyCartridge(id: string) {
    return cartridges.get(id);
}
