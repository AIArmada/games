import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyVersions } from './check-cartridge-versions.mjs';

function fixture(t) {
    const cwd = mkdtempSync(join(tmpdir(), 'game-versions-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    git('init', '-q');
    git('config', 'user.name', 'Version Test');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    const write = (path, content) => writeFileSync(join(cwd, path), content);
    const manifest = (version, extra = {}) =>
        write('games/demo/game.json', JSON.stringify({ id: 'demo', version, ...extra }));
    const commit = () => {
        git('add', '-A');
        git('commit', '-qm', 'fixture');
        return git('rev-parse', 'HEAD');
    };
    mkdirSync(join(cwd, 'games/demo'), { recursive: true });
    manifest('1.9.9');
    write('games/demo/party.rs', 'original rules');
    write('games/demo/questions.json', 'original questions');
    const base = commit();
    return { cwd, base, write, manifest, commit };
}

await test('runtime changes, additions and deletions require a numerically greater version', (t) => {
    const { cwd, base, write, manifest, commit } = fixture(t);
    write('games/demo/party.rs', 'new rules');
    write('games/demo/helper.rs', 'new helper');
    rmSync(join(cwd, 'games/demo/questions.json'));
    assert.match(verifyVersions(base, commit(), cwd)[0], /demo: version must increase from 1\.9\.9/);
    manifest('1.10.0');
    assert.deepEqual(verifyVersions(base, commit(), cwd), []);
    manifest('1.9.8');
    assert.equal(verifyVersions(base, commit(), cwd).length, 1);
});

await test('standalone tests and markdown do not require a version bump; manifest changes do', (t) => {
    const { cwd, base, write, manifest, commit } = fixture(t);
    write('games/demo/browser.test.mjs', 'test');
    write('games/demo/README.md', 'guide');
    assert.deepEqual(verifyVersions(base, commit(), cwd), []);
    manifest('1.9.9', { modes: { party: { minPlayers: 2 } } });
    assert.equal(verifyVersions(base, commit(), cwd).length, 1);
    manifest('2.0.0', { modes: { party: { minPlayers: 2 } } });
    assert.deepEqual(verifyVersions(base, commit(), cwd), []);
});

await test('new and removed cartridges are allowed; downgrades and invalid versions are rejected', (t) => {
    const { cwd, base, write, manifest, commit } = fixture(t);
    mkdirSync(join(cwd, 'games/new'));
    write('games/new/game.json', '{"id":"new","version":"0.1.0"}');
    assert.deepEqual(verifyVersions(base, commit(), cwd), []);
    manifest('1.8.9');
    assert.equal(verifyVersions(base, commit(), cwd).length, 1);
    manifest('4294967296.0.0');
    assert.throws(() => verifyVersions(base, commit(), cwd), /Invalid manifest version/);
    rmSync(join(cwd, 'games/demo'), { recursive: true });
    assert.deepEqual(verifyVersions(base, commit(), cwd), []);
});
