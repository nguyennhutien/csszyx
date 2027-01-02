/**
 * Branch coverage for init()'s framework/config permutations: the Vite Tailwind
 * package choice, vite.config injection variants (missing config, already wired,
 * tailwindcss present), the Next.js postcss/next-config existing-file paths, the
 * unknown-framework manual-instructions branch, tsconfig.app.json fallback, and
 * the sz-types append path. execa is mocked so nothing is actually installed.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { execa } from 'execa';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('execa', () => ({
    execa: vi.fn(async () => ({ stdout: '', stderr: '' })),
}));

import { init } from '../src/commands/init.js';

const dirs: string[] = [];
function tempRoot(): string {
    const dir = mkdtempSync(join(tmpdir(), 'csszyx-init-br-'));
    dirs.push(dir);
    return dir;
}
function write(root: string, rel: string, content: string): void {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
}
afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
    vi.restoreAllMocks();
});
function mute(): void {
    vi.spyOn(console, 'log').mockImplementation(() => {});
}

describe('init stops after a failed setup step', () => {
    it('does not create config after package installation fails', async () => {
        mute();
        const errors = vi.spyOn(console, 'log').mockImplementation(() => {});
        const cwd = tempRoot();
        write(cwd, 'package.json', '{}');
        vi.mocked(execa).mockRejectedValueOnce(new Error('registry unavailable'));

        await init({ yes: true, cwd });

        expect(errors.mock.calls.flat().join(' ')).toContain('registry unavailable');
        expect(existsSync(join(cwd, 'csszyx.config.mjs'))).toBe(false);
        expect(existsSync(join(cwd, '.gitignore'))).toBe(false);
    });

    it('reports an unwritable config and leaves later setup files alone', async () => {
        mute();
        const errors = vi.spyOn(console, 'log').mockImplementation(() => {});
        const cwd = tempRoot();
        write(cwd, 'package.json', '{}');
        mkdirSync(join(cwd, 'csszyx.config.mjs'));

        await init({ yes: true, cwd });

        expect(errors.mock.calls.flat().join(' ')).toContain('EISDIR');
        expect(existsSync(join(cwd, '.gitignore'))).toBe(false);
    });

    it('keeps an existing csszyx ignore and tolerates a JS-only tsconfig setup', async () => {
        mute();
        const cwd = tempRoot();
        write(cwd, 'package.json', '{}');
        write(cwd, '.gitignore', 'node_modules\n.csszyx\n');
        write(cwd, 'jsconfig.json', '{}');

        await init({ yes: true, cwd });

        expect(readFileSync(join(cwd, '.gitignore'), 'utf8')).toBe('node_modules\n.csszyx\n');
        expect(existsSync(join(cwd, 'tsconfig.json'))).toBe(false);
    });
});

/** A config whose csszyx writes `.csszyx/theme.d.ts`, which the tsconfig then includes. */
const SCANNING_VITE_CONFIG =
    "import csszyx from 'csszyx/vite';\nexport default { plugins: [...csszyx({ build: { scanCss: 'src/index.css' } })] };\n";

describe('init Vite plugin injection', () => {
    it('installs the Vite Tailwind package and wires an empty vite.config', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { vue: '^3', vite: '^7' },
                devDependencies: {},
            }),
        );
        write(cwd, 'tsconfig.json', JSON.stringify({ include: ['src'] }));
        write(
            cwd,
            'vite.config.ts',
            "import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n",
        );
        await init({ yes: true, cwd });
        const config = readFileSync(join(cwd, 'vite.config.ts'), 'utf8');
        // csszyx injected before tailwindcss; tailwindcss import added (was absent).
        // `src` is there only since init wrote a stylesheet into it: the file is
        // the one the question named, and the tsconfig gets its entry.
        expect(existsSync(join(cwd, 'src'))).toBe(true);
        expect(config).toContain("...csszyx({ build: { themeTypes: 'csszyx-theme.d.ts' } }),");
        expect(config).toContain("import tailwindcss from '@tailwindcss/vite'");
        expect(readFileSync(join(cwd, 'tsconfig.json'), 'utf8')).toContain('./csszyx-theme.d.ts');
    });

    it('keeps the theme types beside the configs for a project with no `src`', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        write(cwd, 'tsconfig.json', JSON.stringify({ include: ['app'] }));
        write(
            cwd,
            'vite.config.ts',
            "import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n",
        );
        await init({ yes: true, cwd });
        expect(readFileSync(join(cwd, 'vite.config.ts'), 'utf8')).toContain(
            "...csszyx({ build: { themeTypes: 'csszyx-theme.d.ts' } }),",
        );
        expect(JSON.parse(readFileSync(join(cwd, 'tsconfig.json'), 'utf8')).include).toEqual([
            'csszyx-env.d.ts',
            'app',
            './csszyx-theme.d.ts',
        ]);
    });

    it.each([
        ['names the option to add', 'csszyx()', 'add `build: { themeTypes:', null],
        [
            'says nothing when it is set',
            "csszyx({ build: { themeTypes: 'src/t.d.ts' } })",
            null,
            null,
        ],
        [
            'names and includes the file `scanCss` writes',
            "csszyx({ build: { scanCss: 'src/index.css' } })",
            "already writes your theme's types to `.csszyx/theme.d.ts`",
            './.csszyx/theme.d.ts',
        ],
    ])('on a config that already has csszyx, %s', async (_name, call, printed, entry) => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        write(cwd, 'tsconfig.json', JSON.stringify({ include: ['src'] }));
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        const config = `import csszyx from 'csszyx/vite';\nexport default { plugins: [...${call}] };\n`;
        write(cwd, 'vite.config.ts', config);
        await init({ yes: true, cwd });

        expect(readFileSync(join(cwd, 'vite.config.ts'), 'utf8')).toBe(config);
        const output = log.mock.calls.flat().join('\n');
        if (printed === null) expect(output).not.toContain('themeTypes');
        else expect(output).toContain(printed);
        const tsconfig = readFileSync(join(cwd, 'tsconfig.json'), 'utf8');
        if (entry === null) expect(tsconfig).not.toContain('.csszyx');
        else expect(tsconfig).toContain(entry);
    });

    it('prints the option with the lines it cannot add, and no dead tsconfig entry', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        write(cwd, 'tsconfig.json', JSON.stringify({ include: ['src'] }));
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        write(cwd, 'vite.config.ts', 'export default { plugins: [] };');
        await init({ yes: true, cwd });
        const output = log.mock.calls.flat().join('\n');
        expect(output).toContain("...csszyx({ build: { themeTypes: 'src/csszyx-theme.d.ts' } }),");
        expect(output).toContain('Commit that file once a build has written it');
        expect(readFileSync(join(cwd, 'tsconfig.json'), 'utf8')).not.toContain('.csszyx');
    });

    it('leaves a vite.config that already references csszyx untouched', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        const original =
            "import csszyx from 'csszyx/vite';\nexport default { plugins: [...csszyx()] };\n";
        write(cwd, 'vite.config.ts', original);
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        expect(readFileSync(join(cwd, 'vite.config.ts'), 'utf8')).toBe(original);
    });

    it('prints manual instructions when no vite.config exists', async () => {
        const logs: string[] = [];
        vi.spyOn(console, 'log').mockImplementation((...p: unknown[]) => logs.push(p.join(' ')));
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        expect(logs.join('\n')).toContain('Could not auto-inject');
    });

    it('does not duplicate tailwindcss when the config already imports and uses it', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        write(
            cwd,
            'vite.config.ts',
            [
                "import { defineConfig } from 'vite';",
                "import tailwindcss from '@tailwindcss/vite';",
                'export default defineConfig({ plugins: [tailwindcss()] });',
            ].join('\n'),
        );
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        const config = readFileSync(join(cwd, 'vite.config.ts'), 'utf8');
        // Exactly one tailwindcss import and one tailwindcss() call remain.
        expect(config.match(/@tailwindcss\/vite/g)).toHaveLength(1);
        expect(config.match(/tailwindcss\(\)/g)).toHaveLength(1);
        expect(config).toContain('...csszyx()');
    });
});

describe('init Next.js existing-config paths', () => {
    /**
     * Next reads `postcss` from package.json first, then `.postcssrc.json`,
     * `postcss.config.json`, `.postcssrc.js` and `postcss.config.{js,mjs,cjs}`.
     * A fresh `postcss.config.mjs` beside any of those would shadow or race
     * the author's file.
     */
    it.each([
        ['postcss.config.cjs', 'module.exports = { plugins: {} };\n'],
        ['.postcssrc.json', '{ "plugins": {} }\n'],
    ])(
        'keeps %s and prints the line to add instead of writing a new config',
        async (name, body) => {
            const logs: string[] = [];
            vi.spyOn(console, 'log').mockImplementation((...p: unknown[]) =>
                logs.push(p.join(' ')),
            );
            const cwd = tempRoot();
            write(
                cwd,
                'package.json',
                JSON.stringify({
                    dependencies: { next: '^16', react: '^19' },
                    devDependencies: {},
                }),
            );
            mkdirSync(join(cwd, 'app'));
            write(cwd, 'app/globals.css', '@import "tailwindcss";\n');
            write(cwd, name, body);
            await init({ yes: true, cwd });
            expect(readFileSync(join(cwd, name), 'utf8')).toBe(body);
            expect(existsSync(join(cwd, 'postcss.config.mjs'))).toBe(false);
            expect(logs.join('\n')).toContain("'@csszyx/unplugin/postcss': {}");
        },
    );

    it('does not reinstall a Tailwind PostCSS adapter the project already has', async () => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.mocked(execa).mockClear();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { next: '^16', react: '^19' },
                devDependencies: { tailwindcss: '^4', '@tailwindcss/postcss': '^4' },
            }),
        );
        mkdirSync(join(cwd, 'app'));
        write(cwd, 'app/globals.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        expect(existsSync(join(cwd, 'postcss.config.mjs'))).toBe(true);
        const adds = vi
            .mocked(execa)
            .mock.calls.map(call => (call[1] as string[]).join(' '))
            .filter(args => args.includes('@tailwindcss/postcss'));
        expect(adds).toEqual([]);
    });

    it('treats a postcss key in package.json as the config Next will read', async () => {
        const logs: string[] = [];
        vi.spyOn(console, 'log').mockImplementation((...p: unknown[]) => logs.push(p.join(' ')));
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { next: '^16', react: '^19' },
                devDependencies: {},
                postcss: { plugins: {} },
            }),
        );
        mkdirSync(join(cwd, 'app'));
        write(cwd, 'app/globals.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        expect(existsSync(join(cwd, 'postcss.config.mjs'))).toBe(false);
        expect(logs.join('\n')).toContain("'@csszyx/unplugin/postcss': {}");
    });

    it('keeps an existing postcss config and warns when next.config lacks csszyx', async () => {
        const logs: string[] = [];
        vi.spyOn(console, 'log').mockImplementation((...p: unknown[]) => logs.push(p.join(' ')));
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { next: '^16', react: '^19' },
                devDependencies: {},
            }),
        );
        mkdirSync(join(cwd, 'app'));
        write(cwd, 'app/globals.css', '@import "tailwindcss";\n');
        const postcss = 'export default { plugins: {} };\n';
        write(cwd, 'postcss.config.js', postcss);
        const nextCfg = 'module.exports = { reactStrictMode: true };\n';
        write(cwd, 'next.config.js', nextCfg);
        await init({ yes: true, cwd });
        // Existing postcss kept, no postcss.config.mjs created, and the one
        // line the author has to add is spelled out.
        expect(readFileSync(join(cwd, 'postcss.config.js'), 'utf8')).toBe(postcss);
        expect(existsSync(join(cwd, 'postcss.config.mjs'))).toBe(false);
        expect(logs.join('\n')).toContain("'@csszyx/unplugin/postcss': {}");
        // next.config left alone (too risky) and the manual warning printed.
        expect(readFileSync(join(cwd, 'next.config.js'), 'utf8')).toBe(nextCfg);
        expect(logs.join('\n')).toContain('Could not auto-inject');
    });
});

/**
 * A project init does not recognise gets Tailwind through PostCSS, so the
 * lines it prints have to set up that pipeline, not import `@tailwindcss/vite`,
 * which init did not install.
 */
describe('init unknown framework', () => {
    /**
     * Run init on a project and collect what it printed.
     *
     * @param files - The project's files, by path from its root.
     * @returns The printed output, one line per `console.log` call.
     */
    async function initPrinted(files: Record<string, string>): Promise<string> {
        const logs: string[] = [];
        vi.spyOn(console, 'log').mockImplementation((...p: unknown[]) => logs.push(p.join(' ')));
        const cwd = tempRoot();
        for (const [rel, content] of Object.entries(files)) write(cwd, rel, content);
        await init({ yes: true, cwd });
        return logs.join('\n');
    }

    /** @returns Every package init installed, across all its install commands. */
    function installed(): string[] {
        return vi.mocked(execa).mock.calls.flatMap(call => call[1] as string[]);
    }

    const PLAIN = {
        'package.json': JSON.stringify({ name: 'plain', dependencies: {} }),
    };

    it('prints a PostCSS config with csszyx before the Tailwind plugin it installed', async () => {
        const out = await initPrinted(PLAIN);

        expect(installed()).toContain('@tailwindcss/postcss');
        expect(out).toContain('Create `postcss.config.mjs`');
        const csszyxAt = out.indexOf("'@csszyx/unplugin/postcss': {},");
        expect(csszyxAt).toBeGreaterThan(-1);
        expect(out.indexOf("'@tailwindcss/postcss': {},")).toBeGreaterThan(csszyxAt);
    });

    it('installs the package the printed PostCSS config names', async () => {
        await initPrinted(PLAIN);

        // A strict package manager resolves only what the project lists.
        expect(installed()).toContain('@csszyx/unplugin');
    });

    it('says how to load the stylesheet it created and to add the bundler plugin', async () => {
        const out = await initPrinted(PLAIN);

        expect(out).toContain("Import `src/index.css` from your app's entry file");
        expect(out).toContain("`import csszyxWebpack from 'csszyx/webpack';`");
    });

    it('points a Vite build at the Vite lines and the plugin it lacks', async () => {
        const out = await initPrinted(PLAIN);

        expect(out).toContain(
            'Building with Vite? Use these lines in `vite.config.ts` instead of the PostCSS lines above:',
        );
        expect(out).toContain("import tailwindcss from '@tailwindcss/vite';");
        expect(out).toContain(
            'The lines above import `@tailwindcss/vite`, which this project does not list: run `npm add -D @tailwindcss/vite`.',
        );
    });

    it('keeps a PostCSS config the project has and prints the lines to add', async () => {
        const out = await initPrinted({
            ...PLAIN,
            'postcss.config.cjs': 'module.exports = { plugins: {} };\n',
        });

        expect(out).not.toContain('Create `postcss.config.mjs`');
        expect(out).toContain('Keeping your PostCSS config. Add csszyx BEFORE Tailwind');
    });

    it('names the PostCSS plugin a project already on Tailwind does not list', async () => {
        const out = await initPrinted({
            'package.json': JSON.stringify({
                devDependencies: { tailwindcss: '^4' },
            }),
        });

        expect(out).toContain(
            'The config above names `@tailwindcss/postcss`, which this project does not list: run `npm add -D @tailwindcss/postcss`.',
        );
        expect(out).not.toContain('Import `src/index.css`');
    });

    it('sets up a directory with no package.json', async () => {
        const out = await initPrinted({});

        expect(out).toContain('Create `postcss.config.mjs`');
        expect(out).toContain('All done!');
    });
});

describe('init tsconfig and sz-types edge paths', () => {
    it('falls back to tsconfig.app.json when tsconfig.json is absent', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        // hasTypeScript is satisfied by jsconfig.json; tsconfig.json is missing.
        write(cwd, 'jsconfig.json', '{}');
        write(cwd, 'tsconfig.app.json', '{\n  "include": ["src"]\n}\n');
        write(cwd, 'vite.config.ts', SCANNING_VITE_CONFIG);
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        // The theme types landed in the fallback tsconfig.app.json.
        expect(readFileSync(join(cwd, 'tsconfig.app.json'), 'utf8')).toContain('.csszyx');
    });

    // TypeScript merges two augmentations of the same interface by the order it
    // reads them: a hand-written `declare module '@csszyx/compiler'` read after
    // the generated file drops the breakpoints that file adds to `csszyx`.
    it.each([
        ['one line', '{ "include": ["src"] }', ['src']],
        [
            'a trailing comma, comments and a bracket in a glob',
            '{\n  "include": [\n    "src/[id]/**/*.ts", // the ] of a route\n    "types", /* ] */\n  ],\n  "exclude": ["dist"]\n}\n',
            ['src/[id]/**/*.ts', 'types'],
        ],
        ['an empty array', '{ "include": [] }', []],
    ])('puts the generated theme types after the entries of %s', async (_, tsconfig, entries) => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        write(cwd, 'tsconfig.json', tsconfig);
        write(cwd, 'vite.config.ts', SCANNING_VITE_CONFIG);
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        const written = readFileSync(join(cwd, 'tsconfig.json'), 'utf8');
        const { config, error } = ts.parseConfigFileTextToJson('tsconfig.json', written);
        expect(error).toBeUndefined();
        expect(config.include).toEqual([
            'csszyx-env.d.ts',
            ...entries,
            './.csszyx/theme.d.ts',
            './.csszyx',
        ]);
    });

    it.each([
        ['with a `src` folder', true, ['csszyx-env.d.ts', 'src']],
        ['without one', false, ['csszyx-env.d.ts', 'src', './csszyx-theme.d.ts']],
    ])('types `sz` in the config a template from Vite reads, %s', async (_name, src, include) => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        // The root includes nothing itself: TypeScript reads what it references.
        const root = '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }';
        write(cwd, 'tsconfig.json', root);
        write(cwd, 'tsconfig.app.json', '{ /* app */ "include": ["src"] }');
        write(
            cwd,
            'vite.config.ts',
            "import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n",
        );
        if (src) write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        expect(readFileSync(join(cwd, 'tsconfig.json'), 'utf8')).toBe(root);
        const app = readFileSync(join(cwd, 'tsconfig.app.json'), 'utf8');
        expect(ts.parseConfigFileTextToJson('tsconfig.app.json', app).config.include).toEqual(
            include,
        );
    });

    it('edits the include array, not one in a comment', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        const commented = '{\n  // "include": ["old"],\n  "compilerOptions": {}';
        write(cwd, 'tsconfig.json', `${commented},\n  "include": ["src"]\n}\n`);
        write(cwd, 'vite.config.ts', SCANNING_VITE_CONFIG);
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        const edited = readFileSync(join(cwd, 'tsconfig.json'), 'utf8');
        expect(edited.startsWith(`${commented},`)).toBe(true);
        expect(ts.parseConfigFileTextToJson('tsconfig.json', edited)).toMatchObject({
            config: {
                include: ['csszyx-env.d.ts', 'src', './.csszyx/theme.d.ts', './.csszyx'],
            },
        });

        // With the comment alone there is nothing to edit.
        write(cwd, 'tsconfig.json', `${commented}\n}\n`);
        await init({ yes: true, cwd });
        expect(readFileSync(join(cwd, 'tsconfig.json'), 'utf8')).toBe(`${commented}\n}\n`);
    });

    it('keeps to a root that references others when there is no tsconfig.app.json', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        const root = '{ "files": [], "references": [{ "path": "./apps/web" }] }';
        write(cwd, 'tsconfig.json', root);
        write(cwd, 'vite.config.ts', SCANNING_VITE_CONFIG);
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        expect(readFileSync(join(cwd, 'tsconfig.json'), 'utf8')).toBe(root);
        expect(existsSync(join(cwd, 'tsconfig.app.json'))).toBe(false);
    });

    it('leaves an include array that never closes alone', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        write(cwd, 'tsconfig.json', '{ "include": ["src"');
        write(cwd, 'vite.config.ts', SCANNING_VITE_CONFIG);
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        expect(readFileSync(join(cwd, 'tsconfig.json'), 'utf8')).not.toContain('.csszyx/theme');
    });

    it('leaves a tsconfig without an include array alone', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        // The default include already covers a root `.d.ts`.
        const tsconfig = '{\n  "compilerOptions": {}\n}\n';
        write(cwd, 'tsconfig.json', tsconfig);
        write(cwd, 'vite.config.ts', SCANNING_VITE_CONFIG);
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        expect(readFileSync(join(cwd, 'tsconfig.json'), 'utf8')).toBe(tsconfig);
    });

    it('is a no-op on a tsconfig already referencing .csszyx and appends only the missing sz reference', async () => {
        mute();
        const cwd = tempRoot();
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        // tsconfig already mentions .csszyx AND already includes csszyx-env.d.ts.
        write(
            cwd,
            'tsconfig.json',
            JSON.stringify({
                include: ['src', './.csszyx/theme.d.ts', 'csszyx-env.d.ts'],
            }),
        );
        // An existing env file without the jsx reference → append path.
        write(cwd, 'csszyx-env.d.ts', '// pre-existing header\n');
        write(cwd, 'vite.config.ts', SCANNING_VITE_CONFIG);
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        await init({ yes: true, cwd });
        const env = readFileSync(join(cwd, 'csszyx-env.d.ts'), 'utf8');
        expect(env).toContain('pre-existing header');
        expect(env).toContain('@csszyx/types/jsx');
    });
});

describe('init interactive prompts and default cwd', () => {
    it('runs the prompt path (no --yes) using the current working directory', async () => {
        mute();
        vi.doMock('prompts', () => ({
            default: vi.fn(async () => ({
                setupGitignore: true,
                setupTsconfig: true,
            })),
        }));
        vi.resetModules();
        const { init: interactiveInit } = await import('../src/commands/init.js');
        const cwd = tempRoot();
        // hasTailwind true → the install-tailwind prompt is skipped (type: null);
        // hasTypeScript true → the tsconfig prompt is shown.
        write(
            cwd,
            'package.json',
            JSON.stringify({
                dependencies: { react: '^19', vite: '^7' },
                devDependencies: { tailwindcss: '^4' },
            }),
        );
        write(cwd, 'tsconfig.json', JSON.stringify({ include: ['src'] }));
        write(cwd, 'vite.config.ts', 'export default { plugins: [] };');
        write(cwd, 'src/index.css', '@import "tailwindcss";\n');
        const prev = process.cwd();
        try {
            process.chdir(cwd);
            await interactiveInit({}); // no cwd → process.cwd()
        } finally {
            process.chdir(prev);
        }
        // No `"type": "module"` in the fixture, so the name Node reads as ESM.
        expect(readFileSync(join(cwd, 'csszyx.config.mts'), 'utf8')).toContain('defineConfig({');
        vi.doUnmock('prompts');
    });
});
