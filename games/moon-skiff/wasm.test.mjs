import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const bytes = readFileSync(new URL('./rules.wasm', import.meta.url));
const r = (await WebAssembly.instantiate(bytes)).instance.exports;
r.reset();
r.advance();
r.launch(-1);
assert.equal(r.moves(), 0);
r.launch(0);
assert.equal(r.ship(), 0);
r.undo();
assert.equal(r.ship(), 20);
assert.equal(r.can_undo(), 0);
for (const [index, path] of ['URD', 'LURUL', 'DRULDRU', 'LRDLDRURD', 'URULDRUDLDL'].entries()) {
    assert.equal(r.course(), index + 1);
    assert.equal(r.par(), path.length);
    for (const d of path) r.launch('URDL'.indexOf(d));
    assert.equal(r.stars(), 0);
    r.launch(1);
    assert.equal(r.moves(), path.length);
    r.advance();
}
assert.equal(r.course(), r.courses());
r.restart();
assert.equal(r.moves(), 0);
assert.ok(r.stars());
r.reset();
assert.equal(r.course(), 1);
