import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';
import { hasBrowser } from './mode-contract.mjs';
import { verifyNativeCoverage } from './check-native-coverage.mjs';

function cargo(args) {
    const result = spawnSync('cargo', args, {
        encoding: 'utf8',
        stdio: ['inherit', 'pipe', 'inherit'],
        maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        process.stdout.write(result.stdout ?? '');
        throw new Error('Native command failed: cargo ' + args.join(' '));
    }
    return result.stdout;
}

export function verifyNativeExecution(inventory, output) {
    const expected = inventory.split(/\r?\n/).flatMap((line) => {
        const match = /^(\S+): test$/.exec(line.trim());
        return match ? [match[1]] : [];
    });
    const actual = output.split(/\r?\n/).flatMap((line) => {
        const match = /^test (\S+) \.\.\. ok$/.exec(line.trim());
        return match ? [match[1]] : [];
    });
    assert.ok(expected.length, 'Native selection must discover at least one test');
    assert.equal(new Set(expected).size, expected.length, 'Duplicate native inventory names');
    assert.deepEqual(
        actual.sort((a, b) => a.localeCompare(b)),
        expected.sort((a, b) => a.localeCompare(b)),
        'Every selected native test must execute and pass exactly once',
    );
    const summaries = [...output.matchAll(/^test result: ok\. (\d+) passed; 0 failed; 0 ignored; 0 measured;/gm)];
    assert.equal(summaries.length, 1, 'Expected one successful libtest result without ignored tests');
    assert.equal(Number(summaries[0][1]), expected.length, 'Native result count differs from inventory');
}

function runNative(target, filter = '') {
    const args = ['test', '--locked', ...target];
    if (filter) args.push(filter);
    const inventory = cargo([...args, '--', '--list', '--format', 'pretty', '--color', 'never']);
    const output = cargo([...args, '--', '--format', 'pretty', '--color', 'never']);
    process.stdout.write(output);
    verifyNativeExecution(inventory, output);
    return output;
}

function testTarget(name) {
    return runNative(['--test', name]);
}

function partyOnly(manifest) {
    return { ...manifest, modes: { party: manifest.modes.party } };
}

function partyContract() {
    runNative(
        ['--lib'],
        'features::rooms::rounds::contract_tests::every_party_cartridge_enforces_roster_and_authoritative_round_boundaries',
    );
}

function feature(name, includePartyContract) {
    if (name === 'accounts') {
        testTarget('google_auth');
        testTarget('users');
    } else if (name === 'catalog') {
        testTarget('game_manifest');
        testTarget('games');
        testTarget('api');
        if (includePartyContract) partyContract();
    } else if (name === 'rooms') {
        const log = runNative(['--lib'], 'features::rooms::');
        verifyNativeCoverage(
            log,
            cartridges()
                .map(({ manifest }) => manifest)
                .filter((manifest) => manifest.modes.party)
                .map(partyOnly),
        );
        testTarget('rooms');
    } else {
        throw new Error('Unknown application test feature: ' + name);
    }
}

function cartridge(id, browserOnly) {
    const [{ manifest }] = cartridges(id);
    const module = 'game_' + id.replaceAll('-', '_') + '::';
    let log = '';
    if (hasBrowser(manifest)) log += runNative(['--test', 'cartridge_rules'], module);
    if (manifest.modes.party && !browserOnly) {
        log += runNative(['--lib'], 'features::rooms::rounds::' + module);
    }
    const modes = Object.fromEntries(
        Object.entries(manifest.modes).filter(([mode]) => !browserOnly || mode !== 'party'),
    );
    assert.ok(Object.keys(modes).length, 'Cartridge has no selected native modes');
    verifyNativeCoverage(log, [{ ...manifest, modes }]);
}

function fixture() {
    const id = 'verification-party-fixture';
    const [{ manifest }] = cartridges(id);
    const log = runNative(['--lib'], 'features::rooms::rounds::game_verification_party_fixture::');
    verifyNativeCoverage(log, [manifest]);
    partyContract();
    testTarget('game_manifest');
    testTarget('games');
    testTarget('api');
    testTarget('rooms');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [kind, id, flag] = process.argv.slice(2);
    if (kind === 'feature' && id) feature(id, flag === '--party-contract');
    else if (kind === 'cartridge' && id) cartridge(id, flag === '--browser-only');
    else if (kind === 'fixture' && !id) fixture();
    else if (kind === 'dune-coverage' && id) {
        const receipt = JSON.parse(readFileSync(id, 'utf8'));
        assert.ok(Array.isArray(receipt.executions) && receipt.executions.length);
        const output = receipt.executions
            .map(({ stdout }) => {
                assert.equal(typeof stdout, 'string');
                return stdout;
            })
            .join('\n');
        verifyNativeCoverage(
            output,
            cartridges().map(({ manifest }) => manifest),
        );
    } else {
        throw new Error('Usage: ci-native.mjs feature|cartridge|fixture|dune-coverage');
    }
}
