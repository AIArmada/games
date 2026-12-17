import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { offlineWorker } from './offline-worker.mjs';
import { createPackage, createReleaseEvidence, verifyPackage } from './release-package.mjs';

function digest(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

await test('release package has only verified runtime files and rejects tampering', async () => {
    const root = mkdtempSync(join(tmpdir(), 'release-package-'));
    const stage = join(root, 'release-artifacts/stage');
    const write = (path, content) => {
        const file = join(root, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
    };
    try {
        write('games', 'native executable fixture');
        write('.env', 'secret');
        write('public/hot', 'development');
        write('public/favicon.svg', 'icon');
        write('resources/views/app.html', 'root view');
        write('public/build/assets/rules.wasm', 'wasm fixture');
        write('public/build/assets/extra.js', 'not in manifest');
        write('public/build/manifest.json', JSON.stringify({ rules: { file: 'assets/rules.wasm' } }));
        const entries = ['index.html', 'notices.txt', 'icon.svg', 'manifest.webmanifest'].map((path) => {
            write('public/offline/' + path, path);
            return ['/offline/' + path, { digest: digest(path), bytes: Buffer.byteLength(path), games: [] }];
        });
        write('public/offline/sw.js', offlineWorker(entries, digest(offlineWorker(entries, 'revision'))));
        // Minimal fixture repository: committed lock bytes are the independent
        // expectation. Identity is supplied per command; no global config is used.
        const cargoLockBytes = Buffer.from('# fixture Cargo.lock\nversion = 4\n', 'utf8');
        const npmLockBytes = Buffer.from('{"lockfileVersion": 3, "fixture": true}\n', 'utf8');
        write('Cargo.lock', cargoLockBytes);
        write('package-lock.json', npmLockBytes);
        const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
        git('init', '-q');
        git('add', 'Cargo.lock', 'package-lock.json');
        execFileSync(
            'git',
            [
                '-c',
                'user.name=Release Fixture',
                '-c',
                'user.email=fixture@example.invalid',
                'commit',
                '-q',
                '-m',
                'fixture locks',
            ],
            { cwd: root, encoding: 'utf8' },
        );
        const fixtureRevision = git('rev-parse', 'HEAD');
        const expected = {
            revision: fixtureRevision,
            cargoLock: digest(execFileSync('git', ['show', 'HEAD:Cargo.lock'], { cwd: root })),
            npmLock: digest(execFileSync('git', ['show', 'HEAD:package-lock.json'], { cwd: root })),
            compiler: execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).trim(),
            node: process.version,
        };
        assert.equal(expected.cargoLock, digest(cargoLockBytes));
        assert.equal(expected.npmLock, digest(npmLockBytes));
        const metadata = { ...expected, platform: process.platform, arch: process.arch };
        createPackage(root, join(root, 'games'), stage, metadata);
        const verified = verifyPackage(stage, expected);
        assert.equal(verified.revision, expected.revision);
        assert.ok(verified.files.every(({ path }) => !/\.env|hot|extra\.js/.test(path)));
        assert.throws(() => createPackage(root, join(root, 'games'), stage, metadata), /must be new/);
        assert.throws(() => verifyPackage(stage, 'd'.repeat(40)), /Invalid expected release provenance/);
        assert.throws(() => verifyPackage(stage), /Invalid expected release provenance/);
        assert.throws(
            () => verifyPackage(stage, { ...expected, revision: 'A'.repeat(40) }),
            /Invalid expected release revision/,
        );
        assert.throws(
            () => verifyPackage(stage, { ...expected, revision: 'a'.repeat(39) }),
            /Invalid expected release revision/,
        );
        assert.throws(
            () => verifyPackage(stage, { ...expected, revision: 'not-a-revision' }),
            /Invalid expected release revision/,
        );
        assert.throws(
            () => verifyPackage(stage, { ...expected, revision: 'd'.repeat(40) }),
            /Release revision mismatch/,
        );
        assert.throws(
            () => verifyPackage(stage, { ...expected, cargoLock: 'e'.repeat(64) }),
            /Release Cargo\.lock mismatch/,
        );
        assert.throws(
            () => verifyPackage(stage, { ...expected, cargoLock: 'E'.repeat(64) }),
            /Invalid expected Cargo\.lock hash/,
        );
        assert.throws(
            () => verifyPackage(stage, { ...expected, npmLock: 'f'.repeat(64) }),
            /Release package-lock\.json mismatch/,
        );
        assert.throws(
            () => verifyPackage(stage, { ...expected, compiler: 'fixture compiler' }),
            /Release compiler mismatch/,
        );
        assert.throws(() => verifyPackage(stage, { ...expected, compiler: '' }), /Invalid expected compiler/);
        assert.throws(() => verifyPackage(stage, { ...expected, node: 'v0.0.0' }), /Release Node version mismatch/);
        assert.throws(() => verifyPackage(stage, { ...expected, node: '24.0.0' }), /Invalid expected Node version/);
        assert.throws(() => verifyPackage(stage, { ...expected, node: undefined }), /Invalid expected Node version/);
        const script = fileURLToPath(new URL('./release-package.mjs', import.meta.url));
        const runCli = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
        const cliVerified = runCli('verify', stage, fixtureRevision);
        assert.equal(cliVerified.status, 0, cliVerified.stderr);
        assert.match(cliVerified.stdout, new RegExp('Verified release ' + fixtureRevision + ':'));
        const cliMissing = runCli('verify', stage);
        assert.notEqual(cliMissing.status, 0);
        assert.match(cliMissing.stderr, /Usage: release:package/);
        const cliExtra = runCli('verify', stage, fixtureRevision, 'extra');
        assert.notEqual(cliExtra.status, 0);
        assert.match(cliExtra.stderr, /Usage: release:package/);
        const cliWrongRevision = runCli('verify', stage, 'd'.repeat(40));
        assert.notEqual(cliWrongRevision.status, 0);
        assert.match(cliWrongRevision.stderr, /Trusted checkout revision mismatch/);
        const cliInvalidRevision = runCli('verify', stage, 'not-a-revision');
        assert.notEqual(cliInvalidRevision.status, 0);
        assert.match(cliInvalidRevision.stderr, /Invalid expected release revision/);
        writeFileSync(join(root, 'Cargo.lock'), 'changed fixture lock\n');
        const cliChangedLock = runCli('verify', stage, fixtureRevision);
        assert.notEqual(cliChangedLock.status, 0);
        assert.match(cliChangedLock.stderr, /Working Cargo\.lock differs/);
        writeFileSync(join(root, 'Cargo.lock'), cargoLockBytes);
        const manifestPath = join(stage, 'release.json');
        const manifestText = readFileSync(manifestPath, 'utf8');
        writeFileSync(manifestPath, manifestText.replace(fixtureRevision, 'd'.repeat(40)));
        assert.throws(() => verifyPackage(stage, expected), /Release revision mismatch/);
        writeFileSync(manifestPath, manifestText);
        assert.equal(verifyPackage(stage, expected).revision, expected.revision);
        const asset = join(stage, 'public/build/assets/rules.wasm');
        const bytes = readFileSync(asset);
        writeFileSync(asset, 'tampered');
        assert.throws(() => verifyPackage(stage, expected), /integrity mismatch/);
        writeFileSync(asset, bytes);
        writeFileSync(join(stage, '.env'), 'secret');
        assert.throws(() => verifyPackage(stage, expected), /Unexpected or missing/);
        rmSync(join(stage, '.env'));
        rmSync(asset);
        symlinkSync(join(root, 'public/build/assets/rules.wasm'), asset);
        assert.throws(() => verifyPackage(stage, expected), /Symlink/);
        rmSync(asset);
        writeFileSync(asset, bytes);
        // Evidence helper exercised against fixture archive bytes only. This is not
        // a real tarball: CI tar creation, extraction and extracted verification
        // remain the authoritative archive evidence.
        const archiveBytes = Buffer.from('fixture archive bytes\n', 'utf8');
        const archivePath = join(root, 'release-artifacts/games-linux-x64.tar.gz');
        const checksumPath = archivePath + '.sha256';
        const outputPath = join(root, 'release-artifacts/games-linux-x64.preflight.json');
        writeFileSync(archivePath, archiveBytes);
        const publishChecksum = () => writeFileSync(checksumPath, digest(archiveBytes) + '  games-linux-x64.tar.gz\n');
        publishChecksum();
        const stagedAsset = readFileSync(asset);
        const goodAsset = {
            file: 'assets/rules.wasm',
            bytes: stagedAsset.length,
            sha256: digest(stagedAsset),
            cacheControl: 'public, max-age=31536000, immutable',
        };
        const goodReport = {
            origin: 'http://127.0.0.1:8000',
            local: true,
            integration: false,
            withoutRooms: false,
            routes: [
                { path: '/up', status: 200 },
                { path: '/', status: 200 },
                { path: '/login', status: 200 },
            ],
            inertia: [
                { path: '/', component: 'Games/Index', status: 200 },
                { path: '/', status: 409, staleVersion: true },
            ],
            assets: [goodAsset],
        };
        const writeReport = (name, report) => {
            const path = join(root, 'release-artifacts', name);
            writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
            return path;
        };
        const preflightPath = writeReport('release-preflight.json', goodReport);
        const rejectEvidence = async (promise, pattern) => {
            await assert.rejects(promise, pattern);
            assert.ok(!existsSync(outputPath), 'Rejected evidence must not be written');
        };
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, preflightPath, { ...expected, revision: 'd'.repeat(40) }),
            /Release revision mismatch/,
        );
        const nonlocalReport = writeReport('nonlocal.json', { ...goodReport, local: false });
        const remoteReport = writeReport('remote.json', { ...goodReport, origin: 'https://games.example' });
        const fixtureReport = writeReport('fixture.json', { ...goodReport, integration: true });
        const withoutRoomsReport = writeReport('without-rooms.json', { ...goodReport, withoutRooms: true });
        const missingAssetReport = writeReport('missing-asset.json', { ...goodReport, assets: [] });
        const duplicateReport = writeReport('duplicate-asset.json', { ...goodReport, assets: [goodAsset, goodAsset] });
        const extraAsset = { file: 'assets/extra.js', bytes: 1, sha256: 'a'.repeat(64) };
        const extraAssetReport = writeReport('extra-asset.json', { ...goodReport, assets: [goodAsset, extraAsset] });
        const wrongHashReport = writeReport('wrong-hash.json', {
            ...goodReport,
            assets: [{ ...goodAsset, sha256: 'e'.repeat(64) }],
        });
        const wrongBytesReport = writeReport('wrong-bytes.json', {
            ...goodReport,
            assets: [{ ...goodAsset, bytes: goodAsset.bytes + 1 }],
        });
        await rejectEvidence(createReleaseEvidence(stage, archivePath, nonlocalReport, expected), /local preflight/);
        await rejectEvidence(createReleaseEvidence(stage, archivePath, remoteReport, expected), /loopback/);
        await rejectEvidence(createReleaseEvidence(stage, archivePath, fixtureReport, expected), /non-fixture/);
        await rejectEvidence(createReleaseEvidence(stage, archivePath, withoutRoomsReport, expected), /with rooms/);
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, missingAssetReport, expected),
            /nonempty assets/,
        );
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, duplicateReport, expected),
            /Duplicate preflight asset/,
        );
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, extraAssetReport, expected),
            /do not match release assets/,
        );
        await rejectEvidence(createReleaseEvidence(stage, archivePath, wrongHashReport, expected), /hash mismatch/);
        await rejectEvidence(createReleaseEvidence(stage, archivePath, wrongBytesReport, expected), /size mismatch/);
        const normalEntry = { path: '/', component: 'Games/Index', status: 200 };
        const noComponentReport = writeReport('no-component.json', {
            ...goodReport,
            inertia: [{ path: '/', status: 200 }],
        });
        const staleOnNormalReport = writeReport('stale-on-normal.json', {
            ...goodReport,
            inertia: [{ ...normalEntry, staleVersion: true }],
        });
        const missingStaleReport = writeReport('missing-stale.json', {
            ...goodReport,
            inertia: [normalEntry, { path: '/', status: 409 }],
        });
        const falseStaleReport = writeReport('false-stale.json', {
            ...goodReport,
            inertia: [normalEntry, { path: '/', status: 409, staleVersion: false }],
        });
        const wrongPathStaleReport = writeReport('wrong-path-stale.json', {
            ...goodReport,
            inertia: [normalEntry, { path: '/login', status: 409, staleVersion: true }],
        });
        const wrongStatusStaleReport = writeReport('wrong-status-stale.json', {
            ...goodReport,
            inertia: [normalEntry, { path: '/', status: 201, staleVersion: true }],
        });
        const componentStaleReport = writeReport('component-stale.json', {
            ...goodReport,
            inertia: [normalEntry, { ...normalEntry, status: 409, staleVersion: true }],
        });
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, noComponentReport, expected),
            /Malformed preflight inertia entry/,
        );
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, staleOnNormalReport, expected),
            /Malformed preflight inertia entry/,
        );
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, missingStaleReport, expected),
            /Malformed preflight inertia entry/,
        );
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, falseStaleReport, expected),
            /Malformed preflight inertia entry/,
        );
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, wrongPathStaleReport, expected),
            /Malformed preflight inertia entry/,
        );
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, wrongStatusStaleReport, expected),
            /Malformed preflight inertia entry/,
        );
        await rejectEvidence(
            createReleaseEvidence(stage, archivePath, componentStaleReport, expected),
            /Malformed preflight inertia entry/,
        );
        writeFileSync(checksumPath, 'f'.repeat(64) + '  games-linux-x64.tar.gz\n');
        await rejectEvidence(createReleaseEvidence(stage, archivePath, preflightPath, expected), /checksum mismatch/);
        publishChecksum();
        writeFileSync(archivePath, 'corrupted fixture archive\n');
        await rejectEvidence(createReleaseEvidence(stage, archivePath, preflightPath, expected), /checksum mismatch/);
        writeFileSync(archivePath, archiveBytes);
        const evidence = await createReleaseEvidence(stage, archivePath, preflightPath, expected);
        assert.equal(evidence.revision, fixtureRevision);
        assert.equal(evidence.archive, 'games-linux-x64.tar.gz');
        assert.equal(evidence.archiveSha256, digest(archiveBytes));
        assert.deepEqual(evidence.preflight, goodReport);
        assert.deepEqual(JSON.parse(readFileSync(outputPath, 'utf8')), evidence);
        assert.equal(verifyPackage(stage, expected).revision, fixtureRevision);
        await assert.rejects(createReleaseEvidence(stage, archivePath, preflightPath, expected), /EEXIST/);
        rmSync(outputPath);
        const cliEvidence = runCli('evidence', stage, archivePath, preflightPath, fixtureRevision);
        assert.equal(cliEvidence.status, 0, cliEvidence.stderr);
        assert.deepEqual(JSON.parse(readFileSync(outputPath, 'utf8')), evidence);
        const cliEvidenceMissing = runCli('evidence', stage, archivePath, preflightPath);
        assert.notEqual(cliEvidenceMissing.status, 0);
        assert.match(cliEvidenceMissing.stderr, /Usage: release:package/);
        rmSync(outputPath);
        const cliEvidenceWrongRevision = runCli('evidence', stage, archivePath, preflightPath, 'd'.repeat(40));
        assert.notEqual(cliEvidenceWrongRevision.status, 0);
        assert.ok(!existsSync(outputPath));
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
