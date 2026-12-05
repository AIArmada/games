import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function isFile(path) {
    return existsSync(path) && statSync(path).isFile();
}

export function inspectCartridge(directory, id) {
    const manifest = JSON.parse(readFileSync(join(directory, 'game.json'), 'utf8'));
    if (manifest.id !== id) throw new Error('Game ID must match directory: ' + id);
    if (!Array.isArray(manifest.modes)) throw new Error('Game modes must be an array: ' + id);
    if (manifest.runtime !== 'rust-wasm') throw new Error('Unsupported runtime: ' + id);
    const required = [
        'Game.tsx',
        'thumbnail.svg',
        'rules.rs',
        'wasm.rs',
        'wasm.ts',
        'wasm.test.mjs',
        'browser.test.mjs',
    ];
    for (const name of required) {
        if (!isFile(join(directory, name))) throw new Error('Missing ' + name + ': ' + id);
    }
    for (const name of ['Party.tsx', 'party.rs', 'party.test.mjs']) {
        if (isFile(join(directory, name)) !== manifest.modes.includes('party')) {
            throw new Error('Party entrypoint does not match manifest: ' + name + ': ' + id);
        }
    }
    const { minPlayers, maxPlayers } = manifest;
    const validRange =
        Number.isInteger(minPlayers) &&
        Number.isInteger(maxPlayers) &&
        (manifest.modes.includes('party')
            ? minPlayers >= 1 && maxPlayers >= 2 && maxPlayers <= 8 && minPlayers <= maxPlayers
            : minPlayers === 1 && maxPlayers === 1);
    if (!validRange) throw new Error('Invalid player range for declared modes: ' + id);
    return { directory, manifest, source: join(directory, 'wasm.rs'), test: join(directory, 'wasm.test.mjs') };
}

export function cartridges(id) {
    const entries = readdirSync('games', { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name));
    const selected = id ? entries.filter((entry) => entry.name === id) : entries;
    if (!selected.length) throw new Error('No matching game: ' + (id ?? 'all'));

    return selected.map((entry) => inspectCartridge(join('games', entry.name), entry.name));
}
