import { Head, Link, usePage } from '@inertiajs/react';
import PortalLayout from '../../features/games/PortalLayout';
import { messages, useLocale } from '../../features/games/localization';

export default function Account() {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];
    const { account } = usePage<{ account: { name: string; email: string } }>().props;
    return (
        <PortalLayout locale={locale} onLocaleChange={setLocale} hideAccount>
            <Head title={copy.myAccount} />
            <section className="glass-surface glass-surface-thick mx-auto grid max-w-lg gap-4 rounded-[2rem] p-6">
                <h1 className="text-3xl font-black">{copy.myAccount}</h1>
                <div className="glass-surface rounded-2xl p-4">
                    <p className="font-bold">{account.name}</p>
                    <p className="break-all text-sm">{account.email}</p>
                </div>
                <p>{copy.accountResults}</p>
                <Link href="/party" className="glass-action glass-action-primary rounded-full p-3 text-center">
                    {copy.privatePlay}
                </Link>
                <Link href="/" className="text-center font-bold text-[#0b6259] underline">
                    {copy.home}
                </Link>
                <Link
                    href="/logout"
                    method="post"
                    as="button"
                    className="glass-action glass-action-secondary rounded-full p-3"
                >
                    {copy.signOut}
                </Link>
            </section>
        </PortalLayout>
    );
}
