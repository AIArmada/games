import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import assert from 'node:assert/strict';

const root = 'node_modules/three';
const manifest = JSON.parse(readFileSync(root + '/package.json', 'utf8'));
const entry = manifest.exports?.['.']?.import ?? manifest.module;
assert.equal(typeof entry, 'string');
assert.ok(entry.startsWith('./') || entry.startsWith('build/'));
const relative = posix.normalize(entry);
assert.ok(!relative.startsWith('../') && !relative.startsWith('/'));
const minified = relative.replace(/\.js$/, '.min.js');
const selected = existsSync(root + '/' + minified) ? minified : relative;
assert.ok(existsSync(root + '/' + selected), 'Missing Three.js package entry: ' + selected);
console.log('Three.js ' + manifest.version + ' browser entry: ' + selected);
console.log('Package module directory: ' + dirname(selected));
writeFileSync('three-entry.mjs', "export * from './" + root + '/' + selected + "';\n");
