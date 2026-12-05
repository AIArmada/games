import { cartridges } from './cartridges.mjs';
import { buildWasm } from './wasm-dependencies.mjs';

for (const { directory, manifest } of cartridges(process.argv[2])) {
    if (manifest.runtime !== 'rust-wasm') continue;
    buildWasm(directory);
}
