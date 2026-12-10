import { Link, usePage } from '@inertiajs/react';
import type { Locale } from './contracts';
import { messages } from './localization';

export default function AccountControls({ locale, expanded = false }: { locale: Locale; expanded?: boolean }) {
    const copy = messages[locale];
    const { account } = usePage<{ account: { name: string; email: string } | null }>().props;

    return (
        <div className={expanded ? 'mt-3 grid gap-3' : 'flex items-center gap-2'}>
            {expanded && <p className="text-sm text-[#51645e]">{copy.appAccountBody}</p>}
            {account ? (
                <>
                    <div className="min-w-0">
                        {expanded && <p className="text-sm text-[#51645e]">{copy.signedIn}</p>}
                        <Link href="/account" className="block max-w-48 truncate font-bold underline">
                            {account.name}
                        </Link>
                        {expanded && <p className="break-all text-sm">{account.email}</p>}
                    </div>
                    <Link
                        href="/logout"
                        method="post"
                        as="button"
                        className="rounded-xl border border-[#196f62] px-4 py-2 text-sm font-bold text-[#196f62]"
                    >
                        {copy.signOut}
                    </Link>
                </>
            ) : (
                <Link
                    href="/login"
                    className="inline-block rounded-xl bg-[#196f62] px-4 py-3 text-center text-sm font-bold text-white"
                >
                    {copy.signIn}
                </Link>
            )}
        </div>
    );
}
