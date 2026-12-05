import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const id = 'verification-party-fixture';
const directory = join('games', id);
const source = 'games/fast-tap';
mkdirSync(directory);
try {
    for (const file of ['thumbnail.svg', 'rules.rs', 'party.rs', 'Party.tsx']) {
        copyFileSync(join(source, file), join(directory, file));
    }
    const manifest = JSON.parse(readFileSync(join(source, 'game.json'), 'utf8'));
    manifest.id = id;
    manifest.modes = ['party'];
    manifest.runtime = 'rust-server';
    manifest.minPlayers = 2;
    manifest.maxPlayers = 2;
    manifest.translations.en.title = 'Party-only verification fixture';
    manifest.translations.ms.title = 'Ujian parti dua pemain';
    writeFileSync(join(directory, 'game.json'), JSON.stringify(manifest, null, 4) + '\n');
    copyFileSync('tools/party-only-fixture.test.mjs', join(directory, 'party.test.mjs'));
} catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
}
console.log('Created temporary party-only CI cartridge');
