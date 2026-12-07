import { cartridges } from './cartridges.mjs';
import { hasBrowser } from './mode-contract.mjs';
import { buildWasm, compilerIdentity } from './wasm-dependencies.mjs';

const selected = cartridges(process.argv[2]).filter(({ manifest }) => hasBrowser(manifest));
if (selected.length) {
    const identity = compilerIdentity();
    for (const { directory, manifest } of selected) {
        console.log('WASM ' + (buildWasm(directory, identity) ? 'compiled: ' : 'cached: ') + manifest.id);
    }
}
