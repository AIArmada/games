export function offlineWorker(entries, revision) {
    return `const assets = new Map(${JSON.stringify(entries)});
const cacheName = 'playroom-offline-${revision}';
const prefix = 'playroom-offline-';

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(cacheName);
        try {
            for (const [path, digest] of assets) {
                const response = await fetch(path, { credentials: 'omit', cache: 'reload', redirect: 'error' });
                if (!response.ok || response.type === 'opaque') throw new Error('Offline asset request failed: ' + path);
                const bytes = await response.clone().arrayBuffer();
                const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
                    byte.toString(16).padStart(2, '0')).join('');
                if (hash !== digest) throw new Error('Offline asset integrity failed: ' + path);
                await cache.put(path, response);
            }
        } catch (error) {
            await caches.delete(cacheName);
            throw error;
        }
    })());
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
