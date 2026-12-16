import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';

type CartridgeLoader<Props> = () => Promise<{ default: ComponentType<Props> }>;
type WasmLoader = () => Promise<{ wasmUrl: string }>;

export function createCartridgeRegistry<Props>(
    modules: Record<string, CartridgeLoader<Props>>,
    options: { wasmModules?: Record<string, WasmLoader>; warmWasm?: (url: string) => Promise<void> } = {},
) {
    const wasmModules = options.wasmModules ?? {};
    const loaders = new Map<string, CartridgeLoader<Props>>();
    const components = new Map<string, LazyExoticComponent<ComponentType<Props>>>();
    const wasmLoaders = new Map<string, WasmLoader>();
    for (const [path, load] of Object.entries(wasmModules)) {
        const id = path.split('/').at(-2);
        if (id) wasmLoaders.set(id, load);
    }
    const warmFor = async (id: string) => {
        const warm = wasmLoaders.get(id);
        if (!warm || !options.warmWasm) return;
        await options.warmWasm((await warm()).wasmUrl);
    };
    for (const [path, load] of Object.entries(modules)) {
        const id = path.split('/').at(-2);
        if (id) {
            loaders.set(id, load);
            components.set(
                id,
                lazy(() => {
                    void warmFor(id).catch(() => {});
                    return load();
                }),
            );
        }
    }
    const prefetched = new Map<string, Promise<void>>();

    return {
        find(id: string) {
            return components.get(id);
        },
        prefetch(id: string): Promise<void> {
            const existing = prefetched.get(id);
            if (existing) return existing;
            const pending = (async () => {
                const load = loaders.get(id);
                const warm = wasmLoaders.get(id);
                if (!load && !warm) return;
                await Promise.all([load?.(), warmFor(id)]);
            })();
            const settled = pending.then(
                () => {},
                () => {
                    if (prefetched.get(id) === settled) prefetched.delete(id);
                },
            );
            prefetched.set(id, settled);
            return settled;
        },
    };
}
