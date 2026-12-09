import { Head, Link } from '@inertiajs/react';
import type { GameManifest } from '../../features/games/contracts';
import { messages, useLocale } from '../../features/games/localization';
import PortalLayout from '../../features/games/PortalLayout';
import BrowserGame from '../../features/games/BrowserGame';
import { GameMenuProvider } from '../../features/games/gameMenu';

export default function Play({ game }: { game: GameManifest }) {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];
    const translation = game.translations[locale];

    return (
        <GameMenuProvider>
            <PortalLayout
                locale={locale}
                onLocaleChange={setLocale}
                appFrame
                gameTitle={translation.title}
                gameDescription={translation.description}
            >
                <Head title={translation.title} />
                <Link href="/" className="hidden font-bold text-[#196f62] lg:inline-block">
                    ← {copy.home}
                </Link>
                <h1 className="mt-5 hidden text-4xl font-black tracking-tight lg:block">{translation.title}</h1>
                <p className="mt-2 mb-6 hidden text-[#51645e] lg:block">{translation.description}</p>
                <BrowserGame key={game.id} game={game} locale={locale} />
            </PortalLayout>
        </GameMenuProvider>
    );
}
