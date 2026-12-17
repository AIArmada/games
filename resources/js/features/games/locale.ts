import type { Locale } from './contracts';
import registry from './supported-locales.json';

export function parseLocale(value: unknown): Locale | null {
    return typeof value === 'string' && Object.hasOwn(registry, value) ? (value as Locale) : null;
}

export function negotiateLocale(candidates: Iterable<unknown>): Locale {
    for (const candidate of candidates) {
        if (typeof candidate !== 'string') continue;
        let canonical: string;
        try {
            canonical = Intl.getCanonicalLocales(candidate)[0] ?? '';
        } catch {
            continue;
        }
        if (!canonical) continue;
        const exact = parseLocale(canonical);
        if (exact) return exact;
        const primary = parseLocale(canonical.split('-')[0]?.toLowerCase());
        if (primary) return primary;
    }
    return 'en';
}

export const supportedLocaleOptions: readonly (readonly [Locale, string])[] = (
    Object.entries(registry) as [Locale, string][]
).map(([locale, name]) => [locale, name] as const);
