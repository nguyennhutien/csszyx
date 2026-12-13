/**
 * What the RSC guard reads as a forbidden runtime load of a server module.
 *
 * The guard asks the engine's parse what the module loads; no text reader
 * stands between them. TypeScript's parser is the oracle here: the forbidden
 * loads it reads from a module are what the guard must report, on both
 * artifacts of the engine, for the shared `runtimeImports` cases, for each
 * spelling of a load, and for seeded modules built from them.
 *
 * A module the parser stops on has no whole list. There the guard reads the
 * specifiers the lexer finds and stops on a client-only entry alone.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
    assertNoRSCBoundaryViolation,
    createRSCModuleRecord,
    findRSCBoundaryViolation,
    findRSCGraphViolation,
    type RSCModuleRecord,
} from '../src/rsc-boundary.js';

const PAGE = '/repo/app/page.tsx';
const FORBIDDEN = ['_sz', '_sz2', '_sz3', '_szMerge', '__csszyx_runtime__'];
const HELPER_ENTRIES = ['@csszyx/runtime', 'csszyx', 'csszyx/lite'];
const CLIENT_ONLY_ENTRIES = [
    '@csszyx/runtime/merge',
    '@csszyx/runtime/lite',
    '@csszyx/runtime/core',
    'csszyx/browser',
    '@csszyx/dynamic',
    'csszyx/dynamic',
    '@csszyx/dynamic/react',
];

const shared = JSON.parse(
    fs.readFileSync(new URL('./fixtures/source-reading-cases.json', import.meta.url), 'utf8'),
) as { runtimeImports: Array<{ name: string; code: string }> };

/**
 * @param source - A specifier.
 * @returns `whole` for an entry forbidden in any form, `helper` for one
 *          whose generated helpers are forbidden, or nothing.
 */
function entryKind(source: string): 'whole' | 'helper' | undefined {
    if (CLIENT_ONLY_ENTRIES.includes(source)) return 'whole';
    return HELPER_ENTRIES.includes(source) ? 'helper' : undefined;
}

/**
 * The forbidden helpers one statement or call brings in, per TypeScript.
 *
 * @param node - Any node of the tree.
 * @returns The specifier and the helpers, or nothing for another node.
 */
function forbiddenLoad(node: ts.Node): { source: string; symbols: string[] } | undefined {
    if (ts.isCallExpression(node)) {
        const loader =
            node.expression.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(node.expression) && node.expression.text === 'require');
        const [specifier] = node.arguments;
        if (!loader || !specifier || !ts.isStringLiteralLike(specifier)) return undefined;
        return entryKind(specifier.text)
            ? { source: specifier.text, symbols: FORBIDDEN }
            : undefined;
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const source = node.moduleSpecifier.text;
        const clause = node.importClause;
        if (clause?.isTypeOnly) return undefined;
        if (entryKind(source) === 'whole') return { source, symbols: FORBIDDEN };
        if (entryKind(source) !== 'helper') return undefined;
        const named = clause?.namedBindings;
        if (named && ts.isNamespaceImport(named)) return { source, symbols: FORBIDDEN };
        const names = (named?.elements ?? [])
            .filter(element => !element.isTypeOnly)
            .map(element => (element.propertyName ?? element.name).text);
        return { source, symbols: names.filter(name => FORBIDDEN.includes(name)) };
    }
    if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        !node.isTypeOnly
    ) {
        const source = node.moduleSpecifier.text;
        if (entryKind(source) === 'whole') return { source, symbols: FORBIDDEN };
        if (entryKind(source) !== 'helper') return undefined;
        const clause = node.exportClause;
        const names =
            clause && ts.isNamedExports(clause)
                ? clause.elements
                      .filter(element => !element.isTypeOnly)
                      .map(element => (element.propertyName ?? element.name).text)
                : [];
        return { source, symbols: names.filter(name => FORBIDDEN.includes(name)) };
    }
    return undefined;
}

/**
 * The forbidden runtime loads of a module, per TypeScript.
 *
 * @param code - Module source.
 * @returns Each entry with its helpers, both sorted.
 */
function typescriptForbidden(code: string): Array<{ source: string; symbols: string[] }> {
    const file = ts.createSourceFile(
        'm.tsx',
        code,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
    );
    const found = new Map<string, Set<string>>();
    const visit = (node: ts.Node): void => {
        const load = forbiddenLoad(node);
        if (load && load.symbols.length > 0) {
            const known = found.get(load.source) ?? new Set<string>();
            for (const symbol of load.symbols) known.add(symbol);
            found.set(load.source, known);
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return sorted(Array.from(found, ([source, symbols]) => ({ source, symbols: [...symbols] })));
}

/**
 * @param imports - Runtime imports in any order.
 * @returns The same, entries and helpers sorted.
 */
function sorted(
    imports: Array<{ source: string; symbols: string[] }>,
): Array<{ source: string; symbols: string[] }> {
    return imports
        .map(({ source, symbols }) => ({ source, symbols: [...symbols].sort() }))
        .sort((a, b) => (a.source < b.source ? -1 : Number(a.source > b.source)));
}

/**
 * A seeded generator, so a failing module can be built again.
 *
 * @param seed - The seed.
 * @returns The next number in `[0, 1)`.
 */
function mulberry32(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const NAMES = [...FORBIDDEN, 'szr', 'cx', 'type', 'dynamic'];
const SOURCES = [...HELPER_ENTRIES, ...CLIENT_ONLY_ENTRIES, 'react', './local'];

// Every way a statement or a text can spell a load of `source` reading `name`.
const SPELLINGS: Array<(source: string, name: string, n: number) => string> = [
    (source, name) => `import { ${name} } from '${source}';`,
    (source, name, n) => `import { ${name} as a${n} } from "${source}";`,
    (source, name, n) => `import {\n  ${name}\n    as b${n},\n} from '${source}';`,
    (source, name, n) => `import{${name} as c${n}}from'${source}';`,
    (source, name, n) => `import d${n}, { ${name} as e${n} } from '${source}';`,
    (source, _name, n) => `import f${n} from '${source}';`,
    (source, _name, n) => `import * as g${n} from '${source}';`,
    source => `import '${source}';`,
    (source, name) => `import { type ${name} } from '${source}';`,
    (source, name) => `import type { ${name} } from '${source}';`,
    (source, name, n) => `export { ${name} as h${n} } from '${source}';`,
    source => `export * from '${source}';`,
    (source, _name, n) => `export * as i${n} from '${source}';`,
    (source, name) => `export type { ${name} } from '${source}';`,
    (source, _name, n) => `const j${n} = import('${source}');`,
    (source, _name, n) => `const k${n} = import(\`${source}\`);`,
    (source, _name, n) => `const l${n} = require('${source}');`,
    (source, _name, n) => `const m${n} = require(\`${source}\`);`,
    (source, name, n) => `const n${n} = "import { ${name} } from '${source}'";`,
    (source, name, n) => `const o${n} = \`\nimport { ${name} } from '${source}';\n\`;`,
    (source, name, n) => `const p${n} = <pre>import {'{'} ${name} {'}'} from '${source}'</pre>;`,
    (source, _name, n) => `const q${n} = <pre>import('${source}')</pre>;`,
    (source, name) => `// import { ${name} } from '${source}';`,
    (source, name) => `/* export { ${name} } from '${source}'; */`,
];

describe.each(['rust', 'wasm'] as const)(
    'the runtime loads of a server module, %s artifact',
    parser => {
        /**
         * @param code - Module source.
         * @returns What the guard records for it, sorted.
         */
        function guardReads(code: string): Array<{ source: string; symbols: string[] }> {
            return sorted(createRSCModuleRecord(code, PAGE, parser).runtimeImports);
        }

        it.each(shared.runtimeImports)(
            'reads the shared case as TypeScript does: $name',
            ({ code }) => {
                expect(guardReads(code)).toEqual(typescriptForbidden(code));
            },
        );

        it.each([
            ['a re-export of a helper', "export { _sz } from '@csszyx/runtime';", '_sz'],
            [
                'a renamed re-export of a helper',
                "export { _szMerge as merge } from 'csszyx';",
                '_szMerge',
            ],
            [
                'a re-export from a client-only entry',
                "export { dynamic } from '@csszyx/dynamic';",
                '@csszyx/dynamic',
            ],
            [
                'a re-export of a whole client-only entry',
                "export * from 'csszyx/browser';",
                'csszyx/browser',
            ],
            ['a require call', "const rt = require('@csszyx/runtime');", '@csszyx/runtime'],
            ['a require call with a template', 'const rt = require(`csszyx`);', 'csszyx'],
            [
                'a dynamic import with a template',
                'const rt = import(`@csszyx/runtime`);',
                '@csszyx/runtime',
            ],
            ['an import written without spaces', "import{_sz2}from'@csszyx/runtime';", '_sz2'],
            [
                'a helper beside a default import',
                "import R, { _sz3 } from '@csszyx/runtime';",
                '_sz3',
            ],
            [
                'a specifier spelled with an escape',
                String.raw`import { _sz } from '@\u0063sszyx/runtime';`,
                '_sz',
            ],
        ])('stops on %s', (_name, body, symbol) => {
            expect(findRSCBoundaryViolation(body, PAGE, parser)?.symbol).toBe(symbol);
            expect(guardReads(body)).toEqual(typescriptForbidden(body));
        });

        /**
         * @param body - A server page's source before its default export.
         * @returns The message the guard stops the build with, or none.
         */
        function stopMessage(body: string): string {
            try {
                assertNoRSCBoundaryViolation(
                    `${body}\nexport default function Page() { return null; }\n`,
                    PAGE,
                    parser,
                );
            } catch (error) {
                return (error as Error).message;
            }
            return '';
        }

        it.each([
            ['an import', "import { dynamic } from '@csszyx/dynamic';", '@csszyx/dynamic'],
            ['a re-export', "export { dynamic } from 'csszyx/dynamic';", 'csszyx/dynamic'],
            ['a side-effect import', "import 'csszyx/browser';", 'csszyx/browser'],
            [
                'a slim runtime entry',
                "import { szMerge } from '@csszyx/runtime/merge';",
                '@csszyx/runtime/merge',
            ],
        ])('names a client-only entry in the error for %s, not a helper', (_name, body, entry) => {
            const message = stopMessage(body);

            expect(message).toContain(
                `This Server Component loads \`${entry}\` through its imports, and \`${entry}\` runs only on the client, so the build stops.`,
            );
            expect(message).toContain(
                `that loads \`${entry}\`, or keep that module out of server code.`,
            );
            expect(message).not.toMatch(/\b_sz/);
        });

        it.each([
            ['a namespace import', "import * as rt from 'csszyx';", 'csszyx'],
            ['a require call', "const rt = require('csszyx/lite');", 'csszyx/lite'],
            ['a dynamic import', 'const rt = import(`@csszyx/runtime`);', '@csszyx/runtime'],
        ])(
            'names the entry in the error for %s of a helper entry, not a helper',
            (_name, body, entry) => {
                const message = stopMessage(body);

                expect(message).toContain(
                    `This Server Component loads every export of \`${entry}\` through its imports, and the helpers among them run only on the client, so the build stops.`,
                );
                expect(message).toContain(
                    `that loads \`${entry}\`, or import from \`${entry}\` by name only what server code uses.`,
                );
                expect(message).not.toMatch(/\b_sz/);
            },
        );

        it('names the helper in the error when the module loads one', () => {
            expect(stopMessage("export { _szMerge } from '@csszyx/runtime';")).toContain(
                'This Server Component reaches `_szMerge` through its imports, and `_szMerge` runs only on the client, so the build stops.',
            );
        });

        it.each([
            // No helper entry has a default export; the bundler reports it.
            ['a default import named as a helper', "import _sz from '@csszyx/runtime';"],
            [
                'a default import beside a string that spells a helper import',
                `import rt from '@csszyx/runtime';\nconst s = "import { _sz } from '@csszyx/runtime'";`,
            ],
            ['a re-export of the whole runtime under a name', "export * as rt from 'csszyx';"],
            ['a re-export of an allowed name', "export { szr } from '@csszyx/runtime';"],
            ['a type-only re-export of a helper', "export type { _sz } from '@csszyx/runtime';"],
            ['a side-effect import of a helper entry', "import 'csszyx';"],
            ['a call of another function', "const rt = load('@csszyx/runtime');"],
        ])('stays quiet on %s', (_name, body) => {
            expect(findRSCBoundaryViolation(body, PAGE, parser)).toBeNull();
            expect(guardReads(body)).toEqual([]);
        });

        it('reads each spelling of a load as TypeScript does', () => {
            for (const [index, spell] of SPELLINGS.entries()) {
                for (const source of SOURCES) {
                    const code = spell(source, '_sz', index);
                    expect(guardReads(code), code).toEqual(typescriptForbidden(code));
                }
            }
        });

        it('reads 300 seeded modules as TypeScript does', () => {
            const random = mulberry32(0x45);
            const pick = <T>(list: readonly T[]): T =>
                list[Math.floor(random() * list.length)] as T;
            for (let run = 0; run < 300; run += 1) {
                const lines = Array.from({ length: 1 + Math.floor(random() * 5) }, (_, line) =>
                    pick(SPELLINGS)(pick(SOURCES), pick(NAMES), line),
                );
                const code = `${lines.join('\n')}\nexport default function Page() { return null; }\n`;
                expect(guardReads(code), code).toEqual(typescriptForbidden(code));
            }
        });

        it('answers the same for the same module, in the order the module lists its loads', () => {
            const code =
                "import { dynamic } from '@csszyx/dynamic';\nimport { _sz2, _sz } from '@csszyx/runtime';\nexport { _sz } from '@csszyx/runtime';";
            const read = createRSCModuleRecord(code, PAGE, parser).runtimeImports;

            expect(read).toEqual([
                { source: '@csszyx/dynamic', symbols: FORBIDDEN },
                { source: '@csszyx/runtime', symbols: ['_sz2', '_sz'] },
            ]);
            expect(createRSCModuleRecord(code, PAGE, parser).runtimeImports).toEqual(read);
        });

        it('reads a module of 20 000 loads in one pass', () => {
            const code = Array.from(
                { length: 20_000 },
                (_, index) => `export { n${index} } from '@csszyx/runtime';`,
            ).join('\n');

            expect(guardReads(`${code}\nexport { _sz } from '@csszyx/runtime';`)).toEqual([
                { source: '@csszyx/runtime', symbols: ['_sz'] },
            ]);
        });

        describe('in a module the parser stops on', () => {
            const stopped = (body: string): string => `const x = = 1;\n${body}`;

            it.each([
                [
                    'an import from a client-only entry',
                    "import { dynamic } from '@csszyx/dynamic';",
                    '@csszyx/dynamic',
                ],
                [
                    'a re-export from a client-only entry',
                    "export { dynamic } from 'csszyx/dynamic';",
                    'csszyx/dynamic',
                ],
                [
                    'a side-effect import of a client-only entry',
                    "import 'csszyx/browser';",
                    'csszyx/browser',
                ],
                [
                    'a dynamic import of a client-only entry',
                    "const m = import('csszyx/browser');",
                    'csszyx/browser',
                ],
                [
                    'a helper from a slim runtime entry',
                    "import { _szMerge } from '@csszyx/runtime/merge';",
                    '@csszyx/runtime/merge',
                ],
            ])('stops on %s', (_name, body, entry) => {
                expect(findRSCBoundaryViolation(stopped(body), PAGE, parser)?.symbol).toBe(entry);
            });

            it.each([
                // Read from the parse alone; the plugin writes no helper
                // import into a module the engine could not rewrite.
                ['a hand-written helper import', "import { _sz } from '@csszyx/runtime';"],
                ['a namespace of a helper entry', "import * as rt from 'csszyx';"],
                [
                    'a type-only import of a client-only entry',
                    "import type { D } from '@csszyx/dynamic';",
                ],
                [
                    'a string that spells a client-only import',
                    `const s = "import x from '@csszyx/dynamic'";`,
                ],
                ['a comment that spells a client-only import', "// import 'csszyx/browser';"],
            ])('stays quiet on %s', (_name, body) => {
                expect(findRSCBoundaryViolation(stopped(body), PAGE, parser)).toBeNull();
                expect(guardReads(stopped(body))).toEqual([]);
            });
        });

        describe('through a barrel a server page imports', () => {
            /**
             * A page, a barrel and a plain component on disk, so the record
             * resolves the local edges.
             *
             * @param barrel - The barrel's source.
             * @returns The graph violation, if any.
             */
            function violationOf(barrel: string): ReturnType<typeof findRSCGraphViolation> {
                const tmp = fs.realpathSync(
                    fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-rsc-barrel-')),
                );
                try {
                    const files: Array<[string, string]> = [
                        [
                            path.join(tmp, 'app', 'page.tsx'),
                            "import { Button } from '../components';\nexport default function Page() { return <Button />; }\n",
                        ],
                        [path.join(tmp, 'components', 'index.ts'), barrel],
                        [
                            path.join(tmp, 'components', 'button.tsx'),
                            'export const Button = () => <button />;\n',
                        ],
                    ];
                    for (const [file, source] of files) {
                        fs.mkdirSync(path.dirname(file), { recursive: true });
                        fs.writeFileSync(file, source);
                    }
                    const records = new Map<string, RSCModuleRecord>();
                    for (const [file, source] of files) {
                        const record = createRSCModuleRecord(source, file, parser);
                        records.set(record.id, record);
                    }
                    return findRSCGraphViolation(records);
                } finally {
                    fs.rmSync(tmp, { force: true, recursive: true });
                }
            }

            it('stops on a re-export from a client-only entry', () => {
                const violation = violationOf(
                    "export { Button } from './button';\nexport { dynamic } from '@csszyx/dynamic';\n",
                );

                expect(violation?.importChain.at(-1)).toBe('@csszyx/dynamic');
                expect(violation?.symbol).toBe('@csszyx/dynamic');
                expect(violation?.importChain).toHaveLength(3);
            });

            it('stops on a re-export of a helper', () => {
                expect(
                    violationOf(
                        "export { Button } from './button';\nexport { _szMerge } from '@csszyx/runtime';\n",
                    )?.symbol,
                ).toBe('_szMerge');
            });

            it('follows the barrel no further once it is a client module', () => {
                expect(
                    violationOf(
                        "'use client';\nexport { Button } from './button';\nexport { dynamic } from '@csszyx/dynamic';\n",
                    ),
                ).toBeNull();
            });

            it('stays quiet on a re-export of the whole runtime', () => {
                expect(
                    violationOf("export { Button } from './button';\nexport * from 'csszyx';\n"),
                ).toBeNull();
            });
        });
    },
);
