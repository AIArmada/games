import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureAssets, modeBudget, checkBudget } from './asset-budget.mjs';

const games = [{ id: 'sample', modes: { solo: { runtime: 'rust-wasm' }, party: { runtime: 'rust-server' } } }];
const fixture = () => ({
    'resources/js/app.tsx': { file: 'app.js', imports: ['shared'], dynamicImports: ['games/sample/Game.tsx'] },
    'resources/js/pages/Games/Index.tsx': { file: 'index.js', imports: ['shared'] },
    shared: { file: 'shared.js', css: ['shell.css'] },
    'games/sample/Game.tsx': { file: 'game.js', imports: ['shared'], assets: ['rules.wasm'] },
    'games/sample/Party.tsx': { file: 'party.js', imports: ['shared'] },
    'games/sample/rules.wasm': { file: 'rules.wasm' },
});
const read = (file) => Buffer.from(file);

await test('measures static production assets without double-counting shared files or eager dynamic entries', () => {
    const report = measureAssets(fixture(), games, read);
    assert.equal(report.shell.files, 4);
    assert.equal(report.modes[0].initial.files, 4);
    assert.equal(report.modes[0].incremental.files, 2);
    assert.equal(report.modes[1].incremental.files, 1);
    assert.equal(report.modes[0].incremental.rawBytes, Buffer.byteLength('game.jsrules.wasm'));
});

await test('fails on eager cartridge code, eager WASM, missing entries and excessive payload', () => {
    const eager = fixture();
    eager['resources/js/app.tsx'].imports.push('games/sample/Game.tsx');
    assert.throws(() => measureAssets(eager, games, read), /eagerly loads/);
    const wasm = fixture();
    wasm.shared.assets = ['rules.wasm'];
    assert.throws(() => measureAssets(wasm, games, read), /eagerly loads WASM/);
    const missing = fixture();
    delete missing['games/sample/Party.tsx'];
    assert.throws(() => measureAssets(missing, games, read), /Missing production manifest entry/);
    assert.throws(() => checkBudget(modeBudget({}), 6 * 1024 ** 2, 0, 'sample'), /budget exceeded/);
});

await test('local duel has its own lazy entrypoint and includes the shared WASM', () => {
    const manifest = fixture();
    manifest['games/sample/Local.tsx'] = { file: 'local.js', imports: ['shared'] };
    const local = [{ id: 'sample', modes: { 'local-duel': { runtime: 'rust-wasm' } } }];
    const report = measureAssets(manifest, local, read);
    assert.equal(report.modes[0].incremental.rawBytes, Buffer.byteLength('local.jsrules.wasm'));
    delete manifest['games/sample/Local.tsx'];
    assert.throws(() => measureAssets(manifest, local, read), /Missing production manifest entry/);
});

await test('nested optional assets have a separate cumulative budget with deduplication', () => {
    const manifest = fixture();
    manifest['games/sample/Game.tsx'].dynamicImports = ['level'];
    manifest.level = { file: 'level.js', imports: ['shared'], assets: ['map.bin'], dynamicImports: ['detail'] };
    manifest.detail = { file: 'detail.js', imports: ['level'], assets: ['map.bin', 'texture.png'] };
    const { modes } = measureAssets(manifest, games, read);
    assert.equal(modes[0].incremental.files, 2);
    assert.equal(modes[0].deferred.files, 4);
    assert.equal(modes[1].deferred.files, 0);
    assert.throws(() => checkBudget(modes[0].budget, 1, modes[0].budget.totalGzipBytes, 'sample'), /Total/);
    delete manifest.detail;
    assert.throws(() => measureAssets(manifest, games, read), /Invalid manifest entry/);
});

await test('TypeScript games have no implicit WASM payload', () => {
    const manifest = fixture();
    delete manifest['games/sample/Game.tsx'].assets;
    delete manifest['games/sample/rules.wasm'];
    const game = { id: 'sample', modes: { solo: { runtime: 'typescript' } } };
    assert.equal(measureAssets(manifest, [game], read).modes[0].incremental.files, 1);
    assert.throws(() => measureAssets(manifest, games, read), /rules.wasm/);
});

await test('shared shell imports do not charge every deferred route to every game', () => {
    const manifest = fixture();
    manifest.shared.dynamicImports = ['other'];
    manifest.other = { file: 'unrelated.js', assets: ['other-level.bin'] };
    manifest['games/sample/Game.tsx'].imports.push('resources/js/app.tsx');
    const { modes } = measureAssets(manifest, games, read);
    assert.deepEqual(
        modes.map(({ deferred }) => deferred.files),
        [0, 0],
    );
});

await test('delivery tiers constrain startup and inclusive total independently, including reviewed extensions', () => {
    const mib = 1024 ** 2;
    assert.equal(modeBudget({ renderer: 'webgl2' }).tier, 'standard');
    for (const [tier, initial, total] of [
        ['lightweight', 5, 25],
        ['casual', 10, 75],
        ['standard', 20, 250],
        ['premium', 40, 500],
        ['immersive', 50, 1024],
    ]) {
        const budget = modeBudget({}, { tier });
        assert.equal(checkBudget(budget, initial * mib, (total - initial) * mib, 'test'), total * mib);
        assert.throws(() => checkBudget(budget, initial * mib + 1, 0, 'test'), /Initial/);
        assert.throws(() => checkBudget(budget, initial * mib, (total - initial) * mib + 1, 'test'), /Total/);
    }
    const extension = { tier: 'immersive', totalMiB: 2048, review: 'https://github.com/AIArmada/games/issues/123' };
    assert.equal(modeBudget({}, extension).totalGzipBytes, 2048 * mib);
    for (const policy of [
        null,
        { tier: 'constructor' },
        { ...extension, review: '' },
        { ...extension, tier: 'premium' },
        { ...extension, totalMiB: 1.5 },
        { tier: 'casual', tyop: 10 },
    ]) {
        assert.throws(() => modeBudget({}, policy));
    }
    const { modes } = measureAssets(fixture(), [{ ...games[0], policies: { solo: { tier: 'premium' } } }], read);
    assert.equal(modes[0].budget.tier, 'premium');
    assert.equal(modes[1].budget.tier, 'lightweight');
});
