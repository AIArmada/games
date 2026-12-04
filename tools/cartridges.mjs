import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function cartridges(id) {
    const entries = readdirSync('games', { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name));
    const selected = id ? entries.filter((entry) => entry.name === id) : entries;
    if (!selected.length) throw new Error('No matching game: ' + (id ?? 'all'));

    return selected.map((entry) => {
        const directory = join('games', entry.name);
        const manifest = JSON.parse(readFileSync(join(directory, 'game.json'), 'utf8'));
        if (manifest.id !== entry.name) throw new Error('Game ID must match directory: ' + entry.name);
        const required = ['Game.tsx', 'thumbnail.svg', 'browser.test.mjs'];
        if (manifest.modes.includes('party')) required.push('Party.tsx', 'party.rs', 'party.test.mjs');
        for (const name of required) {
            if (!existsSync(join(directory, name))) throw new Error('Missing ' + name + ': ' + manifest.id);
        }
        const source = join(directory, 'wasm.rs');
        const test = join(directory, 'wasm.test.mjs');
        if (manifest.runtime === 'rust-wasm' && (!existsSync(source) || !existsSync(test))) {
            throw new Error('Rust/WASM cartridge requires wasm.rs and wasm.test.mjs: ' + manifest.id);
        }
        return { directory, manifest, source, test };
    });
}
