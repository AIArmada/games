import type { Locale } from './contracts';
import { messages } from './localization';

export default function SkipToContent({ locale }: { locale: Locale }) {
    return (
        <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:inline-block focus:rounded-xl focus:bg-[#196f62] focus:px-4 focus:py-3 focus:font-bold focus:text-white"
            onClick={(event) => {
                const main = document.getElementById('main-content');
                if (!main) return;
                event.preventDefault();
                main.focus();
            }}
        >
            {messages[locale].skipToContent}
        </a>
    );
}
