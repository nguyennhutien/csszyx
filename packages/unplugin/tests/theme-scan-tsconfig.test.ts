/**
 * The build writes the theme types to `.csszyx/theme.d.ts`, or to the file
 * `build.themeTypes` names, and says so once when the project's tsconfig does
 * not include that file, since TypeScript then types no theme token. A solution-style root config (Vite's template: `files: []` and
 * `references`) includes nothing itself, so the configs it references are
 * the ones read.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { foldsCase } from '../src/path-case.js';
import { themeTypesTsconfigGap } from '../src/unplugin.js';

const tempDirs: string[] = [];

afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * A project root with the given files.
 *
 * @param files - Relative path to content.
 * @returns The root.
 */
function project(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'csszyx-theme-tsconfig-'));
    tempDirs.push(root);
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(join(root, file, '..'), { recursive: true });
        writeFileSync(join(root, file), content);
    }
    return root;
}

const VITE_ROOT = JSON.stringify({
    files: [],
    references: [{ path: './tsconfig.app.json' }, { path: './tsconfig.node.json' }],
});

/** The gap for a root `tsconfig.json` that does not include the theme types. */
const ROOT_GAP = {
    tsconfig: 'tsconfig.json',
    path: '.csszyx/theme.d.ts',
    includePath: './.csszyx/theme.d.ts',
};

describe('themeTypesTsconfigGap', () => {
    it('names the root tsconfig that does not include the theme types', () => {
        expect(
            themeTypesTsconfigGap(project({ 'tsconfig.json': '{ "include": ["src"] }' })),
        ).toEqual(ROOT_GAP);
    });

    it('is satisfied by a root tsconfig that includes it', () => {
        const root = project({
            'tsconfig.json': '{ "include": ["src", "./.csszyx/theme.d.ts"] }',
        });
        expect(themeTypesTsconfigGap(root)).toBeNull();
    });

    it('follows the references of a solution-style root', () => {
        const root = project({
            'tsconfig.json': VITE_ROOT,
            'tsconfig.app.json': '{ "include": ["src", "./.csszyx/theme.d.ts"] }',
            'tsconfig.node.json': '{ "include": ["vite.config.ts"] }',
        });
        expect(themeTypesTsconfigGap(root)).toBeNull();
    });

    it('reads a reference to a directory as its tsconfig.json', () => {
        const root = project({
            'tsconfig.json': JSON.stringify({ files: [], references: [{ path: 'app' }] }),
            'app/tsconfig.json': '{ "include": ["../.csszyx/theme.d.ts"] }',
        });
        expect(themeTypesTsconfigGap(root)).toBeNull();
    });

    it('names the first referenced config when none of them includes it', () => {
        const root = project({
            'tsconfig.json': VITE_ROOT,
            'tsconfig.app.json': '{ "include": ["src"] }',
            'tsconfig.node.json': '{ "include": ["vite.config.ts"] }',
        });
        expect(themeTypesTsconfigGap(root)).toEqual({
            tsconfig: 'tsconfig.app.json',
            path: '.csszyx/theme.d.ts',
            includePath: './.csszyx/theme.d.ts',
        });
    });

    it('skips a reference it cannot read', () => {
        const root = project({
            'tsconfig.json': JSON.stringify({
                files: [],
                references: [{ path: './gone.json' }, { path: './tsconfig.app.json' }],
            }),
            'tsconfig.app.json': '{ "include": ["./.csszyx/theme.d.ts"] }',
        });
        expect(themeTypesTsconfigGap(root)).toBeNull();
    });

    it('names the root when none of its references can be read', () => {
        const root = project({
            'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './gone.json' }] }),
        });
        expect(themeTypesTsconfigGap(root)).toEqual(ROOT_GAP);
    });

    it('gives the include path from the referenced config, which resolves it', () => {
        // `include` is read relative to the config that holds it.
        const root = project({
            'tsconfig.json': JSON.stringify({
                files: [],
                references: [{ path: './packages/web' }],
            }),
            'packages/web/tsconfig.json': '{ "include": ["src"] }',
        });
        expect(themeTypesTsconfigGap(root)).toEqual({
            tsconfig: 'packages/web/tsconfig.json',
            path: '.csszyx/theme.d.ts',
            includePath: '../../.csszyx/theme.d.ts',
        });
    });

    it('names a reference spelled with the root in another case as under the root, where the file system folds case', () => {
        // On macOS `/Users/me/App` and `/users/me/app` are one directory, so a
        // reference written in the other spelling is a config of this
        // project, named from its root and not by a walk out of it.
        const root = project({
            'tsconfig.json': '{}',
        });
        const other = join(dirname(root), basename(root).toUpperCase());
        tempDirs.push(other);
        mkdirSync(join(other, 'packages/web'), { recursive: true });
        writeFileSync(join(other, 'packages/web/tsconfig.json'), '{ "include": ["src"] }');
        writeFileSync(
            join(root, 'tsconfig.json'),
            JSON.stringify({ files: [], references: [{ path: join(other, 'packages/web') }] }),
        );
        // This file system does not fold case; the root's answer is kept, so
        // the one asked here is the one the gap reads.
        expect(foldsCase(root, { stat: () => ({ dev: 1, ino: 1 }) })).toBe(true);
        expect(themeTypesTsconfigGap(root)).toEqual({
            tsconfig: 'packages/web/tsconfig.json',
            path: '.csszyx/theme.d.ts',
            includePath: '../../.csszyx/theme.d.ts',
        });
    });

    it('walks back into the root from a referenced config outside it', () => {
        const root = project({ 'tsconfig.json': '{}' });
        const shared = `${root}-shared`;
        tempDirs.push(shared);
        mkdirSync(shared);
        writeFileSync(join(shared, 'tsconfig.json'), '{ "include": ["src"] }');
        writeFileSync(
            join(root, 'tsconfig.json'),
            JSON.stringify({ files: [], references: [{ path: `../${basename(shared)}` }] }),
        );
        expect(themeTypesTsconfigGap(root)).toEqual({
            tsconfig: `../${basename(shared)}/tsconfig.json`,
            path: '.csszyx/theme.d.ts',
            includePath: `../${basename(root)}/.csszyx/theme.d.ts`,
        });
    });

    it.each(['.nuxt', '.svelte-kit', '.astro'])(
        'names the root config over one the framework writes into `%s`',
        dir => {
            // The framework rewrites that file, so a line added there is lost.
            const root = project({
                'tsconfig.json': JSON.stringify({
                    files: [],
                    references: [{ path: `./${dir}/tsconfig.app.json` }],
                }),
                [`${dir}/tsconfig.app.json`]: '{ "include": ["../src"] }',
            });
            expect(themeTypesTsconfigGap(root)).toEqual(ROOT_GAP);
        },
    );

    it('falls back to tsconfig.app.json, and says nothing without a tsconfig', () => {
        expect(themeTypesTsconfigGap(project({ 'tsconfig.app.json': '{}' }))).toEqual({
            tsconfig: 'tsconfig.app.json',
            path: '.csszyx/theme.d.ts',
            includePath: './.csszyx/theme.d.ts',
        });
        expect(themeTypesTsconfigGap(project({}))).toBeNull();
    });
});

describe('themeTypesTsconfigGap for the file `build.themeTypes` names', () => {
    const TYPES = 'src/csszyx-theme.d.ts';

    it.each([
        ['a folder', '{ "include": ["src"] }'],
        ['a folder spelled with `./` and `/`', '{ "include": ["./src/"] }'],
        ['a pattern', '{ "include": ["src/**/*.ts", "src/**/*.tsx"] }'],
        ['every file', '{ "include": ["**/*"] }'],
        ['the file', '{ "include": ["app", "./src/csszyx-theme.d.ts"] }'],
        ['`files`', '{ "files": ["src/csszyx-theme.d.ts"] }'],
        ['the default, which is every file', '{ "compilerOptions": { "strict": true } }'],
        [
            'a config this one extends, which the check does not read',
            '{ "extends": "./base.json" }',
        ],
        ['`${configDir}`', '{ "include": ["${configDir}/src"] }'],
        ['comments and a trailing comma', '{ // app\n "include": ["src",], }'],
        ['a pattern that spells its name', '{ "include": ["app", "**/csszyx-theme.d.ts"] }'],
        [
            '`types`',
            '{ "compilerOptions": { "types": ["./src/csszyx-theme"] }, "include": ["app"] }',
        ],
        [
            '`types` with the file name in full',
            '{ "compilerOptions": { "types": ["./src/csszyx-theme.d.ts"] }, "include": ["app"] }',
        ],
        ['a config this check cannot parse', '{ "include": ["src" '],
    ])('is satisfied by %s', (_name, tsconfig) => {
        expect(themeTypesTsconfigGap(project({ 'tsconfig.json': tsconfig }), TYPES)).toBeNull();
    });

    it.each([
        ['another folder', '{ "include": ["app"] }'],
        ['a folder whose name starts the same', '{ "include": ["src-gen"] }'],
        ['one other file', '{ "include": ["src/main.ts"] }'],
        ['`files` alone', '{ "files": ["src/main.ts"] }'],
        [
            'another folder, and mentions the name in options that include nothing',
            '{ "compilerOptions": { "paths": { "@csszyx-theme/*": ["app/*"] }, "types": ["vite/client"] }, "include": ["app"], "exclude": ["src/csszyx-theme.d.ts"] }',
        ],
        ['another folder, behind a byte order mark', '\uFEFF{ "include": ["app"] }'],
    ])('names the config that includes only %s', (_name, tsconfig) => {
        expect(themeTypesTsconfigGap(project({ 'tsconfig.json': tsconfig }), TYPES)).toEqual({
            tsconfig: 'tsconfig.json',
            path: TYPES,
            includePath: './src/csszyx-theme.d.ts',
        });
    });

    it('reads the configs a solution-style root references', () => {
        const files = {
            'tsconfig.json': VITE_ROOT,
            'tsconfig.node.json': '{ "include": ["x.ts"] }',
        };
        expect(
            themeTypesTsconfigGap(
                project({ ...files, 'tsconfig.app.json': '{ "include": ["src"] }' }),
                TYPES,
            ),
        ).toBeNull();
        expect(
            themeTypesTsconfigGap(
                project({ ...files, 'tsconfig.app.json': '{ "include": ["app"] }' }),
                TYPES,
            ),
        ).toEqual({
            tsconfig: 'tsconfig.app.json',
            path: TYPES,
            includePath: './src/csszyx-theme.d.ts',
        });
    });

    it('finds the config of a Vite `root` one folder down from the package', () => {
        const files = { 'package.json': '{}', 'client/main.ts': '' };
        const includes = (include: string): ReturnType<typeof themeTypesTsconfigGap> => {
            const tsconfig = JSON.stringify({ include: [include] });
            const root = project({ ...files, 'tsconfig.json': tsconfig });
            return themeTypesTsconfigGap(join(root, 'client'), TYPES);
        };
        expect(includes('client')).toBeNull();
        expect(includes('server')).toEqual({
            tsconfig: '../tsconfig.json',
            path: TYPES,
            includePath: './client/src/csszyx-theme.d.ts',
        });
    });

    it('follows the references of a config above the root', () => {
        const root = project({
            'package.json': '{}',
            'tsconfig.json': VITE_ROOT,
            'tsconfig.app.json': '{ "include": ["server"] }',
        });
        expect(themeTypesTsconfigGap(join(root, 'client'), TYPES)).toEqual({
            tsconfig: '../tsconfig.app.json',
            path: TYPES,
            includePath: './client/src/csszyx-theme.d.ts',
        });
    });

    it('does not look for a config outside the package', () => {
        const root = project({
            'tsconfig.json': '{ "include": ["other"] }',
            'app/package.json': '{}',
        });
        expect(themeTypesTsconfigGap(join(root, 'app'), TYPES)).toBeNull();
    });

    it('gives the path of a file outside the root from the config', () => {
        const root = project({ 'tsconfig.json': '{ "include": ["src"] }' });
        expect(themeTypesTsconfigGap(root, '../types/theme.d.ts')).toEqual({
            tsconfig: 'tsconfig.json',
            path: '../types/theme.d.ts',
            includePath: '../types/theme.d.ts',
        });
    });

    it('reads the references of a root that also extends a base', () => {
        const root = project({
            'tsconfig.json': JSON.stringify({
                extends: './tsconfig.base.json',
                files: [],
                references: [{ path: './tsconfig.app.json' }],
            }),
            'tsconfig.app.json': '{ "include": ["app"] }',
        });
        expect(themeTypesTsconfigGap(root, TYPES)?.tsconfig).toBe('tsconfig.app.json');
    });

    it('does not take a wildcard for a folder whose name starts with a dot', () => {
        // TypeScript matches no such folder unless the pattern spells it.
        const root = project({ 'tsconfig.json': '{ "include": ["**/*"] }' });
        expect(themeTypesTsconfigGap(root)).toEqual(ROOT_GAP);
        for (const entry of ['.csszyx/*.ts', '**/.csszyx/*.d.ts']) {
            const spelled = project({ 'tsconfig.json': JSON.stringify({ include: [entry] }) });
            expect(themeTypesTsconfigGap(spelled), entry).toBeNull();
        }
    });
});

describe('the theme scan line', () => {
    it('is `theme-scan-without-typescript`, once per process', async () => {
        vi.resetModules();
        const { vitePlugin } = await import('../src/unplugin.js');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const files = {
            'tsconfig.json': VITE_ROOT,
            'tsconfig.app.json': '{ "include": ["src"] }',
            'src/theme.css': '@theme { --color-brand: #f00; }',
        };
        for (let run = 0; run < 2; run++) {
            const [pre] = vitePlugin({
                build: { scanCss: 'src/theme.css', parser: 'wasm', cache: false },
            }) as unknown as [{ configResolved(config: { root: string }): Promise<void> }];
            await pre.configResolved({ root: project(files) });
        }
        expect(
            warn.mock.calls
                .map(call => String(call[0]))
                .filter(line => line.includes('theme-scan-without-typescript')),
        ).toEqual([
            '[csszyx] theme-scan-without-typescript:\n' +
                '  `tsconfig.app.json` does not include `.csszyx/theme.d.ts`, so TypeScript does not see the theme types the build wrote there.\n' +
                '  help: add `"./.csszyx/theme.d.ts"` to its `include` array.\n' +
                '  docs: https://csszyx.com/e/theme-scan-without-typescript',
        ]);
    });

    it('gives the path to include from the config it names', async () => {
        vi.resetModules();
        const { vitePlugin } = await import('../src/unplugin.js');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const [pre] = vitePlugin({
            build: { scanCss: 'src/theme.css', parser: 'wasm', cache: false },
        }) as unknown as [{ configResolved(config: { root: string }): Promise<void> }];
        await pre.configResolved({
            root: project({
                'tsconfig.json': JSON.stringify({
                    files: [],
                    references: [{ path: 'packages/web' }],
                }),
                'packages/web/tsconfig.json': '{ "include": ["src"] }',
                'src/theme.css': '@theme { --color-brand: #f00; }',
            }),
        });
        expect(warn.mock.calls.map(call => String(call[0])).join('\n')).toContain(
            '  `packages/web/tsconfig.json` does not include `.csszyx/theme.d.ts`, so TypeScript does not see the theme types the build wrote there.\n' +
                '  help: add `"../../.csszyx/theme.d.ts"` to its `include` array.\n',
        );
    });

    it('names the file of `build.themeTypes` a config leaves out, with and without `scanCss`', async () => {
        for (const build of [{}, { scanCss: 'src/theme.css' }]) {
            for (const quiet of [false, true]) {
                vi.resetModules();
                const { vitePlugin } = await import('../src/unplugin.js');
                const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
                const [pre] = vitePlugin({
                    quiet,
                    build: {
                        ...build,
                        themeTypes: 'types/theme.d.ts',
                        parser: 'wasm',
                        cache: false,
                    },
                }) as unknown as [{ configResolved(config: { root: string }): Promise<void> }];
                await pre.configResolved({
                    root: project({
                        'tsconfig.json': '{ "include": ["src"] }',
                        'src/theme.css': '@theme { --color-brand: #f00; }',
                    }),
                });
                const lines = warn.mock.calls
                    .map(call => String(call[0]))
                    .filter(line => line.includes('theme-scan-without-typescript'));
                warn.mockRestore();
                expect(lines).toHaveLength(quiet ? 0 : 1);
                if (!quiet) {
                    expect(lines[0]).toContain(
                        '`tsconfig.json` does not include `types/theme.d.ts`',
                    );
                    expect(lines[0]).toContain('help: add `"./types/theme.d.ts"`');
                }
            }
        }
    });

    it('says nothing for a Vite root whose app config includes it', async () => {
        vi.resetModules();
        const { vitePlugin } = await import('../src/unplugin.js');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const [pre] = vitePlugin({
            build: { scanCss: 'src/theme.css', parser: 'wasm', cache: false },
        }) as unknown as [{ configResolved(config: { root: string }): Promise<void> }];
        await pre.configResolved({
            root: project({
                'tsconfig.json': VITE_ROOT,
                'tsconfig.app.json': '{ "include": ["src", "./.csszyx/theme.d.ts"] }',
                'tsconfig.node.json': '{ "include": ["vite.config.ts"] }',
                'src/theme.css': '@theme { --color-brand: #f00; }',
            }),
        });
        expect(warn.mock.calls.map(call => String(call[0])).join('\n')).not.toMatch(
            /theme-scan-without-typescript|TypeScript isn't configured/,
        );
    });
});
