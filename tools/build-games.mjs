import { cartridges } from './cartridges.mjs';
import { hasBrowser } from './mode-contract.mjs';
import { buildWasm } from './wasm-dependencies.mjs';

const selected = cartridges(process.argv[2]).filter(({ manifest }) => hasBrowser(manifest));
if (selected.length) {
    for (const { directory, manifest } of selected) {
        console.log('WASM ' + (buildWasm(directory) ? 'compiled: ' : 'cached: ') + manifest.id);
    }
}
