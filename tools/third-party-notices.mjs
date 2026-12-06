import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function thirdPartyNotices(root, modules) {
    const packages = new Set([resolve(root, 'node_modules/tailwindcss')]);
    for (const module of Object.keys(modules)) {
        const path = module.replaceAll('\\', '/').replace(/^\0/, '').split('?')[0];
        const boundary = path.lastIndexOf('/node_modules/');
        if (boundary < 0) continue;
        const start = boundary + '/node_modules/'.length;
        const parts = path.slice(start).split('/');
        const name = parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
        packages.add(path.slice(0, start) + name);
    }

    const notices = [];
    for (const directory of [...packages].sort()) {
        const info = JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8'));
        const names = (await readdir(directory)).filter((name) =>
            /^(?:licen[cs]e|copying|notice)(?:\..+)?$/i.test(name),
        );
        if (!names.length) throw new Error('Missing third-party license notice for ' + info.name);
        const texts = await Promise.all(names.sort().map((name) => readFile(resolve(directory, name), 'utf8')));
        notices.push(info.name + '@' + info.version + '\n' + texts.join('\n\n'));
    }
    return notices.join('\n\n' + '='.repeat(48) + '\n\n');
}

