import { lazy } from 'react';
import type { ComponentType } from 'react';
import type { GameProps } from './contracts';

const modules = import.meta.glob<{ default: ComponentType<GameProps> }>('../../../../games/*/Game.tsx');

const cartridges = new Map(
    Object.entries(modules).map(([path, load]) => [path.split('/').at(-2), lazy(load)]),
);

export function findCartridge(id: string) {
    return cartridges.get(id);
}
