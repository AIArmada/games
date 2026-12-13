import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { cartridges } from './cartridges.mjs';

const MAX_INITIAL_GZIP_BYTES = 5 * 1024 * 1024;
const MAX_DEFERRED_GZIP_BYTES = 15 * 1024 * 1024;

export function measureAssets(
    manifest,
    games,
    read,
    limit = MAX_INITIAL_GZIP_BYTES,
    deferredLimit = MAX_DEFERRED_GZIP_BYTES,
) {
    function entry(source) {
        const key = Object.hasOwn(manifest, source)
            ? source
            : Object.keys(manifest).find((candidate) => manifest[candidate].src === source);
        if (!key) throw new Error('Missing production manifest entry: ' + source);
        return key;
    }

    function closure(keys, deferredOutside) {
        const visited = new Set();
        const files = new Set();
        function visit(key) {
            if (visited.has(key)) return;
            visited.add(key);
            const item = manifest[key];
            if (!item || typeof item.file !== 'string') throw new Error('Invalid manifest entry: ' + key);
            for (const file of [item.file, ...(item.css ?? []), ...(item.assets ?? [])]) {
                files.add(file);
            }
            for (const dependency of item.imports ?? []) visit(dependency);
            if (deferredOutside && !deferredOutside.has(item.file)) {
                for (const dependency of item.dynamicImports ?? []) visit(dependency);
            }
        }
        for (const key of keys) visit(key);
        return files;
    }

    const sizes = new Map();
    function totals(files) {
        let rawBytes = 0;
        let gzipBytes = 0;
        for (const file of files) {
            if (!sizes.has(file)) {
                const bytes = read(file);
                sizes.set(file, { raw: bytes.length, gzip: gzipSync(bytes).length });
            }
            const size = sizes.get(file);
            rawBytes += size.raw;
            gzipBytes += size.gzip;
        }
        return { files: files.size, rawBytes, gzipBytes };
    }

    const shell = closure([entry('resources/js/app.tsx'), entry('resources/js/pages/Games/Index.tsx')]);
    if ([...shell].some((file) => file.endsWith('.wasm'))) throw new Error('Catalog eagerly loads WASM');
    const modes = [];
    for (const game of games) {
        for (const mode of Object.keys(game.modes)) {
            const entrypoint = mode === 'solo' ? 'Game.tsx' : mode === 'party' ? 'Party.tsx' : 'Local.tsx';
            const source = 'games/' + game.id + '/' + entrypoint;
            const key = entry(source);
            if (shell.has(manifest[key].file)) throw new Error('Catalog eagerly loads cartridge: ' + source);
            const keys = [key];
            if (game.modes[mode].runtime === 'rust-wasm') {
                keys.push(entry('games/' + game.id + '/rules.wasm'));
            }
            const assets = closure(keys);
            const incremental = new Set([...assets].filter((file) => !shell.has(file)));
            const size = totals(incremental);
            if (size.gzipBytes > limit) {
                throw new Error('Initial cartridge gzip budget exceeded: ' + source + ' (' + size.gzipBytes + ')');
            }
            const deferredFiles = new Set(
                [...closure(keys, shell)].filter((file) => !assets.has(file) && !shell.has(file)),
            );
            const deferred = totals(deferredFiles);
            if (deferred.gzipBytes > deferredLimit) {
                throw new Error('Deferred cartridge gzip budget exceeded: ' + source + ' (' + deferred.gzipBytes + ')');
            }
            modes.push({ id: game.id, mode, initial: totals(assets), incremental: size, deferred });
        }
    }
    return { limitGzipBytes: limit, deferredLimitGzipBytes: deferredLimit, shell: totals(shell), modes };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const directory = 'public/build';
    const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
    const report = measureAssets(
        manifest,
        cartridges().map(({ manifest }) => manifest),
        (file) => {
            if (isAbsolute(file) || file.split('/').includes('..') || file.includes('\\')) {
                throw new Error('Invalid production asset path: ' + file);
            }
            return readFileSync(join(directory, file));
        },
    );
    mkdirSync('browser-artifacts', { recursive: true });
    writeFileSync('browser-artifacts/asset-budget.json', JSON.stringify(report, null, 2) + '\n');
    console.log('Production cartridge asset budgets passed: ' + JSON.stringify(report));
}
