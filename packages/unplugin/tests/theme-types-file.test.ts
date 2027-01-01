/**
 * `build.themeTypes`: the theme's types in a file of the project's own, so a
 * fresh clone types its breakpoints before its first build.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compiler, Stats } from 'webpack';

import { parseThemeBlocks } from '../src/theme-scanner.js';
import { saveThemeTypes } from '../src/theme-type-writer.js';
import { vitePlugin } from '../src/unplugin.js';
import webpackPlugin from '../src/webpack.js';

const TYPES = 'src/csszyx-theme.d.ts';
const hookContext = { warn() {}, error() {} };
const roots: string[] = [];

/**
 * Write a project to a temporary folder.
 *
 * @param files - Text by path relative to the project.
 * @returns The project root.
 */
function project(files: Record<string, string>): string {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-theme-types-')));
    roots.push(root);
    for (const [file, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
    }
    return root;
}

/**
 * Call one hook of the Vite plugin list.
 *
 * @param plugins - The plugins `vitePlugin` returns.
 * @param hookName - The hook to call.
 * @param args - What Vite passes to it.
 */
async function invokeHook(
    plugins: ReturnType<typeof vitePlugin>,
    hookName: string,
    ...args: unknown[]
): Promise<void> {
    const plugin = plugins.find(candidate => hookName in (candidate as object));
    const hook = (plugin as unknown as Record<string, unknown>)[hookName];
    const handler = typeof hook === 'function' ? hook : (hook as { handler: unknown }).handler;
    await (handler as (...hookArgs: unknown[]) => unknown).apply(hookContext, args);
}

const read = (root: string, file = TYPES): string => fs.readFileSync(path.join(root, file), 'utf8');
const server = (root: string): unknown => ({
    config: { root },
    watcher: { emit() {} },
    ws: { send() {} },
    moduleGraph: { getModuleById: () => null, invalidateModule() {} },
});

afterEach(() => {
    vi.restoreAllMocks();
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('build.themeTypes on Vite', () => {
    it('writes every stylesheet of the project, a `compileSources` package included', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const root = project({
            'web/src/app.css': '@theme { --color-brand: #f00; }',
            'web/tsconfig.json': '{ "include": ["src"] }',
            'ui/theme.css': '@theme { --breakpoint-desktop-sm: 62rem; }',
            'ui/Box.tsx': 'export const Box = () => <div sz={{ p: 4 }} />;',
        });
        const web = path.join(root, 'web');
        await invokeHook(
            vitePlugin({ compileSources: ['../ui'], build: { themeTypes: TYPES, cache: false } }),
            'configResolved',
            { root: web, command: 'build' },
        );

        const types = read(web);
        expect(types).toContain("colors: 'brand';");
        expect(types).toContain("'desktop-sm'?: SzProps;");
        // What the committed file says is the same on every machine.
        expect(types).toContain('// Source: ../ui/theme.css, src/app.css\n');
        expect(types).not.toContain(root);
        expect(types).not.toMatch(/Updated|\d{4}-\d\d-\d\d/);
        expect(fs.existsSync(path.join(web, '.csszyx/theme.d.ts'))).toBe(false);
        expect(warn.mock.calls.join('\n')).not.toContain('theme-');
    });

    it('takes the stylesheets `scanCss` lists when it is set', async () => {
        const root = project({
            'src/a.css': '@theme { --color-listed: #f00; }',
            'src/b.css': '@theme { --color-other: #0f0; }',
        });
        await invokeHook(
            vitePlugin({ build: { scanCss: 'src/a.css', themeTypes: TYPES, cache: false } }),
            'configResolved',
            { root, command: 'build' },
        );
        expect(read(root)).toContain("colors: 'listed';");
        expect(fs.existsSync(path.join(root, '.csszyx/theme.d.ts'))).toBe(false);
    });

    it.each([
        ['every stylesheet', {}],
        ['the stylesheets `scanCss` lists', { scanCss: 'src/app.css' }],
    ])(
        'follows a breakpoint added, renamed and removed in a dev server on %s',
        async (_name, build) => {
            const root = project({ 'src/app.css': '@theme { --color-brand: #f00; }' });
            const css = path.join(root, 'src/app.css');
            const plugins = vitePlugin({ build: { ...build, themeTypes: TYPES, cache: false } });
            await invokeHook(plugins, 'configResolved', { root, command: 'serve' });
            expect(read(root)).not.toContain('VariantModifiers');

            const edit = async (text: string): Promise<string> => {
                fs.writeFileSync(css, text);
                await invokeHook(plugins, 'hotUpdate', {
                    file: css,
                    server: server(root),
                    modules: [],
                });
                return read(root);
            };
            expect(await edit('@theme { --breakpoint-tablet: 48rem; }')).toContain(
                'tablet?: SzProps;',
            );
            const renamed = await edit('@theme { --breakpoint-pad: 48rem; }');
            expect(renamed).toContain('pad?: SzProps;');
            expect(renamed).not.toContain('tablet');
            expect(await edit('@theme { --color-brand: #f00; }')).not.toContain('VariantModifiers');
            // No token at all, as in the middle of an edit: the file stays.
            expect(await edit('.a { color: red; }')).toContain("colors: 'brand';");
        },
    );

    it('follows an edit, and a deleted stylesheet, in `vite build --watch`', async () => {
        const root = project({
            'src/app.css': '@theme { --color-brand: #f00; }',
            'src/sizes.css': '@theme { --breakpoint-tablet: 48rem; }',
        });
        const css = path.join(root, 'src/app.css');
        const sizes = path.join(root, 'src/sizes.css');
        const plugins = vitePlugin({ build: { themeTypes: TYPES, cache: false } });
        await invokeHook(plugins, 'configResolved', {
            root,
            command: 'build',
            build: { watch: {} },
        });
        expect(read(root)).toContain("colors: 'brand';");

        fs.writeFileSync(css, '@theme { --color-accent: #f00; }');
        await invokeHook(plugins, 'watchChange', css, { event: 'update' });
        expect(read(root)).toContain("colors: 'accent';");
        expect(read(root)).toContain('tablet?: SzProps;');

        fs.rmSync(sizes);
        await invokeHook(plugins, 'watchChange', sizes, { event: 'delete' });
        expect(read(root)).not.toContain('tablet');
    });

    it('keeps the file when no stylesheet declares a theme, as in the middle of a rename', async () => {
        const root = project({ 'src/app.css': '@theme { --breakpoint-tablet: 48rem; }' });
        const css = path.join(root, 'src/app.css');
        const plugins = vitePlugin({ build: { themeTypes: TYPES, cache: false } });
        await invokeHook(plugins, 'configResolved', { root, command: 'serve' });
        const before = read(root);
        fs.rmSync(css);
        await invokeHook(plugins, 'hotUpdate', { file: css, server: server(root), modules: [] });
        expect(read(root)).toBe(before);
    });

    it.each([
        ['the walk finds', { themeTypes: TYPES, cache: false }],
        ['`scanCss` lists', { scanCss: 'src/app.css', themeTypes: TYPES, cache: false }],
    ])('empties the file in a build once the stylesheets %s have no theme', async (_, build) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const css = '@import "tailwindcss";';
        const root = project({
            'src/app.css': `${css} @theme { --color-brand: #f00; --breakpoint-tablet: 48rem; }`,
        });
        const resolve = (config: object): Promise<void> =>
            invokeHook(vitePlugin({ build }), 'configResolved', {
                root,
                command: 'build',
                ...config,
            });
        await resolve({});
        const before = read(root);
        expect(before).toContain('tablet?: SzProps;');

        fs.writeFileSync(path.join(root, 'src/app.css'), css);
        // A watch may be in the middle of an edit.
        await resolve({ build: { watch: {} } });
        expect(read(root)).toBe(before);
        await resolve({});
        expect(read(root)).not.toMatch(/tablet|brand/);
        expect(read(root)).toContain('interface CustomTheme {');

        // No theme and no file: none is written.
        fs.rmSync(path.join(root, TYPES));
        await resolve({});
        expect(fs.existsSync(path.join(root, TYPES))).toBe(false);
    });

    it('leaves a file of its own alone when the project has no theme', async () => {
        const root = project({ 'src/app.css': 'a { color: red }', [TYPES]: 'export {};\n' });
        await invokeHook(
            vitePlugin({ build: { themeTypes: TYPES, cache: false } }),
            'configResolved',
            { root, command: 'build' },
        );
        expect(read(root)).toBe('export {};\n');
    });

    it('writes nothing into the source tree when the option is not set', async () => {
        const root = project({ 'src/app.css': '@theme { --breakpoint-tablet: 48rem; }' });
        await invokeHook(vitePlugin({ build: { cache: false } }), 'configResolved', {
            root,
            command: 'build',
        });
        expect(fs.readdirSync(path.join(root, 'src'))).toEqual(['app.css']);
        expect(fs.existsSync(path.join(root, '.csszyx/theme.d.ts'))).toBe(false);
    });
});

describe('saveThemeTypes', () => {
    const theme = parseThemeBlocks(
        '@theme { --color-brand: #f00; --color-brand-dark: #a00; --breakpoint-4k: 160rem; --breakpoint-tablet: 48rem; }',
    );
    const save = (root: string, themeTypes: string | undefined = TYPES) =>
        saveThemeTypes({
            rootDir: root,
            theme,
            sourceFiles: [path.join(root, 'a.css')],
            themeTypes,
        });

    it('leaves a file whose types did not change, whoever formatted it', () => {
        const root = project({ 'src/main.ts': '' });
        expect(save(root)).toBeNull();
        const written = read(root);

        // What Biome and Prettier make of it: a union on its own lines, other
        // quotes, other indents, quoted keys, no semicolons.
        for (const formatted of [
            written
                .replace(
                    "colors: 'brand' | 'brand-dark';",
                    "colors:\n  | 'brand'\n  | 'brand-dark';",
                )
                .replaceAll("'", '"'),
            written.replaceAll('    ', '\t').replace('tablet?', "'tablet'?").replaceAll(';', ''),
            written.replaceAll('\n', '\r\n'),
        ]) {
            fs.writeFileSync(path.join(root, TYPES), formatted);
            expect(save(root)).toBeNull();
            expect(read(root)).toBe(formatted);
        }
    });

    it('rewrites a file whose names differ only where a formatter could not', () => {
        const root = project({ 'src/main.ts': '' });
        save(root);
        const written = read(root);
        const joined = written.replace("'brand' | 'brand-dark'", "'brandbrand-dark'");
        fs.writeFileSync(path.join(root, TYPES), joined);
        expect(save(root)).toBeNull();
        expect(read(root)).toBe(written);
    });

    it('writes what a formatter keeps: no empty export beside an import', () => {
        const root = project({ 'src/main.ts': '' });
        save(root);
        expect(read(root)).toContain("import type { SzProps } from '@csszyx/compiler';");
        expect(read(root)).not.toContain('export {}');
        // A file without an import needs it, or it is a script and replaces the module.
        saveThemeTypes({
            rootDir: root,
            theme: parseThemeBlocks('@theme { --color-brand: #f00; }'),
            sourceFiles: [],
            themeTypes: TYPES,
        });
        expect(read(root)).toContain('\nexport {};\n');
    });

    it('removes the default file it wrote before the project named one', () => {
        const root = project({ 'src/main.ts': '' });
        saveThemeTypes({ rootDir: root, theme, sourceFiles: [] });
        const old = path.join(root, '.csszyx/theme.d.ts');
        const inDefaultFolder = (): string[] => fs.readdirSync(path.join(root, '.csszyx'));
        expect(inDefaultFolder()).toContain('theme.d.ts');
        expect(save(root)).toBeNull();
        expect(inDefaultFolder()).not.toContain('theme.d.ts');

        // The same when the named file is already right, and never a file of the project's own.
        fs.writeFileSync(old, '// Auto-generated by csszyx theme-scanner — DO NOT EDIT\n');
        expect(save(root)).toBeNull();
        expect(inDefaultFolder()).not.toContain('theme.d.ts');
        fs.writeFileSync(old, 'export {};\n');
        expect(save(root)).toBeNull();
        expect(read(root, '.csszyx/theme.d.ts')).toBe('export {};\n');
    });

    it('keeps the default file when the project names it through a linked folder', () => {
        const root = project({ 'src/main.ts': '', '.csszyx/.keep': '' });
        fs.symlinkSync('../.csszyx', path.join(root, 'src/gen'));
        expect(save(root, 'src/gen/theme.d.ts')).toBeNull();
        expect(read(root, '.csszyx/theme.d.ts')).toContain('tablet');
    });

    it('keeps the default file when the project names that one', () => {
        const root = project({ 'src/main.ts': '' });
        expect(save(root, './.csszyx/theme.d.ts')).toBeNull();
        expect(save(root, './.csszyx/theme.d.ts')).toBeNull();
        expect(read(root, '.csszyx/theme.d.ts')).toContain('tablet?: SzProps;');
    });

    it('never replaces a file csszyx did not write', () => {
        const mine = "declare module 'csszyx' {}\n";
        const root = project({ [TYPES]: mine });
        expect(save(root)).toEqual({ form: 'not-generated', path: TYPES });
        expect(read(root)).toBe(mine);
    });

    it('never replaces a file that only quotes the generated mark', () => {
        const mark = '// Auto-generated by csszyx theme-scanner — DO NOT EDIT\n';
        const mine = `// Ours. The generated one starts with:\n${mark}export {};\n`;
        const root = project({ [TYPES]: mine, '.csszyx/theme.d.ts': mine });
        expect(save(root)).toEqual({ form: 'not-generated', path: TYPES });
        expect(read(root)).toBe(mine);
        expect(save(root, 'src/other.d.ts')).toBeNull();
        expect(read(root, '.csszyx/theme.d.ts')).toBe(mine);
    });

    it('takes an empty file as its own', () => {
        const root = project({ [TYPES]: '\n' });
        expect(save(root)).toBeNull();
        expect(read(root)).toContain('tablet?: SzProps;');
    });

    it.each(['src/theme.ts', 'src', 'src/theme.css'])(
        'refuses `%s`, which is no declaration file',
        name => {
            const root = project({ 'src/main.ts': '' });
            expect(save(root, name)).toEqual({ form: 'not-a-declaration', path: name });
            expect(fs.readdirSync(path.join(root, 'src'))).toEqual(['main.ts']);
        },
    );

    it('says why a file could not be written, and lets the build go on', () => {
        const root = project({ 'src/main.ts': '', taken: 'a file, so no directory of this name' });
        expect(save(root, 'taken/theme.d.ts')).toEqual({
            form: 'not-written',
            path: 'taken/theme.d.ts',
            error: expect.stringMatching(/ENOTDIR|EEXIST/),
        });
    });
});

describe('the report', () => {
    it.each([
        ['every stylesheet', {}],
        ['the stylesheets `scanCss` lists', { scanCss: 'src/app.css' }],
    ])('is reported for %s, and `quiet` mutes it', async (_name, build) => {
        const reportsOf = async (quiet: boolean): Promise<number> => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const root = project({
                'src/app.css': '@theme { --breakpoint-tablet: 48rem; }',
                [TYPES]: 'export {};\n',
            });
            await invokeHook(
                vitePlugin({ quiet, build: { ...build, themeTypes: TYPES, cache: false } }),
                'configResolved',
                { root, command: 'build' },
            );
            const lines = warn.mock.calls.map(String);
            warn.mockRestore();
            return lines.filter(line => line.includes('theme-types-not-written')).length;
        };
        expect(await reportsOf(false)).toBe(1);
        expect(await reportsOf(true)).toBe(0);
    });

    it.each([
        ['the file `themeTypes` names', { themeTypes: TYPES }, TYPES],
        ['the default file', {}, '.csszyx/theme.d.ts'],
    ])('says that `scanCss` matches no stylesheet, for %s', async (_name, build, file) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const root = project({ 'src/app.css': '@theme { --breakpoint-tablet: 48rem; }' });
        await invokeHook(
            vitePlugin({ build: { ...build, scanCss: 'src/gone.css', cache: false } }),
            'configResolved',
            { root, command: 'build' },
        );
        const lines = warn.mock.calls.map(String).filter(line => line.includes('theme-types'));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('`build.scanCss` matches no stylesheet');
        expect(lines[0]).toContain(`\`${file}\``);
        expect(fs.existsSync(path.join(root, file))).toBe(false);
    });

    it('says that no listed stylesheet has a token, and nothing about a tsconfig', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const root = project({
            'tsconfig.json': '{ "include": ["app"] }',
            'src/app.css': '@import "tailwindcss";',
        });
        vi.resetModules();
        const fresh = await import('../src/unplugin.js');
        await invokeHook(
            fresh.vitePlugin({
                build: { scanCss: 'src/app.css', themeTypes: TYPES, cache: false },
            }),
            'configResolved',
            { root, command: 'build' },
        );
        const lines = warn.mock.calls.map(String).filter(line => line.includes('theme-'));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('declares a token in `@theme`');
        expect(lines[0]).toContain(`\`${TYPES}\``);
        expect(fs.existsSync(path.join(root, TYPES))).toBe(false);
    });

    it('names the file once, however often the theme is read again', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const root = project({
            'src/app.css': '@theme { --breakpoint-tablet: 48rem; }',
            [TYPES]: 'export {};\n',
        });
        const plugins = vitePlugin({ build: { themeTypes: TYPES, cache: false } });
        await invokeHook(plugins, 'configResolved', { root, command: 'serve' });
        await invokeHook(plugins, 'hotUpdate', {
            file: path.join(root, 'src/app.css'),
            server: server(root),
            modules: [],
        });
        const lines = warn.mock.calls.map(String).filter(line => line.includes('theme-types'));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(TYPES);
        expect(read(root)).toBe('export {};\n');
    });
});

describe('build.themeTypes on webpack', () => {
    const compilerOf = async (root: string): Promise<Compiler> => {
        const { default: webpack } = await import('webpack');
        return webpack({
            context: root,
            entry: './src/index.js',
            mode: 'development',
            output: { path: path.join(root, 'dist') },
            plugins: [webpackPlugin({ build: { themeTypes: TYPES, cache: false } }) as never],
        });
    };
    const webpackProject = (): string =>
        project({
            'src/app.css': '@theme { --breakpoint-tablet: 48rem; }',
            'src/index.js': "import './a.js';\n",
            'src/a.js': 'export const a = 1;\n',
        });
    const failureOf = (error: Error | null, stats?: Stats): Error | null =>
        error ?? (stats?.hasErrors() ? new Error(stats.toString()) : null);

    it('writes the file before the first compile, and empties it with the theme', async () => {
        const root = webpackProject();
        const run = async (): Promise<void> => {
            const compiler = await compilerOf(root);
            await new Promise<void>((resolve, reject) => {
                compiler.run((error, stats) => {
                    const failure = failureOf(error, stats);
                    if (failure === null) resolve();
                    else reject(failure);
                });
            });
        };
        await run();
        expect(read(root)).toContain('tablet?: SzProps;');
        fs.writeFileSync(path.join(root, 'src/app.css'), 'a { color: red }');
        await run();
        expect(read(root)).not.toContain('tablet');
    });

    it('follows the theme in watch mode, and keeps the file while there is none', async () => {
        const root = webpackProject();
        const compiler = await compilerOf(root);
        const settled: Array<(failure: Error | null) => void> = [];
        const compiled = (): Promise<void> =>
            new Promise((resolve, reject) => {
                settled.push(failure => (failure === null ? resolve() : reject(failure)));
            });
        const first = compiled();
        const watching = compiler.watch({ aggregateTimeout: 1 }, (error, stats) => {
            settled.shift()?.(failureOf(error, stats));
        });
        try {
            await first;
            for (const [theme, holds] of [
                ['@theme { --breakpoint-pad: 48rem; }', 'pad?: SzProps;'],
                ['a { color: red }', 'pad?: SzProps;'],
            ] as const) {
                fs.writeFileSync(path.join(root, 'src/app.css'), theme);
                const next = compiled();
                watching?.invalidate();
                await next;
                expect(read(root)).toContain(holds);
            }
        } finally {
            await new Promise(resolve => watching?.close(resolve));
        }
    });
});
