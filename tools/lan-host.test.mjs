import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanHost, lanInterfaces } from './lan-host.mjs';

const interfaces = {
    lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
    wifi: [
        { family: 'IPv4', internal: false, address: '192.168.1.20' },
        { family: 'IPv6', internal: false, address: 'fe80::1234' },
        { family: 'IPv4', internal: false, address: '203.0.113.1' },
    ],
    ethernet: [
        { family: 'IPv4', internal: false, address: '10.0.0.2' },
        { family: 'IPv4', internal: false, address: '169.254.1.2' },
        { family: 'IPv4', internal: false, address: '172.32.0.1' },
        { family: 'IPv4', internal: false, address: '172.31.0.1' },
    ],
};

await test('enumerates only private non-loopback IPv4 host addresses', () => {
    assert.deepEqual(lanInterfaces(interfaces), [
        { name: 'ethernet', address: '10.0.0.2' },
        { name: 'ethernet', address: '172.31.0.1' },
        { name: 'wifi', address: '192.168.1.20' },
    ]);
});

await test('requires an explicitly selected local host and same-host trusted HTTPS/WSS origins', () => {
    assert.deepEqual(lanHost('https://192.168.1.20:8443', 'wss://192.168.1.20:9443', false, interfaces), {
        app: 'https://192.168.1.20:8443',
        socket: 'wss://192.168.1.20:9443',
    });
    for (const [app, socket] of [
        ['https://192.168.1.21', 'wss://192.168.1.21'],
        ['https://192.168.1.20', 'wss://10.0.0.2'],
        ['http://192.168.1.20', 'ws://192.168.1.20'],
        ['https://203.0.113.1', 'wss://203.0.113.1'],
    ]) {
        assert.throws(() => lanHost(app, socket, false, interfaces));
    }
    assert.throws(() =>
        lanHost('https://192.168.1.20', 'wss://192.168.1.20', false, {
            ...interfaces,
            duplicate: interfaces.wifi,
        }),
    );
    assert.deepEqual(lanHost('http://127.0.0.1:8000', 'ws://127.0.0.1:8080', true, interfaces), {
        app: 'http://127.0.0.1:8000',
        socket: 'ws://127.0.0.1:8080',
    });
});
