import { Link } from '@inertiajs/react';
import AccountControls from './AccountControls';
import type { ReactNode } from 'react';
import type { Locale } from './contracts';
import AppSheet from './AppSheet';
import GameMenuButton from './GameMenuButton';
import LocaleSelect from './LocaleSelect';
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
    hideAccount?: boolean;
}

export default function PortalLayout({
    children,
    locale,
    onLocaleChange,
    presentation = false,
    appFrame = false,
    gameTitle,
    gameDescription,
    hideAccount = false,
}: Props) {
    const copy = messages[locale];

    return (
        <div
            className={
                appFrame
                    ? 'glass-shell fixed inset-0 flex flex-col overflow-hidden overscroll-none md:static md:block md:overflow-visible md:overscroll-auto'
                    : 'glass-shell min-h-dvh'
            }
        >
            {!presentation && <SkipToContent locale={locale} />}
            {!presentation && !appFrame && (
                <header className="glass-surface mx-3 mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 rounded-[1.75rem] px-3 py-2 min-[641px]:mx-6 sm:flex sm:flex-wrap sm:justify-between sm:gap-3 sm:px-6 sm:py-3 lg:mx-auto">
                    <Link
                        href="/"
                        className="glass-brand flex min-w-0 items-center gap-1.5 text-base font-black tracking-tight sm:gap-2 sm:text-2xl"
                    >
                        <span className="glass-brand-tile grid size-8 shrink-0 place-items-center rounded-xl sm:size-10 sm:rounded-2xl">
                            P
                        </span>
                        {copy.brand}
                    </Link>
                    <Link
                        href="/party"
                        className="glass-action glass-action-primary w-full justify-self-stretch rounded-full px-3 py-2 text-center text-xs sm:w-auto sm:justify-self-auto sm:px-5 sm:py-3 sm:text-sm"
                    >
                        {copy.party}
                    </Link>
                    {!hideAccount && <AccountControls locale={locale} />}
                    <label className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                        <span className="sr-only sm:not-sr-only">{copy.language}</span>
                        <LocaleSelect
                            locale={locale}
                            onLocaleChange={onLocaleChange}
                            className="glass-action glass-action-secondary w-full min-w-0 max-w-full rounded-full px-2 py-2 text-xs sm:w-auto sm:px-4 sm:text-sm"
                        />
                    </label>
                </header>
            )}
            {appFrame && (
                <div className="glass-appbar z-40 flex h-[52px] shrink-0 items-center justify-between gap-1 px-2 md:h-14">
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
                    <h1 className="min-w-0 flex-1 truncate text-center font-black text-base md:text-lg">
                        {gameTitle ?? copy.brand}
                    </h1>
                    <GameMenuButton locale={locale} className="text-white hover:bg-white/15 md:size-9" />
                    <div className="flex shrink-0 items-center gap-1">
                        <AppSheet
                            trigger={
                                <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-5">
                                    <path d="M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94.63 1.5 1.98 2.63 3.61 2.96V19H7v2h10v-2h-4v-3.1c1.63-.33 2.98-1.46 3.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z" />
                                </svg>
                            }
                            triggerLabel={copy.appLeaderboard}
                            triggerTestId="appbar-leaderboard"
                            triggerClassName="hover:bg-white/15 md:size-9"
                            title={copy.appLeaderboard}
                            closeLabel={copy.appClose}
                        >
                            <p className="mt-3 text-[#51645e]">{copy.appLeaderboardBody}</p>
                            <Link
                                href="/party"
                                className="glass-action glass-action-primary mt-5 inline-block rounded-full px-5 py-3 text-sm"
                            >
                                {copy.party}
                            </Link>
                        </AppSheet>
                        <AppSheet
                            trigger={
                                <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-5">
                                    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" />
                                </svg>
                            }
                            triggerLabel={copy.appAbout}
                            triggerTestId="appbar-info"
                            triggerClassName="hover:bg-white/15 md:size-9"
                            title={gameTitle ?? copy.appAbout}
                            closeLabel={copy.appClose}
                        >
                            {gameDescription && <p className="mt-3 text-[#51645e]">{gameDescription}</p>}
                            <p className="mt-4 text-sm text-[#51645e]">{copy.noAccount}</p>
                        </AppSheet>
                        <AppSheet
                            trigger={
                                <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-5">
                                    <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                                </svg>
                            }
                            triggerLabel={copy.appAccount}
                            triggerTestId="appbar-account"
                            triggerClassName="hover:bg-white/15 md:size-9"
                            title={copy.appAccount}
                            closeLabel={copy.appClose}
                        >
                            <AccountControls locale={locale} expanded />
                            <label className="mt-5 flex items-center gap-2 text-sm font-semibold">
                                {copy.language}
                                <LocaleSelect
                                    locale={locale}
                                    onLocaleChange={onLocaleChange}
                                    className="glass-action glass-action-secondary rounded-full px-4 py-2"
                                />
                            </label>
                        </AppSheet>
                        <label className="hidden items-center gap-2 text-sm font-semibold md:flex">
                            {copy.language}
                            <LocaleSelect
                                locale={locale}
                                onLocaleChange={onLocaleChange}
                                className="hidden h-9 w-24 rounded-full border border-white/25 bg-white px-2 text-sm font-semibold text-[#182b29] md:block"
                            />
                        </label>
                        <Link
                            href="/party"
                            className="hidden md:inline-flex items-center rounded-full bg-white/15 px-3 h-9 text-sm font-bold"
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
                        ? 'min-h-0 flex-1 overflow-hidden px-0 pb-0 md:overflow-visible'
                        : 'mx-auto max-w-6xl px-5 pt-6 pb-12 sm:px-8'
                }
            >
                {children}
            </main>
            {!presentation && (
                <footer
                    className={
                        appFrame
                            ? 'hidden md:block mx-auto max-w-6xl px-5 pb-8 text-sm text-[#51645e] sm:px-8'
                            : 'mx-auto max-w-6xl px-5 pb-8 text-sm text-[#51645e] sm:px-8'
                    }
                >
                    {copy.noAccount}
                </footer>
            )}
        </div>
    );
}
