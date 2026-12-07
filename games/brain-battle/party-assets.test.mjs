import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const bank = JSON.parse(readFileSync(new URL('./party-questions.json', import.meta.url), 'utf8')).questions;
const assets = ['public/build', 'public/offline'].flatMap((directory) =>
    readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()),
);
assert.ok(
    assets.some((entry) => entry.name.endsWith('.js')),
    'Production assets were not built',
);
for (const asset of assets) {
    const path = join(asset.parentPath, asset.name);
    const bytes = readFileSync(path);
    assert.ok(!bytes.includes('party-questions.json'), 'Private quiz bank reference shipped: ' + path);
    for (const item of bank) {
        assert.ok(!bytes.includes(item.en.question), 'Private quiz question shipped: ' + path);
    }
}
console.log('Verified server-only quiz bank is excluded from all production browser assets');
