import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = 'target/ci-receipts';
const identifier = /^(?:native-full|(?:runtime|portable|feature|cartridge|browser)-[a-z0-9]+(?:-[a-z0-9]+)*)$/;

export function verifyReceipts(expected, receipts, head) {
    assert.ok(Array.isArray(expected) && expected.every((id) => identifier.test(id)), 'Invalid expected job list');
    assert.equal(new Set(expected).size, expected.length, 'Duplicate expected job');
    const actual = receipts.map(({ filename, receipt }) => {
        assert.ok(receipt && identifier.test(receipt.job), 'Invalid completed job');
        assert.equal(filename, receipt.job + '.json', 'Completion receipt filename mismatch');
        assert.equal(receipt.head, head, 'Completion receipt revision mismatch');
        return receipt.job;
    });
    assert.deepEqual(
        actual.sort((a, b) => a.localeCompare(b)),
        [...expected].sort((a, b) => a.localeCompare(b)),
        'Missing, duplicate or unexpected verification completion',
    );
}

export function verifyJobResults(expected, needs) {
    assert.equal(needs.impact?.result, 'success', 'Impact planning did not succeed');
    const prefixes = {
        rust_native: 'native-full',
        rust_browser: 'runtime-',
        rust_portable: 'portable-',
        rust_feature: 'feature-',
        rust_cartridge: 'cartridge-',
        rust_scoped_browser: 'browser-',
    };
    for (const [job, prefix] of Object.entries(prefixes)) {
        const required = expected.some((id) => id.startsWith(prefix));
        assert.equal(needs[job]?.result, required ? 'success' : 'skipped', 'Unexpected result for ' + job);
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [command, id] = process.argv.slice(2);
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    assert.match(head, /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
    if (command === 'record') {
        assert.match(id, identifier);
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, id + '.json'), JSON.stringify({ job: id, head }), { flag: 'wx' });
    } else if (command === 'reconcile') {
        const expected = JSON.parse(process.env.CI_EXPECTED ?? 'null');
        verifyJobResults(expected, JSON.parse(process.env.CI_NEEDS ?? 'null'));
        const files = existsSync(directory) ? readdirSync(directory, { withFileTypes: true }) : [];
        const receipts = files.map((entry) => {
            assert.ok(entry.isFile(), 'Unexpected completion receipt path');
            return { filename: entry.name, receipt: JSON.parse(readFileSync(join(directory, entry.name), 'utf8')) };
        });
        verifyReceipts(expected, receipts, head);
        console.log('Reconciled ' + expected.length + ' exact-revision verification jobs');
    } else {
        throw new Error('Expected record or reconcile');
    }
}
