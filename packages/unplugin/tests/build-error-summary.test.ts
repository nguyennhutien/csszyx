/**
 * A production build that reports findings at `error` ends with one line
 * saying it did not stop on them, and naming `csszyx check` as the gate
 * (TASK-13.104, ADR 0011: a build never fails on a level).
 *
 * dems read a log of errors followed by a green build as a build that had
 * missed them. The line is printed at the bundle close, after Vite's asset
 * table, so it drives a real `vite build` and reads the console.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build, createServer } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import webpack from 'webpack';

import { vitePlugin, webpackPlugin } from '../src/unplugin.js';

afterEach(() => {
    vi.restoreAllMocks();
});

const HEADER = '[csszyx] diagnostics-at-error:';

/**
 * Build one module in production and collect every console warning.
 *
 * @param source - The module's source.
 * @param options - What the case is about, when it is about more than the source.
 * @param options.quiet - The plugin's `quiet` option.
 * @param options.unimported - Files the module graph does not import.
 * @returns Every `console.warn` line.
 */
async function buildWarnings(
    source: string,
    options: { quiet?: 'nudges' | 'all'; unimported?: Record<string, string> } = {},
): Promise<string[]> {
    const { quiet } = options;
    const root = projectWith(source, options.unimported);
    const lines = collectWarnings();
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
        await build({
            root,
            configFile: false,
            logLevel: 'silent',
            plugins: [vitePlugin(quiet === undefined ? {} : { quiet }) as never],
            build: { write: false, rollupOptions: { external: [/^@csszyx\//, /^react/] } },
        });
    } finally {
        if (before === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = before;
    }
    return lines;
}

/**
 * Write a project whose entry imports `src/A.tsx`.
 *
 * @param source - `src/A.tsx`.
 * @param unimported - More files under the root that nothing imports.
 * @returns The project root.
 */
function projectWith(source: string, unimported: Record<string, string> = {}): string {
    const root = mkdtempSync(join(tmpdir(), 'csszyx-build-error-summary-'));
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'index.html'), '<script type="module" src="/src/main.ts"></script>');
    writeFileSync(join(root, 'src/A.tsx'), source);
    writeFileSync(join(root, 'src/main.ts'), "import { A } from './A';\nconsole.log(A);\n");
    for (const [file, text] of Object.entries(unimported)) writeFileSync(join(root, file), text);
    return root;
}

/**
 * Collect every `console.warn` line from now on.
 *
 * @returns The lines, filled as they are printed.
 */
function collectWarnings(): string[] {
    const lines: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
    });
    return lines;
}

/** A file the prescan reads and cannot parse. */
const BROKEN = 'export const B = () => <div sz={{ p: 4 }} className="x" ;\nconst = ;\n';

describe('the closing line of a build that reported findings at error', () => {
    it('prints once, last, with the count', async () => {
        const lines = await buildWarnings(
            "export const A = () => <div sz={{ zzz: 4, display: 'bogus' }} />;\n",
        );
        const closing = lines.filter(line => line.startsWith(HEADER));
        expect(closing).toHaveLength(1);
        expect(closing[0]).toContain('This build reported 2 finding(s) at `error`');
        expect(lines.at(-1)).toBe(closing[0]);
    }, 60_000);

    it('says nothing for a build with no finding at error', async () => {
        const lines = await buildWarnings('export const A = () => <div sz={{ p: 4 }} />;\n');
        expect(lines.some(line => line.startsWith(HEADER))).toBe(false);
    }, 60_000);

    it('stays under quiet: nudges, which keeps the errors', async () => {
        const lines = await buildWarnings('export const A = () => <div sz={{ zzz: 4 }} />;\n', {
            quiet: 'nudges',
        });
        expect(lines.filter(line => line.startsWith(HEADER))).toHaveLength(1);
    }, 60_000);

    it('is silent under quiet: true, which prints no error either', async () => {
        const lines = await buildWarnings('export const A = () => <div sz={{ zzz: 4 }} />;\n', {
            quiet: 'all',
        });
        expect(lines.some(line => line.startsWith(HEADER))).toBe(false);
    }, 60_000);

    it('counts a file the prescan could not parse, which no module imports', async () => {
        const alone = await buildWarnings('export const A = () => <div sz={{ p: 4 }} />;\n', {
            unimported: { 'src/B.tsx': BROKEN },
        });
        expect(alone.some(line => line.includes('parse-error'))).toBe(true);
        expect(alone.at(-1)).toContain('This build reported 1 finding(s) at `error`');

        const withKey = await buildWarnings('export const A = () => <div sz={{ zzz: 4 }} />;\n', {
            unimported: { 'src/B.tsx': BROKEN },
        });
        expect(withKey.at(-1)).toContain('This build reported 2 finding(s) at `error`');
    }, 60_000);

    it('caps the prescan lines per id and still counts every file', async () => {
        const unimported = Object.fromEntries(
            Array.from({ length: 11 }, (_, index) => [`src/B${index}.tsx`, BROKEN]),
        );
        const lines = await buildWarnings('export const A = () => <div sz={{ p: 4 }} />;\n', {
            unimported,
        });
        expect(lines.filter(line => line.startsWith('[csszyx] parse-error:'))).toHaveLength(10);
        expect(lines.some(line => line.includes('diagnostics-capped'))).toBe(true);
        expect(lines.at(-1)).toContain('This build reported 11 finding(s) at `error`');
    }, 60_000);

    it('is not printed when a dev server closes right after listing an error', async () => {
        const root = projectWith('export const A = () => <div sz={{ zzz: 4 }} />;\n');
        const lines = collectWarnings();
        const server = await createServer({
            root,
            configFile: false,
            logLevel: 'silent',
            server: { middlewareMode: true, ws: false },
            plugins: [vitePlugin({}) as never],
        });
        try {
            // Import analysis cannot resolve React here and rejects after
            // csszyx's transform has listed its findings, which is all the
            // case needs.
            await server.transformRequest('/src/A.tsx').catch(() => undefined);
            expect(lines.some(line => line.includes('unknown-key'))).toBe(true);
        } finally {
            await server.close();
        }
        expect(lines.some(line => line.startsWith(HEADER))).toBe(false);
    }, 60_000);

    it('closes a webpack build the same way', async () => {
        const root = projectWith('export const A = () => <div sz={{ p: 4 }} />;\n', {
            'src/B.tsx': BROKEN,
            'src/index.js': 'console.log(1);\n',
        });
        const lines = collectWarnings();
        await new Promise<void>((resolve, reject) => {
            webpack(
                {
                    mode: 'production',
                    context: root,
                    entry: './src/index.js',
                    output: { path: join(root, 'dist') },
                    plugins: [
                        webpackPlugin({ build: { cache: false } }) as webpack.WebpackPluginInstance,
                    ],
                },
                (error, stats) => {
                    if (error) reject(error);
                    else if (stats?.hasErrors()) reject(new Error(stats.toString('errors-only')));
                    else resolve();
                },
            );
        });
        expect(lines.filter(line => line.startsWith(HEADER))).toHaveLength(1);
        expect(lines.at(-1)).toContain('This build reported 1 finding(s) at `error`');
    }, 60_000);
});
