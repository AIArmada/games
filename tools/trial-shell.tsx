import type { ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import type { GameManifest, GameProps } from '../resources/js/features/games/contracts';
import { messages, useLocale } from '../resources/js/features/games/localization';
import CartridgeBoundary from '../resources/js/features/games/CartridgeBoundary';
import GameMenuButton from '../resources/js/features/games/GameMenuButton';
import { GameMenuProvider } from '../resources/js/features/games/gameMenu';
import SkipToContent from '../resources/js/features/games/SkipToContent';

type TrialManifest = Pick<GameManifest, 'id' | 'translations'>;

function Trial({ Game, manifest }: { Game: ComponentType<GameProps>; manifest: TrialManifest }) {
    const [locale, setLocale] = useLocale();
    const title = manifest.translations[locale].title;
    return (
        <div className="min-h-dvh bg-[#fff8ee] text-[#182b29]">
            <SkipToContent locale={locale} />
            <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-8">
                <div className="flex items-center gap-3">
                    <span className="grid size-10 place-items-center rounded-2xl bg-[#196f62] text-xl font-black text-white">
                        P
                    </span>
                    <span className="text-xl font-black">Playroom · {locale === 'ms' ? 'Percubaan' : 'Trial'}</span>
                </div>
                <GameMenuButton
                    locale={locale}
                    className="bg-[#196f62]/10 text-[#196f62] hover:bg-[#196f62]/20 lg:hidden"
                />
                <label className="flex items-center gap-2 text-sm font-semibold">
                    {messages[locale].language}
                    <select
                        className="rounded-xl border border-[#d9d4c9] bg-white px-3 py-2"
                        value={locale}
                        onChange={(event) => setLocale(event.target.value === 'ms' ? 'ms' : 'en')}
                    >
                        <option value="en">English</option>
                        <option value="ms">Bahasa Melayu</option>
                    </select>
                </label>
            </header>
            <main id="main-content" tabIndex={-1} className="grid w-full gap-4 pb-10">
                <div className="mx-auto w-full max-w-6xl px-4 sm:px-8">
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
