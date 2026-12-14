/**
 * The RSC module graph's local edges come from the engine's parse
 * (`scanModuleLinks` module facts). TypeScript's parser is the oracle, and
 * both engine artifacts have to give its answer on every source here.
 */
import { describe, expect, it } from 'vitest';

import { cpuMsPerCall } from '../../core/tests/helpers/cpu-time.js';
import { lexedLoadSpecifiers } from '../src/lexed-load-specifiers.js';
import { findLocalImportSources } from '../src/rsc-boundary.js';
import { typescriptLoads } from './typescript-loads.js';

const CORPUS = [
    "import './side-effect';",
    "import x from './a';",
    "import { a, b } from './b';",
    "import { a as z, b } from '../c';",
    "import * as ns from './ns';",
    "import def, { named } from '/abs/path';",
    "import type { T } from './types';",
    "import type X from './x';",
    "export { a } from './re-export';",
    "export * from './star';",
    "export * as all from './star-as';",
    "export type { T } from './t';",
    "const x = import('./dynamic');",
    "await import( './spaced' );",
    "const m = import(/* webpackChunkName: 'm' */ './magic');",
    "const r = require('./required');",
    "import pkg from 'external-package';",
    "export { a } from 'external';",
    "import a from './a'; import b from './b';",
    "import a from './a'; export { z } from './z';",
    "const s = 'not an import ./nope';",
    "import{a}from'./nospace';",
    "import  a  from  './extra-space';",
    "import a from './a'\nimport b from './b'",
    "import {\n a,\n b\n} from './multiline';",
    "import {\r\n a,\r\n b\r\n} from './crlf';",
    "import { a } /* why */ from /* where */ './commented-clause';",
    "export const from = 1; import x from './a';",
    "import from2 from './weird';",
    '',
    "import x from '';",
    "import x from './a'; // trailing",
    "  import x from './indented';",
    "throw new Error('deep ./path in a string');",
    "// import x from './commented';",
    "/* import x from './block'; */ import y from './y';",
    "/**\n * import { a } from './doc';\n */\nexport { b } from './b';",
    "// import('./deferred')\nconst z = 1;",
    'const s = "import { a } from \'./in-string\'";',
    "const t = `\nimport { a } from './in-template';\n`;",
    "export const A = () => <pre>import a from './in-jsx-text';</pre>;",
    "const re = /import a from '.\\/in-regex'/;",
    "import a from './same'; import b from './same';",
    "import { type A } from './only-types';",
    "import { type A, b } from './type-and-value';",
    "export { type A } from './only-types-out';",
    "import a = require('./import-equals');",
    "import type a = require('./type-import-equals');",
    'const m = import(`./template`);',
    'const r = require(`./template-required`);',
    'const m = import(`./${name}`);',
];

const local = (specifier: string): boolean =>
    specifier.startsWith('.') || specifier.startsWith('/');

describe.each(['rust', 'wasm'] as const)('the local imports of a module, %s artifact', parser => {
    it.each(CORPUS.map(code => [code]))('%j', code => {
        expect(findLocalImportSources(code, { parser }).sort()).toEqual(
            [...new Set(typescriptLoads(code).filter(local))].sort(),
        );
    });

    it.each(['/p/m.ts', '/p/m.mts', '/p/m.cts'])('reads %s in its own dialect', file => {
        const code =
            "import { a } from './a';\nconst b = <unknown>a;\nimport c = require('./c');\n";

        expect(findLocalImportSources(code, { file, parser })).toEqual(typescriptLoads(code, file));
        expect(typescriptLoads(code, file)).toEqual(['./a', './c']);
    });

    it('keeps the edges after a statement the parser stops on', () => {
        // Flow in a `.js` file: a bundler that strips it builds the module.
        const flow =
            "// @flow\nimport type { T } from './t';\nimport {\n  a,\n} from './a';\nexport { b } from './b';\nconst m = import('./m');\nconst s = \"import x from './no'\";\n";
        const read = findLocalImportSources(flow, { file: '/p/lib.js', parser });

        expect(read).toEqual(['./a', './b', './m']);
    });

    it('answers for a source the parser stops on', () => {
        const hostile = `p${'import\x00e'.repeat(40_000)}\n`;

        expect(findLocalImportSources(hostile, { parser })).toEqual([]);
        expect(findLocalImportSources("import { a } from './a';\nconst = ;", { parser })).toEqual([
            './a',
        ]);
    });

    it('gives one answer for one text, however large', () => {
        const big = Array.from(
            { length: 5_000 },
            (_, i) => `import {\n  a${i},\n} from './m${i % 50}';`,
        ).join('\n');
        const first = findLocalImportSources(big, { parser });

        expect(first).toHaveLength(50);
        expect(findLocalImportSources(big, { parser })).toEqual(first);
        expect(first[0]).toBe('./m0');
    });
});

describe('the two artifacts', () => {
    it('list the same local imports in the same order', () => {
        for (const code of CORPUS) {
            expect(findLocalImportSources(code, { parser: 'wasm' }), code).toEqual(
                findLocalImportSources(code, { parser: 'rust' }),
            );
        }
    });
});

/**
 * How much the lexer's CPU time per call grows when its input grows 8 times.
 * Both inputs are built before any timing, so the timed call is the lexer
 * alone, and the smaller one runs first, so the larger is not the call that
 * warms the JIT (the CPU-time-per-call rule for cost tests).
 *
 * @param text - The input for a repeat count.
 * @returns The ratio, and both times for the assertion message.
 */
function growthOf(text: (count: number) => string): { ratio: number; times: string } {
    const small = text(10_000);
    const large = text(80_000);
    const smallMs = cpuMsPerCall(() => lexedLoadSpecifiers(small));
    const largeMs = cpuMsPerCall(() => lexedLoadSpecifiers(large));
    return {
        ratio: largeMs / smallMs,
        times: `${largeMs.toFixed(3)} ms at 80,000 repeats, ${smallMs.toFixed(3)} ms at 10,000`,
    };
}

describe('lexedLoadSpecifiers', () => {
    it('reads the specifier after from, import, import( and require(', () => {
        const code = [
            "import a from './a';",
            "import './b';",
            "export { c } from './c';",
            "const d = import('./d');",
            'const e = require(`./e`);',
            "import type from './default-named-type';",
            "import {\n  f,\n} from './f';",
        ].join('\n');

        expect(lexedLoadSpecifiers(code)).toEqual([
            './a',
            './b',
            './c',
            './d',
            './e',
            './default-named-type',
            './f',
        ]);
    });

    it.each([
        ['a string', 'const s = "import x from \'./no\'";'],
        ['a comment', "// import x from './no';"],
        ['a regular expression', "const r = /from '.\\/no'/;"],
        ['a template with a placeholder', 'const m = import(`./${name}`);'],
        ['a method named import', "loader.import('./no');"],
        // A bundler erases these, so the module is not loaded through them.
        ['a type-only import', "import type { T } from './no';"],
        ['a type-only default import', "import type T from './no';"],
        ['a Flow typeof import', "import typeof B from './no';"],
        ['a type-only re-export', "export type { T } from './no';"],
        ['a type-only star re-export', "export type * from './no';"],
    ])('reads nothing from %s', (_name, code) => {
        expect(lexedLoadSpecifiers(code)).toEqual([]);
    });

    it.each([
        // A quoted name in the clause is a literal that stands before the specifier.
        ['a quoted import name', "import { 'a-b' as x } from './yes';"],
        ['a quoted export name', "export { x as 'y' } from './yes';"],
        ['two quoted export names', 'export { "a" as "b" } from \'./yes\';'],
        ['a quoted namespace name', "export * as 'ns' from './yes';"],
        ['a default import named type beside a clause', "import type, { a } from './yes';"],
        ['a default import named type beside a namespace', "import type, * as n from './yes';"],
        ['a comment after a default import named type', "import type /* c */ from './yes';"],
        ['a comment before the specifier', "import type from /* c */ './yes';"],
        ['a comment that spells a type-only statement', "import B /* export type */ from './yes';"],
        ['a line comment that spells one', "import {\n  // export type\n  a,\n} from './yes';"],
        ['a comment that spells a Flow typeof', "import x /* import typeof */ from './yes';"],
        [
            'a type-only statement with no semicolon before it',
            "export type { A }\nimport b from './yes';",
        ],
    ])('reads the specifier of %s', (_name, code) => {
        expect(lexedLoadSpecifiers(code)).toEqual(['./yes']);
    });

    it.each([
        [
            'a type-only import of a name that starts with export',
            "import type { exportOptions } from './no';",
        ],
        [
            'a type-only import of a name that starts with import',
            "import type { importMap } from './no';",
        ],
        ['a type-only import with a quoted name', "import type { 'a-b' as x } from './no';"],
        [
            'JSX text after an exported value',
            'export const a = \'x\';\nconst A = () => <p>copied from "./no"</p>;',
        ],
        [
            'JSX text after an exported component',
            'export const A = () => <p>copied from "./no"</p>;',
        ],
    ])('reads nothing from %s', (_name, code) => {
        expect(lexedLoadSpecifiers(code)).toEqual([]);
    });

    it('stays linear on statement keywords with no specifier', () => {
        const { ratio, times } = growthOf(count => `${'import '.repeat(count)}'./x'`);

        expect(ratio, times).toBeLessThan(24);
    });

    it('reads the word from as a statement only after its import or export', () => {
        const code =
            "import a from './a';\nconst A = () => <p>copied from \"./no\"</p>;\nexport { b } from './b';";

        expect(lexedLoadSpecifiers(code)).toEqual(['./a', './b']);
    });

    it('stays linear on literals that follow from with no statement', () => {
        const { ratio, times } = growthOf(count => ' from "./x"'.repeat(count));

        expect(ratio, times).toBeLessThan(24);
    });
});
