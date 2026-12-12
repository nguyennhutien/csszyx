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
 * @param names - The elements of a named import or export clause.
 * @returns True when the clause names something and every name is `type`:
 *          nothing is left of it once types are erased.
 */
function onlyTypes(names: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>): boolean {
    return names.length > 0 && names.every(name => name.isTypeOnly);
}

/**
 * @param node - A statement.
 * @returns The specifier it loads at run time, if it is an import, a
 *          re-export or an `import x = require()` that is not type-only.
 */
function statementSpecifier(node: ts.Node): ts.Expression | undefined {
    if (ts.isImportDeclaration(node)) {
        const clause = node.importClause;
        const named = clause?.namedBindings;
        const erased =
            clause?.isTypeOnly ||
            (clause &&
                !clause.name &&
                named &&
                ts.isNamedImports(named) &&
                onlyTypes(named.elements));
        return erased ? undefined : node.moduleSpecifier;
    }
    if (ts.isExportDeclaration(node)) {
        const clause = node.exportClause;
        const erased =
            node.isTypeOnly || (clause && ts.isNamedExports(clause) && onlyTypes(clause.elements));
        return erased ? undefined : node.moduleSpecifier;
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
 * Every module a file loads, per TypeScript: imports and re-exports that
 * leave something once types are erased, `import x = require()`, and
 * `import()` and `require()` with a string or a template with no placeholder.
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
