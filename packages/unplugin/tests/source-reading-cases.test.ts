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
import { readDirectivePrologue } from '../src/directive-prologue.js';
import { loadsCsszyxRuntime } from '../src/merge-registration.js';
import { hasSzSyntax } from '../src/next-source-transformer.js';
import { findLocalImportSources } from '../src/rsc-boundary.js';
import { importsRuntimeHelper } from '../src/runtime-import-scan.js';
import { loadsCsszyxDynamic } from '../src/variant-table-file.js';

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
    loadsRuntime: Array<Case & { loads: boolean }>;
    loadsDynamic: Array<Case & { loads: boolean }>;
    directives: Array<Case & { directives: string[] }>;
    localImports: Array<Case & { sources: string[] }>;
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

/**
 * Every module a file loads, per TypeScript: imports and re-exports that are
 * not type-only, `import()` and `require()` with a string.
 *
 * @param code - Module source.
 * @returns The specifiers, in source order.
 */
function typescriptLoads(code: string): string[] {
    const file = parse(code);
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

/**
 * The directive prologue, per TypeScript: the leading string statements.
 *
 * @param code - Module source.
 * @returns Each directive's text.
 */
function typescriptDirectives(code: string): string[] {
    const out: string[] = [];
    for (const statement of parse(code).statements) {
        if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression))
            break;
        out.push(statement.expression.text);
    }
    return out;
}

/**
 * Assert a reader's answer: equal to the expected one, or, for a case marked
 * `known`, still different from it.
 *
 * @param read - The reader's answer.
 * @param expected - TypeScript's answer.
 * @param known - The task tracking a known wrong answer.
 */
function expectRead(read: unknown, expected: unknown, known: string | undefined): void {
    if (known) expect(read, `still wrong (${known})`).not.toEqual(expected);
    else expect(read).toEqual(expected);
}

const RUNTIME_ENTRY = /^(?:csszyx|@csszyx\/runtime)(?:\/[\w-]+)?$/;
const DYNAMIC_ENTRY = /^(?:@csszyx\/dynamic|csszyx\/dynamic)(?:\/[\w-]+)?$/;

describe('whether a module loads the csszyx runtime', () => {
    it.each(cases.loadsRuntime)('$name', ({ code, loads, known }) => {
        expect(typescriptLoads(code).some(specifier => RUNTIME_ENTRY.test(specifier))).toBe(loads);
        expectRead(loadsCsszyxRuntime(code), loads, known);
    });
});

describe('whether a module loads @csszyx/dynamic', () => {
    it.each(cases.loadsDynamic)('$name', ({ code, loads, known }) => {
        expect(typescriptLoads(code).some(specifier => DYNAMIC_ENTRY.test(specifier))).toBe(loads);
        expectRead(loadsCsszyxDynamic(code), loads, known);
    });
});

describe('the directive prologue', () => {
    it.each(cases.directives)('$name', ({ code, directives, known }) => {
        expect(typescriptDirectives(code)).toEqual(directives);
        const read = readDirectivePrologue(code).map(({ statement }) =>
            statement.replace(/;$/, '').slice(1, -1),
        );
        expectRead(read, directives, known);
    });
});

describe('the local imports of the RSC module graph', () => {
    it.each(cases.localImports)('$name', ({ code, sources, known }) => {
        const local = (specifier: string): boolean =>
            specifier.startsWith('.') || specifier.startsWith('/');
        expect([...new Set(typescriptLoads(code).filter(local))].sort()).toEqual(
            [...sources].sort(),
        );
        expectRead([...new Set(findLocalImportSources(code))].sort(), [...sources].sort(), known);
    });
});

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
