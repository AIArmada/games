import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { usesWasm, usesTypescript, modeIds, validateModes } from './mode-contract.mjs';

function isFile(path) {
    return existsSync(path) && statSync(path).isFile();
}

export function inspectCartridge(directory, id) {
    const manifest = JSON.parse(readFileSync(join(directory, 'game.json'), 'utf8'));
    if (manifest.id !== id) throw new Error('Game ID must match directory: ' + id);
    validateModes(manifest);
    const solo = Boolean(manifest.modes.solo);
    const local = modeIds(manifest).some((mode) => mode.startsWith('local-'));
    const wasm = usesWasm(manifest);
    const typescript = usesTypescript(manifest);
    for (const name of wasm ? ['thumbnail.svg', 'rules.rs'] : ['thumbnail.svg']) {
        if (!isFile(join(directory, name))) throw new Error('Missing ' + name + ': ' + id);
    }
    for (const name of ['rules.ts', 'rules.test.mjs']) {
        if (isFile(join(directory, name)) !== typescript) {
            throw new Error('TypeScript rules entrypoint does not match manifest: ' + name + ': ' + id);
        }
    }
    if (typescript && isFile(join(directory, 'rules.rs'))) throw new Error('Unexpected rules.rs: ' + id);
    if (!wasm && isFile(join(directory, 'rules.wasm'))) throw new Error('Unexpected rules.wasm: ' + id);
    for (const name of ['wasm.rs', 'wasm.ts', 'wasm.test.mjs']) {
        if (isFile(join(directory, name)) !== wasm) {
            throw new Error('Browser rules entrypoint does not match manifest: ' + name + ': ' + id);
        }
    }
    for (const name of ['Game.tsx', 'browser.test.mjs']) {
        if (isFile(join(directory, name)) !== solo) {
            throw new Error('Solo entrypoint does not match manifest: ' + name + ': ' + id);
        }
    }
    for (const name of ['Local.tsx', 'local.test.mjs']) {
        if (isFile(join(directory, name)) !== local) {
            throw new Error('Local play entrypoint does not match manifest: ' + name + ': ' + id);
        }
    }
    for (const name of ['Party.tsx', 'party.rs', 'party.test.mjs']) {
        if (isFile(join(directory, name)) !== Boolean(manifest.modes.party)) {
            throw new Error('Party entrypoint does not match manifest: ' + name + ': ' + id);
        }
    }
    return { directory, manifest, test: join(directory, typescript ? 'rules.test.mjs' : 'wasm.test.mjs') };
}

export function cartridges(id) {
    const entries = readdirSync('games', { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name));
    const selected = id ? entries.filter((entry) => entry.name === id) : entries;
    if (!selected.length) throw new Error('No matching game: ' + (id ?? 'all'));

    return selected.map((entry) => inspectCartridge(join('games', entry.name), entry.name));
}
