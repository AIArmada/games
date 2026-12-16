import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { classifyImpact, planImpact, workflowOutputs } from './ci-impact.mjs';

const solo = {
    minPlayers: 1,
    maxPlayers: 1,
    runtime: 'rust-wasm',
    renderer: 'dom',
    inputs: ['keyboard'],
    topology: 'device',
    display: 'personal',
    timing: 'turn-based',
    relationship: 'solo',
    authority: 'local',
    resultEligibility: 'practice-only',
};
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
const sudoku = { id: 'sudoku', modes: { solo }, portable: true };
const tap = { id: 'fast-tap', modes: { solo, party }, portable: false };
const dash = { id: 'pulse-dash', modes: { party }, portable: false };
const games = [sudoku, tap, dash];
const impact = (paths, before = games, after = games) => classifyImpact({ paths, before, after });

await test('a cartridge change selects only its native, WASM, browser and portable work', () => {
    const plan = impact(['games/sudoku/Game.tsx', 'games/sudoku/game.json']);
    assert.equal(plan.full, false);
    assert.deepEqual(plan.nativeGames, ['sudoku']);
    assert.deepEqual(plan.wasm, ['sudoku']);
    assert.deepEqual(plan.portable, ['sudoku']);
    assert.deepEqual(plan.nativeApps, ['catalog']);
    assert.deepEqual(plan.runtimeSuites, []);
    assert.deepEqual(plan.scopedBrowser, [{ name: 'game-sudoku', game: 'sudoku', suite: 'solo-local', party: false }]);
});

await test('party-only cartridges do not request WASM or portable tests', () => {
    const plan = impact(['games/pulse-dash/party.rs', 'games/pulse-dash/game.json']);
    assert.deepEqual(plan.nativeGames, ['pulse-dash']);
    assert.deepEqual(plan.wasm, []);
    assert.deepEqual(plan.portable, []);
    assert.equal(plan.partyContract, true);
    assert.equal(plan.scopedBrowser[0].party, true);
});

await test('accounts and rooms have independent application and consumer scopes', () => {
    const accounts = impact(['src/features/accounts/mod.rs']);
    assert.deepEqual(accounts.nativeApps, ['accounts']);
    assert.deepEqual(accounts.nativeGames, []);
    assert.deepEqual(accounts.runtimeSuites, []);
    assert.equal(accounts.scopedBrowser[0].suite, 'application');
    const rooms = impact([
        'src/features/rooms/storage.rs',
        'games/fast-tap/rules.rs',
        'games/fast-tap/game.json',
        'games/pulse-dash/party.rs',
    ]);
    assert.deepEqual(rooms.nativeApps, ['catalog', 'rooms']);
    assert.ok(rooms.runtimeSuites.includes('browser-party'));
    assert.ok(!rooms.runtimeSuites.includes('browser-solo-local'));
    assert.ok(!rooms.runtimeSuites.includes('offline'));
    assert.deepEqual(rooms.scopedBrowser, [
        { name: 'game-fast-tap', game: 'fast-tap', suite: 'solo-local', party: false },
    ]);
    assert.equal(rooms.partyContract, false);
    assert.deepEqual(rooms.partyAssets, ['fast-tap', 'pulse-dash']);
});

await test('new cartridges and mixed changes are discovered; removed cartridges and changed contracts run full', () => {
    const extra = { id: 'new-game', modes: { solo }, portable: true };
    const plan = impact(['games/new-game/game.json', 'games/sudoku/rules.rs', 'tests/users.rs'], games, [
        ...games,
        extra,
    ]);
    assert.deepEqual(plan.nativeGames, ['new-game', 'sudoku']);
    assert.deepEqual(plan.portable, ['new-game', 'sudoku']);
    assert.deepEqual(plan.nativeApps, ['accounts', 'catalog']);
    assert.equal(impact(['games/fast-tap/game.json'], games, [sudoku, dash]).full, true);
    const changed = { ...tap, modes: { solo } };
    assert.equal(impact(['games/fast-tap/game.json'], games, [sudoku, changed, dash]).full, true);
});

await test('unknown paths and global contracts never silently skip tests', () => {
    for (const path of [
        'Cargo.lock',
        '.github/workflows/ci.yml',
        'tools/test-games.mjs',
        'src/features/catalog/manifest.rs',
        'resources/js/features/games/local-input.ts',
        'games/../rules.rs',
        'games/sudoku/bad\npath',
        'unknown',
        '--help',
    ]) {
        const plan = impact([path]);
        assert.equal(plan.full, true, path);
        assert.equal(plan.games.length, games.length);
        assert.equal(plan.runtimeSuites.length, 7);
    }
    assert.equal(impact(['docs/engineering/verification.md', 'games/sudoku/README.md']).docsOnly, true);
    assert.equal(impact([]).docsOnly, true);
    assert.equal(classifyImpact({ paths: [], before: games, after: games, fullReason: 'explicit-full' }).full, true);
    assert.equal(workflowOutputs(impact([])).runtime_required, 'false');
});

await test('Git comparison selects both sides of renames, handles missing history and validates the checked out commit', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'games-impact-'));
    const git = (...args) =>
        execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const writeGame = (id) => {
        const dir = join(cwd, 'games', id);
        mkdirSync(dir, { recursive: true });
        const translation = { title: id, description: id, category: 'puzzle' };
        writeFileSync(
            join(dir, 'game.json'),
            JSON.stringify({
                id,
                version: '1.0.0',
                modes: { solo },
                translations: { en: translation, ms: translation },
            }),
        );
        writeFileSync(join(dir, 'rules.rs'), 'rules');
    };
    try {
        git('init');
        git('config', 'user.name', 'Impact test');
        git('config', 'user.email', 'impact@example.invalid');
        writeGame('first');
        writeGame('second');
        git('add', '.');
        git('commit', '-m', 'base');
        const base = git('rev-parse', 'HEAD');
        renameSync(join(cwd, 'games/first/rules.rs'), join(cwd, 'games/second/renamed.rs'));
        git('add', '-A');
        git('commit', '-m', 'move');
        const head = git('rev-parse', 'HEAD');
        const run = (extra = {}) => planImpact({ cwd, base, head, event: 'pull_request', ...extra });
        assert.deepEqual(run().nativeGames, ['first', 'second']);
        assert.equal(run({ base: '0'.repeat(40) }).full, true);
        assert.equal(run({ base: '--help' }).full, true);
        assert.equal(run({ forceFull: true }).full, true);
        assert.equal(run({ event: 'schedule' }).full, true);
        assert.equal(run({ base: head }).docsOnly, true);
        assert.throws(() => run({ head: base }), /not the checkout/);
        const file = join(cwd, 'games/first/game.json');
        const valid = git('show', 'HEAD:games/first/game.json');
        writeFileSync(file, valid.replace('"dom"', '"unsupported"'));
        git('commit', '-am', 'different contract');
        const different = git('rev-parse', 'HEAD');
        writeFileSync(file, valid);
        git('commit', '-am', 'current contract');
        const plan = run({ base: different, head: git('rev-parse', 'HEAD') });
        assert.equal(plan.full, true);
        assert.equal(plan.baseValid, true);
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});

await test('cartridge test-only changes stay isolated as the catalog grows', () => {
    const catalog = Array.from({ length: 500 }, (_, index) => ({
        id: 'game-' + index,
        modes: { solo },
        portable: false,
    }));
    const plan = impact(['games/game-499/rules.test.mjs'], catalog, catalog);
    assert.equal(plan.full, false);
    assert.deepEqual(plan.nativeGames, ['game-499']);
    assert.deepEqual(plan.wasm, ['game-499']);
    assert.deepEqual(plan.nativeApps, []);
    assert.equal(plan.scopedBrowser.length, 1);
    assert.equal(plan.runtimeSuites.length, 0);
});

await test('application-owned frontend pages and native handlers select their feature consumers', () => {
    for (const path of [
        'src/http/handlers/account.rs',
        'resources/js/pages/Auth/Login.tsx',
        'resources/js/pages/Account/Index.tsx',
    ]) {
        const plan = impact([path]);
        assert.equal(plan.full, false);
        assert.deepEqual(plan.nativeApps, ['accounts']);
        assert.equal(plan.scopedBrowser[0].suite, 'application');
        assert.deepEqual(plan.games, []);
    }
    const catalog = impact(['src/http/handlers/games.rs', 'resources/js/pages/Games/Index.tsx']);
    assert.equal(catalog.full, false);
    assert.deepEqual(catalog.nativeApps, ['catalog']);
    assert.equal(catalog.scopedBrowser[0].suite, 'application');
    assert.deepEqual(catalog.games, []);
    const party = impact(['resources/js/pages/Party/Index.tsx']);
    assert.equal(party.full, false);
    assert.ok(party.runtimeSuites.includes('browser-party'));
    assert.ok(!party.runtimeSuites.includes('browser-solo-local'));
    assert.deepEqual(party.nativeApps, ['rooms']);
    assert.ok(impact(['resources/js/features/games/PortalLayout.tsx']).full);
});

await test('TypeScript games keep browser and unit coverage without native or WASM targets', () => {
    const catalog = [{ ...sudoku, modes: { solo: { ...solo, runtime: 'typescript' } } }];
    const plan = impact(['games/sudoku/rules.ts'], catalog, catalog);
    assert.deepEqual(plan.games, ['sudoku']);
    assert.deepEqual(
        plan.scopedBrowser.map((job) => job.game),
        ['sudoku'],
    );
    assert.deepEqual(plan.nativeGames, []);
    assert.deepEqual(plan.wasm, []);
});
