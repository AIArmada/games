import { Component } from 'react';
import type { ReactNode } from 'react';
import type { Locale } from './contracts';
import { messages } from './localization';

interface Props {
    children: ReactNode;
    fallback: ReactNode;
}

export default class CartridgeBoundary extends Component<Props, { failed: boolean }> {
    state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    render() {
        return this.state.failed ? this.props.fallback : this.props.children;
    }
}

export function CartridgeFailure({ locale }: { locale: Locale }) {
    const copy = messages[locale];
    return (
        <div className="grid gap-3 rounded-2xl border border-[#e5ddcd] bg-white p-4">
            <p role="alert" className="font-bold">
                {copy.unavailable}
            </p>
            <p>{copy.reloadHint}</p>
            <button
                type="button"
                className="min-h-12 rounded-xl bg-[#196f62] px-4 py-3 font-bold text-white"
                onClick={() => window.location.reload()}
            >
                {copy.reload}
            </button>
        </div>
    );
}
