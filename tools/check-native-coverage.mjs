import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { pathToFileURL } from 'node:url';
import { cartridges } from './cartridges.mjs';

export function verifyNativeCoverage(output, games) {
    const passed = stripVTControlCharacters(output)
        .split(/\r?\n/)
        .flatMap((line) => {
            const match = /^test (\S+) \.\.\. ok$/.exec(line.trim());
            return match ? [match[1]] : [];
        });
    for (const game of games) {
        const module = 'game_' + game.id.replaceAll('-', '_') + '::';
        for (const mode of Object.keys(game.modes)) {
            if (game.modes[mode].runtime === 'typescript') continue;
            const prefix =
                mode === 'party'
                    ? 'features::rooms::rounds::' + module
                    : mode === 'solo'
                      ? module
                      : module + 'tests::' + mode.replaceAll('-', '_') + '_';
            if (!passed.some((name) => name.startsWith(prefix))) {
                throw new Error('No passing native tests for ' + game.id + ' (' + mode + ')');
            }
        }
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const log = process.argv[2];
    if (!log) throw new Error('Usage: node tools/check-native-coverage.mjs <cargo-test-log>');
    verifyNativeCoverage(
        readFileSync(log, 'utf8'),
        cartridges().map(({ manifest }) => manifest),
    );
    console.log('All native game modes have passing tests');
}
