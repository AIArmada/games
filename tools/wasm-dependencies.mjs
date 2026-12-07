import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';

const cacheName = '.wasm-cache.json';
const compilerFlags = [
    '--edition=2024',
    '--target=wasm32-unknown-unknown',
    '--crate-type=cdylib',
    '-C',
    'opt-level=s',
    '-C',
    'panic=abort',
    '-C',
    'strip=symbols',
    'wasm.rs',
];

function comparePaths(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}

function digest(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

function compilerOutput(args, cwd) {
    const result = spawnSync('rustc', args, { cwd, encoding: 'utf8' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Cannot identify Rust compiler: ' + result.stderr);
    return result.stdout.trim();
}

export function compilerIdentity(directory = process.cwd()) {
    return digest(
        JSON.stringify([
            compilerOutput(['-vV'], directory),
            compilerOutput(['--print', 'sysroot'], directory),
            compilerFlags,
            digest(readFileSync(new URL(import.meta.url))),
        ]),
    );
}

function privatePath(segments) {
    return segments.some(
        (name) =>
            name === 'server' ||
            name === 'party.rs' ||
            /^party-.*\.json$/.test(name) ||
            /\.test\./.test(name) ||
            name.startsWith('.wasm-build-') ||
            name === cacheName ||
            name === 'rules.wasm',
    );
}

export function verifyWasmDependencies(directory, depInfo) {
    const root = realpathSync(directory);
    if (/^# env-dep:/m.test(depInfo)) throw new Error('WASM cannot embed build environment variables');
    const rule = depInfo
        .replace(/\\\r?\n/g, ' ')
        .split(/\r?\n/)
        .find((line) => line.includes(': '));
    if (!rule) throw new Error('Missing rustc dependency rule');
    const dependencies = rule.slice(rule.indexOf(': ') + 2).match(/(?:\\ |[^\s])+/g) ?? [];
    const paths = new Set();
    for (const entry of dependencies) {
        const source = resolve(root, entry.replaceAll('\\ ', ' '));
        const owned = relative(root, source);
        const resolved = relative(root, realpathSync(source));
        if (
            [owned, resolved].some(
                (path) => !path || isAbsolute(path) || path.split(sep).includes('..') || privatePath(path.split(sep)),
            )
        ) {
            throw new Error('WASM dependency is outside public cartridge source: ' + entry);
        }
        paths.add(owned);
    }
    if (!paths.has('wasm.rs')) throw new Error('Missing WASM entrypoint in rustc dependencies');
    return [...paths].sort(comparePaths);
}

function sourceFiles(root, directory = root) {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        const owned = relative(root, path);
        if (privatePath(owned.split(sep))) return [];
        if (entry.isDirectory()) return sourceFiles(root, path);
        return entry.isFile() || entry.isSymbolicLink() ? [owned] : [];
    });
}

function fingerprint(root, identity, dependencies, files = sourceFiles(root)) {
    const modules = files.filter((path) => path.endsWith('.rs')).sort(comparePaths);
    const sources = dependencies.map((path) => [path, digest(readFileSync(join(root, path)))]);
    return digest(JSON.stringify([identity, modules, sources]));
}

function cached(root, identity) {
    try {
        const stamp = JSON.parse(readFileSync(join(root, cacheName), 'utf8'));
        if (stamp.identity !== identity || typeof stamp.depInfo !== 'string') return false;
        const dependencies = verifyWasmDependencies(root, stamp.depInfo);
        if (stamp.inputs !== fingerprint(root, identity, dependencies)) return false;
        const bytes = readFileSync(join(root, 'rules.wasm'));
        return stamp.output === digest(bytes) && WebAssembly.validate(bytes);
    } catch {
        return false;
    }
}

export function buildWasm(directory, identity = compilerIdentity(directory)) {
    const root = realpathSync(directory);
    if (cached(root, identity)) return false;
    const files = sourceFiles(root);
    const before = new Map(
        files.map((path) => {
            const resolved = relative(root, realpathSync(join(root, path)));
            if (isAbsolute(resolved) || resolved.split(sep).includes('..') || privatePath(resolved.split(sep))) {
                return [path, null];
            }
            return [path, digest(readFileSync(join(root, path)))];
        }),
    );
    const stage = mkdtempSync(join(root, '.wasm-build-'));
    const artifact = join(basename(stage), 'rules.wasm');
    const dependencies = join(basename(stage), 'rules.d');
    try {
        const result = spawnSync('rustc', [...compilerFlags, '--emit=link=' + artifact + ',dep-info=' + dependencies], {
            cwd: root,
            stdio: 'inherit',
        });
        if (result.error) throw result.error;
        if (result.status !== 0) throw new Error('WASM compilation failed: ' + directory);
        const depInfo = readFileSync(join(root, dependencies), 'utf8');
        const inputs = verifyWasmDependencies(root, depInfo);
        if (
            inputs.some((path) => before.get(path) !== digest(readFileSync(join(root, path)))) ||
            JSON.stringify(files.filter((path) => path.endsWith('.rs')).sort(comparePaths)) !==
                JSON.stringify(
                    sourceFiles(root)
                        .filter((path) => path.endsWith('.rs'))
                        .sort(comparePaths),
                )
        ) {
            throw new Error('WASM inputs changed during compilation: ' + directory);
        }
        const bytes = readFileSync(join(root, artifact));
        if (!WebAssembly.validate(bytes)) throw new Error('Compiler did not produce valid WASM: ' + directory);
        const stamp = {
            identity,
            depInfo,
            inputs: digest(
                JSON.stringify([
                    identity,
                    files.filter((path) => path.endsWith('.rs')).sort(comparePaths),
                    inputs.map((path) => [path, before.get(path)]),
                ]),
            ),
            output: digest(bytes),
        };
        writeFileSync(join(stage, cacheName), JSON.stringify(stamp));
        renameSync(join(root, artifact), join(root, 'rules.wasm'));
        renameSync(join(stage, cacheName), join(root, cacheName));
        return true;
    } finally {
        rmSync(stage, { recursive: true, force: true });
    }
}
