import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { transformNextSource } from '../src/next-source-transformer.js';
import { resolveTransformCacheDir } from '../src/transform-cache.js';
import { internalErrorMessage } from './helpers/internal-error.js';

const tempDirs: string[] = [];
const PLUGIN_VERSION = packageVersion('../package.json');
const COMPILER_VERSION = packageVersion('../../compiler/package.json');

afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

describe('Next source transformer', () => {
    function tempRoot(): string {
        const dir = mkdtempSync(join(tmpdir(), 'csszyx-next-transform-'));
        tempDirs.push(dir);
        return dir;
    }

    function input(overrides: Partial<Parameters<typeof transformNextSource>[0]> = {}) {
        return {
            source: 'const App=()=> <div sz={{ p: 4 }} />;',
            filename: '/repo/src/App.tsx',
            parserMode: 'wasm' as const,
            pluginVersion: PLUGIN_VERSION,
            compilerVersion: COMPILER_VERSION,
            ...overrides,
            // Every Next lane resolves the prefix before it transforms.
            compilerOptions: { classPrefix: null, ...overrides.compilerOptions },
        };
    }

    it("refuses to lower a module without the project's Tailwind prefix", () => {
        // Every Next lane resolves the prefix before it gets here; a caller that
        // did not is a lane csszyx forgot to wire, and a quiet default would
        // ship classes that style nothing.
        expect(() =>
            transformNextSource({
                source: 'const App=()=> <div sz={{ p: 4 }} />;',
                filename: '/repo/src/App.tsx',
                parserMode: 'wasm',
                pluginVersion: PLUGIN_VERSION,
                compilerVersion: COMPILER_VERSION,
            }),
        ).toThrow(
            expect.objectContaining({
                code: 'internal-error',
                message: internalErrorMessage(
                    'transformNextSource',
                    "a Next build asked the engine to transform a module before it read the project's Tailwind prefix",
                ),
            }),
        );
    });

    it('keys its cache on the prefix, so a prefix change is not served the old classes', () => {
        const cacheRoot = resolveTransformCacheDir(tempRoot());
        const plain = transformNextSource(input({ cacheRoot }));
        const prefixed = transformNextSource(
            input({ cacheRoot, compilerOptions: { classPrefix: 'tw' } }),
        );

        expect(plain.result.code).not.toContain('tw:');
        expect(prefixed.cacheStatus).not.toBe('hit');
        expect(prefixed.result.code).toContain('tw:p-4');
    });

    it('transforms static sz source and reuses cache entries', () => {
        const root = tempRoot();
        const cacheRoot = resolveTransformCacheDir(root);
        const first = transformNextSource(input({ cacheRoot }));
        const second = transformNextSource(input({ cacheRoot }));

        expect(first.cacheStatus).toBe('write');
        expect(first.producer).toBe('wasm');
        expect(first.result.code).toContain('className="p-4"');
        expect(second.cacheStatus).toBe('hit');
        expect(second.result.code).toBe(first.result.code);
    });

    it('returns an untransformed result for source without sz syntax', () => {
        const result = transformNextSource(
            input({
                source: 'const value = "p-4";',
                filename: '/repo/src/plain.ts',
            }),
        );

        expect(result.cacheStatus).toBe('disabled');
        expect(result.result.transformed).toBe(false);
        expect(result.result.code).toBe('const value = "p-4";');
    });

    it('caches the wasm artifact output on write and hits it on rerun', () => {
        const root = tempRoot();
        const cacheRoot = resolveTransformCacheDir(root);
        const first = transformNextSource(
            input({
                cacheRoot,
                source: '<div szRecover="csr" sz={{ p: 4 }} />;',
                filename: join(root, 'src/App.tsx'),
            }),
        );
        const rerun = transformNextSource(
            input({
                cacheRoot,
                source: '<div szRecover="csr" sz={{ p: 4 }} />;',
                filename: join(root, 'src/App.tsx'),
            }),
        );

        expect(first.producer).toBe('wasm');
        expect(first.cacheStatus).toBe('write');
        expect(first.result.code).toContain('className="p-4"');
        expect(rerun.cacheStatus).toBe('hit');
    });

    it('fails closed instead of passing through invalid source', () => {
        expect(() =>
            transformNextSource(
                input({
                    parserMode: 'wasm',
                    source: 'const App = <div sz={{ p: 4 }}',
                    compilerOptions: { classPrefix: null, rootDir: '/repo' },
                }),
            ),
        ).toThrow(
            expect.objectContaining({
                code: 'next-sz-untransformed',
                args: {},
                message:
                    '[csszyx] next-sz-untransformed: src/App.tsx\n' +
                    '  This module still holds `sz` syntax after the csszyx transform, so the build stops.\n' +
                    '  help: fix the warning reported for this file, such as a syntax error or an `ast-budget` warning for a file too large to transform; if this `sz` attribute is not the csszyx prop, such as a prop of a component from another library, rename it or leave this file out of the files csszyx reads.\n' +
                    '  docs: https://csszyx.com/e/next-sz-untransformed',
            }),
        );
    });

    // The fail-closed guard previously tripped on any `sz=` substring,
    // including comments and string literals. The tightened guard strips
    // line/block comments and string literals before the pattern match so
    // benign annotations and payloads do not cause spurious failures.
    it('does not fail closed when sz= appears only inside a line comment', () => {
        const result = transformNextSource(
            input({
                parserMode: 'wasm',
                source: '// TODO: replace inline sz={{ p: 4 }} with a hook\nexport const X = 1;\n',
                filename: '/repo/src/CommentOnly.tsx',
            }),
        );

        expect(result.result.transformed).toBe(false);
        expect(result.result.code).toContain('// TODO');
    });

    it('does not fail closed when sz: appears only inside a block comment', () => {
        const result = transformNextSource(
            input({
                parserMode: 'wasm',
                source: '/* future: sz: { p: 4 } */\nexport const Y = 2;\n',
                filename: '/repo/src/BlockOnly.tsx',
            }),
        );

        expect(result.result.transformed).toBe(false);
        expect(result.result.code).toContain('/* future:');
    });

    it('does not fail closed when sz= appears only inside a string literal', () => {
        const result = transformNextSource(
            input({
                parserMode: 'wasm',
                source: 'export const Z = "sample text sz={{ p: 4 }} not real";\n',
                filename: '/repo/src/StringOnly.tsx',
            }),
        );

        expect(result.result.transformed).toBe(false);
        expect(result.result.code).toContain('sample text');
    });

    it('does not fail closed when sz= appears only inside a regex literal', () => {
        const result = transformNextSource(
            input({
                parserMode: 'wasm',
                source: 'export const hasSzText = /sz={{ p: 4 }}/.test(input);\n',
                filename: '/repo/src/RegexOnly.ts',
            }),
        );

        expect(result.result.transformed).toBe(false);
        expect(result.result.code).toContain('/sz=');
    });

    it('still fails closed when a regex literal appears before real sz syntax', () => {
        expect(() =>
            transformNextSource(
                input({
                    parserMode: 'wasm',
                    source: 'const marker = /sz=/;\nconst App = <div sz={{ p: 4 }}',
                }),
            ),
        ).toThrow(/^\[csszyx\] next-sz-untransformed: \/repo\/src\/App\.tsx\n/);
    });
    // The guard asks the question the transform's own gate asks: is there an
    // `sz` JSX attribute (JSX_SZ_ATTRIBUTE, held to the engine's reading by
    // jsx-attribute-cases.json). A name `sz` that is not that attribute is
    // the author's own and has to build.
    describe.each(['wasm', 'rust'] as const)(
        'a module whose sz is not the sz prop (%s)',
        parserMode => {
            it.each([
                ['a variable', 'const sz = 12;\nexport const A = () => <p>{sz}</p>;\n'],
                [
                    'an attribute ending in sz',
                    'export const A = (x: string) => <div data-sz={x} />;\n',
                ],
                ['an object key', 'export const sizes = { sz: { sm: 1 } };\n'],
            ])('builds with %s', (_, source) => {
                const result = transformNextSource(input({ parserMode, source }));

                expect(result.result.code).toBe(source);
            });
        },
    );

    describe.each(['wasm', 'rust'] as const)(
        'an sz attribute the engine could not read (%s)',
        parserMode => {
            it.each([
                ['a string value', 'const App = <div sz="p-4"'],
                ['spaces around =', 'const App = <div sz = {{ p: 4 }}'],
                ['inside a template placeholder', 'const t = `${<div sz={{ p: 4 }}}`'],
            ])('still stops the build on %s', (_, source) => {
                expect(() => transformNextSource(input({ parserMode, source }))).toThrow(
                    /^\[csszyx\] next-sz-untransformed: /,
                );
            });
        },
    );

    // The guard stops a module only when two readers agree: the engine handed
    // it back unchanged because it could not read it (`parse-error`,
    // `nesting-depth`, `ast-budget`), and the text holds an `sz` attribute in
    // code. Either alone can be wrong.
    describe.each(['wasm', 'rust'] as const)('the two signals (%s)', parserMode => {
        const nested = `export const d = ${'['.repeat(70)}${']'.repeat(70)};\n`;

        it('builds a module the engine read in full whose text only looks like an attribute', () => {
            // A backtick in JSX text opens a template for the lexer, so the
            // `sz` inside the real template reads as code. Next builds it.
            const source =
                'export const A = () => <p>a`b</p>;\nexport const t = `<i sz={{ p: 4 }} />`;\n';
            const { result } = transformNextSource(input({ parserMode, source }));

            expect(result.code).toBe(source);
            expect(result.issues).toEqual([]);
        });

        it('stops a module over the AST budget that holds an sz attribute', () => {
            expect(() =>
                transformNextSource(
                    input({
                        parserMode,
                        compilerOptions: { classPrefix: null, astBudget: 1 },
                        // A dynamic value takes the parser path; a static
                        // object is read without a parse and no budget applies.
                        source: 'export const A = ({ x }) => <div sz={{ w: x }} />;\n',
                    }),
                ),
            ).toThrow(/^\[csszyx\] next-sz-untransformed: /);
        });

        it('stops a module nested past the limit that holds an sz attribute', () => {
            expect(() =>
                transformNextSource(
                    input({
                        parserMode,
                        source: `${nested}export const A = () => <div sz={{ p: 4 }} />;\n`,
                    }),
                ),
            ).toThrow(/^\[csszyx\] next-sz-untransformed: /);
        });

        it('builds a nested module whose only sz is in a string, and keeps the issue', () => {
            const source = `${nested}export const s = '<i sz={{ p: 4 }} />';\n`;
            const { result } = transformNextSource(input({ parserMode, source }));

            expect(result.code).toBe(source);
            expect(result.issues?.map(issue => issue.code)).toEqual(['nesting-depth']);
        });

        // The lexer reads the `/` of `</b>` as a regular expression, so it
        // misses the attribute after it. The engine's issue still names the
        // file, so the miss is printed, not silent.
        it('keeps the issue when the lexer misses an attribute after a closing tag', () => {
            const source = `${nested}export const A = () => <p><b>Hi</b> <i sz={{ p: 4 }}>x</i></p>;\n`;
            const { result } = transformNextSource(input({ parserMode, source }));

            expect(result.issues?.map(issue => issue.code)).toEqual(['nesting-depth']);
        });
    });

    it('will not serve a file the output built against a different table', () => {
        // The registry slice a file compiled against is part of its identity.
        // Sharing one key across two tables serves an importer the output built
        // from the value its provider used to have — the failure this lane
        // refused to risk before it resolved anything at all.
        const root = tempRoot();
        const cacheRoot = resolveTransformCacheDir(root, '.csszyx/cache');
        const source = "import { rowSz } from './styles';\nconst A=()=> <div sz={{ p: 4 }} />;";
        const against = (table: unknown) => ({
            ...input({ source }),
            cacheRoot,
            compilerOptions: { classPrefix: null, crossModuleStatics: table },
        });
        const table = { './styles': { rowSz: { base: { p: 1 } } } };

        // Warm it, then prove the cache is live for an identical call — without
        // this the misses below would prove nothing.
        transformNextSource(against(table));
        expect(transformNextSource(against(table)).cacheStatus).toBe('hit');

        // Same source, same everything else. Only the table differs.
        expect(
            transformNextSource(against({ './styles': { rowSz: { base: { p: 2 } } } })).cacheStatus,
        ).not.toBe('hit');

        // And a run with no table at all is a third identity, not the first.
        expect(transformNextSource({ ...input({ source }), cacheRoot }).cacheStatus).not.toBe(
            'hit',
        );
    });
});

function packageVersion(packageJsonPath: string): string {
    const packageJson = JSON.parse(
        readFileSync(new URL(packageJsonPath, import.meta.url), 'utf8'),
    ) as { version: string };
    return packageJson.version;
}
