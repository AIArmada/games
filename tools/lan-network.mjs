import assert from 'node:assert/strict';

export function privateIpv4(host) {
    if (typeof host !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
    const octets = host.split('.').map(Number);
    return (
        octets.length === 4 &&
        octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
        (octets[0] === 10 ||
            (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
            (octets[0] === 192 && octets[1] === 168))
    );
}

export function lanOrigins(app, socket, loopback = false) {
    const url = new URL(app);
    const ws = new URL(socket);
    for (const endpoint of [url, ws]) {
        assert.ok(
            !endpoint.username && !endpoint.password && endpoint.pathname === '/' && !endpoint.search && !endpoint.hash,
        );
        if (loopback) {
            assert.equal(endpoint.hostname, '127.0.0.1', 'CI LAN guard requires loopback');
        } else {
            assert.ok(privateIpv4(endpoint.hostname), 'LAN qualification requires a private IPv4 address');
        }
    }
    assert.equal(ws.hostname, url.hostname, 'LAN application and Reverb must use the same host');
    assert.equal(url.protocol, loopback ? 'http:' : 'https:');
    assert.equal(ws.protocol, loopback ? 'ws:' : 'wss:');
    return { app: url.origin, socket: ws.origin };
}

export function permittedLanRequest(raw, origins, websocket = false) {
    const url = new URL(raw);
    return !url.username && !url.password && url.origin === (websocket ? origins.socket : origins.app);
}

export async function guardLanContext(context, origins, violations) {
    await context.route(
        (url) => !permittedLanRequest(url.href, origins),
        async (route) => {
            violations.push('HTTP request to ' + new URL(route.request().url()).origin);
            await route.abort('blockedbyclient');
        },
    );
    await context.exposeBinding('__reportLanSocketViolation', (_, origin) => {
        if (origin !== null) violations.push('WebSocket request to ' + origin);
    });
    await context.addInitScript((socketOrigin) => {
        const NativeWebSocket = window.WebSocket;
        window.WebSocket = new Proxy(NativeWebSocket, {
            construct(target, args, newTarget) {
                const url = new URL(args[0], document.baseURI);
                if (url.protocol === 'http:') url.protocol = 'ws:';
                if (url.protocol === 'https:') url.protocol = 'wss:';
                if (url.username || url.password || url.origin !== socketOrigin) {
                    void window.__reportLanSocketViolation(url.origin);
                    throw new DOMException('Outside approved LAN', 'SecurityError');
                }
                return Reflect.construct(target, args, newTarget);
            },
        });
    }, origins.socket);
    context.on('page', (page) => {
        page.on('websocket', (socket) => {
            if (!permittedLanRequest(socket.url(), origins, true)) {
                violations.push('Unexpected native WebSocket to ' + new URL(socket.url()).origin);
            }
        });
    });
}

export async function verifyLanGuard(browser, origins) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const violations = [];
    try {
        await guardLanContext(context, origins, violations);
        const page = await context.newPage();
        const result = await page.evaluate(async () => {
            const httpBlocked = await fetch('https://outside.invalid/probe').then(
                () => false,
                () => true,
            );
            let socketBlocked = false;
            try {
                new WebSocket('wss://outside.invalid/probe');
            } catch (error) {
                socketBlocked = error.name === 'SecurityError';
            }
            return { httpBlocked, socketBlocked };
        });
        assert.deepEqual(result, { httpBlocked: true, socketBlocked: true });
        await page.evaluate(() => window.__reportLanSocketViolation(null));
        assert.deepEqual(violations, [
            'HTTP request to https://outside.invalid',
            'WebSocket request to wss://outside.invalid',
        ]);
    } finally {
        await context.close();
    }
    console.log('Actual browser LAN guard blocked external HTTP and WebSocket requests');
}
