import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { validateModes } from './mode-contract.mjs';

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const revision = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const roomSuites = ['room-contract', 'network', 'playlists', 'browser-party', 'recovery'];
const fullSuites = [...roomSuites, 'browser-solo-local', 'offline'];

function sorted(values) {
    return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function browser(game) {
    return Object.keys(game.modes).some((mode) => mode !== 'party');
}

function validPath(path) {
    if (typeof path !== 'string' || !path.length) return false;
    for (const character of path) {
        const code = character.charCodeAt(0);
        if (code < 32 || code === 127 || character === '\\') return false;
    }
    return path.split('/').every((part) => part && part !== '.' && part !== '..');
}

function documentation(path) {
    return path === 'README.md' || /^(?:docs\/|games\/[^/]+\/).+\.md$/i.test(path);
}

function gameMap(games) {
    const result = new Map();
    for (const game of games) {
        if (!slug.test(game.id) || result.has(game.id)) throw new Error('Invalid or duplicate cartridge ID');
        result.set(game.id, game);
    }
    return result;
}

export function classifyImpact({ paths, before, after, fullReason = '' }) {
    const current = gameMap(after);
    const previous = gameMap(before);
    const all = sorted(current.keys());
    const selected = new Set();
    let accounts = false;
    let catalog = false;
    let catalogPage = false;
    let rooms = false;
    let reason = fullReason;

    if (!reason) {
        for (const path of paths) {
            if (!validPath(path)) {
                reason = 'unclassified-path';
                break;
            }
            if (documentation(path)) continue;
            const owned = /^games\/([^/]+)\/(.+)$/.exec(path);
            if (owned) {
                const [, id] = owned;
                if (!slug.test(id) || !current.has(id)) {
                    reason = 'removed-or-renamed-cartridge';
                    break;
                }
                const old = previous.get(id);
                if (old && JSON.stringify(old.modes) !== JSON.stringify(current.get(id).modes)) {
                    reason = 'changed-capability-contract';
                    break;
                }
                selected.add(id);
                catalog ||= path.endsWith('/game.json') || !old;
            } else if (
                path.startsWith('src/features/accounts/') ||
                path.startsWith('resources/js/pages/Account/') ||
                path.startsWith('resources/js/pages/Auth/') ||
                ['src/http/handlers/account.rs', 'tests/google_auth.rs', 'tests/users.rs'].includes(path)
            ) {
                accounts = true;
            } else if (['src/http/handlers/games.rs', 'resources/js/pages/Games/Index.tsx'].includes(path)) {
                catalog = true;
                catalogPage = true;
            } else if (['tests/api.rs', 'tests/games.rs', 'tests/game_manifest.rs'].includes(path)) {
                catalog = true;
            } else if (
                path.startsWith('src/features/rooms/') ||
                path.startsWith('resources/js/pages/Party/') ||
                path === 'tests/rooms.rs'
            ) {
                rooms = true;
            } else {
                reason = 'shared-or-unclassified-change';
                break;
            }
        }
    }

    const full = Boolean(reason);
    const games = full ? all : sorted(selected);
    const docsOnly = !full && !games.length && !accounts && !catalog && !rooms;
    const nativeApps = [];
    const scopedBrowser = [];
    if (!full) {
        if (accounts) nativeApps.push('accounts');
        if (catalog) nativeApps.push('catalog');
        if (rooms) nativeApps.push('rooms');
        if (accounts || catalogPage)
            scopedBrowser.push({ name: 'application', game: '', suite: 'application', party: false });
        for (const id of games) {
            const game = current.get(id);
            if (rooms && !browser(game)) continue;
            const party = Boolean(game.modes.party) && !rooms;
            scopedBrowser.push({
                name: 'game-' + id,
                game: id,
                suite: party ? 'all' : 'solo-local',
                party,
            });
        }
    }

    return {
        full,
        reason: reason || (docsOnly ? 'documentation-or-no-change' : 'owned-impact'),
        docsOnly,
        accounts,
        catalog,
        rooms,
        games,
        wasm: games.filter((id) => browser(current.get(id))),
        portable: games.filter((id) => current.get(id).portable),
        partyAssets:
            rooms && !full
                ? sorted([...current.values()].filter((game) => game.modes.party).map((game) => game.id))
                : games,
        nativeApps,
        nativeGames: full ? [] : games.filter((id) => !rooms || browser(current.get(id))),
        runtimeSuites: full ? fullSuites : rooms ? roomSuites : [],
        scopedBrowser,
        partyContract: !full && !rooms && catalog && games.some((id) => current.get(id).modes.party),
    };
}

function git(cwd, ...args) {
    return new TextDecoder('utf-8', { fatal: true }).decode(
        execFileSync('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 }),
    );
}

function resolveCommit(cwd, ref) {
    if (!revision.test(ref)) throw new Error('Expected an exact Git revision');
    const resolved = git(cwd, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
    if (resolved !== ref) throw new Error('Git revision does not identify an exact commit');
    return resolved;
}

export function snapshotCartridges(cwd, ref) {
    const files = new Map();
    for (const entry of git(cwd, 'ls-tree', '-r', '-z', '--full-tree', ref, '--', 'games').split('\0')) {
        if (!entry) continue;
        const tab = entry.indexOf('\t');
        const metadata = entry.slice(0, tab);
        const path = entry.slice(tab + 1);
        const match = /^games\/([^/]+)\/(.+)$/.exec(path);
        if (tab < 0 || !validPath(path) || !match || !slug.test(match[1])) {
            throw new Error('Invalid tracked cartridge path');
        }
        if (!/^100(?:644|755) blob [0-9a-f]+$/.test(metadata)) throw new Error('Non-regular cartridge source');
        if (!files.has(match[1])) files.set(match[1], new Map());
        files.get(match[1]).set(match[2], metadata.split(' ')[2]);
    }
    return [...files].map(([id, entries]) => {
        if (!entries.has('game.json')) throw new Error('Missing cartridge manifest: ' + id);
        const game = JSON.parse(git(cwd, 'cat-file', 'blob', entries.get('game.json')));
        validateModes(game);
        if (game.id !== id) throw new Error('Cartridge ID mismatch: ' + id);
        return { id, modes: game.modes, portable: entries.has('trial.test.mjs') };
    });
}

export function planImpact({ cwd = process.cwd(), base = '', head, event, forceFull = false }) {
    resolveCommit(cwd, head);
    if (git(cwd, 'rev-parse', 'HEAD').trim() !== head) throw new Error('Impact head is not the checkout');
    const after = snapshotCartridges(cwd, head);
    let before = [];
    let paths = [];
    let baseValid = false;
    let fullReason = forceFull ? 'explicit-full' : event !== 'pull_request' ? 'full-event' : '';
    try {
        resolveCommit(cwd, base);
        execFileSync('git', ['merge-base', '--is-ancestor', base, head], { cwd, stdio: 'ignore' });
        before = snapshotCartridges(cwd, base);
        paths = git(cwd, 'diff', '--name-only', '--no-renames', '-z', base, head, '--').split('\0').filter(Boolean);
        baseValid = true;
    } catch {
        fullReason ||= 'unavailable-or-invalid-base';
    }
    return { ...classifyImpact({ paths, before, after, fullReason }), baseValid, base, head };
}

export function workflowOutputs(plan) {
    const expected = [
        ...(plan.full ? ['native-full'] : []),
        ...plan.runtimeSuites.map((suite) => 'runtime-' + suite),
        ...plan.portable.map((id) => 'portable-' + id),
        ...plan.nativeApps.map((feature) => 'feature-' + feature),
        ...plan.nativeGames.map((id) => 'cartridge-' + id),
        ...plan.scopedBrowser.map(({ name }) => 'browser-' + name),
    ];
    return {
        full: String(plan.full),
        docs_only: String(plan.docsOnly),
        expected_rust: JSON.stringify(expected),
        accounts: String(plan.accounts && !plan.full),
        rooms: String(plan.rooms && !plan.full),
        party_contract: String(plan.partyContract),
        base_valid: String(plan.baseValid),
        games: JSON.stringify(plan.games),
        wasm: JSON.stringify(plan.wasm),
        party_assets: JSON.stringify(plan.partyAssets),
        native_apps: JSON.stringify(plan.nativeApps),
        native_games: JSON.stringify(plan.nativeGames),
        runtime_suites: JSON.stringify(plan.runtimeSuites),
        portable: JSON.stringify(plan.portable),
        scoped_browser: JSON.stringify(plan.scopedBrowser),
        native_apps_required: String(plan.nativeApps.length > 0),
        native_games_required: String(plan.nativeGames.length > 0),
        runtime_required: String(plan.runtimeSuites.length > 0),
        portable_required: String(plan.portable.length > 0),
        scoped_browser_required: String(plan.scopedBrowser.length > 0),
    };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const plan = planImpact({
        base: process.env.CI_BASE,
        head: process.env.CI_HEAD,
        event: process.env.CI_EVENT,
        forceFull: process.env.CI_FORCE_FULL === 'true',
    });
    console.log(JSON.stringify(plan, null, 4));
    if (process.env.GITHUB_OUTPUT) {
        appendFileSync(
            process.env.GITHUB_OUTPUT,
            Object.entries(workflowOutputs(plan))
                .map(([key, value]) => key + '=' + value + '\n')
                .join(''),
        );
    }
}
