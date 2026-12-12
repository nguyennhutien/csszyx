/**
 * The plugin reads two things from a module's text without a parse: which
 * runtime helpers it imports (to inject the missing ones) and whether it holds
 * an `sz` JSX attribute in code (the Next lanes' fail-closed guard). The cases
 * live in `fixtures/source-reading-cases.json` so that any reader, the
 * lexer today or the engine's own metadata later, is held to the same list.
 *
 * TypeScript's parser is the oracle: each expected answer is checked against
 * it first, so the fixture cannot drift into describing the reader. A case
 * marked `known` is one the current reader gets wrong, tracked by the task it
 * names; the test asserts it is still wrong, so a fix has to drop the mark.
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { hasSzSyntax } from '../src/next-source-transformer.js';
import { importsRuntimeHelper } from '../src/runtime-import-scan.js';

interface Case {
    name: string;
    code: string;
    known?: string;
}

const cases = JSON.parse(
    readFileSync(new URL('./fixtures/source-reading-cases.json', import.meta.url), 'utf8'),
) as {
    runtimeImports: Array<Case & { imports: string[] }>;
    szAttribute: Array<Case & { hasSzAttribute: boolean }>;
};

/** Every name a case asks about, so a reader that adds one is caught. */
const HELPERS = ['_sz', '_szMerge', 'cx', 'type'];

/**
 * @param code - Module source.
 * @returns The parse tree, read as TSX.
 */
function parse(code: string): ts.SourceFile {
    return ts.createSourceFile('m.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

/**
 * The value names a module imports from the runtime, per TypeScript.
 *
 * @param code - Module source.
 * @returns Imported names, sorted.
 */
function typescriptImports(code: string): string[] {
    const names: string[] = [];
    for (const statement of parse(code).statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
            continue;
        }
        if (!/^@csszyx\/runtime(?:\/merge)?$/.test(statement.moduleSpecifier.text)) continue;
        const clause = statement.importClause;
        const named = clause?.isTypeOnly ? undefined : clause?.namedBindings;
        if (!named || !ts.isNamedImports(named)) continue;
        for (const element of named.elements) {
            if (!element.isTypeOnly) names.push((element.propertyName ?? element.name).text);
        }
    }
    return names.sort();
}

/**
 * Whether a module holds an `sz` JSX attribute, per TypeScript.
 *
 * @param code - Module source.
 * @returns True when one is in the tree.
 */
function typescriptHasSzAttribute(code: string): boolean {
    const file = parse(code);
    const visit = (node: ts.Node): boolean =>
        (ts.isJsxAttribute(node) && node.name.getText(file) === 'sz') ||
        (ts.forEachChild(node, visit) ?? false);
    return visit(file);
}

describe('runtime imports read from a module', () => {
    it.each(cases.runtimeImports)('$name', ({ code, imports, known }) => {
        expect(typescriptImports(code)).toEqual([...imports].sort());
        const read = HELPERS.filter(helper => importsRuntimeHelper(code, helper)).sort();
        if (known) {
            expect(read, `still wrong (${known})`).not.toEqual([...imports].sort());
        } else {
            expect(read).toEqual([...imports].sort());
        }
    });
});

describe('an sz attribute read from a module', () => {
    it.each(cases.szAttribute)('$name', ({ code, hasSzAttribute, known }) => {
        expect(typescriptHasSzAttribute(code)).toBe(hasSzAttribute);
        if (known) {
            expect(hasSzSyntax(code), `still wrong (${known})`).not.toBe(hasSzAttribute);
        } else {
            expect(hasSzSyntax(code)).toBe(hasSzAttribute);
        }
    });
});
