import assert from 'node:assert/strict';
import {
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
import { buildWasm } from './wasm-dependencies.mjs';

await test('real compiler dependencies permit owned source and reject private and sibling data', () => {
    const root = mkdtempSync(join(tmpdir(), 'cartridge-isolation-'));
    const game = join(root, 'game with spaces');
    mkdirSync(game);
    try {
        const source = join(game, 'wasm.rs');
        const artifact = join(game, 'rules.wasm');
        const writeSource = (body) =>
            writeFileSync(source, '#[unsafe(no_mangle)] pub extern "C" fn value() -> u8 { ' + body + ' }');
        writeFileSync(join(game, 'own data.txt'), 'x');
        writeSource('include_bytes!("own data.txt")[0]');
        buildWasm(game);
        const good = readFileSync(artifact);
        assert.ok(WebAssembly.validate(good));
        writeFileSync(join(root, 'other.txt'), 'y');
        writeFileSync(join(game, 'party-answers.json'), 'z');
        mkdirSync(join(game, 'server'));
        writeFileSync(join(game, 'server', 'answers.txt'), 'z');
        symlinkSync(join(root, 'other.txt'), join(game, 'linked.txt'));
        for (const path of ['../other.txt', 'party-answers.json', 'server/answers.txt', 'linked.txt']) {
            writeSource('include_bytes!("' + path + '")[0]');
            assert.throws(() => buildWasm(game), /outside public cartridge source/);
            assert.deepEqual(readFileSync(artifact), good, 'Rejected build must not replace the verified artifact');
        }
        writeSource('env!("PATH").as_bytes()[0]');
        assert.throws(() => buildWasm(game), /cannot embed build environment/);
        assert.deepEqual(readFileSync(artifact), good);
        assert.equal(
            readdirSync(game).some((name) => name.startsWith('.wasm-build-')),
            false,
        );
        rmSync(artifact);
        writeSource('include_bytes!("../other.txt")[0]');
        assert.throws(() => buildWasm(game), /outside public cartridge source/);
        assert.equal(existsSync(artifact), false);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
