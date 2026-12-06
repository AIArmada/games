import assert from 'node:assert/strict';

function privateIpv4(host) {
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
        assert.ok(!endpoint.username && !endpoint.password && endpoint.pathname === '/' && !endpoint.search && !endpoint.hash);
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
    await context.route('**/*', async (route) => {
        if (permittedLanRequest(route.request().url(), origins)) {
            await route.continue();
        } else {
            violations.push('HTTP request to ' + new URL(route.request().url()).origin);
            await route.abort('blockedbyclient');
        }
    });
    await context.routeWebSocket('**/*', async (socket) => {
        if (permittedLanRequest(socket.url(), origins, true)) {
            socket.connectToServer();
        } else {
            violations.push('WebSocket request to ' + new URL(socket.url()).origin);
            await socket.close({ code: 1008, reason: 'Outside approved LAN' });
        }
    });
}
