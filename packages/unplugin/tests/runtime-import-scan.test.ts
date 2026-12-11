import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
    findRuntimeImportClause,
    importsRuntimeHelper,
    namedSpecifiers,
} from '../src/runtime-import-scan.js';

/**
 * Linear replacements for the runtime-helper import regexes. The old
 * `\{[^{}]*\bNAME\b[^{}]*\}` matchers were quadratic-by-search; these tests
 * pin the exact semantics they replaced — including the word-boundary quirk
 * where `_sz` never matched inside `_szMerge` / `__szColorVar`.
 */
describe('importsRuntimeHelper', () => {
    it('does not count a type-only specifier as the helper', () => {
        expect(importsRuntimeHelper("import { type _sz } from '@csszyx/runtime';", '_sz')).toBe(
            false,
        );
        expect(
            importsRuntimeHelper("import { type _sz as cx } from '@csszyx/runtime';", '_sz', 'cx'),
        ).toBe(false);
    });

    it('detects a helper imported from @csszyx/runtime', () => {
        const code = "import { _sz, _szMerge } from '@csszyx/runtime';";
        expect(importsRuntimeHelper(code, '_sz')).toBe(true);
        expect(importsRuntimeHelper(code, '_szMerge')).toBe(true);
    });

    it('does not count a re-export clause, which binds no name in the module', () => {
        // The old regex matched `export { … } from` too; the injector then
        // skipped the import and a call in the same module had no binding.
        expect(
            importsRuntimeHelper("export { __szColorVar } from '@csszyx/runtime';", '__szColorVar'),
        ).toBe(false);
    });

    it('does not match a helper as a substring of another name', () => {
        // `\b_sz\b` never matched inside `_szMerge`/`__szColorVar`; exact
        // comparison agrees.
        const code = "import { _szMerge, __szColorVar } from '@csszyx/runtime';";
        expect(importsRuntimeHelper(code, '_sz')).toBe(false);
    });

    it('detects the spacing-var and unit-var helpers without substring confusion', () => {
        const code = "import { __szSpacingVar, __szUnitVar } from '@csszyx/runtime';";
        expect(importsRuntimeHelper(code, '__szSpacingVar')).toBe(true);
        expect(importsRuntimeHelper(code, '__szUnitVar')).toBe(true);
        expect(importsRuntimeHelper(code, '_sz')).toBe(false);
        expect(importsRuntimeHelper(code, '__szColorVar')).toBe(false);
    });

    it('handles aliased imports (the bound name is the outer name)', () => {
        expect(importsRuntimeHelper("import { _sz as sz } from '@csszyx/runtime';", '_sz')).toBe(
            true,
        );
    });

    it('ignores imports from other modules', () => {
        expect(importsRuntimeHelper("import { _sz } from 'other';", '_sz')).toBe(false);
    });

    it('stays linear on adversarial unterminated clauses', () => {
        // The counterexample shape for the old regex: a long open clause.
        const code = `import { ${'_sz/'.repeat(50_000)}`;
        const start = Date.now();
        expect(importsRuntimeHelper(code, '_sz')).toBe(false);
        expect(Date.now() - start).toBeLessThan(1000);
    });
});

describe('findRuntimeImportClause', () => {
    it('returns the statement and its prefix-with-body for appending', () => {
        const clause = findRuntimeImportClause("import { _sz } from '@csszyx/runtime';");
        expect(clause).not.toBeNull();
        expect(clause?.statement).toBe("import { _sz } from '@csszyx/runtime'");
        expect(clause?.prefixWithBody).toBe('import { _sz ');
    });

    it('reconstructs the same appended import the regex produced', () => {
        const code = "import { _sz } from '@csszyx/runtime';\nconst x = 1;";
        const clause = findRuntimeImportClause(code);
        expect(clause).not.toBeNull();
        if (!clause) {
            return;
        }
        const appended = code.replace(
            clause.statement,
            `${clause.prefixWithBody}, _szMerge } from '@csszyx/runtime'`,
        );
        expect(appended).toContain("import { _sz , _szMerge } from '@csszyx/runtime'");
    });

    it('ignores an export-from clause (cannot append imports to it)', () => {
        expect(findRuntimeImportClause("export { _sz } from '@csszyx/runtime';")).toBeNull();
    });

    it('returns null when no runtime import exists', () => {
        expect(findRuntimeImportClause("import { x } from 'other';")).toBeNull();
    });
});

describe('namedSpecifiers', () => {
    it.each([
        ['_sz', [{ imported: '_sz', local: '_sz', typeOnly: false }]],
        ['_sz as cx', [{ imported: '_sz', local: 'cx', typeOnly: false }]],
        ['type SzInput', [{ imported: 'SzInput', local: 'SzInput', typeOnly: true }]],
        ['type\n_sz as cx', [{ imported: '_sz', local: 'cx', typeOnly: true }]],
        ['type', [{ imported: 'type', local: 'type', typeOnly: false }]],
        ['type as kind', [{ imported: 'type', local: 'kind', typeOnly: false }]],
        [
            'a,\n b as c,',
            [
                { imported: 'a', local: 'a', typeOnly: false },
                { imported: 'b', local: 'c', typeOnly: false },
            ],
        ],
    ])('reads %j', (body, expected) => {
        expect(namedSpecifiers(body)).toEqual(expected);
    });
});

// A JSDoc `@example` that shows the import is the common way a runtime
// import sits outside code; a string holding one is the other.
const DOC_EXAMPLE = ['/**', ' * @example', " * import { _sz } from '@csszyx/runtime';", ' */'].join(
    '\n',
);

describe('imports written outside code', () => {
    it.each([
        ['a JSDoc example', `${DOC_EXAMPLE}\nexport const A = 1;`],
        ['a line comment', "// import { _sz } from '@csszyx/runtime';\nexport const A = 1;"],
        ['a string', 'const s = "import { _sz } from \'@csszyx/runtime\'";'],
        ['a template', "const s = `import { _sz } from '@csszyx/runtime'`;"],
    ])('does not count an import in %s', (_, code) => {
        expect(importsRuntimeHelper(code, '_sz')).toBe(false);
        expect(findRuntimeImportClause(code)).toBeNull();
    });

    it('reads a clause with a comment between its names', () => {
        const code = "import { /* merge */ _sz, // late\n _szMerge } from '@csszyx/runtime';";

        expect(importsRuntimeHelper(code, '_sz')).toBe(true);
        expect(importsRuntimeHelper(code, '_szMerge')).toBe(true);
    });

    it('does not count a re-export, which binds no name here', () => {
        const code = "export { _sz } from '@csszyx/runtime';\nexport const A = 1;";

        expect(importsRuntimeHelper(code, '_sz')).toBe(false);
    });

    it.each([
        ["import { a, } from '@csszyx/runtime';", 'import { a, '],
        ["import { a, // late\n} from '@csszyx/runtime';", 'import { a, // late\n'],
        ["import {} from '@csszyx/runtime';", 'import {'],
    ])('says whether %j needs a comma before an appended name', (code, prefix) => {
        const clause = findRuntimeImportClause(code);

        expect(clause?.prefixWithBody).toBe(prefix);
        expect(clause?.needsComma).toBe(false);
    });

    it('needs a comma after a name', () => {
        expect(findRuntimeImportClause("import { a } from '@csszyx/runtime';")?.needsComma).toBe(
            true,
        );
    });

    it('reads every clause of a module that imports the runtime twice', () => {
        const code =
            "import { cx } from '@csszyx/runtime/merge';\nimport { _sz } from '@csszyx/runtime';\n";

        expect(importsRuntimeHelper(code, 'cx')).toBe(true);
        expect(importsRuntimeHelper(code, '_sz')).toBe(true);
        expect(findRuntimeImportClause(code)?.start).toBe(code.indexOf('import { _sz }'));
    });

    it('finds the import in code after one in a JSDoc example', () => {
        const code = `${DOC_EXAMPLE}\nimport { cx } from '@csszyx/runtime';\nexport const A = 1;`;
        const clause = findRuntimeImportClause(code);

        expect(clause?.start).toBe(code.indexOf('import { cx }'));
        expect(clause?.statement).toBe("import { cx } from '@csszyx/runtime'");
        expect(clause?.prefixWithBody).toBe('import { cx ');
    });
});

/**
 * Whether TypeScript's parser reads `code` as importing `_sz` as a value from
 * the runtime: the oracle for the text scan.
 *
 * @param code - Module source.
 * @returns True when an import or re-export binds `_sz`.
 */
function typescriptImportsSz(code: string): boolean {
    const file = ts.createSourceFile(
        'm.tsx',
        code,
        ts.ScriptTarget.Latest,
        false,
        ts.ScriptKind.TSX,
    );
    return file.statements.some(statement => {
        if (!ts.isImportDeclaration(statement)) return false;
        const from = statement.moduleSpecifier;
        if (
            !from ||
            !ts.isStringLiteral(from) ||
            !/^@csszyx\/runtime(?:\/merge)?$/.test(from.text)
        ) {
            return false;
        }
        const clause = ts.isImportDeclaration(statement) ? statement.importClause : statement;
        if (!clause || clause.isTypeOnly) return false;
        const named = ts.isImportClause(clause) ? clause.namedBindings : clause.exportClause;
        if (!named || !(ts.isNamedImports(named) || ts.isNamedExports(named))) return false;
        return named.elements.some(
            element => !element.isTypeOnly && (element.propertyName ?? element.name).text === '_sz',
        );
    });
}

describe('importsRuntimeHelper against TypeScript', () => {
    // Every clause shape, behind every comment form between its names, after
    // text that holds a comment opener or a quote, and the shapes that only
    // spell an import.
    const gaps = ['', ' ', '/* x */ ', '\n  // note\n  ', '/** } */ '];
    const shapes: Array<(gap: string) => string> = [
        gap => `import {${gap}_sz${gap}} from '@csszyx/runtime';`,
        gap => `import { cx,${gap}_sz } from "@csszyx/runtime/merge";`,
        gap => `import { _sz as${gap}cx } from '@csszyx/runtime';`,
        gap => `import {${gap}type _sz } from '@csszyx/runtime';`,
        gap => `export {${gap}_sz } from '@csszyx/runtime';`,
        gap => `import { _sz } from${gap}'@csszyx/runtime';`,
        gap => `/**\n * @example${gap}\n * import { _sz } from '@csszyx/runtime';\n */\nfoo();`,
        gap => `// import {${gap}_sz } from '@csszyx/runtime'\nfoo();`,
        gap => `const t = "import {${gap.replaceAll('\n', ' ')}_sz } from '@csszyx/runtime'";`,
        gap => `const t = \`import {${gap}_sz } from '@csszyx/runtime'\`;`,
        gap => `import { _szMerge${gap} } from '@csszyx/runtime';`,
    ];
    const prefixes = [
        '',
        'const q = "/*";\n',
        "const r = '//';\n",
        '`${a}/*`;\n',
        "const u = 'http://a';\n",
    ];
    const corpus = prefixes.flatMap(prefix =>
        shapes.flatMap(shape => gaps.map(gap => prefix + shape(gap))),
    );

    it('agrees on every generated module', () => {
        const disagreements = corpus.filter(
            code => importsRuntimeHelper(code, '_sz') !== typescriptImportsSz(code),
        );
        expect(corpus).toHaveLength(275);
        expect(disagreements).toEqual([]);
    });
});
