import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cartridges } from './cartridges.mjs';

const id = process.argv[2];
if (!id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error('Usage: npm run games:trial -- <slug>');
const [{ directory, manifest }] = cartridges(id);
if (!manifest.modes.includes('solo')) throw new Error('Portable trials require solo mode');
const compile = spawnSync(process.execPath, ['tools/build-games.mjs', id], { stdio: 'inherit' });
if (compile.error) throw compile.error;
if (compile.status !== 0) process.exit(compile.status ?? 1);

const root = process.cwd();
const entry = resolve(root, 'tools/.trial-entry.mjs');
const resolved = '\0playroom-trial-entry';
const output = await build({
    configFile: false,
    root,
    publicDir: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [
        {
            name: 'playroom-trial-entry',
            resolveId(source) {
                if (source === entry) return resolved;
            },
            load(source) {
                if (source !== resolved) return;
                return [
                    'import Game from ' + JSON.stringify(resolve(directory, 'Game.tsx')) + ';',
                    'import { mountTrial } from ' + JSON.stringify(resolve(root, 'tools/trial-shell.tsx')) + ';',
                    'import ' + JSON.stringify(resolve(root, 'resources/css/app.css')) + ';',
                    'mountTrial(Game, ' +
                        JSON.stringify({ id: manifest.id, translations: manifest.translations }) +
                        ');',
                ].join('\n');
            },
        },
        react(),
        tailwindcss(),
    ],
    build: {
        target: 'es2022',
        write: false,
        minify: true,
        sourcemap: false,
        cssCodeSplit: false,
        assetsInlineLimit: () => true,
        lib: { entry, name: 'PlayroomTrial', formats: ['iife'], fileName: 'trial' },
    },
});
const files = (Array.isArray(output) ? output : [output]).flatMap((result) => result.output);
const chunks = files.filter((file) => file.type === 'chunk');
const assets = files.filter((file) => file.type === 'asset');
if (chunks.length !== 1 || chunks[0].imports.length || chunks[0].dynamicImports.length) {
    throw new Error('Portable trial must contain exactly one self-contained script');
}
if (assets.length !== 1 || !assets[0].fileName.endsWith('.css')) {
    throw new Error('Portable trial must inline every asset except its single stylesheet');
}
function escapeHtml(value) {
    return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

async function thirdPartyNotices(modules) {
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
    return escapeHtml(notices.join('\n\n' + '='.repeat(48) + '\n\n'));
}

const script = chunks[0].code.replace(/<\/script/gi, '<\\/script');
const css = Buffer.from(assets[0].source)
    .toString('utf8')
    .replace(/<\/style/gi, '<\\/style');
const hash = createHash('sha256').update(script).digest('base64');
const csp = [
    "default-src 'none'",
    "script-src 'sha256-" + hash + "' 'wasm-unsafe-eval'",
    "style-src 'unsafe-inline'",
    'connect-src data:',
    'img-src data: blob:',
    'font-src data:',
    "base-uri 'none'",
    "form-action 'none'",
].join('; ');
const title = escapeHtml(manifest.translations.en.title);
const notices = await thirdPartyNotices(chunks[0].modules);
const html =
    '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="' +
    csp +
    '">' +
    '<title>' +
    title +
    ' · Playroom trial</title><style>' +
    css +
    '</style></head>' +
    '<body><div id="trial"></div><script>' +
    script +
    '</script><details id="third-party-notices" style="max-width:72rem;margin:1rem auto;padding:1rem;overflow-wrap:anywhere">' +
    '<summary>Third-party software notices / Notis perisian pihak ketiga</summary><pre style="white-space:pre-wrap">' +
    notices +
    '</pre></details></body></html>\n';
const bytes = Buffer.from(html);
if (bytes.length > 2 * 1024 * 1024) throw new Error('Portable trial exceeds the initial 2 MiB HTML budget');
await mkdir('trial-artifacts', { recursive: true });
const destination = resolve('trial-artifacts', id + '.html');
await writeFile(destination, bytes);
console.log(
    'Portable trial: ' + destination + ' (' + bytes.length + ' bytes; gzip ' + gzipSync(bytes).length + ' bytes)',
);
