import { spawnSync } from 'node:child_process';
import { cartridges } from './cartridges.mjs';

const id = process.argv[2];
if (!id || process.argv.length !== 3) throw new Error('Usage: npm run games:verify -- <slug>');
const [{ manifest }] = cartridges(id);
const module = 'game_' + id.replaceAll('-', '_') + '::';

function run(command, args) {
    const result = spawnSync(command, args, { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}

if (manifest.modes.includes('solo')) {
    run('cargo', ['test', '--locked', '--test', 'cartridge_rules', module]);
    run(process.execPath, ['tools/test-games.mjs', id]);
}
if (manifest.modes.includes('party')) {
    run('cargo', ['test', '--locked', '--lib', 'features::rooms::rounds::' + module]);
}
run(process.execPath, ['tools/browser-smoke.mjs', id]);
console.log('Scoped cartridge verification passed: ' + id);
