import { Head, Link } from '@inertiajs/react';
import type { GameManifest } from '../../features/games/contracts';
import { messages, useLocale } from '../../features/games/localization';
import PortalLayout from '../../features/games/PortalLayout';
import { thumbnailFor } from '../../features/games/thumbnails';

export default function Index({ games }: { games: GameManifest[] }) {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];

    return (
        <PortalLayout locale={locale} onLocaleChange={setLocale}>
            <Head title={copy.home} />
            <section className="overflow-hidden rounded-[2rem] bg-[#196f62] p-7 text-white sm:p-12">
                <p className="mb-4 text-sm font-bold tracking-widest text-[#fbe293] uppercase">{copy.eyebrow}</p>
                <h1 className="max-w-2xl text-5xl leading-none font-black tracking-tight sm:text-7xl">
                    {copy.headline}
                </h1>
                <p className="mt-6 max-w-lg text-lg text-[#e2f5ed]">{copy.intro}</p>
            </section>
            <h2 className="mt-10 mb-5 text-2xl font-black">{copy.library}</h2>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {games.map((game) => {
                    const translation = game.translations[locale];
                    const solo = game.modes.includes('solo');
                    return (
                        <Link
                            key={game.id}
                            href={solo ? '/play/' + game.id : '/party'}
                            className="group overflow-hidden rounded-3xl border border-[#e5ddcd] bg-white shadow-sm transition hover:-translate-y-1 hover:shadow-lg focus-visible:outline-4 focus-visible:outline-[#196f62] motion-reduce:transform-none"
                        >
                            <img
                                src={thumbnailFor(game.id)}
                                alt=""
                                loading="lazy"
                                className="aspect-video w-full object-cover"
                            />
                            <div className="p-5">
                                <p className="text-sm font-bold text-[#196f62]">
                                    {translation.category}
                                    {' · ' +
                                        game.modes
                                            .map((mode) =>
                                                mode === 'solo'
                                                    ? copy.solo
                                                    : mode === 'local-duel'
                                                      ? copy.localDuel
                                                      : copy.party,
                                            )
                                            .join(' · ')}
                                </p>
                                <h3 className="mt-2 text-2xl font-black">{translation.title}</h3>
                                <p className="mt-2 text-[#51645e]">{translation.description}</p>
                                <span className="mt-5 inline-block rounded-xl bg-[#196f62] px-4 py-2 font-bold text-white">
                                    {solo ? copy.play : copy.party}
                                </span>
                            </div>
                        </Link>
                    );
                })}
            </div>
        </PortalLayout>
    );
}
