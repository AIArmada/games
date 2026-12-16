import { spawnSync } from 'node:child_process';
import { verifyRelease } from './release-preflight.mjs';
import { cartridges } from './cartridges.mjs';
import { hasBrowser, usesWasm } from './mode-contract.mjs';
import { verifyNativeCoverage } from './check-native-coverage.mjs';

const id = process.argv[2];
if (!id || process.argv.length !== 3) throw new Error('Usage: npm run games:verify -- <slug>');
const [{ manifest }] = cartridges(id);
const module = 'game_' + id.replaceAll('-', '_') + '::';

function run(command, args, capture = false) {
    const result = spawnSync(command, args, {
        stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
        encoding: 'utf8',
    });
    if (capture && result.stdout) process.stdout.write(result.stdout);
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
    return result.stdout ?? '';
}

let nativeLog = '';
if (usesWasm(manifest)) {
    nativeLog += run(
        'cargo',
        ['test', '--locked', '--test', 'cartridge_rules', module, '--', '--format', 'pretty'],
        true,
    );
}
if (hasBrowser(manifest)) run(process.execPath, ['tools/test-games.mjs', id]);
if (manifest.modes.party) {
    nativeLog += run(
        'cargo',
        ['test', '--locked', '--lib', 'features::rooms::rounds::' + module, '--', '--format', 'pretty'],
        true,
    );
}
verifyNativeCoverage(nativeLog, [manifest]);
const origin = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:8000';
const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname);
if (!local) throw new Error('Scoped development verification requires a local locked build and local server');
await verifyRelease(origin, true);
console.log('Served assets and applicable compiled rules verified');
run(process.execPath, ['tools/browser-smoke.mjs', id]);
console.log('Scoped cartridge verification passed: ' + id);
