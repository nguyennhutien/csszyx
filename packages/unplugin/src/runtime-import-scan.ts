/**
 * What a module reads from the csszyx runtime entries: whether the engine's
 * loads reach an author-facing call.
 *
 * Nothing here answers "does this module already import helper X": the
 * injector writes its own statement, since the engine calls a helper by a
 * name the source does not spell.
 *
 * @module
 */

/**
 * The entries an author reaches the runtime's calls through, each of which
 * exports `szr`; `/merge` and `/lite` only join strings.
 */
const AUTHOR_RUNTIME_ENTRIES: ReadonlySet<string> = new Set([
    '@csszyx/runtime',
    '@csszyx/runtime/core',
    'csszyx',
    'csszyx/core',
    'csszyx/browser',
    'csszyx/browser.dev',
]);

/**
 * Whether a module loads one of `names` from an entry an author writes the
 * runtime's calls against, as the engine's parse lists what it loads: a
 * load with no name (a namespace, an `export *`, an `import()` or a
 * `require()`) reaches every one, and a bare one (`import 'csszyx'`) none.
 *
 * @param loads - What the module loads, from `scanModuleLinks`.
 * @param names - Exported names to look for.
 * @returns True when one of them is reached.
 */
export function reachesAuthorRuntimeCall(
    loads: ReadonlyArray<{ specifier: string; name?: string | null; bare?: boolean | null }>,
    names: ReadonlySet<string>,
): boolean {
    return loads.some(
        load =>
            AUTHOR_RUNTIME_ENTRIES.has(load.specifier) &&
            !load.bare &&
            (load.name == null || names.has(load.name)),
    );
}
