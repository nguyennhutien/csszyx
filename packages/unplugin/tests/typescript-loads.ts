/**
 * What a module loads, read by TypeScript's parser: the oracle the plugin's
 * own readers and the engine's module facts are held to.
 */
import ts from 'typescript';

/**
 * @param filename - A module path.
 * @returns The dialect TypeScript reads it in: JSX everywhere but a `.ts`
 *          file, where `<T>x` is a cast.
 */
function scriptKindOf(filename: string): ts.ScriptKind {
    return /\.[cm]?ts$/.test(filename) ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
}

/**
 * @param node - A statement.
 * @returns The specifier it loads at run time, if it is an import, a
 *          re-export or an `import x = require()` that is not type-only.
 */
function statementSpecifier(node: ts.Node): ts.Expression | undefined {
    if (ts.isImportDeclaration(node)) {
        return node.importClause?.isTypeOnly ? undefined : node.moduleSpecifier;
    }
    if (ts.isExportDeclaration(node)) {
        return node.isTypeOnly ? undefined : node.moduleSpecifier;
    }
    if (
        ts.isImportEqualsDeclaration(node) &&
        !node.isTypeOnly &&
        ts.isExternalModuleReference(node.moduleReference)
    ) {
        return node.moduleReference.expression;
    }
    return undefined;
}

/**
 * Every module a file may load, per TypeScript: imports and re-exports
 * whose statement is not type-only, `import x = require()`, and `import()`
 * and `require()` with a string or a template with no placeholder.
 *
 * A clause of inline types only (`import { type T } from './t'`) counts:
 * `verbatimModuleSyntax` keeps it as `import {} from './t'`, and a guard that
 * follows loads must not pass over a module a tsconfig can make load.
 *
 * @param code - Module source.
 * @param filename - Its path, which picks the dialect.
 * @returns The specifiers, in source order.
 */
export function typescriptLoads(code: string, filename = 'm.tsx'): string[] {
    const file = ts.createSourceFile(
        filename,
        code,
        ts.ScriptTarget.Latest,
        true,
        scriptKindOf(filename),
    );
    const out: string[] = [];
    const visit = (node: ts.Node): void => {
        let specifier = statementSpecifier(node);
        if (ts.isCallExpression(node)) {
            const loader =
                node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) && node.expression.text === 'require');
            if (loader) [specifier] = node.arguments;
        }
        if (specifier && ts.isStringLiteralLike(specifier)) out.push(specifier.text);
        ts.forEachChild(node, visit);
    };
    visit(file);
    return out;
}
