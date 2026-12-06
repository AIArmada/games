import assert from 'node:assert/strict';
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCartridge } from './create-game.mjs';
import { inspectCartridge } from './cartridges.mjs';

const original = 'games/number-trail';

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'game-factory-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'games'));
    const source = join(root, 'source');
    cpSync(original, source, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(source, 'game.json'), 'utf8'));
    delete manifest.id;
    delete manifest.runtime;
    for (const name of ['game.json', 'wasm.ts', 'rules.wasm']) rmSync(join(source, name), { force: true });
    const spec = {
        manifest,
        wasmExports: ['reset', 'count', 'number_at', 'select', 'next_number', 'mistakes', 'finished'],
    };
    writeFileSync(join(source, 'cartridge.json'), JSON.stringify(spec));
    return { root, id: 'number-trail', source, spec };
}

await test('dry run and generation reproduce the actual Number Trail cartridge without leftovers', (t) => {
    const options = fixture(t);
    const dry = createCartridge({ ...options, dryRun: true });
    assert.equal(dry.created, false);
    assert.ok(!existsSync(dry.directory));
    assert.deepEqual(readdirSync(options.root).sort(), ['games', 'source']);

    const result = createCartridge(options);
    assert.equal(result.created, true);
    assert.equal(inspectCartridge(result.directory, options.id).manifest.id, options.id);
    for (const name of ['game.json', 'wasm.ts']) {
        assert.equal(readFileSync(join(result.directory, name), 'utf8'), readFileSync(join(original, name), 'utf8'));
    }
    assert.ok(!existsSync(join(result.directory, 'cartridge.json')));
    assert.deepEqual(readdirSync(options.root).sort(), ['games', 'source']);
    assert.throws(() => createCartridge(options), /already exists/);
});

await test('rejects invalid slugs, missing source and inconsistent party declarations without publishing', (t) => {
    const options = fixture(t);
    assert.throws(() => createCartridge({ ...options, id: '../escape' }), /Invalid cartridge slug/);
    const specPath = join(options.source, 'cartridge.json');
    options.spec.manifest.modes = ['solo', 'party'];
    writeFileSync(specPath, JSON.stringify(options.spec));
    assert.throws(() => createCartridge(options), /Party entrypoint/);
    options.spec.manifest.modes = ['solo', 'local-duel'];
    writeFileSync(specPath, JSON.stringify(options.spec));
    assert.throws(() => createCartridge(options), /Local play entrypoint/);
    options.spec.manifest.modes = ['solo', 'local-turns'];
    writeFileSync(specPath, JSON.stringify(options.spec));
    assert.throws(() => createCartridge(options), /Local play entrypoint/);
    options.spec.manifest.modes = ['solo'];
    writeFileSync(specPath, JSON.stringify(options.spec));
    rmSync(join(options.source, 'browser.test.mjs'));
    assert.throws(() => createCartridge(options), /Solo entrypoint.*browser.test.mjs/);
    assert.deepEqual(readdirSync(join(options.root, 'games')), []);
    assert.deepEqual(readdirSync(options.root).sort(), ['games', 'source']);
});

await test('rejects duplicate or unsafe exports and staged symlinks', (t) => {
    const options = fixture(t);
    const specPath = join(options.source, 'cartridge.json');
    const exports = options.spec.wasmExports;
    for (const invalid of [['reset', 'reset'], ['then'], ['invalid-name']]) {
        options.spec.wasmExports = invalid;
        writeFileSync(specPath, JSON.stringify(options.spec));
        assert.throws(() => createCartridge(options), /unique snake_case/);
    }
    options.spec.wasmExports = exports;
    writeFileSync(specPath, JSON.stringify(options.spec));
    symlinkSync(join(options.source, 'Game.tsx'), join(options.source, 'linked.tsx'));
    assert.throws(() => createCartridge(options), /Only regular files/);
    assert.deepEqual(readdirSync(join(options.root, 'games')), []);
    assert.deepEqual(readdirSync(options.root).sort(), ['games', 'source']);
});

await test('rejects invalid solo player range before publication', (t) => {
    const options = fixture(t);
    options.spec.manifest.minPlayers = 2;
    writeFileSync(join(options.source, 'cartridge.json'), JSON.stringify(options.spec));
    assert.throws(() => createCartridge(options), /Invalid player range/);
});

await test('party-only sources publish without generated WASM or solo entrypoints', (t) => {
    const options = fixture(t);
    options.spec.manifest.modes = ['party'];
    options.spec.manifest.minPlayers = 2;
    options.spec.manifest.maxPlayers = 4;
    delete options.spec.wasmExports;
    for (const name of ['Game.tsx', 'rules.rs', 'wasm.rs', 'wasm.test.mjs', 'browser.test.mjs']) {
        rmSync(join(options.source, name));
    }
    for (const name of ['Party.tsx', 'party.rs', 'party.test.mjs']) {
        cpSync(join('games/fast-tap', name), join(options.source, name));
    }
    cpSync(join('games/fast-tap', 'rules.rs'), join(options.source, 'rules.rs'));
    writeFileSync(join(options.source, 'cartridge.json'), JSON.stringify(options.spec));
    const result = createCartridge(options);
    assert.deepEqual(result.generated, ['game.json']);
    assert.equal(inspectCartridge(result.directory, options.id).manifest.runtime, 'rust-server');
    assert.ok(!existsSync(join(result.directory, 'Game.tsx')));
    assert.ok(!existsSync(join(result.directory, 'wasm.ts')));
});
