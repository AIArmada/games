import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@ui-sdk/react/dialog';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface Props {
    trigger: ReactNode;
    triggerLabel: string;
    triggerTestId: string;
    triggerClassName: string;
    title: string;
    closeLabel: string;
    children: ReactNode;
    onSelect?: (id: string) => void;
}

export default function AppSheet({
    trigger,
    triggerLabel,
    triggerTestId,
    triggerClassName,
    title,
    closeLabel,
    children,
    onSelect,
}: Props) {
    const selected = useRef<string | undefined>(undefined);
    const [blocked, setBlocked] = useState(false);
    const dialogOpen = useRef(false);

    return (
        <Dialog
            onOpenChange={(open, details) => {
                dialogOpen.current = open;
                if (open) setBlocked(true);
                selected.current = open ? undefined : details.returnValue || undefined;
            }}
            onOpenChangeComplete={(open) => {
                if (!open && !dialogOpen.current) setBlocked(false);
                if (!open && selected.current !== undefined) {
                    const value = selected.current;
                    selected.current = undefined;
                    onSelect?.(value);
                }
            }}
        >
            <DialogTrigger
                aria-label={triggerLabel}
                data-game-input-blocked={blocked ? '' : undefined}
                data-testid={triggerTestId}
                className={
                    'grid size-10 shrink-0 place-items-center rounded-full focus-visible:outline-2 ' + triggerClassName
                }
            >
                {trigger}
            </DialogTrigger>
            <DialogBackdrop className="fixed inset-0 z-50 bg-[#182b29]/50" />
            <DialogContent className="glass-surface glass-surface-thick fixed inset-x-0 top-auto bottom-0 z-50 mx-auto h-fit max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl px-6 pt-6 pb-8 text-[#182b29] shadow-2xl">
                <DialogTitle className="pr-12 text-2xl font-black tracking-tight">{title}</DialogTitle>
                <DialogClose
                    aria-label={closeLabel}
                    data-testid="app-sheet-close"
                    className="absolute top-4 right-4 grid size-10 place-items-center rounded-full border border-[#196f62]/25 bg-white/90 hover:bg-[#e4f1ed] focus-visible:outline-2"
                >
                    <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        className="size-5"
                    >
                        <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                </DialogClose>
                {children}
            </DialogContent>
        </Dialog>
    );
}
