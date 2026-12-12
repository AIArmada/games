import type { ComponentType } from 'react';
import type { GameProps } from './contracts';
import { createCartridgeRegistry } from './cartridge-registry';
import { warmWasmModule } from './loadWasm';

const modules = import.meta.glob<{ default: ComponentType<GameProps> }>('../../../../games/*/Game.tsx');
const wasmModules = import.meta.glob<{ wasmUrl: string }>('../../../../games/*/wasm.ts');

const registry = createCartridgeRegistry(modules, { wasmModules, warmWasm: warmWasmModule });

export function findCartridge(id: string) {
    return registry.find(id);
}

export function prefetchCartridge(id: string) {
    return registry.prefetch(id);
}
