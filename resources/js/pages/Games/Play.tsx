import { Head, Link } from '@inertiajs/react';
import type { GameManifest } from '../../features/games/contracts';
import { messages, useLocale } from '../../features/games/localization';
import PortalLayout from '../../features/games/PortalLayout';
import BrowserGame from '../../features/games/BrowserGame';

export default function Play({ game }: { game: GameManifest }) {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];
    const translation = game.translations[locale];

    return (
        <PortalLayout locale={locale} onLocaleChange={setLocale}>
            <Head title={translation.title} />
            <Link href="/" className="inline-block font-bold text-[#196f62]">
                ← {copy.home}
            </Link>
            <h1 className="mt-5 text-4xl font-black tracking-tight">{translation.title}</h1>
            <p className="mt-2 mb-6 text-[#51645e]">{translation.description}</p>
            <BrowserGame key={game.id} game={game} locale={locale} />
        </PortalLayout>
    );
}
