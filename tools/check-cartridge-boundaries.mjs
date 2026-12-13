import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const shared = new Set([
    'resources/js/features/games/adaptive-resolution',
    'resources/js/features/games/contracts',
    'resources/js/features/games/loadWasm',
    'resources/js/features/games/held-input',
    'resources/js/features/games/gameMenu',
    'resources/js/features/games/local-input',
    'resources/js/features/games/SplitScreen',
    'resources/js/features/rooms/cartridges',
    'resources/js/features/rooms/continuous-input',
]);

const discovery = new Map([
    ['resources/js/features/games/cartridges.ts', new Set(['games/*/Game.tsx', 'games/*/wasm.ts'])],
    ['resources/js/features/games/local-cartridges.ts', new Set(['games/*/Local.tsx', 'games/*/wasm.ts'])],
    ['resources/js/features/games/thumbnails.ts', new Set(['games/*/thumbnail.svg'])],
    ['resources/js/features/rooms/cartridges.ts', new Set(['games/*/Party.tsx'])],
]);

function targetPath(importer, specifier, glob = false) {
    const path = glob ? specifier : specifier.split(/[?#]/, 1)[0];
    if (path.startsWith('@/')) return posix.normalize('resources/js/' + path.slice(2));
    if (path.startsWith('/')) return posix.normalize(path.slice(1));
    if (path.startsWith('.')) return posix.normalize(posix.join(posix.dirname(importer), path));
    return null;
}

function cartridge(path) {
    return path.match(/^games\/([^/]+)\//)?.[1];
}

function privateAsset(path) {
    return (
        /(?:^|\/)server(?:\/|$)/.test(path) ||
        /(?:\.rs|\/party-[^/.]+(?:\.json)?|\.test(?:\.[cm]?[jt]sx?)?)$/.test(path)
    );
}

export function violations(importer, content) {
    const source = ts.createSourceFile(importer, content, ts.ScriptTarget.Latest, true);
    const owner = cartridge(importer);
    const errors = [];

    function reject(node, reason) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        errors.push(importer + ':' + (line + 1) + ': ' + reason);
    }

    function inspect(node, specifier, glob = false) {
        if (!specifier || !ts.isStringLiteralLike(specifier)) {
            if (owner || glob) reject(node, 'Cartridge dependencies must be statically identifiable');
            return;
        }

        if (/^(?:file:|\/@fs\/|\/@id\/)/i.test(specifier.text) || specifier.text.includes('\\')) {
            reject(node, 'Filesystem and Vite-internal paths cannot bypass cartridge ownership');
            return;
        }
        const target = targetPath(importer, specifier.text, glob);
        if (glob) {
            if (owner) {
                reject(node, 'Cartridges cannot use module globs');
            } else if (!target?.startsWith('resources/js/') && !discovery.get(importer)?.has(target)) {
                reject(node, 'Only the catalog adapters may discover cartridge entrypoints');
            }
            return;
        }

        if (!target) return;
        const targetOwner = cartridge(target);
        if (target === 'games') {
            reject(node, 'Import an explicit public cartridge entrypoint through its adapter');
        } else if (targetOwner && privateAsset(target)) {
            reject(node, 'Server-only cartridge source cannot enter the browser: ' + target);
        } else if (owner && targetOwner === owner) {
            return;
        } else if (owner && !shared.has(target.replace(/\.tsx?$/, ''))) {
            reject(node, 'Cartridge may only import its own files or public platform contracts: ' + target);
        } else if (!owner && targetOwner) {
            reject(node, 'Platform must discover cartridges through their entrypoint adapters: ' + target);
        }
    }

    function inspectGlobOptions(node, options) {
        if (!options) return;
        if (!ts.isObjectLiteralExpression(options)) {
            reject(node, 'Glob options must be explicit and cannot change discovery scope');
            return;
        }
        const allowed = new Set(['eager', 'import', 'query']);
        for (const property of options.properties) {
            if (
                !ts.isPropertyAssignment(property) ||
                (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name)) ||
                !allowed.has(property.name.text)
            ) {
                reject(property, 'Glob options cannot change discovery scope');
            }
        }
    }

    function visit(node) {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
            if (node.moduleSpecifier) inspect(node, node.moduleSpecifier);
        } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
            inspect(node, node.moduleReference.expression);
        } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
            inspect(node, node.argument.literal);
        } else if (ts.isCallExpression(node)) {
            const expression = node.expression.getText(source);
            if (node.expression.kind === ts.SyntaxKind.ImportKeyword || expression === 'require') {
                inspect(node, node.arguments[0]);
            } else if (
                expression === 'import.meta.glob' ||
                (ts.isElementAccessExpression(node.expression) &&
                    node.expression.expression.getText(source) === 'import.meta' &&
                    ts.isStringLiteralLike(node.expression.argumentExpression) &&
                    node.expression.argumentExpression.text === 'glob')
            ) {
                if (!owner) inspectGlobOptions(node, node.arguments[1]);
                const pattern = node.arguments[0];
                if (pattern && ts.isArrayLiteralExpression(pattern)) {
                    for (const element of pattern.elements) inspect(node, element, true);
                } else {
                    inspect(node, pattern, true);
                }
            }
        } else if (
            ts.isNewExpression(node) &&
            node.expression.getText(source) === 'URL' &&
            node.arguments?.[1]?.getText(source) === 'import.meta.url'
        ) {
            inspect(node, node.arguments[0]);
        }
        ts.forEachChild(node, visit);
    }

    visit(source);
    return errors;
}

function* browserSources(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = posix.join(directory, entry.name);
        if (entry.isSymbolicLink()) throw new Error('Browser source symlink is not supported: ' + path);
        if (entry.isDirectory()) {
            if (entry.name !== 'server') yield* browserSources(path);
        } else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(path) && !/\.test\.[cm]?[jt]sx?$/.test(path)) {
            yield path;
        }
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const errors = [];
    for (const directory of ['games', 'resources/js', 'tools/offline']) {
        for (const path of browserSources(directory)) {
            errors.push(...violations(path, readFileSync(path, 'utf8')));
        }
    }
    if (errors.length) {
        console.error(errors.join('\n'));
        process.exitCode = 1;
    } else {
        console.log('Verified browser cartridge import ownership');
    }
}
