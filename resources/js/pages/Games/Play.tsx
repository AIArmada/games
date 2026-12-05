import { Head, Link } from '@inertiajs/react';
import { Suspense } from 'react';
import CartridgeBoundary, { CartridgeFailure } from '../../features/games/CartridgeBoundary';
import { findCartridge } from '../../features/games/cartridges';
import type { GameManifest } from '../../features/games/contracts';
import { messages, useLocale } from '../../features/games/localization';
import PortalLayout from '../../features/games/PortalLayout';
import DeviceCapabilityGate from '../../features/games/DeviceCapabilityGate';

export default function Play({ game }: { game: GameManifest }) {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];
    const translation = game.translations[locale];
    const Cartridge = findCartridge(game.id);

    return (
        <PortalLayout locale={locale} onLocaleChange={setLocale}>
            <Head title={translation.title} />
            <Link href="/" className="inline-block font-bold text-[#196f62]">
                ← {copy.home}
            </Link>
            <h1 className="mt-5 text-4xl font-black tracking-tight">{translation.title}</h1>
            <p className="mt-2 mb-6 text-[#51645e]">{translation.description}</p>
            <DeviceCapabilityGate key={game.id} game={game} mode="solo" locale={locale}>
                <CartridgeBoundary fallback={<CartridgeFailure locale={locale} />}>
                    <Suspense fallback={<p role="status">{copy.loading}</p>}>
                        {Cartridge ? <Cartridge locale={locale} /> : <CartridgeFailure locale={locale} />}
                    </Suspense>
                </CartridgeBoundary>
            </DeviceCapabilityGate>
        </PortalLayout>
    );
}
