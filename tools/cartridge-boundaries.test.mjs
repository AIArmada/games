import assert from 'node:assert/strict';
import { test } from 'node:test';
import { violations } from './check-cartridge-boundaries.mjs';

const game = 'games/brain-battle/Game.tsx';

await test('allows own browser files, dependencies and the public platform contracts', () => {
    assert.deepEqual(
        violations(
            game,
            `import React from 'react';
            import type { GameProps } from '../../resources/js/features/games/contracts';
            import { loadWasm } from '@/features/games/loadWasm';
            import { createHeldInput } from '@/features/games/held-input';
            import { useLocalInput } from '@/features/games/local-input';
            import type { PartyProps } from '../../resources/js/features/rooms/cartridges';
            import { createContinuousInput } from '@/features/rooms/continuous-input';
            import questions from './questions.json';
            import url from './rules.wasm?url';
            export { loadRules } from './wasm';
            const lazy = import('./scene');`,
        ),
        [],
    );
});

await test('rejects sibling cartridges, private platform internals and server assets', () => {
    for (const source of [
        "import x from '../fast-tap/wasm';",
        "export * from '../memory-match/Game';",
        "type Leaked = import('../fast-tap/wasm').Rules;",
        "import('@/features/rooms/client');",
        "import questions from './party-questions.json?raw';",
        "import rules from './party.rs?raw';",
        "import './party-assets.test.mjs';",
        "new URL('./server/answers.json', import.meta.url);",
        "import.meta.glob('./**/*.json', { eager: true });",
        'import(variable);',
    ]) {
        assert.equal(violations(game, source).length, 1, source);
    }
});

await test('only approved platform adapters may discover public cartridge entrypoints', () => {
    const adapter = 'resources/js/features/games/cartridges.ts';
    assert.deepEqual(violations(adapter, "import.meta.glob('../../../../games/*/Game.tsx');"), []);
    assert.deepEqual(violations(adapter, "import.meta.glob('../../../../games/*/wasm.ts');"), []);
    assert.deepEqual(
        violations(
            'resources/js/features/games/thumbnails.ts',
            "import.meta.glob('../../../../games/*/thumbnail.svg');",
        ),
        [],
    );
    assert.deepEqual(
        violations('resources/js/features/rooms/cartridges.ts', "import.meta.glob('../../../../games/*/Party.tsx');"),
        [],
    );
    assert.deepEqual(
        violations(
            'resources/js/features/games/local-cartridges.ts',
            "import.meta.glob('../../../../games/*/Local.tsx');",
        ),
        [],
    );
    assert.equal(violations(adapter, "import.meta.glob('../../../../games/*/Local.tsx');").length, 1);
    assert.equal(violations(adapter, "import.meta.glob('../../../../games/*/*.json');").length, 1);
    assert.deepEqual(
        violations(
            'resources/js/features/games/local-cartridges.ts',
            "import.meta.glob('../../../../games/*/wasm.ts');",
        ),
        [],
    );
    assert.equal(violations(adapter, "import.meta.glob('../../../../**/*.json');").length, 1);
    assert.equal(violations(adapter, "import.meta.glob('../../../../game?/*/*.json');").length, 1);
    assert.deepEqual(violations('resources/js/app.tsx', "import.meta.glob('./pages/**/*.tsx');"), []);
    assert.equal(
        violations('resources/js/pages/Games/Play.tsx', "import.meta.glob('../../../../games/*/Game.tsx');").length,
        1,
    );
    assert.equal(
        violations('resources/js/pages/Games/Play.tsx', "import x from '../../../../games/fast-tap/Game';").length,
        1,
    );
    assert.equal(
        violations('resources/js/app.tsx', "import x from '../../games/brain-battle/party-questions.json';").length,
        1,
    );
});

await test('rejects alternate import forms and private directory aliases', () => {
    for (const source of [
        "import x from './server';",
        "import x from './party-questions';",
        "import x from './party.test';",
        "import x from '/@fs/work/games/fast-tap/Game.tsx';",
        "import x from 'file:///work/games/fast-tap/Game.tsx';",
        "import x from '/@id/private-module';",
        "import x = require('../fast-tap/wasm');",
        "import.meta['glob']('./**/*.json');",
    ]) {
        assert.equal(violations(game, source).length, 1, source);
    }
    assert.deepEqual(violations(game, "import x from './party-controls.ts';"), []);
    assert.equal(
        violations('resources/js/app.tsx', "import x from '/@fs/work/games/brain-battle/party-questions.json';").length,
        1,
    );
});

await test('glob options cannot redirect otherwise permitted platform discovery', () => {
    const importer = 'resources/js/app.tsx';
    for (const options of [
        "{ base: '../../games' }",
        "{ 'base': '../../games' }",
        "{ ['base']: '../../games' }",
        '{ ...options }',
        'options',
        '{ exhaustive: true }',
    ]) {
        const source = "import.meta.glob('./pages/**/*.tsx', " + options + ');';
        assert.equal(violations(importer, source).length, 1, source);
    }
    const adapter = 'resources/js/features/games/thumbnails.ts';
    assert.deepEqual(
        violations(
            adapter,
            "import.meta.glob('../../../../games/*/thumbnail.svg', { eager: true, import: 'default', query: '?url' });",
        ),
        [],
    );
});
