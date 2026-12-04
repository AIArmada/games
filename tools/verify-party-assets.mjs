import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';

for (const { directory, manifest } of cartridges()) {
    if (!manifest.modes.includes('party')) continue;
    const test = resolve(directory, 'party-assets.test.mjs');
    if (existsSync(test)) await import(pathToFileURL(test).href);
}
