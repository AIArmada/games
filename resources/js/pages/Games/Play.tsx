import { Head } from '@inertiajs/react';
import type { GameManifest } from '../../features/games/contracts';
import { useLocale } from '../../features/games/localization';
import PortalLayout from '../../features/games/PortalLayout';
import BrowserGame from '../../features/games/BrowserGame';
import { GameMenuProvider } from '../../features/games/gameMenu';

export default function Play({ game }: { game: GameManifest }) {
    const [locale, setLocale] = useLocale();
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
                <BrowserGame key={game.id} game={game} locale={locale} />
            </PortalLayout>
        </GameMenuProvider>
    );
}
