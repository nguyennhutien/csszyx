/**
 * Ask Tailwind whether the classes csszyx emitted actually produce CSS.
 *
 * csszyx owns the `sz` → class mapping but NOT the class vocabulary — Tailwind
 * does, and it moves between minors. Rather than re-implement Tailwind's
 * grammar, this loads the project's own design system and asks
 * `candidatesToCss`: a `null` answer means the class styles nothing.
 *
 * Two things make the answer trustworthy for a user's project, and both are
 * measured rather than assumed:
 *
 * - The stylesheet is the project's REAL entry, so `@theme` tokens, custom
 *   breakpoints and `@utility` definitions are all in scope. Reconstructing a
 *   synthetic theme from scanned token names would lose `@utility` — and the
 *   unknown-key warning tells authors to define classes exactly that way, so
 *   the oracle would report the very class it just recommended as dead.
 * - Tailwind is resolved from the PROJECT, never imported directly. This
 *   package pins Tailwind v3 permanently for `csszyx migrate`, and v3 has no
 *   design-system entry point at all.
 *
 * Anything that cannot be established — no Tailwind, a version without the
 * entry point, a stylesheet that will not compile — degrades to a skip
 * carrying its reason. Reporting a class dead because the environment was not
 * understood is worse than reporting nothing.
 *
 * @module
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { type CompiledSources, type ScanSource, scanSourcesOf } from './candidate-scanner.js';
import {
    type CollisionDesignSystem,
    collisionOracleFrom,
    PROBE_THEME,
} from './collision-oracle.js';
import { keywordOracleFrom } from './keyword-oracle.js';
import { readTextFiles } from './map-concurrent.js';
import { brokenOpacityValue, collectCustomProperties } from './opacity-verdict.js';
import {
    appliedCandidatesIn,
    collectClassHooks,
    collectVariantHooks,
    type DeclaredUtilities,
    declareUtilitiesIn,
    hasCustomSource,
    isDeclared,
    isHook,
    noClassHooks,
    noDeclaredUtilities,
    type OriginOracle,
    stripCustomUtilities,
    withoutRegisteredClasses,
} from './origin-oracle.js';
import { type ProjectResolver, projectResolver } from './project-resolver.js';
import {
    isPathSpecifier,
    laneStylesheet,
    type StylesheetImportCandidates,
    walkProjectStylesheets,
} from './project-walk.js';
import type { KeywordOracle } from './sibling-keyword.js';
import type { CollisionOracle } from './theme-collision.js';
import {
    readUtilitiesLayer,
    readVariantTable,
    type VariantDesignSystem,
    type VariantTableResult,
} from './variant-table.js';

/** A stylesheet handed back to Tailwind's loader. */
interface LoadedStylesheet {
    path: string;
    base: string;
    content: string;
}

/** The slice of Tailwind's design system this module uses. */
interface DesignSystem {
    candidatesToCss(candidates: readonly string[]): Array<string | null>;
    // `prefix` and `important` are what the project's `@import "tailwindcss"`
    // line settled, wherever that line lives. Optional because a Tailwind
    // release is free to stop reporting them, and a missing field must read as
    // "no prefix" rather than crash the caller.
    theme: { entries(): Iterable<readonly [string, unknown]>; prefix?: string | null };
    important?: boolean;
    // The value shape is what the collision oracle reads; the keyword oracle
    // only needs kind and root, so one declaration serves both.
    parseCandidate(
        candidate: string,
    ): Iterable<{ kind: string; root: string; value?: { kind: string; value: string } | null }>;
    getClassList(): Iterable<readonly [string, unknown]>;
}

/** A plugin or config module handed back to Tailwind's loader. */
interface LoadedModule {
    path: string;
    base: string;
    module: unknown;
}

/** Options Tailwind's design-system loader takes. */
interface LoadDesignSystemOptions {
    base: string;
    loadStylesheet(id: string, base: string): Promise<LoadedStylesheet>;
    loadModule(id: string, base: string, resourceHint: string): Promise<LoadedModule>;
}

/** The Tailwind installation a project resolves to. */
export interface TailwindModule {
    /** Declared version, used to reject majors without the entry point. */
    version: string;
    /** Package root, used to resolve `tailwindcss/*` stylesheet imports. */
    root: string;
    /** `__unstable__loadDesignSystem`, absent on versions that lack it. */
    loadDesignSystem?: unknown;
    /** `compile`, which reports the features a stylesheet uses. */
    compile?: unknown;
    /** The bit `compile` sets when a stylesheet generates utilities. */
    utilitiesFeature?: number;
}

/** Resolves the Tailwind a project would use. Injected in tests. */
export type TailwindLoader = (resolveFrom: string) => Promise<TailwindModule | null>;

/** What to compile, and where to resolve it from. */
export interface OracleOptions {
    /** Directory whose `package.json` resolves `tailwindcss`. */
    resolveFrom: string;
    /** Stylesheet content to build the design system from. */
    css: string;
    /** Directory the stylesheet lives in, for its relative imports. */
    cssBase: string;
    /**
     * The build's own resolver for an `@import` target that is not a path, on
     * the lane that has one (Vite), asked before Tailwind's own. Without it an
     * `@import` resolves only as Tailwind's `compile()` resolves it, which is
     * what every other integration does: an alias there fails the build.
     */
    importCandidates?: StylesheetImportCandidates;
}

/**
 * A usable oracle, or the reason there is none.
 *
 * The skip is a value rather than an exception because every caller wants to
 * carry on and say why, not stop.
 */
export type EmittedClassOracle =
    | {
          ok: true;
          /**
           * Which of these classes produce no CSS.
           *
           * @param classes - Emitted class names.
           * @returns The subset that styles nothing, in the given order.
           */
          findDead(classes: readonly string[]): string[];
          /**
           * CSS Tailwind emits for each candidate, preserving input order.
           *
           * This is the raw evidence used to derive merge signatures. Keeping
           * it on the already-open design system prevents signature analysis
           * from opening another CSS-reading path.
           *
           * @param classes - Candidate class names.
           * @returns One rule per candidate, or null when it emits no CSS.
           */
          cssFor(classes: readonly string[]): Array<string | null>;
          /**
           * Concrete candidates known to the compiled design system.
           *
           * @returns Unique class names in deterministic code-unit order.
           */
          candidates(): string[];
          /**
           * Which of these classes carry a slash modifier that provably does
           * not survive this stylesheet — a color-mix() argument resolving to
           * a bare comma triplet. Exact by construction: a chain the sheet
           * cannot prove stays out of the answer.
           *
           * @param classes - Emitted class names.
           * @returns Broken classes with the value that broke them.
           */
          findBrokenOpacity(classes: readonly string[]): Array<{ token: string; value: string }>;
          /**
           * The same design system, answering the questions the sibling-keyword
           * rule asks. Carried here so a project's stylesheet is compiled once
           * and every pass that needs it reads the same one.
           */
          keywords: KeywordOracle;
          /**
           * An oracle for theme-name collisions, or null when the probe
           * compile failed. Built on first call and cached — it costs a second
           * compile of the stylesheet, which a project with no theme tokens
           * should not pay.
           */
          loadCollisionOracle(): Promise<CollisionOracle | null>;
          /**
           * Which classes are Tailwind's own, as opposed to the project's
           * `@utility`, plugin or selector hooks. Built on first call and
           * cached; it compiles the stylesheet a second time only when the
           * project defines classes of its own.
           */
          loadOriginOracle(): Promise<OriginOracle>;
          /**
           * Where Tailwind's Scanner looks for this stylesheet's classes
           * ({@link scanSourcesOf}): its `source(...)` path or the project
           * root, then every `@source` rule. Empty when the stylesheet
           * generates no utilities, or when that compile fails: the design
           * system above is built without the rules, so they take one more
           * compile, on first call and cached, and a failure there is the
           * second compile's, not the project's.
           */
          loadScanSources(): Promise<ScanSource[]>;
          /** What the project's Tailwind import settled for every class. */
          facts: StylesheetFacts;
          /**
           * How this stylesheet's Tailwind wraps each variant, for
           * `dynamic()` (ADR 0039). Read on first call and cached.
           *
           * @returns The table, and the variants a value could spell.
           */
          variantTable(): VariantTableResult;
          /**
           * Each class's place in Tailwind's order, as `getClassOrder` gives
           * it: the gate checks the order `dynamic()` inserts rules in.
           *
           * @param classes - Classes.
           * @returns One order per class, null for one Tailwind does not know.
           */
          classOrder(classes: readonly string[]): Array<bigint | null>;
          /**
           * The project's stylesheets the compile read beyond the entry, each
           * absolute path with the text it read: what a caller keeping the
           * facts goes stale with, compared by content so a save that lands
           * during the compile still reads as a change. Modules an `@plugin`
           * or `@config` loads are not listed: Node keeps them for the life
           * of the process, so a long-lived caller could not read them again.
           */
          stylesheets: ReadonlyArray<{ readonly path: string; readonly text: string }>;
      }
    | { ok: false; kind: OracleSkipKind; reason: string };

/**
 * What the project's `@import "tailwindcss"` line settled for every class.
 *
 * Read off the compiled design system rather than the stylesheet text, so an
 * `@import` inside a package decides them the same way the app's own line does.
 */
export interface StylesheetFacts {
    /**
     * Utility prefix, or null when there is none. With `tw`, the project's
     * vocabulary is `tw:p-4` and `p-4` styles nothing — so anything csszyx
     * emits, safelists or mangles has to carry it.
     */
    prefix: string | null;
    /** Whether every declaration is forced `!important` by the import. */
    important: boolean;
}

/**
 * Why the oracle could not answer, at the granularity a caller must act on.
 *
 * `environment` — there was nothing to ask. No Tailwind, a version without a
 * design system, an entry point that moved. Not a defect in the project, and
 * failing on it would break every consumer that does not build with Tailwind.
 *
 * `stylesheet` — the question WAS asked and could not be answered, because the
 * project's own entry did not compile. That is a broken configuration, and it
 * is the case that must not pass quietly: a check that never runs looks exactly
 * like a check that found nothing.
 */
export type OracleSkipKind = 'environment' | 'stylesheet';

/** Why a question about a stylesheet could not be answered. */
export interface OracleSkip {
    ok: false;
    kind: OracleSkipKind;
    reason: string;
    /**
     * For a stylesheet that did not compile: whether the compile had reached
     * Tailwind before it failed. A broken Tailwind entry had; a plain
     * stylesheet with a stale `@import` never did, and so it cannot set a
     * prefix. Absent where no compile ran.
     */
    reachedTailwind?: boolean;
    /**
     * For a stylesheet that did not compile because a target that is not a
     * path (`@/gen/theme.css`, a package) resolved to nothing on this lane:
     * that target, as written. The build fails on it only if it loads the
     * stylesheet, which a path the author wrote does not leave open.
     */
    unresolvedImport?: string;
}

/**
 * A skip nobody needs to act on.
 *
 * @param reason - Human-readable cause.
 * @returns The skip.
 */
function environmentSkip(reason: string): OracleSkip {
    return { ok: false, kind: 'environment', reason };
}

/**
 * A skip that means the project's own stylesheet stopped the check.
 *
 * @param reason - Human-readable cause.
 * @returns The skip.
 */
function stylesheetSkip(reason: string): OracleSkip {
    return { ok: false, kind: 'stylesheet', reason };
}

/**
 * A deliberately unservable class, sent along with every real query.
 *
 * If Tailwind ever reports an unservable class as something other than `null`,
 * every dead class would read as alive and callers would pass vacuously. The
 * probe turns that into a skip instead of silent agreement.
 */
const SELF_PROOF = 'zz-csszyx-not-a-class';

/**
 * `group` and `peer`, bare or with a scope name — `group//sidebar` style.
 *
 * These carry no styles of their own: they mark an element so that `group-*`
 * and `peer-*` variants on its descendants have something to match. Tailwind
 * reports them as producing no CSS, which is true and is not a defect, so they
 * can never be dead. Under a prefix the marker carries it too. The scope name must be non-empty, which keeps `group/`
 * and every misspelling reportable.
 */
const MARKER = /^(?:group|peer)(?:\/[^/\s]+)?$/;

/** An imported Tailwind, in either of the shapes one can arrive in. */
export interface ImportedTailwind {
    __unstable__loadDesignSystem?: unknown;
    compile?: unknown;
    Features?: { Utilities?: number };
    default?: {
        __unstable__loadDesignSystem?: unknown;
        compile?: unknown;
        Features?: { Utilities?: number };
    };
}

/**
 * Read the design-system entry point out of an imported Tailwind.
 *
 * `require.resolve` picks the package's `require` condition, so where the entry
 * point lands depends on how that build was written: at the top level for ESM,
 * and for CommonJS whose exports Node can read statically; one level down under
 * `default` for CommonJS whose exports it cannot. Reading only one shape would
 * report a project whose Tailwind ships the other as having no design system at
 * all — a silent skip for an installation that was perfectly fine.
 *
 * Separate from the loader because which shape a real install produces depends
 * on the build, on Node's version, and on any module interop in between. The
 * rule for reading them does not, and it is the part worth pinning.
 *
 * @param entry - The imported module namespace.
 * @returns The entry point, or undefined when the module carries none.
 */
export function designSystemEntry(entry: ImportedTailwind): unknown {
    return entry.__unstable__loadDesignSystem ?? entry.default?.__unstable__loadDesignSystem;
}

/**
 * Resolve the Tailwind a project would load, without importing it here.
 *
 * @param resolveFrom - Directory whose `package.json` anchors resolution.
 * @returns The installation, or null when the project has none.
 */
export const defaultTailwindLoader: TailwindLoader = async resolveFrom => {
    try {
        const require = createRequire(path.join(resolveFrom, 'package.json'));
        const manifestPath = require.resolve('tailwindcss/package.json');
        const root = path.dirname(manifestPath);
        const { version } = JSON.parse(await readFile(manifestPath, 'utf8')) as {
            version: string;
        };
        // Import the resolved file rather than the bare specifier: the bare
        // one would resolve against THIS package, which pins v3.
        const entry = (await import(
            /* turbopackIgnore: true */ pathToFileURL(require.resolve('tailwindcss')).href
        )) as ImportedTailwind;
        return {
            version,
            root,
            loadDesignSystem: designSystemEntry(entry),
            compile: entry.compile ?? entry.default?.compile,
            utilitiesFeature: (entry.Features ?? entry.default?.Features)?.Utilities,
        };
    } catch {
        return null;
    }
};

/**
 * Map one `@import` specifier onto a file on disk, the way the lane's
 * Tailwind integration does.
 *
 * Every integration resolves through `@tailwindcss/node` 4.3.3: the CSS
 * resolver (`.css` added, `style` condition and field, a folder through its
 * index, a bare target as a package), after the bundler's own resolver when
 * the integration hands one over. Only `@tailwindcss/vite` does, so a Vite
 * alias resolves there and fails the build everywhere else. Resolving any
 * wider here would read a theme the built CSS never has, and the merge model
 * would group classes the build does not serve; resolving narrower skips a
 * stylesheet the build compiles. Each shape was measured against a real
 * `vite build` and a `@tailwindcss/postcss` run.
 *
 * A project with no integration to borrow from keeps the loaders every host
 * has: a path, a sibling file, then node.
 *
 * @param id - Import specifier as written.
 * @param base - Directory the importing stylesheet lives in.
 * @param tailwindRoot - Root of the resolved Tailwind package.
 * @param resolveFrom - Project directory whose `package.json` anchors packages.
 * @param context - The lane's resolver and the project resolver this compile uses.
 * @returns Absolute path to the stylesheet.
 */
function resolveStylesheetPath(
    id: string,
    base: string,
    tailwindRoot: string,
    resolveFrom: string,
    context: StylesheetResolution,
): string {
    // Anchored rather than a prefix test: `tailwindcss-animate` is a package of
    // its own, and routing it into the Tailwind package would look for a file
    // that is not there.
    if (id === 'tailwindcss' || id.startsWith('tailwindcss/')) {
        return tailwindPackageStylesheet(id, tailwindRoot);
    }
    const isPath = isPathSpecifier(id);
    if (!isPath && context.candidates !== undefined) {
        const file = laneStylesheet(id, base, context.candidates);
        if (file !== null) return file;
    }
    if (context.resolver !== null) return context.resolver.resolveStylesheet(id, base);
    if (isPath) return path.resolve(base, id);
    // A bare specifier is ambiguous: CSS reads `@import "theme.css"` as a
    // sibling file, node reads it as a package. Prefer the file when one is
    // actually there, and fall through to node resolution otherwise.
    const sibling = path.resolve(base, id);
    if (existsSync(sibling)) return sibling;
    return createRequire(path.join(resolveFrom, 'package.json')).resolve(id);
}

/** What resolution needs beyond the specifier: the lane's resolver and the project's. */
interface StylesheetResolution {
    candidates: StylesheetImportCandidates | undefined;
    resolver: ProjectResolver | null;
}

/**
 * Read one stylesheet Tailwind asked for, from the package or from the project.
 *
 * @param id - Import specifier as written.
 * @param base - Directory the importing stylesheet lives in.
 * @param tailwindRoot - Root of the resolved Tailwind package.
 * @param resolveFrom - Project directory whose `package.json` anchors packages.
 * @param context - The lane's resolver and the project resolver this compile uses.
 * @returns The stylesheet Tailwind expects back.
 */
async function loadStylesheet(
    id: string,
    base: string,
    tailwindRoot: string,
    resolveFrom: string,
    context: StylesheetResolution,
): Promise<LoadedStylesheet> {
    const { candidates } = context;
    // A lane whose resolver is asynchronous answers this target now, and the
    // answer is read as given: a later read could meet a newer one.
    const laneAnswer =
        candidates?.load !== undefined && !isPathSpecifier(id)
            ? await candidates.load(id, base)
            : undefined;
    const resolution =
        laneAnswer === undefined ? context : { ...context, candidates: () => laneAnswer };
    const file = resolveStylesheetPath(id, base, tailwindRoot, resolveFrom, resolution);
    return { path: file, base: path.dirname(file), content: await readFile(file, 'utf8') };
}

/**
 * Load a plugin or config module a stylesheet asked for with `@plugin`.
 *
 * Tailwind v4 pulls typography, forms and friends in this way, so a design
 * system built without this cannot compile those stylesheets at all — the
 * check would skip for a large share of real projects. Resolution is anchored
 * to the PROJECT for the same reason Tailwind itself is: the plugin is the
 * project's dependency, not this package's.
 *
 * @param id - Specifier as written in `@plugin`.
 * @param base - Directory the importing stylesheet lives in.
 * @param resolveFrom - Project directory whose `package.json` anchors packages.
 * @param context - The lane's resolver and the project resolver this compile uses.
 * @returns The module Tailwind expects back.
 */
async function loadModule(
    id: string,
    base: string,
    resolveFrom: string,
    context: StylesheetResolution,
): Promise<LoadedModule> {
    if (context.resolver !== null) {
        try {
            // Through jiti, as Tailwind loads it: a TypeScript plugin with
            // extensionless imports loads here and not through `import()`.
            return await context.resolver.loadModule(id, base);
        } catch {
            // Fall through to the loader every host has, which names the module.
        }
    }
    const file = id.startsWith('.')
        ? path.resolve(base, id)
        : createRequire(path.join(resolveFrom, 'package.json')).resolve(id);
    const loaded = (await import(/* turbopackIgnore: true */ pathToFileURL(file).href)) as {
        default?: unknown;
    };
    return { path: file, base: path.dirname(file), module: loaded.default ?? loaded };
}

/**
 * Map a `tailwindcss` / `tailwindcss/<name>` import onto a file in the package.
 *
 * @param id - Import specifier as written.
 * @param tailwindRoot - Root of the resolved Tailwind package.
 * @returns Absolute path to the stylesheet.
 */
function tailwindPackageStylesheet(id: string, tailwindRoot: string): string {
    const relative = id === 'tailwindcss' ? 'index.css' : id.replace(/^tailwindcss\//, '');
    return path.join(tailwindRoot, relative.endsWith('.css') ? relative : `${relative}.css`);
}

/**
 * Find the stylesheet that pulls Tailwind into the project.
 *
 * That file is the one worth compiling: everything the project adds — `@theme`
 * tokens, `@utility` definitions, further `@import`s — hangs off it. The
 * shallowest match wins so the answer does not depend on directory order.
 *
 * @param cwd - Project root to search.
 * @returns Absolute path to the entry, or null when the project has none.
 */
export async function findTailwindCssEntry(cwd: string): Promise<string | null> {
    return (await findTailwindCssEntries(cwd))[0] ?? null;
}

/**
 * Order two glob results shallowest first, then by name.
 *
 * Depth is counted from `/` rather than `path.sep` because that is what the
 * input is: the entry finder hands posix paths over on every platform,
 * including Windows. Asking the platform there found no separator at all, measured every
 * path as depth 1, and dropped the ordering to alphabetical without saying so.
 *
 * On posix the two spellings are the same function, so this cannot be shown
 * by a test on a posix machine — the platform it is wrong on is the platform
 * this repo has never run on.
 *
 * @param a - First absolute path.
 * @param b - Second absolute path.
 * @returns Negative when `a` sorts first, as Array#sort expects.
 */
export function comparePathDepth(a: string, b: string): number {
    const depth = a.split('/').length - b.split('/').length;
    return depth === 0 ? a.localeCompare(b) : depth;
}

/**
 * Find every stylesheet that pulls Tailwind into the project.
 *
 * A project may have more than one — a design system plus a page theme is an
 * ordinary shape, not an exotic one — and each compiles to its OWN design
 * system with its own `@theme` tokens and `@utility` definitions. Asking only
 * the first would report every token of the others as producing no CSS, which
 * is the one thing this check may never do.
 *
 * Shallowest first, then alphabetical, so the order does not depend on how the
 * filesystem happens to enumerate directories.
 *
 * @param cwd - Project root to search.
 * @returns Absolute paths to the entries, nearest the root first.
 */
export function findTailwindCssEntries(cwd: string): Promise<string[]> {
    // The bundler plugin's own stylesheet walk: dependencies, build output,
    // generated reports and what `.gitignore` covers are skipped, a gitignored
    // stylesheet another one imports is kept. `csszyx check` then does not stop
    // over a stale copy with an older prefix that the build never reads.
    // Posix spelling, as the depth order reads it.
    const { files } = walkProjectStylesheets([cwd]);
    return tailwindEntriesAmong(files.map(file => file.split(path.sep).join('/')));
}

/**
 * The entry stylesheets among paths the caller already has.
 *
 * A bundler plugin has walked the project before this runs, so handing that
 * result over costs nothing where a second glob costs the walk again — measured
 * at 1 ms for one app against 96 ms at the root of this monorepo, and the gap
 * widens with the tree.
 *
 * Shallowest first, then alphabetical, so the order does not depend on how the
 * caller happened to enumerate directories.
 *
 * @param files - Absolute paths to candidate stylesheets, in any order.
 * @returns Absolute paths to the entries, nearest the root first.
 */
export async function tailwindEntriesAmong(files: readonly string[]): Promise<string[]> {
    // Sorted as its own statement over a copy: the ordering is what the rest of
    // this function reads, and reordering the caller's array in place would
    // leave that dependency invisible at the call site.
    const byDepth = [...files];
    byDepth.sort(comparePathDepth);
    // A stylesheet that cannot be read cannot be the entry point.
    return (await readTextFiles(byDepth))
        .filter(stylesheet => IMPORTS_TAILWIND.test(stylesheet.text))
        .map(stylesheet => stylesheet.path);
}

/** `@import "tailwindcss"` in either quoting style, with optional layer parts. */
const IMPORTS_TAILWIND = /@import\s+["']tailwindcss["' /]/;

/** What one stylesheet is to the project, from a compile by its own Tailwind. */
export type StylesheetRole =
    | {
          ok: true;
          /**
           * Whether it generates utilities, the rule Tailwind's own bundler
           * integrations use to decide a stylesheet is a root.
           */
          utilities: boolean;
          /** Every stylesheet the compile loaded, as resolved paths. */
          imports: string[];
          /** Where Tailwind's Scanner looks for this stylesheet's classes. */
          scanSources: ScanSource[];
      }
    | OracleSkip;

/** `Features.Utilities` in every Tailwind 4 release, for a module that does not export the enum. */
const UTILITIES_FEATURE = 16;

/**
 * Compile a stylesheet only far enough to learn whether it is a root and what
 * it imports.
 *
 * A literal `@import "tailwindcss"` in the text is not the test: an entry may
 * reach Tailwind through a package stylesheet, a commented-out line matches
 * text, and a stylesheet that only declares `@theme` generates nothing. The
 * compile answers all three the way the project's build does.
 *
 * @param options - What to compile and where to resolve it from.
 * @param loadTailwind - Resolver override, for tests.
 * @returns The role, or a skip carrying the reason there is none.
 */
export async function readStylesheetRole(
    options: OracleOptions,
    loadTailwind: TailwindLoader = defaultTailwindLoader,
): Promise<StylesheetRole> {
    const tailwind = await loadTailwind(options.resolveFrom);
    if (tailwind === null) {
        return environmentSkip(`could not resolve tailwindcss from ${options.resolveFrom}`);
    }
    if (!tailwind.version.startsWith('4.') || typeof tailwind.compile !== 'function') {
        return environmentSkip(
            `tailwindcss ${tailwind.version} has no compile to ask; the check needs 4.x`,
        );
    }
    const compile = tailwind.compile as (
        css: string,
        options: LoadDesignSystemOptions,
    ) => Promise<{ features: number } & Partial<CompiledSources>>;
    const context: StylesheetResolution = {
        candidates: options.importCandidates,
        resolver: await projectResolver(options.resolveFrom),
    };
    const imports: string[] = [];
    let reachedTailwind = false;
    // The error each target that is not a path rejected with: the compile
    // rejects with the first error of all its imports, as thrown.
    const unresolved = new Map<unknown, string>();
    try {
        const compiled = await compile(options.css, {
            base: options.cssBase,
            loadStylesheet: async (id, base) => {
                // Noted on the request, not after the read: Tailwind asks for
                // every import at once, and a failing sibling rejects the
                // compile while this read is still pending.
                const ofTailwind = id === 'tailwindcss' || id.startsWith('tailwindcss/');
                if (ofTailwind) reachedTailwind = true;
                let loaded: LoadedStylesheet;
                try {
                    loaded = await loadStylesheet(
                        id,
                        base,
                        tailwind.root,
                        options.resolveFrom,
                        context,
                    );
                } catch (error) {
                    if (!ofTailwind && !isPathSpecifier(id)) unresolved.set(error, id);
                    throw error;
                }
                imports.push(loaded.path);
                return loaded;
            },
            loadModule: (id, base) => loadModule(id, base, options.resolveFrom, context),
        });
        const utilities = tailwind.utilitiesFeature ?? UTILITIES_FEATURE;
        return {
            ok: true,
            utilities: (compiled.features & utilities) !== 0,
            imports,
            // Automatic detection starts where the integration runs: the
            // project root, which is where the model resolves from.
            scanSources: scanSourcesOf(
                { root: compiled.root ?? null, sources: compiled.sources ?? [] },
                options.resolveFrom,
            ),
        };
    } catch (error) {
        return {
            ...stylesheetSkip(
                `the stylesheet did not compile: ${error instanceof Error ? error.message : String(error)}`,
            ),
            reachedTailwind,
            ...(unresolved.has(error) ? { unresolvedImport: unresolved.get(error) } : {}),
        };
    }
}

/**
 * Whether a file sits inside a directory.
 *
 * @param directory - The directory.
 * @param file - The file.
 * @returns True when `file` is inside `directory`.
 */
function isInside(directory: string, file: string): boolean {
    const relative = path.relative(directory, file);
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Tell Tailwind's own classes from the project's, from what the first compile
 * read.
 *
 * A project that declares nothing of its own needs no second compile: every
 * class it serves is Tailwind's, except the ones its CSS selects on.
 *
 * @param input - What the first compile read, and how to run the second.
 * @param input.css - The root stylesheet.
 * @param input.projectStylesheets - Every other stylesheet it read outside
 *        Tailwind's package.
 * @param input.loadedModules - Whether it loaded a plugin or config module.
 * @param input.cssFor - The CSS the first compile writes for each class.
 * @param input.compileStripped - Compiles the stylesheets with every project
 *        definition taken out, recording the names a plugin would have
 *        registered.
 * @returns The origin of each class, or why it cannot be told.
 */
async function originOracleFrom(input: {
    css: string;
    projectStylesheets: readonly string[];
    loadedModules: boolean;
    cssFor: (classes: readonly string[]) => ReadonlyArray<string | null>;
    compileStripped: (declared: DeclaredUtilities) => Promise<DesignSystem>;
}): Promise<OriginOracle> {
    const stylesheets = [input.css, ...input.projectStylesheets];
    const hooks = noClassHooks();
    for (const stylesheet of stylesheets) collectClassHooks(stylesheet, hooks);
    // `.card { @apply [&.shadow-md]:p-2 }` selects on `shadow-md` only in the
    // rule Tailwind writes for it.
    collectVariantHooks(stylesheets.flatMap(appliedCandidatesIn), input.cssFor, hooks);
    // A name the project declares is its own even when Tailwind has a utility
    // of the same name, which the stripped design system still serves.
    const declared = noDeclaredUtilities();
    for (const stylesheet of stylesheets) declareUtilitiesIn(stylesheet, declared);
    if (!input.loadedModules && !stylesheets.some(hasCustomSource)) {
        return { ok: true, origin: candidate => (isHook(hooks, candidate) ? 'hook' : 'tailwind') };
    }
    let stripped: DesignSystem;
    try {
        stripped = await input.compileStripped(declared);
    } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
    return {
        ok: true,
        origin(candidate) {
            if (isDeclared(declared, candidate)) return 'custom';
            if (stripped.candidatesToCss([candidate])[0] === null) return 'custom';
            return isHook(hooks, candidate) ? 'hook' : 'tailwind';
        },
    };
}

/**
 * The layer an `important` stylesheet puts its utilities in, from one compile
 * of the sample class: the design system does not say where its utilities go.
 *
 * @param compile - Tailwind's `compile`, absent on a version without one.
 * @param css - The stylesheet.
 * @param loadOptions - How the design system's compile loaded its imports.
 * @param prefix - The utility prefix, or null.
 * @returns The layer, or `''` when there is none or the compile fails.
 */
async function importantLayer(
    compile: unknown,
    css: string,
    loadOptions: LoadDesignSystemOptions,
    prefix: string | null,
): Promise<string> {
    if (typeof compile !== 'function') return '';
    try {
        const compiled = await (
            compile as (
                css: string,
                options: LoadDesignSystemOptions,
            ) => Promise<{ build(classes: string[]): string }>
        )(css, loadOptions);
        return readUtilitiesLayer(classes => compiled.build(classes), prefix);
    } catch {
        // The design system compiled, so this one fails only on something
        // unusual: the table then names no layer, and `dynamic()` writes its
        // rules unlayered.
        return '';
    }
}

/**
 * Build an oracle over the project's own Tailwind and stylesheet.
 *
 * @param options - What to compile and where to resolve it from.
 * @param loadTailwind - Resolver override, for tests.
 * @returns A ready oracle, or a skip carrying the reason there is none.
 */
export async function createEmittedClassOracle(
    options: OracleOptions,
    loadTailwind: TailwindLoader = defaultTailwindLoader,
): Promise<EmittedClassOracle> {
    const tailwind = await loadTailwind(options.resolveFrom);
    if (tailwind === null) {
        return environmentSkip(`could not resolve tailwindcss from ${options.resolveFrom}`);
    }
    if (!tailwind.version.startsWith('4.')) {
        return environmentSkip(
            `tailwindcss ${tailwind.version} has no design system to ask; the check needs 4.x`,
        );
    }
    if (typeof tailwind.loadDesignSystem !== 'function') {
        return environmentSkip(
            `tailwindcss ${tailwind.version} does not expose __unstable__loadDesignSystem`,
        );
    }

    const load = tailwind.loadDesignSystem as (
        css: string,
        options: LoadDesignSystemOptions,
    ) => Promise<DesignSystem>;

    const context: StylesheetResolution = {
        candidates: options.importCandidates,
        resolver: await projectResolver(options.resolveFrom),
    };
    // What the first compile read beyond Tailwind's own stylesheets: the
    // origin question needs the project's CSS and whether any module loaded,
    // and reading them here costs no second resolve.
    const projectStylesheets = new Map<string, string>();
    let loadedModules = false;
    const loadOptions: LoadDesignSystemOptions = {
        base: options.cssBase,
        loadStylesheet: async (id, base) => {
            const loaded = await loadStylesheet(
                id,
                base,
                tailwind.root,
                options.resolveFrom,
                context,
            );
            if (!isInside(tailwind.root, loaded.path)) {
                projectStylesheets.set(loaded.path, loaded.content);
            }
            return loaded;
        },
        loadModule: (id, base) => {
            loadedModules = true;
            return loadModule(id, base, options.resolveFrom, context);
        },
    };

    let design: DesignSystem;
    try {
        design = await load(options.css, loadOptions);
    } catch (error) {
        return stylesheetSkip(
            `the stylesheet did not compile: ${error instanceof Error ? error.message : String(error)}`,
        );
    }

    try {
        if (design.candidatesToCss([SELF_PROOF])[0] !== null) {
            return environmentSkip(
                'tailwindcss no longer reports an unservable class as null, so dead classes cannot be told apart',
            );
        }
    } catch (error) {
        return environmentSkip(
            `the design system could not be queried: ${error instanceof Error ? error.message : String(error)}`,
        );
    }

    // Built on first use, from a SECOND compile of the same stylesheet with
    // probe tokens appended. Kept out of the main design system because that
    // one answers the dead-class question, and injecting tokens into it to save
    // a compile would put a diagnostic's instrumentation inside another
    // diagnostic's evidence.
    let collisions: CollisionOracle | null | undefined;
    let scanSources: Promise<ScanSource[]> | undefined;
    let origins: Promise<OriginOracle> | undefined;
    let variants: VariantTableResult | undefined;

    const facts: StylesheetFacts = {
        // Normalised to null: Tailwind reports an absent prefix as null
        // today, and an empty string would read as a prefix that is there.
        prefix:
            typeof design.theme?.prefix === 'string' && design.theme.prefix !== ''
                ? design.theme.prefix
                : null,
        important: design.important === true,
    };
    // Only an `important` stylesheet needs the layer, so only it pays the compile.
    const layer = facts.important
        ? await importantLayer(tailwind.compile, options.css, loadOptions, facts.prefix)
        : '';
    // A prefixed build selects `.tw\:group`, so the marker an element carries
    // there is `tw:group`, and a bare `group` marks nothing at all.
    const markerPrefix = facts.prefix === null ? '' : `${facts.prefix}:`;
    const isMarker = (token: string): boolean =>
        token.startsWith(markerPrefix) && MARKER.test(token.slice(markerPrefix.length));

    const authoredProperties = collectCustomProperties(options.css);
    // A prefixed build renames every theme variable as well: `--color-x` is
    // emitted as `--tw-color-x`, and the rule for `tw:bg-x/30` reads that name.
    const customProperties =
        facts.prefix === null
            ? authoredProperties
            : new Map([
                  ...authoredProperties,
                  ...[...authoredProperties].map(
                      ([name, value]) => [`--${facts.prefix}-${name.slice(2)}`, value] as const,
                  ),
              ]);

    return {
        ok: true,
        keywords: keywordOracleFrom(design),
        facts,
        stylesheets: [...projectStylesheets].map(([file, text]) => ({ path: file, text })),
        classOrder(classes) {
            return (design as unknown as VariantDesignSystem)
                .getClassOrder([...classes])
                .map(([, order]) => order);
        },
        variantTable() {
            variants ??= readVariantTable(design as unknown as VariantDesignSystem, {
                ...facts,
                layer,
            });
            return variants;
        },
        loadScanSources() {
            scanSources ??= readStylesheetRole(options, loadTailwind).then(
                role => (role.ok && role.utilities ? role.scanSources : []),
                () => [],
            );
            return scanSources;
        },
        async loadCollisionOracle() {
            if (collisions !== undefined) return collisions;
            try {
                collisions = collisionOracleFrom(
                    (await load(
                        `${options.css}\n${PROBE_THEME}`,
                        loadOptions,
                    )) as CollisionDesignSystem,
                );
            } catch {
                // The stylesheet already compiled once, so a failure here is
                // the probe theme meeting something unusual — report nothing
                // rather than blaming the project for our own instrumentation.
                collisions = null;
            }
            return collisions;
        },
        loadOriginOracle() {
            origins ??= originOracleFrom({
                css: options.css,
                projectStylesheets: [...projectStylesheets.values()],
                loadedModules,
                cssFor: classes => design.candidatesToCss([...classes]),
                compileStripped: declared =>
                    load(stripCustomUtilities(options.css), {
                        ...loadOptions,
                        loadStylesheet: async (id, base) => {
                            const loaded = await loadOptions.loadStylesheet(id, base);
                            return isInside(tailwind.root, loaded.path)
                                ? loaded
                                : { ...loaded, content: stripCustomUtilities(loaded.content) };
                        },
                        loadModule: async (id, base, resourceHint) => {
                            const loaded = await loadOptions.loadModule(id, base, resourceHint);
                            return {
                                ...loaded,
                                module: withoutRegisteredClasses(loaded.module, declared),
                            };
                        },
                    }),
            });
            return Promise.resolve(origins);
        },
        findDead(classes) {
            // Markers are excluded before the question is asked, not filtered
            // out of the answer: Tailwind's verdict on them is "no CSS", which
            // is correct and means something different from dead.
            const asked = classes.filter(token => !isMarker(token));
            if (asked.length === 0) return [];
            const css = design.candidatesToCss(asked);
            return asked.filter((_, index) => css[index] === null);
        },
        cssFor(classes) {
            return design.candidatesToCss([...classes]);
        },
        candidates() {
            // Distinct by construction, so the comparator never sees a tie.
            return [...new Set([...design.getClassList()].map(entry => entry[0]))].sort((a, b) =>
                a < b ? -1 : 1,
            );
        },
        findBrokenOpacity(classes) {
            const asked = classes.filter(token => token.includes('/') && !isMarker(token));
            if (asked.length === 0) return [];
            const css = design.candidatesToCss(asked);
            const broken: Array<{ token: string; value: string }> = [];
            asked.forEach((token, index) => {
                const rule = css[index];
                // A class with no rule is the dead pass's finding, not this one's.
                if (rule == null) return;
                const value = brokenOpacityValue(rule, customProperties);
                if (value !== null) broken.push({ token, value });
            });
            return broken;
        },
    };
}
