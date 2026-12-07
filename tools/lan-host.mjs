import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lanOrigins, privateIpv4 } from './lan-network.mjs';
import { verifyRelease } from './release-preflight.mjs';

export function lanInterfaces(interfaces = networkInterfaces()) {
    const candidates = [];
    for (const [name, addresses] of Object.entries(interfaces)) {
        for (const address of addresses ?? []) {
            if (address.family !== 'IPv4' || address.internal || !privateIpv4(address.address)) continue;
            candidates.push({ name, address: address.address });
        }
    }
    return candidates.sort((a, b) => a.name.localeCompare(b.name) || a.address.localeCompare(b.address));
}

export function lanHost(app, socket, local = false, interfaces = networkInterfaces()) {
    const origins = lanOrigins(app, socket, local);
    const address = new URL(origins.app).hostname;
    if (!local) {
        const candidates = lanInterfaces(interfaces).filter((candidate) => candidate.address === address);
        assert.equal(candidates.length, 1, 'Select an address assigned to exactly one local private interface');
    }
    return origins;
}

export async function verifyLanHost(app, socket, local = false, integration = false) {
    const origins = lanHost(app, socket, local);
    const release = await verifyRelease(origins.app, local, integration, origins.socket);
    return {
        app: origins.app,
        socket: origins.socket,
        local,
        release,
    };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [command, app, socket, ...flags] = process.argv.slice(2);
    if (command === 'list' && !app) {
        console.log(JSON.stringify(lanInterfaces(), null, 2));
    } else {
        const local = flags[0] === '--local';
        const integration = local && flags[1] === '--integration-fixture';
        assert.ok(
            command === 'verify' && app && socket && flags.length === (integration ? 2 : local ? 1 : 0),
            'Usage: node tools/lan-host.mjs list | verify <app-origin> <socket-origin> [--local [--integration-fixture]]',
        );
        const report = await verifyLanHost(app, socket, local, integration);
        mkdirSync('browser-artifacts', { recursive: true });
        const output = integration ? 'lan-host-integration.json' : 'lan-host-preflight.json';
        writeFileSync(join('browser-artifacts', output), JSON.stringify(report, null, 2) + '\n');
        console.log('LAN host release and realtime endpoint preflight passed: ' + report.app);
    }
}
