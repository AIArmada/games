import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export type GameMenuIcon = 'settings' | 'pause' | 'resume' | 'restart' | 'plus' | 'info' | 'trophy';

export interface GameMenuItem {
    id: string;
    label: string;
    icon?: GameMenuIcon;
    disabled?: boolean;
    onSelect: () => void;
}

export type GameMenuDescriptor = Omit<GameMenuItem, 'onSelect'>;

export interface GameMenuContextValue {
    items: GameMenuDescriptor[];
    register(descriptors: GameMenuDescriptor[], handler: (id: string) => void): void;
    clear(): void;
    dispatch(id: string): void;
}

const GameMenuContext = createContext<GameMenuContextValue | null>(null);

export function GameMenuProvider({ children }: { children: ReactNode }) {
    const [items, setItems] = useState<GameMenuDescriptor[]>([]);
    const handlerRef = useRef<((id: string) => void) | null>(null);

    const register = useCallback((descriptors: GameMenuDescriptor[], handler: (id: string) => void) => {
        handlerRef.current = handler;
        setItems((previous) => {
            const unchanged =
                previous.length === descriptors.length &&
                previous.every((item, index) => {
                    const next = descriptors[index];
                    return (
                        item.id === next.id &&
                        item.label === next.label &&
                        item.icon === next.icon &&
                        item.disabled === next.disabled
                    );
                });
            if (unchanged) return previous;
            return descriptors.map(({ id, label, icon, disabled }) => ({ id, label, icon, disabled }));
        });
    }, []);

    const clear = useCallback(() => {
        handlerRef.current = null;
        setItems((previous) => (previous.length === 0 ? previous : []));
    }, []);

    const dispatch = useCallback((id: string) => {
        handlerRef.current?.(id);
    }, []);

    const value = useMemo(() => ({ items, register, clear, dispatch }), [items, register, clear, dispatch]);

    return <GameMenuContext.Provider value={value}>{children}</GameMenuContext.Provider>;
}

export function useGameMenu(): GameMenuContextValue | null {
    return useContext(GameMenuContext);
}

export function useGameMenuItems(items: GameMenuItem[]): void {
    const menu = useContext(GameMenuContext);
    const menuRef = useRef(menu);

    useEffect(() => {
        menuRef.current = menu;
        if (!menu) return;
        const descriptors = items.map(({ id, label, icon, disabled }) => ({ id, label, icon, disabled }));
        menu.register(descriptors, (id) => {
            items.find((item) => item.id === id && !item.disabled)?.onSelect();
        });
    });

    useEffect(
        () => () => {
            menuRef.current?.clear();
        },
        [],
    );
}
