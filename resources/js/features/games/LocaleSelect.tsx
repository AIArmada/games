import type { Locale } from './contracts';
import { parseLocale, supportedLocaleOptions } from './locale';

export default function LocaleSelect({
    locale,
    onLocaleChange,
    className,
}: {
    locale: Locale;
    onLocaleChange: (locale: Locale) => void;
    className?: string;
}) {
    return (
        <select
            className={className}
            value={locale}
            onChange={(event) => {
                const parsed = parseLocale(event.target.value);
                if (parsed) onLocaleChange(parsed);
            }}
        >
            {supportedLocaleOptions.map(([value, name]) => (
                <option key={value} value={value} lang={value}>
                    {name}
                </option>
            ))}
        </select>
    );
}
