import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { inspectCartridge } from './cartridges.mjs';
import { hasBrowser } from './mode-contract.mjs';
import { buildWasm } from './wasm-dependencies.mjs';

export function changedCartridge(root, file) {
    const owned = relative(join(root, 'games'), file);
    const parts = owned.split(sep);
    if (isAbsolute(owned) || parts.length < 2 || parts.includes('..')) return null;
    if (parts.some((part) => part.startsWith('.wasm-') || part === 'rules.wasm')) return null;
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(parts[0]) ? parts[0] : null;
}

export function wasmDev() {
    return {
        name: 'cartridge-wasm-dev',
        apply: 'serve',
        configureServer(server) {
            const pending = new Map();
            function change(event, file) {
                if (!['add', 'change', 'unlink'].includes(event)) return;
                const id = changedCartridge(server.config.root, file);
                if (!id) return;
                clearTimeout(pending.get(id));
                pending.set(
                    id,
                    setTimeout(() => {
                        pending.delete(id);
                        if (!existsSync(join(server.config.root, 'games', id, 'game.json'))) return;
                        try {
                            const { directory, manifest } = inspectCartridge(join(server.config.root, 'games', id), id);
                            if (hasBrowser(manifest) && buildWasm(directory)) {
                                server.config.logger.info('WASM compiled: ' + id);
                                server.ws.send({ type: 'full-reload' });
                            }
                        } catch (error) {
                            server.config.logger.error(String(error));
                            server.ws.send({
                                type: 'error',
                                err: {
                                    message: String(error),
                                    stack: error instanceof Error ? (error.stack ?? '') : '',
                                },
                            });
                        }
                    }, 150),
                );
            }
            server.watcher.on('all', change);
            server.watcher.once('close', () => {
                for (const timer of pending.values()) clearTimeout(timer);
                pending.clear();
            });
        },
    };
}
