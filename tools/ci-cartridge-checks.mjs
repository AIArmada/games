import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';
import { hasBrowser } from './mode-contract.mjs';

const journeys = new Set([
    'wasm.test.mjs',
    'browser.test.mjs',
    'local.test.mjs',
    'party.test.mjs',
    'party-assets.test.mjs',
    'trial.test.mjs',
    'offline.test.mjs',
]);

export function unitTests(directory, root = directory) {
    return readdirSync(directory, { withFileTypes: true })
        .flatMap((entry) => {
            const path = join(directory, entry.name);
            if (entry.isSymbolicLink()) throw new Error('Unexpected cartridge symlink: ' + path);
            if (entry.isDirectory()) {
                return entry.name.startsWith('.wasm-build-') ? [] : unitTests(path, root);
            }
            if (!entry.isFile() || !entry.name.endsWith('.test.mjs')) return [];
            return directory === root && journeys.has(entry.name) ? [] : [path];
        })
        .sort((a, b) => a.localeCompare(b));
}

function run(args) {
    const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Cartridge verification failed: ' + args.join(' '));
}

export function selectedCartridges(ids, catalog) {
    assert.ok(Array.isArray(ids) && ids.every((id) => typeof id === 'string'));
    assert.equal(new Set(ids).size, ids.length, 'Duplicate cartridge selection');
    const byId = new Map(catalog.map((entry) => [entry.manifest.id, entry]));
    return ids.map((id) => {
        assert.ok(byId.has(id), 'Unknown cartridge selection: ' + id);
        return byId.get(id);
    });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [kind] = process.argv.slice(2);
    assert.ok(['wasm', 'units', 'party-assets'].includes(kind), 'Unknown cartridge verification: ' + kind);
    const selected = selectedCartridges(JSON.parse(process.env.CI_GAMES ?? 'null'), cartridges());
    for (const { directory, manifest } of selected) {
        if (kind === 'wasm') {
            assert.ok(hasBrowser(manifest), 'WASM selection contains a server-only game');
            run(['tools/test-games.mjs', manifest.id]);
        } else if (kind === 'units') {
            const tests = unitTests(directory);
            if (tests.length) run(['--test', ...tests]);
        } else if (manifest.modes.party) {
            run(['tools/verify-party-assets.mjs', manifest.id]);
        }
    }
}
