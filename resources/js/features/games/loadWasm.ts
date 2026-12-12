const modules = new Map<string, Promise<WebAssembly.Module>>();

async function compileModule(url: string): Promise<WebAssembly.Module> {
    const response = await fetch(url);
    if (!response.ok) throw new Error('WASM download failed');
    if (typeof WebAssembly.instantiateStreaming === 'function') {
        try {
            return (await WebAssembly.instantiateStreaming(Promise.resolve(response))).module;
        } catch (error) {
            if (!(error instanceof TypeError)) throw error;
            const retry = await fetch(url);
            if (!retry.ok) throw new Error('WASM download failed');
            return WebAssembly.compile(await retry.arrayBuffer());
        }
    }
    return WebAssembly.compile(await response.arrayBuffer());
}

function compiledModule(url: string): Promise<WebAssembly.Module> {
    let compiled = modules.get(url);
    if (!compiled) {
        compiled = compileModule(url);
        modules.set(url, compiled);
        compiled.catch(() => {
            if (modules.get(url) === compiled) modules.delete(url);
        });
    }
    return compiled;
}

export function warmWasmModule(url: string): Promise<void> {
    return compiledModule(url).then(
        () => {},
        () => {},
    );
}

export async function loadWasm(url: string) {
    const module = await compiledModule(url);
    const instance = await WebAssembly.instantiate(module);

    return (name: string) => {
        const exported = instance.exports[name];
        if (typeof exported !== 'function') throw new Error('Missing WASM export: ' + name);
        return (...args: number[]): number => Number(exported(...args));
    };
}
