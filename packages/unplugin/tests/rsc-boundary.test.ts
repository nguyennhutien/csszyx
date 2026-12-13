import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { transformSource } from '@csszyx/compiler/engine';
import { describe, expect, it, vi } from 'vitest';

import {
    assertNoRSCBoundaryViolation,
    assertNoRSCGraphViolation,
    createRSCModuleRecord,
    deleteRSCModuleRecord,
    findRSCBoundaryViolation,
    findRSCGraphViolation,
    hasUseClientDirective,
    hasUseServerDirective,
    isRSCServerModule,
    type RSCModuleRecord,
} from '../src/rsc-boundary.js';
import { vitePlugin } from '../src/unplugin.js';

const SERVER_FILE = '/app/actions.tsx';

type TransformHook = {
    buildStart?: () => Promise<void>;
    transform: (this: { warn: (message: string) => void }, code: string, id: string) => unknown;
};

/**
 * Mirrors unplugin's runtime import insertion after a directive prologue.
 * @param code transformed module code
 * @param symbol runtime helper symbol to import
 * @returns code with the runtime import inserted
 */
function injectRuntimeImportLikePlugin(code: string, symbol: string): string {
    // The engine splices into the author's text and keeps leading
    // whitespace, so the directive is matched with it (the deleted Babel
    // lane re-printed modules and always had it at column 0).
    const directiveMatch = code.match(/^\s*['"]use (client|server)['"];?\s*/);
    const importStmt = `import { ${symbol} } from '@csszyx/runtime';\n`;
    if (!directiveMatch) {
        return `${importStmt}${code}`;
    }
    return code.replace(directiveMatch[0], `${directiveMatch[0]}${importStmt}`);
}

describe('RSC boundary guard', () => {
    it('detects a top-level use server directive after comments', () => {
        expect(
            hasUseServerDirective(`
            // comment
            /* block */
            'use server';
            import { action } from './action';
        `),
        ).toBe(true);
    });

    it('does not treat use client modules as server modules', () => {
        expect(
            hasUseServerDirective(`
            'use client';
            import { _sz } from '@csszyx/runtime';
        `),
        ).toBe(false);
        expect(
            hasUseClientDirective(`
            'use client';
            import { _sz } from '@csszyx/runtime';
        `),
        ).toBe(true);
    });

    it('treats Next App Router entry files as server modules unless use client is present', () => {
        expect(
            isRSCServerModule(
                'export default function Page() { return null; }',
                '/repo/app/page.tsx',
            ),
        ).toBe(true);
        expect(
            isRSCServerModule(
                `
            'use client';
            export default function Page() { return null; }
        `,
                '/repo/app/page.tsx',
            ),
        ).toBe(false);
    });

    it('fails explicit forbidden runtime helper imports in use server modules', () => {
        const code = `
            'use server';
            import { _sz as cx } from '@csszyx/runtime';
            export async function action() {
                return cx({ p: 4 });
            }
        `;

        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).toThrow(
            expect.objectContaining({
                code: 'rsc-boundary-violation',
                args: {
                    form: 'helper',
                    symbol: '_sz',
                    chain: ['/app/actions.tsx', '@csszyx/runtime'],
                },
                message:
                    '[csszyx] rsc-boundary-violation: /app/actions.tsx\n' +
                    '  This Server Component reaches `_sz` through its imports, and `_sz` runs only on the client, so the build stops.\n' +
                    "  help: add `'use client'` to the module of `/app/actions.tsx` -> `@csszyx/runtime` that uses `_sz`, or keep that module out of server code; csszyx inserts `_sz` where an `sz` prop's value is known only at runtime.\n" +
                    '  docs: https://csszyx.com/e/rsc-boundary-violation',
            }),
        );
    });

    it('fails generated _sz imports from dynamic sz fallback in use server modules', () => {
        const source = `
            'use server';
            export function Card({ styles }) {
                return <div sz={styles} />;
            }
        `;
        const result = transformSource(source, { filename: SERVER_FILE });

        expect(result.code).toContain('_sz(styles)');
        expect(() => {
            assertNoRSCBoundaryViolation(
                injectRuntimeImportLikePlugin(result.code, '_sz'),
                SERVER_FILE,
            );
        }).toThrow(
            '[csszyx] rsc-boundary-violation: /app/actions.tsx\n  This Server Component reaches `_sz`',
        );
    });

    it('fails generated _szMerge imports from dynamic className merge in use server modules', () => {
        const source = `
            'use server';
            export function Card({ styles, className }) {
                return <div className={className} sz={styles} />;
            }
        `;
        const result = transformSource(source, { filename: SERVER_FILE });

        expect(result.code).toContain('_szMerge');
        expect(() => {
            assertNoRSCBoundaryViolation(
                injectRuntimeImportLikePlugin(result.code, '_szMerge'),
                SERVER_FILE,
            );
        }).toThrow(
            '[csszyx] rsc-boundary-violation: /app/actions.tsx\n  This Server Component reaches `_szMerge`',
        );
    });

    it('allows static sz in use server modules because no runtime helper is needed', () => {
        const source = `
            'use server';
            export function Card() {
                return <div sz={{ p: 4, bg: 'red-500' }} />;
            }
        `;
        const result = transformSource(source, { filename: SERVER_FILE });

        expect(result.usesRuntime).toBe(false);
        expect(() => assertNoRSCBoundaryViolation(result.code, SERVER_FILE)).not.toThrow();
    });

    it('fails runtime helper imports in default-server Next App Router route files', () => {
        const source = `
            export default function Page({ styles }) {
                return <div sz={styles} />;
            }
        `;
        const result = transformSource(source, { filename: '/repo/app/page.tsx' });

        expect(result.code).toContain('_sz(styles)');
        expect(() => {
            assertNoRSCBoundaryViolation(
                `import { _sz } from '@csszyx/runtime';\n${result.code}`,
                '/repo/app/page.tsx',
            );
        }).toThrow(
            '[csszyx] rsc-boundary-violation: /repo/app/page.tsx\n  This Server Component reaches `_sz`',
        );
    });

    it('keeps generated runtime imports after leading-comment server directives', async () => {
        // An empty root, so the stylesheets read at build start are none.
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-rsc-hook-'));
        const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
        const [prePlugin] = vitePlugin({
            build: { cache: false },
        }) as TransformHook[];
        cwd.mockRestore();
        await prePlugin?.buildStart?.();
        const source = `
            // comments before directives are legal directive prologue trivia
            'use server';
            export function Card({ styles }) {
                return <div sz={styles} />;
            }
        `;

        expect(() =>
            prePlugin.transform.call({ warn: () => undefined }, source, '/repo/actions.tsx'),
        ).toThrow(
            '[csszyx] rsc-boundary-violation: /repo/actions.tsx\n  This Server Component reaches `_sz`',
        );
        fs.rmSync(root, { recursive: true, force: true });
    });

    // The transform reads every source module extension
    // (SOURCE_MODULE_EXTENSIONS); the boundary check has to read the same set.
    it.each(['.tsx', '.mjs', '.mts', '.js'])(
        'stops a server module that imports a runtime helper (%s)',
        async extension => {
            const root = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-rsc-ext-'));
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
            const [prePlugin] = vitePlugin({ build: { cache: false } }) as TransformHook[];
            cwd.mockRestore();
            await prePlugin?.buildStart?.();
            const source = [
                "'use server';",
                "import { _sz } from '@csszyx/runtime';",
                'export async function action() {',
                '    return _sz({ p: 4 });',
                '}',
                '',
            ].join('\n');

            expect(() =>
                prePlugin.transform.call(
                    { warn: () => undefined },
                    source,
                    `/repo/actions${extension}`,
                ),
            ).toThrow(`[csszyx] rsc-boundary-violation: /repo/actions${extension}\n`);
            fs.rmSync(root, { recursive: true, force: true });
        },
    );

    it('reads a renamed helper whose alias sits on the next line', () => {
        const code = [
            "'use server';",
            'import {',
            '    _sz as',
            '        cx,',
            "} from '@csszyx/runtime';",
            '',
        ].join('\n');

        expect(findRSCBoundaryViolation(code, SERVER_FILE)).toEqual(
            expect.objectContaining({ symbol: '_sz' }),
        );
    });

    it('ignores type-only runtime imports', () => {
        const code = `
            'use server';
            import type { SzInput } from '@csszyx/runtime';
            export async function action(input: SzInput) {
                return input;
            }
        `;

        expect(findRSCBoundaryViolation(code, SERVER_FILE)).toBeNull();
    });

    it('flags namespace and dynamic runtime imports conservatively', () => {
        expect(
            findRSCBoundaryViolation(
                `
            'use server';
            import * as runtime from '@csszyx/runtime';
        `,
                SERVER_FILE,
            )?.symbol,
        ).toBe('@csszyx/runtime');

        expect(
            findRSCBoundaryViolation(
                `
            'use server';
            export async function action() {
                return import('@csszyx/runtime');
            }
        `,
                SERVER_FILE,
            )?.symbol,
        ).toBe('@csszyx/runtime');
    });

    it('flags multiline namespace imports without regex backtracking', () => {
        const source = `
            'use server';
            import *
                as runtime
                from '@csszyx/runtime';
            export const action = async () => runtime._sz({ p: 4 });
        `;

        expect(findRSCBoundaryViolation(source, '/app/actions.ts')?.symbol).toBe('@csszyx/runtime');
    });

    it('fails when a server route imports a child module that imports a forbidden runtime helper', () => {
        const records = new Map<string, RSCModuleRecord>([
            [
                '/repo/app/page.tsx',
                {
                    id: '/repo/app/page.tsx',
                    isServer: true,
                    isClient: false,
                    imports: ['/repo/app/ServerCard.tsx'],
                    runtimeImports: [],
                },
            ],
            [
                '/repo/app/ServerCard.tsx',
                {
                    id: '/repo/app/ServerCard.tsx',
                    isServer: false,
                    isClient: false,
                    imports: [],
                    runtimeImports: [{ source: '@csszyx/runtime', symbols: ['_sz'] }],
                },
            ],
        ]);

        expect(findRSCGraphViolation(records)).toEqual({
            form: 'helper',
            symbol: '_sz',
            path: '/repo/app/page.tsx',
            importChain: ['/repo/app/page.tsx', '/repo/app/ServerCard.tsx', '@csszyx/runtime'],
        });
        expect(() => assertNoRSCGraphViolation(records)).toThrow(
            expect.objectContaining({
                code: 'rsc-boundary-violation',
                message:
                    '[csszyx] rsc-boundary-violation: /repo/app/page.tsx\n' +
                    '  This Server Component reaches `_sz` through its imports, and `_sz` runs only on the client, so the build stops.\n' +
                    "  help: add `'use client'` to the module of `/repo/app/page.tsx` -> `/repo/app/ServerCard.tsx` -> `@csszyx/runtime` that uses `_sz`, or keep that module out of server code; csszyx inserts `_sz` where an `sz` prop's value is known only at runtime.\n" +
                    '  docs: https://csszyx.com/e/rsc-boundary-violation',
            }),
        );
    });

    it('stops graph traversal at use client boundaries', () => {
        const records = new Map<string, RSCModuleRecord>([
            [
                '/repo/app/page.tsx',
                {
                    id: '/repo/app/page.tsx',
                    isServer: true,
                    isClient: false,
                    imports: ['/repo/app/ClientCard.tsx'],
                    runtimeImports: [],
                },
            ],
            [
                '/repo/app/ClientCard.tsx',
                {
                    id: '/repo/app/ClientCard.tsx',
                    isServer: false,
                    isClient: true,
                    imports: ['/repo/app/ClientLeaf.tsx'],
                    runtimeImports: [{ source: '@csszyx/runtime', symbols: ['_sz'] }],
                },
            ],
            [
                '/repo/app/ClientLeaf.tsx',
                {
                    id: '/repo/app/ClientLeaf.tsx',
                    isServer: false,
                    isClient: false,
                    imports: [],
                    runtimeImports: [{ source: '@csszyx/runtime', symbols: ['_szMerge'] }],
                },
            ],
        ]);

        expect(findRSCGraphViolation(records)).toBeNull();
    });

    it('handles cycles while walking server-owned imports', () => {
        const records = new Map<string, RSCModuleRecord>([
            [
                '/repo/app/page.tsx',
                {
                    id: '/repo/app/page.tsx',
                    isServer: true,
                    isClient: false,
                    imports: ['/repo/app/a.tsx'],
                    runtimeImports: [],
                },
            ],
            [
                '/repo/app/a.tsx',
                {
                    id: '/repo/app/a.tsx',
                    isServer: false,
                    isClient: false,
                    imports: ['/repo/app/b.tsx'],
                    runtimeImports: [],
                },
            ],
            [
                '/repo/app/b.tsx',
                {
                    id: '/repo/app/b.tsx',
                    isServer: false,
                    isClient: false,
                    imports: ['/repo/app/a.tsx'],
                    runtimeImports: [{ source: '@csszyx/runtime', symbols: ['_szMerge'] }],
                },
            ],
        ]);

        expect(findRSCGraphViolation(records)?.importChain).toEqual([
            '/repo/app/page.tsx',
            '/repo/app/a.tsx',
            '/repo/app/b.tsx',
            '@csszyx/runtime',
        ]);
    });
});

// =====================================================================
// RSC audit regressions and remaining known issues.
//
// These tests document concrete behavioural gaps in the RSC boundary guard
// surfaced by the 2026-05-13 audit. Fixed issues stay as regular regression
// tests; unresolved behavioural bugs use `it.fails(...)`; longer-tail
// longer-tail performance work remains explicitly deferred.
//
// Severity ordering:
//   #4 normalizeModuleId perf    — LOW (fine on this repo, may bite large monorepos)
//   #5 stale state on HMR        — LOW (dev-only, server restart clears)
// =====================================================================

describe('RSC audit regressions and known issues', () => {
    it('flags named imports from csszyx/dynamic in a server module', () => {
        const code = `
            'use server';
            import { dynamic } from 'csszyx/dynamic';
            export async function action() {
                return dynamic({ p: 4 });
            }
        `;
        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).toThrow(
            '[csszyx] rsc-boundary-violation:',
        );
    });

    it('flags named imports from the standalone @csszyx/dynamic package', () => {
        const code = `
            'use server';
            import { dynamic } from '@csszyx/dynamic';
            export async function action() {
                return dynamic({ p: 4 });
            }
        `;
        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).toThrow(
            '[csszyx] rsc-boundary-violation:',
        );
    });

    it('flags namespace imports from csszyx/dynamic in a server module', () => {
        const code = `
            'use server';
            import * as cssz from 'csszyx/dynamic';
            export async function action() {
                return cssz.dynamic({ p: 4 });
            }
        `;
        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).toThrow(
            '[csszyx] rsc-boundary-violation:',
        );
    });

    it('flags side-effect imports of csszyx/browser in a server module', () => {
        // csszyx/browser is the IIFE runtime bundled for vanilla HTML —
        // unconditionally CSP-active in the browser, attaches a
        // MutationObserver. Importing it for side-effect from a server
        // module ships client-only code via the SSR transport.
        const code = `
            'use server';
            import 'csszyx/browser';
            export async function action() {
                return null;
            }
        `;
        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).toThrow(
            '[csszyx] rsc-boundary-violation:',
        );
    });

    it('leaves a default import to the bundler, whatever its local name', () => {
        // No helper entry has a default export, so the bundler reports the
        // statement; the engine's loads carry no local name to match.
        const code = `
            'use server';
            import _sz from '@csszyx/runtime';
            export async function action() {
                return _sz({ p: 4 });
            }
        `;
        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).not.toThrow();
    });

    it('flags the named helper beside a default import', () => {
        const code = `
            'use server';
            import rt, { _sz } from '@csszyx/runtime';
            export async function action() {
                return _sz({ p: 4 });
            }
        `;
        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).toThrow(
            '[csszyx] rsc-boundary-violation:',
        );
    });

    it('handles large hostile import clauses without regex backtracking', () => {
        const padding = ' '.repeat(500_000);
        const code = `'use server';\nimport {${padding}_sz as cx} from '@csszyx/runtime';`;
        const startedAt = performance.now();

        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).toThrow(
            '[csszyx] rsc-boundary-violation:',
        );
        expect(performance.now() - startedAt).toBeLessThan(2_000);
    });

    it('allows commented-out forbidden imports without triggering the guard', () => {
        const code = `
            'use server';

            // import { _sz } from '@csszyx/runtime';
            // FIX: removed pending client-island refactor

            export async function action() {
                return { ok: true };
            }
        `;
        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).not.toThrow();
    });

    it('allows block-commented forbidden imports', () => {
        const code = `
            'use server';

            /*
             * Disabled while ServerCard refactor is in flight.
             * import { _szMerge } from '@csszyx/runtime';
             */

            export async function action() {
                return { ok: true };
            }
        `;
        expect(() => assertNoRSCBoundaryViolation(code, SERVER_FILE)).not.toThrow();
    });

    it('removes stale graph records when a watched server module is deleted', () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-rsc-'));
        try {
            const serverFile = path.join(tmp, 'deleted-page.tsx');
            fs.writeFileSync(
                serverFile,
                `
                    'use server';
                    import { _sz } from '@csszyx/runtime';
                `,
            );

            const record = createRSCModuleRecord(fs.readFileSync(serverFile, 'utf8'), serverFile);
            const records = new Map<string, RSCModuleRecord>([[record.id, record]]);

            expect(findRSCGraphViolation(records)).not.toBeNull();
            fs.unlinkSync(serverFile);
            expect(deleteRSCModuleRecord(records, serverFile)).toBe(true);
            expect(findRSCGraphViolation(records)).toBeNull();
        } finally {
            fs.rmSync(tmp, { force: true, recursive: true });
        }
    });

    it('memoises repeated module id normalisation lookups', () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-rsc-normalize-'));
        const realpathNative = vi.spyOn(fs.realpathSync, 'native');
        try {
            const serverFile = path.join(tmp, 'page.tsx');
            fs.writeFileSync(serverFile, "'use server';\nexport const action = () => null;");

            createRSCModuleRecord(fs.readFileSync(serverFile, 'utf8'), serverFile);
            createRSCModuleRecord(fs.readFileSync(serverFile, 'utf8'), serverFile);

            expect(realpathNative.mock.calls.filter(([id]) => id === serverFile)).toHaveLength(1);
        } finally {
            realpathNative.mockRestore();
            fs.rmSync(tmp, { force: true, recursive: true });
        }
    });

    it('memoises positive local module resolution and prunes it on delete', () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-rsc-resolve-'));
        try {
            const serverFile = path.join(tmp, 'page.tsx');
            const childFile = path.join(tmp, 'child.tsx');
            const source = "'use server';\nimport Child from './child';\nexport default Child;";
            fs.writeFileSync(serverFile, source);
            fs.writeFileSync(childFile, 'export default function Child() { return null; }');

            const first = createRSCModuleRecord(source, serverFile);
            const second = createRSCModuleRecord(source, serverFile);
            expect(first.imports).toEqual(second.imports);
            expect(first.imports).toHaveLength(1);

            fs.unlinkSync(childFile);
            expect(deleteRSCModuleRecord(new Map(), childFile)).toBe(false);
            expect(createRSCModuleRecord(source, serverFile).imports).toEqual([]);
        } finally {
            fs.rmSync(tmp, { force: true, recursive: true });
        }
    });
});

describe.each(['rust', 'wasm'] as const)(
    'the graph of a module the parser stops on, %s artifact',
    parser => {
        /**
         * A Flow page and a component that needs the runtime, on disk so the
         * record resolves the edge.
         *
         * @param imports - The page's import of `./Button`.
         * @returns The graph violation, if any.
         */
        function violationOf(imports: string): ReturnType<typeof findRSCGraphViolation> {
            const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-rsc-flow-'));
            try {
                const page = path.join(tmp, 'app', 'page.js');
                const button = path.join(tmp, 'app', 'Button.js');
                fs.mkdirSync(path.dirname(page));
                const pageSource = `// @flow\ntype Local = {| a: number |};\n${imports}\nexport default function Page() { return null; }\n`;
                const buttonSource =
                    "import { _sz } from '@csszyx/runtime';\nexport const Button = () => _sz({});\n";
                fs.writeFileSync(page, pageSource);
                fs.writeFileSync(button, buttonSource);
                const records = new Map<string, RSCModuleRecord>();
                for (const [file, source] of [
                    [page, pageSource],
                    [button, buttonSource],
                ] as const) {
                    const record = createRSCModuleRecord(source, file, parser);
                    records.set(record.id, record);
                }
                return findRSCGraphViolation(records);
            } finally {
                fs.rmSync(tmp, { force: true, recursive: true });
            }
        }

        it.each([
            ['an import', "import { Button } from './Button';"],
            ['a quoted import name', "import { 'Button' as B } from './Button';"],
            ['a default import named type', "import type, { Button } from './Button';"],
            [
                'a comment that spells a type-only one',
                "import B /* export type */ from './Button';",
            ],
        ])('follows %s that stands after the error', (_name, imports) => {
            expect(violationOf(imports)?.symbol).toBe('_sz');
        });

        it.each([
            ['a type-only import', "import type { Props } from './Button';"],
            ['a Flow typeof import', "import typeof B from './Button';"],
            ['a type-only re-export', "export type { Props } from './Button';"],
            [
                'a type-only import of a name that starts with export',
                "import type { exportProps } from './Button';",
            ],
        ])('does not follow %s, which the bundler erases', (_name, imports) => {
            expect(violationOf(imports)).toBeNull();
        });
    },
);

describe.each(['rust', 'wasm'] as const)(
    'a runtime import that is only text, %s artifact',
    parser => {
        const page = (body: string): string =>
            `${body}\nexport default function Page() { return null; }\n`;
        const PAGE = '/repo/app/page.tsx';

        it.each([
            ['a string', `const s = "import { _sz } from '@csszyx/runtime'";`],
            ['a template', "const s = `\nimport { _sz } from '@csszyx/runtime';\n`;"],
            ['JSX text', "const s = <pre>import x from '@csszyx/dynamic';</pre>;"],
            ['JSX text of a call', "const s = <pre>import('@csszyx/runtime')</pre>;"],
            ['a regular expression', "const s = /import { _sz } from '@csszyx\\/runtime'/;"],
            ['a string of a call', `const s = "import('@csszyx/runtime')";`],
        ])('is no violation in %s', (_name, body) => {
            expect(findRSCBoundaryViolation(page(body), PAGE, parser)).toBeNull();
            expect(createRSCModuleRecord(page(body), PAGE, parser).runtimeImports).toEqual([]);
        });

        it('is no violation beside a real import of an allowed name', () => {
            const code = page(
                `import { szr } from '@csszyx/runtime';\nconst s = "import { _sz } from '@csszyx/runtime'";`,
            );

            expect(findRSCBoundaryViolation(code, PAGE, parser)).toBeNull();
        });

        it.each([
            ['a named import', "import { _sz } from '@csszyx/runtime';", '_sz'],
            ['a renamed import', "import { _szMerge as m } from '@csszyx/runtime';", '_szMerge'],
            [
                'a clause over several lines',
                "import {\n  szr,\n  _sz2,\n} from '@csszyx/runtime';",
                '_sz2',
            ],
            ['a namespace', "import * as rt from '@csszyx/runtime';", '@csszyx/runtime'],
            ['a dynamic import', "const m = import('@csszyx/runtime');", '@csszyx/runtime'],
            [
                'a client-only entry',
                "import { dynamic } from '@csszyx/dynamic';",
                '@csszyx/dynamic',
            ],
            [
                'a side-effect import of a client-only entry',
                "import 'csszyx/browser';",
                'csszyx/browser',
            ],
            // `verbatimModuleSyntax` keeps this as `import {} from 'csszyx/browser'`.
            [
                'inline types from a client-only entry',
                "import { type B } from 'csszyx/browser';",
                'csszyx/browser',
            ],
            [
                'a client-only entry after a statement the parser stops on',
                "const x = = 1;\nimport { dynamic } from '@csszyx/dynamic';",
                '@csszyx/dynamic',
            ],
        ])('still stops on %s', (_name, body, symbol) => {
            expect(findRSCBoundaryViolation(page(body), PAGE, parser)?.symbol).toBe(symbol);
        });

        it.each([
            ['a re-export of the whole runtime', "export * from 'csszyx';"],
            ['a type-only import', "import type { SzInput } from '@csszyx/runtime';"],
            ['an allowed name', "import { szr } from '@csszyx/runtime';"],
        ])('stays quiet on %s', (_name, body) => {
            expect(findRSCBoundaryViolation(page(body), PAGE, parser)).toBeNull();
        });
    },
);
