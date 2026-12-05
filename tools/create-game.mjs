import {
    constants,
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { inspectCartridge } from './cartridges.mjs';

function inside(parent, child) {
    const path = relative(parent, child);
    return path === '' || (path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path));
}

function formatManifest(manifest) {
    return (
        '{\n' +
        Object.entries(manifest)
            .map(([key, value]) => {
                const rendered = Array.isArray(value)
                    ? '[' + value.map((item) => JSON.stringify(item)).join(', ') + ']'
                    : JSON.stringify(value, null, 4).replaceAll('\n', '\n    ');
                return '    ' + JSON.stringify(key) + ': ' + rendered;
            })
            .join(',\n') +
        '\n}\n'
    );
}

function wasmAdapter(names) {
    if (
        !Array.isArray(names) ||
        !names.length ||
        names.some(
            (name) => typeof name !== 'string' || !/^[a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)*$/.test(name) || name === 'then',
        ) ||
        new Set(names).size !== names.length
    ) {
        throw new Error('Provide unique snake_case WASM exports, excluding then');
    }

    return (
        "import { loadWasm } from '../../resources/js/features/games/loadWasm';\n" +
        "import url from './rules.wasm?url';\n\n" +
        'export async function loadRules() {\n' +
        '    const exported = await loadWasm(url);\n' +
        '    return {\n' +
        names
            .map((name) => {
                const key = name.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
                return '        ' + key + ": exported('" + name + "'),";
            })
            .join('\n') +
        '\n    };\n}\n\nexport type Rules = Awaited<ReturnType<typeof loadRules>>;\n'
    );
}

function copySources(source, destination, topLevel = true) {
    for (const entry of readdirSync(source, { withFileTypes: true })) {
        if (topLevel && entry.name === 'cartridge.json') continue;
        if (
            entry.name.startsWith('.') ||
            entry.name === 'node_modules' ||
            (topLevel && ['game.json', 'wasm.ts', 'rules.wasm'].includes(entry.name))
        ) {
            throw new Error('Unexpected staged source: ' + entry.name);
        }
        const from = join(source, entry.name);
        const to = join(destination, entry.name);
        if (entry.isDirectory()) {
            mkdirSync(to);
            copySources(from, to, false);
        } else if (entry.isFile()) {
            copyFileSync(from, to, constants.COPYFILE_EXCL);
        } else {
            throw new Error('Only regular files and directories are supported: ' + from);
        }
    }
}

export function createCartridge({ root, id, source, dryRun = false }) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error('Invalid cartridge slug');
    root = realpathSync(root);
    source = realpathSync(source);
    const games = realpathSync(join(root, 'games'));
    if (inside(source, root) || inside(games, source)) {
        throw new Error('Stage the complete cartridge outside the catalog and outside the repository root itself');
    }

    const destination = join(games, id);
    if (existsSync(destination)) throw new Error('Cartridge already exists: ' + id);
    const specPath = join(source, 'cartridge.json');
    if (!lstatSync(specPath).isFile()) throw new Error('cartridge.json must be a regular file');
    const spec = JSON.parse(readFileSync(specPath, 'utf8'));
    const metadata = spec.manifest;
    if (
        !metadata ||
        typeof metadata !== 'object' ||
        Array.isArray(metadata) ||
        Object.hasOwn(metadata, 'id') ||
        Object.hasOwn(metadata, 'runtime')
    ) {
        throw new Error('Specify manifest metadata without the generated id or runtime');
    }
    const solo = Array.isArray(metadata.modes) && metadata.modes.includes('solo');
    const manifest = { id, ...metadata, runtime: solo ? 'rust-wasm' : 'rust-server' };
    if (!solo && Object.hasOwn(spec, 'wasmExports')) throw new Error('Party-only games must not declare WASM exports');
    const adapter = solo ? wasmAdapter(spec.wasmExports) : null;
    const stage = mkdtempSync(join(root, '.cartridge-'));
    try {
        copySources(source, stage);
        writeFileSync(join(stage, 'game.json'), formatManifest(manifest));
        if (adapter !== null) writeFileSync(join(stage, 'wasm.ts'), adapter);
        inspectCartridge(stage, id);
        if (!dryRun) {
            mkdirSync(destination);
            try {
                copySources(stage, destination, false);
            } catch (error) {
                rmSync(destination, { recursive: true, force: true });
                throw error;
            }
        }
        return {
            id,
            directory: destination,
            generated: solo ? ['game.json', 'wasm.ts'] : ['game.json'],
            created: !dryRun,
        };
    } finally {
        rmSync(stage, { recursive: true, force: true });
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    try {
        const { values, positionals } = parseArgs({
            allowPositionals: true,
            options: { 'dry-run': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
        });
        if (values.help) {
            console.log('Usage: npm run games:create -- <slug> <complete-source-directory> [--dry-run]');
        } else {
            if (positionals.length !== 2) throw new Error('Provide a slug and complete source directory; see --help');
            console.log(
                JSON.stringify(
                    createCartridge({
                        root: process.cwd(),
                        id: positionals[0],
                        source: positionals[1],
                        dryRun: values['dry-run'],
                    }),
                    null,
                    2,
                ),
            );
        }
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
