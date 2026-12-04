export async function loadWasm(url: string) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('WASM download failed');
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());

    return (name: string) => {
        const exported = instance.exports[name];
        if (typeof exported !== 'function') throw new Error('Missing WASM export: ' + name);
        return (...args: number[]): number => Number(exported(...args));
    };
}
