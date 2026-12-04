import { readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

for (const entry of readdirSync('games', { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const directory = join('games', entry.name);
    const source = join(directory, 'wasm.rs');
    if (!existsSync(source)) continue;

    const result = spawnSync(
        'rustc',
        [
            '--edition=2024',
            '--target=wasm32-unknown-unknown',
            '--crate-type=cdylib',
            '-C',
            'opt-level=s',
            '-C',
            'panic=abort',
            '-C',
            'strip=symbols',
            source,
            '-o',
            join(directory, 'rules.wasm'),
        ],
        { stdio: 'inherit' },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}
