import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cartridges } from './cartridges.mjs';
import { thirdPartyNotices } from './third-party-notices.mjs';
import { offlineWorker } from './offline-worker.mjs';

const root = process.cwd();
const directory = resolve(root, 'public/offline');
const games = cartridges()
    .map(({ manifest }) => ({
        ...manifest,
        modes: Object.fromEntries(Object.entries(manifest.modes).filter(([mode]) => mode !== 'party')),
    }))
    .filter((game) => Object.keys(game.modes).length > 0);
if (!games.length) throw new Error('Offline library requires browser cartridges');

const result = await build({
    configFile: false,
    root: resolve(root, 'tools/offline'),
    base: '/offline/',
    publicDir: false,
    plugins: [react(), tailwindcss()],
    define: { __OFFLINE_CATALOG__: JSON.stringify(games) },
    resolve: { alias: { '@': resolve(root, 'resources/js') } },
    build: {
        outDir: directory,
        emptyOutDir: true,
        target: 'es2022',
        assetsInlineLimit: 0,
        sourcemap: false,
    },
});

const modules = Object.assign(
    {},
    ...(Array.isArray(result) ? result : [result]).flatMap(({ output }) =>
        output.filter((file) => file.type === 'chunk').map((file) => file.modules),
    ),
);
for (const module of Object.keys(modules)) {
    const path = module.replaceAll('\\', '/').split('?')[0];
    if (
        /\/resources\/js\/features\/rooms\//.test(path) ||
        /\/games\/[^/]+\/(?:Party\.tsx|server\/|party-[^/]+)$/.test(path)
    ) {
        throw new Error('Private room module in offline library: ' + path);
    }
}
await writeFile(resolve(directory, 'notices.txt'), await thirdPartyNotices(root, modules));
await writeFile(
    resolve(directory, 'icon.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="100" fill="#196f62"/><path fill="#fff8ee" d="M170 115h100c81 0 125 49 125 116s-44 116-125 116h-38v67h-62zm62 61v110h38c40 0 61-20 61-55s-21-55-61-55z"/></svg>',
);
await writeFile(
    resolve(directory, 'manifest.webmanifest'),
    JSON.stringify({
        name: 'Playroom Offline',
        short_name: 'Playroom',
        start_url: '/offline/index.html',
        scope: '/offline/',
        display: 'standalone',
        background_color: '#fff8ee',
        theme_color: '#196f62',
        icons: [{ src: '/offline/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    }),
);
const index = resolve(directory, 'index.html');
await writeFile(
    index,
    (await readFile(index, 'utf8')).replace(
        '</head>',
        '<link rel="manifest" href="/offline/manifest.webmanifest" /></head>',
    ),
);

const entries = [];
let total = 0;
for (const file of (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => resolve(entry.parentPath, entry.name).slice(directory.length + 1))
    .sort()) {
    if (!/^[a-zA-Z0-9_./-]+$/.test(file) || file.split('/').some((part) => part === '..')) {
        throw new Error('Invalid offline asset path: ' + file);
    }
    const bytes = await readFile(resolve(directory, file));
    total += bytes.length;
    entries.push(['/offline/' + file, createHash('sha256').update(bytes).digest('hex')]);
}
if (total > 32 * 1024 * 1024) throw new Error('Offline library exceeds 32 MiB asset budget');
const revision = createHash('sha256').update(offlineWorker(entries, 'revision')).digest('hex');
await writeFile(resolve(directory, 'sw.js'), offlineWorker(entries, revision));
console.log('Offline library: ' + games.length + ' cartridges; ' + total + ' verified bytes; revision ' + revision);
