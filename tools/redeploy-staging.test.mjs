import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const scriptPath = new URL('./redeploy-staging.sh', import.meta.url);
const webProgram = 'aiarmada-games-staging-web:*';
const reverbProgram = 'aiarmada-games-staging-reverb:*';
const siteUrl = 'https://staging.example.test';

const stubs = {
    git: [
        'echo "git $*" >> "$STUB_LOG"',
        'if [[ "$*" == "status --porcelain" ]]; then',
        '    if [[ "${GIT_STATUS_FAIL:-0}" == "1" ]]; then exit 128; fi',
        '    if [[ "${GIT_DIRTY:-0}" == "1" ]]; then printf " M fixture.txt\\n"; fi',
        'elif [[ "$*" == "status --short" ]]; then',
        '    printf " M fixture.txt\\n"',
        'elif [[ "$*" == "rev-parse --short HEAD" ]]; then',
        '    if [[ "${GIT_REV_PARSE_FAIL:-0}" == "1" ]]; then exit 128; fi',
        '    if [[ "${GIT_REV_PARSE_EMPTY:-0}" == "1" ]]; then exit 0; fi',
        '    printf "abc1234\\n"',
        'else',
        '    exit 9',
        'fi',
    ],
    npm: ['echo "npm $*" >> "$STUB_LOG"', 'if [[ "${NPM_FAIL:-0}" == "1" ]]; then exit 9; fi'],
    cargo: ['echo "cargo $*" >> "$STUB_LOG"', 'if [[ "${CARGO_FAIL:-0}" == "1" ]]; then exit 8; fi'],
    sudo: ['echo "sudo $*" >> "$STUB_LOG"', 'exit 1'],
    supervisorctl: [
        'echo "supervisorctl $*" >> "$STUB_LOG"',
        'action="$1"',
        'program="$2"',
        'tag=other',
        'case "$program" in',
        '    *web:*) tag=web ;;',
        '    *reverb:*) tag=reverb ;;',
        'esac',
        'count_file="$STUB_STATE/$action-$tag"',
        'count=0',
        'if [[ -f "$count_file" ]]; then count="$(cat "$count_file")"; fi',
        'count=$((count + 1))',
        'printf "%s" "$count" > "$count_file"',
        'if [[ "$(printenv "FAIL_${action^^}_${tag^^}_$count" || true)" == "1" ]]; then exit 3; fi',
    ],
    curl: [
        'echo "curl $*" >> "$STUB_LOG"',
        'url=""',
        'asset=0',
        'for arg in "$@"; do',
        '    url="$arg"',
        '    if [[ "$arg" == "%{http_code}" ]]; then asset=1; fi',
        'done',
        'if [[ "$asset" == "1" ]]; then',
        '    if [[ "${CURL_ASSET_TRANSPORT_FAIL:-0}" == "1" && "$url" == *app-abc.js ]]; then exit 28; fi',
        '    printf "%s" "${CURL_ASSET_CODE:-200}"',
        '    exit 0',
        'fi',
        'if [[ "$url" == */up ]]; then',
        '    if [[ "${HEALTH_FAIL:-0}" == "1" ]]; then exit "${HEALTH_EXIT:-22}"; fi',
        '    exit 0',
        'fi',
        'if [[ "${HOMEPAGE_FAIL:-0}" == "1" ]]; then exit 28; fi',
        'if [[ "${HOMEPAGE_MODE:-assets}" == "no-assets" ]]; then',
        '    printf "<html><body>no assets</body></html>"',
        'else',
        '    printf "<html><link href=\\"/build/assets/app-def.css\\">"',
        '    printf "<script src=\\"/build/assets/app-abc.js\\"></script></html>"',
        'fi',
    ],
    sleep: ['echo "sleep $*" >> "$STUB_LOG"'],
};

function runRedeploy({ env = {}, envFile = 'SERVER_PORT=8123\n' } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'redeploy-staging-'));
    try {
        const bin = join(root, 'bin');
        const repo = join(root, 'repo');
        const toolsDir = join(repo, 'tools');
        const state = join(root, 'state');
        mkdirSync(bin, { recursive: true });
        mkdirSync(toolsDir, { recursive: true });
        mkdirSync(state, { recursive: true });
        const scriptDestination = join(toolsDir, 'redeploy-staging.sh');
        copyFileSync(scriptPath, scriptDestination);
        assert.deepEqual(readFileSync(scriptDestination), readFileSync(scriptPath));
        for (const [name, lines] of Object.entries(stubs)) {
            writeFileSync(join(bin, name), ['#!/usr/bin/env bash', ...lines, ''].join('\n'), { mode: 0o755 });
        }
        if (envFile === 'directory') {
            mkdirSync(join(repo, '.env'));
        } else if (envFile === 'dangling-symlink') {
            symlinkSync('missing-target', join(repo, '.env'));
        } else if (envFile === 'symlink') {
            writeFileSync(join(repo, 'staging.env'), 'SERVER_PORT=8124\n');
            symlinkSync('staging.env', join(repo, '.env'));
        } else if (envFile !== null) {
            writeFileSync(join(repo, '.env'), envFile);
        }
        const stubLog = join(root, 'stub.log');
        writeFileSync(stubLog, '');
        const result = spawnSync('bash', [scriptDestination], {
            cwd: repo,
            encoding: 'utf8',
            timeout: 15_000,
            env: {
                ...process.env,
                PATH: bin + ':' + process.env.PATH,
                STUB_LOG: stubLog,
                STUB_STATE: state,
                SITE_URL: siteUrl,
                DRY_RUN: '0',
                ALLOW_DIRTY_REDEPLOY: '0',
                ...env,
            },
        });
        assert.ifError(result.error);
        return {
            status: result.status,
            stdout: result.stdout ?? '',
            stderr: result.stderr ?? '',
            log: readFileSync(stubLog, 'utf8').trim().split('\n').filter(Boolean),
        };
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

function supervisorLines(result) {
    return result.log.filter((line) => line.startsWith('supervisorctl '));
}

const stopWeb = `supervisorctl stop ${webProgram}`;
const stopReverb = `supervisorctl stop ${reverbProgram}`;
const startWeb = `supervisorctl start ${webProgram}`;
const startReverb = `supervisorctl start ${reverbProgram}`;

await test('success stops both before builds, starts both after builds and verifies assets', () => {
    const result = runRedeploy();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.equal(
        result.stdout,
        [
            '== stopping staging programs for maintenance ==',
            `+ sudo -n supervisorctl stop ${webProgram} || supervisorctl stop ${webProgram}`,
            `+ sudo -n supervisorctl stop ${reverbProgram} || supervisorctl stop ${reverbProgram}`,
            '== building frontend assets ==',
            '+ npm run build',
            '== building release binary ==',
            '+ cargo build --release --locked',
            '== starting staging programs ==',
            `+ sudo -n supervisorctl start ${webProgram} || supervisorctl start ${webProgram}`,
            `+ sudo -n supervisorctl start ${reverbProgram} || supervisorctl start ${reverbProgram}`,
            '== waiting for upstream on port 8123 ==',
            `== verifying ${siteUrl} assets ==`,
            '200 /build/assets/app-abc.js',
            '200 /build/assets/app-def.css',
            `staging redeployed from abc1234 and verified against ${siteUrl}`,
            '',
        ].join('\n'),
    );
    assert.deepEqual(result.log, [
        'git status --porcelain',
        `sudo -n supervisorctl stop ${webProgram}`,
        stopWeb,
        `sudo -n supervisorctl stop ${reverbProgram}`,
        stopReverb,
        'npm run build',
        'cargo build --release --locked',
        `sudo -n supervisorctl start ${webProgram}`,
        startWeb,
        `sudo -n supervisorctl start ${reverbProgram}`,
        startReverb,
        'curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:8123/up',
        'curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:8123/up',
        `curl --fail --silent --connect-timeout 5 --max-time 15 ${siteUrl}/`,
        `curl -s --connect-timeout 5 --max-time 15 -o /dev/null -w %{http_code} ${siteUrl}/build/assets/app-abc.js`,
        `curl -s --connect-timeout 5 --max-time 15 -o /dev/null -w %{http_code} ${siteUrl}/build/assets/app-def.css`,
        'git rev-parse --short HEAD',
    ]);
});

await test('missing .env or SERVER_PORT defaults upstream health to port 8000', () => {
    for (const envFile of [null, 'APP_ENV=staging\n']) {
        const result = runRedeploy({ envFile });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, '');
        assert.ok(result.stdout.includes('== waiting for upstream on port 8000 =='));
        assert.ok(
            result.log.includes('curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:8000/up'),
        );
    }
});

await test('invalid or unreadable SERVER_PORT fails before any stubbed action', () => {
    for (const envFile of ['SERVER_PORT=abc\n', 'SERVER_PORT=0\n', 'SERVER_PORT=65536\n', 'directory']) {
        const result = runRedeploy({ envFile });
        assert.equal(result.status, 2, result.stderr);
        assert.ok(result.stderr.includes('SERVER_PORT'), result.stderr);
        assert.deepEqual(result.log, []);
    }
});

await test('dangling .env symlink fails closed and symlink to a regular file resolves its port', () => {
    const dangling = runRedeploy({ envFile: 'dangling-symlink' });
    assert.equal(dangling.status, 2, dangling.stderr);
    assert.ok(dangling.stderr.includes('SERVER_PORT'));
    assert.equal(dangling.stderr.includes('missing-target'), false);
    assert.deepEqual(dangling.log, []);

    const linked = runRedeploy({ envFile: 'symlink' });
    assert.equal(linked.status, 0, linked.stderr);
    assert.equal(linked.stderr, '');
    assert.ok(linked.log.includes('curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:8124/up'));
});

await test('dirty tree refuses before actions unless the explicit override is set', () => {
    const refused = runRedeploy({ env: { GIT_DIRTY: '1' } });
    assert.equal(refused.status, 2);
    assert.ok(refused.stderr.includes('refusing to redeploy a dirty working tree'));
    assert.deepEqual(refused.log, ['git status --porcelain', 'git status --short']);

    const allowed = runRedeploy({ env: { GIT_DIRTY: '1', ALLOW_DIRTY_REDEPLOY: '1' } });
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.ok(allowed.stderr.includes('warning: redeploying with uncommitted changes'));
    assert.ok(allowed.log.includes('npm run build'));
});

await test('unreadable working tree fails closed even with the dirty override', () => {
    for (const env of [{ GIT_STATUS_FAIL: '1' }, { GIT_STATUS_FAIL: '1', ALLOW_DIRTY_REDEPLOY: '1' }]) {
        const result = runRedeploy({ env });
        assert.equal(result.status, 2, result.stderr);
        assert.ok(result.stderr.includes('failed to read working-tree state'));
        assert.equal(result.stderr.includes('warning: redeploying with uncommitted changes'), false);
        assert.deepEqual(result.log, ['git status --porcelain']);
        assert.equal(result.stdout.includes('staging redeployed'), false);
    }
});

await test('dry-run prints the stop/build/start/verify plan without stubbed subprocesses', () => {
    const result = runRedeploy({ env: { DRY_RUN: '1', GIT_DIRTY: '1' } });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.log, []);
    assert.deepEqual(
        result.stdout.split('\n').filter((line) => line.startsWith('+ ')),
        [
            '+ git status --porcelain (refuse a dirty tree unless ALLOW_DIRTY_REDEPLOY=1)',
            `+ sudo -n supervisorctl stop ${webProgram} || supervisorctl stop ${webProgram}`,
            `+ sudo -n supervisorctl stop ${reverbProgram} || supervisorctl stop ${reverbProgram}`,
            '+ npm run build',
            '+ cargo build --release --locked',
            `+ sudo -n supervisorctl start ${webProgram} || supervisorctl start ${webProgram}`,
            `+ sudo -n supervisorctl start ${reverbProgram} || supervisorctl start ${reverbProgram}`,
            '+ curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:8123/up (bounded retries; sleep 1 between attempts)',
            '+ curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:8123/up',
            `+ curl --fail --silent --connect-timeout 5 --max-time 15 ${siteUrl}/`,
            `+ curl -s --connect-timeout 5 --max-time 15 -o /dev/null -w '%{http_code}' ${siteUrl}/build/<each asset referenced by the homepage>`,
            '+ git rev-parse --short HEAD',
        ],
    );
    assert.ok(
        result.stdout.includes('dry run complete; nothing was built, stopped, started or verified over the network'),
    );
});

await test('failed initial stop of either program prevents builds and reports possible partial maintenance', () => {
    for (const env of [{ FAIL_STOP_WEB_1: '1' }, { FAIL_STOP_REVERB_1: '1' }]) {
        const result = runRedeploy({ env });
        assert.equal(result.status, 1);
        assert.ok(result.stderr.includes('refusing to build after a failed stop; possible partial maintenance'));
        assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb]);
        assert.equal(
            result.log.some((line) => line.startsWith('npm ') || line.startsWith('cargo ')),
            false,
        );
        assert.equal(result.stdout.includes('staging redeployed'), false);
    }
});

await test('build failure leaves both stopped, starts nothing and preserves the build exit', () => {
    for (const scenario of [
        { env: { NPM_FAIL: '1' }, status: 9, build: 'npm run build' },
        { env: { CARGO_FAIL: '1' }, status: 8, build: 'cargo build --release --locked' },
    ]) {
        const result = runRedeploy({ env: scenario.env });
        assert.equal(result.status, scenario.status, result.stderr);
        assert.ok(result.log.includes(scenario.build));
        assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb]);
        assert.ok(result.stderr.includes('both staging programs remain stopped'));
        assert.ok(result.stderr.includes('previous known-good commit'));
        assert.ok(result.stderr.includes('no automatic rollback was performed'));
        assert.equal(result.stdout.includes('staging redeployed'), false);
    }
});

await test('failed start attempts both starts then stops both again independently', () => {
    const result = runRedeploy({ env: { FAIL_START_WEB_1: '1' } });
    assert.equal(result.status, 1);
    assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb, startWeb, startReverb, stopWeb, stopReverb]);
    assert.ok(result.stderr.includes('failed to start aiarmada-games-staging-web'));
    assert.ok(result.stderr.includes('stopping both staging programs again (best effort)'));
    assert.ok(result.stderr.includes('previous known-good commit'));
    assert.equal(result.stdout.includes('staging redeployed'), false);
});

await test('failed upstream health exhausts bounded retries then stops both again', () => {
    const result = runRedeploy({ env: { HEALTH_FAIL: '1' } });
    assert.equal(result.status, 22, result.stderr);
    assert.equal(
        result.log.filter(
            (line) => line === 'curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:8123/up',
        ).length,
        31,
    );
    assert.equal(
        result.log.some((line) => line === `curl --fail --silent --connect-timeout 5 --max-time 15 ${siteUrl}/`),
        false,
    );
    assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb, startWeb, startReverb, stopWeb, stopReverb]);
    assert.ok(result.stderr.includes('previous known-good commit'));
    assert.equal(result.stdout.includes('staging redeployed'), false);
});

await test('health curl exit 28 uses timeouts, exhausts retries and stops both again', () => {
    const result = runRedeploy({ env: { HEALTH_FAIL: '1', HEALTH_EXIT: '28' } });
    assert.equal(result.status, 28, result.stderr);
    assert.equal(
        result.log.filter(
            (line) => line === 'curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:8123/up',
        ).length,
        31,
    );
    assert.equal(
        result.log.some((line) => line === `curl --fail --silent --connect-timeout 5 --max-time 15 ${siteUrl}/`),
        false,
    );
    assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb, startWeb, startReverb, stopWeb, stopReverb]);
    assert.ok(result.stderr.includes('stopping both staging programs again (best effort)'));
    assert.ok(result.stderr.includes('previous known-good commit'));
    assert.equal(result.stdout.includes('staging redeployed'), false);
});

await test('homepage curl exit 28 uses timeouts and stops both again without asset checks', () => {
    const result = runRedeploy({ env: { HOMEPAGE_FAIL: '1' } });
    assert.equal(result.status, 28, result.stderr);
    assert.ok(result.log.includes(`curl --fail --silent --connect-timeout 5 --max-time 15 ${siteUrl}/`));
    assert.equal(
        result.log.some((line) => line.includes(`${siteUrl}/build/assets/`)),
        false,
    );
    assert.equal(result.stdout.includes('/build/assets/'), false);
    assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb, startWeb, startReverb, stopWeb, stopReverb]);
    assert.ok(result.stderr.includes('stopping both staging programs again (best effort)'));
    assert.ok(result.stderr.includes('previous known-good commit'));
    assert.equal(result.stdout.includes('staging redeployed'), false);
});

await test('failed homepage asset status checks every asset then stops both again', () => {
    const result = runRedeploy({ env: { CURL_ASSET_CODE: '500' } });
    assert.equal(result.status, 1);
    assert.ok(result.stdout.includes('500 /build/assets/app-abc.js'));
    assert.ok(result.stdout.includes('500 /build/assets/app-def.css'));
    assert.ok(result.stderr.includes('asset verification failed'));
    assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb, startWeb, startReverb, stopWeb, stopReverb]);
    assert.equal(result.stdout.includes('staging redeployed'), false);
});

await test('asset curl exit 28 fails overall but remaining assets are still inspected', () => {
    const result = runRedeploy({ env: { CURL_ASSET_TRANSPORT_FAIL: '1' } });
    assert.equal(result.status, 1);
    assert.deepEqual(
        result.log.filter((line) => line.includes('/build/assets/')),
        [
            `curl -s --connect-timeout 5 --max-time 15 -o /dev/null -w %{http_code} ${siteUrl}/build/assets/app-abc.js`,
            `curl -s --connect-timeout 5 --max-time 15 -o /dev/null -w %{http_code} ${siteUrl}/build/assets/app-def.css`,
        ],
    );
    assert.ok(result.stdout.includes('200 /build/assets/app-def.css'));
    assert.equal(result.stdout.includes('app-abc'), false);
    assert.ok(result.stderr.includes('curl transport failed for /build/assets/app-abc.js (exit 28)'));
    assert.ok(result.stderr.includes('asset verification failed'));
    assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb, startWeb, startReverb, stopWeb, stopReverb]);
    assert.equal(result.stdout.includes('staging redeployed'), false);
});

await test('failed deployed-revision read after verification stops both again and preserves nonzero exit', () => {
    for (const scenario of [
        { env: { GIT_REV_PARSE_FAIL: '1' }, status: 128 },
        { env: { GIT_REV_PARSE_EMPTY: '1' }, status: 1 },
    ]) {
        const result = runRedeploy({ env: scenario.env });
        assert.equal(result.status, scenario.status, result.stderr);
        assert.ok(result.stderr.includes('failed to read deployed revision'));
        assert.ok(result.stdout.includes('200 /build/assets/app-abc.js'));
        assert.ok(result.stdout.includes('200 /build/assets/app-def.css'));
        assert.ok(result.log.includes('git rev-parse --short HEAD'));
        assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb, startWeb, startReverb, stopWeb, stopReverb]);
        assert.equal(result.stdout.includes('staging redeployed'), false);
    }
});

await test('homepage without build assets reports the diagnostic and stops both again', () => {
    const result = runRedeploy({ env: { HOMEPAGE_MODE: 'no-assets' } });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`no /build assets referenced by ${siteUrl}/`));
    assert.equal(
        result.log.some((line) => line.includes(`${siteUrl}/build/assets/`)),
        false,
    );
    assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb, startWeb, startReverb, stopWeb, stopReverb]);
});

await test('failed cleanup stop of either program attempts the other stop and reports unknown state', () => {
    for (const scenario of [
        { env: { FAIL_START_WEB_1: '1', FAIL_STOP_WEB_2: '1' }, program: webProgram },
        { env: { FAIL_START_WEB_1: '1', FAIL_STOP_REVERB_2: '1' }, program: reverbProgram },
    ]) {
        const result = runRedeploy({ env: scenario.env });
        assert.equal(result.status, 1);
        assert.deepEqual(supervisorLines(result), [stopWeb, stopReverb, startWeb, startReverb, stopWeb, stopReverb]);
        assert.ok(result.stderr.includes(`failed to stop ${scenario.program}`));
        assert.ok(result.stderr.includes('staging state is unknown'));
        assert.equal(result.stdout.includes('staging redeployed'), false);
    }
});
