/**
 * `csszyx explain` prints what the build emits for an sz object, so a
 * developer can verify it without a build. What the build emits is pinned per
 * engine artifact in explain-engine.test.ts; this file pins what the command
 * prints for each kind of answer, and what the project's Tailwind says of the
 * classes.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { explain } from '../src/commands/explain.js';
import { removeTailwindProjects, tailwindProject } from './helpers/tailwind-project.js';

const PROJECT = tailwindProject({ 'app.css': '@import "tailwindcss";\n' });

const outsides: string[] = [];

/** @returns A directory with no package.json, removed after the file. */
function outside(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'csszyx-explain-'));
    outsides.push(dir);
    return dir;
}

// The first call loads the engine and compiles Tailwind: kept out of a case's time.
beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await run('{ p: 4 }');
    vi.restoreAllMocks();
    process.exitCode = undefined;
}, 60_000);

afterAll(() => {
    removeTailwindProjects();
    for (const dir of outsides) rmSync(dir, { recursive: true, force: true });
});

/**
 * Run `explain` in the Tailwind project.
 *
 * @param sz - The sz object literal.
 * @param json - Whether to print JSON.
 * @param cwd - The project.
 * @returns When the command is done.
 */
function run(sz: string, json = false, cwd = PROJECT): Promise<void> {
    return explain(sz, { json, cwd });
}

/**
 * Collect every printed line, colour codes removed.
 * @returns The lines printed so far, in order.
 */
function capture(): string[] {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
        lines.push(stripVTControlCharacters(parts.join(' ')));
    });
    return lines;
}

afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
});

describe('explain', () => {
    it('prints the className alone for a plain object', async () => {
        const lines = capture();
        await run("{ hover: { bg: 'blue-500' } }");
        expect(lines).toEqual(['hover:bg-blue-500']);
        expect(process.exitCode).toBeUndefined();
    });

    it('prints (no classes) for an object that yields none', async () => {
        const lines = capture();
        await run('{}');
        expect(lines).toEqual(['(no classes)']);
    });

    it('names the style variable a class reads at runtime', async () => {
        const lines = capture();
        await run('{ p: size }');
        expect(lines[0]).toBe('p-(--_sz-p)');
        expect(lines[1]).toMatch(/--_sz-p is set through the style attribute at runtime/);
        expect(lines).toHaveLength(2);
    });

    it("prints the engine's diagnostics after the className", async () => {
        const lines = capture();
        await run('{ foo: 4 }');
        expect(lines[0]).toBe('foo-4');
        expect(lines[1]).toContain('`foo` is not an sz property.');
        // The class it writes is dead too, which the project's Tailwind says.
        expect(lines[2]).toMatch(/^⚠ dead-class: `foo-4` produces no CSS/);
        expect(lines).toHaveLength(3);
    });

    it("reports a class the project's Tailwind serves no CSS for, and fails", async () => {
        const lines = capture();
        await run("{ z: 1.5, bg: 'blue-500' }");
        expect(lines).toEqual([
            'z-1.5 bg-blue-500',
            "⚠ dead-class: `z-1.5` produces no CSS: this project's Tailwind serves no such utility.\n" +
                "  help: fix the sz key or value: where the property takes a plain number (a font weight, a flex factor, a line-height ratio), write it in brackets (`weight: '[450]'`); a length, percentage, angle or time takes its unit (`toPos: '12.5%'`, `duration: '150ms'`); or define the class with Tailwind's `@utility`; `csszyx check --rule dead-class` lists every one.\n" +
                '  note: the class is still emitted, and it styles nothing.',
        ]);
        expect(process.exitCode).toBe(1);
    });

    it('reports at the level the config sets, failing only on an error', async () => {
        const cwd = tailwindProject({
            'app.css': '@import "tailwindcss";\n',
            'csszyx.config.mjs':
                "export default { diagnostics: { rules: { 'dead-class': 'warn' } } };",
        });
        const lines = capture();
        await run('{ z: 1.5 }', false, cwd);
        expect(lines[1]).toMatch(/^⚠ dead-class: `z-1.5`/);
        expect(process.exitCode).toBeUndefined();
    });

    it('lowers and asks under the prefix the project sets', async () => {
        const cwd = tailwindProject({ 'app.css': '@import "tailwindcss" prefix(tw);\n' });
        const lines = capture();
        await run('{ p: 4, z: 1.5 }', false, cwd);
        expect(lines[0]).toBe('tw:p-4 tw:z-1.5');
        expect(lines.slice(1)).toEqual([expect.stringMatching(/^⚠ dead-class: `tw:z-1.5`/)]);
    });

    it('says the classes were not asked about outside a project', async () => {
        const lines = capture();
        await run('{ z: 1.5 }', false, outside());
        expect(lines[0]).toBe('z-1.5');
        expect(lines[1]).toMatch(
            /^ℹ Not checked against the project's Tailwind: .* has no package\.json, so no stylesheet was read\.\n {2}help: run inside the app's directory, or pass `--cwd <app-dir>`\.$/,
        );
        expect(process.exitCode).toBeUndefined();
    });

    it('prints one JSON document with --json', async () => {
        const lines = capture();
        await run('{ p: size, foo: 4 }', true);
        expect(lines).toHaveLength(1);
        expect(JSON.parse(lines[0])).toEqual({
            className: 'foo-4 p-(--_sz-p)',
            runtimeValues: ['--_sz-p'],
            diagnostics: [
                expect.objectContaining({
                    code: 'unknown-key',
                    url: 'https://csszyx.com/e/unknown-key',
                }),
            ],
            classFindings: [
                {
                    code: 'dead-class',
                    className: 'foo-4',
                    level: 'error',
                    message:
                        "`foo-4` produces no CSS: this project's Tailwind serves no such utility.",
                    help: "fix the sz key or value: where the property takes a plain number (a font weight, a flex factor, a line-height ratio), write it in brackets (`weight: '[450]'`); a length, percentage, angle or time takes its unit (`toPos: '12.5%'`, `duration: '150ms'`); or define the class with Tailwind's `@utility`; `csszyx check --rule dead-class` lists every one.",
                    note: 'the class is still emitted, and it styles nothing.',
                    url: 'https://csszyx.com/e/dead-class',
                },
            ],
        });
        expect(process.exitCode).toBe(1);
    });

    it('reads the project in the current directory by default', async () => {
        vi.spyOn(process, 'cwd').mockReturnValue(PROJECT);
        const lines = capture();
        await explain('{ z: 1.5 }');
        expect(lines[1]).toMatch(/^⚠ dead-class: `z-1.5`/);
    });

    it('says nothing of the project for an object with no class', async () => {
        const lines = capture();
        await run('{}', false, outside());
        expect(lines).toEqual(['(no classes)']);
    });

    it('sorts each class as `csszyx check` does, and leaves out a kind set `off`', async () => {
        const cwd = tailwindProject({
            'app.css': '@import "tailwindcss";\n@theme {\n  --color-direct: 17, 119, 224;\n}\n',
            'csszyx.config.mjs':
                "export default { diagnostics: { rules: { 'inert-keyword': 'off' } } };",
        });
        const lines = capture();
        await run(
            "{ hidden: { p: 4 }, ring: 'inherit', bg: { color: 'direct', op: 30 }, z: 1.5 }",
            true,
            cwd,
        );
        const findings = JSON.parse(lines[0]).classFindings;
        expect(
            findings.map((finding: { code: string; className: string }) => [
                finding.code,
                finding.className,
            ]),
        ).toEqual([
            ['dead-class', 'z-1.5'],
            ['unserved-variant', 'hidden:p-4'],
            ['broken-opacity', 'bg-direct/30'],
        ]);
        expect(process.exitCode).toBe(1);
    });

    it('reports a CSS-wide keyword no property takes as `inert-keyword`', async () => {
        const lines = capture();
        await run("{ ring: 'inherit' }", true);
        expect(JSON.parse(lines[0]).classFindings).toEqual([
            expect.objectContaining({
                code: 'inert-keyword',
                className: 'ring-inherit',
                message: expect.stringContaining('sets no property to `inherit`'),
            }),
        ]);
    });

    it("applies the config's overrides for the file it is given", async () => {
        const cwd = tailwindProject({
            'app.css': '@import "tailwindcss";\n',
            'csszyx.config.mjs':
                "export default { diagnostics: { overrides: [{ files: ['src/legacy/**'], rules: { 'dead-class': 'info' } }] } };",
        });
        const lines = capture();
        await explain('{ z: 1.5 }', { cwd, file: path.join(cwd, 'src/legacy/A.tsx') });
        // An `info` finding is said as information, and does not fail.
        expect(lines[1]).toMatch(/^ℹ dead-class: `z-1.5`/);
        expect(process.exitCode).toBeUndefined();
        await explain('{ z: 1.5 }', { cwd, file: 'src/A.tsx' });
        expect(process.exitCode).toBe(1);
    });

    it('asks nothing where the stylesheets set different prefixes, and says so', async () => {
        const cwd = tailwindProject({
            'a.css': '@import "tailwindcss" prefix(tw);\n',
            'b.css': '@import "tailwindcss";\n',
        });
        const lines = capture();
        await run('{ z: 1.5 }', false, cwd);
        expect(lines[1]).toMatch(
            /^ℹ Not checked against the project's Tailwind: the Tailwind stylesheets set different prefixes/,
        );
        expect(process.exitCode).toBeUndefined();
    });

    it('prints a runtime-only refusal as JSON, with the reason the build gave', async () => {
        const lines = capture();
        await run('{ ...props }', true);
        const { error } = JSON.parse(lines[0]);
        expect(error.code).toBe('explain-input-invalid');
        expect(error.diagnostics).toEqual([expect.stringMatching(/unresolvable-spread/)]);
        expect(process.exitCode).toBe(1);
    });

    it('fails on a --cwd that does not exist, not as a project without a package.json', async () => {
        const missing = path.join(outside(), 'nope');
        const lines = capture();
        await run('{ z: 1.5 }', false, missing);
        expect(lines).toEqual([
            `✗ \`${missing}\` does not exist.\n  help: pass the project's directory to \`--cwd\`.`,
        ]);
        expect(process.exitCode).toBe(1);
        process.exitCode = undefined;
        await run('{ z: 1.5 }', true, missing);
        expect(JSON.parse(lines[1]).error.message).toBe(`\`${missing}\` does not exist.`);
        expect(process.exitCode).toBe(1);
    });

    it('prints a refusal as JSON with --json', async () => {
        const lines = capture();
        await run('{ p:', true);
        expect(JSON.parse(lines[0])).toEqual({
            error: {
                code: 'parse-error',
                message: 'This `sz` value could not be parsed as a JavaScript expression.',
                help: 'write the value as an object literal, such as `{ p: 4 }`.',
                note: 'the attribute is left as written, and no class is generated for it.',
                url: 'https://csszyx.com/e/parse-error',
                diagnostics: [],
            },
        });
        expect(process.exitCode).toBe(1);
    });

    it('says where the project has no Tailwind stylesheet to ask', async () => {
        const lines = capture();
        await run('{ z: 1.5 }', false, tailwindProject({}));
        expect(lines).toEqual([
            'z-1.5',
            "ℹ Not checked against the project's Tailwind: this project has no Tailwind stylesheet.\n" +
                "  help: run inside the app's directory, or pass `--cwd <app-dir>`.",
        ]);
    });

    it('says where no stylesheet of the project compiles to ask', async () => {
        const cwd = tailwindProject({ 'app.css': '@import "tailwindcss";\n' }, { tailwind: false });
        const lines = capture();
        await run('{ p: 4 }', true, cwd);
        expect(JSON.parse(lines[0]).classesUnchecked).toContain('could not resolve tailwindcss');
    });

    it('fails, naming the runtime fallback and its reason, for an object the build leaves to `_sz()`', async () => {
        const lines = capture();
        await run('{ ...props }');
        expect(lines).toHaveLength(2);
        expect(lines[0]).toBe(
            '[csszyx] explain-input-invalid:\n' +
                '  The build emits no classes for `{ ...props }`, because `_sz()` resolves it at runtime.\n' +
                '  help: write its values as literals to see the classes the build emits; a warning printed below, when there is one, names the value that needs the runtime.\n' +
                '  docs: https://csszyx.com/e/explain-input-invalid',
        );
        // The engine's own line names the value, under the refusal.
        expect(lines[1]).toMatch(/^⚠ \[csszyx\] unresolvable-spread/);
        expect(process.exitCode).toBe(1);
    });

    it('fails on a syntax error', async () => {
        const lines = capture();
        await run('{ p:');
        expect(lines).toEqual([
            '[csszyx] parse-error:\n' +
                '  This `sz` value could not be parsed as a JavaScript expression.\n' +
                '  help: write the value as an object literal, such as `{ p: 4 }`.\n' +
                '  note: the attribute is left as written, and no class is generated for it.\n' +
                '  docs: https://csszyx.com/e/parse-error',
        ]);
        expect(process.exitCode).toBe(1);
    });
});
