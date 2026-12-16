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

import { build } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { vitePlugin } from '../src/unplugin.js';

afterEach(() => {
    vi.restoreAllMocks();
});

const HEADER = '[csszyx] diagnostics-at-error:';

/**
 * Build one module in production and collect every console warning.
 *
 * @param source - The module's source.
 * @param quiet - The plugin's `quiet` option, when the case is about it.
 * @returns Every `console.warn` line.
 */
async function buildWarnings(source: string, quiet?: 'nudges' | 'all'): Promise<string[]> {
    const root = mkdtempSync(join(tmpdir(), 'csszyx-build-error-summary-'));
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'index.html'), '<script type="module" src="/src/main.ts"></script>');
    writeFileSync(join(root, 'src/A.tsx'), source);
    writeFileSync(join(root, 'src/main.ts'), "import { A } from './A';\nconsole.log(A);\n");
    const lines: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
    });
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
        const lines = await buildWarnings(
            'export const A = () => <div sz={{ zzz: 4 }} />;\n',
            'nudges',
        );
        expect(lines.filter(line => line.startsWith(HEADER))).toHaveLength(1);
    }, 60_000);

    it('is silent under quiet: true, which prints no error either', async () => {
        const lines = await buildWarnings(
            'export const A = () => <div sz={{ zzz: 4 }} />;\n',
            'all',
        );
        expect(lines.some(line => line.startsWith(HEADER))).toBe(false);
    }, 60_000);
});
