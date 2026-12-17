import { Head, Link } from '@inertiajs/react';
import { browserModes, modeIds } from '../../features/games/contracts';
import type { GameManifest } from '../../features/games/contracts';
import { messages, modeLabel, useLocale } from '../../features/games/localization';
import GlassHeroArt from '../../features/games/GlassHeroArt';
import PortalLayout from '../../features/games/PortalLayout';
import { prefetchCartridge } from '../../features/games/cartridges';
import { supportsGameMode } from '../../features/games/DeviceCapabilityGate';
import { prefetchLocalCartridge } from '../../features/games/local-cartridges';
import { thumbnailFor } from '../../features/games/thumbnails';

export default function Index({ games }: { games: GameManifest[] }) {
    const [locale, setLocale] = useLocale();
    const copy = messages[locale];

    return (
        <PortalLayout locale={locale} onLocaleChange={setLocale}>
            <Head title={copy.home} />
            <section className="glass-hero grid items-center gap-8 overflow-hidden rounded-[2rem] p-6 sm:p-10">
                <div className="min-w-0">
                    <p className="mb-4 text-sm font-bold tracking-widest text-[#0b6259] uppercase">{copy.eyebrow}</p>
                    <h1 className="max-w-2xl min-w-0 text-[clamp(2.5rem,6vw,4.5rem)] leading-none font-black tracking-tight break-words text-[#102d32]">
                        {copy.headline}
                    </h1>
                    <p className="mt-6 max-w-lg text-lg text-[#33544f]">{copy.intro}</p>
                </div>
                <div className="glass-hero-art min-w-0 overflow-hidden rounded-[1.75rem] border border-white/60 shadow-[0_24px_48px_rgba(11,98,89,0.18)]">
                    <GlassHeroArt />
                </div>
            </section>
            <a
                href="/offline/index.html"
                className="glass-action glass-action-primary mt-6 inline-block rounded-full px-6 py-3"
            >
                {locale === 'ms' ? 'Perpustakaan luar talian' : 'Offline game library'}
            </a>
            <h2 className="mt-10 mb-5 text-2xl font-black">{copy.library}</h2>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {games.map((game) => {
                    const translation = game.translations[locale];
                    const mode = game.modes.solo ? 'solo' : browserModes(game).at(0);
                    const direct = mode !== undefined;
                    const prefetch = () => {
                        if (mode === undefined || !supportsGameMode(game, mode)) return;
                        void (mode === 'solo' ? prefetchCartridge(game.id) : prefetchLocalCartridge(game.id));
                    };
                    return (
                        <Link
                            key={game.id}
                            href={direct ? '/play/' + game.id : '/party'}
                            onMouseEnter={prefetch}
                            onFocus={prefetch}
                            className="glass-card group overflow-hidden rounded-[1.75rem]"
                        >
                            <img
                                src={thumbnailFor(game.id)}
                                alt=""
                                loading="lazy"
                                className="aspect-video w-full object-cover"
                            />
                            <div className="p-5">
                                <p className="text-sm font-bold text-[#0b6259]">
                                    {translation.category}
                                    {' · ' +
                                        modeIds(game)
                                            .map((mode) => modeLabel(mode, locale))
                                            .join(' · ')}
                                </p>
                                <h3 className="mt-2 text-2xl font-black">{translation.title}</h3>
                                <p className="mt-2 text-[#51645e]">{translation.description}</p>
                                <span className="glass-action glass-action-primary mt-5 inline-block rounded-full px-5 py-2">
                                    {direct ? copy.play : copy.party}
                                </span>
                            </div>
                        </Link>
                    );
                })}
            </div>
        </PortalLayout>
    );
}
