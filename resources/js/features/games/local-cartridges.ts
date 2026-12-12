import type { ComponentType } from 'react';
import type { LocalGameProps } from './contracts';
import { createCartridgeRegistry } from './cartridge-registry';

const modules = import.meta.glob<{ default: ComponentType<LocalGameProps> }>('../../../../games/*/Local.tsx');

const registry = createCartridgeRegistry(modules);

export function findLocalCartridge(id: string) {
    return registry.find(id);
}
