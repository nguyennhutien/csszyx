/**
 * The variant table `dynamic()` reads reaches it from the build (ADR 0039):
 * a real Vite build over a dems-shaped stylesheet, whose bundle, run, writes
 * the rules the project's Tailwind writes. Then the file the other lanes
 * import, and what decides which module imports it.
 */
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { build as esbuildBuild } from 'esbuild';
import { build } from 'vite';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { loadNativeBinding } from '../../core/native/index.js';
import { writeMergeRegistration } from '../src/merge-registration.js';
import { prepareNextStylesheetFacts } from '../src/next-stylesheet-facts.js';
import { type NextTurboLoaderContext, runNextTurboLoader } from '../src/next-turbo-loader.js';
import { openProjectStyleModel } from '../src/project-style-model.js';
import { esbuildPlugin, vitePlugin } from '../src/unplugin.js';
import {
    createVariantTableModule,
    droppedVariantWarning,
    importVariantTableFile,
    importVariantTableModule,
    loadsCsszyxDynamic,
    projectVariantNames,
    variantTablePath,
    variantTableWriteWarning,
    writeVariantTableFile,
} from '../src/variant-table-file.js';
import { VARIANT_TABLE_VIRTUAL_ID } from '../src/virtual-modules.js';
import { tailwindProject } from './tailwind-project.js';

const tempDirs: string[] = [];

afterAll(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * A scratch project with these files.
 *
 * @param files - Relative path to text.
 * @returns Its root.
 */
function project(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'csszyx-variants-'));
    tempDirs.push(root);
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(join(root, file, '..'), { recursive: true });
        writeFileSync(join(root, file), text, 'utf8');
    }
    return root;
}

describe('a Vite build hands dynamic() the project variant table', () => {
    it('writes dems dark, its breakpoints and important as its Tailwind does', async () => {
        loadNativeBinding();
        const root = tailwindProject('csszyx-variants-build-', {
            'package.json': '{"name":"app","type":"module"}',
            'src/app.css': `@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/utilities.css" layer(utilities) important;
@custom-variant dark (&:where(.theme-dark, .theme-dark *));
@custom-variant w-hover (&:hover);
@theme inline { --breakpoint-*: initial; --breakpoint-tablet: 48rem; --breakpoint-1280: 80rem; }
`,
            'src/main.ts': `
import { generateCSSRule } from '@csszyx/dynamic/css-generator';
export const rules = ['dark:p-4', '1280:p-4', 'md:p-4', 'w-hover:p-4'].map(generateCSSRule);
`,
        });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await build({
            root,
            logLevel: 'silent',
            plugins: [
                vitePlugin({
                    build: { cache: false, scanCss: ['src/app.css'] },
                    production: { mangle: false },
                }),
            ],
            resolve: {
                alias: [
                    {
                        find: '@csszyx/dynamic/css-generator',
                        replacement: resolve(
                            import.meta.dirname,
                            '../../dynamic/src/css-generator.ts',
                        ),
                    },
                    {
                        find: '@csszyx/dynamic',
                        replacement: resolve(import.meta.dirname, '../../dynamic/src/index.ts'),
                    },
                ],
            },
            build: {
                minify: false,
                lib: { entry: join(root, 'src/main.ts'), formats: ['es'], fileName: 'bundle' },
                rollupOptions: { external: ['tailwindcss', 'react'] },
            },
        });
        const dist = join(root, 'dist');
        const entry = readdirSync(dist).find(file => file.startsWith('bundle')) as string;
        const { rules } = (await import(pathToFileURL(join(dist, entry)).href)) as {
            rules: string[];
        };

        // An `important` import into a layer: the rules go in that layer.
        expect(rules).toEqual([
            '@layer utilities { .dark\\:p-4:where(.theme-dark, .theme-dark *) { padding: calc(var(--spacing) * 4) !important } }',
            '@layer utilities { @media (width >= 80rem) { .\\31 280\\:p-4 { padding: calc(var(--spacing) * 4) !important } } }',
            // The project took `md` out, and `w-hover` is one a value could spell.
            '',
            '',
        ]);
        const warnings = warn.mock.calls.map(([line]) => String(line));
        warn.mockRestore();
        expect(warnings.filter(line => line.includes('`w-hover:`'))).toHaveLength(1);
    }, 60_000);
});

describe('a build whose root cannot resolve dynamic says so', () => {
    it('warns once when a module loads dynamic and the root resolves neither package', async () => {
        loadNativeBinding();
        const root = tailwindProject('csszyx-variants-unresolved-', {
            'package.json': '{"name":"app","type":"module"}',
            'src/app.css':
                '@import "tailwindcss";\n@custom-variant dark (&:where(.theme-dark, .theme-dark *));\n',
            'src/a.ts': "import { dynamic } from '@csszyx/dynamic';\nexport const a = dynamic;\n",
            'src/main.ts':
                "import { dynamic } from '@csszyx/dynamic';\nexport { a } from './a';\nexport const b = dynamic;\n",
        });
        // A shared package linked as source, say: the app root has neither.
        rmSync(join(root, 'node_modules/@csszyx/dynamic'));
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await build({
            root,
            logLevel: 'silent',
            plugins: [
                vitePlugin({
                    build: { cache: false, scanCss: ['src/app.css'] },
                    production: { mangle: false },
                }),
            ],
            resolve: {
                alias: [
                    {
                        find: '@csszyx/dynamic',
                        replacement: resolve(import.meta.dirname, '../../dynamic/src/index.ts'),
                    },
                ],
            },
            build: {
                minify: false,
                lib: { entry: join(root, 'src/main.ts'), formats: ['es'], fileName: 'bundle' },
                rollupOptions: { external: ['tailwindcss', 'react'] },
            },
        });
        const warnings = warn.mock.calls.map(([line]) => String(line));
        warn.mockRestore();

        expect(
            warnings.filter(line => line.includes('dynamic() keeps its default variants')),
        ).toHaveLength(1);
    }, 60_000);
});

describe('a build whose Tailwind roots write variants differently says so', () => {
    it('warns once that dynamic() keeps its default variants', async () => {
        loadNativeBinding();
        const root = tailwindProject('csszyx-variants-disputed-', {
            'package.json': '{"name":"app","type":"module"}',
            'src/a.css': '@import "tailwindcss";\n',
            'src/b.css':
                '@import "tailwindcss";\n@custom-variant dark (&:where(.theme-dark, .theme-dark *));\n',
            'src/main.ts':
                "import { dynamic } from '@csszyx/dynamic';\nexport const b = dynamic;\n",
        });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await build({
            root,
            logLevel: 'silent',
            plugins: [
                vitePlugin({
                    tailwindStylesheet: ['src/a.css', 'src/b.css'],
                    build: { cache: false },
                    production: { mangle: false },
                }),
            ],
            resolve: {
                alias: [
                    {
                        find: '@csszyx/dynamic',
                        replacement: resolve(import.meta.dirname, '../../dynamic/src/index.ts'),
                    },
                ],
            },
            build: {
                minify: false,
                lib: { entry: join(root, 'src/main.ts'), formats: ['es'], fileName: 'bundle' },
                rollupOptions: { external: ['tailwindcss', 'react'] },
            },
        });
        const warnings = warn.mock.calls.map(([line]) => String(line));
        warn.mockRestore();

        const disputed = warnings.filter(line => line.includes('write variants differently'));
        expect(disputed).toHaveLength(1);
        expect(disputed[0]).toContain('src/a.css, src/b.css');
    }, 60_000);

    it.each([
        [
            'roots that write variants differently',
            {
                'src/a.css': '@import "tailwindcss";\n',
                'src/b.css': '@import "tailwindcss" important;\n',
            },
            'write variants differently',
        ],
        [
            'a variant a value could spell',
            { 'src/a.css': '@import "tailwindcss";\n@custom-variant w-hover (&:hover);\n' },
            '`w-hover:`',
        ],
    ])(
        'says the warning for %s once, however often the model opens (TASK-13.90)',
        async (_, sheets, said) => {
            loadNativeBinding();
            const root = tailwindProject('csszyx-variants-reopen-', {
                'package.json': '{"name":"app","type":"module"}',
                ...sheets,
                'src/main.ts':
                    "import { dynamic } from '@csszyx/dynamic';\nexport const b = dynamic;\n",
            });
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            // One plugin, two builds: each opens the model, as each stylesheet
            // edit on a dev server does.
            const plugins = vitePlugin({
                tailwindStylesheet: Object.keys(sheets),
                build: { cache: false },
                production: { mangle: false },
            });
            for (let run = 0; run < 2; run++) {
                await build({
                    root,
                    logLevel: 'silent',
                    plugins,
                    resolve: {
                        alias: [
                            {
                                find: '@csszyx/dynamic',
                                replacement: resolve(
                                    import.meta.dirname,
                                    '../../dynamic/src/index.ts',
                                ),
                            },
                        ],
                    },
                    build: {
                        minify: false,
                        lib: {
                            entry: join(root, 'src/main.ts'),
                            formats: ['es'],
                            fileName: 'bundle',
                        },
                        rollupOptions: { external: ['tailwindcss', 'react'] },
                    },
                });
            }
            const warnings = warn.mock.calls.map(([line]) => String(line));
            warn.mockRestore();

            expect(warnings.filter(line => line.includes(said))).toHaveLength(1);
        },
        60_000,
    );
});

describe('the variant table module and file', () => {
    it('registers the table as a JSON literal, or nothing without one', () => {
        const table = {
            f: 1 as const,
            i: 0 as const,
            p: '',
            s: { x: [0, '', '\'");'] as [number, string, string] },
            g: {},
        };
        const root = project({ 'node_modules/@csszyx/dynamic/package.json': '{}' });
        const module_ = createVariantTableModule(table, root);

        expect(module_).toContain(`registerVariantTable(${JSON.stringify(table)});`);
        expect(createVariantTableModule(null, root)).not.toContain('registerVariantTable');
    });

    it('says what dynamic() reads when the file cannot be written, by who reads it', () => {
        // The build plugin imports only a file it wrote; Turbopack and jest
        // import whatever file is there.
        expect(variantTableWriteWarning('EISDIR', false)).toContain(
            "dynamic() keeps Tailwind's default variants instead of the project's",
        );
        expect(variantTableWriteWarning('EISDIR', true)).toContain(
            'reads the variants of the file an earlier run left there',
        );
    });

    it('imports registerVariantTable through the package the project installed', () => {
        const table = { f: 1 as const, i: 0 as const, p: '', s: {}, g: {} };
        const scoped = project({ 'node_modules/@csszyx/dynamic/package.json': '{}' });
        // A strict install of the umbrella alone: `@csszyx/dynamic` is not
        // reachable from the project, `csszyx/dynamic` is.
        const umbrella = project({ 'node_modules/csszyx/package.json': '{}', 'app/x.ts': '' });
        const neither = project({ 'src/a.ts': '' });

        expect(createVariantTableModule(table, scoped)).toContain(
            "import { registerVariantTable } from '@csszyx/dynamic';",
        );
        expect(createVariantTableModule(table, join(umbrella, 'app'))).toContain(
            "import { registerVariantTable } from 'csszyx/dynamic';",
        );
        // Nothing to import from: a module that registers nothing, not a
        // build that fails on an import it cannot resolve.
        expect(createVariantTableModule(table, neither)).not.toContain('import');
    });

    it('is imported by a module that loads @csszyx/dynamic in its code, not by one naming it in a string', () => {
        expect(loadsCsszyxDynamic("import { dynamic } from '@csszyx/dynamic';")).toBe(true);
        expect(loadsCsszyxDynamic('import { useSz } from "@csszyx/dynamic/react";')).toBe(true);
        expect(loadsCsszyxDynamic("export { dynamic } from 'csszyx/dynamic';")).toBe(true);
        expect(loadsCsszyxDynamic("// import '@csszyx/dynamic'\nconst a = 1;")).toBe(false);
        expect(loadsCsszyxDynamic("const s = `import '@csszyx/dynamic'`;")).toBe(false);
        expect(loadsCsszyxDynamic("import '@csszyx/dynamicx';")).toBe(false);

        const code = "'use client';\nimport { dynamic } from '@csszyx/dynamic';\n";
        const once = importVariantTableModule(code);
        expect(once).toBe(
            `'use client';\nimport '${VARIANT_TABLE_VIRTUAL_ID}';\nimport { dynamic } from '@csszyx/dynamic';\n`,
        );
        expect(importVariantTableModule(once as string)).toBeNull();
        expect(importVariantTableModule('const a = 1;')).toBeNull();
    });

    it('writes the file when it changed, and imports it once a build wrote it', () => {
        const root = project({ 'src/a.ts': '' });
        const from = join(root, 'src/a.ts');
        const code = "import { dynamic } from '@csszyx/dynamic';\n";

        expect(importVariantTableFile(code, from, root)).toBeNull();
        expect(writeVariantTableFile(root, null)).toBe(true);
        expect(writeVariantTableFile(root, null)).toBe(false);
        const imported = importVariantTableFile(code, from, root);
        expect(imported).toBe(`import "../.csszyx/variant-table.mjs";\n${code}`);
        expect(importVariantTableFile(imported as string, from, root)).toBeNull();
        // The file loads @csszyx/dynamic itself, and does not import itself.
        const file = variantTablePath(root);
        expect(importVariantTableFile(readFileSync(file, 'utf8'), file, root)).toBeNull();
    });

    it('imports it by a specifier written as a string literal, with a quote or a newline in the path (TASK-13.97)', () => {
        // A module outside the root, a linked package say, reaches the file
        // through the root's own directory names.
        // A backslash is TASK-1.3: the specifier turns it into a slash.
        const base = project({ "it's\nweb/package.json": '{}', 'lib/a.ts': '' });
        const root = join(base, "it's\nweb");
        const from = join(base, 'lib/a.ts');
        writeVariantTableFile(root, null);
        const imported = importVariantTableFile(
            "import '@csszyx/dynamic';\n",
            from,
            root,
        ) as string;
        const specifier = "../it's\nweb/.csszyx/variant-table.mjs";
        expect(imported.startsWith(`import ${JSON.stringify(specifier)};\n`)).toBe(true);
        expect(importVariantTableFile(imported, from, root)).toBeNull();
    });

    it('writes it through a fresh staging file, not one a link planted at a known name (TASK-13.97)', () => {
        const root = project({ 'victim.txt': 'kept' });
        const target = variantTablePath(root);
        mkdirSync(join(target, '..'), { recursive: true });
        symlinkSync(join(root, 'victim.txt'), `${target}.${process.pid}.tmp`);
        writeVariantTableFile(root, null);
        expect(readFileSync(join(root, 'victim.txt'), 'utf8')).toBe('kept');
        expect(readFileSync(target, 'utf8')).toContain('No variant table');
    });

    it('reports only the left-out variants the project stylesheets name', () => {
        const root = project({
            'a.css': '@custom-variant w-hover (&:hover);\n@theme { --breakpoint-text-big: 90rem; }',
        });
        const model = {
            entries: [{ file: join(root, 'a.css') }, { file: join(root, 'gone.css') }],
            imports: [],
        };

        expect(
            projectVariantNames(model, ['contrast-more', 'max-text-big', 'text-big', 'w-hover']),
        ).toEqual(['max-text-big', 'text-big', 'w-hover']);
        expect(projectVariantNames(model, [])).toEqual([]);
        expect(droppedVariantWarning(['w-hover'])).toContain('`w-hover:`');
    });

    it('takes a breakpoint only where it is declared, and reads a run with no colon in linear time', () => {
        const run = '--container-'.repeat(20_000);
        const root = project({
            'a.css': `@theme { --breakpoint-w-wide  : 90rem; }\n.x { width: var(--container-w-used); }\n${run}`,
        });
        const model = { entries: [{ file: join(root, 'a.css') }], imports: [] };

        const start = performance.now();
        expect(projectVariantNames(model, ['w-wide', 'w-used', '@w-used'])).toEqual(['w-wide']);
        // Quadratic on this run is seconds; linear is a few milliseconds.
        expect(performance.now() - start).toBeLessThan(500);
    });
});

describe('an esbuild build hands dynamic() the project variant table', () => {
    it('writes the dark the project set, not the default media query', async () => {
        loadNativeBinding();
        const root = tailwindProject('csszyx-variants-esbuild-', {
            'package.json': '{"name":"app","type":"module"}',
            'src/app.css': `@import "tailwindcss";
@custom-variant dark (&:where(.theme-dark, .theme-dark *));
`,
            'src/main.ts': `
import { generateCSSRule } from '@csszyx/dynamic/css-generator';
export const rule = generateCSSRule('dark:p-4');
`,
        });
        vi.spyOn(process, 'cwd').mockReturnValue(root);
        const outfile = join(root, 'dist/bundle.mjs');
        await esbuildBuild({
            absWorkingDir: root,
            entryPoints: ['src/main.ts'],
            outfile,
            bundle: true,
            format: 'esm',
            platform: 'node',
            logLevel: 'silent',
            external: ['tailwindcss', 'react'],
            alias: {
                '@csszyx/dynamic/css-generator': resolve(
                    import.meta.dirname,
                    '../../dynamic/src/css-generator.ts',
                ),
                '@csszyx/dynamic': resolve(import.meta.dirname, '../../dynamic/src/index.ts'),
            },
            plugins: [
                esbuildPlugin({
                    build: { cache: false, scanCss: ['src/app.css'] },
                    production: { mangle: false },
                }),
            ],
        });
        vi.restoreAllMocks();
        const { rule } = (await import(pathToFileURL(outfile).href)) as { rule: string };

        expect(rule).toBe(
            '.dark\\:p-4:where(.theme-dark, .theme-dark *) { padding: calc(var(--spacing) * 4) }',
        );
    }, 60_000);

    it('imports no file it could not write, and says so (TASK-13.87)', async () => {
        loadNativeBinding();
        const root = tailwindProject('csszyx-variants-esbuild-unwritten-', {
            'package.json': '{"name":"app","type":"module"}',
            'src/app.css': `@import "tailwindcss";
@custom-variant dark (&:where(.theme-dark, .theme-dark *));
`,
            'src/main.ts': `
import { generateCSSRule } from '@csszyx/dynamic/css-generator';
export const rule = generateCSSRule('dark:p-4');
`,
            // What takes the file's place: the write's rename fails on it.
            '.csszyx/variant-table.mjs/kept': '',
        });
        vi.spyOn(process, 'cwd').mockReturnValue(root);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const outfile = join(root, 'dist/bundle.mjs');
        await esbuildBuild({
            absWorkingDir: root,
            entryPoints: ['src/main.ts'],
            outfile,
            bundle: true,
            format: 'esm',
            platform: 'node',
            logLevel: 'silent',
            external: ['tailwindcss', 'react'],
            alias: {
                '@csszyx/dynamic/css-generator': resolve(
                    import.meta.dirname,
                    '../../dynamic/src/css-generator.ts',
                ),
                '@csszyx/dynamic': resolve(import.meta.dirname, '../../dynamic/src/index.ts'),
            },
            plugins: [
                esbuildPlugin({
                    build: { cache: false, scanCss: ['src/app.css'] },
                    production: { mangle: false },
                }),
            ],
        });
        const warnings = warn.mock.calls.map(([line]) => String(line));
        vi.restoreAllMocks();
        const { rule } = (await import(pathToFileURL(outfile).href)) as { rule: string };

        // The default table: the file in its place holds no table of this build.
        expect(rule).toMatch(/^@media \(prefers-color-scheme: dark\)/);
        const unwritten = warnings.filter(line => line.includes('.csszyx/variant-table.mjs'));
        expect(unwritten).toHaveLength(1);
        expect(unwritten[0]).toContain("keeps Tailwind's default variants");
        expect(readdirSync(join(root, '.csszyx')).filter(file => file.includes('.tmp'))).toEqual(
            [],
        );
    }, 60_000);

    it('reads no table while no module loads dynamic() (TASK-13.84)', async () => {
        loadNativeBinding();
        const root = tailwindProject('csszyx-variants-esbuild-unwanted-', {
            'package.json': '{"name":"app","type":"module"}',
            'src/app.css': '@import "tailwindcss";\n',
            'src/main.ts': 'export const answer = 42;\n',
        });
        vi.spyOn(process, 'cwd').mockReturnValue(root);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await esbuildBuild({
            absWorkingDir: root,
            entryPoints: ['src/main.ts'],
            outfile: join(root, 'dist/bundle.mjs'),
            bundle: true,
            format: 'esm',
            platform: 'node',
            logLevel: 'silent',
            plugins: [
                esbuildPlugin({
                    build: { cache: false, scanCss: ['src/app.css'] },
                    production: { mangle: false },
                }),
            ],
        });
        vi.restoreAllMocks();

        expect(existsSync(variantTablePath(root))).toBe(false);
    }, 60_000);
});

describe('the Next lanes read the table a Next command wrote', () => {
    it('writes it beside the merge table, and the Turbopack loader imports it', async () => {
        const root = tailwindProject('csszyx-variants-next-', {
            'package.json': '{ "name": "app" }\n',
            'app.css':
                '@import "tailwindcss";\n@custom-variant dark (&:where(.theme-dark, .theme-dark *));',
            'src/App.tsx':
                "import { dynamic } from '@csszyx/dynamic';\nexport const a = dynamic({ p: 4 });\n",
        });
        await prepareNextStylesheetFacts({ explicitRoot: root });
        const model = await openProjectStyleModel(root, [join(root, 'app.css')]);
        writeMergeRegistration({
            root,
            model,
            classes: [],
            authoredClasses: [],
            mergeLiterals: [],
        });

        const module_ = readFileSync(variantTablePath(root), 'utf8');
        expect(module_).toContain(':where(.theme-dark, .theme-dark *)');

        const filename = join(root, 'src/App.tsx');
        const dependencies: string[] = [];
        const result = runNextTurboLoader(
            readFileSync(filename, 'utf8'),
            {
                resourcePath: filename,
                rootContext: root,
                context: join(root, 'src'),
                mode: 'development',
                addDependency: (file: string) => {
                    dependencies.push(file);
                },
            } as NextTurboLoaderContext,
            {
                parserMode: 'auto',
                config: { mangleVars: false },
                writeOptions: { retryDelayMs: 0 },
            },
        );
        expect(result.code).toContain('import "../.csszyx/variant-table.mjs";');
        expect(dependencies).toContain(variantTablePath(root));
    }, 60_000);

    it('writes the merge table when the variant table cannot be written, and says which failed (TASK-13.82)', async () => {
        const root = tailwindProject('csszyx-variants-next-unwritten-', {
            'package.json': '{ "name": "app" }\n',
            'app.css': '@import "tailwindcss";',
            '.csszyx/variant-table.mjs/kept': '',
        });
        const model = await openProjectStyleModel(root, [join(root, 'app.css')]);
        const result = writeMergeRegistration({
            root,
            model,
            classes: [],
            authoredClasses: [],
            mergeLiterals: [],
        });

        expect(readFileSync(result.path, 'utf8')).toContain('registerUnserved');
        expect(result.variantTableError).toMatch(/^E[A-Z]+/);
        expect(readdirSync(join(root, '.csszyx')).filter(file => file.includes('.tmp'))).toEqual(
            [],
        );
    }, 60_000);

    it('writes the no-table module with no style model (TASK-13.98)', () => {
        const root = project({ 'package.json': '{ "name": "app" }\n' });
        const result = writeMergeRegistration({
            root,
            model: null,
            classes: [],
            authoredClasses: [],
            mergeLiterals: [],
        });

        expect(result.variantTableError).toBeNull();
        expect(readFileSync(variantTablePath(root), 'utf8')).toBe(
            createVariantTableModule(null, root),
        );
    });

    it('reads no table off a model with no compiled root (TASK-13.98)', async () => {
        const root = tailwindProject('csszyx-variants-no-root-', {
            'plain.css': '.a { color: red; }',
        });
        const model = await openProjectStyleModel(root, [join(root, 'plain.css')]);

        expect(model.variantTable()).toEqual({ table: null, dropped: [], disputed: false });
    }, 60_000);

    it('depends on the file before a Next command wrote it, so the module re-runs once it does', async () => {
        // `csszyx next watch` records the stylesheet facts before its first
        // write: a module lowered in that gap must still re-run on the write.
        const root = tailwindProject('csszyx-variants-next-early-', {
            'package.json': '{ "name": "app" }\n',
            'app.css': '@import "tailwindcss";',
            'src/App.tsx':
                "import { dynamic } from '@csszyx/dynamic';\nexport const a = dynamic({ p: 4 });\n",
        });
        await prepareNextStylesheetFacts({ explicitRoot: root });
        const filename = join(root, 'src/App.tsx');
        const dependencies: string[] = [];
        const result = runNextTurboLoader(
            readFileSync(filename, 'utf8'),
            {
                resourcePath: filename,
                rootContext: root,
                context: join(root, 'src'),
                mode: 'development',
                addDependency: (file: string) => {
                    dependencies.push(file);
                },
            } as NextTurboLoaderContext,
            {
                parserMode: 'auto',
                config: { mangleVars: false },
                writeOptions: { retryDelayMs: 0 },
            },
        );

        expect(result.code).not.toContain('variant-table.mjs');
        expect(dependencies).toContain(variantTablePath(root));

        // A module that never loads dynamic does not depend on the table.
        const plain = join(root, 'src/Plain.tsx');
        const plainDependencies: string[] = [];
        runNextTurboLoader(
            'export const b = 1;\n',
            {
                resourcePath: plain,
                rootContext: root,
                context: join(root, 'src'),
                mode: 'development',
                addDependency: (file: string) => {
                    plainDependencies.push(file);
                },
            } as NextTurboLoaderContext,
            {
                parserMode: 'auto',
                config: { mangleVars: false },
                writeOptions: { retryDelayMs: 0 },
            },
        );
        expect(plainDependencies).not.toContain(variantTablePath(root));
    }, 60_000);
});
