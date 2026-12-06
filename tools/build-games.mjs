import { cartridges } from './cartridges.mjs';
import { hasBrowser } from './mode-contract.mjs';
import { buildWasm } from './wasm-dependencies.mjs';

for (const { directory, manifest } of cartridges(process.argv[2])) {
    if (!hasBrowser(manifest)) continue;
    buildWasm(directory);
}
