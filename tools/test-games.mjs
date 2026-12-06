import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { cartridges } from './cartridges.mjs';
import { hasBrowser } from './mode-contract.mjs';

const id = process.argv[2];
const args = ['tools/build-games.mjs'];
if (id) args.push(id);
const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

for (const { manifest, test } of cartridges(id)) {
    if (hasBrowser(manifest)) await import(pathToFileURL(resolve(test)).href);
}
