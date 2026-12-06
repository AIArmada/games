import { Link } from '@inertiajs/react';
import type { ReactNode } from 'react';
import type { Locale } from './contracts';
import { messages } from './localization';
import SkipToContent from './SkipToContent';

interface Props {
    children: ReactNode;
    locale: Locale;
    onLocaleChange: (locale: Locale) => void;
    presentation?: boolean;
}

export default function PortalLayout({ children, locale, onLocaleChange, presentation = false }: Props) {
    const copy = messages[locale];

    return (
        <div className="min-h-dvh bg-[#fff8ee] text-[#182b29]">
            {!presentation && <SkipToContent locale={locale} />}
            {!presentation && (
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
            <main id="main-content" tabIndex={-1} className="mx-auto max-w-6xl px-5 pb-12 sm:px-8">
                {children}
            </main>
            {!presentation && (
                <footer className="mx-auto max-w-6xl px-5 pb-8 text-sm text-[#51645e] sm:px-8">{copy.noAccount}</footer>
            )}
        </div>
    );
}
