import type { ComponentType } from 'react';
import type { Locale } from '../games/contracts';
import { createCartridgeRegistry } from '../games/cartridge-registry';
import type { InputResult, Snapshot } from './client';

export interface PartyProps {
    room: Snapshot;
    locale: Locale;
    now: number;
    onInput: (id: string, sequence: number, value: number) => Promise<InputResult>;
}

const modules = import.meta.glob<{ default: ComponentType<PartyProps> }>('../../../../games/*/Party.tsx');

const registry = createCartridgeRegistry(modules);

export function findPartyCartridge(id: string) {
    return registry.find(id);
}

export function prefetchCartridge(id: string) {
    return registry.prefetch(id);
}
