import { Link } from '@inertiajs/react';
import { useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Locale } from './contracts';
import { GameMenuContext } from './gameMenu';
import type { GameMenuIcon } from './gameMenu';
import { messages } from './localization';
import SkipToContent from './SkipToContent';

function gameMenuIconPaths(icon?: GameMenuIcon) {
    switch (icon) {
        case 'settings':
            return (
                <>
                    <circle cx="12" cy="12" r="3.2" />
                    <path d="M12 3v3.2M12 17.8V21M3 12h3.2M17.8 12H21M5.6 5.6l2.3 2.3M16.1 16.1l2.3 2.3M18.4 5.6l-2.3 2.3M7.9 16.1l-2.3 2.3" />
                </>
            );
        case 'pause':
            return <path d="M9 5v14M15 5v14" />;
        case 'resume':
            return <path d="M8 5l11 7-11 7z" />;
        case 'restart':
            return (
                <>
                    <path d="M4.5 8.5A8 8 0 1 1 4 13" />
                    <path d="M4 4v5h5" />
                </>
            );
        case 'plus':
            return <path d="M12 5v14M5 12h14" />;
        case 'info':
            return (
                <>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 11v5M12 7.8h.01" />
                </>
            );
        case 'trophy':
            return (
                <>
                    <path d="M8 4h8v5a4 4 0 0 1-8 0z" />
                    <path d="M8 5.5H5.5a2.5 2.5 0 0 0 2.6 3.4M16 5.5h2.5a2.5 2.5 0 0 1-2.6 3.4" />
                    <path d="M12 13v7M8.5 20h7" />
                </>
            );
        default:
            return (
                <>
                    <path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h10M18 17h2" />
                    <circle cx="16" cy="7" r="2" />
                    <circle cx="10" cy="12" r="2" />
                    <circle cx="16" cy="17" r="2" />
                </>
            );
    }
}

function GameMenuItemIcon({ icon }: { icon?: GameMenuIcon }) {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-5 shrink-0"
        >
            {gameMenuIconPaths(icon)}
        </svg>
    );
}

interface Props {
    children: ReactNode;
    locale: Locale;
    onLocaleChange: (locale: Locale) => void;
    presentation?: boolean;
    appFrame?: boolean;
    gameTitle?: string;
    gameDescription?: string;
}

export default function PortalLayout({
    children,
    locale,
    onLocaleChange,
    presentation = false,
    appFrame = false,
    gameTitle,
    gameDescription,
}: Props) {
    const copy = messages[locale];
    const gameMenu = useContext(GameMenuContext);
    const [sheet, setSheet] = useState<'info' | 'account' | 'leaderboard' | 'gameMenu' | null>(null);

    useEffect(() => {
        if (sheet === null) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setSheet(null);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [sheet]);

    const sheetTitle =
        sheet === 'info'
            ? (gameTitle ?? copy.appAbout)
            : sheet === 'account'
              ? copy.appAccount
              : sheet === 'gameMenu'
                ? copy.gameMenu
                : copy.appLeaderboard;

    return (
        <div
            className={
                appFrame
                    ? 'fixed inset-0 flex flex-col overflow-hidden overscroll-none bg-[#fff8ee] text-[#182b29] lg:static lg:block'
                    : 'min-h-dvh bg-[#fff8ee] text-[#182b29]'
            }
        >
            {!presentation && <SkipToContent locale={locale} />}
            {!presentation && (
                <header
                    className={
                        appFrame
                            ? 'mx-auto hidden max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6 sm:px-8 lg:flex'
                            : 'mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6 sm:px-8'
                    }
                >
                    <Link href="/" className="flex items-center gap-2 text-2xl font-black tracking-tight">
                        <span className="grid size-10 place-items-center rounded-2xl bg-[#196f62] text-white">P</span>
                        {copy.brand}
                    </Link>
                    <Link href="/party" className="rounded-xl bg-[#196f62] px-4 py-3 text-sm font-bold text-white">
                        {copy.party}
                    </Link>
                    <label className="flex items-center gap-2 text-sm font-semibold">
                        {copy.language}
                        <select
                            className="rounded-xl border border-[#d9d4c9] bg-white px-3 py-2"
                            value={locale}
                            onChange={(event) => onLocaleChange(event.target.value === 'ms' ? 'ms' : 'en')}
                        >
                            <option value="en" lang="en">
                                English
                            </option>
                            <option value="ms" lang="ms">
                                Bahasa Melayu
                            </option>
                        </select>
                    </label>
                </header>
            )}
            {appFrame && (
                <div className="z-40 flex h-[52px] shrink-0 items-center justify-between gap-1 border-b border-white/20 bg-[#196f62]/90 px-2 text-white backdrop-blur lg:hidden">
                    <Link
                        href="/"
                        aria-label={copy.home}
                        data-testid="appbar-home"
                        className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/15"
                    >
                        <svg
                            aria-hidden="true"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="size-5"
                        >
                            <path d="M15 5l-7 7 7 7" />
                        </svg>
                    </Link>
                    <span className="min-w-0 flex-1 truncate px-2 text-center font-black">
                        {gameTitle ?? copy.brand}
                    </span>
                    {gameMenu && gameMenu.items.length > 0 && (
                        <button
                            type="button"
                            aria-label={copy.gameMenu}
                            data-testid="appbar-game-menu"
                            onClick={() => setSheet('gameMenu')}
                            className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/15"
                        >
                            <GameMenuItemIcon />
                        </button>
                    )}
                    <div className="flex shrink-0 items-center gap-1">
                        <button
                            type="button"
                            aria-label={copy.appLeaderboard}
                            data-testid="appbar-leaderboard"
                            onClick={() => setSheet('leaderboard')}
                            className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/15"
                        >
                            <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-5">
                                <path d="M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94.63 1.5 1.98 2.63 3.61 2.96V19H7v2h10v-2h-4v-3.1c1.63-.33 2.98-1.46 3.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z" />
                            </svg>
                        </button>
                        <button
                            type="button"
                            aria-label={copy.appAbout}
                            data-testid="appbar-info"
                            onClick={() => setSheet('info')}
                            className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/15"
                        >
                            <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-5">
                                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" />
                            </svg>
                        </button>
                        <button
                            type="button"
                            aria-label={copy.appAccount}
                            data-testid="appbar-account"
                            onClick={() => setSheet('account')}
                            className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/15"
                        >
                            <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-5">
                                <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                            </svg>
                        </button>
                    </div>
                </div>
            )}
            <main
                id="main-content"
                tabIndex={-1}
                className={
                    appFrame
                        ? 'min-h-0 flex-1 overflow-hidden px-0 pb-0 lg:mx-auto lg:h-auto lg:max-w-6xl lg:flex-none lg:overflow-visible lg:px-8 lg:pb-12'
                        : 'mx-auto max-w-6xl px-5 pb-12 sm:px-8'
                }
            >
                {children}
            </main>
            {appFrame && sheet !== null && (
                <div
                    className="fixed inset-0 z-50 flex items-end justify-center bg-[#182b29]/50"
                    onClick={() => setSheet(null)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="app-sheet-title"
                        className="relative max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-[#fff8ee] px-6 pt-6 pb-8 text-[#182b29] shadow-2xl sm:max-w-lg"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <h2 id="app-sheet-title" className="pr-12 text-2xl font-black tracking-tight">
                            {sheetTitle}
                        </h2>
                        <button
                            type="button"
                            autoFocus
                            aria-label={copy.appClose}
                            data-testid="app-sheet-close"
                            onClick={() => setSheet(null)}
                            className="absolute top-4 right-4 grid size-10 place-items-center rounded-full bg-[#196f62]/10 hover:bg-[#196f62]/20"
                        >
                            <svg
                                aria-hidden="true"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.5"
                                strokeLinecap="round"
                                className="size-5"
                            >
                                <path d="M6 6l12 12M18 6L6 18" />
                            </svg>
                        </button>
                        {sheet === 'info' && (
                            <>
                                {gameDescription && <p className="mt-3 text-[#51645e]">{gameDescription}</p>}
                                <p className="mt-4 text-sm text-[#51645e]">{copy.noAccount}</p>
                            </>
                        )}
                        {sheet === 'account' && (
                            <>
                                <p className="mt-3 text-[#51645e]">{copy.appAccountBody}</p>
                                <label className="mt-5 flex items-center gap-2 text-sm font-semibold">
                                    {copy.language}
                                    <select
                                        className="rounded-xl border border-[#d9d4c9] bg-white px-3 py-2"
                                        value={locale}
                                        onChange={(event) => onLocaleChange(event.target.value === 'ms' ? 'ms' : 'en')}
                                    >
                                        <option value="en" lang="en">
                                            English
                                        </option>
                                        <option value="ms" lang="ms">
                                            Bahasa Melayu
                                        </option>
                                    </select>
                                </label>
                            </>
                        )}
                        {sheet === 'leaderboard' && (
                            <>
                                <p className="mt-3 text-[#51645e]">{copy.appLeaderboardBody}</p>
                                <Link
                                    href="/party"
                                    onClick={() => setSheet(null)}
                                    className="mt-5 inline-block rounded-xl bg-[#196f62] px-4 py-3 text-sm font-bold text-white"
                                >
                                    {copy.party}
                                </Link>
                            </>
                        )}
                        {sheet === 'gameMenu' && gameMenu && (
                            <div className="mt-4 flex flex-col gap-1">
                                {gameMenu.items.map((item) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        disabled={item.disabled}
                                        onClick={() => {
                                            gameMenu.dispatch(item.id);
                                            setSheet(null);
                                        }}
                                        className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-bold hover:bg-[#196f62]/10 disabled:opacity-40"
                                    >
                                        <GameMenuItemIcon icon={item.icon} />
                                        <span>{item.label}</span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}
            {!presentation && (
                <footer
                    className={
                        appFrame
                            ? 'hidden lg:block mx-auto max-w-6xl px-5 pb-8 text-sm text-[#51645e] sm:px-8'
                            : 'mx-auto max-w-6xl px-5 pb-8 text-sm text-[#51645e] sm:px-8'
                    }
                >
                    {copy.noAccount}
                </footer>
            )}
        </div>
    );
}
