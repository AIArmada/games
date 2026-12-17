import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
const nodemon = resolve('node_modules/nodemon/bin/nodemon.js');

function options(name) {
    const [watch, command] = scripts[name].split(' --exec ');
    assert.ok(command?.includes('cargo run'), 'Expected native Rust development process');
    assert.ok(watch.startsWith('nodemon '));
    return watch
        .slice('nodemon '.length)
        .match(/'[^']*'|\S+/g)
        .map((value) => value.replace(/^'|'$/g, ''));
}

await test('native server and queue use the same source watch options', () => {
    assert.deepEqual(options('dev:server'), options('dev:queue'));
});

await test(
    'actual development watcher reloads cartridge native sources and ignores generated WASM',
    { timeout: 45_000 },
    async (t) => {
        const cwd = mkdtempSync(join(tmpdir(), 'game-dev-watch-'));
        const write = (path, content) => writeFileSync(join(cwd, path), content);
        for (const directory of [
            'src',
            'database/migrations',
            'database/schema',
            'resources/js/features/games',
            'games/demo/.wasm-build-test',
        ]) {
            mkdirSync(join(cwd, directory), { recursive: true });
        }
        for (const path of [
            'build.rs',
            'Cargo.toml',
            'Cargo.lock',
            '.env',
            'resources/js/features/games/supported-locales.json',
            'games/demo/rules.rs',
            'games/demo/game.json',
        ]) {
            write(path, 'original');
        }
        write('probe.cjs', 'console.log("WATCH_PROBE_READY"); setTimeout(() => {}, 30_000);');
        const child = spawn(
            process.execPath,
            [nodemon, ...options('dev:server'), '--exec', process.execPath, 'probe.cjs'],
            {
                cwd,
                detached: process.platform !== 'win32',
                stdio: ['ignore', 'pipe', 'pipe'],
            },
        );
        let output = '';
        let starts = 0;
        child.stdout.on('data', (data) => {
            output += data.toString();
            starts = output.split('WATCH_PROBE_READY').length - 1;
        });
        child.stderr.on('data', (data) => {
            output += data.toString();
        });
        t.after(() => {
            if (child.pid && process.platform !== 'win32') {
                try {
                    process.kill(-child.pid, 'SIGKILL');
                } catch (error) {
                    if (error.code !== 'ESRCH') throw error;
                }
            } else if (child.exitCode === null && child.signalCode === null) {
                child.kill('SIGKILL');
            }
            child.stdout.destroy();
            child.stderr.destroy();
            child.unref();
            rmSync(cwd, { recursive: true, force: true });
        });
        async function waitForStarts(expected) {
            const deadline = Date.now() + 10_000;
            while (starts < expected && child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
                await delay(50);
            }
            assert.equal(starts, expected, output);
        }

        await waitForStarts(1);
        await delay(500);
        write('games/demo/game.json', 'changed');
        await waitForStarts(2);
        write('games/demo/rules.rs', 'changed');
        await waitForStarts(3);
        write('build.rs', 'changed');
        await waitForStarts(4);
        write('resources/js/features/games/supported-locales.json', 'changed');
        await waitForStarts(5);
        write('games/demo/rules.wasm', 'generated');
        write('games/demo/.wasm-cache.json', 'generated');
        write('games/demo/.wasm-build-test/dependency.json', 'generated');
        await delay(1000);
        assert.equal(starts, 5, output);
    },
);
