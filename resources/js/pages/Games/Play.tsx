import { Head, Link } from '@inertiajs/react';
import { Suspense, useState } from 'react';
import CartridgeBoundary, { CartridgeFailure } from '../../features/games/CartridgeBoundary';
import { findCartridge } from '../../features/games/cartridges';
import { findLocalCartridge } from '../../features/games/local-cartridges';
import type { GameManifest } from '../../features/games/contracts';
import { messages, useLocale } from '../../features/games/localization';
import PortalLayout from '../../features/games/PortalLayout';
import DeviceCapabilityGate from '../../features/games/DeviceCapabilityGate';

export default function Play({ game }: { game: GameManifest }) {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];
    const translation = game.translations[locale];
    const [selection, setSelection] = useState<{ id: string; mode: 'solo' | 'local-duel' }>({
        id: game.id,
        mode: 'solo',
    });
    const local = game.modes.includes('local-duel');
    const mode = local && selection.id === game.id ? selection.mode : 'solo';
    const Cartridge = mode === 'local-duel' ? findLocalCartridge(game.id) : findCartridge(game.id);

    return (
        <PortalLayout locale={locale} onLocaleChange={setLocale}>
            <Head title={translation.title} />
            <Link href="/" className="inline-block font-bold text-[#196f62]">
                ← {copy.home}
            </Link>
            <h1 className="mt-5 text-4xl font-black tracking-tight">{translation.title}</h1>
            <p className="mt-2 mb-6 text-[#51645e]">{translation.description}</p>
            {local && (
                <fieldset className="mb-5 flex flex-wrap gap-2">
                    <legend className="mb-2 font-bold">{copy.playMode}</legend>
                    {(['solo', 'local-duel'] as const).map((option) => (
                        <button
                            key={option}
                            type="button"
                            aria-pressed={mode === option}
                            onClick={() => setSelection({ id: game.id, mode: option })}
                            className="rounded-xl border border-[#196f62] px-4 py-3 font-bold aria-pressed:bg-[#196f62] aria-pressed:text-white"
                        >
                            {option === 'solo' ? copy.solo : copy.localDuel}
                        </button>
                    ))}
                </fieldset>
            )}
            <DeviceCapabilityGate key={game.id + ':' + mode} game={game} mode={mode} locale={locale}>
                <CartridgeBoundary fallback={<CartridgeFailure locale={locale} />}>
                    <Suspense fallback={<p role="status">{copy.loading}</p>}>
                        {Cartridge ? <Cartridge locale={locale} /> : <CartridgeFailure locale={locale} />}
                    </Suspense>
                </CartridgeBoundary>
            </DeviceCapabilityGate>
        </PortalLayout>
    );
}
