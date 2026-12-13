import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { cartridges } from './cartridges.mjs';

const mib = 1024 ** 2;
const tiers = {
    lightweight: [5, 25],
    casual: [10, 75],
    standard: [20, 250],
    premium: [40, 500],
    immersive: [50, 1024],
};

export function modeBudget(capability, policy) {
    const tier = policy === undefined ? (capability.renderer === 'webgl2' ? 'standard' : 'lightweight') : policy?.tier;
    if (typeof tier !== 'string' || !Object.hasOwn(tiers, tier)) throw new Error('Unknown delivery tier');
    const [initial, total] = tiers[tier];
    const extension = policy?.totalMiB;
    const allowed = extension === undefined ? ['tier'] : ['tier', 'totalMiB', 'review'];
    if (policy && Object.keys(policy).some((key) => !allowed.includes(key))) {
        throw new Error('Unknown delivery policy field');
    }
    if (
        extension !== undefined &&
        (tier !== 'immersive' ||
            !Number.isInteger(extension) ||
            extension <= total ||
            !Number.isSafeInteger(extension * mib) ||
            typeof policy.review !== 'string' ||
            !/^https:\/\/github\.com\/AIArmada\/games\/issues\/[1-9]\d*$/.test(policy.review))
    ) {
        throw new Error('Immersive extension requires an integer above 1024 MiB and a review issue');
    }
    return {
        tier,
        initialGzipBytes: initial * mib,
        totalGzipBytes: (extension ?? total) * mib,
        review: policy?.review,
    };
}

export function checkBudget(budget, initial, deferred, source) {
    if (initial > budget.initialGzipBytes)
        throw new Error('Initial cartridge gzip budget exceeded: ' + source + ' (' + initial + ')');
    const total = initial + deferred;
    if (total > budget.totalGzipBytes)
        throw new Error('Total cartridge gzip budget exceeded: ' + source + ' (' + total + ')');
    return total;
}

function delivery({ directory, manifest }) {
    const file = join(directory, 'delivery.json');
    const policies = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    if (
        !policies ||
        typeof policies !== 'object' ||
        Array.isArray(policies) ||
        Object.keys(policies).some((mode) => !Object.hasOwn(manifest.modes, mode))
    ) {
        throw new Error('Invalid delivery modes: ' + manifest.id);
    }
    return { ...manifest, policies };
}

export function assetClosure(manifest, keys, deferredOutside) {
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

export function measureAssets(manifest, games, read) {
    const closure = (keys, outside) => assetClosure(manifest, keys, outside);
    function entry(source) {
        const key = Object.hasOwn(manifest, source)
            ? source
            : Object.keys(manifest).find((candidate) => manifest[candidate].src === source);
        if (!key) throw new Error('Missing production manifest entry: ' + source);
        return key;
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
            const deferredFiles = new Set(
                [...closure(keys, shell)].filter((file) => !assets.has(file) && !shell.has(file)),
            );
            const deferred = totals(deferredFiles);
            const budget = modeBudget(game.modes[mode], game.policies?.[mode]);
            const totalGzipBytes = checkBudget(budget, size.gzipBytes, deferred.gzipBytes, source);
            modes.push({
                id: game.id,
                mode,
                budget,
                initial: totals(assets),
                incremental: size,
                deferred,
                totalGzipBytes,
            });
        }
    }
    return { shell: totals(shell), modes };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const directory = 'public/build';
    const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
    const report = measureAssets(manifest, cartridges().map(delivery), (file) => {
        if (isAbsolute(file) || file.split('/').includes('..') || file.includes('\\')) {
            throw new Error('Invalid production asset path: ' + file);
        }
        return readFileSync(join(directory, file));
    });
    mkdirSync('browser-artifacts', { recursive: true });
    writeFileSync('browser-artifacts/asset-budget.json', JSON.stringify(report, null, 2) + '\n');
    console.log('Production cartridge asset budgets passed: ' + JSON.stringify(report));
}
