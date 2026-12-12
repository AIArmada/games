const modules = new Map<string, Promise<WebAssembly.Module>>();

async function compileModule(url: string): Promise<WebAssembly.Module> {
    const response = await fetch(url);
    if (!response.ok) throw new Error('WASM download failed');
    if (typeof WebAssembly.instantiateStreaming === 'function') {
        try {
            return (await WebAssembly.instantiateStreaming(Promise.resolve(response))).module;
        } catch {
            const retry = await fetch(url);
            if (!retry.ok) throw new Error('WASM download failed');
            return WebAssembly.compile(await retry.arrayBuffer());
        }
    }
    return WebAssembly.compile(await response.arrayBuffer());
}

export async function loadWasm(url: string) {
    let compiled = modules.get(url);
    if (!compiled) {
        compiled = compileModule(url);
        modules.set(url, compiled);
        compiled.catch(() => {
            if (modules.get(url) === compiled) modules.delete(url);
        });
    }
    const module = await compiled;
    const instance = await WebAssembly.instantiate(module);

    return (name: string) => {
        const exported = instance.exports[name];
        if (typeof exported !== 'function') throw new Error('Missing WASM export: ' + name);
        return (...args: number[]): number => Number(exported(...args));
    };
}
