import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import BrowserGame from '../../resources/js/features/games/BrowserGame';
import GameMenuButton from '../../resources/js/features/games/GameMenuButton';
import { GameMenuProvider } from '../../resources/js/features/games/gameMenu';
import type { GameManifest } from '../../resources/js/features/games/contracts';
import { browserModes } from '../../resources/js/features/games/contracts';
import { messages, modeLabel, useLocale } from '../../resources/js/features/games/localization';
import SkipToContent from '../../resources/js/features/games/SkipToContent';
import '../../resources/css/app.css';

declare const __OFFLINE_CATALOG__: GameManifest[];

type InstallState = 'preparing' | 'ready' | 'failed';

function useOfflineInstallation() {
    const [state, setState] = useState<InstallState>('preparing');
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!window.isSecureContext || !('serviceWorker' in navigator)) {
            setState('failed');
            return;
        }
        const workers = navigator.serviceWorker;
        let disposed = false;
        let installing: ServiceWorker | null = null;
        let registration: ServiceWorkerRegistration | null = null;

        function ready() {
            if (!disposed && workers.controller?.scriptURL === new URL('/offline/sw.js', location.origin).href) {
                setState('ready');
            }
        }

        function checkInstall() {
            if (!disposed && installing?.state === 'redundant' && !workers.controller) setState('failed');
            ready();
        }

        function observeInstall() {
            installing?.removeEventListener('statechange', checkInstall);
            installing = registration?.installing ?? null;
            installing?.addEventListener('statechange', checkInstall);
            checkInstall();
        }

        workers.addEventListener('controllerchange', ready);
        ready();
        void workers.register('/offline/sw.js', { scope: '/offline/', updateViaCache: 'none' }).then(
            (result) => {
                if (disposed) return;
                registration = result;
                registration.addEventListener('updatefound', observeInstall);
                observeInstall();
            },
            () => {
                if (!disposed && !workers.controller) setState('failed');
            },
        );
        const timeout = window.setTimeout(() => {
            if (!disposed && !workers.controller) setState('failed');
        }, 90_000);
        return () => {
            disposed = true;
            window.clearTimeout(timeout);
            workers.removeEventListener('controllerchange', ready);
            installing?.removeEventListener('statechange', checkInstall);
            registration?.removeEventListener('updatefound', observeInstall);
        };
    }, [attempt]);

    return {
        state,
        retry: () => {
            setState('preparing');
            setAttempt((value) => value + 1);
        },
    };
}

function App() {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];
    const { state, retry } = useOfflineInstallation();
    const [selected, setSelected] = useState<GameManifest>();
    const ms = locale === 'ms';

    return (
        <div className="min-h-dvh bg-[#fff8ee] text-[#182b29]">
            <SkipToContent locale={locale} />
            <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6">
                <a href="/" className="text-xl font-black text-[#196f62]">
                    {copy.brand}
                </a>
                <GameMenuButton
                    locale={locale}
                    className="bg-[#196f62]/10 text-[#196f62] hover:bg-[#196f62]/20 lg:hidden"
                />
                <label className="flex items-center gap-2 font-semibold">
                    {copy.language}
                    <select
                        value={locale}
                        className="rounded-xl border border-[#d9d4c9] bg-white p-2"
                        onChange={(event) => setLocale(event.target.value === 'ms' ? 'ms' : 'en')}
                    >
                        <option value="en">English</option>
                        <option value="ms">Bahasa Melayu</option>
                    </select>
                </label>
            </header>
            <main id="main-content" tabIndex={-1} className="mx-auto max-w-6xl px-5 pb-12">
                <h1 className="text-3xl font-black">{ms ? 'Permainan luar talian' : 'Offline game library'}</h1>
                <p role="status" data-testid="offline-status" className="mt-3 font-bold text-[#196f62]">
                    {state === 'ready'
                        ? ms
                            ? 'Sedia dimainkan luar talian'
                            : 'Ready offline'
                        : state === 'failed'
                          ? ms
                              ? 'Penyediaan tidak berjaya'
                              : 'Offline preparation failed'
                          : ms
                            ? 'Menyediakan permainan…'
                            : 'Preparing offline games…'}
                </p>
                <p className="my-4 text-[#51645e]">
                    {ms
                        ? 'Main solo atau bersama pada peranti ini. Tiada bilik dalam talian atau penghantaran keputusan. Simpan halaman ini atau tambah ke skrin utama melalui pelayar anda.'
                        : 'Play solo or together on this device. No online rooms or result submission. Bookmark this page or add it to your home screen using your browser.'}
                </p>
                {state === 'failed' && (
                    <button type="button" onClick={retry} className="rounded-xl bg-[#196f62] p-3 font-bold text-white">
                        {ms ? 'Cuba lagi' : 'Try again'}
                    </button>
                )}
                {selected ? (
                    <>
                        <button
                            type="button"
                            onClick={() => setSelected(undefined)}
                            className="mb-5 font-bold text-[#196f62]"
                        >
                            ← {copy.home}
                        </button>
                        <h2 className="mb-4 text-2xl font-black">{selected.translations[locale].title}</h2>
                        <BrowserGame key={selected.id} game={selected} locale={locale} />
                    </>
                ) : (
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {__OFFLINE_CATALOG__.map((game) => (
                            <button
                                key={game.id}
                                type="button"
                                data-testid={'offline-game-' + game.id}
                                onClick={() => setSelected(game)}
                                className="rounded-2xl border border-[#e5ddcd] bg-white p-5 text-left"
                            >
                                <span className="block text-xl font-black">{game.translations[locale].title}</span>
                                <span className="mt-2 block text-sm">
                                    {browserModes(game)
                                        .map((mode) => modeLabel(mode, locale))
                                        .join(' · ')}
                                </span>
                            </button>
                        ))}
                    </div>
                )}
                <a href="/offline/notices.txt" className="mt-8 inline-block text-sm underline">
                    {ms ? 'Notis perisian pihak ketiga' : 'Third-party software notices'}
                </a>
            </main>
        </div>
    );
}

const root = document.getElementById('root');
if (!root) throw new Error('Offline application root missing');
createRoot(root).render(
    <GameMenuProvider>
        <App />
    </GameMenuProvider>,
);
