import type { ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import type { GameManifest, GameProps } from '../resources/js/features/games/contracts';
import { messages, useLocale } from '../resources/js/features/games/localization';
import CartridgeBoundary from '../resources/js/features/games/CartridgeBoundary';
import GameMenuButton from '../resources/js/features/games/GameMenuButton';
import LocaleSelect from '../resources/js/features/games/LocaleSelect';
import { GameMenuProvider } from '../resources/js/features/games/gameMenu';
import SkipToContent from '../resources/js/features/games/SkipToContent';

type TrialManifest = Pick<GameManifest, 'id' | 'translations'>;

function Trial({ Game, manifest }: { Game: ComponentType<GameProps>; manifest: TrialManifest }) {
    const [locale, setLocale] = useLocale();
    const title = manifest.translations[locale].title;
    return (
        <div className="glass-shell min-h-dvh">
            <SkipToContent locale={locale} />
            <header className="glass-surface mx-3 mt-3 flex max-w-6xl flex-wrap items-center justify-between gap-3 rounded-[1.75rem] px-4 py-3 min-[641px]:mx-6 lg:mx-auto">
                <div className="flex items-center gap-3">
                    <span className="glass-brand-tile grid size-10 place-items-center rounded-2xl text-xl font-black">
                        P
                    </span>
                    <span className="text-xl font-black">Playroom · {locale === 'ms' ? 'Percubaan' : 'Trial'}</span>
                </div>
                <GameMenuButton locale={locale} className="glass-action glass-action-secondary" />
                <label className="flex items-center gap-2 text-sm font-semibold">
                    {messages[locale].language}
                    <LocaleSelect
                        locale={locale}
                        onLocaleChange={setLocale}
                        className="glass-action glass-action-secondary rounded-full px-4 py-2"
                    />
                </label>
            </header>
            <main id="main-content" tabIndex={-1} className="grid w-full gap-4 pt-6 pb-10">
                <div className="glass-surface glass-surface-thick mx-auto w-full max-w-6xl rounded-[1.75rem] px-5 py-4 sm:px-8">
                    <h1 className="text-3xl font-black sm:text-4xl">{title}</h1>
                    <p className="mt-1 text-sm text-[#51645e]">{manifest.translations[locale].description}</p>
                </div>
                <CartridgeBoundary fallback={<p role="alert">{messages[locale].unavailable}</p>}>
                    <Game locale={locale} />
                </CartridgeBoundary>
                <p className="mx-auto w-full max-w-6xl px-4 text-sm text-[#51645e] sm:px-8">
                    {locale === 'ms'
                        ? 'Percubaan solo luar talian. Keputusan tidak dihantar ke pelayan.'
                        : 'Offline solo trial. Results are not sent to a server.'}
                </p>
            </main>
        </div>
    );
}

export function mountTrial(Game: ComponentType<GameProps>, manifest: TrialManifest) {
    const root = document.getElementById('trial');
    if (!root) throw new Error('Trial root is missing');
    createRoot(root).render(
        <GameMenuProvider>
            <Trial Game={Game} manifest={manifest} />
        </GameMenuProvider>,
    );
}
