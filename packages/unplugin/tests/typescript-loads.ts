/**
 * What a module loads, read by TypeScript's parser: the oracle the plugin's
 * own readers and the engine's module facts are held to.
 */
import ts from 'typescript';

/**
 * Every module a file loads, per TypeScript: imports and re-exports that are
 * not type-only, `import()` and `require()` with a string.
 *
 * @param code - Module source.
 * @returns The specifiers, in source order.
 */
export function typescriptLoads(code: string): string[] {
    const file = ts.createSourceFile(
        'm.tsx',
        code,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
    );
    const out: string[] = [];
    const visit = (node: ts.Node): void => {
        if (
            (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) ||
            (ts.isExportDeclaration(node) && !node.isTypeOnly)
        ) {
            const from = node.moduleSpecifier;
            if (from && ts.isStringLiteral(from)) out.push(from.text);
        }
        if (ts.isCallExpression(node)) {
            const [argument] = node.arguments;
            const loader =
                node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) && node.expression.text === 'require');
            if (loader && argument && ts.isStringLiteral(argument)) out.push(argument.text);
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return out;
}
