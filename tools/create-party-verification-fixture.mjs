import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const id = 'verification-party-fixture';
const directory = join('games', id);
const source = 'games/fast-tap';
mkdirSync(directory);
try {
    for (const file of ['thumbnail.svg', 'rules.rs', 'party.rs']) {
        copyFileSync(join(source, file), join(directory, file));
    }
    copyFileSync(join(source, 'Party.tsx'), join(directory, 'FastTap.tsx'));
    writeFileSync(
        join(directory, 'Party.tsx'),
        `import { useEffect, useRef } from 'react';
import { WebGLRenderer } from 'three';
import type { PartyProps } from '../../resources/js/features/rooms/cartridges';
import FastTap from './FastTap';

export default function Party(props: PartyProps) {
    const canvas = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        if (!canvas.current) return;
        const renderer = new WebGLRenderer({ canvas: canvas.current });
        renderer.setSize(16, 16);
        renderer.setClearColor(0x196f62);
        renderer.clear();
        return () => {
            renderer.dispose();
            renderer.forceContextLoss();
        };
    }, []);
    return (
        <>
            <canvas ref={canvas} aria-hidden="true" />
            <FastTap {...props} />
        </>
    );
}
`,
    );
    const manifest = JSON.parse(readFileSync(join(source, 'game.json'), 'utf8'));
    manifest.id = id;
    manifest.modes = ['party'];
    manifest.runtime = 'rust-server';
    manifest.renderer = 'three';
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
