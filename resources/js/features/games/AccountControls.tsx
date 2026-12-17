import { Link, usePage } from '@inertiajs/react';
import type { Locale } from './contracts';
import { messages } from './localization';

export default function AccountControls({ locale, expanded = false }: { locale: Locale; expanded?: boolean }) {
    const copy = messages[locale];
    const { authenticated } = usePage<{ authenticated: boolean }>().props;

    return (
        <div className={expanded ? 'mt-3 grid gap-3' : 'flex min-w-0 flex-wrap items-center gap-2'}>
            {expanded && <p className="text-sm text-[#51645e]">{copy.appAccountBody}</p>}
            {authenticated ? (
                <>
                    <div className="min-w-0">
                        {expanded && <p className="text-sm text-[#51645e]">{copy.signedIn}</p>}
                        <Link
                            href="/account"
                            className="block max-w-48 truncate text-xs font-bold underline sm:text-sm"
                        >
                            {copy.myAccount}
                        </Link>
                    </div>
                    <Link
                        href="/logout"
                        method="post"
                        as="button"
                        className="glass-action glass-action-secondary rounded-full px-3 py-2 text-xs sm:px-4 sm:text-sm"
                    >
                        {copy.signOut}
                    </Link>
                </>
            ) : (
                <Link
                    href="/login"
                    className="glass-action glass-action-primary inline-block w-full rounded-full px-3 py-3 text-center text-xs sm:w-auto sm:px-5 sm:text-sm"
                >
                    {copy.signIn}
                </Link>
            )}
        </div>
    );
}
