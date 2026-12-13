import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, posix } from 'node:path';
import { test } from 'node:test';

const entrypoints = ['AGENTS.md', 'README.md'];

function markdownFiles(root) {
    return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
        const path = posix.join(root, entry.name);
        if (entry.isDirectory()) return markdownFiles(path);
        return entry.isFile() && entry.name.endsWith('.md') ? [path] : [];
    });
}

function verifyGuide(path, content, scripts, exists) {
    for (const match of content.matchAll(/\]\(([^)]+)\)/g)) {
        const link = match[1].split('#')[0];
        if (!link || /^(https?:|mailto:)/.test(link)) continue;
        const target = posix.normalize(posix.join(dirname(path), link));
        assert.ok(!target.startsWith('../') && exists(target), path + ': missing local link ' + link);
    }
    for (const match of content.matchAll(/\bnpm run ([a-z][a-z0-9:-]*)/g)) {
        assert.ok(Object.hasOwn(scripts, match[1]), path + ': unknown npm script ' + match[1]);
    }
    for (const match of content.matchAll(/\bnode (tools\/[a-zA-Z0-9_./-]+\.mjs)\b/g)) {
        assert.ok(exists(match[1]), path + ': missing tool ' + match[1]);
    }
}

function verifySkill(name, content) {
    const front = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] ?? '';
    assert.equal(front.match(/^name: (.+)$/m)?.[1], name, 'Skill name must match directory: ' + name);
    assert.ok(/^description: \S.+$/m.test(front), 'Missing description: ' + name);
}

function gameSkillNames(content) {
    const section = content.split('## Game-specific skills\n')[1]?.split('\n## ')[0] ?? '';
    return [...section.matchAll(/`([a-z][a-z0-9-]+)`/g)].map((match) => match[1]);
}

await test('onboarding entrypoints, declared skills, npm commands and tools resolve', () => {
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
    const root = '.agents/skills';
    const names = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    for (const name of names) {
        verifySkill(name, readFileSync(root + '/' + name + '/SKILL.md', 'utf8'));
    }
    const rootGuide = readFileSync('AGENTS.md', 'utf8');
    const declared = gameSkillNames(rootGuide);
    assert.ok(declared.includes('create-game') && declared.includes('resume-project'));
    assert.equal(new Set(declared).size, declared.length);
    for (const name of declared) {
        assert.ok(names.includes(name), 'Unknown declared game skill: ' + name);
    }
    const guides = [...entrypoints, ...markdownFiles('docs'), ...markdownFiles('.agents/rules')];
    for (const path of [...guides, ...declared.map((name) => root + '/' + name + '/SKILL.md')]) {
        verifyGuide(path, readFileSync(path, 'utf8'), scripts, existsSync);
    }
});

await test('every game design and onboarding route requires the canonical capability map', () => {
    const map = 'docs/games/platform-capabilities.md';
    const required = [
        'AGENTS.md',
        'README.md',
        '.agents/rules/platform.md',
        '.agents/rules/games.md',
        '.agents/skills/create-game/SKILL.md',
        '.agents/skills/reimagine/SKILL.md',
        '.agents/skills/design-game/SKILL.md',
        '.agents/skills/develop-multiplayer-game/SKILL.md',
        'docs/README.md',
        'docs/games/quick-start.md',
        'docs/games/submission.md',
    ];
    function hasMap(path, content) {
        return [...content.matchAll(/\]\(([^)]+)\)/g)].some(
            (match) => posix.normalize(posix.join(dirname(path), match[1])) === map,
        );
    }
    assert.ok(existsSync(map));
    for (const path of required) {
        const content = readFileSync(path, 'utf8');
        assert.ok(hasMap(path, content), path + ': missing mandatory platform capability map');
        assert.equal(hasMap(path, content.replaceAll(/\]\([^)]*platform-capabilities\.md\)/g, ']()')), false);
    }
});

await test('rejects broken onboarding links and obsolete command names', () => {
    const scripts = { 'games:verify': 'node tools/verify-game.mjs' };
    const exists = (path) => ['docs/games/submission.md', 'tools/verify-game.mjs'].includes(path);
    const path = 'docs/games/quick-start.md';
    verifyGuide(path, '[Checklist](submission.md) npm run games:verify node tools/verify-game.mjs', scripts, exists);
    assert.throws(() => verifyGuide(path, '[Checklist](missing.md)', scripts, exists), /missing local link/);
    assert.throws(() => verifyGuide(path, 'npm run games:obsolete', scripts, exists), /unknown npm script/);
    assert.throws(() => verifyGuide(path, 'node tools/missing.mjs', scripts, exists), /missing tool/);
    assert.throws(() => verifySkill('create-game', '---\nname: wrong\ndescription: Some text\n---\n'), /name/);
    assert.throws(() => verifySkill('create-game', '---\nname: create-game\n---\n'), /description/);
});

await test('discovers nested guides and validates newly added documentation', () => {
    const root = mkdtempSync(posix.join(tmpdir(), 'games-docs-'));
    try {
        const nested = posix.join(root, 'engineering');
        mkdirSync(nested);
        const guide = posix.join(nested, 'new-guide.md');
        writeFileSync(guide, '[Missing](missing.md)');
        writeFileSync(posix.join(nested, 'ignore.txt'), 'not documentation');
        assert.deepEqual(markdownFiles(root), [guide]);
        assert.throws(() => verifyGuide(guide, readFileSync(guide, 'utf8'), {}, () => false), /missing local link/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
