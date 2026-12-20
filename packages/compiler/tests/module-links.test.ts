/**
 * Module links through both artifacts of the engine.
 *
 * The rules themselves are pinned by the Rust unit tests beside the scan; this
 * suite asks the question those cannot: whether the napi and wasm boundaries
 * hand the same answer to JavaScript.
 */
import { describe, expect, it } from 'vitest';

import { LINK_SCANNERS } from './engine-parity-harness.js';

describe.each(LINK_SCANNERS)('the %s artifact', (_name, scan) => {
    it('reads the stylesheets a module requests, statically or through import()', () => {
        const [links] = scan([
            {
                filename: '/p/main.tsx',
                source: "import '@workspace/ui/globals.css';\nimport url from './a.css?url';\nconst lazy = () => import('./lazy.css');\n// import './commented.css';\n",
            },
        ]);

        expect(links?.cssImports).toEqual([
            '@workspace/ui/globals.css',
            './a.css?url',
            './lazy.css',
        ]);
    });

    it('decodes an escaped static stylesheet specifier before classifying it', () => {
        const [links] = scan([
            { filename: '/p/main.tsx', source: String.raw`import './theme\u002ecss';` },
        ]);

        expect(links?.cssImports).toEqual(['./theme.css']);
    });

    it('decodes an escaped dynamic stylesheet specifier before classifying it', () => {
        const [links] = scan([
            {
                filename: '/p/main.tsx',
                source: String.raw`const load = () => import('./theme\u002ecss?inline');`,
            },
        ]);

        expect(links?.cssImports).toEqual(['./theme.css?inline']);
    });

    it('reads a re-export as a link to the provider', () => {
        const [links] = scan([
            { filename: '/p/index.ts', source: "import card from './styles';\nexport { card };" },
        ]);

        expect(links?.forwards).toEqual([
            { exportName: 'card', importedName: 'default', specifier: './styles' },
        ]);
    });

    it('keeps a generated barrel in statement order', () => {
        const count = 2_048;
        const source = Array.from(
            { length: count },
            (_, index) => `export { x${index} as public${index} } from './m${index}';`,
        ).join('\n');
        const [links] = scan([{ filename: '/p/index.ts', source }]);

        expect(links?.forwards).toHaveLength(count);
        expect(links?.forwards[0]).toEqual({
            exportName: 'public0',
            importedName: 'x0',
            specifier: './m0',
        });
        expect(links?.forwards.at(-1)).toEqual({
            exportName: `public${count - 1}`,
            importedName: `x${count - 1}`,
            specifier: `./m${count - 1}`,
        });
    });

    it('answers one entry per module, in input order', () => {
        const result = scan([
            { filename: '/p/a.ts', source: "import './a.css';" },
            { filename: '/p/b.ts', source: 'export const b = 1;' },
            { filename: '/p/c.ts', source: "export { c } from './c';" },
        ]);

        // The answers a query did not ask for come back empty.
        const unasked = {
            moduleSyntax: false,
            loads: [],
            styleCss: [],
            styleMarkup: [],
            parseFailed: false,
        };
        expect(result).toEqual([
            { cssImports: ['./a.css'], forwards: [], registryEntries: [], ...unasked },
            { cssImports: [], forwards: [], registryEntries: [], ...unasked },
            {
                cssImports: [],
                forwards: [{ exportName: 'c', importedName: 'c', specifier: './c' }],
                registryEntries: [],
                ...unasked,
            },
        ]);
    });

    it('reads registry entries only when the query asks', () => {
        // A stylesheet or forward scan does not pay for the evaluation.
        const files = [{ filename: '/p/s.ts', source: 'export const card = { p: 4 };' }];
        expect(scan(files)[0]?.registryEntries).toEqual([]);
        expect(scan(files, { registryEntries: true })[0]?.registryEntries).toEqual([
            { kind: 'sz-object', exportName: 'card', value: { p: 4 } },
        ]);
    });

    // The module facts and style texts come from the parse, so text that only
    // looks like a statement or a selector boundary decides nothing.
    it('reads the module format from code alone', () => {
        const formats = scan(
            [
                "/*\nexport * from 'a';\n*/\nrequire('a');",
                'import(`a`).then(() => `${import.meta.url}`);',
                "const r = /'/;\nexport const a = r;",
            ].map((source, index) => ({ filename: `/p/m${index}.js`, source })),
            { moduleFacts: true },
        ).map(links => links.moduleSyntax);

        expect(formats).toEqual([false, true, true]);
    });

    // Both TypeScript statements make the file a module to its compiler.
    it('reads a TypeScript `import =` or `export =` as module syntax', () => {
        const formats = scan(
            ["import fs = require('fs');\nfs.readFileSync;", 'const a = 1;\nexport = a;'].map(
                (source, index) => ({ filename: `/p/m${index}.ts`, source }),
            ),
            { moduleFacts: true },
        ).map(links => links.moduleSyntax);

        expect(formats).toEqual([true, true]);
    });

    it('lists every module a source loads, with the name it reads', () => {
        const [links] = scan(
            [
                {
                    filename: '/p/m.js',
                    source: "import { szr } from '@csszyx/runtime';\nexport * from 'csszyx';\nrequire('r');\nimport('q');\n// require('no');",
                },
            ],
            { moduleFacts: true },
        );

        expect(links?.loads).toEqual([
            { specifier: '@csszyx/runtime', name: 'szr' },
            { specifier: 'csszyx', reexport: true },
            { specifier: 'r' },
            { specifier: 'q' },
        ]);
    });

    it('marks a re-export, which binds nothing in the module', () => {
        const [links] = scan(
            [
                {
                    filename: '/p/m.ts',
                    source: "import * as ns from 'n';\nexport { b } from 'r';\nexport * from 's';",
                },
            ],
            { moduleFacts: true },
        );

        expect(links?.loads).toEqual([
            { specifier: 'n' },
            { specifier: 'r', name: 'b', reexport: true },
            { specifier: 's', reexport: true },
        ]);
    });

    it('marks a statement that names nothing as a bare load', () => {
        const [links] = scan(
            [
                {
                    filename: '/p/m.ts',
                    source: "import './a';\nimport {} from './b';\nexport {} from './c';\nimport { type T } from './d';\nimport { e } from './e';",
                },
            ],
            { moduleFacts: true },
        );

        expect(links?.loads).toEqual([
            { specifier: './e', name: 'e' },
            { specifier: './a', bare: true },
            { specifier: './b', bare: true },
            { specifier: './c', bare: true },
            { specifier: './d', bare: true },
        ]);
    });

    it('reads every string inside a style element, escapes decoded', () => {
        const [links] = scan(
            [
                {
                    filename: '/p/a.tsx',
                    source: `export const A = () => <><style>{/'/.test("'") && '[class~="pb-[2px]"] {}'}</style>
<style>{'.pb-2 {}'}</style></>;
const page = '<style>.c {}</style>';`,
                },
            ],
            { styleTexts: true },
        );

        expect(links?.styleCss).toEqual(["'", '[class~="pb-[2px]"] {}', '.pb-2 {}']);
        expect(links?.styleMarkup).toEqual(['<style>.c {}</style>']);
    });

    it('reads the loads a call, a template or an import-equals spells, and none a type spells', () => {
        const [typed, called, escaped] = scan(
            [
                {
                    filename: '/p/a.ts',
                    source: "import type { szr } from 'r';\nexport type * from 'q';\nimport t = require('t');\n",
                },
                { filename: '/p/b.js', source: 'require(`r`);\nimport(`q`);\n' },
                { filename: '/p/c.js', source: "import('@csszyx\\/runtime');\n" },
            ],
            { moduleFacts: true },
        );

        expect(typed?.loads).toEqual([{ specifier: 't' }]);
        expect(called?.loads).toEqual([{ specifier: 'r' }, { specifier: 'q' }]);
        // The specifier a module resolves, its escapes decoded.
        expect(escaped?.loads).toEqual([{ specifier: '@csszyx/runtime' }]);
    });

    it('says when the parse stopped on a syntax error', () => {
        const source = "import type { A } from './a';\n";
        const [js, ts] = scan(
            [
                { filename: '/p/a.js', source },
                { filename: '/p/a.ts', source },
            ],
            { moduleFacts: true },
        );

        expect(js?.parseFailed).toBe(true);
        expect(ts?.parseFailed).toBe(false);
    });

    // The transform leaves a module nested past its limit unparsed, because
    // the recursive parser overflows the stack well before a bundler does on
    // native (SIGSEGV from about 9,000 objects) and throws on wasm from
    // about 1,000. The link scan reads it the same way: no tree.
    it.each([65, 20_000])('leaves a module nested %i deep unparsed', depth => {
        const nested = `${'{a:'.repeat(depth)}1${'}'.repeat(depth)}`;
        const source = `import './a.css';\nexport { b } from './b';\nexport const data = ${nested};\n`;
        const [links] = scan([{ filename: '/p/deep.tsx', source }], {
            moduleFacts: true,
            registryEntries: true,
            styleTexts: true,
        });

        expect(links).toEqual({
            cssImports: [],
            forwards: [],
            registryEntries: [],
            moduleSyntax: false,
            loads: [],
            styleCss: [],
            styleMarkup: [],
            parseFailed: true,
        });
    });

    it('parses a module nested exactly to the limit', () => {
        const source = `import './a.css';\nexport const data = ${'['.repeat(64)}${']'.repeat(64)};\n`;
        const [links] = scan([{ filename: '/p/edge.tsx', source }], { moduleFacts: true });

        expect(links?.parseFailed).toBe(false);
        expect(links?.cssImports).toEqual(['./a.css']);
    });

    it('reads JSX in a plain JavaScript file, as the transform does', () => {
        const [links] = scan(
            [{ filename: '/p/a.js', source: "export const A = () => <style>{'.a {}'}</style>;" }],
            { styleTexts: true },
        );

        expect(links?.styleCss).toEqual(['.a {}']);
    });

    // A batch past one run's length goes in several calls on wasm; every file
    // is still answered once, in order.
    it('answers a batch longer than one run, in order', () => {
        const padding = `// ${'x'.repeat(5 << 20)}\n`;
        const files = ['a', 'b', 'c'].map(name => ({
            filename: `/p/${name}.ts`,
            source: `${padding}import './${name}.css';\n`,
        }));
        expect(scan(files).map(links => links.cssImports)).toEqual([
            ['./a.css'],
            ['./b.css'],
            ['./c.css'],
        ]);
    });
});
