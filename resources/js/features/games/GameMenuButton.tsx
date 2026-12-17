import { DialogClose } from '@ui-sdk/react/dialog';
import AppSheet from './AppSheet';
import type { Locale } from './contracts';
import { useGameMenu } from './gameMenu';
import type { GameMenuIcon } from './gameMenu';
import { messages } from './localization';

function gameMenuIconPaths(icon?: GameMenuIcon) {
    switch (icon) {
        case 'settings':
            return (
                <>
                    <circle cx="12" cy="12" r="3.2" />
                    <path d="M12 3v3.2M12 17.8V21M3 12h3.2M17.8 12H21M5.6 5.6l2.3 2.3M16.1 16.1l2.3 2.3M18.4 5.6l-2.3 2.3M7.9 16.1l-2.3 2.3" />
                </>
            );
        case 'pause':
            return <path d="M9 5v14M15 5v14" />;
        case 'resume':
            return <path d="M8 5l11 7-11 7z" />;
        case 'restart':
            return (
                <>
                    <path d="M4.5 8.5A8 8 0 1 1 4 13" />
                    <path d="M4 4v5h5" />
                </>
            );
        case 'plus':
            return <path d="M12 5v14M5 12h14" />;
        case 'info':
            return (
                <>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 11v5M12 7.8h.01" />
                </>
            );
        case 'trophy':
            return (
                <>
                    <path d="M8 4h8v5a4 4 0 0 1-8 0z" />
                    <path d="M8 5.5H5.5a2.5 2.5 0 0 0 2.6 3.4M16 5.5h2.5a2.5 2.5 0 0 1-2.6 3.4" />
                    <path d="M12 13v7M8.5 20h7" />
                </>
            );
        default:
            return (
                <>
                    <path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h10M18 17h2" />
                    <circle cx="16" cy="7" r="2" />
                    <circle cx="10" cy="12" r="2" />
                    <circle cx="16" cy="17" r="2" />
                </>
            );
    }
}

function GameMenuItemIcon({ icon }: { icon?: GameMenuIcon }) {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-5 shrink-0"
        >
            {gameMenuIconPaths(icon)}
        </svg>
    );
}

export default function GameMenuButton({ locale, className }: { locale: Locale; className: string }) {
    const menu = useGameMenu();
    const copy = messages[locale];

    if (!menu || menu.items.length === 0) return null;

    return (
        <AppSheet
            trigger={<GameMenuItemIcon />}
            triggerLabel={copy.gameMenu}
            triggerTestId="appbar-game-menu"
            triggerClassName={className}
            title={copy.gameMenu}
            closeLabel={copy.appClose}
            onSelect={(id) => menu.dispatch(id)}
        >
            <div className="mt-4 flex flex-col gap-1">
                {menu.items.map((item) => (
                    <DialogClose
                        key={item.id}
                        value={item.id}
                        disabled={item.disabled}
                        className="flex w-full items-center gap-3 rounded-xl border border-[#196f62]/15 bg-white/70 px-3 py-3 text-left font-bold text-[#0b4f47] hover:bg-[#e4f1ed] disabled:opacity-40 focus-visible:outline-2"
                    >
                        <GameMenuItemIcon icon={item.icon} />
                        <span>{item.label}</span>
                    </DialogClose>
                ))}
            </div>
        </AppSheet>
    );
}
