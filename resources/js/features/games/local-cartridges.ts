import type { ComponentType } from 'react';
import type { LocalGameProps } from './contracts';
import { createCartridgeRegistry } from './cartridge-registry';
import { warmWasmModule } from './loadWasm';

const modules = import.meta.glob<{ default: ComponentType<LocalGameProps> }>('../../../../games/*/Local.tsx');
const wasmModules = import.meta.glob<{ wasmUrl: string }>('../../../../games/*/wasm.ts');

const registry = createCartridgeRegistry(modules, { wasmModules, warmWasm: warmWasmModule });

export function findLocalCartridge(id: string) {
    return registry.find(id);
}

export function prefetchLocalCartridge(id: string) {
    return registry.prefetch(id);
}
