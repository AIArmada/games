import { Link } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Locale } from './contracts';
import GameMenuButton from './GameMenuButton';
import { messages } from './localization';
import SkipToContent from './SkipToContent';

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
    const [sheet, setSheet] = useState<'info' | 'account' | 'leaderboard' | null>(null);

    useEffect(() => {
        if (sheet === null) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setSheet(null);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [sheet]);

    const sheetTitle =
        sheet === 'info' ? (gameTitle ?? copy.appAbout) : sheet === 'account' ? copy.appAccount : copy.appLeaderboard;

    return (
        <div
            className={
                appFrame
                    ? 'fixed inset-0 flex flex-col overflow-hidden overscroll-none bg-[#fff8ee] text-[#182b29] lg:static lg:block'
                    : 'min-h-dvh bg-[#fff8ee] text-[#182b29]'
            }
        >
            {!presentation && <SkipToContent locale={locale} />}
            {!presentation && !appFrame && (
                <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6 sm:px-8">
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
                <div className="z-40 flex h-[52px] shrink-0 items-center justify-between gap-1 border-b border-white/20 bg-[#196f62]/90 px-2 text-white backdrop-blur lg:h-14">
                    <div className="flex shrink-0 items-center gap-1">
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
                        <span className="hidden sm:block text-sm font-bold">{copy.brand}</span>
                    </div>
                    <h1 className="min-w-0 flex-1 truncate text-center font-black text-base lg:text-lg">
                        {gameTitle ?? copy.brand}
                    </h1>
                    <GameMenuButton locale={locale} className="text-white hover:bg-white/15 lg:size-9" />
                    <div className="flex shrink-0 items-center gap-1">
                        <button
                            type="button"
                            aria-label={copy.appLeaderboard}
                            data-testid="appbar-leaderboard"
                            onClick={() => setSheet('leaderboard')}
                            className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/15 lg:size-9"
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
                            className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/15 lg:size-9"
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
                            className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/15 lg:size-9"
                        >
                            <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-5">
                                <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                            </svg>
                        </button>
                        <label className="hidden items-center gap-2 text-sm font-semibold md:flex">
                            {copy.language}
                            <select
                                className="hidden h-9 w-24 rounded-full border border-white/25 bg-white px-2 text-sm font-semibold text-[#182b29] md:block"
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
                        <Link
                            href="/party"
                            className="hidden lg:inline-flex items-center rounded-full bg-white/15 px-3 h-9 text-sm font-bold"
                        >
                            {copy.party}
                        </Link>
                    </div>
                </div>
            )}
            <main
                id="main-content"
                tabIndex={-1}
                className={
                    appFrame
                        ? 'min-h-0 flex-1 overflow-hidden px-0 pb-0 lg:overflow-visible'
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
