import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { GameManifest, GameMode, Locale } from './contracts';
import { messages } from './localization';

type Requirement = 'wasm' | 'webgl2';

function unsupported(game: GameManifest, mode: GameMode): Requirement | null {
    const capability = game.modes[mode];
    if (!capability) throw new Error('Undeclared gameplay capability');
    if (capability.runtime === 'rust-wasm') {
        try {
            if (!WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))) return 'wasm';
        } catch {
            return 'wasm';
        }
    }
    if (capability.renderer === 'three') {
        const canvas = document.createElement('canvas');
        try {
            const context = canvas.getContext('webgl2');
            if (!context || context.isContextLost()) return 'webgl2';
            context.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
            return 'webgl2';
        } finally {
            canvas.width = 0;
            canvas.height = 0;
        }
    }
    return null;
}

export default function DeviceCapabilityGate({
    game,
    mode,
    locale,
    children,
}: {
    game: GameManifest;
    mode: GameMode;
    locale: Locale;
    children: ReactNode;
}) {
    const [result, setResult] = useState<Requirement | null | undefined>(undefined);
    const copy = messages[locale];

    useEffect(() => {
        setResult(unsupported(game, mode));
    }, [game, mode]);

    if (result === undefined) return <p role="status">{copy.loading}</p>;
    if (result === null) return children;
    return (
        <section className="grid gap-3 rounded-2xl border border-[#e5ddcd] bg-white p-4">
            <p role="alert" className="font-bold">
                {result === 'wasm' ? copy.requiresWasm : copy.requiresWebgl2}
            </p>
            <p>{mode === 'party' ? copy.partyDeviceUnsupported : copy.chooseCompatibleGame}</p>
        </section>
    );
}
