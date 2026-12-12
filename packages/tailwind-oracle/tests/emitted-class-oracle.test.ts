import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, describe, expect, it } from 'vitest';

import {
    createEmittedClassOracle,
    defaultTailwindLoader,
    designSystemEntry,
    findTailwindCssEntries,
    findTailwindCssEntry,
    readStylesheetRole,
    type TailwindLoader,
    type TailwindModule,
    tailwindEntriesAmong,
} from '../src/emitted-class-oracle.js';
import type { StylesheetImportCandidates } from '../src/project-walk.js';

const REPO = path.resolve(import.meta.dirname, '../../..');

/** Stylesheet that pulls in stock Tailwind and nothing else. */
const STOCK = '@import "tailwindcss";';

it('loads named ESM plugin exports when the project has no Tailwind module resolver', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-named-plugin-'));
    const file = path.join(root, 'plugin.mjs');
    fs.writeFileSync(
        file,
        "export const candidate = 'plugin-color'; export const css = '.plugin-color { color: red; }';",
    );
    try {
        const oracle = await createEmittedClassOracle(
            { resolveFrom: root, cssBase: root, css: '@plugin "./plugin.mjs";' },
            async () => ({
                version: '4.3.3',
                root,
                loadDesignSystem: async (
                    _css: string,
                    options: {
                        loadModule(
                            id: string,
                            base: string,
                            hint: string,
                        ): Promise<{ path: string; base: string; module: unknown }>;
                    },
                ) => {
                    const loaded = await options.loadModule('./plugin.mjs', root, 'plugin');
                    expect(loaded.path).toBe(file);
                    expect(loaded.base).toBe(root);
                    expect(loaded.module).toMatchObject({
                        candidate: 'plugin-color',
                        css: '.plugin-color { color: red; }',
                    });
                    const plugin = loaded.module as { candidate: string; css: string };
                    return {
                        candidatesToCss: (candidates: readonly string[]) =>
                            candidates.map(candidate =>
                                candidate === plugin.candidate ? plugin.css : null,
                            ),
                    };
                },
            }),
        );
        if (!oracle.ok) throw new Error(oracle.reason);
        expect(oracle.findDead(['plugin-color', 'missing-probe'])).toEqual(['missing-probe']);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

/**
 * Build a ready oracle over the repository's own Tailwind, failing the test
 * when it degrades — these cases are about what Tailwind serves, so a skip
 * would pass them vacuously.
 *
 * @param css - Stylesheet content to load the design system from.
 * @returns The ready oracle.
 */
async function readyOracle(css: string = STOCK) {
    const oracle = await createEmittedClassOracle({ resolveFrom: REPO, css, cssBase: REPO });
    if (!oracle.ok) {
        throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
    }
    return oracle;
}

describe('createEmittedClassOracle — what Tailwind actually serves', () => {
    // Every case here pairs the class under test with a known-dead probe, so a
    // stub that reports nothing dead cannot satisfy the assertion.
    it('does not call a class Tailwind serves dead', async () => {
        const oracle = await readyOracle();
        expect(oracle.findDead(['p-4', 'bg-red-500', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('calls a class Tailwind does not serve dead', async () => {
        const oracle = await readyOracle();
        expect(oracle.findDead(['p-4', 'zz-not-a-class'])).toEqual(['zz-not-a-class']);
    });

    it('accepts a token the project theme declares', async () => {
        const oracle = await readyOracle('@import "tailwindcss";\n@theme { --color-brand: #123; }');
        expect(oracle.findDead(['bg-brand', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('accepts a breakpoint the project theme declares, and rejects a typo of it', async () => {
        const oracle = await readyOracle(
            '@import "tailwindcss";\n@theme { --breakpoint-tablet: 900px; }',
        );
        expect(oracle.findDead(['tablet:p-4', 'zz-probe'])).toEqual(['zz-probe']);
        expect(oracle.findDead(['tablt:p-4'])).toEqual(['tablt:p-4']);
    });

    // The unknown-key warning tells authors to define the class with Tailwind's
    // @utility. An oracle that could not see those definitions would report the
    // very class it just asked for as dead.
    it('accepts a class the project defines with @utility', async () => {
        const oracle = await readyOracle(
            '@import "tailwindcss";\n@utility dems-panel { padding: 1rem; }',
        );
        expect(oracle.findDead(['dems-panel', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('returns emitted CSS in candidate order for signature analysis', async () => {
        const oracle = await readyOracle();
        const candidates = ['text-2xl', 'text-[0.8rem]', 'zz-not-a-class'] as const;

        const first = oracle.cssFor(candidates);
        const second = oracle.cssFor(candidates);

        expect(first).toEqual(second);
        expect(first).toHaveLength(candidates.length);
        expect(first[0]).toContain('font-size:');
        expect(first[0]).toContain('line-height:');
        expect(first[1]).toContain('font-size:');
        expect(first[1]).not.toContain('line-height:');
        expect(first[2]).toBeNull();
    });

    it('returns a deterministic sorted candidate corpus', async () => {
        const oracle = await readyOracle();
        const candidates = oracle.candidates();

        expect(candidates).toEqual([...new Set(candidates)].sort());
        expect(candidates).toContain('text-2xl');
        expect(candidates).toContain('transition');
        expect(candidates).toContain('outline-hidden');
    });

    it('resolves a stylesheet the project imports by relative path', async () => {
        const base = path.join(REPO, 'packages/cli/tests/fixtures/oracle');
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            css: '@import "tailwindcss";\n@import "./tokens.css";',
            cssBase: base,
        });
        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['bg-imported', 'zz-probe'])).toEqual(['zz-probe']);
    });
});

// `group` and `peer` carry no styles of their own: they mark an element so
// `group-*` / `peer-*` variants on its descendants have something to match.
// Tailwind reports them as producing no CSS, which is true and not a defect.
// A variant class carries its rule inside a media or state wrapper, so it
// applies at some viewports and not others. That is the author's intent, not a
// dead class: "produces no CSS" and "does not apply right now" are different
// questions, and only the first one is answerable here.
describe('createEmittedClassOracle — variants are judged on the CSS they produce', () => {
    const withDesktop = '@import "tailwindcss";\n@theme { --breakpoint-desktop: 1280px; }';

    it('keeps a responsive class that has no base counterpart', async () => {
        const oracle = await readyOracle(withDesktop);
        expect(oracle.findDead(['desktop:p-4', 'lg:p-4', 'zz-probe'])).toEqual(['zz-probe']);
    });

    // The pair is the point: alive only BECAUSE the theme declares the
    // breakpoint. If the project stylesheet ever stopped reaching the design
    // system, the first half would fail and the second would still pass.
    it('reports the same class when the project never declared that breakpoint', async () => {
        const oracle = await readyOracle();
        expect(oracle.findDead(['desktop:p-4'])).toEqual(['desktop:p-4']);
    });

    it('reports a misspelled breakpoint rather than waving every variant through', async () => {
        const oracle = await readyOracle(withDesktop);
        expect(oracle.findDead(['desktp:p-4', 'deskop:p-4'])).toEqual(['desktp:p-4', 'deskop:p-4']);
    });

    it('keeps range, arbitrary and container variants', async () => {
        const oracle = await readyOracle(withDesktop);
        expect(oracle.findDead(['max-lg:p-4', 'min-[900px]:p-4', '@lg:p-4', 'zz-probe'])).toEqual([
            'zz-probe',
        ]);
    });

    it('keeps state and media variants that never apply at rest', async () => {
        const oracle = await readyOracle();
        expect(
            oracle.findDead(['dark:p-4', 'hover:p-4', 'print:p-4', 'motion-safe:p-4', 'zz-probe']),
        ).toEqual(['zz-probe']);
    });
});

// Tailwind v4 loads typography, forms and friends through `@plugin`. Without
// a module loader the whole stylesheet fails to compile, so the check would
// skip — silently doing nothing for a large share of real projects.
describe('createEmittedClassOracle — stylesheets that load plugins', () => {
    const PLUGIN_FIXTURE = path.join(REPO, 'packages/cli/tests/fixtures/oracle-plugin');

    it('compiles a stylesheet that loads a plugin, and serves what the plugin adds', async () => {
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            css: await readFile(path.join(PLUGIN_FIXTURE, 'app.css'), 'utf8'),
            cssBase: PLUGIN_FIXTURE,
        });
        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['plugin-made-this', 'p-4', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('skips with the plugin named when the stylesheet asks for one that is missing', async () => {
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            css: '@import "tailwindcss";\n@plugin "./no-such-plugin.cjs";',
            cssBase: PLUGIN_FIXTURE,
        });
        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('no-such-plugin');
    });

    // Importing a CommonJS plugin puts the exports under `default`; importing a
    // real ESM one does not, and the namespace itself is then the `{ handler }`
    // pair Tailwind wants. Reading only `default` would drop such a plugin's
    // utilities and report every class it defines as dead.
    it('serves what a plugin with no default export adds', async () => {
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            css: '@import "tailwindcss";\n@plugin "./esm-plugin.mjs";',
            cssBase: PLUGIN_FIXTURE,
        });
        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['esm-plugin-made-this', 'zz-probe'])).toEqual(['zz-probe']);
    });

    // A plugin named without a leading `./` is a PACKAGE, and it is the
    // project's dependency rather than this one's — resolving it from here
    // would find whatever the CLI happens to ship and miss what the project
    // installed.
    it('resolves a plugin package from the project, and names it when absent', async () => {
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            css: '@import "tailwindcss";\n@plugin "csszyx-absent-plugin-package";',
            cssBase: PLUGIN_FIXTURE,
        });
        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('csszyx-absent-plugin-package');
    });
});

// A design system that ships its tokens as a package subpath is the ordinary
// shape for a monorepo, and Vite and Tailwind both resolve it. Reading the
// specifier as a path relative to the CSS file turns it into a directory that
// does not exist, and the whole check degrades to a skip — so a project can
// keep "passing" forever without the dead-class pass ever having run.
describe('createEmittedClassOracle — imports that name a package', () => {
    const created: string[] = [];

    afterEach(() => {
        for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
    });

    /**
     * Write a throwaway project that imports its theme by package specifier.
     *
     * Created at the repository ROOT so `tailwindcss` resolves to v4 by walking
     * up — this package pins v3 permanently for `csszyx migrate`, so a fixture
     * under `packages/cli` would find a Tailwind with no design system at all.
     * The fixture package still resolves from the project's own
     * `node_modules`, which is what the specifier branch has to get right.
     *
     * The leading dot keeps the throwaway stylesheet out of the `**\/*.css`
     * entry scan, which does not walk dot directories.
     *
     * @param subpath - Exports-map subpath the stylesheet imports.
     * @returns The project directory.
     */
    function projectImporting(subpath: string): string {
        const root = fs.mkdtempSync(path.join(REPO, '.tmp-oracle-pkg-import-'));
        created.push(root);
        const pkg = path.join(root, 'node_modules', '@fixture', 'design-system');
        fs.mkdirSync(pkg, { recursive: true });
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj' }));
        fs.writeFileSync(
            path.join(pkg, 'package.json'),
            JSON.stringify({
                name: '@fixture/design-system',
                exports: { './sz-theme': './tokens.css' },
            }),
        );
        fs.writeFileSync(
            path.join(pkg, 'tokens.css'),
            '@theme { --color-fixture-brand: #123456; }',
        );
        fs.writeFileSync(
            path.join(root, 'app.css'),
            `@import "tailwindcss";\n@import "${subpath}";`,
        );
        return root;
    }

    it('resolves an exports-map subpath and takes the theme it brings', async () => {
        const root = projectImporting('@fixture/design-system/sz-theme');
        const oracle = await createEmittedClassOracle({
            resolveFrom: root,
            css: await readFile(path.join(root, 'app.css'), 'utf8'),
            cssBase: root,
        });

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        // The probe proves the oracle is answering rather than passing
        // everything; `bg-fixture-brand` exists only via the imported theme.
        expect(oracle.findDead(['bg-fixture-brand', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('takes a sibling file for a bare specifier on a lane whose resolver reads one first', async () => {
        // Vite's resolver reads `@import "tokens.css"` as the file next door
        // (`preferRelative`); Tailwind's own reads it as a package. The lane's
        // resolver is asked first, so the file wins where that lane builds.
        const root = fs.mkdtempSync(path.join(REPO, '.tmp-oracle-sibling-'));
        created.push(root);
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj' }));
        fs.writeFileSync(
            path.join(root, 'tokens.css'),
            '@theme { --color-sibling-brand: #654321; }',
        );
        fs.writeFileSync(
            path.join(root, 'app.css'),
            '@import "tailwindcss";\n@import "tokens.css";',
        );

        const oracle = await createEmittedClassOracle({
            resolveFrom: root,
            css: await readFile(path.join(root, 'app.css'), 'utf8'),
            cssBase: root,
            importCandidates: (specifier, fromDir) => [path.resolve(fromDir, specifier)],
        });

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        // `bg-sibling-brand` exists only through the sibling file, so serving it
        // proves the file was read rather than a package lookup being attempted.
        expect(oracle.findDead(['bg-sibling-brand', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('names the specifier when the package is absent', async () => {
        const root = projectImporting('@fixture/not-installed/sz-theme');
        const oracle = await createEmittedClassOracle({
            resolveFrom: root,
            css: await readFile(path.join(root, 'app.css'), 'utf8'),
            cssBase: root,
        });

        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('@fixture/not-installed');
    });

    it('still reads a relative import from the stylesheet, not from node_modules', async () => {
        const root = projectImporting('./local-theme.css');
        fs.writeFileSync(
            path.join(root, 'local-theme.css'),
            '@theme { --color-local-only: #654321; }',
        );
        const oracle = await createEmittedClassOracle({
            resolveFrom: root,
            css: await readFile(path.join(root, 'app.css'), 'utf8'),
            cssBase: root,
        });

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['bg-local-only', 'zz-probe'])).toEqual(['zz-probe']);
    });
});

describe('createEmittedClassOracle — markers are not dead classes', () => {
    it('keeps the bare markers', async () => {
        const oracle = await readyOracle();
        expect(oracle.findDead(['group', 'peer', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('keeps a named marker scope', async () => {
        const oracle = await readyOracle();
        expect(oracle.findDead(['group/sidebar', 'peer/search', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('still reports a misspelled marker', async () => {
        const oracle = await readyOracle();
        expect(oracle.findDead(['grou', 'peerr'])).toEqual(['grou', 'peerr']);
    });

    it('still reports a marker whose scope name is missing', async () => {
        const oracle = await readyOracle();
        expect(oracle.findDead(['group/'])).toEqual(['group/']);
    });

    it('leaves the variants that consume a marker alone', async () => {
        const oracle = await readyOracle();
        expect(
            oracle.findDead(['group-hover:bg-red-500', 'peer-checked:flex', 'zz-probe']),
        ).toEqual(['zz-probe']);
    });

    // Under `prefix(tw)` Tailwind selects `.tw\\:group`, so the marker an element
    // must carry is `tw:group` and a bare `group` marks nothing.
    it('keeps the markers a prefixed build selects', async () => {
        const oracle = await readyOracle('@import "tailwindcss" prefix(tw);');
        expect(oracle.findDead(['tw:group', 'tw:peer/search', 'tw:zz-probe'])).toEqual([
            'tw:zz-probe',
        ]);
    });

    it('reports an unprefixed marker in a prefixed build', async () => {
        const oracle = await readyOracle('@import "tailwindcss" prefix(tw);');
        expect(oracle.findDead(['group', 'peer/search'])).toEqual(['group', 'peer/search']);
    });

    it('asks the opacity question of prefixed classes and skips a prefixed marker', async () => {
        const oracle = await readyOracle(
            '@import "tailwindcss" prefix(tw);\n@theme { --color-broken: var(--v-broken); }\n:root { --v-broken: 17, 119, 224; }',
        );
        const broken = oracle.findBrokenOpacity([
            'tw:group/sidebar',
            'tw:bg-broken/30',
            'bg-broken/30',
        ]);
        // The unprefixed class is the dead pass's finding: a prefixed build
        // serves no rule for it, so there is no opacity to judge.
        expect(broken.map(entry => entry.token)).toEqual(['tw:bg-broken/30']);
    });
});

describe('createEmittedClassOracle — degrading instead of failing', () => {
    const loaderOf =
        (module: TailwindModule | null): TailwindLoader =>
        async () =>
            module;

    it('skips when Tailwind cannot be resolved from the project', async () => {
        const oracle = await createEmittedClassOracle(
            { resolveFrom: '/nowhere', css: STOCK, cssBase: '/nowhere' },
            loaderOf(null),
        );
        // `environment`, not `stylesheet`: a project without Tailwind is not a
        // broken project, and the caller must not fail CI over it.
        expect(oracle).toEqual({
            ok: false,
            kind: 'environment',
            reason: expect.stringContaining('not resolve'),
        });
    });

    it('marks a stylesheet that will not compile as the project’s own failure', async () => {
        // This is the half that must reach CI: the question was asked and could
        // not be answered, which is indistinguishable from "found nothing"
        // unless the skip carries its kind.
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            css: '@import "tailwindcss";\n@import "./no-such-stylesheet.css";',
            cssBase: REPO,
        });

        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.kind).toBe('stylesheet');
    });

    it('skips when the project pins a Tailwind older than v4', async () => {
        const oracle = await createEmittedClassOracle(
            { resolveFrom: REPO, css: STOCK, cssBase: REPO },
            loaderOf({ version: '3.4.19', root: REPO, loadDesignSystem: undefined }),
        );
        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('3.4.19');
    });

    it('skips when the Tailwind build has no design-system entry point', async () => {
        const oracle = await createEmittedClassOracle(
            { resolveFrom: REPO, css: STOCK, cssBase: REPO },
            loaderOf({ version: '4.3.3', root: REPO, loadDesignSystem: undefined }),
        );
        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('__unstable__loadDesignSystem');
    });

    it('reports a compile failure that threw something other than an Error', async () => {
        // Tailwind's loader is third-party code reached through a dynamic
        // import, and a rejected promise can carry anything. Reading `.message`
        // off a string would put `undefined` in the reason and leave the user
        // with a skip that explains nothing.
        const oracle = await createEmittedClassOracle(
            { resolveFrom: REPO, css: STOCK, cssBase: REPO },
            loaderOf({
                version: '4.3.3',
                root: REPO,
                loadDesignSystem: () => Promise.reject('a bare string, not an Error'),
            }),
        );

        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('a bare string, not an Error');
    });

    it('reports a query failure that threw something other than an Error', async () => {
        // The same hazard one step later: the design system loaded, and asking
        // it about a class is what failed.
        const oracle = await createEmittedClassOracle(
            { resolveFrom: REPO, css: STOCK, cssBase: REPO },
            loaderOf({
                version: '4.3.3',
                root: REPO,
                loadDesignSystem: () =>
                    Promise.resolve({
                        candidatesToCss: () => {
                            throw 'a bare string from the query';
                        },
                    }),
            }),
        );

        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('a bare string from the query');
    });

    it('skips when the stylesheet cannot be compiled', async () => {
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            css: '@import "./this-file-is-not-there.css";',
            cssBase: REPO,
        });
        expect(oracle.ok).toBe(false);
    });

    // Exercises the REAL resolver, not an injected one: a project outside any
    // node_modules tree is the ordinary case for this branch.
    it('skips when the real resolver finds no Tailwind above the project', async () => {
        const oracle = await createEmittedClassOracle({
            resolveFrom: os.tmpdir(),
            css: STOCK,
            cssBase: os.tmpdir(),
        });
        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('could not resolve');
    });

    it('skips when querying the design system throws', async () => {
        const oracle = await createEmittedClassOracle(
            { resolveFrom: REPO, css: STOCK, cssBase: REPO },
            loaderOf({
                version: '4.3.3',
                root: REPO,
                loadDesignSystem: async () => ({
                    candidatesToCss: () => {
                        throw new Error('candidate parser exploded');
                    },
                }),
            }),
        );
        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('candidate parser exploded');
    });

    // If Tailwind ever stops reporting an unservable class as null, every dead
    // class would read as alive and the caller would pass vacuously.
    it('skips when the design system stops reporting dead classes', async () => {
        const oracle = await createEmittedClassOracle(
            { resolveFrom: REPO, css: STOCK, cssBase: REPO },
            loaderOf({
                version: '4.3.3',
                root: REPO,
                loadDesignSystem: async () => ({
                    candidatesToCss: (candidates: readonly string[]) => candidates.map(() => ''),
                }),
            }),
        );
        expect(oracle.ok).toBe(false);
        expect(oracle.ok === false && oracle.reason).toContain('no longer reports');
    });
});

// The resolver every real project goes through, exercised without an injected
// stand-in. `require.resolve` picks a package's `require` condition, and how
// the entry point then arrives depends on how that build was written: at the
// top level for ESM and for CommonJS whose exports Node can read statically,
// one level down under `default` for CommonJS whose exports it cannot. Reading
// only one shape would report a project whose Tailwind ships the other as
// having no design system at all — a silent skip for every user of that build.
describe('createEmittedClassOracle — reading the resolved Tailwind', () => {
    const roots: string[] = [];
    afterEach(() => {
        for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
    });

    /** A design system serving `p-4` and nothing else, as module source text. */
    const FAKE_DESIGN_SYSTEM =
        '{ candidatesToCss: candidates =>' +
        ' candidates.map(name => (name === "p-4" ? ".p-4 { padding: 1rem }" : null)) }';

    /**
     * A project whose installed Tailwind is the given module.
     *
     * @param manifest - Fields to add to the fake package's `package.json`.
     * @param source - The package's main module.
     * @returns The project root.
     */
    function projectWithTailwind(manifest: Record<string, string>, source: string): string {
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-tw-')));
        roots.push(root);
        const installed = path.join(root, 'node_modules/tailwindcss');
        fs.mkdirSync(installed, { recursive: true });
        fs.writeFileSync(path.join(root, 'package.json'), '{ "name": "fake-tailwind-project" }');
        fs.writeFileSync(
            path.join(installed, 'package.json'),
            JSON.stringify({
                name: 'tailwindcss',
                version: '4.9.9',
                main: 'index.js',
                ...manifest,
            }),
        );
        fs.writeFileSync(path.join(installed, 'index.js'), source);
        return root;
    }

    it('reads the entry point off a Tailwind whose exports are not under default', async () => {
        const root = projectWithTailwind(
            { type: 'module' },
            `export async function __unstable__loadDesignSystem() { return ${FAKE_DESIGN_SYSTEM}; }\n`,
        );

        const oracle = await createEmittedClassOracle({
            resolveFrom: root,
            css: STOCK,
            cssBase: root,
        });

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['p-4', 'zz-not-a-class'])).toEqual(['zz-not-a-class']);
    });
});

// Which shape a real installation produces depends on the build, on Node's
// version and on any module interop in between — none of which a test can pin
// down. The reading rule can be, and it is the part that has to hold for both.
describe('designSystemEntry — the two shapes an import can arrive in', () => {
    const load = async () => ({ candidatesToCss: () => [] });

    it('reads an entry point sitting at the top level', () => {
        expect(designSystemEntry({ __unstable__loadDesignSystem: load })).toBe(load);
    });

    it('reads an entry point sitting under default', () => {
        expect(designSystemEntry({ default: { __unstable__loadDesignSystem: load } })).toBe(load);
    });

    it('answers with nothing for a module carrying neither', () => {
        expect(designSystemEntry({})).toBeUndefined();
        expect(designSystemEntry({ default: {} })).toBeUndefined();
    });
});

describe('findTailwindCssEntry — locating the stylesheet to compile', () => {
    const write = (root: string, files: Record<string, string>): void => {
        for (const [name, content] of Object.entries(files)) {
            const file = path.join(root, name);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, content, 'utf8');
        }
    };

    const roots: string[] = [];
    const tempRoot = (): string => {
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-oracle-')));
        roots.push(root);
        return root;
    };
    // The entry finder spells absolute paths with forward slashes on every
    // platform. Every consumer
    // only reads the file, so the spelling is internal — but an assertion
    // built with `path.join` would carry backslashes on Windows and disagree
    // with a correct answer.
    const entry = (root: string, rel: string): string => `${root.split(path.sep).join('/')}/${rel}`;
    afterEach(() => {
        for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
    });

    it('finds the stylesheet that pulls in Tailwind', async () => {
        const root = tempRoot();
        write(root, {
            'src/app.css': '@import "tailwindcss";\n@theme { --color-brand: #123; }',
            'src/other.css': '.hand-written { color: red; }',
        });
        expect(await findTailwindCssEntry(root)).toBe(entry(root, 'src/app.css'));
    });

    it('accepts the single-quoted spelling', async () => {
        const root = tempRoot();
        write(root, { 'app.css': "@import 'tailwindcss';" });
        expect(await findTailwindCssEntry(root)).toBe(entry(root, 'app.css'));
    });

    it('ignores a stylesheet inside a dependency', async () => {
        const root = tempRoot();
        write(root, { 'node_modules/pkg/dist/x.css': '@import "tailwindcss";' });
        expect(await findTailwindCssEntry(root)).toBeNull();
    });

    it('ignores copies of a stylesheet in build output, as the build walk does', async () => {
        const root = tempRoot();
        write(root, {
            'target/debug/app.css': '@import "tailwindcss";',
            'coverage/app.css': '@import "tailwindcss";',
            'storybook-static/app.css': '@import "tailwindcss";',
        });
        expect(await findTailwindCssEntry(root)).toBeNull();
    });

    it('prefers the shallowest entry so the result does not depend on scan order', async () => {
        const root = tempRoot();
        write(root, {
            'deep/nested/late.css': '@import "tailwindcss";',
            'app.css': '@import "tailwindcss";',
        });
        expect(await findTailwindCssEntry(root)).toBe(entry(root, 'app.css'));
    });

    it('returns null when the project has no Tailwind entry', async () => {
        const root = tempRoot();
        write(root, { 'src/plain.css': 'body { margin: 0; }' });
        expect(await findTailwindCssEntry(root)).toBeNull();
    });

    it('ignores a stylesheet .gitignore covers, as the build walk does', async () => {
        // A stale export under `out/` would vote on the prefix in `check` and
        // not in the build.
        const root = tempRoot();
        write(root, {
            '.gitignore': 'out/\n',
            'out/static/app.css': '@import "tailwindcss" prefix(old);',
            'src/app.css': '@import "tailwindcss";',
        });
        expect(await findTailwindCssEntries(root)).toEqual([entry(root, 'src/app.css')]);
    });

    it('keeps a gitignored stylesheet another stylesheet imports', async () => {
        const root = tempRoot();
        write(root, {
            '.gitignore': 'generated/\n',
            'src/app.css': '@import "../generated/tailwind.css";',
            'generated/tailwind.css': '@import "tailwindcss";',
        });
        expect(await findTailwindCssEntries(root)).toEqual([entry(root, 'generated/tailwind.css')]);
    });
});

describe('the import spellings a real stylesheet uses', () => {
    it('resolves a package subpath given without its .css extension', async () => {
        // `@import "tailwindcss/theme"` is how the docs spell it, and the file
        // on disk is `theme.css`. Passing the id through unchanged asks for a
        // file that is not there and degrades the whole check to a skip.
        const oracle = await readyOracle(
            '@import "tailwindcss/theme" layer(theme);\n' +
                '@import "tailwindcss/utilities" layer(utilities);',
        );
        expect(oracle.findDead(['p-4', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('resolves a package subpath that already carries its extension', async () => {
        const oracle = await readyOracle(
            '@import "tailwindcss/theme.css" layer(theme);\n' +
                '@import "tailwindcss/utilities.css" layer(utilities);',
        );
        expect(oracle.findDead(['p-4', 'zz-probe'])).toEqual(['zz-probe']);
    });
});

describe('asking about nothing', () => {
    it('answers without consulting the design system at all', async () => {
        // `group` and `peer` are marker classes: they define no rule by design,
        // and Tailwind's verdict on them — "no CSS" — means something different
        // from dead. With only markers to ask about there is nothing left to
        // ask, and the query must not run on an empty list.
        const oracle = await readyOracle();
        expect(oracle.findDead(['group', 'peer', 'group/item'])).toEqual([]);
    });
});

// The collision oracle costs a SECOND compile of the same stylesheet, with the
// probe theme appended. That compile is deferred until a caller asks and then
// remembered, so a run that never reaches the theme-collision pass never pays
// it and a run that does pays once. Both halves are behaviour a caller depends
// on, not an implementation detail: `check` asks per stylesheet, and a retried
// compile would multiply the slowest step of the command.
describe('createEmittedClassOracle — the collision oracle is built once', () => {
    it('answers a second request from the first compile', async () => {
        const oracle = await readyOracle();
        if (!oracle.ok) throw new Error('expected a ready oracle');

        const first = await oracle.loadCollisionOracle();
        const second = await oracle.loadCollisionOracle();

        // Not null first, or identity would hold trivially for two failures
        // and the assertion below would pin nothing.
        expect(first).not.toBeNull();
        // Identity, not equality: two compiles would produce equal answers and
        // hide the cost this assertion exists to pin.
        expect(second).toBe(first);
    });

    it('reports no collision oracle when the probe compile fails, and does not retry it', async () => {
        // The stylesheet already compiled once, so a failure with the probe
        // theme appended is our own instrumentation meeting something unusual.
        // Blaming the project for it would fail a CI run over a token this
        // package injected.
        let compiles = 0;
        const oracle = await createEmittedClassOracle(
            { resolveFrom: REPO, css: STOCK, cssBase: REPO },
            async () => ({
                version: '4.3.3',
                root: REPO,
                loadDesignSystem: async () => {
                    compiles += 1;
                    if (compiles > 1) throw new Error('the probe theme did not compile');
                    return {
                        candidatesToCss: (candidates: readonly string[]) =>
                            candidates.map(() => null),
                    };
                },
            }),
        );
        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);

        expect(await oracle.loadCollisionOracle()).toBeNull();
        expect(await oracle.loadCollisionOracle()).toBeNull();
        // The project stylesheet, then the probe attempt. Nothing after.
        expect(compiles).toBe(2);
    });
});

describe('tailwindEntriesAmong', () => {
    // A caller that already walked the project -- the bundler plugin does --
    // should not pay for a second walk. `findTailwindCssEntries` globs; this
    // takes the paths it was handed and applies the same test.
    const roots: string[] = [];

    afterAll(() => {
        for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
    });

    /**
     * Write a throwaway project holding the given stylesheets.
     *
     * @param files - Relative path to contents.
     * @returns The project directory.
     */
    function projectWith(files: Record<string, string>): string {
        const root = fs.mkdtempSync(path.join(REPO, '.tmp-oracle-among-'));
        roots.push(root);
        for (const [rel, body] of Object.entries(files)) {
            const target = path.join(root, rel);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, body);
        }
        return root;
    }

    it('keeps only the stylesheets that import tailwind', async () => {
        const root = projectWith({
            'app.css': '@import "tailwindcss";',
            'plain.css': '.a { color: red }',
        });
        const entries = await tailwindEntriesAmong([
            path.join(root, 'plain.css'),
            path.join(root, 'app.css'),
        ]);
        expect(entries).toEqual([path.join(root, 'app.css')]);
    });

    it('orders shallowest first, whatever order it was handed', async () => {
        const root = projectWith({
            'deep/nested/late.css': '@import "tailwindcss";',
            'app.css': '@import "tailwindcss";',
        });
        const entries = await tailwindEntriesAmong([
            path.join(root, 'deep/nested/late.css'),
            path.join(root, 'app.css'),
        ]);
        expect(entries).toEqual([
            path.join(root, 'app.css'),
            path.join(root, 'deep/nested/late.css'),
        ]);
    });

    it('skips a path it cannot read rather than failing the caller', async () => {
        const root = projectWith({ 'app.css': '@import "tailwindcss";' });
        const entries = await tailwindEntriesAmong([
            path.join(root, 'gone.css'),
            path.join(root, 'app.css'),
        ]);
        expect(entries).toEqual([path.join(root, 'app.css')]);
    });

    it('agrees with the globbing finder on the same project', async () => {
        const root = projectWith({
            'app.css': '@import "tailwindcss";',
            'plain.css': '.a { color: red }',
        });
        const globbed = await findTailwindCssEntries(root);
        const handed = await tailwindEntriesAmong([
            path.join(root, 'app.css'),
            path.join(root, 'plain.css'),
        ]);
        expect(handed).toEqual(globbed);
    });
});

// A project's Tailwind resolves `@import` the way its bundler does: with the
// `style` export condition, through the bundler's aliases, and loading
// `@plugin` modules through jiti. An oracle that resolves any narrower fails
// on stylesheets the build compiles, and the check then skips a project whose
// CSS is perfectly fine.
describe('createEmittedClassOracle — resolving the way Tailwind does', () => {
    const created: string[] = [];

    afterEach(() => {
        for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
    });

    /**
     * A throwaway project at the repository root, where `tailwindcss` resolves
     * to v4, hidden from the entry scan by its leading dot.
     *
     * @param files - Relative path to file content.
     * @returns The project directory.
     */
    function project(files: Record<string, string>): string {
        const root = fs.mkdtempSync(path.join(REPO, '.tmp-oracle-resolve-'));
        created.push(root);
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj' }));
        for (const [relative, content] of Object.entries(files)) {
            fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
            fs.writeFileSync(path.join(root, relative), content);
        }
        return root;
    }

    it('reads a package that exports its stylesheet only under the style condition', async () => {
        const root = project({
            'node_modules/@fixture/style-only/package.json': JSON.stringify({
                name: '@fixture/style-only',
                exports: { '.': { style: './theme.css' } },
            }),
            'node_modules/@fixture/style-only/theme.css': '@theme { --color-style-only: #102030; }',
            'app.css': '@import "tailwindcss";\n@import "@fixture/style-only";',
        });
        const oracle = await createEmittedClassOracle({
            resolveFrom: root,
            css: await readFile(path.join(root, 'app.css'), 'utf8'),
            cssBase: root,
        });

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['bg-style-only', 'zz-probe'])).toEqual(['zz-probe']);
    });

    /**
     * The oracle over a project's `app.css`, ready or skipped.
     *
     * @param root - The project.
     * @param importCandidates - The lane's own resolver, when it has one.
     * @returns The oracle.
     */
    async function oracleOf(root: string, importCandidates?: StylesheetImportCandidates) {
        return createEmittedClassOracle({
            resolveFrom: root,
            css: await readFile(path.join(root, 'app.css'), 'utf8'),
            cssBase: root,
            importCandidates,
        });
    }

    /**
     * An `@` alias for `src`, the way the Vite lane hands one over.
     *
     * @param root - The project.
     * @returns The lane's resolver.
     */
    const atAlias = (root: string) => (specifier: string, fromDir: string) =>
        specifier.startsWith('@/')
            ? [path.join(root, 'src', specifier.slice(2))]
            : [path.resolve(fromDir, specifier)];

    // Measured with `@tailwindcss/vite` 4.3.3 on Vite 8.3.1: Vite's answer is
    // taken when it ends in `.css`, with `.css` added to an extensionless path.
    it('follows the lane’s own resolver to an extensionless target, `.css` added', async () => {
        const root = project({
            'src/gen/tokens.css': '@theme { --color-aliased: #203040; }',
            'app.css': '@import "tailwindcss";\n@import "@/gen/tokens";',
        });
        const oracle = await oracleOf(root, atAlias(root));

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['bg-aliased', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('reads the lane’s answer whatever its extension', async () => {
        // Which answers count is the lane's: `@tailwindcss/vite` keeps a
        // `.css` one only and the Vite lane drops the rest before it answers,
        // while Vite's inlining in front of `@tailwindcss/postcss` reads any.
        const root = project({
            'src/gen/tokens.tw': '@theme { --color-aliased: #203040; }',
            'app.css': '@import "tailwindcss";\n@import "@/gen/tokens.tw";',
        });
        const oracle = await oracleOf(root, atAlias(root));

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['bg-aliased', 'zz-probe'])).toEqual(['zz-probe']);
    });

    it('awaits a lane whose resolver answers asynchronously, and reads its answer', async () => {
        const root = project({
            'src/gen/tokens.css': '@theme { --color-aliased: #203040; }',
            'app.css': '@import "tailwindcss";\n@import "@/gen/tokens";',
        });
        const loaded: string[] = [];
        // The synchronous answer is none: only the awaited one names the file.
        const lane = Object.assign(() => [], {
            load: async (specifier: string, fromDir: string) => {
                loaded.push(specifier);
                return atAlias(root)(specifier, fromDir);
            },
        });
        const oracle = await oracleOf(root, lane);

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['bg-aliased', 'zz-probe'])).toEqual(['zz-probe']);
        // Asked for each target that is not a path, `tailwindcss` included;
        // never for a path.
        expect(loaded).toContain('@/gen/tokens');
        expect(loaded.every(specifier => !specifier.startsWith('.'))).toBe(true);
    });

    it('fails, as the Vite build does, when the lane names no file', async () => {
        const root = project({
            'app.css': '@import "tailwindcss";\n@import "@/gen/missing";',
        });
        const oracle = await oracleOf(root, atAlias(root));

        expect(oracle).toMatchObject({ ok: false, kind: 'stylesheet' });
    });

    it('falls back to Tailwind’s own resolver for a package the lane has no path for', async () => {
        const root = project({
            'node_modules/@fixture/lane-pkg/package.json': JSON.stringify({
                name: '@fixture/lane-pkg',
                exports: { './theme': { style: './theme.css' } },
            }),
            'node_modules/@fixture/lane-pkg/theme.css': '@theme { --color-lane-pkg: #102030; }',
            'app.css': '@import "tailwindcss";\n@import "@fixture/lane-pkg/theme";',
        });
        const oracle = await oracleOf(root, atAlias(root));

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['bg-lane-pkg', 'zz-probe'])).toEqual(['zz-probe']);
    });

    // Measured with `@tailwindcss/postcss` 4.3.3, the integration Next.js,
    // webpack and Turbopack run: no alias, no tsconfig `paths`, and a bare
    // target is a package, so each of these fails the build.
    it.each([
        ['an alias tsconfig declares', '@/gen/theme.css'],
        ['a bare target that names a sibling file', 'gen/theme.css'],
    ])('fails without a lane resolver on %s, as Tailwind’s compile does', async (_name, target) => {
        const root = project({
            'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./*'] } } }),
            'gen/theme.css': '@theme { --color-aliased: #203040; }',
            'app.css': `@import "tailwindcss";\n@import "${target}";`,
        });
        const oracle = await oracleOf(root);

        expect(oracle).toMatchObject({ ok: false, kind: 'stylesheet' });
    });

    /**
     * What the role compile of a project's `app.css` says.
     *
     * @param root - The project.
     * @param importCandidates - The lane's own resolver, when it has one.
     * @returns The role, or the skip.
     */
    async function roleOf(
        root: string,
        importCandidates?: (specifier: string, fromDir: string) => readonly string[],
    ) {
        return readStylesheetRole({
            resolveFrom: root,
            css: await readFile(path.join(root, 'app.css'), 'utf8'),
            cssBase: root,
            importCandidates,
        });
    }

    it.each([
        ['an alias the lane does not follow', '@/gen/theme.css', undefined],
        ['an alias the lane names no file for', '@/gen/missing.css', 'lane'],
        ['a package that is not installed', '@fixture/not-installed', undefined],
    ] as const)('names %s as the import it could not resolve', async (_name, target, lane) => {
        const root = project({
            'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./*'] } } }),
            'gen/theme.css': '@theme { --color-aliased: #203040; }',
            'theme.css': `@import "${target}";`,
            'app.css': '@import "tailwindcss";\n@import "./theme.css";',
        });
        const role = await roleOf(root, lane === undefined ? undefined : atAlias(root));

        expect(role).toMatchObject({ ok: false, kind: 'stylesheet', unresolvedImport: target });
    });

    it('names no unresolved import when a path does not resolve', async () => {
        // A path is the author's own and resolves the same on every lane: the
        // build stops on it, so the model has to as well.
        const root = project({ 'app.css': '@import "tailwindcss";\n@import "./gone.css";' });
        const role = await roleOf(root);

        expect(role).toMatchObject({ ok: false, kind: 'stylesheet' });
        expect(role).not.toHaveProperty('unresolvedImport');
    });

    it.each([
        ['an extensionless relative path', './gen/theme'],
        ['a folder, through its index.css', './gen'],
    ])('resolves %s the way Tailwind’s compile does', async (_name, target) => {
        const root = project({
            'gen/theme.css': '@theme { --color-relative: #203040; }',
            'gen/index.css': '@theme { --color-relative: #203040; }',
            'app.css': `@import "tailwindcss";\n@import "${target}";`,
        });
        const oracle = await oracleOf(root);

        if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
        expect(oracle.findDead(['bg-relative', 'zz-probe'])).toEqual(['zz-probe']);
    });

    // The test bundles the oracle and waits on a second Node process, which
    // takes well under a second alone and several on a loaded CI runner; the
    // test gets the budget the process gets, not vitest's 5 s default.
    const PLAIN_NODE_BUDGET_MS = 60_000;

    it(
        'loads a TypeScript plugin whose own imports leave out the extension, in plain Node',
        async () => {
            // Vitest resolves dynamic imports through Vite, which accepts an
            // extensionless import; the build loads the oracle in plain Node,
            // which does not. So the oracle is bundled and run where it runs.
            const root = project({
                'plugin/util.ts': "export const utilityName = 'ts-plugin-utility';\n",
                'plugin/index.ts':
                    "import { utilityName } from './util';\nexport default function plugin({ addUtilities }: { addUtilities(u: Record<string, Record<string, string>>): void }) {\n    addUtilities({ [`.${utilityName}`]: { color: 'red' } });\n}\n",
                'app.css': '@import "tailwindcss";\n@plugin "./plugin/index.ts";',
            });
            const { build } = await import('esbuild');
            const bundle = path.join(
                import.meta.dirname,
                '..',
                `.tmp-oracle-bundle-${path.basename(root)}.mjs`,
            );
            created.push(bundle);
            await build({
                // The oracle module alone: the package barrel also re-exports passes that
                // reach the engine's wasm, which has nothing to do with loading a plugin.
                entryPoints: [
                    path.join(import.meta.dirname, '..', 'src', 'emitted-class-oracle.ts'),
                ],
                bundle: true,
                platform: 'node',
                format: 'esm',
                packages: 'external',
                outfile: bundle,
                logLevel: 'silent',
            });
            const probe = `
const { readFile } = await import('node:fs/promises');
const { createEmittedClassOracle } = await import(${JSON.stringify(bundle)});
const root = ${JSON.stringify(root)};
const oracle = await createEmittedClassOracle({ resolveFrom: root, css: await readFile(root + '/app.css', 'utf8'), cssBase: root });
process.stdout.write(JSON.stringify(oracle.ok ? { dead: oracle.findDead(['ts-plugin-utility', 'zz-probe']) } : { skip: oracle.reason }));
`;
            const run = spawnSync(process.execPath, ['--input-type=module', '--eval', probe], {
                encoding: 'utf8',
                timeout: PLAIN_NODE_BUDGET_MS,
            });
            expect(run.status, run.stderr).toBe(0);
            expect(JSON.parse(run.stdout)).toEqual({ dead: ['zz-probe'] });
        },
        PLAIN_NODE_BUDGET_MS,
    );
});

/**
 * Where the compiled stylesheet's Scanner looks: what the sz walk takes back
 * from a gitignored folder (ADR 0033). The design system is built without
 * these rules, so they come from one more compile, whose failure is not the
 * project's.
 */
describe('loadScanSources', () => {
    /**
     * An oracle over a stylesheet in a fresh folder that resolves the repo's Tailwind.
     *
     * @param css - The stylesheet.
     * @returns The oracle and its folder.
     */
    async function oracleOver(css: string): Promise<{ oracle: unknown; base: string }> {
        const base = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-scan-sources-'));
        created.push(base);
        const oracle = await createEmittedClassOracle({ resolveFrom: REPO, cssBase: base, css });
        return { oracle, base };
    }

    const created: string[] = [];
    afterEach(() => {
        for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
    });

    it('lists the root and every `@source` rule, once', async () => {
        const { oracle, base } = await oracleOver(`${STOCK}\n@source "./gen";\n`);
        if (!(oracle as { ok: boolean }).ok) throw new Error('the stylesheet did not compile');
        const ready = oracle as { loadScanSources(): Promise<unknown[]> };
        const first = ready.loadScanSources();
        expect(ready.loadScanSources()).toBe(first);
        expect(await first).toEqual([
            { base: REPO, pattern: '**/*', negated: false },
            { base, pattern: './gen', negated: false },
        ]);
    });

    it('lists nothing for a stylesheet that generates no utilities', async () => {
        const { oracle } = await oracleOver('@import "tailwindcss/theme";\n@source "./gen";\n');
        if (!(oracle as { ok: boolean }).ok) throw new Error('the stylesheet did not compile');
        expect(
            await (oracle as { loadScanSources(): Promise<unknown[]> }).loadScanSources(),
        ).toEqual([]);
    });

    it('lists nothing when the second compile fails', async () => {
        const base = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-scan-sources-once-'));
        created.push(base);
        fs.writeFileSync(
            path.join(base, 'once.cjs'),
            "let n = 0;\nmodule.exports = function once() { if (++n > 1) throw new Error('twice'); };\n",
        );
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            cssBase: base,
            css: `${STOCK}\n@plugin "./once.cjs";\n@source "./gen";\n`,
        });
        if (!oracle.ok) throw new Error('the first compile failed');
        expect(await oracle.loadScanSources()).toEqual([]);
    });

    it('lists nothing when Tailwind cannot be loaded a second time', async () => {
        let calls = 0;
        const loader: TailwindLoader = resolveFrom => {
            calls += 1;
            return calls === 1
                ? defaultTailwindLoader(resolveFrom)
                : Promise.reject(new Error('gone'));
        };
        const base = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-scan-sources-load-'));
        created.push(base);
        const oracle = await createEmittedClassOracle(
            { resolveFrom: REPO, cssBase: base, css: `${STOCK}\n@source "./gen";\n` },
            loader,
        );
        if (!oracle.ok) throw new Error('the first compile failed');
        expect(await oracle.loadScanSources()).toEqual([]);
        expect(calls).toBe(2);
    });
});
