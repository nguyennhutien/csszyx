import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { nextPrebuild } from '../src/commands/next-prebuild.js';
import { linkTailwind } from './link-tailwind.js';

const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

function tempRoot(): string {
    const dir = mkdtempSync(join(tmpdir(), 'csszyx-cli-prebuild-'));
    tempDirs.push(dir);
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"app","private":true}\n', 'utf8');
    return dir;
}

/**
 * An app root that resolves Tailwind v4 the way an installed project does.
 *
 * @param css - The app's global stylesheet.
 * @returns Absolute project root.
 */
function tailwindApp(css: string): string {
    const root = realpathSync(tempRoot());
    linkTailwind(root);
    mkdirSync(join(root, 'app'), { recursive: true });
    writeFileSync(join(root, 'app/globals.css'), css, 'utf8');
    writeFileSync(join(root, 'app/page.tsx'), 'export default () => <div sz={{ p: 4 }} />;\n');
    return root;
}

/**
 * Run the generated registration module the way a bundle would.
 *
 * @param file - Path of the module.
 * @returns What it registers.
 */
function registrations(file: string): {
    unserved: string[];
    table: [Record<string, number>, number[][]];
} {
    let unserved: string[] = [];
    let table: [Record<string, number>, number[][]] = [{}, []];
    runInNewContext(readFileSync(file, 'utf8').replace(/^import .*;$/m, ''), {
        registerUnservedClasses(value: string[]) {
            unserved = value;
        },
        registerMergeSignatures(value: [Record<string, number>, number[][]]) {
            table = value;
        },
    });
    return { unserved, table };
}

describe('csszyx next-prebuild command', () => {
    it('records the stylesheet facts first and safelists the prefixed classes', async () => {
        const root = tailwindApp('@import "tailwindcss" prefix(tw);\n');
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const code = await nextPrebuild({
                root,
                cwd: root,
                mode: 'development',
                parserMode: 'wasm',
                json: true,
            });
            expect(code).toBe(0);

            const summary = JSON.parse(logSpy.mock.calls.flat().join('\n')) as {
                safelistOutputPath: string;
            };
            expect(readFileSync(summary.safelistOutputPath, 'utf8').split('\n')).toContain(
                'tw:p-4',
            );
            expect(existsSync(join(root, '.csszyx/cache/stylesheet-facts.json'))).toBe(true);
        } finally {
            logSpy.mockRestore();
        }
    }, 60_000);

    it('writes the merge table and unserved list the Turbopack loader imports', async () => {
        const root = tailwindApp(
            '@import "tailwindcss";\n@theme { --color-brand: #00f; --color-accent: #f00; }\n',
        );
        writeFileSync(
            join(root, 'app/page.tsx'),
            [
                "import { szcn } from '@csszyx/runtime';",
                'export default () => (',
                "    <div className={szcn('pb-2 mt-2 text-brand', 'p-4 text-accent')} sz={{ m: 4 }} />",
                ');',
            ].join('\n'),
        );
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            expect(
                await nextPrebuild({
                    root,
                    cwd: root,
                    mode: 'development',
                    parserMode: 'wasm',
                    json: true,
                }),
            ).toBe(0);
            const { unserved, table } = registrations(join(root, '.csszyx/merge-registration.mjs'));
            expect(unserved).toEqual([]);
            const [ids, coverage] = table;
            // The census: what lowering emitted, what className wrote, what szcn
            // was handed. A class that shares nothing with another is left out
            // of the table, so each one here pairs with another: `m-4` from
            // lowering covers `mt-2`.
            expect(Object.keys(ids)).toEqual(
                expect.arrayContaining(['m-4', 'mt-2', 'pb-2', 'p-4', 'text-brand', 'text-accent']),
            );
            expect(coverage[ids['m-4'] as number]).toContain(ids['mt-2']);
            // `p-4` covers `pb-2`, and the theme colours cover each other, with
            // nothing registered by hand: the project's own Tailwind compiled them.
            expect(coverage[ids['p-4'] as number]).toContain(ids['pb-2']);
            expect(coverage[ids['text-accent'] as number]).toContain(ids['text-brand']);
        } finally {
            logSpy.mockRestore();
        }
    }, 60_000);

    it('writes the diagnostic policy the Turbopack loader reads, warning about its problems', async () => {
        // The loader cannot import a TypeScript config, so the prebuild resolves
        // it into `.csszyx/` beside the merge table.
        const root = tailwindApp('@import "tailwindcss";\n');
        writeFileSync(
            join(root, 'csszyx.config.mjs'),
            "import rules from './csszyx.levels.mjs';\nexport default { diagnostics: { rules } };",
        );
        writeFileSync(
            join(root, 'csszyx.levels.mjs'),
            "export default { 'dead-class': 'warn', 'dead-clas': 'off' };",
        );
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            expect(
                await nextPrebuild({
                    root,
                    cwd: root,
                    mode: 'development',
                    parserMode: 'wasm',
                    json: true,
                }),
            ).toBe(0);
            const state = JSON.parse(
                readFileSync(join(root, '.csszyx/diagnostic-policy.json'), 'utf8'),
            ) as {
                format: number;
                config: { rules: Record<string, string> };
                inputs: Array<{ file: string; size: number }>;
            };
            expect(state.format).toBe(2);
            expect(state.config.rules).toEqual({ 'dead-class': 'warn' });
            // The files the load read, so jest and the loader see an edit to either.
            expect(state.inputs.map(input => input.file)).toEqual([
                'csszyx.config.mjs',
                'csszyx.levels.mjs',
            ]);
            expect(warnSpy.mock.calls.flat().join('\n')).toContain(
                '    help: write `dead-class` if you meant it; https://csszyx.com/docs/reference/warnings/ lists every id.',
            );
        } finally {
            logSpy.mockRestore();
            warnSpy.mockRestore();
        }
    }, 60_000);

    describe('the sz classes the project Tailwind serves nothing for', () => {
        /**
         * Prebuild an app whose page emits two dead classes and a served one.
         *
         * @param config - `csszyx.config.mjs`, when the case sets levels.
         * @returns The dead-class lines printed.
         */
        async function deadLines(config?: string): Promise<string[]> {
            const root = tailwindApp('@import "tailwindcss";\n');
            writeFileSync(
                join(root, 'app/page.tsx'),
                "export default () => <div sz={{ break: 'bogus', justify: 'safe-center', p: 4 }} />;\n",
            );
            if (config !== undefined) writeFileSync(join(root, 'csszyx.config.mjs'), config);
            const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
            try {
                expect(
                    await nextPrebuild({ root, cwd: root, mode: 'production', parserMode: 'wasm' }),
                ).toBe(0);
                return warnSpy.mock.calls
                    .map(call => String(call[0]))
                    .filter(line => line.startsWith('[csszyx] dead-class: '));
            } finally {
                logSpy.mockRestore();
                warnSpy.mockRestore();
            }
        }

        it('names each one with the file, line, column and key that emit it, and still succeeds', async () => {
            const lines = await deadLines();
            const column = (key: string): number =>
                "export default () => <div sz={{ break: 'bogus', justify: 'safe-center', p: 4 }} />;".indexOf(
                    key,
                ) + 1;
            expect(lines).toHaveLength(2);
            expect(lines[0]).toContain(
                `[csszyx] dead-class: app/page.tsx:1:${column('break')}\n  \`break-bogus\` (\`break: 'bogus'\`) produces no CSS: this project's Tailwind serves no such utility.`,
            );
            expect(lines[1]).toContain(
                `[csszyx] dead-class: app/page.tsx:1:${column('justify')}\n  \`justify-safe-center\` (\`justify: 'safe-center'\`) produces no CSS`,
            );
        }, 60_000);

        it('says nothing when the config sets dead-class to off', async () => {
            expect(
                await deadLines(
                    "export default { diagnostics: { rules: { 'dead-class': 'off' } } };",
                ),
            ).toEqual([]);
        }, 60_000);
    });

    it.each(['diagnostic-policy.json', 'imported-static-sz.json'])(
        'still succeeds, and names %s, when it cannot be written',
        async file => {
            const root = tailwindApp('@import "tailwindcss";\n');
            // A directory where the file goes: the write fails, the prebuild does not.
            mkdirSync(join(root, '.csszyx', file), { recursive: true });
            const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
            try {
                expect(
                    await nextPrebuild({
                        root,
                        cwd: root,
                        mode: 'development',
                        parserMode: 'wasm',
                        json: true,
                    }),
                ).toBe(0);
                const warned = warnSpy.mock.calls.flat().join('\n');
                expect(warned).toContain(`could not write .csszyx/${file}: EISDIR`);
                expect(warned).toContain(
                    'may use another `importedStaticSz` than the one the safelist was written with',
                );
            } finally {
                logSpy.mockRestore();
                warnSpy.mockRestore();
            }
        },
        60_000,
    );

    it('names the variant table, not the merge table, when only it cannot be written (TASK-13.82)', async () => {
        const root = tailwindApp('@import "tailwindcss";\n');
        // A dead class, whose finding is computed before the table is written.
        writeFileSync(
            join(root, 'app/page.tsx'),
            "export default () => <div sz={{ break: 'bogus', p: 4 }} />;\n",
        );
        mkdirSync(join(root, '.csszyx/variant-table.mjs'), { recursive: true });
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            expect(
                await nextPrebuild({
                    root,
                    cwd: root,
                    mode: 'production',
                    parserMode: 'wasm',
                    json: true,
                }),
            ).toBe(0);
            const warned = warnSpy.mock.calls.flat().join('\n');
            expect(warned).toContain('could not write .csszyx/variant-table.mjs');
            expect(warned).not.toContain('merge-registration.mjs');
            expect(warned).toContain('reads the variants of the file an earlier run left there');
            expect(warned).toContain('[csszyx] dead-class: app/page.tsx');
        } finally {
            logSpy.mockRestore();
            warnSpy.mockRestore();
        }
    }, 60_000);

    it('still succeeds, and says so, when the merge table cannot be written', async () => {
        // The safelist the build needs is already written by then; the table
        // only lets Turbopack and jest merge. Failing the prebuild over it
        // would stop a build that has everything it needs.
        const root = tailwindApp('@import "tailwindcss";\n');
        mkdirSync(join(root, '.csszyx/merge-registration.mjs'), { recursive: true });
        writeFileSync(join(root, '.csszyx/merge-registration.mjs/keep'), '');
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            expect(
                await nextPrebuild({ root, cwd: root, mode: 'development', parserMode: 'wasm' }),
            ).toBe(0);
            expect(warnSpy.mock.calls.map(call => String(call[0])).join('\n')).toContain(
                'merge-registration',
            );
        } finally {
            logSpy.mockRestore();
            warnSpy.mockRestore();
        }
    }, 60_000);

    it('reads only the stylesheets it is told the app loads', async () => {
        const root = tailwindApp('@import "tailwindcss" prefix(tw);\n');
        mkdirSync(join(root, 'legacy'), { recursive: true });
        writeFileSync(join(root, 'legacy/old.css'), '@import "tailwindcss";\n');
        // A leftover that never reaches Tailwind and no longer compiles: a warning, not a stop.
        writeFileSync(join(root, 'legacy/broken.css'), '@import "./gone.css";\n');
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const code = await nextPrebuild({
                root,
                cwd: root,
                mode: 'development',
                parserMode: 'wasm',
                tailwindStylesheet: ['app/globals.css', 'legacy/broken.css'],
                json: true,
            });

            expect(code).toBe(0);
            expect(warnSpy.mock.calls.flat().join('\n')).toContain('legacy/broken.css');
        } finally {
            logSpy.mockRestore();
        }
    }, 60_000);

    it('resolves a glob, writes shards, and prints a JSON summary', async () => {
        const root = tempRoot();
        writeFileSync(
            join(root, 'src/App.tsx'),
            'export const App=()=> <div sz={{ p: 4, bg: "emerald-500" }} />;',
        );
        writeFileSync(join(root, 'src/Card.tsx'), 'export const Card=()=> <div sz={{ m: 2 }} />;');

        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const code = await nextPrebuild({
                root,
                cwd: root,
                mode: 'production',
                parserMode: 'wasm',
                json: true,
            });
            expect(code).toBe(0);

            const printed = logSpy.mock.calls.flat().join('\n');
            const summary = JSON.parse(printed) as {
                ok: boolean;
                scannedCount: number;
                transformedCount: number;
                sourceCount: number;
                classCount: number;
                manifestPath: string;
                safelistOutputPath: string;
            };
            expect(summary.ok).toBe(true);
            expect(summary.scannedCount).toBe(2);
            expect(summary.transformedCount).toBe(2);
            expect(summary.sourceCount).toBe(2);
            expect(summary.classCount).toBeGreaterThanOrEqual(3);
            expect(existsSync(summary.manifestPath)).toBe(true);
            expect(readFileSync(summary.safelistOutputPath, 'utf8')).toContain('p-4');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('discovers a root-level Next app directory by default', async () => {
        const root = tempRoot();
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(
            join(root, 'app/page.tsx'),
            'export default function Page(){return <main sz={{ p: 6 }} />;}',
        );

        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const code = await nextPrebuild({
                root,
                cwd: root,
                mode: 'development',
                parserMode: 'wasm',
                json: true,
            });
            expect(code).toBe(0);
            const printed = logSpy.mock.calls.flat().join('\n');
            const summary = JSON.parse(printed) as {
                scannedCount: number;
                safelistOutputPath: string;
            };
            expect(summary.scannedCount).toBe(1);
            expect(readFileSync(summary.safelistOutputPath, 'utf8')).toContain('p-6');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('exits non-zero with reason when the pattern matches no files', async () => {
        const root = tempRoot();
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const code = await nextPrebuild({
                root,
                cwd: root,
                pattern: 'src/**/*.does-not-exist',
                json: true,
            });
            expect(code).toBe(1);
            const printed = logSpy.mock.calls.flat().join('\n');
            const summary = JSON.parse(printed) as { ok: boolean; reason: string };
            expect(summary.ok).toBe(false);
            expect(summary.reason).toBe('no-files-matched');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('honors --ignore patterns when resolving files', async () => {
        const root = tempRoot();
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div sz={{ p: 4 }} />;');
        mkdirSync(join(root, 'src/__skip__'), { recursive: true });
        writeFileSync(
            join(root, 'src/__skip__/Skipped.tsx'),
            'export const S=()=> <div sz={{ p: 99 }} />;',
        );

        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const code = await nextPrebuild({
                root,
                cwd: root,
                mode: 'production',
                parserMode: 'wasm',
                json: true,
                extraIgnore: ['**/__skip__/**'],
            });
            expect(code).toBe(0);
            const printed = logSpy.mock.calls.flat().join('\n');
            const summary = JSON.parse(printed) as {
                scannedCount: number;
                safelistOutputPath: string;
            };
            expect(summary.scannedCount).toBe(1);
            expect(readFileSync(summary.safelistOutputPath, 'utf8')).toContain('p-4');
            expect(readFileSync(summary.safelistOutputPath, 'utf8')).not.toContain('p-99');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('rejects invalid mode values with a JSON error', async () => {
        const root = tempRoot();
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div />;');
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const code = await nextPrebuild({
                root,
                cwd: root,
                mode: 'staging' as 'production',
                json: true,
            });
            expect(code).toBe(1);
            const printed = logSpy.mock.calls.flat().join('\n');
            const summary = JSON.parse(printed) as { ok: boolean; reason: string };
            expect(summary.ok).toBe(false);
            expect(summary.reason).toContain(
                '[csszyx] cli-option-invalid:\n' +
                    '  `--mode staging` is not a mode this command takes, so the command did not run.\n' +
                    '  help: pass `--mode development` or `--mode production`, or leave it out for `production`.',
            );
        } finally {
            logSpy.mockRestore();
        }
    });

    it('rejects invalid parser mode values with a JSON error', async () => {
        const root = tempRoot();
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div />;');
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const code = await nextPrebuild({
                root,
                cwd: root,
                parserMode: 'swc' as 'rust',
                json: true,
            });
            expect(code).toBe(1);
            const printed = logSpy.mock.calls.flat().join('\n');
            const summary = JSON.parse(printed) as { ok: boolean; reason: string };
            expect(summary.ok).toBe(false);
            expect(summary.reason).toContain(
                '  `--parser-mode swc` is not a parser this command takes, so the command did not run.\n' +
                    '  help: pass `--parser-mode rust` or `--parser-mode wasm`, or leave it out for `rust`.',
            );
        } finally {
            logSpy.mockRestore();
        }
    });
});

describe('importedStaticSz in csszyx.config on `next prebuild`', () => {
    /**
     * An app whose page imports a style object, with a config setting the key.
     *
     * @param importedStaticSz - The value the config sets.
     * @returns The root.
     */
    function appImporting(importedStaticSz: boolean): string {
        const root = tailwindApp('@import "tailwindcss";\n');
        writeFileSync(join(root, 'app/styles.ts'), 'export const cardSz = { p: 7 };\n');
        writeFileSync(
            join(root, 'app/page.tsx'),
            "import { cardSz } from './styles';\nexport default () => <div sz={cardSz} />;\n",
        );
        writeFileSync(
            join(root, 'csszyx.config.mjs'),
            `export default { importedStaticSz: ${importedStaticSz} };\n`,
        );
        return root;
    }

    /**
     * Run the prebuild and read the safelist it wrote.
     *
     * @param root - The app root.
     * @param flag - The command's own flag, when the case writes one.
     * @returns The safelisted classes and what the run warned.
     */
    async function prebuild(
        root: string,
        flag?: boolean,
    ): Promise<{ classes: string[]; warned: string }> {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const code = await nextPrebuild({
                root,
                cwd: root,
                mode: 'development',
                parserMode: 'wasm',
                json: true,
                ...(flag === undefined ? {} : { importedStaticSz: flag }),
            });
            expect(code).toBe(0);
            const summary = JSON.parse(log.mock.calls.flat().join('\n')) as {
                safelistOutputPath: string;
            };
            return {
                classes: readFileSync(summary.safelistOutputPath, 'utf8').split('\n'),
                warned: warn.mock.calls.flat().map(String).join('\n'),
            };
        } finally {
            log.mockRestore();
            warn.mockRestore();
        }
    }

    it('leaves the imported object out of the safelist when the config turns it off', async () => {
        const { classes, warned } = await prebuild(appImporting(false));
        expect(classes).not.toContain('p-7');
        expect(warned).not.toContain('importedStaticSz');
    }, 60_000);

    it('takes the config over the flag, and says the two disagree', async () => {
        const { classes, warned } = await prebuild(appImporting(false), true);
        expect(classes).not.toContain('p-7');
        expect(warned).toContain('`importedStaticSz` is `false` in csszyx.config and `true` in');
    }, 60_000);

    it('safelists the imported object when the config leaves it on', async () => {
        const { classes } = await prebuild(appImporting(true));
        expect(classes).toContain('p-7');
    }, 60_000);
});
