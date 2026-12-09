import { Script } from 'node:vm';
import ts from 'typescript';

export function verifyPortableOutput(files) {
    const chunks = files.filter((file) => file.type === 'chunk');
    const assets = files.filter((file) => file.type === 'asset');
    const [chunk] = chunks;
    if (chunks.length !== 1 || chunk.imports.length || chunk.dynamicImports.some((name) => name !== chunk.fileName)) {
        const details = chunks.map(({ fileName, imports, dynamicImports }) => ({ fileName, imports, dynamicImports }));
        throw new Error('Portable trial must contain exactly one self-contained script: ' + JSON.stringify(details));
    }
    if (assets.length !== 1 || !assets[0].fileName.endsWith('.css')) {
        throw new Error('Portable trial must inline every asset except its single stylesheet');
    }

    new Script(chunk.code, { filename: chunk.fileName });
    const source = ts.createSourceFile(chunk.fileName, chunk.code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
    const pending = [source];
    while (pending.length) {
        const node = pending.pop();
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            throw new Error('Portable trial contains a runtime dynamic import');
        }
        ts.forEachChild(node, (child) => {
            pending.push(child);
        });
    }
    return { chunk, stylesheet: assets[0] };
}
