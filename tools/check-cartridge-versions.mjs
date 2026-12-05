import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

function git(cwd, ...args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

function snapshot(cwd, ref) {
    const commit = git(cwd, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
    const games = new Map();
    for (const entry of git(cwd, 'ls-tree', '-r', '-z', '--full-tree', commit, '--', 'games').split('\0')) {
        if (!entry) continue;
        const tab = entry.indexOf('\t');
        const metadata = entry.slice(0, tab);
        const [, id, ...parts] = entry.slice(tab + 1).split('/');
        if (!parts.length) continue;
        if (!games.has(id)) games.set(id, new Map());
        games.get(id).set(parts.join('/'), metadata);
    }
    return games;
}

function manifest(cwd, files, id) {
    const entry = files.get('game.json');
    if (!entry || !/^100(?:644|755) blob [0-9a-f]+$/.test(entry)) throw new Error('Missing regular manifest: ' + id);
    const { version, ...metadata } = JSON.parse(git(cwd, 'cat-file', 'blob', entry.split(' ')[2]));
    if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
        throw new Error('Invalid manifest version: ' + id);
    }
    const numbers = version.split('.').map(Number);
    if (numbers.some((number) => number > 0xffffffff)) throw new Error('Invalid manifest version: ' + id);
    return { version, numbers, metadata };
}

function runtimeFiles(files) {
    return new Map([...files].filter(([path]) => path !== 'game.json' && !/\.test\.mjs$|\.md$/i.test(path)));
}

export function verifyVersions(base, head = 'HEAD', cwd = process.cwd()) {
    const before = snapshot(cwd, base);
    const after = snapshot(cwd, head);
    const errors = [];
    for (const [id, files] of after) {
        const next = manifest(cwd, files, id);
        const previousFiles = before.get(id);
        if (!previousFiles) continue;
        const previous = manifest(cwd, previousFiles, id);
        const difference = next.numbers.map((number, index) => number - previous.numbers[index]).find(Boolean) ?? 0;
        const changed =
            !isDeepStrictEqual(previous.metadata, next.metadata) ||
            !isDeepStrictEqual(runtimeFiles(previousFiles), runtimeFiles(files));
        if (difference < 0 || (changed && difference === 0)) {
            errors.push(id + ': version must increase from ' + previous.version + ' (found ' + next.version + ')');
        }
    }
    return errors;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [base, head = 'HEAD'] = process.argv.slice(2);
    if (!base) throw new Error('Usage: node tools/check-cartridge-versions.mjs BASE [HEAD]');
    const errors = verifyVersions(base, head);
    if (errors.length) {
        console.error(errors.join('\n'));
        process.exitCode = 1;
    } else {
        console.log('Verified cartridge version progression');
    }
}
