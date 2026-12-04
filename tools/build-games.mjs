import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { cartridges } from './cartridges.mjs';

for (const { directory, manifest, source } of cartridges(process.argv[2])) {
    if (manifest.runtime !== 'rust-wasm') continue;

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
