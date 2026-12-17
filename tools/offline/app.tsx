import { useEffect, useState } from 'react';
import { Button } from '@ui-sdk/react/button';
import { createRoot } from 'react-dom/client';
import BrowserGame from '../../resources/js/features/games/BrowserGame';
import { supportsGameMode, unsupportedRequirement } from '../../resources/js/features/games/DeviceCapabilityGate';
import GameMenuButton from '../../resources/js/features/games/GameMenuButton';
import LocaleSelect from '../../resources/js/features/games/LocaleSelect';
import { GameMenuProvider } from '../../resources/js/features/games/gameMenu';
import type { GameManifest } from '../../resources/js/features/games/contracts';
import { browserModes } from '../../resources/js/features/games/contracts';
import { messages, modeLabel, useLocale } from '../../resources/js/features/games/localization';
import SkipToContent from '../../resources/js/features/games/SkipToContent';
import { offlinePackAction } from './pack-action';
import '../../resources/css/app.css';

declare const __OFFLINE_CATALOG__: GameManifest[];

type InstallState = 'preparing' | 'ready' | 'failed';

type Library = Record<string, { installed: boolean; bytes: number }>;

function libraryRequest(action: 'status' | 'install' | 'remove', id?: string): Promise<Library> {
    return new Promise((resolve, reject) => {
        const worker = navigator.serviceWorker.controller;
        if (!worker) return reject();
        const { port1, port2 } = new MessageChannel();
        const timer = window.setTimeout(
            () => {
                port1.close();
                reject();
            },
            action === 'status' ? 15000 : 1800000,
        );
        port1.onmessage = ({ data }) => {
            window.clearTimeout(timer);
            port1.close();
            if (data && __OFFLINE_CATALOG__.every((game) => data[game.id])) resolve(data);
            else reject();
        };
        worker.postMessage({ action, id }, [port2]);
    });
}

function useOfflineInstallation() {
    const [state, setState] = useState<InstallState>('preparing');
    const [library, setLibrary] = useState<Library>({});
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
                void libraryRequest('status').then(
                    (result) => {
                        if (disposed) return;
                        setLibrary(result);
                        setState('ready');
                    },
                    () => {
                        if (!disposed) setState('failed');
                    },
                );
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
        library,
        setLibrary,
        retry: () => {
            setState('preparing');
            setAttempt((value) => value + 1);
        },
    };
}

function App() {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];
    const { state, retry, library, setLibrary } = useOfflineInstallation();
    const [busy, setBusy] = useState<string>();
    const [failed, setFailed] = useState<string>();
    async function updateGame(id: string) {
        const game = __OFFLINE_CATALOG__.find((candidate) => candidate.id === id);
        const action = offlinePackAction(
            Boolean(library[id]?.installed),
            game ? browserModes(game).map((mode) => supportsGameMode(game, mode)) : [],
        );
        if (!action) return;
        setBusy(id);
        setFailed(undefined);
        try {
            setLibrary(await libraryRequest(action, id));
        } catch {
            setFailed(id);
        } finally {
            setBusy(undefined);
        }
    }
    const [selected, setSelected] = useState<GameManifest>();
    const ms = locale === 'ms';

    return (
        <div className="glass-shell min-h-dvh">
            <SkipToContent locale={locale} />
            <header className="glass-surface mx-3 mt-3 flex max-w-6xl flex-wrap items-center justify-between gap-3 rounded-[1.75rem] px-4 py-3 min-[641px]:mx-6 lg:mx-auto">
                <a href="/" className="glass-brand text-xl font-black">
                    {copy.brand}
                </a>
                <GameMenuButton locale={locale} className="glass-action glass-action-secondary" />
                <label className="flex items-center gap-2 font-semibold">
                    {copy.language}
                    <LocaleSelect
                        locale={locale}
                        onLocaleChange={setLocale}
                        className="glass-action glass-action-secondary rounded-full px-4 py-2"
                    />
                </label>
            </header>
            <main id="main-content" tabIndex={-1} className="mx-auto max-w-6xl px-5 pt-6 pb-12">
                <h1 className="text-3xl font-black">{ms ? 'Permainan luar talian' : 'Offline game library'}</h1>
                <p role="status" data-testid="offline-status" className="mt-3 font-bold text-[#0b6259]">
                    {state === 'ready'
                        ? ms
                            ? 'Pustaka sedia'
                            : 'Library ready'
                        : state === 'failed'
                          ? ms
                              ? 'Penyediaan tidak berjaya'
                              : 'Offline preparation failed'
                          : ms
                            ? 'Menyediakan pustaka…'
                            : 'Preparing library…'}
                </p>
                <p className="my-4 text-[#51645e]">
                    {ms
                        ? 'Muat turun permainan pilihan anda untuk bermain tanpa internet. Kemas kini mungkin memerlukan muat turun semula. Tiada bilik dalam talian atau penghantaran keputusan. Simpan halaman ini atau tambah ke skrin utama melalui pelayar anda.'
                        : 'Download games here to play without internet. Updates may require a new download. No online rooms or result submission. Bookmark this page or add it to your home screen using your browser.'}
                </p>
                {state === 'failed' && (
                    <button
                        type="button"
                        onClick={retry}
                        className="glass-action glass-action-primary rounded-full px-5 py-3"
                    >
                        {ms ? 'Cuba lagi' : 'Try again'}
                    </button>
                )}
                {selected ? (
                    <>
                        <button
                            type="button"
                            onClick={() => setSelected(undefined)}
                            className="glass-action glass-action-secondary mb-5 rounded-full px-4 py-2"
                        >
                            ← {copy.home}
                        </button>
                        <h2 className="mb-4 text-2xl font-black">{selected.translations[locale].title}</h2>
                        <BrowserGame key={selected.id} game={selected} locale={locale} />
                    </>
                ) : (
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {__OFFLINE_CATALOG__.map((game) => {
                            const item = library[game.id];
                            const title = game.translations[locale].title;
                            const action = item?.installed ? (ms ? 'Padam' : 'Remove') : ms ? 'Muat turun' : 'Download';
                            const modes = browserModes(game);
                            const supported = modes.map((mode) => supportsGameMode(game, mode));
                            const unsupportedModes = modes.filter((mode, index) => !supported[index]);
                            const supportedModes = supported.filter(Boolean).length;
                            const packAction = offlinePackAction(Boolean(item?.installed), supported);
                            const reasons = [
                                ...new Set(
                                    unsupportedModes.flatMap((mode) => {
                                        const reason = unsupportedRequirement(game, mode);
                                        return reason ? [reason] : [];
                                    }),
                                ),
                            ];
                            return (
                                <article key={game.id} className="glass-card rounded-[1.75rem] p-5">
                                    <h2 className="text-xl font-black">{title}</h2>
                                    <p className="mt-2 text-sm">
                                        {browserModes(game)
                                            .map((mode) => modeLabel(mode, locale))
                                            .join(' · ')}
                                    </p>
                                    {state === 'ready' && item && (
                                        <div className="mt-4 flex flex-wrap items-center gap-3">
                                            {item.installed && (
                                                <button
                                                    type="button"
                                                    data-testid={'offline-game-' + game.id}
                                                    disabled={busy === game.id || supportedModes === 0}
                                                    onClick={() => setSelected(game)}
                                                    className="glass-action glass-action-primary rounded-full px-5 py-3 disabled:opacity-60"
                                                >
                                                    {ms ? 'Main' : 'Play'} · {title}
                                                </button>
                                            )}
                                            <Button
                                                data-testid={'offline-manage-' + game.id}
                                                aria-label={action + ' ' + title}
                                                aria-describedby={
                                                    !item.installed && unsupportedModes.length
                                                        ? 'offline-requirement-' + game.id
                                                        : undefined
                                                }
                                                disabled={Boolean(busy) || packAction === null}
                                                className="glass-action glass-action-secondary rounded-full px-4 py-3 disabled:opacity-60"
                                                onClick={() => updateGame(game.id)}
                                            >
                                                {busy === game.id ? (ms ? 'Sila tunggu…' : 'Please wait…') : action}
                                                {!item.installed &&
                                                    ' · ' +
                                                        (item.bytes < 1024 ** 2
                                                            ? Math.ceil(item.bytes / 1024) + ' KiB'
                                                            : (item.bytes / 1024 ** 2).toFixed(1) + ' MiB')}
                                            </Button>
                                        </div>
                                    )}
                                    {unsupportedModes.length > 0 && (
                                        <div id={'offline-requirement-' + game.id} className="mt-3 text-sm">
                                            {reasons.map((reason) => (
                                                <p key={reason} role="alert" className="font-bold">
                                                    {reason === 'wasm' ? copy.requiresWasm : copy.requiresWebgl2}
                                                </p>
                                            ))}
                                            {!item?.installed && <p>{copy.offlineDownloadAllModes}</p>}
                                        </div>
                                    )}
                                    {failed === game.id && (
                                        <p role="alert" className="mt-3">
                                            {ms
                                                ? 'Semak sambungan dan ruang storan, kemudian cuba lagi.'
                                                : 'Check your connection and free storage, then try again.'}
                                        </p>
                                    )}
                                </article>
                            );
                        })}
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
