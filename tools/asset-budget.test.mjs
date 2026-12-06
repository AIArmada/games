import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureAssets } from './asset-budget.mjs';

const games = [{ id: 'sample', modes: { solo: {}, party: {} } }];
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
    assert.throws(() => measureAssets(fixture(), games, read, 1), /budget exceeded/);
});

await test('local duel has its own lazy entrypoint and includes the shared WASM', () => {
    const manifest = fixture();
    manifest['games/sample/Local.tsx'] = { file: 'local.js', imports: ['shared'] };
    const local = [{ id: 'sample', modes: { 'local-duel': {} } }];
    const report = measureAssets(manifest, local, read);
    assert.equal(report.modes[0].incremental.rawBytes, Buffer.byteLength('local.jsrules.wasm'));
    delete manifest['games/sample/Local.tsx'];
    assert.throws(() => measureAssets(manifest, local, read), /Missing production manifest entry/);
});
