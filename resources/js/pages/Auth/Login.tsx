import { Head, Link, usePage } from '@inertiajs/react';
import { messages, useLocale } from '../../features/games/localization';
import PortalLayout from '../../features/games/PortalLayout';

export default function Login() {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];
    const { google_enabled, status } = usePage<{ google_enabled: boolean; status?: string }>().props;
    const notice =
        status === 'google_cancelled'
            ? copy.googleCancelled
            : status === 'google_identity_rejected'
              ? copy.googleIdentityRejected
              : null;

    return (
        <PortalLayout locale={locale} onLocaleChange={setLocale} hideAccount>
            <Head title={copy.signIn} />
            <section className="mx-auto mt-8 max-w-md rounded-3xl border border-[#e5ddcd] bg-white p-6 sm:p-8">
                <h1 className="text-3xl font-black">{copy.signIn}</h1>
                <p className="mt-3 text-[#51645e]">{copy.googleIntro}</p>
                {notice && (
                    <p role="status" className="mt-4 rounded-xl bg-[#fff8ee] p-3">
                        {notice}
                    </p>
                )}
                {google_enabled ? (
                    <a
                        href="/auth/google/redirect"
                        className="mt-6 flex w-full items-center justify-center gap-3 rounded-xl border border-[#d9d4c9] bg-white px-4 py-3 font-bold hover:bg-[#fff8ee]"
                    >
                        <svg aria-hidden="true" viewBox="0 0 48 48" className="size-5 shrink-0">
                            <path
                                fill="#4285F4"
                                d="M43.6 24.5c0-1.5-.1-2.9-.4-4.3H24v8.2h11a9.4 9.4 0 0 1-4.1 6.1v5.1h6.6c3.9-3.6 6.1-8.9 6.1-15.1Z"
                            />
                            <path
                                fill="#34A853"
                                d="M24 44c5.5 0 10.2-1.8 13.6-4.9L31 34a12.3 12.3 0 0 1-18.3-6.4H5.9v5.3A20 20 0 0 0 24 44Z"
                            />
                            <path fill="#FBBC05" d="M12.7 27.6a12 12 0 0 1 0-7.2v-5.3H5.9a20 20 0 0 0 0 17.8Z" />
                            <path
                                fill="#EA4335"
                                d="M24 12c3 0 5.7 1.1 7.8 3.1l5.9-5.9A19.8 19.8 0 0 0 5.9 15l6.8 5.4A12 12 0 0 1 24 12Z"
                            />
                        </svg>
                        {copy.googleContinue}
                    </a>
                ) : (
                    <p role="status" className="mt-6 rounded-xl bg-[#fff8ee] p-3 text-sm">
                        {copy.googleUnavailable}
                    </p>
                )}
                <Link href="/" className="mt-5 block text-center font-bold text-[#196f62] underline">
                    {copy.continueGuest}
                </Link>
            </section>
        </PortalLayout>
    );
}
