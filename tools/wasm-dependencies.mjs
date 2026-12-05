import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';

export function verifyWasmDependencies(directory, depInfo) {
    const root = realpathSync(directory);
    if (/^# env-dep:/m.test(depInfo)) throw new Error('WASM cannot embed build environment variables');
    const rule = depInfo
        .replace(/\\\r?\n/g, ' ')
        .split(/\r?\n/)
        .find((line) => line.includes(': '));
    if (!rule) throw new Error('Missing rustc dependency rule');
    const dependencies = rule.slice(rule.indexOf(': ') + 2).match(/(?:\\ |[^\s])+/g) ?? [];
    const resolved = new Set();
    for (const entry of dependencies) {
        const path = realpathSync(resolve(root, entry.replaceAll('\\ ', ' ')));
        const owned = relative(root, path);
        const segments = owned.split(sep);
        if (
            !owned ||
            isAbsolute(owned) ||
            segments.includes('..') ||
            segments.includes('server') ||
            segments.some((name) => name === 'party.rs' || /^party-.*\.json$/.test(name) || /\.test\./.test(name))
        ) {
            throw new Error('WASM dependency is outside public cartridge source: ' + entry);
        }
        resolved.add(path);
    }
    if (!resolved.has(join(root, 'wasm.rs'))) throw new Error('Missing WASM entrypoint in rustc dependencies');
}

export function buildWasm(directory) {
    const root = realpathSync(directory);
    const stage = mkdtempSync(join(root, '.wasm-build-'));
    const artifact = join(basename(stage), 'rules.wasm');
    const dependencies = join(basename(stage), 'rules.d');
    try {
        const result = spawnSync(
            'rustc',
            [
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
                '--emit=link=' + artifact + ',dep-info=' + dependencies,
            ],
            { cwd: root, stdio: 'inherit' },
        );
        if (result.error) throw result.error;
        if (result.status !== 0) throw new Error('WASM compilation failed: ' + directory);
        verifyWasmDependencies(root, readFileSync(join(root, dependencies), 'utf8'));
        renameSync(join(root, artifact), join(root, 'rules.wasm'));
    } finally {
        rmSync(stage, { recursive: true, force: true });
    }
}
