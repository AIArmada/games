import type { ReactNode } from 'react';

export default function SplitScreen({ panes }: { panes: readonly [ReactNode, ReactNode] }) {
    return (
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2" data-testid="split-screen">
            {panes.map((pane, index) => (
                <div key={index} className="min-w-0" data-testid={'split-pane-' + index}>
                    {pane}
                </div>
            ))}
        </div>
    );
}
