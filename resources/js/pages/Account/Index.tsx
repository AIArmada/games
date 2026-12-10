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
            <section className="mx-auto grid max-w-lg gap-4 rounded-3xl border border-[#e5ddcd] bg-white p-6">
                <h1 className="text-3xl font-black">{copy.myAccount}</h1>
                <div className="rounded-xl bg-[#e4f1ed] p-4">
                    <p className="font-bold">{account.name}</p>
                    <p className="break-all text-sm">{account.email}</p>
                </div>
                <p>{copy.accountResults}</p>
                <Link href="/party" className="rounded-xl bg-[#196f62] p-3 text-center font-bold text-white">
                    {copy.privatePlay}
                </Link>
                <Link href="/" className="text-center font-bold text-[#196f62] underline">
                    {copy.home}
                </Link>
                <Link
                    href="/logout"
                    method="post"
                    as="button"
                    className="rounded-xl border border-[#196f62] p-3 font-bold text-[#196f62]"
                >
                    {copy.signOut}
                </Link>
            </section>
        </PortalLayout>
    );
}
