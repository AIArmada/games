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
import { validateModes } from './mode-contract.mjs';

const original = 'games/number-trail';

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'game-factory-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'games'));
    const source = join(root, 'source');
    cpSync(original, source, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(source, 'game.json'), 'utf8'));
    delete manifest.id;
    for (const name of ['game.json', 'wasm.ts', 'rules.wasm', '.wasm-cache.json'])
        rmSync(join(source, name), { force: true });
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
    const solo = options.spec.manifest.modes.solo;
    const party = {
        ...solo,
        minPlayers: 2,
        maxPlayers: 4,
        runtime: 'rust-server',
        topology: 'server-room',
        display: 'shared-and-personal',
        relationship: 'competitive',
        authority: 'server',
        resultEligibility: 'private-session',
    };
    const local = {
        ...solo,
        minPlayers: 2,
        maxPlayers: 2,
        display: 'shared',
        relationship: 'competitive',
    };
    options.spec.manifest.modes = { solo, party };
    writeFileSync(specPath, JSON.stringify(options.spec));
    assert.throws(() => createCartridge(options), /Party entrypoint/);
    options.spec.manifest.modes = { solo, 'local-duel': { ...local, timing: 'realtime' } };
    writeFileSync(specPath, JSON.stringify(options.spec));
    assert.throws(() => createCartridge(options), /Local play entrypoint/);
    options.spec.manifest.modes = { solo, 'local-turns': { ...local, timing: 'turn-based' } };
    writeFileSync(specPath, JSON.stringify(options.spec));
    assert.throws(() => createCartridge(options), /Local play entrypoint/);
    options.spec.manifest.modes = { solo };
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
    options.spec.manifest.modes.solo.minPlayers = 2;
    writeFileSync(join(options.source, 'cartridge.json'), JSON.stringify(options.spec));
    assert.throws(() => createCartridge(options), /Invalid per-mode gameplay capability/);
});

await test('party-only sources publish without generated WASM or solo entrypoints', (t) => {
    const options = fixture(t);
    const party = JSON.parse(readFileSync('games/fast-tap/game.json', 'utf8')).modes.party;
    options.spec.manifest.modes = { party: { ...party, minPlayers: 2, maxPlayers: 4 } };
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
    assert.equal(inspectCartridge(result.directory, options.id).manifest.modes.party.runtime, 'rust-server');
    assert.ok(!existsSync(join(result.directory, 'Game.tsx')));
    assert.ok(!existsSync(join(result.directory, 'wasm.ts')));
});

await test('local-only sources publish WASM and local entrypoints without a solo wrapper', (t) => {
    const options = fixture(t);
    const original = JSON.parse(readFileSync('games/memory-match/game.json', 'utf8'));
    options.spec.manifest = {
        version: original.version,
        modes: { 'local-turns': original.modes['local-turns'] },
        translations: original.translations,
    };
    options.spec.wasmExports = [
        'reset',
        'turn',
        'score',
        'card_count',
        'pair_count',
        'reveal',
        'clear_mismatch',
        'visible',
        'matched',
        'attempts',
        'pairs',
        'has_mismatch',
        'finished',
    ];
    for (const name of readdirSync(options.source))
        rmSync(join(options.source, name), { recursive: true, force: true });
    for (const name of [
        'Board.tsx',
        'Local.tsx',
        'local.test.mjs',
        'rules.rs',
        'wasm.rs',
        'wasm.test.mjs',
        'thumbnail.svg',
    ]) {
        cpSync(join('games/memory-match', name), join(options.source, name));
    }
    writeFileSync(join(options.source, 'cartridge.json'), JSON.stringify(options.spec));
    const result = createCartridge(options);
    assert.deepEqual(result.generated, ['game.json', 'wasm.ts']);
    assert.deepEqual(Object.keys(inspectCartridge(result.directory, options.id).manifest.modes), ['local-turns']);
    assert.ok(!existsSync(join(result.directory, 'Game.tsx')));
});

await test('strict capability validation rejects obsolete and inconsistent declarations', () => {
    const manifest = JSON.parse(readFileSync('games/fast-tap/game.json', 'utf8'));
    assert.doesNotThrow(() => validateModes(manifest));
    for (const [field, value] of [
        ['minPlayers', 1],
        ['runtime', 'rust-server'],
        ['authority', 'server'],
        ['topology', 'server-room'],
        ['display', 'personal'],
        ['timing', 'turn-based'],
        ['resultEligibility', 'private-session'],
        ['inputs', ['keyboard', 'keyboard']],
        ['obsolete', true],
    ]) {
        const invalid = structuredClone(manifest);
        invalid.modes['local-duel'][field] = value;
        assert.throws(() => validateModes(invalid), /Invalid per-mode gameplay capability/);
    }
    const obsolete = { ...manifest, runtime: 'rust-wasm' };
    assert.throws(() => validateModes(obsolete), /canonical fields/);
    const missing = structuredClone(manifest);
    delete missing.modes.party.renderer;
    assert.throws(() => validateModes(missing), /Invalid per-mode gameplay capability/);
    assert.throws(() => validateModes({ ...manifest, modes: ['solo'] }));
});

await test('manifest translations require exactly the supported locales', (t) => {
    const manifest = JSON.parse(readFileSync('games/fast-tap/game.json', 'utf8'));
    assert.doesNotThrow(() => validateModes(manifest));
    const reordered = structuredClone(manifest);
    reordered.translations = { ms: manifest.translations.ms, en: manifest.translations.en };
    assert.doesNotThrow(() => validateModes(reordered));
    for (const locale of ['en', 'ms']) {
        const invalid = structuredClone(manifest);
        delete invalid.translations[locale];
        assert.throws(() => validateModes(invalid), /exactly match the supported locales/, locale);
    }
    for (const locale of ['zh-Hans', 'ta', 'EN', 'en-US', 'ms-MY', ' en', 'ms ']) {
        const invalid = structuredClone(manifest);
        invalid.translations[locale] = structuredClone(manifest.translations.en);
        assert.throws(() => validateModes(invalid), /exactly match the supported locales/, locale);
    }
    for (const [remove, add] of [
        ['en', 'EN'],
        ['en', 'en-US'],
        ['ms', 'MS'],
        ['ms', 'ms-MY'],
    ]) {
        const invalid = structuredClone(manifest);
        invalid.translations[add] = invalid.translations[remove];
        delete invalid.translations[remove];
        assert.throws(() => validateModes(invalid), /exactly match the supported locales/, add);
    }
    for (const locale of ['en', 'ms']) {
        for (const field of ['title', 'description', 'category']) {
            const invalid = structuredClone(manifest);
            invalid.translations[locale][field] = ' ';
            assert.throws(() => validateModes(invalid), /Invalid translation/, locale + ' ' + field);
        }
    }

    const options = fixture(t);
    options.spec.manifest.translations['zh-Hans'] = structuredClone(options.spec.manifest.translations.en);
    writeFileSync(join(options.source, 'cartridge.json'), JSON.stringify(options.spec));
    assert.throws(() => createCartridge(options), /exactly match the supported locales/);
    assert.deepEqual(readdirSync(join(options.root, 'games')), []);
});

await test('cooperative manifest requires multiple server players and turn-based timing', () => {
    const relay = JSON.parse(readFileSync('games/circuit-relay/game.json', 'utf8'));
    assert.doesNotThrow(() => validateModes(relay));
    for (const [field, value] of [
        ['minPlayers', 1],
        ['timing', 'realtime'],
        ['authority', 'local'],
        ['relationship', 'team'],
    ]) {
        const invalid = structuredClone(relay);
        invalid.modes.party[field] = value;
        assert.throws(() => validateModes(invalid), /Invalid per-mode gameplay capability/);
    }
    const local = JSON.parse(readFileSync('games/memory-match/game.json', 'utf8'));
    local.modes['local-turns'].relationship = 'cooperative';
    assert.throws(() => validateModes(local), /Invalid per-mode gameplay capability/);
});

await test('team capability requires exactly four server players and turn-based timing', () => {
    const game = JSON.parse(readFileSync('games/signal-sprint/game.json', 'utf8'));
    assert.doesNotThrow(() => validateModes(game));
    for (const [field, value] of [
        ['minPlayers', 3],
        ['maxPlayers', 5],
        ['timing', 'realtime'],
        ['authority', 'local'],
    ]) {
        const invalid = structuredClone(game);
        invalid.modes.party[field] = value;
        assert.throws(() => validateModes(invalid), /Invalid per-mode gameplay capability/);
    }
});

await test('device-only TypeScript cartridges require tested rules and reject mixed runtimes and WASM leftovers', (t) => {
    const root = mkdtempSync(join(tmpdir(), 'typescript-factory-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'games'));
    const source = join(root, 'source');
    const originalSource = 'tools/fixtures/typescript';
    cpSync(originalSource, source, { recursive: true });
    const spec = JSON.parse(readFileSync(join(source, 'cartridge.json'), 'utf8'));
    const options = { root, source, id: 'verification-typescript-fixture' };
    const publish = () => {
        writeFileSync(join(source, 'cartridge.json'), JSON.stringify(spec));
        return createCartridge(options);
    };
    spec.wasmExports = ['reset'];
    assert.throws(publish, /WASM exports/);
    delete spec.wasmExports;
    for (const name of ['rules.ts', 'rules.test.mjs']) {
        rmSync(join(source, name));
        assert.throws(publish, /TypeScript rules entrypoint/);
        cpSync(join(originalSource, name), join(source, name));
    }
    writeFileSync(join(source, 'wasm.rs'), '');
    assert.throws(publish, /wasm.rs/);
    rmSync(join(source, 'wasm.rs'));
    const fast = JSON.parse(readFileSync('games/fast-tap/game.json', 'utf8'));
    spec.manifest.modes.party = fast.modes.party;
    assert.throws(publish, /capability/);
    delete spec.manifest.modes.party;
    spec.manifest.modes['local-duel'] = fast.modes['local-duel'];
    assert.throws(publish, /capability/);
    delete spec.manifest.modes['local-duel'];
    const created = publish();
    assert.deepEqual(created.generated, ['game.json']);
    writeFileSync(join(created.directory, 'rules.wasm'), 'stale');
    assert.throws(() => inspectCartridge(created.directory, options.id), /rules.wasm/);
});
