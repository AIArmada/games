import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { GameManifest, GameMode, Locale } from './contracts';
import { messages } from './localization';

export type UnsupportedRequirement = 'wasm' | 'webgl2';

let wasmSupported: boolean | undefined;
let webgl2Supported: boolean | undefined;

function supportsWasm(): boolean {
    if (wasmSupported !== undefined) return wasmSupported;
    try {
        wasmSupported = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    } catch {
        wasmSupported = false;
    }
    return wasmSupported;
}

function supportsWebgl2(): boolean {
    if (webgl2Supported !== undefined) return webgl2Supported;
    const canvas = document.createElement('canvas');
    try {
        const context = canvas.getContext('webgl2');
        if (!context || context.isContextLost()) {
            webgl2Supported = false;
        } else {
            context.getExtension('WEBGL_lose_context')?.loseContext();
            webgl2Supported = true;
        }
    } catch {
        webgl2Supported = false;
    } finally {
        canvas.width = 0;
        canvas.height = 0;
    }
    return webgl2Supported;
}

export function unsupportedRequirement(game: GameManifest, mode: GameMode): UnsupportedRequirement | null {
    const capability = game.modes[mode];
    if (!capability) throw new Error('Undeclared gameplay capability');
    if (capability.runtime === 'rust-wasm' && !supportsWasm()) return 'wasm';
    if (capability.renderer === 'webgl2' && !supportsWebgl2()) return 'webgl2';
    return null;
}

export function supportsGameMode(game: GameManifest, mode: GameMode): boolean {
    return typeof window !== 'undefined' && unsupportedRequirement(game, mode) === null;
}

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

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
    const client = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
    const copy = messages[locale];
    const result = client ? unsupportedRequirement(game, mode) : undefined;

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
