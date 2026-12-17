export function offlineWorker(entries, revision) {
    return `const assets = new Map(${JSON.stringify(entries)});
const cacheName = 'playroom-offline-${revision}';
const prefix = 'playroom-offline-';
const networkDeadlineMs = 90000;

const games = new Map();
for (const [path, asset] of assets) {
    for (const id of asset.games) {
        if (!games.has(id)) games.set(id, []);
        games.get(id).push(path);
    }
}

async function download(cache, paths) {
    const added = [];
    try {
        for (const path of paths) {
            const asset = assets.get(path);
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), networkDeadlineMs);
            let reader;
            try {
                const response = await fetch(path, { credentials: 'omit', cache: 'reload', redirect: 'error', signal: controller.signal });
                if (!response.ok || response.type === 'opaque') throw new Error('Offline asset request failed: ' + path);
                const bytes = new Uint8Array(asset.bytes);
                let offset = 0;
                const streamed = response.clone();
                if (streamed.body) {
                    reader = streamed.body.getReader();
                    for (;;) {
                        const chunk = await reader.read();
                        if (chunk.done) break;
                        if (chunk.value.byteLength > asset.bytes - offset) throw new Error('Offline asset integrity failed: ' + path);
                        bytes.set(chunk.value, offset);
                        offset += chunk.value.byteLength;
                    }
                    try { reader.releaseLock(); } catch {}
                    reader = undefined;
                }
                if (offset !== asset.bytes) throw new Error('Offline asset integrity failed: ' + path);
                clearTimeout(timer);
                const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
                    byte.toString(16).padStart(2, '0')).join('');
                if (hash !== asset.digest) throw new Error('Offline asset integrity failed: ' + path);
                if (controller.signal.aborted) throw new Error('Offline asset request failed: ' + path);
                await cache.put(path, response);
                added.push(path);
            } catch (error) {
                controller.abort();
                if (reader) {
                    try {
                        const cancelled = reader.cancel();
                        if (cancelled && cancelled.catch) cancelled.catch(() => {});
                    } catch {}
                    try { reader.releaseLock(); } catch {}
                }
                throw error;
            } finally {
                clearTimeout(timer);
            }
        }
    } catch (error) {
        for (const path of added) await cache.delete(path);
        throw error;
    }
}

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        try {
            await download(await caches.open(cacheName), [...assets.keys()].filter(path => !assets.get(path).games.length));
        } catch (error) {
            await caches.delete(cacheName);
            throw error;
        }
    })());
});

async function library({ action, id }) {
    const cache = await caches.open(cacheName);
    const present = new Set((await cache.keys()).map(request => new URL(request.url).pathname));
    const installed = game => games.get(game).every(path => present.has(path));
    if (action === 'install' && games.has(id)) {
        const missing = games.get(id).filter(path => !present.has(path));
        await download(cache, missing);
        for (const path of missing) present.add(path);
    } else if (action === 'remove' && games.has(id)) {
        for (const path of games.get(id)) {
            if (assets.get(path).games.some(other => other !== id && installed(other))) continue;
            await cache.delete(path);
            present.delete(path);
        }
    } else if (action !== 'status') throw new Error('Invalid offline action');
    return Object.fromEntries([...games].map(([game, files]) => [game, {
        installed: installed(game),
        bytes: files.reduce((sum, path) => sum + (present.has(path) ? 0 : assets.get(path).bytes), 0)
    }]));
}

let queue = Promise.resolve();
self.addEventListener('message', (event) => {
    const port = event.ports[0];
    if (!port || !event.source?.url.startsWith(self.location.origin + '/offline/')) return;
    queue = queue.then(async () => {
        let result = null;
        try {
            result = await library(event.data);
        } catch {
            result = null;
        }
        try {
            port.postMessage(result);
        } catch {}
    }).catch(() => {});
    event.waitUntil(queue);
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const name of await caches.keys()) {
            if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
        }
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.search) return;
    const path = url.pathname === '/offline/' ? '/offline/index.html' : url.pathname;
    if (!assets.has(path)) return;
    event.respondWith((async () => {
        const cache = await caches.open(cacheName);
        return (await cache.match(path)) ?? new Response('Offline asset unavailable; reconnect to reinstall.', { status: 503 });
    })());
});
`;
}
