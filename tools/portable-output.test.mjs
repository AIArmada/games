import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyPortableOutput } from './portable-output.mjs';

const stylesheet = { type: 'asset', fileName: 'trial.css', source: '' };
const script = {
    type: 'chunk',
    fileName: 'trial.iife.js',
    imports: [],
    dynamicImports: [],
    code: '(() => { Promise.resolve().then(() => ({ text: "import(unsafe)" })); })();',
};

await test('portable output accepts a self-referencing inlined chunk only when code has no runtime imports', () => {
    const inlined = { ...script, dynamicImports: [script.fileName] };
    assert.deepEqual(verifyPortableOutput([inlined, stylesheet]), { chunk: inlined, stylesheet });
    assert.equal(verifyPortableOutput([script, stylesheet]).chunk, script);
    for (const code of [
        'import("./trial.iife.js");',
        '(() => import("data:text/javascript,1"))();',
        '(() => { const path = "./external.js"; return import(path); })();',
    ]) {
        assert.throws(() => verifyPortableOutput([{ ...inlined, code }, stylesheet]), /runtime dynamic import/);
    }
    assert.throws(() => verifyPortableOutput([{ ...script, code: 'import.meta.url;' }, stylesheet]), SyntaxError);
    assert.throws(() => verifyPortableOutput([{ ...script, code: 'import "external";' }, stylesheet]), SyntaxError);
});

await test('portable output still rejects extra chunks, external metadata and extra assets', () => {
    assert.throws(() => verifyPortableOutput([stylesheet]), /self-contained script/);
    assert.throws(() => verifyPortableOutput([script, script, stylesheet]), /self-contained script/);
    assert.throws(
        () => verifyPortableOutput([{ ...script, imports: ['external.js'] }, stylesheet]),
        /self-contained script/,
    );
    assert.throws(
        () => verifyPortableOutput([{ ...script, dynamicImports: ['external.js'] }, stylesheet]),
        /self-contained script/,
    );
    assert.throws(() => verifyPortableOutput([script]), /single stylesheet/);
    assert.throws(() => verifyPortableOutput([script, stylesheet, stylesheet]), /single stylesheet/);
});
