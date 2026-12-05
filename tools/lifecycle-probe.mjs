import assert from 'node:assert/strict';

export async function installLifecycleProbe(context) {
    await context.addInitScript(() => {
        const observed = new Map();
        let observations = 0;
        const documentId = String(Math.random());
        const NativeResizeObserver = window.ResizeObserver;

        window.ResizeObserver = class extends NativeResizeObserver {
            observe(target, options) {
                super.observe(target, options);
                if (!(target instanceof HTMLCanvasElement)) return;
                if (!observed.has(this)) observed.set(this, new Set());
                const targets = observed.get(this);
                if (!targets.has(target)) observations++;
                targets.add(target);
            }

            unobserve(target) {
                super.unobserve(target);
                const targets = observed.get(this);
                targets?.delete(target);
                if (targets?.size === 0) observed.delete(this);
            }

            disconnect() {
                super.disconnect();
                observed.delete(this);
            }
        };

        window.__cartridgeLifecycle = () => ({
            documentId,
            observations,
            detached: [...observed.values()].reduce(
                (count, targets) => count + [...targets].filter((target) => !target.isConnected).length,
                0,
            ),
            active: [...observed.values()].reduce((count, targets) => count + targets.size, 0),
        });
    });
}

export async function lifecycleSnapshot(page) {
    return page.evaluate(() => window.__cartridgeLifecycle());
}

export async function verifyLifecycleProbe(browser) {
    const context = await browser.newContext();
    try {
        await installLifecycleProbe(context);
        const page = await context.newPage();
        await page.goto('about:blank');
        const snapshots = await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            document.body.append(canvas);
            const observer = new ResizeObserver(() => {});
            observer.observe(canvas);
            const connected = window.__cartridgeLifecycle();
            canvas.remove();
            const leaked = window.__cartridgeLifecycle();
            observer.disconnect();
            const cleaned = window.__cartridgeLifecycle();
            return { connected, leaked, cleaned };
        });
        assert.equal(snapshots.connected.active, 1);
        assert.equal(snapshots.leaked.detached, 1);
        assert.equal(snapshots.cleaned.active, 0);
        assert.equal(snapshots.cleaned.detached, 0);
    } finally {
        await context.close();
    }
}
