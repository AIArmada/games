import { Suspense, useState } from 'react';
import CartridgeBoundary, { CartridgeFailure } from './CartridgeBoundary';
import { findCartridge, prefetchCartridge } from './cartridges';
import { findLocalCartridge, prefetchLocalCartridge } from './local-cartridges';
import { browserModes } from './contracts';
import type { GameManifest, LocalMode, Locale } from './contracts';
import { messages, modeLabel } from './localization';
import DeviceCapabilityGate, { supportsGameMode } from './DeviceCapabilityGate';

export default function BrowserGame({ game, locale }: { game: GameManifest; locale: Locale }) {
    const copy = messages[locale];
    const [selection, setSelection] = useState<{ id: string; mode: 'solo' | LocalMode }>({
        id: game.id,
        mode: 'solo',
    });
    const modes = browserModes(game);
    const defaultMode = game.modes.solo ? 'solo' : modes[0];
    const mode = selection.id === game.id && modes.includes(selection.mode) ? selection.mode : defaultMode;
    const Solo = findCartridge(game.id);
    const Local = findLocalCartridge(game.id);

    const prefetchMode = (option: 'solo' | LocalMode) => {
        if (!supportsGameMode(game, option)) return;
        void (option === 'solo' ? prefetchCartridge(game.id) : prefetchLocalCartridge(game.id));
    };

    return (
        <>
            {modes.length > 1 && (
                <fieldset className="mb-5 flex flex-wrap gap-2">
                    <legend className="mb-2 font-bold">{copy.playMode}</legend>
                    {modes.map((option) => (
                        <button
                            key={option}
                            type="button"
                            aria-pressed={mode === option}
                            onClick={() => setSelection({ id: game.id, mode: option })}
                            onMouseEnter={() => prefetchMode(option)}
                            onFocus={() => prefetchMode(option)}
                            className="rounded-xl border border-[#196f62] px-4 py-3 font-bold aria-pressed:bg-[#196f62] aria-pressed:text-white"
                        >
                            {modeLabel(option, locale)}
                        </button>
                    ))}
                </fieldset>
            )}
            <DeviceCapabilityGate key={game.id + ':' + mode} game={game} mode={mode} locale={locale}>
                <CartridgeBoundary fallback={<CartridgeFailure locale={locale} />}>
                    <Suspense fallback={<p role="status">{copy.loading}</p>}>
                        {mode === 'solo' && Solo ? (
                            <Solo locale={locale} />
                        ) : mode !== 'solo' && Local ? (
                            <Local locale={locale} mode={mode} />
                        ) : (
                            <CartridgeFailure locale={locale} />
                        )}
                    </Suspense>
                </CartridgeBoundary>
            </DeviceCapabilityGate>
        </>
    );
}
