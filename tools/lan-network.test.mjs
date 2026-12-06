import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanOrigins, permittedLanRequest } from './lan-network.mjs';

await test('LAN qualification admits only explicit same-host private endpoints and secure transport', () => {
    const endpoints = lanOrigins('https://192.168.1.2:8443', 'wss://192.168.1.2:9443');
    assert.deepEqual(endpoints, { app: 'https://192.168.1.2:8443', socket: 'wss://192.168.1.2:9443' });
    assert.ok(permittedLanRequest(endpoints.app + '/party?code=PLAY', endpoints));
    assert.ok(permittedLanRequest(endpoints.socket + '/app/public-key', endpoints, true));
    for (const url of [
        'https://192.168.1.3:8443',
        'http://192.168.1.2:8443',
        'https://192.168.1.2:9443',
        'https://example.com',
        'https://user@192.168.1.2:8443',
    ]) {
        assert.equal(permittedLanRequest(url, endpoints), false);
    }
    assert.equal(permittedLanRequest('wss://192.168.1.2:8443/app/key', endpoints, true), false);
    for (const [app, socket] of [
        ['http://192.168.1.2', 'ws://192.168.1.2'],
        ['https://192.168.1.2', 'wss://192.168.1.3'],
        ['https://8.8.8.8', 'wss://8.8.8.8'],
        ['https://127.0.0.1', 'wss://127.0.0.1'],
        ['https://192.168.1.2/path', 'wss://192.168.1.2'],
        ['https://user@192.168.1.2', 'wss://192.168.1.2'],
    ]) {
        assert.throws(() => lanOrigins(app, socket));
    }
    assert.doesNotThrow(() => lanOrigins('http://127.0.0.1:8000', 'ws://127.0.0.1:8080', true));
    assert.throws(() => lanOrigins('http://192.168.1.2', 'ws://192.168.1.2', true));
});
