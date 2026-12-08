/**
 * The Turbopack loader compiling a style object from another module.
 *
 * The resolver has its own unit net; this is the loader keeping the bargain
 * that made resolution allowable at all. Two things have to be true together:
 * the attribute lowers into a class, AND the provider is declared to the
 * watcher. Compiling without declaring is the failure this lane refused to
 * risk for as long as it did — the importer would keep serving the value the
 * style module had before an edit, which is worse than the runtime path it
 * would otherwise have taken.
 */
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeDiagnosticPolicyState } from '../src/csszyx-config-file.js';
import { createDiagnosticPolicy } from '../src/diagnostic-policy.js';
import { diagnosticPolicyInputs } from '../src/diagnostic-policy-inputs.js';
import { clearNextAliasCache } from '../src/next-cross-module.js';
import { type NextTurboLoaderContext, runNextTurboLoader } from '../src/next-turbo-loader.js';

const roots: string[] = [];

const OPTIONS = {
    parserMode: 'auto',
    config: { mangleVars: false },
    nextVersion: '16.2.7',
    csszyxVersion: '0.9.0',
    compilerVersion: '0.9.0',
    nativeVersion: '0.9.0-test',
    writeOptions: { retryDelayMs: 0 },
} as const;

const IMPORTER =
    "import { cardSz } from '@/app/styles';\nexport default () => <div sz={cardSz} />;\n";

/**
 * Build a Next-shaped project whose page imports its styles through `@/`.
 *
 * @param extra - Extra files to write, project-relative.
 * @returns The root, the page path, and a loader context recording deps.
 */
function project(extra: Record<string, string> = {}): {
    root: string;
    filename: string;
    ctx: NextTurboLoaderContext & { dependencies: string[] };
} {
    const root = mkdtempSync(join(tmpdir(), 'csszyx-next-xmod-loader-'));
    roots.push(root);
    mkdirSync(join(root, 'app'), { recursive: true });
    // The Next root resolver walks up to the nearest package.json.
    writeFileSync(join(root, 'package.json'), '{"name":"fixture"}\n');
    writeFileSync(
        join(root, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { paths: { '@/*': ['./*'] } } }),
    );
    writeFileSync(join(root, 'app/styles.ts'), 'export const cardSz = { p: 7 };\n');
    for (const [name, contents] of Object.entries(extra)) {
        writeFileSync(join(root, name), contents);
    }
    const filename = join(root, 'app/page.tsx');
    writeFileSync(filename, IMPORTER);

    const dependencies: string[] = [];
    const ctx = {
        resourcePath: filename,
        rootContext: root,
        context: join(root, 'app'),
        mode: 'development',
        addDependency: (file: string) => {
            dependencies.push(file);
        },
        dependencies,
    } as unknown as NextTurboLoaderContext & { dependencies: string[] };
    return { root, filename, ctx };
}

beforeEach(() => {
    clearNextAliasCache();
});

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('the Turbopack loader and an imported style object', () => {
    it('compiles it and declares the provider it read', () => {
        const { root, ctx } = project();
        const result = runNextTurboLoader(IMPORTER, ctx, { ...OPTIONS, importedStaticSz: true });

        expect(result.code).toContain('className="p-7"');
        expect(result.code).not.toContain('_sz(');
        expect(ctx.dependencies).toContain(join(root, 'app/styles.ts'));
    });

    it('keeps the runtime path when the setting is turned off', () => {
        const { ctx } = project();
        const result = runNextTurboLoader(IMPORTER, ctx, { ...OPTIONS, importedStaticSz: false });

        expect(result.code).toContain('_sz(cardSz)');
        expect(result.code).not.toContain('className="p-7"');
    });

    it('declares the provider even when it compiles nothing from it', () => {
        // The declaration is what lets a LATER edit reach this importer, and by
        // then the loader is not running to notice it had nothing to say now.
        const { root, ctx } = project();
        runNextTurboLoader(IMPORTER, ctx, OPTIONS);

        expect(ctx.dependencies).toContain(join(root, 'app/styles.ts'));
    });

    it('recompiles against the edited provider rather than a cached value', () => {
        // Same importer, same options, changed provider. The transform cache
        // keys on the file's own source, so without the resolved entries in
        // that key the second run would replay the first one's output.
        const { root, ctx } = project();
        const first = runNextTurboLoader(IMPORTER, ctx, { ...OPTIONS, importedStaticSz: true });
        expect(first.code).toContain('className="p-7"');

        writeFileSync(join(root, 'app/styles.ts'), 'export const cardSz = { p: 9 };\n');
        const second = runNextTurboLoader(IMPORTER, ctx, { ...OPTIONS, importedStaticSz: true });

        expect(second.code).toContain('className="p-9"');
    });
});

describe('the Turbopack loader and importedStaticSz in csszyx.config', () => {
    /**
     * Write the state `csszyx next prebuild` resolves `csszyx.config` into.
     *
     * @param root - The project root.
     * @param importedStaticSz - The value the config sets.
     */
    function stateWith(root: string, importedStaticSz: boolean): void {
        writeFileSync(
            join(root, 'csszyx.config.mjs'),
            `export default { importedStaticSz: ${importedStaticSz} };\n`,
        );
        writeDiagnosticPolicyState(
            root,
            createDiagnosticPolicy(undefined, { importedStaticSz }),
            diagnosticPolicyInputs(root),
        );
    }

    it('keeps the runtime path when the config turns it off', () => {
        const { root, ctx } = project();
        stateWith(root, false);
        const result = runNextTurboLoader(IMPORTER, ctx, OPTIONS);

        expect(result.code).toContain('_sz(cardSz)');
        expect(result.code).not.toContain('className="p-7"');
    });

    it('takes the config over the loader option', () => {
        const { root, ctx } = project();
        stateWith(root, false);
        const result = runNextTurboLoader(IMPORTER, ctx, { ...OPTIONS, importedStaticSz: true });

        expect(result.code).toContain('_sz(cardSz)');
    });

    it('reads a key file rewritten within one timestamp tick', () => {
        // Two writes of the watch can land in one tick of the file system's
        // clock; the loader must not keep the first value for the second.
        const { root, ctx } = project();
        const keyFile = join(root, '.csszyx', 'imported-static-sz.json');
        // Whole seconds, so both writes carry the very same `mtimeMs`.
        const tick = Math.floor(Date.now() / 1000);
        stateWith(root, false);
        utimesSync(keyFile, tick, tick);
        expect(runNextTurboLoader(IMPORTER, ctx, OPTIONS).code).toContain('_sz(cardSz)');
        stateWith(root, true);
        utimesSync(keyFile, tick, tick);
        expect(statSync(keyFile).mtimeMs).toBe(tick * 1000);

        expect(runNextTurboLoader(IMPORTER, ctx, OPTIONS).code).toContain('className="p-7"');
    });

    // A module with a finding depends on the config, so an edit re-runs it
    // before `csszyx next watch` rewrites the key file, and Turbopack takes
    // that later write as already seen: the run has to read the edit itself.
    it.each([
        [false, true, 'className="p-7"'],
        [true, false, '_sz(cardSz)'],
    ])('reads an edit from %s to %s before the watch writes it', (before, after, expected) => {
        const { root, ctx } = project();
        stateWith(root, before);
        runNextTurboLoader(IMPORTER, ctx, OPTIONS);
        const config = join(root, 'csszyx.config.mjs');
        writeFileSync(config, `export default { importedStaticSz: ${after} };\n`);
        const later = new Date(Date.now() + 5000);
        utimesSync(config, later, later);

        expect(runNextTurboLoader(IMPORTER, ctx, OPTIONS).code).toContain(expected);
    });
});

describe('what the Turbopack loader declares and says about importedStaticSz', () => {
    it('declares the key file for a module whose output depends on the setting', () => {
        // A module that folded an import is clean, so no finding declares a
        // file; without it, turning the setting off would leave its cached
        // class in place while the safelist drops it. The levels file is not
        // declared: a change of level does not change this module's output.
        const { root, ctx } = project();
        runNextTurboLoader(IMPORTER, ctx, OPTIONS);
        expect(ctx.dependencies).toContain(join(root, '.csszyx', 'imported-static-sz.json'));
        expect(ctx.dependencies).not.toContain(join(root, '.csszyx', 'diagnostic-policy.json'));
    });

    it('declares nothing more for a module that imports no provider', () => {
        const { root, ctx } = project();
        runNextTurboLoader('export default () => <div sz={{ p: 2 }} />;\n', ctx, OPTIONS);
        expect(ctx.dependencies).not.toContain(join(root, '.csszyx', 'imported-static-sz.json'));
    });

    it('does not say it again when the key file is rewritten with the same value', () => {
        const { root, ctx } = project();
        const write = (stamp: number): void => {
            writeDiagnosticPolicyState(
                root,
                createDiagnosticPolicy(
                    { preset: stamp === 1 ? 'recommended' : 'atomic' },
                    {
                        importedStaticSz: false,
                    },
                ),
                diagnosticPolicyInputs(root),
            );
            const at = new Date(Date.now() + stamp * 1000);
            utimesSync(join(root, '.csszyx', 'imported-static-sz.json'), at, at);
        };
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            write(1);
            runNextTurboLoader(IMPORTER, ctx, { ...OPTIONS, importedStaticSz: true });
            write(2);
            runNextTurboLoader(IMPORTER, ctx, { ...OPTIONS, importedStaticSz: true });
            const said = warn.mock.calls
                .flat()
                .map(String)
                .filter(line => line.includes('`importedStaticSz` is `false` in csszyx.config'));
            expect(said).toHaveLength(1);
        } finally {
            warn.mockRestore();
        }
    });

    it('says once that its option disagrees with the config', () => {
        const { root, ctx } = project();
        writeDiagnosticPolicyState(
            root,
            createDiagnosticPolicy(undefined, { importedStaticSz: false }),
            diagnosticPolicyInputs(root),
        );
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            runNextTurboLoader(IMPORTER, ctx, { ...OPTIONS, importedStaticSz: true });
            runNextTurboLoader(IMPORTER, ctx, { ...OPTIONS, importedStaticSz: true });
            const said = warn.mock.calls
                .flat()
                .map(String)
                .filter(line => line.includes('`importedStaticSz` is `false` in csszyx.config'));
            expect(said).toHaveLength(1);
            expect(said[0]).toContain('`true` in the `csszyxTurbopack` options');
        } finally {
            warn.mockRestore();
        }
    });
});
