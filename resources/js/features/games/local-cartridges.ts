import { lazy } from 'react';
import type { ComponentType } from 'react';
import type { LocalGameProps } from './contracts';

const modules = import.meta.glob<{ default: ComponentType<LocalGameProps> }>('../../../../games/*/Local.tsx');

const cartridges = new Map(Object.entries(modules).map(([path, load]) => [path.split('/').at(-2), lazy(load)]));

export function findLocalCartridge(id: string) {
    return cartridges.get(id);
}
