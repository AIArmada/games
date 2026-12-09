import { useId, useRef } from 'react';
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
    const dialog = useRef<HTMLDialogElement>(null);
    const id = useId();
    const copy = messages[locale];

    if (!menu || menu.items.length === 0) return null;

    return (
        <>
            <button
                type="button"
                aria-label={copy.gameMenu}
                aria-haspopup="dialog"
                aria-controls={id}
                data-testid="appbar-game-menu"
                onClick={() => dialog.current?.showModal()}
                className={'grid size-10 shrink-0 place-items-center rounded-full focus-visible:outline-2 ' + className}
            >
                <GameMenuItemIcon />
            </button>
            <dialog
                ref={dialog}
                id={id}
                aria-labelledby={id + '-title'}
                className="fixed inset-x-0 top-auto bottom-0 mx-auto max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-[#fff8ee] p-0 text-[#182b29] shadow-2xl backdrop:bg-[#182b29]/50"
                onClick={(event) => {
                    if (event.target === event.currentTarget) dialog.current?.close();
                }}
            >
                <div className="relative px-6 pt-6 pb-8">
                    <h2 id={id + '-title'} className="pr-12 text-2xl font-black tracking-tight">
                        {copy.gameMenu}
                    </h2>
                    <button
                        type="button"
                        autoFocus
                        aria-label={copy.appClose}
                        onClick={() => dialog.current?.close()}
                        className="absolute top-4 right-4 grid size-10 place-items-center rounded-full bg-[#196f62]/10 hover:bg-[#196f62]/20"
                    >
                        ×
                    </button>
                    <div className="mt-4 flex flex-col gap-1">
                        {menu.items.map((item) => (
                            <button
                                key={item.id}
                                type="button"
                                disabled={item.disabled}
                                onClick={() => {
                                    dialog.current?.close();
                                    menu.dispatch(item.id);
                                }}
                                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-bold hover:bg-[#196f62]/10 disabled:opacity-40"
                            >
                                <GameMenuItemIcon icon={item.icon} />
                                <span>{item.label}</span>
                            </button>
                        ))}
                    </div>
                </div>
            </dialog>
        </>
    );
}
